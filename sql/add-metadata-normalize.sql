-- Step 2: normalisasi key metadata antar file/kategori
-- Kamus sinonim + fungsi SQL agar ingest dan backfill memakai aturan yang sama.

CREATE TABLE IF NOT EXISTS metadata_key_map (
  alias_key      TEXT PRIMARY KEY,
  canonical_key  TEXT NOT NULL,
  category       TEXT, -- NULL = berlaku semua kategori
  note           TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_metadata_key_map_canonical
  ON metadata_key_map (canonical_key);

GRANT SELECT, INSERT, UPDATE, DELETE ON metadata_key_map TO web_anon;

-- Seed kamus (idempotent)
INSERT INTO metadata_key_map (alias_key, canonical_key, category, note) VALUES
  -- siswa
  ('student', 'student', NULL, 'kanonik'),
  ('nama', 'student', NULL, NULL),
  ('nama siswa', 'student', NULL, NULL),
  ('nama_siswa', 'student', NULL, NULL),
  ('namasiswa', 'student', NULL, NULL),
  ('siswa', 'student', NULL, NULL),
  ('name', 'student', NULL, NULL),
  ('participant', 'student', NULL, NULL),

  -- mapel
  ('subject', 'subject', NULL, 'kanonik'),
  ('mapel', 'subject', NULL, NULL),
  ('mata pelajaran', 'subject', NULL, NULL),
  ('mata_pelajaran', 'subject', NULL, NULL),
  ('matapelajaran', 'subject', NULL, NULL),
  ('pelajaran', 'subject', NULL, NULL),

  -- nilai
  ('score', 'score', 'NILAI', 'kanonik'),
  ('skor', 'score', 'NILAI', NULL),
  ('nilai', 'score', 'NILAI', NULL),
  ('nilai siswa', 'score', 'NILAI', NULL),
  ('nilai_siswa', 'score', 'NILAI', NULL),
  ('poin', 'score', 'NILAI', NULL),
  ('point', 'score', 'NILAI', NULL),

  -- pertemuan (sesi kelas, bukan urutan tryout)
  ('meeting', 'meeting', NULL, 'kanonik'),
  ('pertemuan', 'meeting', NULL, NULL),
  ('pertemuan ke', 'meeting', NULL, NULL),
  ('pertemuan_ke', 'meeting', NULL, NULL),
  ('sesi', 'meeting', NULL, NULL),
  ('session', 'meeting', NULL, NULL),

  -- pengerjaan (urutan percobaan tryout; view memakai ini bila ada)
  ('pengerjaan', 'pengerjaan', 'NILAI', 'kanonik'),
  ('pengerjaan ke', 'pengerjaan', 'NILAI', NULL),
  ('pengerjaan_ke', 'pengerjaan', 'NILAI', NULL),
  ('percobaan', 'pengerjaan', 'NILAI', NULL),
  ('attempt', 'pengerjaan', 'NILAI', NULL),
  ('attempts', 'pengerjaan', 'NILAI', NULL),

  -- kelas
  ('class', 'class', NULL, 'kanonik'),
  ('kelas', 'class', NULL, NULL),
  ('tingkat', 'class', NULL, NULL),
  ('grade', 'class', NULL, NULL),

  -- materi/topik
  ('topic', 'topic', NULL, 'kanonik'),
  ('materi', 'topic', NULL, NULL),
  ('topik', 'topic', NULL, NULL),
  ('bab', 'topic', NULL, NULL),

  -- tutor
  ('tutor', 'tutor', NULL, 'kanonik'),
  ('pengampu', 'tutor', NULL, NULL),
  ('guru', 'tutor', NULL, NULL),
  ('pengajar', 'tutor', NULL, NULL),
  ('teacher', 'tutor', NULL, NULL),

  -- kelompok
  ('group', 'group', NULL, 'kanonik'),
  ('kelompok', 'group', NULL, NULL),
  ('kelompok belajar', 'group', NULL, NULL),
  ('kelompok_belajar', 'group', NULL, NULL),
  ('rombongan', 'group', NULL, NULL),

  -- tanggal
  ('date', 'date', NULL, 'kanonik'),
  ('tanggal', 'date', NULL, NULL),
  ('tgl', 'date', NULL, NULL),
  ('hari', 'date', NULL, NULL),

  -- waktu submit penuh (pengurut percobaan tryout)
  ('submitted_at', 'submitted_at', 'NILAI', 'kanonik'),
  ('submitted at', 'submitted_at', 'NILAI', NULL),
  ('waktu', 'submitted_at', 'NILAI', NULL),

  -- predikat
  ('predicate', 'predicate', 'NILAI', 'kanonik'),
  ('predikat', 'predicate', 'NILAI', NULL),
  ('grade letter', 'predicate', 'NILAI', NULL),

  -- catatan
  ('note', 'note', NULL, 'kanonik'),
  ('catatan', 'note', NULL, NULL),
  ('keterangan', 'note', NULL, NULL),
  ('remark', 'note', NULL, NULL),
  ('remarks', 'note', NULL, NULL),

  -- sheet
  ('sheet', 'sheet', NULL, 'kanonik'),
  ('_sheetname', 'sheet', NULL, NULL),
  ('sheetname', 'sheet', NULL, NULL),
  ('nama sheet', 'sheet', NULL, NULL),

  -- absensi
  ('attendance', 'attendance', NULL, 'kanonik'),
  ('kehadiran', 'attendance', NULL, NULL),
  ('hadir', 'attendance', NULL, NULL),
  ('status kehadiran', 'attendance', NULL, NULL),
  ('status_kehadiran', 'attendance', NULL, NULL),
  ('absen', 'attendance', NULL, NULL),
  ('presence', 'attendance', NULL, NULL)
ON CONFLICT (alias_key) DO UPDATE
  SET canonical_key = EXCLUDED.canonical_key,
      category = EXCLUDED.category,
      note = EXCLUDED.note,
      updated_at = NOW();

-- Normalisasi satu objek metadata
CREATE OR REPLACE FUNCTION normalize_metadata_keys (
  p_metadata JSONB,
  p_category TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  result JSONB := '{}'::jsonb;
  key TEXT;
  val JSONB;
  alias_norm TEXT;
  canon TEXT;
  keep_raw JSONB := '{}'::jsonb;
BEGIN
  IF p_metadata IS NULL OR p_metadata = '{}'::jsonb THEN
    RETURN '{}'::jsonb;
  END IF;

  FOR key, val IN SELECT * FROM jsonb_each(p_metadata)
  LOOP
    alias_norm := lower(trim(regexp_replace(key, '[\s_]+', ' ', 'g')));
    alias_norm := replace(alias_norm, E'\uFEFF', '');

    SELECT m.canonical_key INTO canon
    FROM metadata_key_map m
    WHERE m.alias_key = alias_norm
      AND (m.category IS NULL OR p_category IS NULL OR m.category = p_category)
    ORDER BY CASE WHEN m.category = p_category THEN 0 ELSE 1 END
    LIMIT 1;

    IF canon IS NULL THEN
      -- simpan key asing apa adanya (lowercase + underscore)
      keep_raw := keep_raw || jsonb_build_object(
        regexp_replace(alias_norm, '\s+', '_', 'g'),
        val
      );
    ELSE
      -- jika kanonik sudah ada, jangan timpa dengan null/empty
      IF result ? canon THEN
        IF (result ->> canon) IS NULL OR btrim(COALESCE(result ->> canon, '')) = '' THEN
          result := result || jsonb_build_object(canon, val);
        END IF;
      ELSE
        result := result || jsonb_build_object(canon, val);
      END IF;
    END IF;
  END LOOP;

  -- gabungkan key asing
  result := result || keep_raw;

  -- cast score/meeting ke number bila memungkinkan
  IF result ? 'score' AND jsonb_typeof(result->'score') = 'string' THEN
    BEGIN
      result := jsonb_set(result, '{score}', to_jsonb((result->>'score')::numeric));
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END IF;

  IF result ? 'meeting' AND jsonb_typeof(result->'meeting') = 'string' THEN
    BEGIN
      result := jsonb_set(result, '{meeting}', to_jsonb((result->>'meeting')::int));
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END IF;

  IF result ? 'pengerjaan' AND jsonb_typeof(result->'pengerjaan') = 'string' THEN
    BEGIN
      result := jsonb_set(result, '{pengerjaan}', to_jsonb((regexp_match(result->>'pengerjaan', '(\d+)'))[1]::int));
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END IF;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION normalize_metadata_keys(JSONB, TEXT) TO web_anon;
GRANT EXECUTE ON FUNCTION normalize_metadata_keys(JSONB, TEXT) TO postgres;

-- Normalisasi baris data_sekolah_v2 (ingest / backfill)
CREATE OR REPLACE FUNCTION normalize_data_sekolah_row (
  p_id BIGINT DEFAULT NULL,
  p_drive_file_id TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  updated_count BIGINT := 0;
BEGIN
  WITH touched AS (
    UPDATE data_sekolah_v2 d
    SET metadata = normalize_metadata_keys(d.metadata, d.category),
        updated_at = NOW()
    WHERE (p_id IS NULL OR d.id = p_id)
      AND (p_drive_file_id IS NULL OR d.drive_file_id = p_drive_file_id)
      AND d.status = 'ACTIVE'
    RETURNING 1
  )
  SELECT count(*) INTO updated_count FROM touched;

  RETURN updated_count;
END;
$$;

GRANT EXECUTE ON FUNCTION normalize_data_sekolah_row(BIGINT, TEXT) TO web_anon;
GRANT EXECUTE ON FUNCTION normalize_data_sekolah_row(BIGINT, TEXT) TO postgres;

-- Sinkronkan data NILAI ke tabel "Bimbel" agar get_rata_rata_mapel tetap jalan
CREATE OR REPLACE FUNCTION sync_bimbel_from_data_sekolah (
  p_drive_file_id TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  synced BIGINT := 0;
BEGIN
  IF p_drive_file_id IS NOT NULL THEN
    DELETE FROM "Bimbel" b
    WHERE b.data_lengkap->>'drive_file_id' = p_drive_file_id;
  END IF;

  INSERT INTO "Bimbel" (data_lengkap)
  SELECT jsonb_build_object(
           'student', d.metadata->>'student',
           'subject', d.metadata->>'subject',
           'score', d.metadata->'score',
           'meeting', d.metadata->'meeting',
           'group', d.metadata->>'group',
           'class', d.metadata->>'class',
           'drive_file_id', d.drive_file_id,
           'source_file', d.source_file
         )
  FROM data_sekolah_v2 d
  WHERE d.category = 'NILAI'
    AND (d.status = 'ACTIVE' OR d.status IS NULL)
    AND (p_drive_file_id IS NULL OR d.drive_file_id = p_drive_file_id)
    AND d.metadata ? 'student'
    AND d.metadata ? 'subject'
    AND d.metadata ? 'score';

  GET DIAGNOSTICS synced = ROW_COUNT;
  RETURN synced;
END;
$$;

GRANT EXECUTE ON FUNCTION sync_bimbel_from_data_sekolah(TEXT) TO web_anon;
GRANT EXECUTE ON FUNCTION sync_bimbel_from_data_sekolah(TEXT) TO postgres;

NOTIFY pgrst, 'reload schema';
