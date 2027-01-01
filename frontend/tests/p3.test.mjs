// From frontend: node --test tests/p3.test.mjs (Node 22.15+).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { compileFunction } from "node:vm";
import { setImmediate as flush } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Compile the real components in memory, without a Next server or a DOM.
const src = new URL("../src/", import.meta.url).href;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.startsWith(src) && name.startsWith(".")) {
      for (const ext of [".ts", ".tsx"]) {
        const url = new URL(name + ext, context.parentURL);
        if (existsSync(url)) return { url: url.href, shortCircuit: true };
      }
    }
    return next(name, context);
  },
  load(url, context, next) {
    if (url.endsWith(".css")) return { shortCircuit: true, format: "module", source: "" };
    if (!url.startsWith(src)) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      fileName: url,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    return { shortCircuit: true, format: "module", source: outputText };
  },
});
const { parseAmount } = await import("../src/components/ui.tsx");
const { ApprovalGate1 } = await import("../src/components/ApprovalGate1.tsx");
const { AgentInput } = await import("../src/components/AgentInput.tsx");
const { watchLegend, mapFailure } = await import("../src/components/MapView.tsx");
const decision = await import("../src/lib/decision.ts");
const { resolveDecision } = decision;
const { offerState, OfferNote } = await import("../src/components/BuyerReplyPortal.tsx");
const { HarvestWindow } = await import("../src/components/HarvestWindow.tsx");
const { ApprovalGate2 } = await import("../src/components/ApprovalGate2.tsx");
const { CompletedOutcome, RejectedOutcome } = await import("../src/components/RunOutcome.tsx");
const { TraceLogPanel } = await import("../src/components/TraceLogPanel.tsx");
const format = await import("../src/lib/format.ts");
const legend = await import("../src/lib/map-legend.ts");
const { OfferList } = await import("../src/components/BuyerOffersPanel.tsx");
hooks.deregister();

test("F-04 grouped, pasted and fractional amounts", () => {
  for (const [text, value] of [["1.000.000", 1e6], ["1000000", 1e6], ["33.000", 33000],
    ["999.999", 999999], ["0", 0], ["", 0]]) {
    assert.equal(parseAmount(text, 0), value);
  }
  assert.equal(parseAmount("12,5", 2), 12.5);
  assert.equal(parseAmount("2.500,01", 2), 2500.01);
  assert.equal(parseAmount("12,5", 0), null);
  for (const text of ["1.000.001", "10000000", "1.000.000,01", "12.5", "12,", "1,2,3",
    "12,345", "33.00", "-1", "Rp 12", "1e3", "0.125"]) {
    assert.equal(parseAmount(text, 2), null, text);
  }
});

test("F-04 zero skips a buyer but cannot skip everyone", () => {
  function button(amounts) {
    const allocations = amounts.map((allocated_kg, buyer_id) => ({
      allocated_kg, buyer_id, buyer_type: "pasar", offer_price_per_kg: 33000,
      distance_km: 2, est_logistics_cost: 0,
    }));
    return renderToStaticMarkup(createElement(ApprovalGate1, {
      run: { allocations, forecast: null }, buyers: { features: [] },
    })).match(/<button[^>]*>Setujui untuk diperiksa ulang/)[0];
  }
  assert.match(button([0, 0]), / disabled=/);
  assert.match(button([0, 0.5]), / disabled=/);
  assert.doesNotMatch(button([0, 12.5]), / disabled=/);
});

const allocation = { buyer_id: "1", buyer_name: "Buyer1", buyer_type: "pasar",
  distance_km: 5.4, allocated_kg: 120, offer_price_per_kg: 33003, est_logistics_cost: 27720 };
const item = { buyer_id: "1", buyer_name: "Buyer1", agreed_kg: 1.5, agreed_price_per_kg: 33003 };
const order = { order_code: "ORD-1", locked_at: "2027-01-01T00:00:00Z",
  items: [item], total_volume_kg: 1.5, total_value_idr: 49504 };
const previous = { run_id: "a", status: "waiting_gate_1" };
const run = (status, extra) => ({ ...previous, status, ...extra });
for (const gate of ["waiting_gate_1", "waiting_gate_2"]) {
  test("F-03 " + gate + " unknown/conflict never reopens stale gate", () => {
    for (const result of ["unknown", "conflict"]) {
      const pending = { gate, result };
      for (const latest of [undefined, previous, run(gate), run("running"),
        run("completed"), run("rejected_uncertainty"), run("cancelled", { run_id: "b" })]) {
        assert.equal(resolveDecision(run(gate), pending, latest), null);
      }
      for (const latest of [run("cancelled"), run("completed", { final_order: order }),
        run("rejected_uncertainty", { uncertainty_alert: {} })]) {
        assert.equal(resolveDecision(run(gate), pending, latest), latest);
      }
    }
  });
}

test("F-03 accepted decisions survive missing or stale GET", () => {
  const pending = { gate: previous.status, result: "accepted", receipt: run("waiting_gate_2") };
  assert.equal(resolveDecision(previous, pending), null);
  assert.equal(resolveDecision(previous, pending, run("waiting_buyer")), null);
  const gate2 = run("waiting_gate_2");
  assert.equal(resolveDecision(previous, pending, gate2), gate2);
  const final_order = order;
  for (const latest of [undefined, previous, gate2, run("completed"), run("cancelled")]) {
    const result = resolveDecision(gate2, {
      gate: gate2.status, result: "accepted", receipt: run("completed", { final_order }),
    }, latest);
    assert.equal(result.final_order, final_order);
    assert.equal(result.status, "completed");
  }
  assert.equal(resolveDecision(previous, { ...pending, receipt: run("cancelled") }, gate2).status, "cancelled");
});

