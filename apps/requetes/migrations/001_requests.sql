CREATE TABLE IF NOT EXISTS requests (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  book_id uuid NOT NULL,
  chapter_number integer NOT NULL CHECK (chapter_number >= 1),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'partial', 'failed')),
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL,
  request_fingerprint text NOT NULL,
  correlation_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT requests_owner_idempotency_unique UNIQUE (user_id, idempotency_key),
  CONSTRAINT requests_idempotency_key_not_blank CHECK (length(trim(idempotency_key)) > 0)
);

CREATE INDEX IF NOT EXISTS requests_owner_created
  ON requests (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS request_tasks (
  request_id uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  task text NOT NULL
    CHECK (task IN ('summary', 'audio', 'translation', 'reading_sheet', 'flashcards', 'concepts')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'failed')),
  position integer NOT NULL CHECK (position >= 0),
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  result_id uuid,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, task),
  CONSTRAINT request_tasks_result_consistency CHECK (
    (status = 'completed' AND result_id IS NOT NULL AND error_code IS NULL)
    OR (status = 'failed' AND result_id IS NULL AND error_code IS NOT NULL)
    OR (status IN ('pending', 'in_progress') AND result_id IS NULL AND error_code IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id uuid PRIMARY KEY,
  topic text NOT NULL,
  message_key text NOT NULL,
  event jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE INDEX IF NOT EXISTS outbox_events_pending
  ON outbox_events (published_at, created_at);
