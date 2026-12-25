"""Siapkan database: jalankan db/*.sql dan buat tabel checkpoint LangGraph.

Pakai dari folder backend:
    python scripts/init_db.py             # schema.sql, offers.sql, tabel checkpoint
    python scripts/init_db.py --seed      # ditambah seed.sql

Tidak butuh psql. Aman dijalankan ulang selama berkas SQL memakai IF NOT EXISTS.
"""

import argparse
import sys
from pathlib import Path

import psycopg

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings  # noqa: E402
from app.db import create_checkpointer, create_pool  # noqa: E402

DB_DIR = BACKEND_DIR.parent / "db"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--seed", action="store_true", help="jalankan juga seed.sql")
    args = parser.parse_args()
    if not settings.database_url:
        sys.exit("DATABASE_URL belum diisi di backend/.env.")

    files = ["schema.sql", "offers.sql"] + (["seed.sql"] if args.seed else [])
    with psycopg.connect(settings.database_url) as conn:
        for name in files:
            conn.execute((DB_DIR / name).read_text(encoding="utf-8"))
            print(f"OK {name}")

    with create_pool(settings.database_url) as pool:
        create_checkpointer(pool).setup()
    print("OK tabel checkpoint LangGraph")


if __name__ == "__main__":
    main()
