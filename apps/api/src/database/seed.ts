import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createClient } from "./client.js";
import { hashPassword, tokenHash } from "../security/crypto.js";
import { seedPatients } from "./demo-patients.js";

export async function seedDatabase(url: string) {
  const db = createClient(url);
  try {
    const practices = JSON.parse(
      await readFile(new URL("../../../../knowledge-base/practices.json", import.meta.url), "utf8"),
    ) as { surgery_id: string; slug: string; name: string }[];
    const seedPassword = process.env.DEMO_SEED_PASSWORD ?? "CareGate-local-demo-only!1";
    if (seedPassword.length < 12 || seedPassword.length > 128)
      throw new Error("Demo password must be 12–128 characters");
    const passwordHash = await hashPassword(seedPassword);
    for (const p of practices) {
      await db.surgery.upsert({
        where: { id: p.surgery_id },
        create: { id: p.surgery_id, slug: p.slug, name: p.name },
        update: { slug: p.slug, name: p.name },
      });
      await seedPatients(db, p.surgery_id, Number(process.env.CAREGATE_DEMO_PATIENT_COUNT ?? 20));
      for (const role of ["RECEPTIONIST", "PRACTICE_ADMIN"] as const) {
        const email = `${p.slug}.${role === "RECEPTIONIST" ? "reception" : "admin"}@caregate.test`;
        const user = await db.staffUser.upsert({
          where: { email },
          create: { id: randomUUID(), email, passwordHash },
          update: {},
        });
        await db.membership.upsert({
          where: { userId_surgeryId: { userId: user.id, surgeryId: p.surgery_id } },
          create: { userId: user.id, surgeryId: p.surgery_id, role },
          update: {},
        });
      }
      const hashed = tokenHash(`caregate-worker-${p.surgery_id}-local-demo-only`);
      await db.workerCredential.upsert({
        where: { tokenHash: hashed },
        create: {
          id: randomUUID(),
          tokenHash: hashed,
          surgeryId: p.surgery_id,
          expiresAt: new Date(Date.now() + 30 * 86400000),
        },
        update: {},
      });
    }
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/database/seed.js")) {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url || process.env.CAREGATE_MODE !== "mock")
    throw new Error("Explicit migration URL and CAREGATE_MODE=mock required for synthetic seed");
  await seedDatabase(url);
  console.log(
    "Synthetic practices and demo identities seeded; existing passwords and revocations preserved.",
  );
}
