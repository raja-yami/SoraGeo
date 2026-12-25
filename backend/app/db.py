"""Connection pool psycopg dan checkpointer PostgresSaver untuk LangGraph."""

from langgraph.checkpoint.postgres import PostgresSaver
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


def create_pool(database_url: str) -> ConnectionPool:
    """Buat pool yang dipakai bersama oleh API dan checkpointer LangGraph.

    - autocommit dan dict_row adalah syarat dari PostgresSaver.
    - prepare_threshold=None mematikan prepared statement supaya aman lewat PgBouncer
      (connection string "pooled" di Neon).
    - check menguji koneksi sebelum dipakai, karena Neon menidurkan database yang
      menganggur dan memutus koneksi lama.
    """
    return ConnectionPool(
        conninfo=database_url,
        min_size=1,
        max_size=10,
        open=False,
        check=ConnectionPool.check_connection,
        kwargs={"autocommit": True, "prepare_threshold": None, "row_factory": dict_row},
    )


def create_checkpointer(pool: ConnectionPool) -> PostgresSaver:
    """Checkpointer untuk graf. Tabelnya dibuat oleh scripts/init_db.py."""
    return PostgresSaver(pool)
