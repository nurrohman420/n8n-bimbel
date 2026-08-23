-- Hapus tabel legacy "Bimbel" (duplikat data_sekolah_v2 untuk RPC lama).
-- AI agent sekarang memakai get_rata_rata_universal → data_sekolah_v2.

DROP FUNCTION IF EXISTS sync_bimbel_from_data_sekolah(TEXT);
DROP FUNCTION IF EXISTS get_rata_rata_mapel(TEXT);
DROP TABLE IF EXISTS "Bimbel";

NOTIFY pgrst, 'reload schema';