test("F-15 trimmed goal and UX-03 selected plot", () => {
  const properties = { code: "BRB-BLK-11", name: "Luwungragi Selatan 3",
    village: "Luwungragi", area_ha: 1.25, latest_obs_date: "2026-12-20" };
  function form(goal) {
    return renderToStaticMarkup(createElement(AgentInput, {
      goal, plots: { features: [{ properties }] }, plotCode: properties.code,
      onPlotChange() {}, onGoalChange() {},
    }));
  }
  for (const goal of ["  ", " a ", " ab ", " \u{1F331}a "]) {
    assert.match(form(goal), /minimal 3 karakter/);
    assert.match(form(goal), /<button[^>]* disabled=/);
  }
  const html = form(" abc ");
  assert.doesNotMatch(html, / disabled=|goal-error/);
  assert.match(html, /Biar agen yang memilih/);
  assert.match(html, /<optgroup label="Desa Luwungragi">/);
  assert.match(html, /BRB-BLK-11" selected="">Luwungragi Selatan 3/);
  assert.match(html, />BRB-BLK-11</);
  assert.match(html, /Luas 1,25 ha/);
});

test("UX-01 breakpoint updates only on crossing and detaches", () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  let open;
  const dispose = watchLegend(media, (value) => { open = value; });
  assert.equal(open, false);
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  assert.equal(open, true);
  open = false;
  media.dispatchEvent(new Event("resize"));
  assert.equal(open, false);
  open = true;
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  assert.equal(open, false);
  dispose();
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  assert.equal(open, false);
});

test("F-12 single tile, failed style and missing WebGL", () => {
  for (const mode of ["primary", "raster"]) {
    assert.equal(mapFailure(mode, "tile"), mode);
    assert.equal(mapFailure(mode, "webgl"), "unavailable");
  }
  assert.equal(mapFailure("primary", "style"), "raster");
  assert.equal(mapFailure("raster", "style"), "unavailable");
});

// Execute actual component callbacks/effects with in-memory hooks, timers and HTTP.
// No DOM, React internals, server, or browser required.
function harness(file, props, { fetch, maplibre, storage = new Map(), crypto, events = new EventTarget(), BroadcastChannel, component = file } = {}) {
  const slots = [], timers = new Map();
  let cursor, effects, nodes;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }];
    },
    useMemo(fn) { return fn(); },
    useRef(current) { return slots[cursor++] ??= { current }; },
    useCallback(fn) { return slots[cursor++] ??= fn; },
    useEffect(effect, deps) {
      const i = cursor++, last = slots[i];
      if (last && deps.every((v, j) => Object.is(v, last.deps[j]))) return;
      effects.push(() => {
        last?.cleanup?.();
        slots[i] = { deps, cleanup: effect() };
      });
    },
  };
  function jsx(type, props) {
    if (props.ref && type === "div") props.ref.current = { dataset: {} };
    if (file === "NdviChart" && typeof type === "function") return type(props);
    nodes.push({ type, props });
    return props;
  }
  const imports = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx },
    "../lib/decision": decision, "../lib/format": format, "../lib/map-legend": legend,
    "maplibre-gl": maplibre,
  };
  const globals = {
    require: name => imports[name] ?? {},
    fetch, process: { env: {} }, window: { crypto, BroadcastChannel,
      addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
      sessionStorage: { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v) },
      history: { replaceState() {} }, matchMedia: () => new EventTarget(),
    },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  function load(path) {
    const url = new URL(path, src);
    const { outputText } = ts.transpileModule(readFileSync(url, "utf8"), {
      fileName: path, compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    const exports = {};
    compileFunction(outputText, ["exports", ...Object.keys(globals)])(exports, ...Object.values(globals));
    return exports;
  }
  imports["../lib/api"] = load("lib/api.ts");
  if (file === "ApprovalGate1" || file === "BuyerReplyPortal") imports["./ui"] = load("components/ui.tsx");
  const Component = load("components/" + file + ".tsx")[component];
  return {
    render() {
      cursor = 0;
      effects = [];
      nodes = [];
      Component(props);
      effects.forEach(start => start());
    },
    text: () => nodes.flatMap(n => [n.props.children].flat(2)).filter(v => typeof v === "string").join(" "),
    find: predicate => nodes.find(({ type, props }) => predicate(props, type))?.props,
    stage: () => nodes.find(node => node.props.onGate1)?.props,
    gateProps() {
      const stage = nodes.find(node => node.props.onGate1);
      return stage.type(stage.props);
    },
    manual: () => nodes.find(node => node.props.children === "Periksa status")?.props.onClick,
    slow: () => nodes.some(node => node.props.role === "status"),
    timers,
    async tick(ms) {
      const entry = [...timers].find(([, delay]) => delay === ms);
      assert.ok(entry, "expected timer " + ms);
      timers.delete(entry[0]);
      entry[0]();
      await flush();
    },
  };
}

async function dashboard(status, receipt, storage) {
  const id = "a", calls = [], reads = [run(status)];
  const ui = harness("Dashboard", { initialRunId: id }, {
    storage,
    async fetch(url, init) {
      if (!url.includes("/runs/")) return Response.json({ features: [] });
      calls.push(init.method ?? "GET");
      if (init.method === "POST") {
        if (receipt instanceof Error) throw receipt;
        return receipt instanceof Response ? receipt : Response.json(await receipt);
      }
      const next = reads.shift();
      if (!next) return new Promise(() => {});
      return Response.json({ allocations: [allocation], buyer_replies: [], trace_logs: [], ...await next });
    },
  });
  ui.render();
  await flush();
  ui.render();
  assert.equal(ui.stage().run.status, status);
  assert.equal(calls.shift(), "GET"); // URL restore
  return { ui, calls, reads };
}

test("F-03 terminal POST is immediate even when every further GET would hang", async () => {
  const final_order = order;
  for (const receipt of [run("completed", { final_order }), run("cancelled")]) {
    const { ui, calls } = await dashboard("waiting_gate_2", receipt);
    const send = ui.stage().onGate2;
    const payload = { decision: receipt.final_order ? "confirm_order" : "cancel" };
    void send(payload);
    void send(payload);
    await flush();
    ui.render();
    assert.deepEqual(calls, ["POST"]);
    assert.equal(ui.stage().run.status, receipt.status);
    assert.deepEqual(ui.stage().run.final_order, receipt.final_order ?? null);
    assert.equal(ui.stage().busy, false);
  }
});

test("F-03 pending GET expires, manual checks ignore stale and late replies", async () => {
  const { ui, calls, reads } = await dashboard("waiting_gate_1", run("waiting_buyer"));
  let release;
  reads.push(new Promise(resolve => { release = resolve; }));
  void ui.stage().onGate1({ decision: "approve" });
  await flush();
  await ui.tick(8000);
  ui.render();
  assert.equal(ui.stage(), undefined);
  reads.push(previous, run("waiting_gate_2"));
  await ui.manual()();
  ui.render();
  assert.equal(ui.stage(), undefined);
  await ui.manual()();
  ui.render();
  release(run("cancelled"));
  await flush();
  ui.render();
  assert.equal(ui.stage().run.status, "waiting_gate_2");
  assert.deepEqual(calls, ["POST", "GET", "GET", "GET"]);
});

test("F-03 closed replies stop after three checks and never reopen Gate 1", async () => {
  const { ui, calls, reads } = await dashboard("waiting_buyer");
  const offers = harness("BuyerOffersPanel", {
    runId: "a", onReadyForGate2: ui.stage().onRepliesClosed,
  }, {
    async fetch(url, init) {
      assert.match(url, /runs\/a\/offers$/);
      calls.push(init.method ?? "GET");
      return Response.json({ run_id: "a", can_continue: false, offers: [], total_count: 0, replied_count: 0 });
    },
  });
  offers.render();
  await flush();
  offers.render();
  assert.equal(offers.timers.size, 0);
  ui.render();
  reads.push(previous, run("waiting_buyer"), run("running"));
  for (let i = 0; i < 3; i++) {
    await ui.tick(2000);
    ui.render();
    assert.notEqual(ui.stage()?.run.status, "waiting_gate_1");
  }
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.stage(), undefined);
  reads.push(previous, run("waiting_gate_2"));
  await ui.manual()();
  ui.render();
  assert.equal(ui.stage(), undefined);
  await ui.manual()();
  ui.render();
  assert.equal(ui.stage().run.status, "waiting_gate_2");
  assert.deepEqual(calls, Array(6).fill("GET"));
});

