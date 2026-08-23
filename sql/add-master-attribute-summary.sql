-- Inventaris universal untuk atribut JSONB pada master_lookup.
-- Contoh:
--   get_master_attribute_summary('siswa', 'group', NULL)
--   get_master_attribute_summary('siswa', 'group', 'Kelompok 3')
--   get_master_attribute_summary('siswa', 'campus', NULL)
--   get_master_attribute_summary(NULL, NULL, NULL) -- semua jenis/key/value
--
-- Aman dari SQL injection: attribute_key dipakai sebagai operand JSONB,
-- bukan disisipkan ke dynamic SQL.

CREATE OR REPLACE FUNCTION get_master_attribute_summary(
  search_type     TEXT DEFAULT NULL,
  attribute_key   TEXT DEFAULT NULL,
  attribute_value TEXT DEFAULT NULL
)
RETURNS TABLE (
  jenis           TEXT,
  atribut         TEXT,
  nilai           TEXT,
  jumlah_anggota  BIGINT,
  anggota         TEXT[]
)
LANGUAGE sql
STABLE
AS $$
  WITH requested AS (
    SELECT
      NULLIF(btrim(search_type), '') AS jenis,
      CASE
        WHEN NULLIF(btrim(attribute_key), '') IS NULL THEN NULL
        ELSE bimbel_canon_attr_key(attribute_key)
      END AS atribut,
      NULLIF(btrim(attribute_value), '') AS nilai
  ),
  expanded AS (
    SELECT
      m.jenis,
      a.key AS atribut,
      NULLIF(btrim(a.value #>> '{}'), '') AS nilai,
      m.kunci,
      COALESCE(NULLIF(btrim(m.label), ''), m.kunci) AS label
    FROM master_lookup m
    CROSS JOIN requested r
    CROSS JOIN LATERAL jsonb_each(m.atribut) AS a(key, value)
    WHERE m.status = 'ACTIVE'
      AND (r.jenis IS NULL OR lower(m.jenis) = lower(r.jenis))
      AND (r.atribut IS NULL OR a.key = r.atribut)
      -- Inventaris hanya nilai scalar. Object/array tidak cocok dijadikan kategori.
      AND jsonb_typeof(a.value) IN ('string', 'number', 'boolean')
      AND NULLIF(btrim(a.value #>> '{}'), '') IS NOT NULL
  )
  SELECT
    e.jenis,
    e.atribut,
    e.nilai,
    COUNT(DISTINCT e.kunci) AS jumlah_anggota,
    array_agg(DISTINCT e.label ORDER BY e.label) AS anggota
  FROM expanded e
  CROSS JOIN requested r
  WHERE r.nilai IS NULL
     OR lower(btrim(e.nilai)) = lower(r.nilai)
     OR (
       r.atribut = 'group'
       AND r.nilai ~ '^\d+$'
       AND lower(btrim(e.nilai)) = 'kelompok ' || r.nilai
     )
  GROUP BY e.jenis, e.atribut, e.nilai
  ORDER BY
    e.jenis,
    e.atribut,
    COALESCE(NULLIF(regexp_replace(e.nilai, '\D', '', 'g'), '')::int, 2147483647),
    e.nilai;
$$;

GRANT EXECUTE ON FUNCTION
  get_master_attribute_summary(TEXT, TEXT, TEXT)
  TO web_anon, postgres;

-- Kompatibilitas workflow lama. Implementasinya sekarang memakai RPC universal.
CREATE OR REPLACE FUNCTION get_daftar_kelompok(
  search_group TEXT DEFAULT NULL
)
RETURNS TABLE (
  kelompok             TEXT,
  jumlah_siswa         BIGINT,
  siswa                TEXT[],
  jumlah_siswa_dinilai BIGINT
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    s.nilai AS kelompok,
    s.jumlah_anggota AS jumlah_siswa,
    s.anggota AS siswa,
    (
      SELECT COUNT(DISTINCT bimbel_normalize_name(d.metadata->>'student'))
      FROM data_sekolah_v2 d
      WHERE d.category = 'NILAI'
        AND (d.status = 'ACTIVE' OR d.status IS NULL)
        AND bimbel_group_match(d.metadata->>'group', s.nilai)
    ) AS jumlah_siswa_dinilai
  FROM get_master_attribute_summary('siswa', 'group', search_group) s;
$$;

GRANT EXECUTE ON FUNCTION get_daftar_kelompok(TEXT) TO web_anon, postgres;

NOTIFY pgrst, 'reload schema';
