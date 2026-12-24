"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type {
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
  Popup,
  StyleSpecification,
} from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  mockBuyersGeoJson,
  mockPlotsGeoJson,
} from "../lib/mockData";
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

const NDVI_HARVEST_THRESHOLD = 0.68;

const EMPTY_ROUTE: RouteGeoJson = {
  type: "FeatureCollection",
  features: [],
};

const OSM_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "&copy; OpenStreetMap contributors",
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

const BUYER_TYPE_LABELS: Record<BuyerType, string> = {
  restoran: "Restoran",
  katering: "Katering",
  warung: "Warung",
  pasar: "Pasar",
};

const BUYER_TYPE_COLORS: Record<BuyerType, string> = {
  restoran: "#2563eb",
  katering: "#7c3aed",
  warung: "#0d9488",
  pasar: "#ea580c",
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

function getPolygonCenter(feature: PlotFeature): LonLat | null {
  const ring = feature.geometry.coordinates[0];
  if (!ring || ring.length === 0) {
    return null;
  }

  const points =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;

  if (points.length === 0) {
    return null;
  }

  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of points) {
    sumLng += lng;
    sumLat += lat;
  }

  return [sumLng / points.length, sumLat / points.length];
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

function formatRupiah(amount: number): string {
  return `Rp${amount.toLocaleString("id-ID")}`;
}

function buildPlotPopupContent(plot: PlotProperties): HTMLElement {
  const container = document.createElement("div");
  container.className = "space-y-1 text-xs text-slate-800";

  const title = document.createElement("div");
  title.className = "font-semibold text-slate-900";
  title.textContent = `${plot.code} — ${plot.name}`;

  const location = document.createElement("div");
  location.className = "text-slate-600";
  location.textContent = `Desa ${plot.village}, Kec. ${plot.district}`;

  const statusText = plot.is_noisy_demo
    ? "Noisy / Guardrail Aktif"
    : plot.latest_ndvi < NDVI_HARVEST_THRESHOLD
      ? "Mendekati Panen"
      : "NDVI Sehat";

  const statusBadge = document.createElement("div");
  statusBadge.className = plot.is_noisy_demo
    ? "inline-block rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-700"
    : plot.latest_ndvi < NDVI_HARVEST_THRESHOLD
      ? "inline-block rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800"
      : "inline-block rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800";
  statusBadge.textContent = statusText;

  const metrics = document.createElement("div");
  metrics.className = "pt-0.5 text-slate-700";
  metrics.textContent = `NDVI: ${plot.latest_ndvi.toFixed(3)} · Luas: ${plot.area_ha.toFixed(2)} ha`;

  const observed = document.createElement("div");
  observed.className = "text-[11px] text-slate-500";
  observed.textContent = `Observasi terakhir: ${plot.latest_obs_date}`;

  container.append(title, location, statusBadge, metrics, observed);
  return container;
}

function buildBuyerPopupContent(buyer: BuyerProperties): HTMLElement {
  const container = document.createElement("div");
  container.className = "space-y-1 text-xs text-slate-800";

  const title = document.createElement("div");
  title.className = "font-semibold text-slate-900";
  title.textContent = buyer.name;

  const category = document.createElement("div");
  category.className = "text-slate-600";
  category.textContent = `${BUYER_TYPE_LABELS[buyer.buyer_type]} · ${buyer.city}`;

  const demand = document.createElement("div");
  demand.className = "text-slate-700";
  demand.textContent = `Kebutuhan: ${buyer.demand_kg_per_week.toLocaleString("id-ID")} kg/minggu`;

  const price = document.createElement("div");
  price.className = "font-medium text-slate-800";
  price.textContent = `Harga maks: ${formatRupiah(buyer.max_price_per_kg)}/kg`;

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
  plots = mockPlotsGeoJson,
  buyers = mockBuyersGeoJson,
  routeGeoJson = null,
  selectedPlotCode = null,
  highlightedBuyerIds = [],
  onSelectPlot,
  onHoverBuyer,
  center = DEFAULT_MAP_CENTER,
  zoom = DEFAULT_MAP_ZOOM,
  className = "",
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);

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

  const routeSummary = useMemo(() => {
    const firstFeature = routeGeoJson?.features[0];
    if (!firstFeature) {
      return null;
    }
    return firstFeature.properties;
  }, [routeGeoJson]);

  const highlightedKey = highlightedBuyerIds.join("|");

  // Inisialisasi MapLibre GL secara dinamis hanya di browser (aman dari SSR Next.js)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let isCancelled = false;
    let mapInstance: MapLibreMap | null = null;
    let activePopup: Popup | null = null;

    async function initMap(): Promise<void> {
      const maplibreModule = await import("maplibre-gl");
      if (isCancelled || !containerRef.current) {
        return;
      }

      const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL;
      const mapStyle: string | StyleSpecification =
        styleUrl && styleUrl.trim().length > 0 ? styleUrl : OSM_FALLBACK_STYLE;

      const map = new maplibreModule.Map({
        container: containerRef.current,
        style: mapStyle,
        center: initialCenterRef.current,
        zoom: initialZoomRef.current,
        attributionControl: { compact: true },
      });

      const popup = new maplibreModule.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 12,
      });

      map.addControl(
        new maplibreModule.NavigationControl({ showCompass: false }),
        "top-right",
      );

      mapInstance = map;
      activePopup = popup;
      mapRef.current = map;
      popupRef.current = popup;

      map.on("load", () => {
        if (isCancelled) {
          return;
        }

        map.addSource(SOURCE_PLOTS, {
          type: "geojson",
          data: plotsRef.current,
        });
        map.addSource(SOURCE_ROUTE, {
          type: "geojson",
          data: routeRef.current,
        });
        map.addSource(SOURCE_BUYERS, {
          type: "geojson",
          data: buyersRef.current,
        });

        // Layer poligon petak: merah (noisy/guardrail), kuning/oranye (mendekati panen), hijau (NDVI sehat)
        map.addLayer({
          id: LAYER_PLOTS_FILL,
          type: "fill",
          source: SOURCE_PLOTS,
          paint: {
            "fill-color": [
              "case",
              ["boolean", ["get", "is_noisy_demo"], false],
              "#dc2626",
              ["<", ["get", "latest_ndvi"], NDVI_HARVEST_THRESHOLD],
              "#f59e0b",
              "#16a34a",
            ],
            "fill-opacity": [
              "case",
              ["boolean", ["get", "is_noisy_demo"], false],
              0.38,
              0.42,
            ],
          },
        });

        map.addLayer({
          id: LAYER_PLOTS_OUTLINE_HEALTHY,
          type: "line",
          source: SOURCE_PLOTS,
          filter: ["!", ["boolean", ["get", "is_noisy_demo"], false]],
          paint: {
            "line-color": [
              "case",
              ["<", ["get", "latest_ndvi"], NDVI_HARVEST_THRESHOLD],
              "#d97706",
              "#15803d",
            ],
            "line-width": 1.8,
          },
        });

        map.addLayer({
          id: LAYER_PLOTS_OUTLINE_NOISY,
          type: "line",
          source: SOURCE_PLOTS,
          filter: ["boolean", ["get", "is_noisy_demo"], false],
          paint: {
            "line-color": "#b91c1c",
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
            "line-color": "#2563eb",
            "line-width": 3.2,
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
            "circle-color": "#38bdf8",
            "circle-opacity": 0.35,
            "circle-stroke-color": "#0284c7",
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
              BUYER_TYPE_COLORS.restoran,
              "katering",
              BUYER_TYPE_COLORS.katering,
              "warung",
              BUYER_TYPE_COLORS.warung,
              "pasar",
              BUYER_TYPE_COLORS.pasar,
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

        setIsLoaded(true);
      });
    }

    void initMap();

    return () => {
      isCancelled = true;
      setIsLoaded(false);
      activePopup?.remove();
      popupRef.current = null;
      mapInstance?.remove();
      mapRef.current = null;
    };
  }, []);

  // Sinkronkan sumber data poligon petak
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) {
      return;
    }
    const source = map.getSource(SOURCE_PLOTS) as GeoJSONSource | undefined;
    source?.setData(plots);
  }, [plots, isLoaded]);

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
    if (selectedPlotCode) {
      const targetPlot = plots.features.find(
        (feature) => feature.properties.code === selectedPlotCode,
      );
      if (targetPlot) {
        const plotCenter = getPolygonCenter(targetPlot);
        if (plotCenter) {
          map.easeTo({ center: plotCenter, duration: 500 });
        }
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
      className={`relative h-[520px] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 ${className}`.trim()}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Legenda overlay */}
      <div className="pointer-events-none absolute bottom-3 left-3 max-w-xs rounded-lg border border-slate-200/90 bg-white/95 p-3 text-xs text-slate-700 shadow-sm backdrop-blur">
        <p className="mb-1.5 font-semibold text-slate-900">
          Klaster Bawang Merah Brebes
        </p>

        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-4 rounded-sm border border-emerald-700 bg-emerald-600/50" />
            <span>NDVI sehat (&ge; 0.68)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-4 rounded-sm border border-amber-600 bg-amber-500/50" />
            <span>Mendekati panen (&lt; 0.68)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-4 rounded-sm border-2 border-dashed border-red-700 bg-red-600/40" />
            <span>Noisy / guardrail aktif</span>
          </div>
        </div>

        <div className="mt-2 border-t border-slate-200 pt-2">
          <p className="mb-1 font-medium text-slate-800">Pembeli OSM</p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            {(Object.keys(BUYER_TYPE_LABELS) as BuyerType[]).map((type) => (
              <div key={type} className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full border border-white shadow-sm"
                  style={{ backgroundColor: BUYER_TYPE_COLORS[type] }}
                />
                <span>{BUYER_TYPE_LABELS[type]}</span>
              </div>
            ))}
          </div>
        </div>

        {routeSummary && (
          <div className="mt-2 flex items-center gap-2 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
            <span className="inline-block h-1 w-5 rounded bg-blue-600" />
            <span>
              Rute {routeSummary.total_distance_km} km · ~
              {routeSummary.est_duration_min} mnt ({routeSummary.routing_source}
              )
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
