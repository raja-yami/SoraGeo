"""Planner: memilih petak dan jenis pembeli dari tujuan operator.

Gemini memakai function calling manual (tool baca-saja dari tools.py) dan mengakhiri dengan
submit_plan. Pilihannya divalidasi terhadap database. Bila GEMINI_API_KEY kosong, kuota habis,
Gemini galat, atau pilihannya tidak valid, planner deterministik dipakai supaya demo tetap jalan.
Kedua planner tidak menghasilkan angka; angka dihitung node graf lewat app/quant.

Tujuan yang tidak bisa dikerjakan (bukan soal panen, komoditas lain, petak yang tidak ada) ditolak
dengan GoalRejected. Tanpa itu agen akan diam-diam memilih petak lain dan menawarkannya ke pembeli.
"""

import logging
import re
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from google import genai
from google.genai import errors, types

from app.agent.prompts import PLANNER_SYSTEM_PROMPT, planner_user_prompt
from app.agent.tools import REJECT_GOAL, SUBMIT_PLAN, PlannerTools, tool_declarations
from app.geo.repository import BUYER_TYPES

logger = logging.getLogger(__name__)

PLOT_CODE_PATTERN = re.compile(r"\bBRB-[A-Z]{3}-\d{1,3}\b", re.IGNORECASE)
# "harga pasar" bukan permintaan menjual ke pasar, jadi pasar butuh frasa yang lebih spesifik.
BUYER_TYPE_PATTERNS = {
    "warung": re.compile(r"\bwarung", re.IGNORECASE),
    "katering": re.compile(r"\b(?:katering|catering)", re.IGNORECASE),
    "restoran": re.compile(r"\b(?:restoran|resto|rumah makan|RM)\b", re.IGNORECASE),
    "pasar": re.compile(r"\b(?:pasar induk|pasar tradisional|ke pasar|pedagang pasar)\b", re.IGNORECASE),
}
# "Jangan ke pasar" atau "selain warung", sampai tanda baca berikutnya.
NEGATION_PATTERN = re.compile(r"\b(?:jangan|bukan|selain|kecuali|tanpa)\b[^.,;]*", re.IGNORECASE)
PASAR_AS_PLACE = re.compile(r"(?<!harga )\bpasar\b", re.IGNORECASE)
OTHER_COMMODITY_PATTERN = re.compile(
    r"\b(bawang putih|bawang bombai|cabai|cabe|padi|gabah|beras|jagung|kedelai|kentang|tomat|tebu)\b",
    re.IGNORECASE,
)
SHALLOT_PATTERN = re.compile(r"\bbawang merah|\bbrambang", re.IGNORECASE)
# Cukup satu kata ini supaya tujuan dianggap soal panen atau penjualan.
SALES_PATTERN = re.compile(
    r"panen|jual|tawar|pembeli|pasar|petak|lahan|bawang|brambang|kirim|warung|katering|catering|resto|rumah makan|harga|untung|margin",
    re.IGNORECASE,
)
# Agen baru mencari pembeli untuk panen yang masih cukup jauh, karena pembeli diberi waktu
# sampai 72 jam untuk menjawab (OFFER_TTL_HOURS).
MIN_LEAD_DAYS = 3
# Galat 503 (model sedang penuh) biasanya hilang dalam hitungan detik, jadi giliran yang sama dicoba
# lagi sebelum pindah ke model cadangan yang harus mengulang dari awal.
BUSY_RETRY_DELAYS = (0.5, 1.5)

RejectReason = Literal["off_topic", "other_commodity", "unknown_plot"]
REJECT_MESSAGES: dict[RejectReason, str] = {
    "off_topic": "Tujuan ini bukan soal panen atau penjualan bawang merah. "
    "Contoh yang bisa dikerjakan: \"Jual panen dari Desa Klampok ke restoran di Tegal.\"",
    "other_commodity": "Sora baru bisa menghitung panen bawang merah. Tulis ulang tujuannya untuk bawang merah.",
    "unknown_plot": "Petak yang disebut di tujuan tidak ada di data koperasi. "
    "Periksa kodenya, atau pilih petak dari daftar.",
}


