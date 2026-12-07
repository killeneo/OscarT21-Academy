-- One account, several roles (ADR 0013). Additive only.
--
--   - users.account_kind: what the account is (a person, an organization, a moderator, an administrator).
--   - user_roles: what a person does on the platform; one or more rows per person account, none for the other kinds.
--     learner, client (looks for a specialist for themself), parent, specialist, tutor, expert, mentor, job_seeker.
--     specialist/tutor/expert/mentor are "professional" roles: they share the one specialist profile and its check.
--   - service_requests.for_self: whom a request is for, stored when it is sent (a person may be both a client and a
--     parent), instead of being derived from the sender's role.
--   - users.role stays for one release so the previous code still works after a rollback. From now on the database
--     keeps it in step (trigger): organization / moderator / admin as the kind; for a person 'specialist' with any
--     professional role, else 'parent' with the parent role, else 'individual'. The application no longer writes it.
--
-- Backfill: parent -> parent; individual -> learner + client; specialist -> specialist; organization, moderator, admin
-- -> account kind without person roles. Professional badges a person picked (ADR 0012, profile_badges.roles) become
-- roles; 'volunteer' stays a badge. The badge column is kept for a rollback.
--
-- Rollback (after deploying the previous code, which reads users.role):
--   DROP TRIGGER user_roles_sync_legacy ON user_roles; DROP TRIGGER users_sync_legacy_role ON users;
--   DROP FUNCTION user_roles_sync_legacy(); DROP FUNCTION users_sync_legacy_role(); DROP FUNCTION legacy_user_role(account_kind, person_role[]);
--   ALTER TABLE service_requests DROP COLUMN for_self;
--   DROP TABLE user_roles; ALTER TABLE users DROP COLUMN account_kind;
--   DROP TYPE person_role; DROP TYPE account_kind;

CREATE TYPE account_kind AS ENUM ('person', 'organization', 'moderator', 'admin');
CREATE TYPE person_role AS ENUM ('learner', 'client', 'parent', 'specialist', 'tutor', 'expert', 'mentor', 'job_seeker');

ALTER TABLE users ADD COLUMN account_kind account_kind;
UPDATE users SET account_kind = CASE role
  WHEN 'organization' THEN 'organization'::account_kind
  WHEN 'moderator' THEN 'moderator'::account_kind
  WHEN 'admin' THEN 'admin'::account_kind
  ELSE 'person'::account_kind
END;
ALTER TABLE users ALTER COLUMN account_kind SET NOT NULL, ALTER COLUMN account_kind SET DEFAULT 'person';
CREATE INDEX users_account_kind_idx ON users (account_kind);

CREATE TABLE user_roles (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       person_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);
CREATE INDEX user_roles_role_idx ON user_roles (role, user_id);

INSERT INTO user_roles (user_id, role)
SELECT id, 'parent'::person_role FROM users WHERE role = 'parent'
UNION ALL SELECT id, 'learner'::person_role FROM users WHERE role = 'individual'
UNION ALL SELECT id, 'client'::person_role FROM users WHERE role = 'individual'
UNION ALL SELECT id, 'specialist'::person_role FROM users WHERE role = 'specialist';

INSERT INTO user_roles (user_id, role)
SELECT b.user_id, r::person_role
  FROM profile_badges b
  JOIN users u ON u.id = b.user_id AND u.account_kind = 'person'
  CROSS JOIN LATERAL unnest(b.roles) AS r
 WHERE b.child_id IS NULL AND r IN ('specialist', 'tutor', 'expert', 'mentor')
ON CONFLICT DO NOTHING;

ALTER TABLE service_requests ADD COLUMN for_self boolean NOT NULL DEFAULT false;
UPDATE service_requests s SET for_self = true FROM users u WHERE u.id = s.parent_user_id AND u.role = 'individual';

-- The single role the previous code understands, from the kind and the roles.
CREATE FUNCTION legacy_user_role(kind account_kind, roles person_role[]) RETURNS user_role
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN kind = 'organization' THEN 'organization'::user_role
    WHEN kind = 'moderator' THEN 'moderator'::user_role
    WHEN kind = 'admin' THEN 'admin'::user_role
    WHEN roles && ARRAY['specialist', 'tutor', 'expert', 'mentor']::person_role[] THEN 'specialist'::user_role
    WHEN 'parent'::person_role = ANY (roles) THEN 'parent'::user_role
    ELSE 'individual'::user_role
  END
$$;

CREATE FUNCTION users_sync_legacy_role() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.role := legacy_user_role(NEW.account_kind, ARRAY(SELECT role FROM user_roles WHERE user_id = NEW.id));
  RETURN NEW;
END
$$;

CREATE FUNCTION user_roles_sync_legacy() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  uid uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
BEGIN
  UPDATE users SET role = legacy_user_role(account_kind, ARRAY(SELECT role FROM user_roles WHERE user_id = uid))
   WHERE id = uid;
  RETURN NULL;
END
$$;

-- Created after the backfill, so accounts nobody touches keep exactly the role they had.
CREATE TRIGGER users_sync_legacy_role BEFORE INSERT OR UPDATE OF account_kind ON users
  FOR EACH ROW EXECUTE FUNCTION users_sync_legacy_role();
CREATE TRIGGER user_roles_sync_legacy AFTER INSERT OR DELETE ON user_roles
  FOR EACH ROW EXECUTE FUNCTION user_roles_sync_legacy();
