import { createClient } from "./client.js";

// A local operator command, never imported by the API. It needs an administrative DB URL.
const url = process.env.DATABASE_MIGRATION_URL;
const password = process.env.MYSQL_APP_PASSWORD;
if (!url || !password || process.env.CAREGATE_MODE !== "mock")
  throw new Error("Explicit local provisioning configuration required");
const database = new URL(url).pathname.slice(1);
if (!/^[a-zA-Z0-9_]+$/.test(database) || !/^[a-zA-Z0-9_!-]{16,100}$/.test(password))
  throw new Error("Invalid database name or local runtime password");
const db = createClient(url);
try {
  // Restricted configuration alphabet makes these operator-only DCL literals unambiguous.
  await db.$executeRawUnsafe(
    `CREATE USER IF NOT EXISTS 'caregate_app'@'%' IDENTIFIED BY '${password}'`,
  );
  await db.$executeRawUnsafe(`ALTER USER 'caregate_app'@'%' IDENTIFIED BY '${password}'`);
  await db.$executeRawUnsafe("REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'caregate_app'@'%'");
  for (const table of [
    "surgeries",
    "staff_users",
    "memberships",
    "worker_credentials",
    "demo_prescriptions",
  ]) {
    await db.$executeRawUnsafe(
      `GRANT SELECT ON \`${database}\`.\`${table}\` TO 'caregate_app'@'%'`,
    );
  }
  for (const table of [
    "calls",
    "intake_requests",
    "operation_receipts",
    "voice_sessions",
    "recovery_messages",
  ]) {
    await db.$executeRawUnsafe(
      `GRANT SELECT, INSERT, UPDATE ON \`${database}\`.\`${table}\` TO 'caregate_app'@'%'`,
    );
  }
  for (const table of [
    "audit_events",
    "conversation_turns",
    "webhook_receipts",
    "evaluation_runs",
    "demo_patients",
    "demo_appointments",
    "demo_repeat_requests",
  ]) {
    await db.$executeRawUnsafe(
      `GRANT SELECT, INSERT ON \`${database}\`.\`${table}\` TO 'caregate_app'@'%'`,
    );
  }
  await db.$executeRawUnsafe(
    `GRANT SELECT, INSERT, DELETE ON \`${database}\`.staff_sessions TO 'caregate_app'@'%'`,
  );
  console.log(
    "Local runtime grants applied; audit rows cannot be updated or deleted by the app account.",
  );
} finally {
  await db.$disconnect();
}
