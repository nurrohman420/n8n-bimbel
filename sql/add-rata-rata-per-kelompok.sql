-- Ranking rata-rata nilai per kelompok (bukan per siswa).
-- Menghindari agent mengagregasi manual dari get_rata_rata_universal.
-- Jalankan SETELAH add-group-filter-rata-rata.sql dan fix-nama-siswa-duplikat.sql.

CREATE OR REPLACE FUNCTION get_rata_rata_per_kelompok(
  search_subject         TEXT DEFAULT NULL,
  search_paket           TEXT DEFAULT NULL,
  search_assessment_type TEXT DEFAULT NULL
)
RETURNS TABLE (
  peringkat           BIGINT,
  kelompok            TEXT,
  jumlah_siswa        BIGINT,
  rata_rata_kelompok  NUMERIC
)
LANGUAGE sql
STABLE
AS $$
  WITH student_avg AS (
    SELECT
      s.kelompok,
      s.nama_siswa,
      s.rata_rata_nilai
    FROM get_rata_rata_universal(
      search_subject,
      NULL,
      search_paket,
      search_assessment_type,
      NULL,
      TRUE
    ) s
    WHERE s.kelompok IS NOT NULL
      AND s.kelompok <> 'Umum'
      AND s.rata_rata_nilai IS NOT NULL
  ),
  group_agg AS (
    SELECT
      sa.kelompok,
      COUNT(DISTINCT bimbel_normalize_name(sa.nama_siswa)) AS jumlah_siswa,
      ROUND(AVG(sa.rata_rata_nilai), 2) AS rata_rata_kelompok
    FROM student_avg sa
    GROUP BY sa.kelompok
  )
  SELECT
    ROW_NUMBER() OVER (
      ORDER BY g.rata_rata_kelompok DESC NULLS LAST, g.kelompok
    ) AS peringkat,
    g.kelompok,
    g.jumlah_siswa,
    g.rata_rata_kelompok
  FROM group_agg g
  ORDER BY g.rata_rata_kelompok DESC NULLS LAST, g.kelompok;
$$;

GRANT EXECUTE ON FUNCTION
  get_rata_rata_per_kelompok(TEXT, TEXT, TEXT)
  TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
