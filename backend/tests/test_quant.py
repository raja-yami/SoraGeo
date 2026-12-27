"""Modul kuantitatif: prediksi panen, guardrail ketidakpastian, LP alokasi, dan fallback rute."""

from datetime import date, timedelta

import httpx
import pytest
from tests.seed_replica import BUYERS, PLOTS, ndvi_series

from app.quant import optimizer as opt
from app.quant.ndvi_forecast import (
    CROPS,
    UNCERTAINTY_THRESHOLD_DAYS,
    InsufficientNdviData,
    NdviObservation,
    canopy_curve,
    fitted_ndvi,
    forecast_harvest,
)

HEALTHY = [code for code, plot in PLOTS.items() if not plot["is_noisy_demo"]]
NOISY = ["BRB-BLK-11", "BRB-BLK-12"]
PARAMS = opt.LogisticsParams()


def forecast(code: str):
    return forecast_harvest(ndvi_series(code), PLOTS[code]["area_ha"])


def template_series(
    harvest: date, noise=lambda i: 0.0, flags=lambda i: "good", days_left: int = 15
) -> list[NdviObservation]:
    """16 observasi lima harian yang berhenti days_left hari sebelum panen."""
    crop = CROPS["bawang_merah"]
    return [
        NdviObservation(
            harvest - timedelta(days=day),
            crop.ndvi_bare_soil + 0.4 * float(canopy_curve(crop.harvest_age_days - day, crop)) + noise(i),
            flags(i),
        )
        for i, day in enumerate(range(days_left + 75, days_left - 1, -5))
    ]


# Prediksi panen dan guardrail


def test_threshold_is_three_days():
    assert UNCERTAINTY_THRESHOLD_DAYS == 3.0


@pytest.mark.parametrize("code", HEALTHY)
def test_healthy_seed_plots_pass_the_guardrail(code):
    result = forecast(code)
    assert result.is_reliable is True
    assert result.harvest_window_days <= 3.0
    assert result.uncertainty_score < 0.5


@pytest.mark.parametrize("code", NOISY)
def test_noisy_seed_plots_are_blocked(code):
    result = forecast(code)
    assert result.is_reliable is False
    assert result.harvest_window_days > 3.0
    assert result.uncertainty_score > 0.5
    assert result.n_cloudy == 10


def test_blocking_comes_from_the_data_not_the_demo_flag():
    """Deret sehat yang diberi derau sebesar petak noisy juga harus diblokir."""
    clean = ndvi_series("BRB-WNS-01")
    noisy = [
        NdviObservation(o.obs_date, o.ndvi + (0.12 if i % 2 else -0.12), "cloudy")
        for i, o in enumerate(clean)
    ]
    assert forecast_harvest(clean, 1.25).is_reliable is True
    assert forecast_harvest(noisy, 1.25).is_reliable is False


def test_exact_template_series_recovers_the_harvest_date():
    harvest = date(2027, 1, 10)
    result = forecast_harvest(template_series(harvest), 1.0)
    assert result.harvest_date == harvest
    assert result.harvest_window_days == 0.0
    assert result.uncertainty_score == 0.0


def test_cloudy_observation_moves_the_estimate_less():
    harvest = date(2027, 1, 10)

    def outlier(i):
        return -0.2 if i == 11 else 0.0

    as_good = forecast_harvest(template_series(harvest, outlier), 1.0)
    as_cloudy = forecast_harvest(template_series(harvest, outlier, lambda i: "cloudy" if i == 11 else "good"), 1.0)
    error = lambda f: abs((f.harvest_date - harvest).days)  # noqa: E731
    assert error(as_cloudy) < error(as_good)
    assert as_cloudy.harvest_window_days < as_good.harvest_window_days


def test_ndvi_curve_rises_then_falls_before_harvest():
    crop = CROPS["bawang_merah"]
    vegetative, bulbing, harvest = (float(canopy_curve(age, crop)) for age in (20, 42, crop.harvest_age_days))
    assert vegetative < bulbing
    assert harvest < bulbing / 2


def test_declining_ndvi_means_harvest_is_closer_not_further():
    """NDVI yang sama besar di sisi naik dan sisi turun harus dibaca sebagai umur yang berbeda."""
    harvest = date(2027, 1, 10)
    young = forecast_harvest(template_series(harvest, days_left=32), 1.0)
    ripening = forecast_harvest(template_series(harvest, days_left=4), 1.0)
    assert young.harvest_date == ripening.harvest_date == harvest


