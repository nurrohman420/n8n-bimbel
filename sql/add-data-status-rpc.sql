-- Ringkasan data aktif untuk AI agent (cegah halusinasi saat DB kosong/trashed).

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
           SELECT metadata->>'student' AS s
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

NOTIFY pgrst, 'reload schema';
