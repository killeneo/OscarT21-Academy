// Operator command: change an account's kind (e.g. make someone a moderator). Needs direct database access, so only
// the people who run the platform can use it; no web endpoint can assign moderator or admin (ADR 0013).
//   npm run user:role -- --email someone@example.org --kind moderator
//   npm run user:role -- --email someone@example.org --kind person     (back to a person account)
// A person's own roles (learner, specialist, ...) are changed in the app: by the person in settings, or by an
// administrator with a reason. Every change here is recorded in audit_events (actor NULL = this command) and ends the
// user's sessions, so the new kind starts with a fresh sign-in. users.role follows by a database trigger.
import pg from "pg";

const KINDS = ["person", "organization", "moderator", "admin"];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const email = arg("email")?.trim().toLowerCase();
// `--role` is the older spelling; its staff values are the same kinds.
const kind = arg("kind") ?? arg("role");
if (!email || !kind || !KINDS.includes(kind)) {
  console.error(`Usage: npm run user:role -- --email <address> --kind <${KINDS.join("|")}>`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set (see web/.env.example).");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const { rows } = await client.query("SELECT id, account_kind FROM users WHERE email = $1 FOR UPDATE", [email]);
  const user = rows[0];
  if (!user) {
    await client.query("ROLLBACK");
    console.error("No user with this e-mail.");
    process.exitCode = 1;
  } else if (user.account_kind === kind) {
    await client.query("ROLLBACK");
    console.log(`Account kind is already ${kind}; nothing changed.`);
  } else {
    // A person's roles and specialist profile stay in place, unused while the account is staff; a staff account can
    // never moderate its own profile (checked on the server). A person account needs at least one role.
    await client.query("UPDATE users SET account_kind = $2, updated_at = now() WHERE id = $1", [user.id, kind]);
    if (kind === "person") {
      await client.query(
        "INSERT INTO user_roles (user_id, role) SELECT $1, 'learner' WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = $1)",
        [user.id],
      );
    }
    await client.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES (NULL, 'user.role_changed', $1, $2)",
      [user.id, JSON.stringify({ from: user.account_kind, to: kind })],
    );
    await client.query("COMMIT");
    console.log(`Account kind changed: ${user.account_kind} -> ${kind}. The user's sessions were ended.`);
  }
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Failed:", err instanceof Error ? err.message : "unknown error");
  process.exitCode = 1;
} finally {
  await client.end();
}
