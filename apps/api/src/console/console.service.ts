import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { readFile } from "node:fs/promises";
import { contractValidator } from "@caregate/contracts";
import { tokenHash } from "../security/crypto.js";
import { DatabaseService } from "../database/database.service.js";
import { tenantScope, type StaffPrincipal } from "../security/auth.service.js";

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
type Chunk = {
  chunk_id: string;
  document_id: string;
  version: string;
  section_id: string;
  title: string;
  text: string;
  content_hash: string;
};
type Snapshot = { surgery_id: string; snapshot_id: string; chunks: Chunk[] };

@Injectable()
export class ConsoleService {
  constructor(private readonly database: DatabaseService) {}
  scope(actor: StaffPrincipal, query: Record<string, unknown>, paginate = false) {
    const allowed = paginate ? ["surgery_id", "page", "limit"] : ["surgery_id"];
    if (Object.keys(query).some((k) => !allowed.includes(k)))
      throw new BadRequestException("INVALID_QUERY");
    const ids = tenantScope(actor);
    if (
      query.surgery_id !== undefined &&
      (typeof query.surgery_id !== "string" || !ids.includes(query.surgery_id))
    )
      throw new ForbiddenException("TENANT_REJECTED");
    return query.surgery_id ? [String(query.surgery_id)] : ids;
  }
  async overview(actor: StaffPrincipal, query: Record<string, unknown>) {
    const surgeryId = { in: this.scope(actor, query) };
    const [calls, active, dropped, submitted, reviewed, drafts, safety, recovery] =
      await this.database.db.$transaction([
        this.database.db.call.count({ where: { surgeryId } }),
        this.database.db.call.count({ where: { surgeryId, status: "ACTIVE" } }),
        this.database.db.call.count({ where: { surgeryId, status: "DROPPED" } }),
        this.database.db.intakeRequest.count({ where: { surgeryId, status: "SUBMITTED" } }),
        this.database.db.intakeRequest.count({ where: { surgeryId, status: "REVIEWED" } }),
        this.database.db.intakeRequest.count({
          where: { surgeryId, status: { in: ["DRAFT", "CONFIRMED"] } },
        }),
        this.database.db.auditEvent.count({ where: { surgeryId, eventType: "SAFETY_ESCALATED" } }),
        this.database.db.recoveryMessage.count({
          where: { surgeryId, status: { not: "OPTED_OUT" } },
        }),
      ]);
    return {
      calls,
      active,
      dropped,
      submitted,
      reviewed,
      drafts,
      safety,
      recovery,
      synthetic_only: true,
    };
  }
  async list(
    actor: StaffPrincipal,
    kind: "recovery" | "evaluations",
    query: Record<string, unknown>,
  ) {
    const surgeryId = { in: this.scope(actor, query, true) };
    const page = String(query.page ?? "1"),
      limit = String(query.limit ?? "20");
    if (!/^[1-9][0-9]{0,3}$/.test(page) || !/^[1-9][0-9]?$/.test(limit) || Number(limit) > 50)
      throw new BadRequestException("INVALID_PAGINATION");
    const args = {
      where: { surgeryId },
      take: Number(limit) + 1,
      skip: (Number(page) - 1) * Number(limit),
      orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    };
    const rows =
      kind === "recovery"
        ? await this.database.db.recoveryMessage.findMany(args)
        : await this.database.db.evaluationRun.findMany(args);
    return {
      items: rows.slice(0, Number(limit)),
      page: Number(page),
      limit: Number(limit),
      has_more: rows.length > Number(limit),
      real_delivery: false,
      clinical_validation: false,
    };
  }
  async policies(actor: StaffPrincipal, query: Record<string, unknown>) {
    const ids = this.scope(actor, query);
    try {
      const root = new URL("../../../../knowledge-base/index/", import.meta.url);
      const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8")) as {
        enabled: boolean;
        active: Record<string, string>;
      };
      if (!contractValidator("CatalogManifest")(manifest)) throw new Error("Invalid catalog");
      const items = [];
      for (const surgery_id of ids) {
        const hash = manifest.active[surgery_id];
        if (!hash) continue;
        const snapshot = JSON.parse(
          await readFile(new URL(`snapshots/${hash}.json`, root), "utf8"),
        ) as Snapshot;
        if (!contractValidator("PolicySnapshot")(snapshot)) throw new Error("Invalid snapshot");
        const { snapshot_id, ...payload } = snapshot;
        if (
          snapshot.surgery_id !== surgery_id ||
          hash !== snapshot_id ||
          tokenHash(stable(payload)) !== hash
        )
          throw new Error("Invalid snapshot hash");
        for (const c of snapshot.chunks) {
          if (
            tokenHash(c.text) !== c.content_hash ||
            tokenHash(
              stable({
                surgery_id,
                document_id: c.document_id,
                version: c.version,
                section_id: c.section_id,
                title: c.title,
                text: c.text,
              }),
            ) !== c.chunk_id
          )
            throw new Error("Invalid policy evidence");
        }
        items.push({ surgery_id, snapshot_id, sections: snapshot.chunks });
      }
      return {
        status: manifest.enabled ? "ENABLED" : "DISABLED",
        items,
        activation_method: "validated developer file workflow",
      };
    } catch {
      return {
        status: "UNAVAILABLE",
        items: [],
        activation_method: "validated developer file workflow",
      };
    }
  }
}
