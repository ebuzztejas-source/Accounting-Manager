-- In-app notifications: approval requests, status updates and reminders.
-- Rows are per-user; read_at NULL means unread. link stores a frontend path.
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL,
  title       text NOT NULL,
  body        text,
  link        text,
  entity_type text,
  entity_id   uuid,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_notifications_user_unread
  ON notifications (user_id, company_id)
  WHERE read_at IS NULL;

CREATE INDEX ix_notifications_user_created
  ON notifications (user_id, created_at DESC);

CREATE INDEX ix_notifications_entity
  ON notifications (entity_type, entity_id)
  WHERE entity_id IS NOT NULL;
