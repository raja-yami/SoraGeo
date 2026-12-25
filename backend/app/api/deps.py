"""Dependensi bersama untuk route."""

from fastapi import Request
from psycopg_pool import ConnectionPool

from app.errors import ApiError


def get_pool(request: Request) -> ConnectionPool:
    pool = request.app.state.pool
    if pool is None:
        raise ApiError(503, "DATABASE_NOT_CONFIGURED", "DATABASE_URL belum diisi di server.")
    return pool
