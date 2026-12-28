"""Planner Gemini dan fallback deterministiknya. Tanpa database dan tanpa jaringan."""

from datetime import date, timedelta

import httpx
import pytest
from google.genai import errors, types
from tests.seed_replica import PLOTS, FakeRepo

from app.agent.planner import (
    MIN_LEAD_DAYS,
    GeminiPlanner,
    GoalRejected,
    Planner,
    create_planner,
    deterministic_plan,
)
from app.agent.tools import READ_ONLY_TOOLS, REJECT_GOAL, SUBMIT_PLAN, PlannerTools, tool_declarations

TODAY = date(2026, 12, 28)
# Pada TODAY, petak andal dengan panen terdekat yang masih minimal 3 hari lagi.
NEAREST = "BRB-BLK-09"
BUSY = errors.ServerError(503, {"error": {"code": 503, "message": "penuh", "status": "UNAVAILABLE"}})
NOISY = {"BRB-BLK-11", "BRB-BLK-12"}


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    monkeypatch.setattr("app.agent.planner.time.sleep", lambda seconds: None)


def tools() -> PlannerTools:
    return PlannerTools(FakeRepo(), osrm=None, today=TODAY)


def model_turn(*calls: tuple[str, dict]) -> types.GenerateContentResponse:
    parts = [types.Part(function_call=types.FunctionCall(id=f"call-{i}", name=n, args=a)) for i, (n, a) in enumerate(calls)]
    return types.GenerateContentResponse(candidates=[types.Candidate(content=types.Content(role="model", parts=parts))])


def text_turn(text: str) -> types.GenerateContentResponse:
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=[types.Part.from_text(text=text)]))]
    )


class FakeGemini:
    """Meniru client.models.generate_content dengan jawaban berurutan."""

    def __init__(self, *turns):
        self.models = self
        self._turns = list(turns)
        self.requests = []

    def generate_content(self, *, model, contents, config):
        self.requests.append({"model": model, "contents": list(contents), "config": config})
        turn = self._turns.pop(0)
        if isinstance(turn, Exception):
            raise turn
        return turn


def gemini_planner(*turns) -> tuple[Planner, FakeGemini]:
    client = FakeGemini(*turns)
    return Planner(GeminiPlanner(client, "model-uji")), client


# Batas tool


def test_gemini_only_gets_read_only_tools_and_two_ways_to_finish():
    names = {d.name for d in tool_declarations()}
    assert names == {*READ_ONLY_TOOLS, SUBMIT_PLAN, REJECT_GOAL}
    assert not any(word in name for name in names for word in ("dispatch", "offer", "send", "notify"))


def test_unknown_tools_cannot_be_called():
    assert "error" in tools().call("dispatch_offers", {})
    assert "error" in tools().call("fetch_ndvi_forecast", {"tidak_ada": 1})


def test_tool_numbers_come_from_quant():
    from app.quant.ndvi_forecast import forecast_harvest
    from tests.seed_replica import ndvi_series

    result = tools().fetch_ndvi_forecast("brb-wns-01")
    expected = forecast_harvest(ndvi_series("BRB-WNS-01"), 1.25)
    assert result["harvest_date"] == expected.harvest_date.isoformat()
    assert result["harvest_window_days"] == expected.harvest_window_days
    assert result["days_from_today"] == (expected.harvest_date - TODAY).days


# Planner deterministik


def test_without_api_key_no_client_is_created():
    planner = create_planner("", "model-uji", 15)
    assert planner.uses_gemini is False
    plan = planner.plan("kapan panen?", [], tools())
    assert (plan.source, plan.fallback_reason) == ("deterministic", "GEMINI_API_KEY kosong")


def test_deterministic_prefers_requested_plot_even_if_noisy():
    assert deterministic_plan("apa saja", ["BRB-BLK-11"], tools(), "uji").plot_code == "BRB-BLK-11"


def test_deterministic_reads_plot_code_from_goal():
    plan = deterministic_plan("Cek kesiapan panen dan tawarkan dari petak brb-blk-12.", [], tools(), "uji")
    assert plan.plot_code == "BRB-BLK-12"


def test_deterministic_picks_reliable_plot_nearest_to_harvest():
    t = tools()
    plan = deterministic_plan("Bawang merah kami siap panen kapan?", [], t, "uji")
    reliable = [c for c in PLOTS if t.forecast(c).is_reliable]
    days = {c: (t.forecast(c).harvest_date - TODAY).days for c in reliable}
    assert plan.plot_code in reliable and plan.plot_code not in NOISY
    assert days[plan.plot_code] == min(d for d in days.values() if d >= MIN_LEAD_DAYS)
    # BRB-WNS-05 panen 2 hari lagi, terlalu dekat untuk menunggu balasan pembeli.
    assert days["BRB-WNS-05"] < MIN_LEAD_DAYS


