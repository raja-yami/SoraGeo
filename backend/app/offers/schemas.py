"""Skema request/response penawaran, selaras dengan docs/api-contract.md bagian 4."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

ReplyAction = Literal["accept", "counter", "decline"]


class ReplyData(BaseModel):
    """Balasan seorang pembeli. Untuk decline, agreed_kg dan harga bernilai 0."""

    action: ReplyAction
    agreed_kg: float
    agreed_price_per_kg: int
    buyer_note: str | None
    replied_at: datetime


class OfferPublic(BaseModel):
    """Yang boleh dilihat pembeli: hanya penawarannya sendiri, tanpa margin dan run_id."""

    buyer_name: str
    commodity: str
    harvest_date: date | None
    offered_kg: float
    offered_price_per_kg: int
    expires_at: datetime
    state: Literal["open", "replied", "closed", "expired"]
    reply: ReplyData | None


class BuyerReplyRequest(BaseModel):
    offer_token: str = Field(min_length=10, max_length=100)
    action: ReplyAction
    # Disimpan dengan dua angka desimal, jadi nilai di bawah 0,01 akan menjadi 0 kg.
    agreed_kg: float | None = Field(default=None, ge=0.01, le=1_000_000)
    agreed_price_per_kg: int | None = Field(default=None, gt=0, le=1_000_000)
    buyer_note: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def counter_needs_numbers(self) -> "BuyerReplyRequest":
        if self.action == "counter" and (
            self.agreed_kg is None or self.agreed_price_per_kg is None
        ):
            raise ValueError("agreed_kg dan agreed_price_per_kg wajib diisi untuk counter")
        return self


class BuyerReplyResponse(BaseModel):
    message: str
    offer: OfferPublic


class RunOfferItem(BaseModel):
    """Satu penawaran dari sudut pandang admin."""

    buyer_id: UUID
    buyer_name: str
    offered_kg: float
    offered_price_per_kg: int
    portal_path: str
    notified: bool
    reply: ReplyData | None


class RunOffersResponse(BaseModel):
    run_id: UUID
    total_count: int
    replied_count: int
    # True selama agen masih bisa dilanjutkan ke Gate 2 dari sini.
    can_continue: bool
    offers: list[RunOfferItem]
