-- Nama siswa dari Google Form bisa beda ejaan huruf besar/kecil ("Aqila" vs "AQILA").
-- Tanpa normalisasi, satu siswa terpecah jadi beberapa baris: rata-rata, ranking,
-- dan nomor pengerjaan jadi salah.
-- Jalankan SETELAH add-tryout-detail-rpc.sql, add-data-status-rpc.sql,
-- dan add-get-profil-siswa-rpc.sql.

-- =========================================================
-- Helper: ejaan nama yang ditampilkan ke pengguna
-- Prioritas: label master_lookup -> ejaan terbanyak di data nilai -> apa adanya.
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_display_student(raw TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    (
      SELECT m.label
      FROM master_lookup m
      WHERE m.jenis = 'siswa'
        AND m.status = 'ACTIVE'
        AND m.kunci = bimbel_normalize_name(raw)
        AND NULLIF(btrim(m.label), '') IS NOT NULL
      LIMIT 1
    ),
    (
      SELECT d.metadata->>'student'
      FROM data_sekolah_v2 d
      WHERE d.category = 'NILAI'
        AND (d.status = 'ACTIVE' OR d.status IS NULL)
        AND bimbel_normalize_name(d.metadata->>'student') = bimbel_normalize_name(raw)
      GROUP BY d.metadata->>'student'
      ORDER BY count(*) DESC, d.metadata->>'student'
      LIMIT 1
    ),
    raw
  );
$$;

GRANT EXECUTE ON FUNCTION bimbel_display_student(TEXT) TO web_anon, postgres;

-- =========================================================
-- get_rata_rata_universal: kelompokkan per nama ternormalisasi.
-- Kelompok tidak lagi jadi kunci grouping supaya baris tanpa kelompok
-- tidak memecah rata-rata siswa yang sama.
-- =========================================================
CREATE OR REPLACE FUNCTION get_rata_rata_universal (
  search_subject         TEXT DEFAULT NULL,
  search_student         TEXT DEFAULT NULL,
  search_paket           TEXT DEFAULT NULL,
  search_assessment_type TEXT DEFAULT NULL
)
RETURNS TABLE (
  mata_pelajaran  TEXT,
  nama_siswa      TEXT,
  kelompok        TEXT,
  paket           TEXT,
  jenis           TEXT,
  rata_rata_nilai NUMERIC,
  nilai_tertinggi NUMERIC,
  jumlah_data     BIGINT,
  total_pertemuan BIGINT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_student TEXT := search_student;
  v_subject TEXT := search_subject;
  v_paket   TEXT := search_paket;
BEGIN
  IF NOT bimbel_is_student(v_student) THEN
    IF bimbel_is_student(v_subject) THEN
      v_student := v_subject;
    ELSIF bimbel_is_student(v_paket) THEN
      v_student := v_paket;
    END IF;
  END IF;

  IF bimbel_is_student(v_subject) THEN v_subject := NULL; END IF;
  IF bimbel_is_student(v_paket) THEN v_paket := NULL; END IF;

  RETURN QUERY
  SELECT
    (d.metadata->>'subject')::text,
    bimbel_display_student(bimbel_normalize_name(d.metadata->>'student')),
    COALESCE(MAX(NULLIF(btrim(d.metadata->>'group'), '')), 'Umum'),
    (d.metadata->>'paket')::text,
    (d.metadata->>'assessment_type')::text,
    ROUND(AVG(bimbel_to_numeric(d.metadata->>'score')), 2),
    MAX(bimbel_to_numeric(d.metadata->>'score')),
    COUNT(*),
    COUNT(bimbel_to_numeric(d.metadata->>'meeting'))
  FROM data_sekolah_v2 d
  WHERE d.category = 'NILAI'
    AND (d.status = 'ACTIVE' OR d.status IS NULL)
    AND bimbel_text_match(d.metadata->>'subject', v_subject)
    AND bimbel_text_match(d.metadata->>'student', v_student)
    AND bimbel_paket_match(d.metadata->>'paket', v_paket)
    AND bimbel_text_match(d.metadata->>'assessment_type', search_assessment_type)
  GROUP BY
    (d.metadata->>'subject'),
    bimbel_normalize_name(d.metadata->>'student'),
    (d.metadata->>'paket'),
    (d.metadata->>'assessment_type')
  ORDER BY 6 DESC NULLS LAST;
END;
$$;

-- =========================================================
-- View submission: nomor pengerjaan dihitung per nama ternormalisasi,
-- dan nama yang tampil memakai ejaan kanonik.
-- =========================================================
CREATE OR REPLACE VIEW bimbel_submission_nilai AS
SELECT
  d.id,
  d.metadata,
  bimbel_display_student(d.metadata->>'student') AS nama_siswa,
  (d.metadata->>'subject')::text         AS mata_pelajaran,
  (d.metadata->>'paket')::text           AS paket,
  (d.metadata->>'assessment_type')::text AS jenis,
  (d.metadata->>'date')::text            AS tanggal,
  bimbel_to_numeric(d.metadata->>'score') AS nilai,
  COALESCE(
    NULLIF(bimbel_first_int(d.metadata->>'pengerjaan'), 0),
    ROW_NUMBER() OVER (
      PARTITION BY
        bimbel_normalize_name(d.metadata->>'student'),
        d.metadata->>'subject',
        d.metadata->>'paket'
      ORDER BY
        COALESCE(d.metadata->>'submitted_at', d.metadata->>'date') NULLS LAST,
        d.id
    )::int
  ) AS pengerjaan_ke
FROM data_sekolah_v2 d
WHERE d.category = 'NILAI'
  AND (d.status = 'ACTIVE' OR d.status IS NULL);

GRANT SELECT ON bimbel_submission_nilai TO web_anon, postgres;

-- =========================================================
-- get_status_data: daftar siswa tanpa duplikat ejaan.
-- =========================================================
CREATE OR REPLACE FUNCTION get_status_data()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'nilai_aktif',
      (SELECT count(*)::int
       FROM data_sekolah_v2
       WHERE category = 'NILAI'
         AND (status = 'ACTIVE' OR status IS NULL)),
    'dokumen_aktif',
      (SELECT count(*)::int FROM documents),
    'mapel',
      COALESCE(
        (SELECT jsonb_agg(DISTINCT s ORDER BY s)
         FROM (
           SELECT metadata->>'subject' AS s
           FROM data_sekolah_v2
           WHERE category = 'NILAI'
             AND (status = 'ACTIVE' OR status IS NULL)
             AND metadata->>'subject' IS NOT NULL
             AND TRIM(metadata->>'subject') <> ''
         ) t),
        '[]'::jsonb
      ),
    'siswa',
      COALESCE(
        (SELECT jsonb_agg(DISTINCT s ORDER BY s)
         FROM (
           SELECT bimbel_display_student(metadata->>'student') AS s
           FROM data_sekolah_v2
           WHERE category = 'NILAI'
             AND (status = 'ACTIVE' OR status IS NULL)
             AND metadata->>'student' IS NOT NULL
             AND TRIM(metadata->>'student') <> ''
         ) t),
        '[]'::jsonb
      )
  );