for (const raster of [false, true]) for (const delay of [4900, 5100, 12000]) {
test("F-12 " + (raster ? "raster" : "primary") + " valid load at " + delay, async () => {
  const events = {};
  let created = 0, removed = 0, layers = 0;
  const maplibre = {
    Map: class {
      constructor({ container }) { created++; this.container = container; }
      on(name, fn) { events[name] = fn; }
      once(name, fn) { events[name] = fn; }
      addControl() {}
      addSource() {}
      addLayer() { layers++; }
      getContainer() { return this.container; }
      getZoom() { return 12; }
      getSource() {}
      getLayer() {}
      remove() { removed++; }
    },
    Popup: class { remove() {} },
    NavigationControl: class {},
  };
  const ui = harness("MapView", {}, { maplibre });
  ui.render();
  await flush();
  if (raster) {
    events.error({ error: new Error("style") });
    ui.render();
    await flush();
  }
  events.error({ tile: {} });
  // Advance through due timers in order, then emit the full load event.
  let remaining = delay;
  while (ui.timers.size && Math.min(...ui.timers.values()) <= remaining) {
    const due = Math.min(...ui.timers.values());
    remaining -= due;
    await ui.tick(due);
  }
  ui.render();
  assert.equal(ui.slow(), delay >= 5000);
  events.load();
  ui.render();
  await flush();
  assert.equal(ui.slow(), false);
  assert.ok(layers > 0);
  assert.deepEqual([created, removed], raster ? [2, 1] : [1, 0]);
});
}


test("F-03 ambiguous and conflicting Gate 2 POST never retry during recovery", async () => {
  for (const response of [new Error("lost"), Response.json({}, { status: 409 })]) {
    const { ui, calls, reads } = await dashboard("waiting_gate_2", response);
    reads.push(previous);
    await ui.stage().onGate2({ decision: "confirm_order" });
    ui.render();
    assert.equal(ui.stage(), undefined);
    void ui.manual()();
    await flush();
    await ui.tick(8000);
    ui.render();
    assert.equal(ui.stage(), undefined);
    reads.push(run("cancelled"));
    await ui.manual()();
    ui.render();
    assert.equal(ui.stage().run.status, "cancelled");
    assert.deepEqual(calls, ["POST", "GET", "GET", "GET"]);
  }
});

const html = (component, props) => renderToStaticMarkup(createElement(component, props));
const list = n => Array.from({ length: n }, (_, i) => ({
  ...allocation, ...item, buyer_id: String(i+1), buyer_name: "Buyer" + (i+1),
}));

test("F-05 portal deadline and state are separate from agent progress", () => {
  const start = Date.parse("2027-01-01T00:00:00+07:00");
  const deadline = start + 72 * 3600000;
  const offer = { state: "open", expires_at: new Date(deadline).toISOString() };
  assert.equal(offerState(offer, deadline-1), "open");
  assert.equal(offerState(offer, deadline), "expired");
  assert.equal(offerState(offer, deadline+1), "expired");
  for (const state of ["closed", "replied", "expired"]) {
    assert.equal(offerState({ ...offer, state }, start), state);
  }
});

