-- Migrate RAG embeddings from 768 to 3072 dimensions (Gemini embedding models default).
-- Safe when documents is empty or all rows will be re-ingested.

DROP INDEX IF EXISTS idx_documents_embedding_hnsw;

ALTER TABLE documents
  ALTER COLUMN embedding TYPE vector(3072);

-- HNSW on plain vector() caps at 2000 dims; cast to halfvec for 3072-dim Gemini embeddings.
CREATE INDEX IF NOT EXISTS idx_documents_embedding_hnsw
  ON documents USING hnsw ((embedding::halfvec(3072)) halfvec_cosine_ops);

CREATE OR REPLACE FUNCTION match_documents (
  query_embedding vector(3072),
  match_count     INT DEFAULT NULL,
  filter          JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (
  id         BIGINT,
  content    TEXT,
  metadata   JSONB,
  similarity FLOAT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    documents.id,
    documents.content,
    documents.metadata,
    1 - (documents.embedding <=> query_embedding) AS similarity
  FROM documents
  WHERE documents.metadata @> filter
  ORDER BY documents.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

GRANT EXECUTE ON FUNCTION match_documents(vector(3072), INT, JSONB) TO web_anon;
GRANT EXECUTE ON FUNCTION match_documents(vector(3072), INT, JSONB) TO postgres;

NOTIFY pgrst, 'reload schema';