$$;

GRANT EXECUTE ON FUNCTION get_status_data() TO web_anon, postgres;

-- =========================================================
-- get_profil_siswa: fallback dari baris nilai ikut dinormalisasi.
-- =========================================================
CREATE OR REPLACE FUNCTION get_profil_siswa(
  search_name TEXT DEFAULT NULL
)
RETURNS TABLE (
  nama      TEXT,
  jenis     TEXT,
  kelompok  TEXT,
  atribut   JSONB
)
LANGUAGE sql
STABLE
AS $$
  WITH master_rows AS (
    SELECT
      m.label AS nama,
      m.jenis,
      COALESCE(
        NULLIF(btrim(m.atribut->>'group'), ''),
        NULLIF(btrim(m.atribut->>'kelompok'), '')
      ) AS kelompok,
      m.atribut
    FROM master_lookup m
    WHERE m.status = 'ACTIVE'
      AND m.jenis = 'siswa'
      AND (
        search_name IS NULL
        OR btrim(search_name) = ''
        OR m.label ILIKE '%' || btrim(search_name) || '%'
        OR m.kunci = bimbel_normalize_name(search_name)
      )
  ),
  nilai_rows AS (
    SELECT DISTINCT ON (bimbel_normalize_name(d.metadata->>'student'))
      bimbel_display_student(d.metadata->>'student') AS nama,
      'siswa'::text AS jenis,
      COALESCE(
        NULLIF(btrim(d.metadata->>'group'), ''),
        NULLIF(btrim(d.metadata->>'kelompok'), '')
      ) AS kelompok,
      jsonb_strip_nulls(jsonb_build_object(
        'group', d.metadata->>'group',
        'learning_menu', d.metadata->>'learning_menu'
      )) AS atribut
    FROM data_sekolah_v2 d
    WHERE d.category = 'NILAI'
      AND (d.status = 'ACTIVE' OR d.status IS NULL)
      AND search_name IS NOT NULL
      AND btrim(search_name) <> ''
      AND (d.metadata->>'student') ILIKE '%' || btrim(search_name) || '%'
      AND NOT EXISTS (SELECT 1 FROM master_rows)
    ORDER BY bimbel_normalize_name(d.metadata->>'student'), d.id DESC
  )
  SELECT * FROM master_rows
  UNION ALL
  SELECT * FROM nilai_rows
  ORDER BY 1;
$$;

GRANT EXECUTE ON FUNCTION get_profil_siswa(TEXT) TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