test("F-05/06 created, notified, manual links and trace agree", () => {
  for (const count of [0, 6, 8]) for (const can_continue of [false, true]) {
    const offers = list(8).map((entry, i) => ({ ...entry, notified: i < count,
      portal_path: "/buyer-reply/mock" + i, offered_kg: 1.5, offered_price_per_kg: 33003 }));
    const out = html(OfferList, { data: { offers, can_continue, total_count: 8, replied_count: 0 } });
    assert.ok(out.includes("8 penawaran dibuat. Notifikasi berhasil untuk " + count));
    assert.ok(out.includes((8-count) + " belum terkonfirmasi"));
    assert.equal(out.match(/href=/g).length, 8);
    if (can_continue) {
      assert.doesNotMatch(out, /ditutup permanen/);
    } else {
      assert.match(out, /Tautan penawaran untuk 8 pembeli yang belum membalas sudah ditutup permanen/);
    }
    assert.doesNotMatch(out, /kedaluwarsa|sudah dibaca/);
  }
  const trace = html(TraceLogPanel, { logs: [{ status: "ok", step: "dispatch_offers_gate_1",
    timestamp: order.locked_at, summary: "Penawaran dikirim ke 8 pembeli." }] });
  assert.match(trace, /8 penawaran dibuat/);
});

test("F-07 final map and outcome use only 3 included buyers, no original route", async () => {
  const data = run("completed", { allocations: list(8), buyer_replies: list(4),
    route_geojson: { features: [{}] }, final_order: { ...order, items: list(3) } });
  const ui = harness("Dashboard", { initialRunId: "a" }, { fetch: async url =>
    Response.json(url.includes("/runs/") ? data : { features: [] }) });
  ui.render(); await flush(); ui.render();
  const map = ui.find(p => p.highlightedBuyerIds);
  assert.deepEqual(map.highlightedBuyerIds, ["1", "2", "3"]);
  assert.equal(map.routeGeoJson, null);
  const out = html(CompletedOutcome, { order: data.final_order });
  assert.match(out, /3 pembeli/);
  assert.doesNotMatch(out, /Buyer4/);
});

test("F-13 slow POST allows read-only recovery, late POST cannot undo result", async () => {
  let release;
  const { ui, calls, reads } = await dashboard("waiting_gate_2", new Promise(r => { release = r; }));
  const send = ui.stage().onGate2;
  void send({ decision: "confirm_order" });
  void send({ decision: "confirm_order" });
  await ui.tick(12000);
  ui.render();
  assert.match(ui.text(), /belum bisa dipastikan/);
  assert.match(ui.text(), /Tahap terakhir yang diketahui/);
  assert.ok(ui.find(p => p.status === "waiting_gate_2"));
  assert.equal(ui.stage(), undefined);
  reads.push(run("completed", { final_order: order }));
  await ui.manual()();
  release(run("cancelled"));
  await flush(); ui.render();
  assert.equal(ui.stage().run.final_order.order_code, order.order_code);
  assert.doesNotMatch(ui.text(), /Tahap terakhir yang diketahui/);
  assert.deepEqual(calls, ["POST", "GET"]);
});

test("F-02/14 same tab reload blocks stale gate, isolates IDs", async () => {
  const storage = new Map();
  const { ui } = await dashboard("waiting_gate_2", run("completed", { final_order: order }), storage);
  await ui.stage().onGate2({ decision: "confirm_order" });
  assert.deepEqual([...storage.values()], ["completed"]);
  for (const id of ["a", "b"]) {
    const reloaded = harness("Dashboard", { initialRunId: id }, { storage,
      fetch: async url => Response.json(url.includes("/runs/") ?
        { ...previous, run_id: id, allocations: [allocation] } : { features: [] }) });
    reloaded.render(); await flush(); reloaded.render();
    assert.equal(!!reloaded.stage(), id === "b");
    assert.equal(!!reloaded.manual(), id === "a");
  }
});

test("F-14 refresh before ID retains warning only, late ID restores status", async () => {
  const storage = new Map(), posts = [];
  let release;
  const setup = () => harness("Dashboard", { initialRunId: null }, { storage,
    async fetch(url, init) {
      if (init.method !== "POST") return Response.json({ features: [] });
      posts.push(JSON.parse(init.body));
      return new Promise(r => { release = r; });
    } });
  const ui = setup();
  ui.render(); await flush(); ui.render();
  const submit = ui.find(p => p.onPlotChange).onSubmit;
  void submit("custom goal");
  void submit("duplicate");
  const refreshed = setup();
  refreshed.render(); await flush(); refreshed.render();
  assert.match(refreshed.text(), /penjualan ganda/);
  assert.match(refreshed.text(), /ID permintaan tidak tersedia/);
  assert.doesNotMatch(refreshed.text(), /Kembali ke formulir/);
  assert.equal(refreshed.find(p => p.onSubmit), undefined);
  assert.deepEqual([...storage.values()], ["pending"]);
  assert.equal(posts.length, 1);
  release(Response.json({ ...previous, allocations: [allocation] }));
  await flush(); ui.render();
  assert.equal(ui.stage().run.run_id, "a");
});

test("F-16 incomplete payload blocks approval, empty valid lists remain safe", async () => {
  for (const data of [previous, run("waiting_gate_2", { allocations: [allocation] }),
    run("completed"), run("completed", { final_order: { ...order, items: [] } })]) {
    const ui = harness("Dashboard", { initialRunId: "a" }, {
      fetch: async url => Response.json(url.includes("/runs/") ? data : { features: [] }) });
    ui.render(); await flush(); ui.render();
    assert.equal(ui.stage(), undefined);
    assert.ok(ui.manual());
  }
  assert.equal(decision.usableRun({ ...previous, allocations: [] }), true);
  assert.doesNotMatch(html(ApprovalGate1, { run: { allocations: [] }, buyers: { features: [] } }), /Kirim ke/);
  assert.doesNotMatch(html(ApprovalGate2, { run: { allocations: [allocation], buyer_replies: [] } }), /Kunci pesanan [0-9]/);
});

