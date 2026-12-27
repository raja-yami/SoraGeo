"""Baca NDVI Sentinel-2 L2A per petak dari arsip publik Earth Search (tanpa akun).

Pakai dari folder backend:
    pip install -r requirements-ingest.txt
    python scripts/ingest_ndvi.py --start 2026-06-01 --end 2026-10-31 --out ndvi.csv
    python scripts/ingest_ndvi.py --start 2026-06-01 --end 2026-10-31 --write

Tanpa --write, database hanya dibaca untuk mengambil poligon petak. Dengan --write, hasilnya masuk
ke ndvi_timeseries dengan source 'sentinel-2', dan sejak itu agen memakainya sebagai pengganti
deret simulasi untuk petak tersebut (lihat GeoRepository.ndvi_observations).

Purwarupa lomba tetap memakai deret simulasi: ke-12 petak adalah poligon contoh, jadi NDVI asli di
titik itu bukan milik lahan yang dimaksud. Jalankan --write hanya untuk petak koperasi yang asli.
"""

import argparse
import csv
import sys
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import astuple, dataclass, fields
from datetime import date
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import psycopg
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.warp import transform_bounds, transform_geom
from rasterio.windows import from_bounds

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings  # noqa: E402

STAC_SEARCH = "https://earth-search.aws.element84.com/v1/search"
SOURCE = "sentinel-2"
WGS84 = "EPSG:4326"
# Kelas Scene Classification Layer yang bebas awan: vegetasi, tanah terbuka, air, tak terklasifikasi.
CLEAR_SCL = (4, 5, 6, 7)
# Di bawah ini piksel yang tersisa terlalu sedikit untuk mewakili petak, jadi tanggal itu dilewati.
MIN_CLEAR_FRACTION = 0.2
GOOD_CLEAR_FRACTION = 0.8
GDAL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_MAX_RETRY": "3",
    "GDAL_HTTP_RETRY_DELAY": "1",
}

Bounds = tuple[float, float, float, float]


@dataclass(frozen=True)
class Reading:
    plot_code: str
    obs_date: date
    ndvi: float
    quality_flag: str
    clear_fraction: float


def fetch_plots(conn: psycopg.Connection) -> dict[str, dict[str, Any]]:
    return dict(conn.execute("SELECT plot_code, ST_AsGeoJSON(geom)::json FROM plots ORDER BY plot_code").fetchall())


def bounds_of(geometries: list[dict[str, Any]]) -> Bounds:
    points = np.array([point for geometry in geometries for point in geometry["coordinates"][0]])
    (west, south), (east, north) = points.min(axis=0), points.max(axis=0)
    return float(west), float(south), float(east), float(north)


def search_scenes(bounds: Bounds, start: date, end: date) -> Iterator[dict[str, Any]]:
    body: dict[str, Any] = {
        "collections": ["sentinel-2-l2a"],
        "bbox": bounds,
        "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z",
        "limit": 100,
    }
    while True:
        response = httpx.post(STAC_SEARCH, json=body, timeout=60)
        response.raise_for_status()
        page = response.json()
        yield from page["features"]
        following = next((link for link in page.get("links", []) if link["rel"] == "next"), None)
        if following is None:
            return
        body = following["body"]


def ndvi_window(scene: dict[str, Any], bounds: Bounds) -> tuple[np.ndarray, np.ndarray, rasterio.Affine, rasterio.CRS]:
    """(NDVI, piksel bebas awan, transform, CRS) untuk potongan citra di dalam bounds."""
    assets = scene["assets"]
    with rasterio.open(assets["red"]["href"]) as red_file:
        crs = red_file.crs
        projected = transform_bounds(WGS84, crs, *bounds)
        window = from_bounds(*projected, red_file.transform).round_offsets(op="floor").round_lengths(op="ceil")
        red = red_file.read(1, window=window).astype(float)
        transform = red_file.window_transform(window)
        grid = red_file.window_bounds(window)
    with rasterio.open(assets["nir"]["href"]) as nir_file:
        nir = nir_file.read(1, window=window).astype(float)
    with rasterio.open(assets["scl"]["href"]) as scl_file:
        scl_window = from_bounds(*grid, scl_file.transform)
        scl = scl_file.read(1, window=scl_window, out_shape=red.shape, resampling=Resampling.nearest)

    # Sejak 2022 ESA menambah 1000 ke setiap piksel. Earth Search biasanya sudah mengembalikannya.
    if not scene["properties"].get("earthsearch:boa_offset_applied", True):
        red, nir = red - 1000, nir - 1000
    total = red + nir
    ndvi = np.divide(nir - red, total, out=np.full(red.shape, np.nan), where=total > 0)
    return ndvi, np.isin(scl, CLEAR_SCL) & np.isfinite(ndvi), transform, crs


