-- Kompatibel dengan workflow lama (parameter target_file_id)
CREATE OR REPLACE FUNCTION delete_file_data(target_file_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM cleanup_drive_file(target_file_id);
END;
$$;

GRANT EXECUTE ON FUNCTION delete_file_data(TEXT) TO web_anon;
GRANT EXECUTE ON FUNCTION delete_file_data(TEXT) TO postgres;
