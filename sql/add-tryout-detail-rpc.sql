-- Detail jawaban per soal + filter paket/jenis untuk asisten akademik.
-- Jalankan: docker exec -i bimbel-n8n-postgres psql -U $POSTGRES_USER -d $POSTGRES_DB -f ...

-- =========================================================
-- Helper: pencocokan teks dua arah
-- LLM sering mengirim frasa panjang ("Tryout TKA Matematika Paket 1") ke
-- parameter yang isinya hanya "Matematika". Cocokkan dari kedua sisi.
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_text_match(haystack TEXT, needle TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN needle IS NULL OR TRIM(needle) = '' OR LOWER(TRIM(needle)) IN ('null', 'undefined') THEN TRUE
    WHEN haystack IS NULL OR TRIM(haystack) = '' THEN FALSE
    ELSE haystack ILIKE '%' || TRIM(needle) || '%'
      OR TRIM(needle) ILIKE '%' || TRIM(haystack) || '%'
  END;
$$;

-- =========================================================
-- Helper: pencocokan paket berbasis angka ("Paket 1" ~ "1" ~ "paket1")
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_paket_match(paket TEXT, needle TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN needle IS NULL OR TRIM(needle) = '' OR LOWER(TRIM(needle)) IN ('null', 'undefined') THEN TRUE
    WHEN paket IS NULL OR TRIM(paket) = '' THEN FALSE
    ELSE COALESCE(
      NULLIF(regexp_replace(paket,  '\D', '', 'g'), '')
        = NULLIF(regexp_replace(needle, '\D', '', 'g'), ''),
      bimbel_text_match(paket, needle)
    )
  END;
$$;

-- =========================================================
-- Helper: cast angka yang tahan nilai bebas ("82 / 100", "80,5", "-")
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_to_numeric(value TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN value ~ '^\s*-?\d+([.,]\d+)?' THEN
      REPLACE(regexp_replace(value, '^\s*(-?\d+(?:[.,]\d+)?).*$', '\1'), ',', '.')::NUMERIC
    ELSE NULL
  END;
$$;

-- =========================================================
-- Helper: apakah sebuah kata benar-benar nama siswa yang ada di data?
-- Dipakai untuk membetulkan LLM yang menaruh nama siswa ke parameter
-- search_subject / search_paket sehingga hasilnya kosong.
-- Sengaja hanya arah maju (nama siswa memuat kata), supaya frasa panjang
-- seperti "Tryout TKA Matematika Paket 1" tidak dikira nama orang.
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_is_student(term TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN term IS NULL OR btrim(term) = '' OR LOWER(btrim(term)) IN ('null', 'undefined') THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM data_sekolah_v2 d
      WHERE d.category = 'NILAI'
        AND (d.status = 'ACTIVE' OR d.status IS NULL)
        AND d.metadata->>'student' ILIKE '%' || btrim(term) || '%'
    )
  END;
$$;

-- =========================================================
-- RPC: get_rata_rata_universal (tambah paket + jenis, matching lebih longgar)
-- Signature berubah, jadi versi lama harus di-drop agar PostgREST tidak ambigu.
-- =========================================================
DROP FUNCTION IF EXISTS get_rata_rata_universal(TEXT, TEXT);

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
    (d.metadata->>'student')::text,
    COALESCE((d.metadata->>'group')::text, 'Umum'),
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
    (d.metadata->>'student'),
    (d.metadata->>'group'),
    (d.metadata->>'paket'),
    (d.metadata->>'assessment_type')
  ORDER BY 6 DESC NULLS LAST;
END;
$$;

-- =========================================================
-- Helper: ambil angka pertama dari teks ("Pengerjaan 2", "ke-3", "2")
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_first_int(value TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN value IS NULL OR TRIM(value) = '' THEN NULL
    WHEN value ~ '\d+' THEN (regexp_match(value, '(\d+)'))[1]::int
    ELSE NULL
  END;
$$;

-- =========================================================
-- View: submission tryout + nomor urut pengerjaan
-- Utamakan angka dari spreadsheet (metadata.pengerjaan) bila ada.
-- Kalau kolom itu kosong, hitung otomatis per siswa+mapel+paket
-- urut tanggal lalu id ingest.
-- =========================================================
CREATE OR REPLACE VIEW bimbel_submission_nilai AS
SELECT
  d.id,
  d.metadata,
  (d.metadata->>'student')::text         AS nama_siswa,
  (d.metadata->>'subject')::text         AS mata_pelajaran,
  (d.metadata->>'paket')::text           AS paket,
  (d.metadata->>'assessment_type')::text AS jenis,
  (d.metadata->>'date')::text            AS tanggal,
  bimbel_to_numeric(d.metadata->>'score') AS nilai,
  COALESCE(
    NULLIF(bimbel_first_int(d.metadata->>'pengerjaan'), 0),
    ROW_NUMBER() OVER (
      PARTITION BY
        d.metadata->>'student',
        d.metadata->>'subject',
        d.metadata->>'paket'
      -- submitted_at berisi jam, jadi dua pengerjaan pada hari yang sama tetap
      -- punya urutan tetap walau data di-ingest ulang.
      ORDER BY
        COALESCE(d.metadata->>'submitted_at', d.metadata->>'date') NULLS LAST,
        d.id
    )::int
  ) AS pengerjaan_ke
FROM data_sekolah_v2 d
WHERE d.category = 'NILAI'
  AND (d.status = 'ACTIVE' OR d.status IS NULL);

-- =========================================================
-- RPC: get_nilai_per_pengerjaan
-- Nilai tiap kali siswa mengerjakan, tanpa dirata-ratakan.
-- =========================================================
CREATE OR REPLACE FUNCTION get_nilai_per_pengerjaan (
  search_student TEXT DEFAULT NULL,
  search_subject TEXT DEFAULT NULL,
  search_paket   TEXT DEFAULT NULL
)
RETURNS TABLE (
  pengerjaan_ke       INT,
  nama_siswa          TEXT,
  mata_pelajaran      TEXT,
  paket               TEXT,
  jenis               TEXT,
  tanggal             TEXT,
  nilai               NUMERIC,
  jumlah_soal_dijawab INT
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
    s.pengerjaan_ke,
    s.nama_siswa,
    s.mata_pelajaran,
    s.paket,
    s.jenis,
    s.tanggal,
    s.nilai,
    CASE
      WHEN jsonb_typeof(s.metadata->'responses') = 'array'
        THEN jsonb_array_length(s.metadata->'responses')
      ELSE 0
    END
  FROM bimbel_submission_nilai s
  WHERE bimbel_text_match(s.nama_siswa, v_student)
    AND bimbel_text_match(s.mata_pelajaran, v_subject)
    AND bimbel_paket_match(s.paket, v_paket)
  ORDER BY s.nama_siswa, s.mata_pelajaran, s.paket, s.pengerjaan_ke;
END;
$$;

-- =========================================================
-- Rapikan teks soal: buang nomor di depan ("3. Pak Anton" -> "Pak Anton").
-- Header yang hanya "6." (soal gambar) jadi NULL.
-- =========================================================
CREATE OR REPLACE FUNCTION bimbel_clean_question(raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(btrim(regexp_replace(COALESCE(raw, ''), '^\s*\d+\.\s*', '')), '');
$$;

-- =========================================================
-- RPC: get_detail_jawaban
-- Satu baris per soal, diambil dari metadata->'responses' hasil parser form.
-- Kunci jawaban belum tersedia, jadi kolom benar/salah TIDAK dikembalikan.
-- =========================================================
DROP FUNCTION IF EXISTS get_detail_jawaban(TEXT, TEXT, TEXT, INT);

CREATE OR REPLACE FUNCTION get_detail_jawaban (
  search_student TEXT DEFAULT NULL,
  search_subject TEXT DEFAULT NULL,
  search_paket   TEXT DEFAULT NULL,
  max_rows       INT  DEFAULT 60
)
RETURNS TABLE (
  pengerjaan_ke  INT,
  nama_siswa     TEXT,
  mata_pelajaran TEXT,
  paket          TEXT,
  jenis          TEXT,
  tanggal        TEXT,
  nilai          NUMERIC,
  no_soal        INT,
  pertanyaan     TEXT,
  jawaban        TEXT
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
    s.pengerjaan_ke,
    s.nama_siswa,
    s.mata_pelajaran,
    s.paket,
    s.jenis,
    s.tanggal,
    s.nilai,
    bimbel_to_numeric(r.value->>'no')::int,
    COALESCE(
      bimbel_clean_question(r.value->>'question'),
      'Soal gambar'
    ),
    (r.value->>'answer')::text
  FROM bimbel_submission_nilai s
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(s.metadata->'responses') = 'array' THEN s.metadata->'responses'
      ELSE '[]'::jsonb
    END
  ) AS r(value)
  WHERE bimbel_text_match(s.nama_siswa, v_student)
    AND bimbel_text_match(s.mata_pelajaran, v_subject)
    AND bimbel_paket_match(s.paket, v_paket)
  ORDER BY s.nama_siswa, s.pengerjaan_ke, bimbel_to_numeric(r.value->>'no') NULLS LAST
  LIMIT GREATEST(COALESCE(max_rows, 60), 1);
END;
$$;

GRANT EXECUTE ON FUNCTION bimbel_text_match(TEXT, TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_paket_match(TEXT, TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_to_numeric(TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_first_int(TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_clean_question(TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION bimbel_is_student(TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION get_rata_rata_universal(TEXT, TEXT, TEXT, TEXT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION get_detail_jawaban(TEXT, TEXT, TEXT, INT) TO web_anon, postgres;
GRANT EXECUTE ON FUNCTION get_nilai_per_pengerjaan(TEXT, TEXT, TEXT) TO web_anon, postgres;
GRANT SELECT ON bimbel_submission_nilai TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
