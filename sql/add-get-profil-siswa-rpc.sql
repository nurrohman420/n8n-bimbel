-- Profil siswa dari master_lookup (kelompok, menu belajar, atribut lain).
-- Dipakai AI agent untuk pertanyaan "siswa X di kelompok mana".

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
    SELECT DISTINCT ON (d.metadata->>'student')
      (d.metadata->>'student')::text AS nama,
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
    ORDER BY d.metadata->>'student', d.id DESC
  )
  SELECT * FROM master_rows
  UNION ALL
  SELECT * FROM nilai_rows
  ORDER BY 1;
$$;

GRANT EXECUTE ON FUNCTION get_profil_siswa(TEXT) TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
