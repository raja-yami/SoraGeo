"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
  Popup,
  StyleSpecification,
} from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { validHarvestDate } from "../lib/decision";
import { formatDate, formatDecimal, formatKg, formatRupiah } from "../lib/format";
import {
  BUYER_TYPE,
  countPlotStatus,
  PLOT_STATUS,
  type PlotStatus,
  plotStatus,
} from "../lib/map-legend";
import type {
  BuyerFeatureCollection,
  BuyerProperties,
  BuyerType,
  LonLat,
  PlotFeature,
  PlotFeatureCollection,
  PlotProperties,
  RouteGeoJson,
} from "../types/contract";

const SOURCE_PLOTS = "sora-plots";
const SOURCE_BUYERS = "sora-buyers";
const SOURCE_ROUTE = "sora-route";

const LAYER_PLOTS_FILL = "sora-plots-fill";
const LAYER_PLOTS_OUTLINE_HEALTHY = "sora-plots-outline-healthy";
const LAYER_PLOTS_OUTLINE_NOISY = "sora-plots-outline-noisy";
const LAYER_PLOTS_SELECTED = "sora-plots-selected";
const LAYER_ROUTE_CASING = "sora-route-casing";
const LAYER_ROUTE_LINE = "sora-route-line";
const LAYER_BUYERS_HIGHLIGHT = "sora-buyers-highlighted";
const LAYER_BUYERS_CIRCLE = "sora-buyers-circle";

const DEFAULT_CENTER: LonLat = [109.0, -6.852];
const DEFAULT_ZOOM = 12;

// Di bawah zoom ini petak satu hektare hanya beberapa piksel, jadi penanda desa yang tampil.
const PLOT_ZOOM = 13.5;

const EMPTY_PLOTS: PlotFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const EMPTY_BUYERS: BuyerFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const EMPTY_ROUTE: RouteGeoJson = {
  type: "FeatureCollection",
  features: [],
};

// Peta dasar abu-abu supaya warna petak, pembeli, dan rute yang menonjol.
const BASEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const BASEMAP_SLOW_MS = 5000;

