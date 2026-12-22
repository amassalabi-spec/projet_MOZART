CREATE TABLE IF NOT EXISTS public_books (
  book_id uuid PRIMARY KEY,
  source_id text NOT NULL,
  source_work_id text NOT NULL,
  license_id text NOT NULL,
  chapter_count integer NOT NULL CHECK (chapter_count > 0),
  content_version integer NOT NULL CHECK (content_version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, source_work_id)
);
