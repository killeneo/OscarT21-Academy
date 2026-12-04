-- Requests to specialists (TZ section 4): a request is not a purchase; payment comes later and is a separate entity.
-- The enum carries every status of the TZ so later payment stages need no enum change; release 1 uses only the ones
-- without payment (see lib/requests/state.ts).

CREATE TYPE request_status AS ENUM (
  'new', 'sent', 'in_review', 'accepted', 'awaiting_payment', 'paid',
  'declined', 'cancelled', 'completed', 'refund'
);

CREATE TABLE service_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  status                request_status NOT NULL DEFAULT 'sent',
  contact_name          text NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 80),
  -- Normalised: a plus sign and digits only. Shown to the addressed specialist only.
  contact_phone         text NOT NULL CHECK (contact_phone ~ '^\+[0-9]{9,15}$'),
  help_direction        text NOT NULL REFERENCES specialist_categories (slug),
  preferred_format      text NOT NULL CHECK (preferred_format IN ('online', 'offline', 'any')),
  contact_time          text NOT NULL DEFAULT '' CHECK (char_length(contact_time) <= 100),
  -- Free text: the form tells parents not to write a full name of the child or a diagnosis (data minimisation).
  comment               text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
  decline_reason        text NOT NULL DEFAULT '' CHECK (char_length(decline_reason) <= 500),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX service_requests_parent_idx ON service_requests (parent_user_id, created_at DESC);
CREATE INDEX service_requests_specialist_idx ON service_requests (specialist_profile_id, created_at DESC);
-- One open request per parent and specialist: stops repeated sending (spam) while an answer is pending.
CREATE UNIQUE INDEX service_requests_open_key
  ON service_requests (parent_user_id, specialist_profile_id)
  WHERE status IN ('sent', 'in_review', 'accepted');

-- Status history. No phone, comment or other personal content here: it is the audit trail only.
CREATE TABLE service_request_events (
  id            bigserial PRIMARY KEY,
  request_id    uuid NOT NULL REFERENCES service_requests (id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  from_status   request_status,
  to_status     request_status NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_request_events_request_idx ON service_request_events (request_id, id);