test("UX-02/04 custom mode, default, plot payload and action before NDVI", async () => {
  const posts = [];
  const ui = harness("Dashboard", { initialRunId: null }, { async fetch(url, init) {
    if (init.method === "POST") {
      posts.push(JSON.parse(init.body));
      return Response.json({ message: "mock" }, { status: 422 });
    }
    return Response.json({ features: [] });
  } });
  ui.render(); await flush(); ui.render();
  const props = () => ui.find(p => p.onPlotChange);
  props().onPlotChange("BRB-BLK-11");
  for (const goal of [null, "", " xy ", "a".repeat(501), " abc ", "a".repeat(500), null]) {
    ui.render();
    if ((goal === null) !== (props().goal === null)) {
      const mode = harness("AgentInput", props());
      mode.render();
      mode.find(p => p.type === "checkbox").onChange({ target: { checked: goal !== null } });
      ui.render();
      assert.equal(props().goal, goal === null ? null : "");
    }
    if (goal !== null) props().onGoalChange(goal);
    ui.render();
    const form = harness("AgentInput", props());
    form.render();
    form.find((p,t) => t === "form").onSubmit({ preventDefault() {} });
    await flush();
  }
  assert.equal(posts.length, 4);
  assert.equal(posts[1].goal, "abc");
  assert.equal(posts[2].goal.length, 500);
  assert.equal(posts[0].goal, posts[3].goal);
  assert.match(posts[0].goal, /Kapan bawang/);
  assert.ok(posts.every(p => p.plot_codes[0] === "BRB-BLK-11"));
  const out = html(AgentInput, { ...props(), price: {
    price_range: { min: 31000, max: 34000 }, reference_price_per_kg: 33003,
    recorded_at: order.locked_at, source: "mock", commodity: "bawang_merah",
  }, plots: { features: [{ properties: {
    code: "BRB-BLK-11", village: "Luwungragi", name: "Luwungragi Selatan 3",
    latest_obs_date: "2026-12-30", area_ha: 0.95 } }] } });
  assert.ok(out.indexOf("BRB-BLK-11") < out.indexOf("Jalankan agen"));
  assert.ok(out.indexOf("Memuat grafik NDVI") > out.indexOf("Jalankan agen"));
  assert.ok(out.includes(posts[0].goal));
});

test("F-01 BRB-WNS-01 checks active capacity, 422 allows correction", async () => {
  const message = "Melebihi kapasitas kendaraan";
  const { ui, calls } = await dashboard("waiting_gate_1", Response.json({ message }, { status: 422 }));
  for (const allocated_kg of [2500, 2500.01]) {
    const gate = harness("ApprovalGate1", { buyers: { features: [] },
      run: { logistics_params: { capacity_kg: 2500 }, allocations: [{ ...allocation, allocated_kg }], forecast: {
        volume_kg: 12790, volume_ci_low_kg: 10000, volume_ci_high_kg: 15260,
        plot_code: "BRB-WNS-01", harvest_date: "2030-01-01", harvest_window_days: 1,
      } } });
    gate.render();
    assert.equal(gate.find(p => p.children === "Kirim ke 1 pembeli").disabled, allocated_kg > 2500);
  }
  await ui.stage().onGate1({ decision: "approve", edited_allocations: [{ ...allocation, allocated_kg: 2500.01 }] });
  ui.render();
  assert.ok(ui.text().includes(message));
  assert.equal(ui.stage().busy, false);
  assert.deepEqual(calls, ["POST"]);
});

test("F-08/09 match backend rounding, edits and excluded buyers", () => {
  const gate = harness("ApprovalGate1", { buyers: { features: [] }, run: { allocations: [allocation],
    logistics_params: { capacity_kg: 2500, handling_cost_per_kg: 150, freight_cost_per_kg_km: 15 } } });
  gate.render();
  gate.find(p => p.onEdit).onEdit({ allocated_kg: 1.5 });
  gate.render();
  assert.equal(gate.find(p => p.label === "Perkiraan ongkos kirim").value, "Rp346");
  assert.equal(gate.find(p => p.label === "Nilai penawaran").value, "Rp49.504");
  assert.equal(1.5 * (150 + 15 * 5.4), 346.5); // Python round = 346
  for (const [price, preview, server] of [[33003, "Rp49.504", 49504], [33001, "Rp49.502", 49502]]) {
    const portal = html(OfferNote, { offer: { commodity: "bawang_merah",
      buyer_name: "Buyer1", offered_kg: 1.5, offered_price_per_kg: price } });
    assert.ok(portal.includes(preview));
    const replies = list(2).map(row => ({ ...row, action: "accept", agreed_price_per_kg: price }));
    let payload;
    const gate2 = harness("ApprovalGate2", { run: { allocations: list(2), buyer_replies: replies },
      onDecide: value => { payload = value; } });
    gate2.render();
    gate2.find(p => p.reply?.buyer_id === "2").onToggle();
    gate2.render();
    assert.equal(gate2.find(p => p.label === "Estimasi nilai pesanan").value, preview);
    gate2.find(p => p.children === "Kunci pesanan 1,5 kg").onClick();
    assert.deepEqual(payload.excluded_buyer_ids, ["2"]);
    const final = html(CompletedOutcome, { order: { ...order, items: [replies[0]], total_value_idr: server } });
    assert.ok(final.includes(format.formatRupiah(server)));
  }
});

test("F-10/11 UX-05 distinguish unknown/noisy, 3 and 10 days, WIB rollover", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-01T23:59:59+07:00") });
  assert.equal(legend.plotStatus({ est_harvest_date: null }), "unknown");
  assert.equal(legend.plotStatus({ est_harvest_date: null, is_noisy_demo: true }), "cloudy");
  for (const day of [-1, 0, 2, 3, 10, 11]) {
    const date = new Date(Date.UTC(2027, 0, 1+day)).toISOString().slice(0,10);
    assert.equal(format.daysUntil(date), day);
    const properties = { est_harvest_date: date };
    const status = day < 0 ? "past_harvest" : day <= 10 ? "near_harvest" : "growing";
    assert.equal(legend.plotStatus(properties), status);
    assert.deepEqual(legend.countPlotStatus({ features: [{ properties }] }), [[status, 1]]);
    const forecast = { harvest_date: date, harvest_window_days: 2, is_reliable: true };
    const out = html(HarvestWindow, { forecast });
    assert.equal(out.includes("bg-amber-50"), day < 3);
  }
  t.mock.timers.tick(1000);
  assert.equal(format.daysUntil("2027-01-01"), -1);
  assert.equal(legend.plotStatus({ est_harvest_date: "2027-01-12" }), "near_harvest");
});

