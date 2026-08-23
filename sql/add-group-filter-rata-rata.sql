-- Ranking sering diminta "hanya siswa yang terdaftar pada kelompok".
-- Tanpa parameter kelompok, agent menerima semua baris (termasuk 'Umum')
-- dan harus menyaring sendiri — sering gagal.
-- Jalankan SETELAH fix-nama-siswa-duplikat.sql.

-- Pencocokan kelompok harus persis: ILIKE '%Kelompok 1%' ikut menarik "Kelompok 10".
CREATE OR REPLACE FUNCTION bimbel_group_match(grp TEXT, needle TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN needle IS NULL OR btrim(needle) = ''
      OR lower(btrim(needle)) IN ('null', 'undefined') THEN TRUE
    WHEN grp IS NULL OR btrim(grp) = '' THEN FALSE
    WHEN bimbel_normalize_name(grp) = bimbel_normalize_name(needle) THEN TRUE
    -- "1" atau "kelompok 1" sama-sama menunjuk kelompok yang sama
    WHEN btrim(needle) ~ '^\d+$'
      THEN bimbel_normalize_name(grp) = 'kelompok ' || btrim(needle)
    ELSE FALSE
  END;
$$;

GRANT EXECUTE ON FUNCTION bimbel_group_match(TEXT, TEXT) TO web_anon, postgres;

DROP FUNCTION IF EXISTS get_rata_rata_universal(TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION get_rata_rata_universal (
  search_subject         TEXT    DEFAULT NULL,
  search_student         TEXT    DEFAULT NULL,
  search_paket           TEXT    DEFAULT NULL,
  search_assessment_type TEXT    DEFAULT NULL,
  search_group           TEXT    DEFAULT NULL,
  only_with_group        BOOLEAN DEFAULT FALSE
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
  WITH agg AS (
    SELECT
      (d.metadata->>'subject')::text AS mata_pelajaran,
      bimbel_display_student(bimbel_normalize_name(d.metadata->>'student')) AS nama_siswa,
      MAX(NULLIF(btrim(d.metadata->>'group'), '')) AS kelompok_asli,
      (d.metadata->>'paket')::text AS paket,
      (d.metadata->>'assessment_type')::text AS jenis,
      ROUND(AVG(bimbel_to_numeric(d.metadata->>'score')), 2) AS rata_rata_nilai,
      MAX(bimbel_to_numeric(d.metadata->>'score')) AS nilai_tertinggi,
      COUNT(*) AS jumlah_data,
      COUNT(bimbel_to_numeric(d.metadata->>'meeting')) AS total_pertemuan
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
  )
  SELECT
    a.mata_pelajaran,
    a.nama_siswa,
    COALESCE(a.kelompok_asli, 'Umum'),
    a.paket,
    a.jenis,
    a.rata_rata_nilai,
    a.nilai_tertinggi,
    a.jumlah_data,
    a.total_pertemuan
  FROM agg a
  WHERE (COALESCE(only_with_group, FALSE) = FALSE OR a.kelompok_asli IS NOT NULL)
    AND bimbel_group_match(a.kelompok_asli, search_group)
  ORDER BY a.rata_rata_nilai DESC NULLS LAST;
END;
$$;

GRANT EXECUTE ON FUNCTION
  get_rata_rata_universal(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN)
  TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
