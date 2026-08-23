-- Belum ada tool yang bisa menjawab "ada berapa kelompok" / "siapa saja di Kelompok 3".
-- Sumber kelompok: master_lookup (daftar resmi siswa) digabung kelompok yang
-- muncul di baris nilai.
-- Jalankan SETELAH add-group-filter-rata-rata.sql.

-- =========================================================
-- RPC: get_daftar_kelompok
-- =========================================================
CREATE OR REPLACE FUNCTION get_daftar_kelompok(
  search_group TEXT DEFAULT NULL
)
RETURNS TABLE (
  kelompok            TEXT,
  jumlah_siswa        BIGINT,
  siswa               TEXT[],
  jumlah_siswa_dinilai BIGINT
)
LANGUAGE sql
STABLE
AS $$
  WITH master_siswa AS (
    SELECT
      NULLIF(btrim(m.atribut->>'group'), '') AS kelompok,
      m.label AS nama,
      bimbel_normalize_name(m.label) AS kunci
    FROM master_lookup m
    WHERE m.jenis = 'siswa'
      AND m.status = 'ACTIVE'
      AND NULLIF(btrim(m.atribut->>'group'), '') IS NOT NULL
  ),
  nilai_siswa AS (
    SELECT DISTINCT
      NULLIF(btrim(d.metadata->>'group'), '') AS kelompok,
      bimbel_display_student(d.metadata->>'student') AS nama,
      bimbel_normalize_name(d.metadata->>'student') AS kunci
    FROM data_sekolah_v2 d
    WHERE d.category = 'NILAI'
      AND (d.status = 'ACTIVE' OR d.status IS NULL)
      AND NULLIF(btrim(d.metadata->>'group'), '') IS NOT NULL
  ),
  gabungan AS (
    SELECT kelompok, nama, kunci FROM master_siswa
    UNION
    SELECT kelompok, nama, kunci FROM nilai_siswa
  )
  SELECT
    g.kelompok,
    COUNT(DISTINCT g.kunci) AS jumlah_siswa,
    array_agg(DISTINCT g.nama ORDER BY g.nama) AS siswa,
    COUNT(DISTINCT g.kunci) FILTER (
      WHERE EXISTS (
        SELECT 1 FROM nilai_siswa n WHERE n.kunci = g.kunci
      )
    ) AS jumlah_siswa_dinilai
  FROM gabungan g
  WHERE bimbel_group_match(g.kelompok, search_group)
  GROUP BY g.kelompok
  ORDER BY
    COALESCE(NULLIF(regexp_replace(g.kelompok, '\D', '', 'g'), '')::int, 999),
    g.kelompok;
$$;

GRANT EXECUTE ON FUNCTION get_daftar_kelompok(TEXT) TO web_anon, postgres;

-- =========================================================
-- get_status_data: sertakan ringkasan kelompok.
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
      ),
    'kelompok_jumlah',
      (SELECT count(*)::int FROM get_daftar_kelompok(NULL)),
    'kelompok',
      COALESCE(
        (SELECT jsonb_agg(k.kelompok ORDER BY k.kelompok)
         FROM get_daftar_kelompok(NULL) k),
        '[]'::jsonb
      ),
    'siswa_master_jumlah',
      (SELECT count(*)::int
       FROM master_lookup
       WHERE jenis = 'siswa' AND status = 'ACTIVE')
  );
$$;

GRANT EXECUTE ON FUNCTION get_status_data() TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
