# Arsitektur Agentic & Dual HITL

Dokumen ini merangkum alur kerja agentic AgroMatch Agent untuk kebutuhan proposal teknis Tech League 2026.

> **Status:** Diagram kerangka awal (placeholder).

## Diagram Alur (LangGraph StateGraph + Dual HITL)

```mermaid
flowchart TD
    A["Input Tujuan (Operator Koperasi)"] --> B["Planner Node (Gemini Function Calling)"]
    B --> C["Tool Calls: NDVI, OSM Buyers, Market Prices"]
    C --> D["Quant: NDVI Curve Fitting & Prediction Interval"]
    D --> E{"Uncertainty Guardrail\n(Melebihi Threshold?)"}
    E -- "Ya (Noisy / Tinggi)" --> F["Flag Risiko & Minta Verifikasi Ekstra"]
    E -- "Tidak (Aman)" --> G["Optimizer Alokasi & Rute (OSRM + Fallback)"]
    F --> H["Approval Gate 1 (HITL Interrupt #1)"]
    G --> H
    H --> I["Kirim Penawaran ke Portal Pembeli"]
    I --> J["Webhook: Buyer Reply"]
    J --> K["Approval Gate 2 (HITL Interrupt #2)"]
    K --> L["Kunci Pesanan & Simpan Hasil"]
```

## Komponen Kunci
- **State Persistence:** `PostgresSaver` menyimpan checkpoint graf sehingga eksekusi dapat dijeda dan dilanjutkan di dua interrupt gate.
- **Uncertainty Guardrail:** Conditional edge mendeteksi petak dengan lebar *prediction interval* NDVI tinggi (mis. 2 petak noisy pada seed).
- **Dual Human-in-the-Loop:** Operator memvalidasi estimasi & alokasi sebelum pengiriman penawaran (Gate 1), lalu mengunci pesanan akhir setelah respon pembeli (Gate 2).
