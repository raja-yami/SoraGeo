"""Koneksi pool psycopg/SQLAlchemy dan checkpointer PostgresSaver untuk LangGraph."""


def get_db_pool():
    """Placeholder inisialisasi connection pool PostgreSQL/PostGIS."""
    raise NotImplementedError("TODO: Implement psycopg/SQLAlchemy connection pool.")


def get_checkpointer():
    """Placeholder inisialisasi LangGraph PostgresSaver untuk dual HITL checkpoint."""
    raise NotImplementedError("TODO: Implement PostgresSaver checkpointer.")