class GoalRejected(ValueError):
    """Tujuan tidak bisa dikerjakan. Pesannya aman ditampilkan ke pengguna."""

    def __init__(self, reason: RejectReason) -> None:
        super().__init__(REJECT_MESSAGES[reason])
        self.reason = reason


@dataclass(frozen=True)
class Plan:
    plot_code: str
    buyer_types: list[str]
    source: Literal["gemini", "deterministic"]
    fallback_reason: str | None = None
    tool_calls: list[str] = field(default_factory=list)

    def to_state(self) -> dict[str, Any]:
        return {
            "plot_code": self.plot_code,
            "buyer_types": list(self.buyer_types),
            "source": self.source,
            "fallback_reason": self.fallback_reason,
            "tool_calls": list(self.tool_calls),
        }


class PlannerError(Exception):
    """Jawaban Gemini tidak bisa dipakai. Pesannya buatan kode ini, aman ditampilkan."""


def deterministic_plan(goal: str, plot_codes: list[str], tools: PlannerTools, reason: str) -> Plan:
    """Pilih petak tanpa LLM: petak yang diminta, yang disebut di teks tujuan, atau yang terdekat panen."""
    known = tools.plots_by_code()
    candidates = [c for c in plot_codes if c in known]
    if not candidates:
        candidates = _plots_in_goal(goal, known) or sorted(known)
    if not candidates:
        raise PlannerError("Belum ada petak di database.")
    return Plan(
        plot_code=_nearest_harvest(candidates, tools),
        buyer_types=_buyer_types_in_goal(goal),
        source="deterministic",
        fallback_reason=reason,
    )


def _buyer_types_in_goal(goal: str) -> list[str]:
    """Jenis pembeli yang diminta. Kosong berarti semua jenis."""
    refused_text = " ".join(NEGATION_PATTERN.findall(goal))
    refused = {t for t, pattern in BUYER_TYPE_PATTERNS.items() if pattern.search(refused_text)}
    if PASAR_AS_PLACE.search(refused_text):
        refused.add("pasar")
    wanted_text = NEGATION_PATTERN.sub(" ", goal)
    wanted = [t for t, pattern in BUYER_TYPE_PATTERNS.items() if pattern.search(wanted_text)]
    if refused and not wanted:
        wanted = list(BUYER_TYPE_PATTERNS)
    return [t for t in wanted if t not in refused]


def check_goal(goal: str, plot_codes: list[str], tools: PlannerTools) -> None:
    """Tolak tujuan yang jelas tidak bisa dikerjakan, sebelum Gemini dipanggil.

    Hanya menangkap kasus yang pasti. Kalimat yang lebih halus dinilai Gemini lewat reject_goal.
    """
    if OTHER_COMMODITY_PATTERN.search(goal) and not SHALLOT_PATTERN.search(goal):
        raise GoalRejected("other_commodity")
    if plot_codes:
        return
    known = tools.plots_by_code()
    mentioned = {code.upper() for code in PLOT_CODE_PATTERN.findall(goal)}
    if mentioned and not mentioned & known.keys():
        raise GoalRejected("unknown_plot")
    if not (mentioned or SALES_PATTERN.search(goal) or _plots_in_goal(goal, known)):
        raise GoalRejected("off_topic")


def _plots_in_goal(goal: str, known: dict[str, dict[str, Any]]) -> list[str]:
    """Petak yang disebut lewat kode, nama (Klampok Utara), atau desanya, dari yang paling spesifik."""
    mentioned = dict.fromkeys(m.upper() for m in PLOT_CODE_PATTERN.findall(goal))
    if codes := [code for code in mentioned if code in known]:
        return codes
    text = goal.lower()
    for name_of in (
        lambda plot: plot["name"].lower().removeprefix("petak ").rstrip(" 0123456789"),
        lambda plot: plot["village"].lower(),
    ):
        if matches := [code for code, plot in sorted(known.items()) if name_of(plot) in text]:
            return matches
    return []