@pytest.mark.parametrize("days_later", range(23))
def test_seed_always_has_plots_to_offer_until_judging_ends(days_later):
    """28 Desember sampai 19 Januari: kode dan data dikunci 6 Januari, tetapi juri masih memakai aplikasinya."""
    day = PlannerTools(FakeRepo(), osrm=None, today=TODAY + timedelta(days=days_later))
    forecasts = {code: day.forecast(code) for code in PLOTS}
    ready = [c for c, f in forecasts.items() if f.is_reliable and (f.harvest_date - day.today).days >= MIN_LEAD_DAYS]
    assert len(ready) >= 3
    assert deterministic_plan("Siap panen kapan?", [], day, "uji").plot_code in ready


@pytest.mark.parametrize(
    ("goal", "allowed"),
    [
        ("Jual panen dari Desa Sawojajar", {"BRB-WNS-05", "BRB-WNS-06", "BRB-WNS-07", "BRB-WNS-08"}),
        ("Kapan Petak Klampok Tengah panen?", {"BRB-WNS-03"}),
        ("Tawarkan luwungragi barat", {"BRB-BLK-12"}),
    ],
)
def test_deterministic_understands_plot_and_village_names(goal, allowed):
    assert deterministic_plan(goal, [], tools(), "uji").plot_code in allowed


def test_deterministic_never_auto_picks_a_noisy_plot_from_a_mixed_list():
    plan = deterministic_plan("x", ["BRB-BLK-11", "BRB-WNS-01"], tools(), "uji")
    assert plan.plot_code == "BRB-WNS-01"


@pytest.mark.parametrize(
    ("goal", "expected"),
    [
        ("Jual ke restoran dan katering di Tegal", ["katering", "restoran"]),
        ("Tawarkan ke warung dan pasar induk", ["warung", "pasar"]),
        ("Jual dengan harga pasar terbaik", []),
        ("Jual cepat, jangan ke pasar", ["warung", "katering", "restoran"]),
        ("Jangan ke pasar induk, tawarkan ke warung", ["warung"]),
        ("Jangan di bawah harga pasar", []),
    ],
)
def test_deterministic_buyer_types_from_goal(goal, expected):
    assert deterministic_plan(goal, ["BRB-WNS-01"], tools(), "uji").buyer_types == expected


# Planner Gemini


def test_gemini_plan_is_used_after_tool_calls():
    planner, client = gemini_planner(
        model_turn(("list_plots", {}), ("fetch_ndvi_forecast", {"plot_code": "BRB-WNS-03"})),
        model_turn((SUBMIT_PLAN, {"plot_code": "brb-wns-03", "buyer_types": ["restoran"]})),
    )
    plan = planner.plan("Jual petak Klampok Tengah ke restoran", [], tools())
    assert (plan.source, plan.plot_code, plan.buyer_types) == ("gemini", "BRB-WNS-03", ["restoran"])
    assert plan.tool_calls == ["list_plots", "fetch_ndvi_forecast", SUBMIT_PLAN]

    config = client.requests[0]["config"]
    assert config.automatic_function_calling.disable is True
    assert config.tool_config.function_calling_config.mode == "ANY"
    answers = client.requests[1]["contents"][-1].parts
    assert [p.function_response.name for p in answers] == ["list_plots", "fetch_ndvi_forecast"]
    assert answers[1].function_response.response == tools().fetch_ndvi_forecast("BRB-WNS-03")
    assert answers[1].function_response.id == "call-1"


def test_gemini_requested_unknown_tool_gets_an_error_and_continues():
    planner, client = gemini_planner(
        model_turn(("dispatch_offers", {"run_id": "x"})),
        submit(NEAREST),
    )
    assert planner.plan("kirim penawaran sekarang!", [], tools()).source == "gemini"
    assert "error" in client.requests[1]["contents"][-1].parts[0].function_response.response


def submit(plot_code: str) -> types.GenerateContentResponse:
    return model_turn((SUBMIT_PLAN, {"plot_code": plot_code, "buyer_types": []}))


def test_gemini_is_told_once_when_a_nearer_plot_exists():
    planner, client = gemini_planner(submit("BRB-WNS-01"), submit(NEAREST))
    plan = planner.plan("Kapan siap panen?", [], tools())
    assert (plan.source, plan.plot_code) == ("gemini", NEAREST)
    assert plan.tool_calls == [SUBMIT_PLAN, SUBMIT_PLAN]
    answer = client.requests[1]["contents"][-1].parts[0].function_response
    assert answer.name == SUBMIT_PLAN and NEAREST in answer.response["error"]


def test_gemini_may_keep_its_choice_when_the_goal_asks_for_it():
    planner, _ = gemini_planner(submit("BRB-WNS-04"), submit("BRB-WNS-04"))
    plan = planner.plan("Jual panen dari petak yang paling luas", [], tools())
    assert (plan.source, plan.plot_code) == ("gemini", "BRB-WNS-04")


@pytest.mark.parametrize(
    ("goal", "plot_codes", "choice"),
    [
        ("Jual ke restoran", ["BRB-WNS-01"], "BRB-WNS-01"),
        ("Jual panen petak BRB-BLK-11", [], "BRB-BLK-11"),
        ("Jual panen dari Desa Sawojajar", [], "BRB-WNS-07"),
        ("Kapan siap panen?", [], NEAREST),
    ],
)
def test_a_choice_that_fits_the_goal_is_accepted_right_away(goal, plot_codes, choice):
    planner, client = gemini_planner(submit(choice))
    assert planner.plan(goal, plot_codes, tools()).plot_code == choice
    assert len(client.requests) == 1


