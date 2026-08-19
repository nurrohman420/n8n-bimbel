-- Log ingest untuk skip file yang belum berubah (lebih efisien dari delete+insert buta)
CREATE TABLE IF NOT EXISTS file_ingest_log (
  drive_file_id     TEXT PRIMARY KEY,
  file_name         TEXT,
  modified_time     TIMESTAMPTZ,
  md5_checksum      TEXT,
  last_ingested_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_file_ingest_log_modified
  ON file_ingest_log (modified_time DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON file_ingest_log TO web_anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO web_anon;
