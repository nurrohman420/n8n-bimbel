-- Master generik + kontrak jenis (join key saja).
-- Tempel SEMUA atribut JSON ke baris ingest yang masih kosong, kecuali kunci/nilai tryout.
-- Jalankan: Get-Content sql/add-master-lookup.sql | docker exec -i bimbel-n8n-postgres psql -U postgres -d n8n_bimbel

CREATE OR REPLACE FUNCTION bimbel_normalize_name(value TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(
    btrim(regexp_replace(lower(COALESCE(value, '')), '\s+', ' ', 'g')),
    ''
  );
$$;

GRANT EXECUTE ON FUNCTION bimbel_normalize_name(TEXT) TO web_anon, postgres;

CREATE TABLE IF NOT EXISTS master_lookup (
  id              BIGSERIAL PRIMARY KEY,
  jenis           TEXT NOT NULL,
  kunci           TEXT NOT NULL,
  label           TEXT,
  atribut         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'ACTIVE',
  source_file     TEXT,
  drive_file_id   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT master_lookup_status_chk CHECK (status IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT master_lookup_jenis_kunci_uq UNIQUE (jenis, kunci)
);

CREATE INDEX IF NOT EXISTS idx_master_lookup_jenis_status
  ON master_lookup (jenis, status);

CREATE INDEX IF NOT EXISTS idx_master_lookup_drive_file_id
  ON master_lookup (drive_file_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON master_lookup TO web_anon;
GRANT USAGE, SELECT ON SEQUENCE master_lookup_id_seq TO web_anon;

-- Satu baris per jenis: field baku mana yang jadi kunci join.
CREATE TABLE IF NOT EXISTS enrich_contract (
  jenis          TEXT PRIMARY KEY,
  lookup_field   TEXT NOT NULL,
  note           TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON enrich_contract TO web_anon;

INSERT INTO enrich_contract (jenis, lookup_field, note) VALUES
  ('siswa', 'student', 'Tempel semua atribut master siswa; kunci = nama siswa'),
  ('tutor', 'tutor', 'Tempel semua atribut master tutor; kunci = nama tutor')
ON CONFLICT (jenis) DO UPDATE
SET lookup_field = EXCLUDED.lookup_field,
    note = EXCLUDED.note,
    updated_at = NOW();

-- Key yang tidak boleh ditimpa / tidak disimpan sebagai atribut master.
CREATE OR REPLACE FUNCTION bimbel_master_reserved_keys()
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'student', 'score', 'responses', 'response_count',
    'date', 'submitted_at', 'pengerjaan', 'assessment_type', 'paket',
    'subject', 'is_answer_key', 'sheet', 'meeting',
    'match_status', 'student_id', 'master_ref', 'field_source', 'field_conflict',
    'predicate', 'note', 'attendance',
    '_normalized', '_category', 'kunci', 'nama', 'nama_normalized',
    'jenis', 'id', 'label'
  ];
$$;

CREATE OR REPLACE FUNCTION bimbel_canon_attr_key(key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(btrim(COALESCE(key, '')))
    WHEN 'kelompok' THEN 'group'
    WHEN 'kelompok belajar' THEN 'group'
    WHEN 'kampus' THEN 'campus'
    WHEN 'cabang' THEN 'campus'
    WHEN 'kelas' THEN 'class'
    ELSE lower(btrim(COALESCE(key, '')))
  END;
$$;

DROP FUNCTION IF EXISTS bimbel_stamp_master_attrs(JSONB, JSONB, TEXT[]);

CREATE OR REPLACE FUNCTION bimbel_stamp_master_attrs(
  meta JSONB,
  attrs JSONB,
  skip_keys TEXT[],
  p_jenis TEXT DEFAULT NULL,
  p_master_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  result JSONB := COALESCE(meta, '{}'::jsonb);
  rec RECORD;
  canon TEXT;
  existing TEXT;
  prev_id BIGINT;
  src JSONB;
  conflicts JSONB;
BEGIN
  IF attrs IS NULL OR jsonb_typeof(attrs) <> 'object' THEN
    RETURN result;
  END IF;

  src := COALESCE(result->'field_source', '{}'::jsonb);
  conflicts := COALESCE(result->'field_conflict', '{}'::jsonb);

  FOR rec IN SELECT key, value FROM jsonb_each(attrs)
  LOOP
    canon := bimbel_canon_attr_key(rec.key);
    IF canon IS NULL OR canon = '' THEN
      CONTINUE;
    END IF;
    IF canon = ANY (skip_keys) THEN
      CONTINUE;
    END IF;
    IF rec.value IS NULL OR rec.value = 'null'::jsonb THEN
      CONTINUE;
    END IF;
    IF jsonb_typeof(rec.value) = 'string' AND btrim(rec.value #>> '{}') = '' THEN
      CONTINUE;
    END IF;

    existing := NULLIF(btrim(COALESCE(result->>canon, '')), '');
    IF existing IS NOT NULL THEN
      IF p_master_id IS NOT NULL AND src ? canon THEN
        prev_id := NULLIF(src->canon->>'master_id', '')::bigint;
        IF prev_id IS NOT NULL AND prev_id IS DISTINCT FROM p_master_id THEN
          conflicts := conflicts || jsonb_build_object(
            canon,
            jsonb_build_object(
              'kept', src->canon,
              'skipped', jsonb_build_object(
                'jenis', p_jenis,
                'master_id', p_master_id
              )
            )
          );
        END IF;
      END IF;
      CONTINUE;
    END IF;

    result := result || jsonb_build_object(canon, rec.value);
    IF p_master_id IS NOT NULL THEN
      src := src || jsonb_build_object(
        canon,
        jsonb_build_object('jenis', p_jenis, 'master_id', p_master_id)
      );
    END IF;
  END LOOP;

  IF src <> '{}'::jsonb THEN
    result := result || jsonb_build_object('field_source', src);
  ELSE
    result := result - 'field_source';
  END IF;
  IF conflicts <> '{}'::jsonb THEN
    result := result || jsonb_build_object('field_conflict', conflicts);
  ELSE
    result := result - 'field_conflict';
  END IF;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION bimbel_master_reserved_keys() TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_canon_attr_key(TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_stamp_master_attrs(JSONB, JSONB, TEXT[], TEXT, BIGINT) TO web_anon, postgres;

CREATE OR REPLACE FUNCTION upsert_master_lookup_batch(p_rows JSONB)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  upserted BIGINT := 0;
  rec JSONB;
  v_jenis TEXT;
  v_kunci TEXT;
  v_label TEXT;
  v_attr JSONB;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN 0;
  END IF;

  FOR rec IN SELECT value FROM jsonb_array_elements(p_rows)
  LOOP
    v_jenis := NULLIF(btrim(lower(COALESCE(rec->>'jenis', ''))), '');
    v_label := NULLIF(btrim(COALESCE(rec->>'label', rec->>'nama', rec->>'kunci', '')), '');
    v_kunci := bimbel_normalize_name(COALESCE(rec->>'kunci', rec->>'nama', v_label));
    IF v_jenis IS NULL OR v_kunci IS NULL THEN
      CONTINUE;
    END IF;

    v_attr := COALESCE(rec->'atribut', '{}'::jsonb);
    IF jsonb_typeof(v_attr) <> 'object' THEN
      v_attr := '{}'::jsonb;
    END IF;

    INSERT INTO master_lookup (
      jenis, kunci, label, atribut, source_file, drive_file_id, status, updated_at
    )
    VALUES (
      v_jenis,
      v_kunci,
      v_label,
      v_attr,
      NULLIF(rec->>'source_file', ''),
      NULLIF(rec->>'drive_file_id', ''),
      'ACTIVE',
      NOW()
    )
    ON CONFLICT (jenis, kunci) DO UPDATE SET
      label = COALESCE(EXCLUDED.label, master_lookup.label),
      atribut = master_lookup.atribut || EXCLUDED.atribut,
      source_file = COALESCE(EXCLUDED.source_file, master_lookup.source_file),
      drive_file_id = COALESCE(EXCLUDED.drive_file_id, master_lookup.drive_file_id),
      status = 'ACTIVE',
      updated_at = NOW();

    upserted := upserted + 1;
  END LOOP;

  RETURN upserted;
END;
$$;

GRANT EXECUTE ON FUNCTION upsert_master_lookup_batch(JSONB) TO web_anon, postgres;

CREATE OR REPLACE FUNCTION enrich_data_sekolah_from_master()
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  updated_count BIGINT := 0;
  skip_keys TEXT[] := bimbel_master_reserved_keys();
  d RECORD;
  c RECORD;
  m RECORD;
  meta JSONB;
  refs JSONB;
  lookup_val TEXT;
  any_lookup BOOLEAN;
  any_hit BOOLEAN;
BEGIN
  FOR d IN
    SELECT id, metadata
    FROM data_sekolah_v2
    WHERE category = 'NILAI'
      AND (status = 'ACTIVE' OR status IS NULL)
  LOOP
    meta := COALESCE(d.metadata, '{}'::jsonb);
    refs := COALESCE(meta->'master_ref', '{}'::jsonb);
    any_lookup := false;
    any_hit := false;

    FOR c IN SELECT jenis, lookup_field FROM enrich_contract
    LOOP
      lookup_val := NULLIF(btrim(COALESCE(meta->>c.lookup_field, '')), '');
      IF lookup_val IS NULL THEN
        CONTINUE;
      END IF;
      any_lookup := true;

      SELECT * INTO m
      FROM master_lookup
      WHERE jenis = c.jenis
        AND status = 'ACTIVE'
        AND kunci = bimbel_normalize_name(lookup_val)
      LIMIT 1;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      any_hit := true;
      refs := refs || jsonb_build_object(c.jenis, m.id);
      meta := bimbel_stamp_master_attrs(
        meta,
        m.atribut,
        skip_keys || ARRAY[c.lookup_field],
        c.jenis,
        m.id
      );
    END LOOP;

    IF NOT any_lookup THEN
      meta := meta || jsonb_build_object('match_status', 'skipped');
    ELSIF any_hit THEN
      meta := meta || jsonb_build_object(
        'match_status', 'matched',
        'master_ref', refs
      );
    ELSE
      meta := meta || jsonb_build_object('match_status', 'unmatched');
    END IF;

    IF meta IS DISTINCT FROM d.metadata THEN
      UPDATE data_sekolah_v2
      SET metadata = meta, updated_at = NOW()
      WHERE id = d.id;
      updated_count := updated_count + 1;
    END IF;
  END LOOP;

  RETURN updated_count;
END;
$$;

GRANT EXECUTE ON FUNCTION enrich_data_sekolah_from_master() TO web_anon, postgres;

CREATE OR REPLACE FUNCTION bimbel_unstamp_master_ids(meta JSONB, p_ids BIGINT[])
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  result JSONB := COALESCE(meta, '{}'::jsonb);
  src JSONB := COALESCE(result->'field_source', '{}'::jsonb);
  refs JSONB := COALESCE(result->'master_ref', '{}'::jsonb);
  conflicts JSONB := COALESCE(result->'field_conflict', '{}'::jsonb);
  rec RECORD;
  mid BIGINT;
  new_refs JSONB := '{}'::jsonb;
  ref_rec RECORD;
BEGIN
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
    RETURN result;
  END IF;

  FOR rec IN SELECT key, value FROM jsonb_each(src)
  LOOP
    mid := NULLIF(rec.value->>'master_id', '')::bigint;
    IF mid IS NOT NULL AND mid = ANY (p_ids) THEN
      result := result - rec.key;
      src := src - rec.key;
      conflicts := conflicts - rec.key;
    END IF;
  END LOOP;

  FOR ref_rec IN SELECT key, value FROM jsonb_each(refs)
  LOOP
    mid := NULLIF(ref_rec.value #>> '{}', '')::bigint;
    IF mid IS NULL OR NOT (mid = ANY (p_ids)) THEN
      new_refs := new_refs || jsonb_build_object(ref_rec.key, ref_rec.value);
    END IF;
  END LOOP;

  IF src = '{}'::jsonb THEN
    result := result - 'field_source';
  ELSE
    result := result || jsonb_build_object('field_source', src);
  END IF;
  IF new_refs = '{}'::jsonb THEN
    result := result - 'master_ref';
  ELSE
    result := result || jsonb_build_object('master_ref', new_refs);
  END IF;
  IF conflicts = '{}'::jsonb THEN
    result := result - 'field_conflict';
  ELSE
    result := result || jsonb_build_object('field_conflict', conflicts);
  END IF;

  RETURN result;
END;
$$;

-- Isi ulang dari master ACTIVE yang masih ada (first-wins + field_source).
CREATE OR REPLACE FUNCTION bimbel_enrich_metadata(meta JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  skip_keys TEXT[] := bimbel_master_reserved_keys();
  result JSONB := COALESCE(meta, '{}'::jsonb);
  refs JSONB := '{}'::jsonb;
  c RECORD;
  m RECORD;
  lookup_val TEXT;
  any_lookup BOOLEAN := false;
  any_hit BOOLEAN := false;
BEGIN
  FOR c IN SELECT jenis, lookup_field FROM enrich_contract
  LOOP
    lookup_val := NULLIF(btrim(COALESCE(result->>c.lookup_field, '')), '');
    IF lookup_val IS NULL THEN
      CONTINUE;
    END IF;
    any_lookup := true;

    SELECT * INTO m
    FROM master_lookup
    WHERE jenis = c.jenis
      AND status = 'ACTIVE'
      AND kunci = bimbel_normalize_name(lookup_val)
    LIMIT 1;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    any_hit := true;
    refs := refs || jsonb_build_object(c.jenis, m.id);
    result := bimbel_stamp_master_attrs(
      result,
      m.atribut,
      skip_keys || ARRAY[c.lookup_field],
      c.jenis,
      m.id
    );
  END LOOP;

  IF NOT any_lookup THEN
    result := result || jsonb_build_object('match_status', 'skipped');
  ELSIF any_hit THEN
    result := result || jsonb_build_object(
      'match_status', 'matched',
      'master_ref', COALESCE(result->'master_ref', '{}'::jsonb) || refs
    );
  ELSE
    result := (result - 'master_ref') || jsonb_build_object('match_status', 'unmatched');
  END IF;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION bimbel_unstamp_master_ids(JSONB, BIGINT[]) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_enrich_metadata(JSONB) TO web_anon, postgres;

CREATE OR REPLACE FUNCTION cleanup_drive_file(p_file_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  master_ids BIGINT[];
  d RECORD;
  next_meta JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('cleanup_drive_file:' || p_file_id));

  SELECT coalesce(array_agg(id), ARRAY[]::bigint[])
  INTO master_ids
  FROM master_lookup
  WHERE drive_file_id = p_file_id;

  IF array_length(master_ids, 1) IS NOT NULL THEN
    FOR d IN
      SELECT id, metadata
      FROM data_sekolah_v2
      WHERE (status = 'ACTIVE' OR status IS NULL)
        AND drive_file_id IS DISTINCT FROM p_file_id
        AND (
          metadata ? 'field_source'
          OR metadata ? 'master_ref'
        )
    LOOP
      next_meta := bimbel_unstamp_master_ids(d.metadata, master_ids);
      next_meta := bimbel_enrich_metadata(next_meta);
      IF next_meta IS DISTINCT FROM d.metadata THEN
        UPDATE data_sekolah_v2
        SET metadata = next_meta, updated_at = NOW()
        WHERE id = d.id;
      END IF;
    END LOOP;

    DELETE FROM master_lookup WHERE drive_file_id = p_file_id;
  END IF;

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

GRANT EXECUTE ON FUNCTION cleanup_drive_file(TEXT) TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