def _nearest_harvest(candidates: list[str], tools: PlannerTools) -> str:
    if len(candidates) == 1:
        return candidates[0]
    forecasts = {code: tools.forecast(code) for code in candidates}
    reliable = [code for code, f in forecasts.items() if f is not None and f.is_reliable]
    if reliable:
        # Dahulukan panen terdekat yang masih memberi waktu pembeli menjawab. Panen yang sudah lewat
        # dipilih paling akhir, supaya penawaran tidak memuat tanggal lampau.
        def key(code: str) -> tuple[bool, bool, int, str]:
            days = (forecasts[code].harvest_date - tools.today).days
            return days < 0, days < MIN_LEAD_DAYS, abs(days), code

        return min(reliable, key=key)
    # Tidak ada yang andal: pilih yang paling sedikit ragu. Guardrail tetap akan memblokirnya.
    return min(candidates, key=lambda c: (forecasts[c].harvest_window_days if forecasts[c] else float("inf"), c))


def _nearer_plot_note(chosen: str, goal: str, plot_codes: list[str], tools: PlannerTools) -> str | None:
    """Catatan untuk Gemini bila ada petak andal yang panennya lebih dekat dari pilihannya.

    Gemini sering salah saat membandingkan tanggal belasan petak, jadi pembandingannya dilakukan kode.
    Keputusannya tetap di Gemini, karena tujuan operator bisa meminta petak lain, misalnya yang terluas.
    """
    known = tools.plots_by_code()
    candidates = [c for c in plot_codes if c in known] or _plots_in_goal(goal, known) or sorted(known)
    nearest = _nearest_harvest(candidates, tools)
    forecast = tools.forecast(nearest)
    if nearest == chosen or forecast is None or not forecast.is_reliable:
        return None
    days = (forecast.harvest_date - tools.today).days
    return (
        f"Baca lagi tujuan operator. Bila tujuannya meminta petak menurut ukuran lain, misalnya paling luas atau "
        f"panen paling akhir, kirim ulang submit_plan dengan {chosen}. Bila tidak, kirim {nearest}: petak andal "
        f"dengan panen terdekat, {days} hari lagi."
    )


