"""Planner: memilih petak dan jenis pembeli dari tujuan operator.

Gemini memakai function calling manual (tool baca-saja dari tools.py) dan mengakhiri dengan
submit_plan. Pilihannya divalidasi terhadap database. Bila GEMINI_API_KEY kosong, kuota habis,
Gemini galat, atau pilihannya tidak valid, planner deterministik dipakai supaya demo tetap jalan.
Kedua planner tidak menghasilkan angka; angka dihitung node graf lewat app/quant.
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
from app.agent.tools import SUBMIT_PLAN, PlannerTools, tool_declarations
from app.geo.repository import BUYER_TYPES

logger = logging.getLogger(__name__)

PLOT_CODE_PATTERN = re.compile(r"\bBRB-(?:WNS|BLK)-\d{2}\b", re.IGNORECASE)
# "harga pasar" bukan permintaan menjual ke pasar, jadi pasar butuh frasa yang lebih spesifik.
BUYER_TYPE_PATTERNS = {
    "warung": re.compile(r"\bwarung", re.IGNORECASE),
    "katering": re.compile(r"\b(?:katering|catering)", re.IGNORECASE),
    "restoran": re.compile(r"\b(?:restoran|resto|rumah makan|RM)\b", re.IGNORECASE),
    "pasar": re.compile(r"\b(?:pasar induk|pasar tradisional|ke pasar|pedagang pasar)\b", re.IGNORECASE),
}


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
    """Pilih petak tanpa LLM: petak yang diminta, kode di teks tujuan, atau petak andal terdekat panen."""
    known = tools.plots_by_code()
    candidates = [c for c in plot_codes if c in known]
    if not candidates:
        mentioned = dict.fromkeys(m.upper() for m in PLOT_CODE_PATTERN.findall(goal))
        candidates = [c for c in mentioned if c in known]
    if not candidates:
        candidates = sorted(known)
    if not candidates:
        raise PlannerError("Belum ada petak di database.")
    types_in_goal = [t for t, pattern in BUYER_TYPE_PATTERNS.items() if pattern.search(goal)]
    return Plan(
        plot_code=_nearest_harvest(candidates, tools),
        buyer_types=types_in_goal,
        source="deterministic",
        fallback_reason=reason,
    )


def _nearest_harvest(candidates: list[str], tools: PlannerTools) -> str:
    if len(candidates) == 1:
        return candidates[0]
    forecasts = {code: tools.forecast(code) for code in candidates}
    reliable = [code for code, f in forecasts.items() if f is not None and f.is_reliable]
    if reliable:
        # Jarak sama: dahulukan panen yang belum lewat, supaya penawaran tidak memuat tanggal lampau.
        def key(code: str) -> tuple[int, bool, str]:
            days = (forecasts[code].harvest_date - tools.today).days
            return abs(days), days < 0, code

        return min(reliable, key=key)
    # Tidak ada yang andal: pilih yang paling sedikit ragu. Guardrail tetap akan memblokirnya.
    return min(candidates, key=lambda c: (forecasts[c].harvest_window_days if forecasts[c] else float("inf"), c))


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
        deadline = time.monotonic() + self._time_budget

        for _ in range(self._max_turns):
            if time.monotonic() > deadline:
                raise PlannerError("waktu planner habis")
            response = self._client.models.generate_content(model=self.model, contents=contents, config=config)
            calls = response.function_calls or []
            if not calls:
                raise PlannerError("Gemini tidak memanggil tool")
            submit = next((c for c in calls if c.name == SUBMIT_PLAN), None)
            if submit is not None:
                return self._validated(submit.args or {}, plot_codes, tools, [*called, SUBMIT_PLAN])
            if len(called) + len(calls) > self._max_tool_calls:
                raise PlannerError("terlalu banyak pemanggilan tool")

            # Simpan giliran model apa adanya (termasuk thought signature), lalu jawab tiap tool.
            contents.append(response.candidates[0].content)
            parts = []
            for call in calls:
                called.append(call.name)
                result = tools.call(call.name, dict(call.args or {}))
                parts.append(types.Part.from_function_response(name=call.name, response=result, id=call.id))
            contents.append(types.Content(role="user", parts=parts))
        raise PlannerError("Gemini tidak menyelesaikan rencana")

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
    """Pintu masuk dari graf. Tidak pernah melempar galat karena Gemini."""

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
        reason = self._unavailable_reason
        for gemini in self._models:
            try:
                return gemini.plan(goal, plot_codes, tools)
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
