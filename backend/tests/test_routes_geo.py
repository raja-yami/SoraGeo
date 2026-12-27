"""GET /api/geo/* langsung dari PostGIS hasil db/schema.sql + db/seed.sql."""

import pytest
from tests.seed_replica import BUYERS, MARKET_PRICE, PLOTS, ndvi_series

from app.geo.repository import PILOT_CENTER, GeoRepository
from app.quant.ndvi_forecast import forecast_harvest
from app.quant.optimizer import haversine_km

PLOT_KEYS = {"id", "code", "name", "village", "district", "commodity", "area_ha", "latest_ndvi", "latest_obs_date", "is_noisy_demo", "est_harvest_date"}
BUYER_KEYS = {"id", "osm_id", "name", "buyer_type", "city", "demand_kg_per_week", "max_price_per_kg", "contact_channel", "contact_value"}


def test_plots_match_contract_and_seed(app_client):
    body = app_client.get("/api/geo/plots").json()
    assert body["type"] == "FeatureCollection"
    assert len(body["features"]) == 12
    for feature in body["features"]:
        props = feature["properties"]
        seed = PLOTS[props["code"]]
        assert set(props) == PLOT_KEYS
        assert feature["geometry"] == {"type": "Polygon", "coordinates": [seed["ring"]]}
        assert (props["id"], props["area_ha"], props["is_noisy_demo"]) == (seed["id"], seed["area_ha"], seed["is_noisy_demo"])
        assert (props["latest_ndvi"], props["latest_obs_date"]) == (seed["latest_ndvi"], seed["latest_obs_date"])
        forecast = forecast_harvest(ndvi_series(props["code"]), seed["area_ha"])
        assert props["est_harvest_date"] == (None if seed["is_noisy_demo"] else forecast.harvest_date.isoformat())


def test_plot_ndvi_returns_observations_and_the_fitted_curve(app_client):
    body = app_client.get("/api/geo/plots/brb-wns-01/ndvi").json()
    expected = forecast_harvest(ndvi_series("BRB-WNS-01"), 1.25)
    assert (body["plot_code"], body["source"], body["is_reliable"]) == ("BRB-WNS-01", "simulasi", True)
    assert (body["harvest_date"], body["harvest_window_days"]) == (
        expected.harvest_date.isoformat(), expected.harvest_window_days,
    )
    assert [o["ndvi"] for o in body["observations"]] == [o.ndvi for o in ndvi_series("BRB-WNS-01")]
    values = [point["ndvi"] for point in body["curve"]]
    peak = values.index(max(values))
    assert 0 < peak < len(values) - 1
    assert body["curve"][-1]["date"] > body["harvest_date"]


def test_plot_ndvi_of_an_unknown_plot(app_client):
    response = app_client.get("/api/geo/plots/BRB-XXX-99/ndvi")
    assert (response.status_code, response.json()["error_code"]) == (404, "PLOT_NOT_FOUND")


def test_seed_replica_matches_database(app_client):
    """Tes tanpa database memakai seed_replica.py; pastikan isinya sama dengan seed.sql."""
    repo = GeoRepository(app_client.app.state.pool)
    for code in PLOTS:
        assert repo.ndvi_observations(code) == ndvi_series(code), code
    assert sorted(repo.buyers(), key=lambda b: b.buyer_id) == sorted(BUYERS, key=lambda b: b.buyer_id)


def test_buyers_match_contract(app_client):
    features = app_client.get("/api/geo/buyers").json()["features"]
    assert len(features) == 8
    seed = {b.buyer_id: b for b in BUYERS}
    for feature in features:
        props = feature["properties"]
        assert set(props) == BUYER_KEYS
        assert feature["geometry"] == {"type": "Point", "coordinates": [seed[props["id"]].lon, seed[props["id"]].lat]}
    first = next(f["properties"] for f in features if f["properties"]["id"].endswith("01"))
    assert (first["demand_kg_per_week"], first["max_price_per_kg"], first["osm_id"]) == (350, 34500, 891234501)


def test_buyers_radius_is_measured_from_the_pilot_center(app_client):
    ids = {f["properties"]["id"] for f in app_client.get("/api/geo/buyers?radius_km=10").json()["features"]}
    expected = {b.buyer_id for b in BUYERS if haversine_km(PILOT_CENTER, (b.lon, b.lat)) <= 10}
    assert ids == expected and 0 < len(ids) < 8


def test_buyers_filter_by_type(app_client):
    features = app_client.get("/api/geo/buyers?buyer_type=restoran").json()["features"]
    assert {f["properties"]["buyer_type"] for f in features} == {"restoran"}
    assert len(features) == sum(b.buyer_type == "restoran" for b in BUYERS)


@pytest.mark.parametrize("query", ["buyer_type=tengkulak", "radius_km=0", "radius_km=-5"])
def test_invalid_buyer_query(app_client, query):
    response = app_client.get(f"/api/geo/buyers?{query}")
    assert (response.status_code, response.json()["error_code"]) == (422, "VALIDATION_ERROR")


def test_market_price_is_latest_snapshot(app_client):
    body = app_client.get("/api/geo/market-prices?commodity=bawang_merah").json()
    assert body == {**MARKET_PRICE, "recorded_at": "2026-12-24T08:00:00+07:00"}


def test_unknown_commodity_has_no_price(app_client):
    response = app_client.get("/api/geo/market-prices?commodity=cabai_rawit")
    assert (response.status_code, response.json()["error_code"]) == (404, "MARKET_PRICE_NOT_FOUND")