def read_scene(scene: dict[str, Any], plots: dict[str, dict[str, Any]], bounds: Bounds) -> list[Reading]:
    """NDVI rata-rata piksel tak berawan untuk tiap petak pada satu citra."""
    with rasterio.Env(**GDAL_ENV):
        ndvi, clear, transform, crs = ndvi_window(scene, bounds)
    observed = date.fromisoformat(scene["properties"]["datetime"][:10])
    readings = []
    for code, geometry in plots.items():
        inside = geometry_mask([transform_geom(WGS84, crs, geometry)], ndvi.shape, transform, invert=True)
        usable = inside & clear
        fraction = usable.sum() / max(inside.sum(), 1)
        if fraction < MIN_CLEAR_FRACTION:
            continue
        flag = "good" if fraction >= GOOD_CLEAR_FRACTION else "cloudy"
        value = float(np.clip(ndvi[usable].mean(), -1, 1))
        readings.append(Reading(code, observed, round(value, 3), flag, round(float(fraction), 2)))
    return readings


def best_per_day(readings: list[Reading]) -> list[Reading]:
    """Satu bacaan per petak per tanggal. Dua citra di tanggal yang sama: ambil yang paling cerah."""
    best: dict[tuple[str, date], Reading] = {}
    for reading in readings:
        key = (reading.plot_code, reading.obs_date)
        if key not in best or reading.clear_fraction > best[key].clear_fraction:
            best[key] = reading
    return [best[key] for key in sorted(best)]


def save(conn: psycopg.Connection, readings: list[Reading]) -> None:
    conn.cursor().executemany(
        """
        INSERT INTO ndvi_timeseries (plot_id, plot_code, obs_date, ndvi, quality_flag, source)
        SELECT id, plot_code, %s, %s, %s, %s FROM plots WHERE plot_code = %s
        ON CONFLICT (plot_id, obs_date, source)
        DO UPDATE SET ndvi = EXCLUDED.ndvi, quality_flag = EXCLUDED.quality_flag
        """,
        [(r.obs_date, r.ndvi, r.quality_flag, SOURCE, r.plot_code) for r in readings],
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--start", type=date.fromisoformat, required=True, help="YYYY-MM-DD")
    parser.add_argument("--end", type=date.fromisoformat, required=True, help="YYYY-MM-DD")
    parser.add_argument("--out", type=Path, help="simpan hasil ke CSV")
    parser.add_argument("--write", action="store_true", help="tulis ke ndvi_timeseries")
    args = parser.parse_args()
    if not settings.database_url:
        sys.exit("DATABASE_URL belum diisi di backend/.env.")

    with psycopg.connect(settings.database_url) as conn:
        plots = fetch_plots(conn)
    if not plots:
        sys.exit("Tabel plots kosong. Jalankan python scripts/init_db.py --seed dulu.")

    bounds = bounds_of(list(plots.values()))
    scenes = list(search_scenes(bounds, args.start, args.end))
    with ThreadPoolExecutor(max_workers=6) as workers:
        batches = list(workers.map(lambda scene: read_scene(scene, plots, bounds), scenes))
    readings = best_per_day([reading for batch in batches for reading in batch])
    print(f"{len(scenes)} citra, {len(readings)} bacaan dari {len(plots)} petak.")

    if args.out:
        with args.out.open("w", newline="", encoding="utf-8") as file:
            writer = csv.writer(file)
            writer.writerow([field.name for field in fields(Reading)])
            writer.writerows(astuple(reading) for reading in readings)
        print(f"Disimpan ke {args.out}.")
    if args.write:
        with psycopg.connect(settings.database_url) as conn:
            save(conn, readings)
        print("Ditulis ke ndvi_timeseries.")
    elif not args.out:
        for reading in readings:
            print(*astuple(reading), sep="\t")


if __name__ == "__main__":
    main()
