CREATE TABLE ai_interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  input TEXT NOT NULL,
  tasks JSONB NOT NULL,
  response JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ai_interactions_user_id_expires_at_idx ON ai_interactions(user_id, expires_at);

CREATE TABLE ai_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  domain TEXT NOT NULL CHECK (domain IN ('medicine', 'medical_record', 'reminder')),
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  target_id UUID NOT NULL,
  expected_version INTEGER,
  payload JSONB NOT NULL,
  preview JSONB NOT NULL,
  result JSONB,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executed', 'cancelled')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ai_operations_user_id_expires_at_idx ON ai_operations(user_id, expires_at);