test("F-04 invalid drafts survive blur, correcting clears the lock", () => {
  for (const decimals of [0, 2]) {
    let invalid, value = 33000;
    const props = { id: "mock", value, decimals, onChange: v => { value = props.value = v; },
      setInvalid: (id, flag) => { invalid = flag; } };
    const field = harness("ui", props, { component: "NumberField" });
    const input = () => field.find((p,t) => t === "input");
    field.render();
    input().onChange({ target: { value: "12.5" } });
    field.render(); input().onBlur(); field.render();
    assert.equal(input().value, "12.5");
    assert.equal(invalid, true);
    assert.equal(value, 33000);
    input().onChange({ target: { value: decimals ? "12,5" : "1.000.000" } });
    field.render(); input().onBlur(); field.render();
    assert.equal(invalid, false);
    assert.equal(value, decimals ? 12.5 : 1000000);
  }
});

test("F-03/13 Gate 1 hold requires alert, 409 recovery stays read-only", async () => {
  const { ui, calls, reads } = await dashboard("waiting_gate_1", Response.json({}, { status: 409 }));
  reads.push(run("waiting_gate_1"));
  await ui.stage().onGate1({ decision: "approve" });
  ui.render();
  reads.push(run("rejected_uncertainty", { uncertainty_alert: { checklist: [], reason: "hold" } }));
  await ui.manual()(); ui.render();
  assert.equal(ui.stage().run.status, "rejected_uncertainty");
  assert.deepEqual(calls, ["POST", "GET", "GET"]);
});

test("F-16 empty final order is not success, later GET restores complete order", async () => {
  const { ui, reads, calls } = await dashboard("waiting_gate_2",
    run("completed", { final_order: { ...order, items: [] } }));
  reads.push(run("completed"), run("completed", { final_order: order }));
  await ui.stage().onGate2({ decision: "confirm_order" }); ui.render();
  assert.ok(ui.manual());
  await ui.manual()(); ui.render();
  assert.deepEqual(ui.stage().run.final_order, order);
  assert.deepEqual(calls, ["POST", "GET", "GET"]);
});

test("F-12 WebGL constructor failure offers retry", async () => {
  const ui = harness("MapView", { onSelectPlot() {} }, { maplibre: {
    Map: class { constructor() { throw new Error("WebGL"); } },
  } });
  ui.render(); await flush(); ui.render();
  assert.match(ui.text(), /Pilih petak dari daftar/);
  assert.ok(ui.find(p => p.children === "Coba muat peta lagi"));
});

test("UX-01 simulated media thresholds preserve manual choices on zoom", () => {
  for (const width of [320, 360, 1280]) {
    const media = Object.assign(new EventTarget(), { matches: width >= 1024 });
    let open;
    const stop = watchLegend(media, value => { open = value; });
    assert.equal(open, width === 1280);
    open = !open;
    media.dispatchEvent(new Event("zoom"));
    assert.equal(open, width !== 1280);
    stop();
  }
});

test("F-04/13 counter validates kg, locks duplicate submit and exposes GET on delay", async () => {
  const posts = [];
  let checks = 0;
  const ui = harness("BuyerReplyPortal", {
    offer: { state: "open", expires_at: "2099-01-01", offered_kg: 25, offered_price_per_kg: 33003 },
    token: "mock", onOutdated() { checks++; },
  }, { component: "ReplyForm", fetch: async (url, init) => {
    posts.push(JSON.parse(init.body));
    return new Promise(() => {});
  } });
  const field = id => ui.find(p => p.id === id);
  const submit = () => ui.find((p,t) => t === "form").onSubmit({ preventDefault() {} });
  ui.render();
  ui.find(p => p.value === "counter").onChange();
  ui.render();
  for (const kg of [0, 0.01, 25.01]) {
    field("counter-kg").onChange(kg);
    ui.render();
    await submit();
  }
  assert.equal(posts.length, 0);
  field("counter-kg").onChange(1.5);
  ui.render();
  void submit(); void submit();
  await ui.tick(12000);
  ui.render();
  assert.match(ui.text(), /Balasan dengan pilihan, jumlah, dan harga yang sama hanya tercatat sekali/);
  ui.manual()();
  assert.equal(checks, 1);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].agreed_kg, 1.5);
});

test("F-10/11 Gate 1 action changes at midnight WIB", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-01T23:59:59+07:00") });
  const forecast = { harvest_date: "2027-01-01", harvest_window_days: 2, volume_kg: 1000,
    volume_ci_low_kg: 500, volume_ci_high_kg: 1500, is_reliable: true, plot_code: "BRB-WNS-01" };
  const render = () => html(ApprovalGate1, { run: { forecast, allocations: [allocation] },
    buyers: { features: [] } });
  assert.match(render(), /Kirim ke 1 pembeli/);
  t.mock.timers.tick(1000);
  assert.match(render(), /Setujui untuk diperiksa ulang/);
  assert.doesNotMatch(render(), /Kirim ke 1 pembeli/);
});

test("F-13 continue slow response checks offers without reposting", async () => {
  const calls = [];
  let ready = 0;
  const ui = harness("BuyerOffersPanel", { runId: "a", onReadyForGate2() { ready++; } }, {
    async fetch(url, init) {
      calls.push(init.method ?? "GET");
      if (init.method === "POST") return new Promise(() => {});
      return Response.json({ run_id: "a", can_continue: calls.length === 1,
        total_count: 1, replied_count: 0, offers: [allocation] });
    },
  });
  ui.render(); await flush(); ui.render();
  const confirmation = ui.find(p => p.onConfirm);
  assert.match(confirmation.question, /ditutup permanen/);
  assert.match(confirmation.question, /Saat terakhir diperiksa, 1 pembeli belum membalas/);
  const send = confirmation.onConfirm;
  void send(); void send();
  await ui.tick(12000); ui.render();
  ui.manual()(); ui.render(); await flush(); ui.render();
  assert.equal(ready, 1);
  assert.deepEqual(calls, ["GET", "POST", "GET"]);
});

