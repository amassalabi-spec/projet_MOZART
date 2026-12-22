CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(254) NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  display_name varchar(100),
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