def test_younger_crops_have_wider_intervals():
    def noise(i):
        return 0.02 if i % 2 else -0.02

    windows = [
        forecast_harvest(template_series(date(2027, 1, 10), noise, days_left=left), 1.0).harvest_window_days
        for left in (5, 15, 25, 35)
    ]
    assert windows == sorted(windows)
    assert windows[0] < UNCERTAINTY_THRESHOLD_DAYS < windows[-1]


def test_bare_field_is_not_forecast():
    bare = [NdviObservation(date(2026, 12, 1) + timedelta(days=5 * i), 0.18) for i in range(8)]
    with pytest.raises(InsufficientNdviData, match="Tajuk"):
        forecast_harvest(bare, 1.0)


def test_fitted_curve_passes_through_the_observations():
    series = template_series(date(2027, 1, 10))
    result = forecast_harvest(series, 1.0)
    assert [fitted_ndvi(result, o.obs_date) for o in series] == pytest.approx([o.ndvi for o in series], abs=0.002)


def test_volume_follows_area_and_interval_contains_the_estimate():
    result = forecast("BRB-WNS-01")
    assert result.volume_kg == round(1.25 * 10_230, -1)
    assert result.volume_ci_low_kg < result.volume_kg < result.volume_ci_high_kg
    assert forecast("BRB-BLK-11").volume_ci_low_kg / forecast("BRB-BLK-11").volume_kg < (
        result.volume_ci_low_kg / result.volume_kg
    )


def test_uncertainty_score_is_one_half_at_the_threshold():
    result = forecast("BRB-WNS-01")
    w = result.harvest_window_days
    assert result.uncertainty_score == pytest.approx(w / (w + 3.0), abs=0.01)


def test_too_few_observations_is_an_explicit_error():
    with pytest.raises(InsufficientNdviData):
        forecast_harvest(ndvi_series("BRB-WNS-01")[:3], 1.25)


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [({"area_ha": 0}, "Luas"), ({"commodity": "cabai"}, "Komoditas")],
)
def test_invalid_input_is_rejected(kwargs, message):
    with pytest.raises(ValueError, match=message):
        forecast_harvest(ndvi_series("BRB-WNS-01"), **{"area_ha": 1.0, **kwargs})


# Jarak dan OSRM


def osrm_with(handler) -> opt.OsrmClient:
    def http_get(url, **kwargs):
        response = handler(url, **kwargs)
        response.request = httpx.Request("GET", url)
        return response

    return opt.OsrmClient("https://osrm.example", http_get=http_get)


def test_haversine_and_road_factor():
    one_degree = opt.haversine_km((0.0, 0.0), (1.0, 0.0))
    assert one_degree == pytest.approx(111.195, abs=0.01)
    assert opt.fallback_road_km((0.0, 0.0), (1.0, 0.0)) == pytest.approx(one_degree * 1.3)


def test_osrm_unreachable_falls_back_to_haversine():
    def unreachable(url, **_):
        raise httpx.ConnectError("tidak terjangkau")

    osrm = opt.OsrmClient("https://osrm.example", http_get=unreachable)
    origin, point = (108.99, -6.88), (109.04, -6.87)
    distances, source = opt.road_distances_km(origin, [point], osrm)
    assert source == opt.HAVERSINE_FALLBACK
    assert distances[0] == pytest.approx(opt.haversine_km(origin, point) * 1.3)

    route = opt.build_route(origin, [point], osrm)["features"][0]
    assert route["properties"]["routing_source"] == opt.HAVERSINE_FALLBACK
    assert route["geometry"]["coordinates"][0] == [108.99, -6.88]


@pytest.mark.parametrize(
    "response",
    [httpx.Response(500), httpx.Response(200, json={"code": "NoRoute"}), httpx.Response(200, text="bukan json")],
)
def test_bad_osrm_answers_fall_back(response):
    osrm = osrm_with(lambda url, **_: response)
    assert opt.road_distances_km((0, 0), [(0.1, 0)], osrm)[1] == opt.HAVERSINE_FALLBACK
    assert osrm.route([(0, 0), (0.1, 0)]) is None


