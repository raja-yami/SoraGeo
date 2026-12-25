-- offers.sql
-- Penawaran ke pembeli dan balasannya (P4). Dijalankan setelah schema.sql.
-- Dipisah dari schema.sql supaya tidak bentrok dengan pekerjaan P2.
-- run_id dan buyer_id sengaja belum memakai FOREIGN KEY karena tabel agent_runs
-- dan buyers belum final. Tambahkan setelah schema.sql selesai.

-- Satu putaran penawaran per agent run.
CREATE TABLE IF NOT EXISTS offer_rounds (
    run_id       uuid PRIMARY KEY,
    thread_id    text NOT NULL,
    opened_at    timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    -- Terisi saat semua pembeli sudah membalas atau admin memilih lanjut.
    closed_at    timestamptz,
    close_reason text CHECK (close_reason IN ('all_replied', 'admin')),
    -- Terisi setelah LangGraph benar-benar dilanjutkan ke Gate 2.
    resumed_at   timestamptz
);

-- Satu baris per pembeli. Token adalah satu-satunya kunci yang dipegang pembeli.
CREATE TABLE IF NOT EXISTS offers (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token                text NOT NULL UNIQUE,
    run_id               uuid NOT NULL REFERENCES offer_rounds (run_id) ON DELETE CASCADE,
    buyer_id             uuid NOT NULL,
    buyer_name           text NOT NULL,
    commodity            text NOT NULL,
    harvest_date         date,
    offered_kg           numeric(12, 2) NOT NULL CHECK (offered_kg > 0),
    offered_price_per_kg integer NOT NULL CHECK (offered_price_per_kg > 0),
    notified_at          timestamptz,
    -- NULL berarti pembeli belum membalas.
    reply_action         text CHECK (reply_action IN ('accept', 'counter', 'decline')),
    agreed_kg            numeric(12, 2),
    agreed_price_per_kg  integer,
    buyer_note           text,
    replied_at           timestamptz,
    UNIQUE (run_id, buyer_id),
    CHECK (reply_action IS NULL OR reply_action = 'decline'
           OR (agreed_kg > 0 AND agreed_price_per_kg > 0))
);