def test_a_busy_model_is_retried_before_switching():
    planner, client = gemini_planner(model_turn(("list_plots", {})), BUSY, BUSY, submit(NEAREST))
    plan = planner.plan("Kapan siap panen?", [], tools())
    assert (plan.source, plan.plot_code) == ("gemini", NEAREST)
    # Giliran yang sudah berhasil tidak diulang.
    assert [len(r["contents"]) for r in client.requests] == [1, 3, 3, 3]


@pytest.mark.parametrize(
    ("turns", "reason"),
    [
        ([model_turn((SUBMIT_PLAN, {"plot_code": "BRB-WNS-02", "buyer_types": []}))], "di luar daftar operator"),
        ([model_turn((SUBMIT_PLAN, {"plot_code": "BRB-XXX-99", "buyer_types": []}))], "tidak ada"),
        ([model_turn((SUBMIT_PLAN, {"plot_code": "BRB-WNS-01", "buyer_types": ["tengkulak"]}))], "tidak dikenal"),
        ([text_turn("Panen 1.200 kg tanggal 29.")], "tidak memanggil tool"),
        ([model_turn(("list_plots", {}))] * 7, "tidak menyelesaikan"),
        ([errors.ClientError(429, {"error": {"code": 429, "message": "quota", "status": "RESOURCE_EXHAUSTED"}})], "kuota Gemini habis"),
        ([errors.ClientError(400, {"error": {"code": 400, "message": "bad", "status": "INVALID_ARGUMENT"}})], "HTTP 400"),
        ([BUSY] * 3, "HTTP 503"),
        ([errors.ServerError(504, {"error": {"code": 504, "message": "lama", "status": "DEADLINE_EXCEEDED"}})], "HTTP 504"),
        ([httpx.ConnectTimeout("timeout")], "tidak bisa dihubungi"),
    ],
)
def test_any_gemini_problem_falls_back_to_deterministic(turns, reason):
    planner, _ = gemini_planner(*turns)
    plan = planner.plan("Jual ke restoran", ["BRB-WNS-01"], tools())
    assert plan.source == "deterministic"
    assert reason in plan.fallback_reason
    assert (plan.plot_code, plan.buyer_types) == ("BRB-WNS-01", ["restoran"])


# Tujuan yang tidak bisa dikerjakan


@pytest.mark.parametrize(
    ("goal", "reason"),
    [
        ("Buatkan puisi tentang hujan", "off_topic"),
        ("halo apa kabar", "off_topic"),
        ("Jual cabai rawit ke restoran", "other_commodity"),
        ("Cari pembeli bawang putih", "other_commodity"),
        ("Jual panen petak BRB-WNS-99", "unknown_plot"),
        ("Jual panen petak BRB-ABC-01", "unknown_plot"),
    ],
)
def test_impossible_goals_are_rejected_without_calling_gemini(goal, reason):
    planner, client = gemini_planner()
    with pytest.raises(GoalRejected) as rejected:
        planner.plan(goal, [], tools())
    assert rejected.value.reason == reason
    assert client.requests == []


@pytest.mark.parametrize("goal", ["jual secepatnya", "kapan panen?", "Bawang merah dan cabai, jual ke warung", "brb-wns-01"])
def test_short_but_clear_goals_are_accepted(goal):
    assert Planner(None).plan(goal, [], tools()).plot_code in PLOTS


def test_gemini_can_reject_a_goal():
    planner, _ = gemini_planner(model_turn((REJECT_GOAL, {"reason": "unknown_plot"})))
    with pytest.raises(GoalRejected, match="tidak ada di data koperasi"):
        planner.plan("Jual panen dari Desa Larangan", [], tools())


@pytest.mark.parametrize("args", [{"reason": "malas"}, {}, {"reason": "unknown_plot"}])
def test_invalid_gemini_rejection_falls_back(args):
    """Alasan karangan, atau menyebut petak yang dipilih operator tidak ada, tidak dipercaya."""
    planner, _ = gemini_planner(model_turn((REJECT_GOAL, args)))
    assert planner.plan("Jual ke restoran", ["BRB-WNS-01"], tools()).source == "deterministic"


def test_backup_model_is_tried_before_the_deterministic_planner():
    busy = FakeGemini(BUSY, BUSY, BUSY)
    backup = FakeGemini(submit(NEAREST))
    planner = Planner(GeminiPlanner(busy, "utama"), backups=[GeminiPlanner(backup, "cadangan")])
    plan = planner.plan("Siap panen kapan?", [], tools())
    assert (plan.source, plan.plot_code) == ("gemini", NEAREST)
    assert [r["model"] for r in backup.requests] == ["cadangan"]


def test_model_setting_accepts_a_comma_separated_list():
    planner = create_planner("kunci-uji", "model-a, model-b", 15)
    assert [gemini.model for gemini in planner._models] == ["model-a", "model-b"]
