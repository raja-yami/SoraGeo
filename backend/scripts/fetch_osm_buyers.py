"""Ambil calon pembeli dari OpenStreetMap (Overpass API) di koridor Brebes-Tegal-Slawi.

Pakai dari folder backend:
    python scripts/fetch_osm_buyers.py --out calon_pembeli.geojson
    python scripts/fetch_osm_buyers.py --write

OpenStreetMap hanya memuat nama, jenis, dan letak. Kebutuhan mingguan, harga tertinggi, dan kontak
tidak ada di sana dan tidak ditebak: dengan --write kolom itu dibiarkan kosong. Agen melewati
pembeli tanpa kebutuhan dan harga, jadi tidak ada penawaran yang terkirim ke usaha sungguhan
sebelum koperasi menghubungi mereka dan mengisi datanya.

Purwarupa lomba tetap memakai 8 pembeli simulasi dari db/seed.sql. Data OpenStreetMap berlisensi
ODbL dan wajib mencantumkan "(c) para kontributor OpenStreetMap".
"""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import httpx
import psycopg

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings  # noqa: E402

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# selatan, barat, utara, timur: Bulakamba sampai Kota Tegal, ke selatan sampai Slawi.
CORRIDOR = (-7.02, 108.93, -6.83, 109.17)
# Kota terdekat dipakai sebagai kolom city. Batas administrasinya tidak dicek.
CITIES = {"Brebes": (109.0421, -6.8732), "Tegal": (109.1255, -6.8694), "Slawi": (109.1376, -6.9894)}
QUERY = """
[out:json][timeout:60];
(
  nwr["amenity"~"^(restaurant|fast_food|food_court|marketplace)$"]["name"]({box});
  nwr["shop"="catering"]["name"]({box});
  nwr["craft"="caterer"]["name"]({box});
);
out center tags;
"""


def buyer_type(tags: dict[str, str]) -> str:
    if tags.get("amenity") == "marketplace":
        return "pasar"
    if "shop" in tags or "craft" in tags:
        return "katering"
    return "warung" if tags["name"].lower().startswith(("warung", "warteg", "waroeng")) else "restoran"


def nearest_city(lon: float, lat: float) -> str:
    return min(CITIES, key=lambda name: (CITIES[name][0] - lon) ** 2 + (CITIES[name][1] - lat) ** 2)


def fetch_buyers() -> list[dict[str, Any]]:
    query = QUERY.format(box=",".join(map(str, CORRIDOR)))
    response = httpx.post(OVERPASS_URL, data={"data": query}, headers={"User-Agent": "SoraGeo/0.1"}, timeout=90)
    response.raise_for_status()
    buyers = []
    for element in response.json()["elements"]:
        point = element.get("center", element)
        lon, lat = round(point["lon"], 6), round(point["lat"], 6)
        buyers.append(
            {
                # Nomor id OSM hanya unik per jenis objek (node, way, relation).
                "buyer_code": f"OSM-{element['type'][0].upper()}{element['id']}",
                "osm_id": element["id"],
                "name": element["tags"]["name"],
                "buyer_type": buyer_type(element["tags"]),
                "city": nearest_city(lon, lat),
                "lon": lon,
                "lat": lat,
            }
        )
    return sorted(buyers, key=lambda buyer: buyer["buyer_code"])


def to_geojson(buyers: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [buyer["lon"], buyer["lat"]]},
                "properties": {key: value for key, value in buyer.items() if key not in ("lon", "lat")},
            }
            for buyer in buyers
        ],
    }


def save(conn: psycopg.Connection, buyers: list[dict[str, Any]]) -> None:
    """Pembeli yang sudah ada hanya diperbarui nama dan letaknya, isian koperasi tidak ditimpa."""
    conn.cursor().executemany(
        """
        INSERT INTO buyers (buyer_code, osm_id, name, buyer_type, city, geom)
        VALUES (%(buyer_code)s, %(osm_id)s, %(name)s, %(buyer_type)s, %(city)s,
                ST_SetSRID(ST_MakePoint(%(lon)s, %(lat)s), 4326))
        ON CONFLICT (buyer_code) DO UPDATE SET name = EXCLUDED.name, geom = EXCLUDED.geom
        """,
        buyers,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, help="simpan hasil ke GeoJSON")
    parser.add_argument("--write", action="store_true", help="tulis ke tabel buyers")
    args = parser.parse_args()
    if args.write and not settings.database_url:
        sys.exit("DATABASE_URL belum diisi di backend/.env.")

    buyers = fetch_buyers()
    counts = Counter(buyer["buyer_type"] for buyer in buyers)
    print(f"{len(buyers)} calon pembeli:", ", ".join(f"{count} {name}" for name, count in counts.most_common()))
    if args.out:
        args.out.write_text(json.dumps(to_geojson(buyers), ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Disimpan ke {args.out}.")
    if args.write:
        with psycopg.connect(settings.database_url) as conn:
            save(conn, buyers)
        print("Ditulis ke tabel buyers.")


if __name__ == "__main__":
    main()