class GeminiPlanner:
    def __init__(
        self,
        client: Any,
        model: str,
        max_turns: int = 6,
        max_tool_calls: int = 20,
        time_budget_seconds: float = 45,
    ) -> None:
        self._client = client
        self.model = model
        self._max_turns = max_turns
        self._max_tool_calls = max_tool_calls
        self._time_budget = time_budget_seconds

    def plan(self, goal: str, plot_codes: list[str], tools: PlannerTools) -> Plan:
        config = types.GenerateContentConfig(
            system_instruction=PLANNER_SYSTEM_PROMPT,
            tools=[types.Tool(function_declarations=tool_declarations())],
            tool_config=types.ToolConfig(function_calling_config=types.FunctionCallingConfig(mode="ANY")),
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        prompt = planner_user_prompt(goal, plot_codes, tools.today.isoformat())
        contents: list[types.Content] = [types.Content(role="user", parts=[types.Part.from_text(text=prompt)])]
        called: list[str] = []
        reviewed = False
        deadline = time.monotonic() + self._time_budget

        for _ in range(self._max_turns):
            if time.monotonic() > deadline:
                raise PlannerError("waktu planner habis")
            response = self._generate(contents, config)
            calls = response.function_calls or []
            if not calls:
                raise PlannerError("Gemini tidak memanggil tool")
            rejection = next((c for c in calls if c.name == REJECT_GOAL), None)
            if rejection is not None:
                reason = (rejection.args or {}).get("reason")
                if reason not in REJECT_MESSAGES:
                    raise PlannerError("alasan penolakan Gemini tidak dikenal")
                # Petak yang sudah dipilih operator di daftar tidak bisa disebut tidak ada.
                if plot_codes and reason == "unknown_plot":
                    raise PlannerError("Gemini menolak petak yang dipilih operator")
                raise GoalRejected(reason)
            submit = next((c for c in calls if c.name == SUBMIT_PLAN), None)
            note = None
            if submit is not None:
                plan = self._validated(submit.args or {}, plot_codes, tools, [*called, SUBMIT_PLAN])
                # Pilihan hanya dipertanyakan sekali. Jawaban kedua diterima apa adanya.
                note = None if reviewed else _nearer_plot_note(plan.plot_code, goal, plot_codes, tools)
                if note is None:
                    return plan
                reviewed = True
            if len(called) + len(calls) > self._max_tool_calls:
                raise PlannerError("terlalu banyak pemanggilan tool")

            # Simpan giliran model apa adanya (termasuk thought signature), lalu jawab tiap tool.
            contents.append(response.candidates[0].content)
            parts = []
            for call in calls:
                called.append(call.name)
                result = {"error": note} if call.name == SUBMIT_PLAN else tools.call(call.name, dict(call.args or {}))
                parts.append(types.Part.from_function_response(name=call.name, response=result, id=call.id))
            contents.append(types.Content(role="user", parts=parts))
        raise PlannerError("Gemini tidak menyelesaikan rencana")

    def _generate(self, contents: list[types.Content], config: types.GenerateContentConfig) -> Any:
        for delay in BUSY_RETRY_DELAYS:
            try:
                return self._client.models.generate_content(model=self.model, contents=contents, config=config)
            except errors.ServerError as exc:
                if exc.code != 503:
                    raise
                time.sleep(delay)
        return self._client.models.generate_content(model=self.model, contents=contents, config=config)

    @staticmethod
    def _validated(args: dict[str, Any], plot_codes: list[str], tools: PlannerTools, called: list[str]) -> Plan:
        code = str(args.get("plot_code", "")).strip().upper()
        if code not in tools.plots_by_code():
            raise PlannerError("petak pilihan Gemini tidak ada")
        if plot_codes and code not in plot_codes:
            raise PlannerError("petak pilihan Gemini di luar daftar operator")
        buyer_types = args.get("buyer_types") or []
        if not isinstance(buyer_types, list) or any(t not in BUYER_TYPES for t in buyer_types):
            raise PlannerError("jenis pembeli pilihan Gemini tidak dikenal")
        return Plan(plot_code=code, buyer_types=list(dict.fromkeys(buyer_types)), source="gemini", tool_calls=called)


class Planner:
    """Pintu masuk dari graf. Galat Gemini tidak pernah keluar, hanya GoalRejected."""

    def __init__(
        self,
        gemini: GeminiPlanner | None,
        unavailable_reason: str = "GEMINI_API_KEY kosong",
        backups: Sequence[GeminiPlanner] = (),
    ) -> None:
        self._models = [gemini, *backups] if gemini else []
        self._unavailable_reason = unavailable_reason

    @property
    def uses_gemini(self) -> bool:
        return bool(self._models)

    def plan(self, goal: str, plot_codes: list[str], tools: PlannerTools) -> Plan:
        check_goal(goal, plot_codes, tools)
        reason = self._unavailable_reason
        for gemini in self._models:
            try:
                return gemini.plan(goal, plot_codes, tools)
            except GoalRejected:
                raise
            except errors.ClientError as exc:
                reason = "kuota Gemini habis" if exc.code == 429 else f"Gemini menolak permintaan (HTTP {exc.code})"
            except errors.ServerError as exc:
                reason = f"layanan Gemini sedang galat (HTTP {exc.code})"
            except PlannerError as exc:
                reason = f"jawaban Gemini tidak valid: {exc}"
            except Exception as exc:
                # Termasuk timeout dan putus jaringan. Pesan aslinya tidak dicatat karena bisa memuat URL.
                reason = f"Gemini tidak bisa dihubungi ({type(exc).__name__})"
            logger.warning("Planner %s tidak dipakai: %s.", gemini.model, reason)
        return deterministic_plan(goal, plot_codes, tools, reason)


def create_planner(api_key: str, models: str, timeout_seconds: float) -> Planner:
    """models boleh berisi beberapa nama dipisah koma. Yang berikutnya dicoba bila yang pertama gagal."""
    names = [name.strip() for name in models.split(",") if name.strip()]
    if not api_key or not names:
        return Planner(None)
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=int(timeout_seconds * 1000)))
    first, *backups = [GeminiPlanner(client, name) for name in names]
    return Planner(first, backups=backups)