for (const [label, fields] of [
  ["null", { harvest_date: null }], ["absent", {}], ["empty", { harvest_date: "" }],
  ["malformed", { harvest_date: "30/12/2026" }], ["impossible", { harvest_date: "2026-02-30" }],
  ["valid", { harvest_date: "2026-12-30" }],
]) {
  test("F-16/F-10 rejection and partial Gate 1 forecast: " + label, async () => {
    const forecast = { plot_code: "BRB-WNS-05", plot_name: "Petak uji", harvest_window_days: 2,
      volume_kg: 200, volume_ci_low_kg: 150, volume_ci_high_kg: 250, ...fields };
    const alert = { reason: "Periksa kondisi petak", ticket_code: "TKT-123",
      checklist: ["Cek daun", "Cek tanah"] };
    const run = { status: "rejected_uncertainty", forecast, uncertainty_alert: alert, allocations: [] };
    assert.ok(decision.usableRun(run));
    const rejected = html(RejectedOutcome, { forecast: run.forecast, alert: run.uncertainty_alert });
    for (const value of [alert.reason, alert.ticket_code, ...alert.checklist]) {
      assert.ok(rejected.includes(value));
    }
    const draft = { status: "waiting_gate_1", forecast, allocations: [allocation] };
    assert.ok(decision.usableRun(draft));
    const gate = html(ApprovalGate1, { run: draft, buyers: { features: [] } });
    assert.match(gate, /Periksa penawaran/);
    const partial = { ...draft, forecast: { plot_code: forecast.plot_code, harvest_window_days: 2, ...fields } };
    assert.ok(decision.usableRun(partial));
    const partialProps = { run: partial, buyers: { features: [] } };
    for (const [output, parent] of [
      [html(ApprovalGate1, partialProps), harness("ApprovalGate1", partialProps)],
      [rejected, harness("RunOutcome", { forecast, alert }, { component: "RejectedOutcome" })],
      [gate, harness("ApprovalGate1", { run: draft, buyers: { features: [] } })],
    ]) {
      parent.render();
      const props = parent.find(p => "expectedHarvestDate" in p || "plotCode" in p);
      const calls = [];
      const ndvi = { plot_code: "BRB-WNS-05", harvest_date: "2026-12-30", is_reliable: true,
        harvest_window_days: 2, curve: [], observations: [
          { date: "2026-12-26", ndvi: 0.6 }, { date: "2026-12-31", ndvi: 0.4 },
        ] };
      if (props) {
        const chart = harness("NdviChart", props, { fetch: async url => {
          calls.push(url);
          return Response.json(ndvi);
        } });
        chart.render(); await flush(); chart.render();
        assert.match(chart.text(), /Panen 30 Des/);
      }
      if (label === "valid") {
        assert.equal(props?.expectedHarvestDate, ndvi.harvest_date);
        assert.equal(calls.length, 1);
        assert.match(calls[0], /BRB-WNS-05\/ndvi$/);
      } else {
        assert.equal(props, undefined);
        assert.equal(calls.length, 0);
      }
      assert.doesNotMatch(output, /NaN|Invalid Date|undefined/);
      if (label === "valid") {
        assert.match(output, /<figure>/);
        assert.match(output, /30 Desember 2026/);
        assert.match(output, /Memuat grafik NDVI/);
      } else {
        assert.match(output, /Tanggal panen belum diketahui/);
        assert.doesNotMatch(output, /<figure|grafik NDVI/);
        assert.match(gate, /Setujui untuk diperiksa ulang/);
      }
    }
  });
}

test("F-16 Gate 1 with 120 kg and missing volume or confidence bounds", () => {
  const plot = { plot_code: "BRB-WNS-05", plot_name: "Petak uji" };
  for (const forecast of [plot, { ...plot, volume_kg: 200 }]) {
    const draft = { status: "waiting_gate_1", forecast, allocations: [allocation] };
    assert.ok(decision.usableRun(draft));
    const gate = html(ApprovalGate1, { run: draft, buyers: { features: [] } });
    assert.match(gate, /120/);
    assert.match(gate, /Tanggal panen belum diketahui/);
    assert.match(gate, forecast.volume_kg ? /200/ : /Volume panen belum diketahui/);
    assert.doesNotMatch(gate, /paling sedikit|paling banyak|NaN|undefined|<figure|grafik NDVI/);
  }
});

test("F-13/14 recover creation by request ID after reload without POST replay", async () => {
  const storage = new Map(), calls = [];
  const id = "a5f32141-f9f0-44fc-9ff8-c56a08bd03be";
  let visibleToGet = false;
  const setup = () => harness("Dashboard", { initialRunId: null }, {
    storage, crypto: { randomUUID: () => id },
    async fetch(url, init) {
      if (init.method === "POST") {
        calls.push(JSON.parse(init.body).request_id);
        throw new Error("response lost");
      }
      if (url.endsWith("/runs/" + id)) {
        calls.push("GET");
        if (!visibleToGet) return Response.json({ error_code: "RUN_NOT_FOUND" }, { status: 404 });
        return Response.json({ ...previous, run_id: id, allocations: [allocation] });
      }
      return Response.json({ features: [] });
    },
  });
  const ui = setup();
  ui.render(); await flush(); ui.render();
  await ui.find(p => p.onPlotChange).onSubmit("custom goal");
  const reload = setup();
  reload.render(); await flush(); reload.render();
  await reload.manual()(); reload.render();
  assert.match(reload.text(), /Status belum tersedia/);
  assert.doesNotMatch(reload.text(), /Kembali ke formulir/);
  assert.equal(reload.find(p => p.onSubmit), undefined);
  assert.equal(storage.get("sora:creating"), "pending:" + id);

  const reopened = setup();
  reopened.render(); await flush(); reopened.render();
  assert.equal(reopened.find(p => p.onSubmit), undefined);
  visibleToGet = true;
  await reopened.manual()(); reopened.render();
  assert.deepEqual(calls, [id, "GET", "GET"]);
  assert.equal(reopened.stage().run.run_id, id);
  assert.equal(storage.get("sora:creating"), "");
});

