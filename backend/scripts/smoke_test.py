"""Uji alur penuh ke server yang sedang berjalan, persis seperti yang dicoba juri.

    python scripts/smoke_test.py https://api-kalian.up.railway.app

Jalankan setelah deploy, sebelum merekam video, dan sesekali sampai 19 Januari 2027.
Setiap pemanggilan membuat run baru dan memakai kuota Gemini.
"""

import sys
import time

import httpx

HEALTHY_PLOT = "BRB-WNS-01"
NOISY_PLOT = "BRB-BLK-11"
AGENT_TIMEOUT_SECONDS = 90


class CheckFailed(Exception):
    pass


def expect(condition: bool, problem: str) -> None:
    if not condition:
        raise CheckFailed(problem)


def call(client: httpx.Client, method: str, path: str, **kwargs) -> dict:
    response = client.request(method, path, **kwargs)
    expect(response.status_code == 200, f"{method} {path} membalas {response.status_code}: {response.text[:200]}")
    return response.json()


def wait_while(client: httpx.Client, run: dict, status: str) -> dict:
    """Tunggu run meninggalkan status itu, atau sampai batas waktunya habis."""
    deadline = time.monotonic() + AGENT_TIMEOUT_SECONDS
    while run["status"] == status and time.monotonic() < deadline:
        time.sleep(1)
        run = call(client, "GET", f"/api/agent/runs/{run['run_id']}")
    return run


def start(client: httpx.Client, plot: str) -> dict:
    goal = f"Bawang merah petak {plot} siap panen kapan dan dijual ke siapa?"
    run = call(client, "POST", "/api/agent/runs", json={"goal": goal, "plot_codes": [plot]})
    return wait_while(client, run, "running")


def check_health(client: httpx.Client) -> str:
    health = call(client, "GET", "/health")
    expect(health["agent"] == "ok", "graf agen belum aktif")
    return "server, database, dan agen siap"


def check_map_data(client: httpx.Client) -> str:
    plots = call(client, "GET", "/api/geo/plots")["features"]
    buyers = call(client, "GET", "/api/geo/buyers")["features"]
    price = call(client, "GET", "/api/geo/market-prices")["reference_price_per_kg"]
    expect(bool(plots) and bool(buyers) and price > 0, "data peta atau harga kosong")
    rupiah = f"Rp{price:,}".replace(",", ".")
    return f"{len(plots)} petak, {len(buyers)} pembeli, harga acuan {rupiah}"


def check_full_order(client: httpx.Client) -> str:
    run = start(client, HEALTHY_PLOT)
    path = f"/api/agent/runs/{run['run_id']}"
    expect(run["status"] == "waiting_gate_1", f"status {run['status']}, seharusnya berhenti di Gate 1")

    early = client.get(f"{path}/offers")
    expect(early.status_code == 404, "penawaran sudah ada sebelum Gate 1 disetujui")

    offers = call(client, "POST", f"{path}/approve-gate-1", json={"decision": "approve"})["offers"]
    expect(len(offers) >= 2, f"hanya {len(offers)} pembeli, skenario demo butuh minimal 2")
    tokens = [offer["portal_path"].rsplit("/", 1)[1] for offer in offers]

    first = call(client, "GET", f"/api/offers/{tokens[0]}")
    counter = {
        "offer_token": tokens[0],
        "action": "counter",
        "agreed_kg": first["offered_kg"],
        "agreed_price_per_kg": first["offered_price_per_kg"] - 500,
    }
    call(client, "POST", "/api/webhooks/buyer-reply", json=counter)
    status = call(client, "GET", path)["status"]
    expect(status == "waiting_buyer", f"baru satu pembeli membalas, tetapi status sudah {status}")

    for token in tokens[1:]:
        call(client, "POST", "/api/webhooks/buyer-reply", json={"offer_token": token, "action": "accept"})
    # Agen dilanjutkan di latar setelah balasan terakhir dijawab.
    run = wait_while(client, call(client, "GET", path), "waiting_buyer")
    expect(run["status"] == "waiting_gate_2", f"status {run['status']}, seharusnya berhenti di Gate 2")
    expect(run["final_order"] is None, "pesanan sudah terkunci sebelum Gate 2 disetujui")

    done = call(client, "POST", f"{path}/approve-gate-2", json={"decision": "confirm_order"})
    expect(done["status"] == "completed", f"status akhir {done['status']}")
    return f"{len(offers)} pembeli, pesanan {done['final_order']['order_code']} terkunci"


def check_guardrail(client: httpx.Client) -> str:
    run = start(client, NOISY_PLOT)
    expect(run["status"] == "rejected_uncertainty", f"petak meragukan malah berstatus {run['status']}")
    return f"petak {NOISY_PLOT} ditolak, tiket {run['uncertainty_alert']['ticket_code']}"


CHECKS = {
    "Kesehatan server": check_health,
    "Data peta": check_map_data,
    "Skenario 1, dua gerbang": check_full_order,
    "Skenario 2, data meragukan": check_guardrail,
}


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("Pakai: python scripts/smoke_test.py <URL backend>")
    failures = 0
    with httpx.Client(base_url=sys.argv[1].rstrip("/"), timeout=AGENT_TIMEOUT_SECONDS) as client:
        for name, check in CHECKS.items():
            started = time.monotonic()
            try:
                result = f"LOLOS  {name}: {check(client)}"
            except (CheckFailed, httpx.HTTPError, KeyError, ValueError) as exc:
                failures += 1
                result = f"GAGAL  {name}: {type(exc).__name__}: {exc}"
            print(f"{result} ({time.monotonic() - started:.1f} dtk)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