def test_osrm_answers_are_used():
    def handler(url, **kwargs):
        if "/table/" in url:
            assert kwargs["params"]["sources"] == "0"
            return httpx.Response(200, json={"code": "Ok", "distances": [[0, 8000, None]]})
        return httpx.Response(
            200,
            json={
                "code": "Ok",
                "routes": [{"distance": 12345, "duration": 900, "geometry": {"type": "LineString", "coordinates": [[0, 0], [0.1, 0]]}}],
            },
        )

    osrm = osrm_with(handler)
    distances, source = opt.road_distances_km((0, 0), [(0.05, 0), (0.1, 0)], osrm)
    assert distances[0] == 8.0
    assert distances[1] == pytest.approx(opt.fallback_road_km((0, 0), (0.1, 0)))  # Titik tak terjangkau.
    assert source == opt.HAVERSINE_FALLBACK

    route = opt.build_route((0, 0), [(0.1, 0)], osrm)["features"][0]["properties"]
    assert route == {"total_distance_km": 12.3, "est_duration_min": 15, "routing_source": "osrm"}


def test_disabled_osrm_makes_no_requests():
    def forbidden(*_args, **_kwargs):
        raise AssertionError("tidak boleh memanggil OSRM")

    osrm = opt.OsrmClient("", http_get=forbidden)
    assert opt.road_distances_km((0, 0), [(0.1, 0)], osrm)[1] == opt.HAVERSINE_FALLBACK


# Harga dan LP


@pytest.mark.parametrize(
    ("max_price", "market_max", "expected"),
    [(34500, 35000, 34000), (32300, 35000, 32000), (36000, 33000, 33000), (31000, 35000, None), (None, 35000, None)],
)
def test_offer_price(max_price, market_max, expected):
    assert opt.offer_price_per_kg(max_price, 32000, market_max, 500) == expected


def test_lp_fills_highest_margin_first_within_caps():
    amounts = opt.solve_allocation(500, [10, 30, 20], [300, 300, 300])
    assert amounts.tolist() == pytest.approx([0, 300, 200])


def test_lp_without_supply_or_buyers():
    assert opt.solve_allocation(0, [10], [100]).tolist() == [0]
    assert opt.solve_allocation(100, [], []).tolist() == []


def seed_plan(available_kg=10_000, buyers=BUYERS):
    plot = PLOTS["BRB-WNS-01"]
    return opt.plan_distribution((plot["lon"], plot["lat"]), buyers, available_kg, 32000, 35000, osrm=None)


def test_plan_on_seed_data_respects_every_constraint():
    plan = seed_plan()
    allocations = plan.allocations
    by_id = {b.buyer_id: b for b in BUYERS}
    assert len(allocations) >= 2
    assert sum(a["allocated_kg"] for a in allocations) <= PARAMS.capacity_kg
    for a in allocations:
        buyer = by_id[a["buyer_id"]]
        assert 0 < a["allocated_kg"] <= buyer.demand_kg
        assert 32000 <= a["offer_price_per_kg"] <= buyer.max_price_per_kg
        cost = round(a["allocated_kg"] * (PARAMS.handling_cost_per_kg + PARAMS.freight_cost_per_kg_km * a["distance_km"]))
        assert a["est_logistics_cost"] == cost
        assert a["est_net_margin"] == a["allocated_kg"] * a["offer_price_per_kg"] - cost
    margins = [a["est_net_margin"] for a in allocations]
    assert margins == sorted(margins, reverse=True)

    route = plan.route_geojson["features"][0]
    assert route["geometry"]["type"] == "LineString"
    assert route["geometry"]["coordinates"][0] == [round(PLOTS["BRB-WNS-01"]["lon"], 6), round(PLOTS["BRB-WNS-01"]["lat"], 6)]
    assert len(route["geometry"]["coordinates"]) == len(allocations) + 1
    assert route["properties"]["routing_source"] == plan.distance_source == opt.HAVERSINE_FALLBACK


def test_plan_never_offers_more_than_the_low_estimate():
    assert sum(a["allocated_kg"] for a in seed_plan(available_kg=300).allocations) <= 300


def test_unprofitable_buyers_are_left_out():
    far = opt.Buyer("far", "Jauh Sekali", "pasar", 140.0, -6.0, 500, 33000)
    plan = seed_plan(buyers=[far])
    assert plan.eligible_count == 0
    assert plan.allocations == []
    assert plan.route_geojson is None