test("F-01/08/09 custom capacity, aggregate before rounding and no invented rates", () => {
  const rows = [1, 2].map(id => ({ ...allocation, buyer_id: String(id), allocated_kg: 1.5 }));
  const gate = harness("ApprovalGate1", { buyers: { features: [] }, run: {
    allocations: rows, logistics_params: { capacity_kg: 2.99, handling_cost_per_kg: 100, freight_cost_per_kg_km: 10 },
  } });
  gate.render();
  assert.match(gate.text(), /Kapasitas armada/);
  assert.equal(gate.find(p => p.label === "Nilai penawaran").value, "Rp99.009");
  gate.find(p => p.onEdit).onEdit({ allocated_kg: 1.49, offer_price_per_kg: 33001 });
  gate.render();
  assert.doesNotMatch(gate.text(), /Kapasitas armada/);
  assert.equal(gate.find(p => p.label === "Perkiraan ongkos kirim").value, "Rp27.949");
  const legacy = harness("ApprovalGate1", { buyers: { features: [] }, run: { allocations: [allocation] } });
  legacy.render(); legacy.find(p => p.onEdit).onEdit({ allocated_kg: 1.5 }); legacy.render();
  assert.equal(legacy.find(p => p.label === "Perkiraan ongkos kirim").value, "Belum tersedia");
  assert.equal(legend.plotStatus({ est_harvest_date: "2026-02-30" }), "unknown");
});

test("NDVI empty curve keeps the future harvest band inside the chart", async () => {
  for (const days of [15, 1]) {
    const chart = harness("NdviChart", { plotCode: "BRB-WNS-05" }, {
      fetch: async () => Response.json({
        observations: (days === 1 ? [1] : [1, days]).map(day => ({ date: "2027-01-" + String(day).padStart(2, "0"), ndvi: 0.5 })),
        curve: [], harvest_date: "2027-01-20", harvest_window_days: 2, is_reliable: true,
      }),
    });
    chart.render(); await flush(); chart.render();
    const band = chart.find(p => p.style?.width && p.className.includes("rounded-sm"));
    const left = parseFloat(band.style.left), width = parseFloat(band.style.width);
    assert.ok(left >= 0 && width > 0 && left + width <= 100.000001, JSON.stringify(band.style));
    assert.match(chart.text(), /Panen 20 Jan/);
  }
});

test("F-02 pending Gate 1 POST keeps the sending label and lock", async () => {
  let finish;
  const { ui, calls } = await dashboard("waiting_gate_1", new Promise(resolve => { finish = resolve; }));
  const pending = ui.stage().onGate1({ decision: "approve" });
  ui.render();
  const gate = harness("ApprovalGate1", ui.gateProps());
  gate.render();
  assert.equal(gate.find(p => p.children === "Mengirim\u2026")?.disabled, true);
  assert.deepEqual(calls, ["POST"]);
  finish(run("cancelled"));
  await pending;
});

test("F-02 stale tabs check both gates on focus and never POST while checking", async () => {
  for (const status of ["waiting_gate_1", "waiting_gate_2"]) {
    const events = new EventTarget(), calls = [];
    let release;
    const ui = harness("Dashboard", { initialRunId: "a" }, {
      events,
      async fetch(url, init) {
        if (!url.includes("/runs/")) return Response.json({ features: [] });
        calls.push(init.method ?? "GET");
        if (calls.length === 1) return Response.json(run(status, {
          allocations: [allocation], buyer_replies: [{ ...item, action: "accept" }],
        }));
        return new Promise(resolve => { release = resolve; });
      },
    });
    ui.render(); await flush(); ui.render();
    const action = status === "waiting_gate_1" ? ui.stage().onGate1 : ui.stage().onGate2;
    events.dispatchEvent(new Event("focus"));
    void action({ decision: "cancel" });
    ui.render();
    assert.equal(ui.stage().busy, true);
    const gate = harness(status === "waiting_gate_1" ? "ApprovalGate1" : "ApprovalGate2", ui.gateProps());
    gate.render();
    assert.doesNotMatch(gate.text(), /Mengirim|Mengunci/);
    assert.equal(gate.find(p => p.children === "Memeriksa status...")?.disabled, true);
    release(Response.json(run("cancelled"))); await flush(); ui.render();
    assert.equal(ui.stage().run.status, "cancelled");
    assert.deepEqual(calls, ["GET", "GET"]);
  }
});

test("F-02 peer messages only trigger GET, never supply the decision", async () => {
  const peers = [];
  let reads = 0;
  class Channel extends EventTarget {
    constructor(name) { super(); this.name = name; peers.push(this); }
    close() {}
  }
  const ui = harness("Dashboard", { initialRunId: "a" }, {
    BroadcastChannel: Channel,
    async fetch(url, init) {
      if (!url.includes("/runs/")) return Response.json({ features: [] });
      assert.equal(init.method ?? "GET", "GET");
      reads++;
      return Response.json(reads < 3 ? run("waiting_gate_1", { allocations: [allocation] }) : run("cancelled"));
    },
  });
  ui.render(); await flush(); ui.render();
  const [peer] = peers;
  assert.equal(peer.name, "sora:gate:a");
  peer.dispatchEvent(new Event("message")); await flush(); ui.render();
  assert.equal(ui.stage().run.status, "waiting_gate_1");
  peer.dispatchEvent(new Event("message")); await flush(); ui.render();
  assert.equal(ui.stage().run.status, "cancelled");
  assert.equal(reads, 3);
});
