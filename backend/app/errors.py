"""Format error standar API (lihat bagian 5 docs/api-contract.md)."""

import logging
from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)

HTTP_MESSAGES = {
    404: "Alamat ini tidak ada di server.",
    405: "Alamat ini tidak menerima jenis permintaan tersebut.",
}


class ApiError(Exception):
    """Lempar dari route atau service untuk membalas dengan bentuk error standar."""

    def __init__(
        self,
        status_code: int,
        error_code: str,
        message: str,
        detail: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code
        self.message = message
        self.detail = detail or {}


class UnhandledErrorMiddleware:
    """Ubah galat tak terduga menjadi 500 berformat standar.

    Handler bawaan Starlette untuk Exception berjalan di luar CORSMiddleware, sehingga browser
    membuang jawabannya dan pengguna mengira koneksinya yang putus.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        response_started = False

        async def tracked_send(message: Message) -> None:
            nonlocal response_started
            response_started = response_started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, tracked_send)
        except Exception:
            if scope["type"] != "http" or response_started:
                raise
            logger.exception("Galat tak terduga di %s %s", scope["method"], scope["path"])
            response = JSONResponse(
                status_code=500,
                content={
                    "error_code": "INTERNAL_ERROR",
                    "message": "Server sedang bermasalah. Coba lagi beberapa saat lagi.",
                    "detail": {},
                },
            )
            await response(scope, receive, send)


def register_error_handlers(app: FastAPI) -> None:
    """Panggil sebelum add_middleware(CORSMiddleware), supaya CORS membungkus jawaban galat."""
    app.add_middleware(UnhandledErrorMiddleware)

    @app.exception_handler(ApiError)
    def handle_api_error(_: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error_code": exc.error_code,
                "message": exc.message,
                "detail": exc.detail,
            },
        )

    @app.exception_handler(HTTPException)
    def handle_http_exception(_: Request, exc: HTTPException) -> JSONResponse:
        message = str(exc.detail)
        if message == HTTPStatus(exc.status_code).phrase:  # Frasa bawaan, misalnya "Not Found".
            message = HTTP_MESSAGES.get(exc.status_code, "Permintaan tidak bisa diproses.")
        return JSONResponse(
            status_code=exc.status_code,
            headers=exc.headers,
            content={"error_code": f"HTTP_{exc.status_code}", "message": message, "detail": {}},
        )

    @app.exception_handler(RequestValidationError)
    def handle_validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [{"field": ".".join(map(str, e["loc"][1:])), "problem": e["msg"]} for e in exc.errors()]
        return JSONResponse(
            status_code=422,
            content={
                "error_code": "VALIDATION_ERROR",
                "message": "Data yang dikirim belum lengkap atau formatnya salah.",
                "detail": {"errors": jsonable_encoder(errors)},
            },
        )