const OSM_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    },
  },
  layers: [
    {
      id: "osm-basemap",
      type: "raster",
      source: "osm",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

export interface MapViewProps {
  plots?: PlotFeatureCollection;
  buyers?: BuyerFeatureCollection;
  routeGeoJson?: RouteGeoJson | null;
  selectedPlotCode?: string | null;
  highlightedBuyerIds?: string[];
  onSelectPlot?: (plotCode: string, plot: PlotProperties) => void;
  onHoverBuyer?: (buyerId: string | null, buyer: BuyerProperties | null) => void;
  center?: LonLat;
  zoom?: number;
  className?: string;
}

export function watchLegend(media: MediaQueryList, update: (open: boolean) => void) {
  const sync = () => update(media.matches);
  sync();
  media.addEventListener("change", sync);
  return () => media.removeEventListener("change", sync);
}

type MapMode = "primary" | "raster" | "unavailable";

export function mapFailure(mode: MapMode, kind: "style" | "webgl" | "tile"): MapMode {
  if (kind === "tile") return mode;
  return kind === "style" && mode === "primary" ? "raster" : "unavailable";
}

function centerOf(points: LonLat[]): LonLat {
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  return [
    (Math.min(...lngs) + Math.max(...lngs)) / 2,
    (Math.min(...lats) + Math.max(...lats)) / 2,
  ];
}

function fitTo(map: MapLibreMap, points: LonLat[]): void {
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  // Sisakan ruang untuk legenda yang terbuka di peta lebar.
  const bottom = map.getContainer().clientWidth >= 640 ? 170 : 64;
  map.fitBounds(
    [
      [Math.min(...lngs), Math.min(...lats)],
      [Math.max(...lngs), Math.max(...lats)],
    ],
    { padding: { top: 64, left: 64, right: 64, bottom }, maxZoom: 16, duration: 600 },
  );
}

// Statusnya bergantung pada tanggal hari ini, jadi dihitung di sini, bukan di ekspresi MapLibre.
function withStatus(plots: PlotFeatureCollection) {
  return {
    ...plots,
    features: plots.features.map((feature) => ({
      ...feature,
      properties: {
        ...feature.properties,
        status: plotStatus(feature.properties),
      },
    })),
  };
}

function statusColor(part: "fill" | "line"): ExpressionSpecification {
  const colors = (Object.keys(PLOT_STATUS) as PlotStatus[]).flatMap(
    (status) => [status, PLOT_STATUS[status][part]],
  );
  return ["match", ["get", "status"], ...colors, "#475569"] as unknown as ExpressionSpecification;
}

function groupByVillage(plots: PlotFeatureCollection): [string, PlotFeature[]][] {
  const groups = new Map<string, PlotFeature[]>();
  for (const feature of plots.features) {
    const items = groups.get(feature.properties.village) ?? [];
    items.push(feature);
    groups.set(feature.properties.village, items);
  }
  return [...groups];
}

function buildVillageMarker(
  village: string,
  features: PlotFeature[],
  onClick: () => void,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className =
    "village-marker flex min-h-9 cursor-pointer items-center gap-2 rounded-md bg-white px-2.5 py-1.5 font-sans text-sm font-semibold text-slate-900 shadow-md ring-1 ring-slate-900/15 hover:bg-slate-100";
  button.setAttribute(
    "aria-label",
    `Perbesar ${features.length} petak di ${village}`,
  );

  // Satu kotak kecil per petak, warnanya sama dengan poligonnya.
  const swatches = document.createElement("span");
  swatches.className = "grid grid-cols-2 gap-0.5";
  for (const { properties } of features) {
    const swatch = document.createElement("span");
    swatch.className = "size-1.5 rounded-[1px]";
    swatch.style.backgroundColor = PLOT_STATUS[plotStatus(properties)].fill;
    swatches.append(swatch);
  }
  button.append(swatches, village);
  button.addEventListener("click", onClick);
  return button;
}

function buildSelectedPlotFilter(
  selectedPlotCode: string | null,
): FilterSpecification {
  return ["==", ["get", "code"], selectedPlotCode ?? ""];
}

function buildHighlightedBuyerFilter(
  highlightedBuyerIds: string[],
): FilterSpecification {
  if (highlightedBuyerIds.length === 0) {
    return ["==", ["get", "id"], ""];
  }
  return ["in", ["get", "id"], ["literal", highlightedBuyerIds]];
}

function buildPlotPopupContent(plot: PlotProperties): HTMLElement {
  const container = document.createElement("div");
  container.className = "space-y-1 text-sm text-slate-800";

  const title = document.createElement("div");
  title.className = "font-semibold text-slate-900";
  title.textContent = `${plot.code}, ${plot.name}`;

  const location = document.createElement("div");
  location.className = "text-slate-600";
  location.textContent = `Desa ${plot.village}, Kec. ${plot.district}`;

  const { label, line } = PLOT_STATUS[plotStatus(plot)];
  const statusBadge = document.createElement("div");
  statusBadge.className = "font-medium";
  statusBadge.style.color = line;
  statusBadge.textContent = label;

  const harvest = document.createElement("div");
  harvest.className = "text-slate-700";
  harvest.textContent = validHarvestDate(plot.est_harvest_date)
    ? `Perkiraan panen ${formatDate(plot.est_harvest_date)}`
    : "Tanggal panen belum bisa dipastikan";

  const metrics = document.createElement("div");
  metrics.className = "pt-0.5 text-slate-700";
  metrics.textContent = `NDVI ${formatDecimal(plot.latest_ndvi, 2)}, luas ${formatDecimal(plot.area_ha, 2)} ha`;

  const observed = document.createElement("div");
  observed.className = "text-slate-600";
  observed.textContent = `Data terakhir ${formatDate(plot.latest_obs_date)}`;

  container.append(title, location, statusBadge, harvest, metrics, observed);
  return container;
}

function buildBuyerPopupContent(buyer: BuyerProperties): HTMLElement {
  const container = document.createElement("div");
  container.className = "space-y-1 text-sm text-slate-800";

  const title = document.createElement("div");
  title.className = "font-semibold text-slate-900";
  title.textContent = buyer.name;

  const category = document.createElement("div");
  category.className = "text-slate-600";
  category.textContent = `${BUYER_TYPE[buyer.buyer_type].label} di ${buyer.city}`;

  const demand = document.createElement("div");
  demand.className = "text-slate-700";
  demand.textContent = buyer.demand_kg_per_week
    ? `Butuh ${formatKg(buyer.demand_kg_per_week)} per minggu`
    : "Kebutuhan mingguan belum diisi";

  const price = document.createElement("div");
  price.className = "font-medium text-slate-800";
  price.textContent = buyer.max_price_per_kg
    ? `Harga tertinggi ${formatRupiah(buyer.max_price_per_kg)} per kg`
    : "Harga tertinggi belum diisi";

  container.append(title, category, demand, price);
  return container;
}

function readPlotFromEvent(
  event: MapLayerMouseEvent,
  plots: PlotFeatureCollection,
): PlotProperties | null {
  const feature = event.features?.[0];
  const rawCode = feature?.properties?.code;
  if (typeof rawCode !== "string") {
    return null;
  }
  const matched = plots.features.find(
    (item) => item.properties.code === rawCode,
  );
  return matched?.properties ?? null;
}

function readBuyerFromEvent(
  event: MapLayerMouseEvent,
  buyers: BuyerFeatureCollection,
): BuyerProperties | null {
  const feature = event.features?.[0];
  const rawId = feature?.properties?.id;
  if (typeof rawId !== "string") {
    return null;
  }
  const matched = buyers.features.find((item) => item.properties.id === rawId);
  return matched?.properties ?? null;
}

export function MapView({
  plots = EMPTY_PLOTS,
  buyers = EMPTY_BUYERS,
  routeGeoJson = null,
  selectedPlotCode = null,
  highlightedBuyerIds = [],
  onSelectPlot,
  onHoverBuyer,
  center = DEFAULT_CENTER,
  zoom = DEFAULT_ZOOM,
  className = "h-[520px]",
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [mode, setMode] = useState<MapMode>("primary");
  const [legendOpen, setLegendOpen] = useState(false);

  // Legenda terbuka hanya kalau petanya cukup lebar untuk menampungnya.
  useEffect(() => {
    return watchLegend(window.matchMedia("(min-width: 64rem)"), setLegendOpen);
  }, []);

  // Refs untuk mencegah listener MapLibre stale tanpa recreate instance peta
  const plotsRef = useRef<PlotFeatureCollection>(plots);
  const buyersRef = useRef<BuyerFeatureCollection>(buyers);
  const onSelectPlotRef = useRef(onSelectPlot);
  const onHoverBuyerRef = useRef(onHoverBuyer);
  const selectedPlotCodeRef = useRef<string | null>(selectedPlotCode);
  const highlightedBuyerIdsRef = useRef<string[]>(highlightedBuyerIds);
  const routeRef = useRef<RouteGeoJson>(routeGeoJson ?? EMPTY_ROUTE);
  const initialCenterRef = useRef<LonLat>(center);
  const initialZoomRef = useRef<number>(zoom);

  plotsRef.current = plots;
  buyersRef.current = buyers;
  onSelectPlotRef.current = onSelectPlot;
  onHoverBuyerRef.current = onHoverBuyer;
  selectedPlotCodeRef.current = selectedPlotCode;
  highlightedBuyerIdsRef.current = highlightedBuyerIds;
  routeRef.current = routeGeoJson ?? EMPTY_ROUTE;

  const highlightedKey = highlightedBuyerIds.join("|");

  // Inisialisasi MapLibre GL secara dinamis hanya di browser (aman dari SSR Next.js)
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mode === "unavailable") {
      return;
    }

    let isCancelled = false;
    let mapInstance: MapLibreMap | null = null;
    let activePopup: Popup | null = null;

    let ready = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function fail(kind: "style" | "webgl" | "tile") {
      if (isCancelled) return;
      const next = mapFailure(mode, kind);
      if (next === mode) return;
      isCancelled = true;
      setMode(next);
    }

    async function initMap(): Promise<void> {
      const maplibreModule = await import("maplibre-gl");
      const mapStyle = mode === "raster"
        ? OSM_FALLBACK_STYLE
        : process.env.NEXT_PUBLIC_MAP_STYLE_URL?.trim() || BASEMAP_STYLE_URL;
      if (isCancelled || !containerRef.current) {
        return;
      }

      const map = new maplibreModule.Map({
        container: containerRef.current,
        style: mapStyle,
        center: initialCenterRef.current,
        zoom: initialZoomRef.current,
        attributionControl: { compact: true },
      });

      mapInstance = map;
      map.on("webglcontextlost", () => fail("webgl"));
      map.on("error", (event) => {
        if ("tile" in event || "sourceId" in event) return fail("tile");
        if (!ready) fail("style");
      });
      // "load" juga menunggu sumber dan ubin. Lambat belum berarti gagal.
      timer = setTimeout(() => {
        if (!isCancelled && !ready) setSlow(true);
      }, BASEMAP_SLOW_MS);

      const popup = new maplibreModule.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 12,
      });

      activePopup = popup;
      map.addControl(
        new maplibreModule.NavigationControl({ showCompass: false }),
        "top-right",
      );

      mapRef.current = map;
      popupRef.current = popup;

      map.once("load", () => {
        try {
          installLayers();
        } catch {
          fail("style");
        }
      });

      function installLayers() {
        if (isCancelled) {
          return;
        }

        map.addSource(SOURCE_PLOTS, {
          type: "geojson",
          data: withStatus(plotsRef.current),
        });
        map.addSource(SOURCE_ROUTE, {
          type: "geojson",
          data: routeRef.current,
        });
        map.addSource(SOURCE_BUYERS, {
          type: "geojson",
          data: buyersRef.current,
        });

        map.addLayer({
          id: LAYER_PLOTS_FILL,
          type: "fill",
          source: SOURCE_PLOTS,
          paint: {
            "fill-color": statusColor("fill"),
            "fill-opacity": 0.42,
          },
        });

        map.addLayer({
          id: LAYER_PLOTS_OUTLINE_HEALTHY,
          type: "line",
          source: SOURCE_PLOTS,
          filter: ["!", ["boolean", ["get", "is_noisy_demo"], false]],
          paint: {
            "line-color": statusColor("line"),
            "line-width": 1.8,
          },
        });

        map.addLayer({
          id: LAYER_PLOTS_OUTLINE_NOISY,
          type: "line",
          source: SOURCE_PLOTS,
          filter: ["boolean", ["get", "is_noisy_demo"], false],
          paint: {
            "line-color": PLOT_STATUS.cloudy.line,
            "line-width": 2.5,
            "line-dasharray": [4, 3],
          },
        });

        map.addLayer({
          id: LAYER_PLOTS_SELECTED,
          type: "line",
          source: SOURCE_PLOTS,
          filter: buildSelectedPlotFilter(selectedPlotCodeRef.current),
          paint: {
            "line-color": "#0f172a",
            "line-width": 3.5,
          },
        });

        // Layer garis rute pengiriman dari route_geojson
        map.addLayer({
          id: LAYER_ROUTE_CASING,
          type: "line",
          source: SOURCE_ROUTE,
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": "#ffffff",
            "line-width": 6,
            "line-opacity": 0.9,
          },
        });

        map.addLayer({
          id: LAYER_ROUTE_LINE,
          type: "line",
          source: SOURCE_ROUTE,
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": "#841b52",
            "line-width": 4,
          },
        });

        // Halo highlight pembeli yang sedang dipilih/di-hover pada tabel ApprovalGate1
        map.addLayer({
          id: LAYER_BUYERS_HIGHLIGHT,
          type: "circle",
          source: SOURCE_BUYERS,
          filter: buildHighlightedBuyerFilter(highlightedBuyerIdsRef.current),
          paint: {
            "circle-radius": 13,
            "circle-color": "#841b52",
            "circle-opacity": 0.15,
            "circle-stroke-color": "#841b52",
            "circle-stroke-width": 2.5,
          },
        });

        // Titik pembeli berdasarkan buyer_type
        map.addLayer({
          id: LAYER_BUYERS_CIRCLE,
          type: "circle",
          source: SOURCE_BUYERS,
          paint: {
            "circle-radius": 7,
            "circle-color": [
              "match",
              ["get", "buyer_type"],
              "restoran",
              BUYER_TYPE.restoran.color,
              "katering",
              BUYER_TYPE.katering.color,
              "warung",
              BUYER_TYPE.warung.color,
              "pasar",
              BUYER_TYPE.pasar.color,
              "#475569",
            ],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        });

        // Interaksi klik & hover poligon petak
        map.on("click", LAYER_PLOTS_FILL, (event) => {
          const plot = readPlotFromEvent(event, plotsRef.current);
          if (!plot) {
            return;
          }
          onSelectPlotRef.current?.(plot.code, plot);
          popup
            .setLngLat(event.lngLat)
            .setDOMContent(buildPlotPopupContent(plot))
            .addTo(map);
        });

        map.on("mousemove", LAYER_PLOTS_FILL, (event) => {
          map.getCanvas().style.cursor = "pointer";
          const plot = readPlotFromEvent(event, plotsRef.current);
          if (!plot) {
            return;
          }
          popup
            .setLngLat(event.lngLat)
            .setDOMContent(buildPlotPopupContent(plot))
            .addTo(map);
        });

        map.on("mouseleave", LAYER_PLOTS_FILL, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });

        // Interaksi hover titik pembeli (sinkron dengan tabel ApprovalGate1)
        map.on("mousemove", LAYER_BUYERS_CIRCLE, (event) => {
          map.getCanvas().style.cursor = "pointer";
          const buyer = readBuyerFromEvent(event, buyersRef.current);
          if (!buyer) {
            return;
          }
          onHoverBuyerRef.current?.(buyer.id, buyer);
          popup
            .setLngLat(event.lngLat)
            .setDOMContent(buildBuyerPopupContent(buyer))
            .addTo(map);
        });

        map.on("mouseleave", LAYER_BUYERS_CIRCLE, () => {
          map.getCanvas().style.cursor = "";
          onHoverBuyerRef.current?.(null, null);
          popup.remove();
        });

        // Penanda desa disembunyikan lewat CSS begitu petaknya cukup besar untuk diklik.
        const updateScale = () => {
          map.getContainer().dataset.scale =
            map.getZoom() < PLOT_ZOOM ? "village" : "plot";
        };
        map.on("zoom", updateScale);
        updateScale();

        ready = true;
        clearTimeout(timer);
        setSlow(false);
        setIsLoaded(true);
      }
    }

    void initMap().catch(() => fail("webgl"));

    return () => {
      isCancelled = true;
      clearTimeout(timer);
      setSlow(false);
      setIsLoaded(false);
      activePopup?.remove();
      popupRef.current = null;
      mapInstance?.remove();
      mapRef.current = null;
    };
  }, [mode]);

  // Sinkronkan sumber data poligon petak
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    const source = map.getSource(SOURCE_PLOTS) as GeoJSONSource | undefined;
    source?.setData(withStatus(plots));
    // Kalau rute sudah tampil, kamera tetap di rute walau data petak baru selesai dimuat.
    if (plots.features.length === 0 || routeRef.current.features.length > 0) return;
    fitTo(
      map,
      plots.features.flatMap((feature) => feature.geometry.coordinates[0]),
    );
  }, [plots, isLoaded]);

  // Penanda desa. Saat rute tampil, hanya desa asal kiriman yang ditandai.
  const originVillage = routeGeoJson
    ? plots.features.find(({ properties }) => properties.code === selectedPlotCode)
        ?.properties.village
    : undefined;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    let removed = false;
    let markers: { remove: () => void }[] = [];
    void import("maplibre-gl").then(({ Marker }) => {
      if (removed) return;
      const villages = groupByVillage(plots).filter(
        ([village]) => !originVillage || village === originVillage,
      );
      markers = villages.map(([village, features]) => {
        const points = features.flatMap(
          (feature) => feature.geometry.coordinates[0],
        );
        const element = buildVillageMarker(village, features, () =>
          fitTo(map, points),
        );
        return new Marker({ element, anchor: "bottom" })
          .setLngLat(centerOf(points))
          .addTo(map);
      });
    });
    return () => {
      removed = true;
      markers.forEach((marker) => marker.remove());
    };
  }, [plots, originVillage, isLoaded]);

  // Sinkronkan sumber data titik pembeli
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    const source = map.getSource(SOURCE_BUYERS) as GeoJSONSource | undefined;
    source?.setData(buyers);
  }, [buyers, isLoaded]);

  // Sinkronkan sumber data rute pengiriman
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    const source = map.getSource(SOURCE_ROUTE) as GeoJSONSource | undefined;
    source?.setData(routeGeoJson ?? EMPTY_ROUTE);
    // Di layar sentuh popup petak tetap terbuka setelah diketuk dan menutupi rute.
    popupRef.current?.remove();
    const points =
      routeGeoJson?.features.flatMap((feature) => feature.geometry.coordinates) ??
      [];
    if (points.length > 0) fitTo(map, points);
  }, [routeGeoJson, isLoaded]);

  // Sinkronkan highlight & fokus kamera saat selectedPlotCode berubah
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    if (map.getLayer(LAYER_PLOTS_SELECTED)) {
      map.setFilter(
        LAYER_PLOTS_SELECTED,
        buildSelectedPlotFilter(selectedPlotCode),
      );
    }
    // Kalau rute sudah ada, kamera mengikuti rute.
    if (selectedPlotCode && routeRef.current.features.length === 0) {
      const targetPlot = plots.features.find(
        (feature) => feature.properties.code === selectedPlotCode,
      );
      if (targetPlot) {
        map.easeTo({
          center: centerOf(targetPlot.geometry.coordinates[0]),
          zoom: Math.max(map.getZoom(), 15),
          duration: 600,
        });
      }
    }
  }, [selectedPlotCode, plots, isLoaded]);

  // Sinkronkan highlight halo pembeli saat highlightedBuyerIds berubah
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    if (map.getLayer(LAYER_BUYERS_HIGHLIGHT)) {
      map.setFilter(
        LAYER_BUYERS_HIGHLIGHT,
        buildHighlightedBuyerFilter(highlightedBuyerIds),
      );
    }
  }, [highlightedKey, highlightedBuyerIds, isLoaded]);

  return (
    <section
      aria-label="Peta geospasial Kabupaten Brebes"
      className={`relative w-full overflow-hidden bg-slate-100 ${className}`}
    >
      {mode === "unavailable" ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center" role="status">
          <p>Peta tidak tersedia. {onSelectPlot && "Pilih petak dari daftar."}</p>
          <button type="button" className="min-h-11 font-semibold text-bawang-700 underline"
            onClick={() => setMode("primary")}>
            Coba muat peta lagi
          </button>
        </div>
      ) : (
        <div key={mode} ref={containerRef} className="h-full w-full" />
      )}

      {slow && mode !== "unavailable" && (
        <p role="status" className="absolute inset-x-3 bottom-8 rounded-md bg-white p-2 text-sm shadow-md">
          Peta masih dimuat. {onSelectPlot && "Kamu tetap bisa memilih petak dari daftar."}
        </p>
      )}

      <details
        hidden={mode === "unavailable"}
        open={legendOpen}
        onToggle={(event) => setLegendOpen(event.currentTarget.open)}
        className="absolute top-3 left-3 max-w-[calc(100%-4.5rem)] lg:top-auto lg:bottom-3 rounded-md bg-white px-3 py-2 text-sm text-slate-800 shadow-md ring-1 ring-slate-900/15"
      >
        <summary className="cursor-pointer font-semibold">Keterangan peta</summary>
        <ul className="mt-2 space-y-1">
          {countPlotStatus(plots).map(([status]) => (
            <li key={status} className="flex items-center gap-2">
              <span
                className="h-3 w-4 rounded-xs border-2"
                style={{
                  borderColor: PLOT_STATUS[status].line,
                  borderStyle: status === "cloudy" ? "dashed" : "solid",
                  backgroundColor: `${PLOT_STATUS[status].fill}80`,
                }}
              />
              {PLOT_STATUS[status].label}
            </li>
          ))}
        </ul>
        <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-slate-200 pt-2">
          {(Object.keys(BUYER_TYPE) as BuyerType[]).map((type) => (
            <li key={type} className="flex items-center gap-2">
              <span
                className="size-2.5 rounded-full"
                style={{ backgroundColor: BUYER_TYPE[type].color }}
              />
              {BUYER_TYPE[type].label}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
