"""Cerminan state run di tabel agent_runs. Checkpoint LangGraph tetap sumber kebenaran.

RunSyncedGraph membungkus graf hasil compile: setiap invoke, baik dari routes_agent maupun dari
continue_run milik P4, diakhiri UPSERT agent_runs. Graf selalu berhenti di akhir invoke (di
interrupt atau di END), jadi ini memenuhi aturan "sinkron setiap kali graf berhenti".
"""

import logging
from typing import Any
from uuid import UUID

from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

logger = logging.getLogger(__name__)

# Urutan dan nama kunci respons run, sama dengan docs/api-contract.md bagian 3.
_NULLABLE = ("forecast", "route_geojson", "uncertainty_alert", "final_order")
_LISTS = ("trace_logs", "allocations", "buyer_replies")


def thread_id_for(run_id: UUID | str) -> str:
    return f"thread-{run_id}"


def thread_config(run_id: UUID | str) -> dict[str, Any]:
    return {"configurable": {"thread_id": thread_id_for(run_id)}}


def run_response(values: dict[str, Any]) -> dict[str, Any]:
    """Bentuk AgentRunResponse dari state graf atau baris agent_runs. Kunci internal dibuang."""
    return {
        "run_id": str(values["run_id"]),
        "thread_id": values.get("thread_id") or thread_id_for(values["run_id"]),
        "status": values["status"],
        "goal": values["goal"],
        "trace_logs": values.get("trace_logs") or [],
        "forecast": values.get("forecast"),
        "allocations": values.get("allocations") or [],
        "route_geojson": values.get("route_geojson"),
        "uncertainty_alert": values.get("uncertainty_alert"),
        "buyer_replies": values.get("buyer_replies") or [],
        "final_order": values.get("final_order"),
    }


def upsert_run(pool: ConnectionPool, values: dict[str, Any]) -> None:
    run = run_response(values)
    plot_code = (run["forecast"] or {}).get("plot_code") or (values.get("plan") or {}).get("plot_code")
    with pool.connection() as conn:
        conn.execute(
            """
            INSERT INTO agent_runs (run_id, plot_code, goal, status, trace_logs, forecast, allocations,
                                    route_geojson, uncertainty_alert, buyer_replies, final_order)
            VALUES (%(run_id)s, %(plot_code)s, %(goal)s, %(status)s, %(trace_logs)s, %(forecast)s,
                    %(allocations)s, %(route_geojson)s, %(uncertainty_alert)s, %(buyer_replies)s,
                    %(final_order)s)
            ON CONFLICT (run_id) DO UPDATE SET
                plot_code = EXCLUDED.plot_code,
                goal = EXCLUDED.goal,
                status = EXCLUDED.status,
                trace_logs = EXCLUDED.trace_logs,
                forecast = EXCLUDED.forecast,
                allocations = EXCLUDED.allocations,
                route_geojson = EXCLUDED.route_geojson,
                uncertainty_alert = EXCLUDED.uncertainty_alert,
                buyer_replies = EXCLUDED.buyer_replies,
                final_order = EXCLUDED.final_order
            """,
            {
                "run_id": run["run_id"],
                "plot_code": plot_code,
                "goal": run["goal"],
                "status": run["status"],
                **{key: Jsonb(run[key]) for key in _LISTS},
                **{key: None if run[key] is None else Jsonb(run[key]) for key in _NULLABLE},
            },
        )


def load_run(pool: ConnectionPool, run_id: UUID) -> dict[str, Any] | None:
    with pool.connection() as conn:
        row = conn.execute(
            """
            SELECT run_id, goal, status, trace_logs, forecast, allocations, route_geojson,
                   uncertainty_alert, buyer_replies, final_order
            FROM agent_runs WHERE run_id = %s
            """,
            (run_id,),
        ).fetchone()
    return None if row is None else run_response(row)


class RunSyncedGraph:
    """Graf hasil compile yang menyinkronkan agent_runs setelah setiap invoke."""

    def __init__(self, graph: Any, pool: ConnectionPool) -> None:
        self._graph = graph
        self._pool = pool

    def invoke(self, input: Any, config: dict[str, Any], **kwargs: Any) -> Any:
        try:
            return self._graph.invoke(input, config, **kwargs)
        finally:
            # Juga setelah galat, supaya agent_runs memuat langkah terakhir yang sempat tersimpan.
            self.sync(config)

    def get_state(self, config: dict[str, Any], **kwargs: Any) -> Any:
        return self._graph.get_state(config, **kwargs)

    def sync(self, config: dict[str, Any]) -> None:
        """Gagal sinkron tidak menggagalkan invoke: checkpoint sudah tersimpan dan sinkron
        berikutnya akan memperbaikinya."""
        try:
            values = self._graph.get_state(config).values
            if values.get("run_id"):
                upsert_run(self._pool, values)
        except Exception:
            logger.exception("Gagal menyinkronkan agent_runs untuk %s.", config["configurable"]["thread_id"])

    def discard(self, run_id: UUID) -> None:
        """Hapus run yang ditolak sebelum mulai, supaya tidak tertinggal berstatus running."""
        self._graph.checkpointer.delete_thread(thread_id_for(run_id))
        with self._pool.connection() as conn:
            conn.execute("DELETE FROM agent_runs WHERE run_id = %s", (run_id,))

    def __getattr__(self, name: str) -> Any:
        return getattr(self._graph, name)
