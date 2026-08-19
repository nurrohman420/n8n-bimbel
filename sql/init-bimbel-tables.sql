-- Bimbel Automation Hub
-- Skema + RPC diselaraskan dari Supabase (n8n Vector Store & tool HTTP)

CREATE EXTENSION IF NOT EXISTS vector;

-- Hapus helper lama
DROP TABLE IF EXISTS drive_folder_snapshot;
DROP TABLE IF EXISTS materi_rag_map;

-- =========================================================
-- documents : chunk + embedding RAG
-- =========================================================
CREATE TABLE IF NOT EXISTS documents (
  id             BIGSERIAL PRIMARY KEY,
  content        TEXT,
  metadata       JSONB DEFAULT '{}'::jsonb,
  embedding      vector(768),
  drive_file_id  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_drive_file_id
  ON documents (drive_file_id);

CREATE INDEX IF NOT EXISTS idx_documents_metadata
  ON documents USING GIN (metadata);

CREATE INDEX IF NOT EXISTS idx_documents_embedding_hnsw
  ON documents USING hnsw (embedding vector_cosine_ops);

-- =========================================================
-- data_sekolah_v2 : banyak baris per file (nilai/siswa/metadata)
-- =========================================================
CREATE TABLE IF NOT EXISTS data_sekolah_v2 (
  id             BIGSERIAL PRIMARY KEY,
  category       TEXT,
  source_file    TEXT,
  drive_file_id  TEXT,
  metadata       JSONB DEFAULT '{}'::jsonb,
  status         TEXT DEFAULT 'ACTIVE',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unique per file SALAH untuk model data Anda (banyak row / file)
DROP INDEX IF EXISTS uq_data_sekolah_v2_drive_file_id;

-- Longgarkan constraint status agar cocok dengan workflow Supabase (ACTIVE)
ALTER TABLE data_sekolah_v2 DROP CONSTRAINT IF EXISTS data_sekolah_v2_status_chk;
ALTER TABLE data_sekolah_v2
  ALTER COLUMN status SET DEFAULT 'ACTIVE';

ALTER TABLE data_sekolah_v2
  ADD CONSTRAINT data_sekolah_v2_status_chk
  CHECK (
    status IS NULL
    OR status IN (
      'ACTIVE', 'pending', 'processing', 'ready', 'error', 'trashed', 'INACTIVE'
    )
  );

CREATE INDEX IF NOT EXISTS idx_data_sekolah_v2_drive_file_id
  ON data_sekolah_v2 (drive_file_id);

CREATE INDEX IF NOT EXISTS idx_data_sekolah_v2_status
  ON data_sekolah_v2 (status);

CREATE INDEX IF NOT EXISTS idx_data_sekolah_v2_category
  ON data_sekolah_v2 (category);

CREATE INDEX IF NOT EXISTS idx_data_sekolah_v2_metadata
  ON data_sekolah_v2 USING GIN (metadata);

-- =========================================================
-- "Bimbel" : dipakai RPC get_rata_rata_mapel
-- =========================================================
CREATE TABLE IF NOT EXISTS "Bimbel" (
  id            BIGSERIAL PRIMARY KEY,
  data_lengkap  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bimbel_data_lengkap
  ON "Bimbel" USING GIN (data_lengkap);

-- =========================================================
-- drive_trash_processed : dedup cleanup
-- =========================================================
CREATE TABLE IF NOT EXISTS drive_trash_processed (
  file_id      TEXT PRIMARY KEY,
  file_name    TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note         TEXT
);

CREATE INDEX IF NOT EXISTS idx_drive_trash_processed_at
  ON drive_trash_processed (processed_at DESC);

-- =========================================================
-- RPC: match_documents (n8n Supabase / Postgres Vector Store)
-- =========================================================
CREATE OR REPLACE FUNCTION match_documents (
  query_embedding vector(768),
  match_count     INT DEFAULT NULL,
  filter          JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (
  id         BIGINT,
  content    TEXT,
  metadata   JSONB,
  similarity FLOAT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    documents.id,
    documents.content,
    documents.metadata,
    1 - (documents.embedding <=> query_embedding) AS similarity
  FROM documents
  WHERE documents.metadata @> filter
  ORDER BY documents.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- =========================================================
-- RPC: get_rata_rata_mapel
-- =========================================================
CREATE OR REPLACE FUNCTION get_rata_rata_mapel (
  search_subject TEXT DEFAULT ''
)
RETURNS TABLE (
  mata_pelajaran  TEXT,
  kelompok        TEXT,
  rata_rata_nilai NUMERIC,
  total_siswa     BIGINT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    (data_lengkap->>'subject')::text AS mata_pelajaran,
    COALESCE((data_lengkap->>'group')::text, 'Tanpa Kelompok') AS kelompok,
    ROUND(AVG((data_lengkap->>'score')::numeric), 2) AS rata_rata_nilai,
    COUNT(data_lengkap->>'student') AS total_siswa
  FROM "Bimbel"
  WHERE (data_lengkap->>'subject') ILIKE '%' || COALESCE(search_subject, '') || '%'
  GROUP BY (data_lengkap->>'subject'), COALESCE((data_lengkap->>'group')::text, 'Tanpa Kelompok')
  ORDER BY kelompok ASC;
END;
$$;

-- =========================================================
-- RPC: get_rata_rata_universal
-- =========================================================
CREATE OR REPLACE FUNCTION get_rata_rata_universal (
  search_subject TEXT DEFAULT NULL,
  search_student TEXT DEFAULT NULL
)
RETURNS TABLE (
  mata_pelajaran   TEXT,
  nama_siswa       TEXT,
  kelompok         TEXT,
  rata_rata_nilai  NUMERIC,
  total_pertemuan  BIGINT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    (metadata->>'subject')::text AS mata_pelajaran,
    (metadata->>'student')::text AS nama_siswa,
    COALESCE((metadata->>'group')::text, 'Umum') AS kelompok,
    ROUND(AVG((metadata->>'score')::numeric), 2) AS rata_rata_nilai,
    COUNT((metadata->>'meeting')::int) AS total_pertemuan
  FROM data_sekolah_v2
  WHERE category = 'NILAI'
    AND (status = 'ACTIVE' OR status IS NULL)
    AND (
      search_subject IS NULL
      OR TRIM(search_subject) = ''
      OR (metadata->>'subject') ILIKE '%' || TRIM(search_subject) || '%'
    )
    AND (
      search_student IS NULL
      OR TRIM(search_student) = ''
      OR (metadata->>'student') ILIKE '%' || TRIM(search_student) || '%'
    )
  GROUP BY (metadata->>'subject'), (metadata->>'student'), (metadata->>'group')
  ORDER BY rata_rata_nilai DESC;
END;
$$;

-- =========================================================
-- RPC: get_unique_drive_file_ids
-- =========================================================
CREATE OR REPLACE FUNCTION get_unique_drive_file_ids ()
RETURNS TABLE (
  drive_file_id TEXT
)
LANGUAGE sql
STABLE
AS $$
  SELECT DISTINCT ds.drive_file_id
  FROM data_sekolah_v2 ds
  WHERE ds.drive_file_id IS NOT NULL;
$$;

-- =========================================================
-- RPC: get_unique_file_ids (sekolah + documents)
-- =========================================================
CREATE OR REPLACE FUNCTION get_unique_file_ids ()
RETURNS TABLE (
  drive_file_id TEXT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT DISTINCT ds.drive_file_id
  FROM data_sekolah_v2 ds
  WHERE ds.drive_file_id IS NOT NULL

  UNION

  SELECT DISTINCT doc.drive_file_id
  FROM documents doc
  WHERE doc.drive_file_id IS NOT NULL;
END;
$$;

-- =========================================================
-- RPC: search_data_sekolah_universal
-- =========================================================
CREATE OR REPLACE FUNCTION search_data_sekolah_universal (
  filter_category TEXT DEFAULT NULL,
  query_text      TEXT DEFAULT NULL,
  match_limit     INT DEFAULT 50
)
RETURNS TABLE (
  id             BIGINT,
  category       TEXT,
  source_file    TEXT,
  drive_file_id  TEXT,
  metadata       JSONB,
  created_at     TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    d.id,
    d.category,
    d.source_file,
    d.drive_file_id,
    d.metadata,
    d.created_at
  FROM data_sekolah_v2 d
  WHERE (d.status = 'ACTIVE' OR d.status IS NULL)
    AND (
      filter_category IS NULL
      OR filter_category = ''
      OR d.category ILIKE filter_category
    )
    AND (
      query_text IS NULL
      OR query_text = ''
      OR d.metadata::text ILIKE '%' || TRIM(query_text) || '%'
      OR d.source_file ILIKE '%' || TRIM(query_text) || '%'
    )
  ORDER BY d.id DESC
  LIMIT match_limit;
END;
$$;

-- =========================================================
-- RPC: cleanup_drive_file (trash / sync lokal)
-- =========================================================
CREATE OR REPLACE FUNCTION cleanup_drive_file(p_file_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  -- Dua Drive Trigger (created + updated) bisa memproses file yang sama secara
  -- bersamaan. Tanpa kunci ini, DELETE/UPDATE saling menunggu dan Postgres
  -- membatalkan salah satunya dengan error 40P01 (deadlock detected).
  PERFORM pg_advisory_xact_lock(hashtext('cleanup_drive_file:' || p_file_id));

  DELETE FROM documents WHERE drive_file_id = p_file_id;

  UPDATE data_sekolah_v2
  SET status = 'trashed',
      updated_at = NOW()
  WHERE drive_file_id = p_file_id;

  INSERT INTO drive_trash_processed (file_id, note)
  VALUES (p_file_id, 'cleanup_drive_file')
  ON CONFLICT (file_id) DO UPDATE
    SET processed_at = NOW(),
        note = EXCLUDED.note;
END;
$$;

-- Hak akses untuk PostgREST (role anon lokal)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'web_anon') THEN
    CREATE ROLE web_anon NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO web_anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO web_anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO web_anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO web_anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO web_anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO web_anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO web_anon;

-- PostgREST butuh bisa SET ROLE ke web_anon
GRANT web_anon TO postgres;

-- Juga grant ke postgres (n8n Postgres node)
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO postgres;

-- Alias kompatibel workflow lama (parameter target_file_id)
CREATE OR REPLACE FUNCTION delete_file_data(target_file_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM cleanup_drive_file(target_file_id);
END;
$$;

GRANT EXECUTE ON FUNCTION delete_file_data(TEXT) TO web_anon;
GRANT EXECUTE ON FUNCTION delete_file_data(TEXT) TO postgres;

-- =========================================================
-- Auto-reload cache skema PostgREST
-- Tanpa ini, fungsi/tabel baru menghasilkan PGRST202 sampai PostgREST direstart.
-- =========================================================
CREATE OR REPLACE FUNCTION pgrst_watch()
RETURNS event_trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NOTIFY pgrst, 'reload schema';
END;
$$;

DROP EVENT TRIGGER IF EXISTS pgrst_ddl_watch;
CREATE EVENT TRIGGER pgrst_ddl_watch
  ON ddl_command_end
  EXECUTE FUNCTION pgrst_watch();

DROP EVENT TRIGGER IF EXISTS pgrst_drop_watch;
CREATE EVENT TRIGGER pgrst_drop_watch
  ON sql_drop
  EXECUTE FUNCTION pgrst_watch();

NOTIFY pgrst, 'reload schema';
