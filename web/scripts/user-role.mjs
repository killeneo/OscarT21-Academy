// Operator command: change a user's role (e.g. make someone a moderator). Needs direct database access, so only the
// people who run the platform can use it; no web endpoint can assign moderator or admin.
//   npm run user:role -- --email someone@example.org --role moderator
// Every change is recorded in audit_events (actor NULL = this command) and ends the user's sessions, so the new
// role starts with a fresh sign-in.
import pg from "pg";

const ROLES = ["parent", "individual", "specialist", "organization", "moderator", "admin"];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const email = arg("email")?.trim().toLowerCase();
const role = arg("role");
if (!email || !role || !ROLES.includes(role)) {
  console.error(`Usage: npm run user:role -- --email <address> --role <${ROLES.join("|")}>`);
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
  const { rows } = await client.query("SELECT id, role FROM users WHERE email = $1 FOR UPDATE", [email]);
  const user = rows[0];
  if (!user) {
    await client.query("ROLLBACK");
    console.error("No user with this e-mail.");
    process.exitCode = 1;
  } else if (user.role === role) {
    await client.query("ROLLBACK");
    console.log(`Role is already ${role}; nothing changed.`);
  } else {
    // A specialist profile stays in place but its owner can never moderate it (checked on the server).
    await client.query("UPDATE users SET role = $2, updated_at = now() WHERE id = $1", [user.id, role]);
    await client.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES (NULL, 'user.role_changed', $1, $2)",
      [user.id, JSON.stringify({ from: user.role, to: role })],
    );
    await client.query("COMMIT");
    console.log(`Role changed: ${user.role} -> ${role}. The user's sessions were ended.`);
  }
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Failed:", err instanceof Error ? err.message : "unknown error");
  process.exitCode = 1;
} finally {
  await client.end();
}
