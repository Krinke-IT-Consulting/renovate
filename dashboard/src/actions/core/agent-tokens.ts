import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { agentTokens, tenants } from "@/db/schema";
import {
  AGENT_NAME_HINT,
  AGENT_NAME_MAX,
  AGENT_NAME_PATTERN,
  AGENT_VALIDITIES,
  expiryOf,
  tierLabel,
  type AgentValidity,
} from "@/domain/agent-tokens";
import { formatDate } from "@/lib/format";
import { generateToken } from "@/mcp/tokens";
import { writeAudit } from "../audit";
import { ActionError, done, type ActionState } from "../result";

/**
 * Agenten-Zugänge anlegen und widerrufen (Spec agent-access, design.md Entscheidung 8). Reine
 * Logik mit eingespritzter Datenbank; die Server Actions in ../agent-tokens.ts sind dünne Hüllen.
 * Der Klartext des Tokens verlässt diese Funktion genau einmal im Rückgabewert und wird nie
 * gespeichert oder geloggt; AuditLog und Fehlermeldungen nennen nur den Namen.
 */
export type AgentTokenDeps = { db: Db; now?: () => Date };

const inputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Bitte geben Sie einen Namen an.")
    .max(AGENT_NAME_MAX, `Der Name darf höchstens ${AGENT_NAME_MAX} Zeichen lang sein.`)
    .regex(AGENT_NAME_PATTERN, `Der Name enthält unzulässige Zeichen. Erlaubt sind ${AGENT_NAME_HINT}`),
  tier: z.number().int().min(0).max(3),
  validity: z.enum(AGENT_VALIDITIES.map((v) => v.value) as [AgentValidity, ...AgentValidity[]]),
});

export type CreateAgentTokenInput = { name: unknown; tier: unknown; validity: unknown };

export type CreatedAgentToken = {
  name: string;
  /** Klartext, nur für die einmalige Anzeige. */
  token: string;
  prefix: string;
  tier: number;
  expiresAt: Date | null;
};

/** Sperre für die Namensprüfung: serialisiert gleichzeitiges Anlegen (Name unter aktiven Tokens eindeutig). */
const NAME_LOCK = "agent_tokens.name";

export async function createAgentTokenCore(
  deps: AgentTokenDeps,
  input: CreateAgentTokenInput & { actor: string },
): Promise<CreatedAgentToken> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ActionError(parsed.error.issues[0]?.message ?? "Ungültige Angaben zum Zugang.");
  }
  const { name, tier, validity } = parsed.data;
  const now = (deps.now ?? (() => new Date()))();
  const expiresAt = expiryOf(validity, now);
  const generated = generateToken();

  await deps.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${NAME_LOCK}))`);
    const [taken] = await tx
      .select({ id: agentTokens.id })
      .from(agentTokens)
      .where(
        and(
          eq(agentTokens.name, name),
          isNull(agentTokens.revokedAt),
          or(isNull(agentTokens.expiresAt), gt(agentTokens.expiresAt, now)),
        ),
      )
      .limit(1);
    if (taken) {
      throw new ActionError(`Ein aktiver Zugang heißt schon „${name}“. Wählen Sie einen anderen Namen.`);
    }
    const [tenant] = await tx.select({ id: tenants.id }).from(tenants).orderBy(asc(tenants.createdAt)).limit(1);
    if (!tenant) throw new ActionError("Es ist kein Mandant angelegt. Der Zugang kann nicht erstellt werden.");
    await tx.insert(agentTokens).values({
      tenantId: tenant.id,
      name,
      tier,
      tokenHash: generated.tokenHash,
      tokenPrefix: generated.tokenPrefix,
      createdBy: input.actor,
      createdAt: now,
      expiresAt,
    });
    await writeAudit(tx, {
      actor: input.actor,
      action: "agent_token.create",
      target: `agent:${name} (${tierLabel(tier)}, ${expiresAt ? `läuft ab ${formatDate(expiresAt)}` : "läuft nicht ab"})`,
    });
  });

  return { name, token: generated.token, prefix: generated.tokenPrefix, tier, expiresAt };
}

const idSchema = z.uuid();

export async function revokeAgentTokenCore(
  deps: AgentTokenDeps,
  input: { tokenId: string; actor: string },
): Promise<ActionState> {
  const id = idSchema.safeParse(input.tokenId);
  if (!id.success) throw new ActionError("Unbekannter Zugang.");
  const now = (deps.now ?? (() => new Date()))();

  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ name: agentTokens.name, revokedAt: agentTokens.revokedAt })
      .from(agentTokens)
      .where(eq(agentTokens.id, id.data))
      .for("update");
    if (!row) throw new ActionError("Unbekannter Zugang.");
    if (row.revokedAt) return done("neutral", `Der Zugang „${row.name}“ war schon widerrufen.`);
    await tx
      .update(agentTokens)
      .set({ revokedAt: now, revokedBy: input.actor })
      .where(eq(agentTokens.id, id.data));
    await writeAudit(tx, { actor: input.actor, action: "agent_token.revoke", target: `agent:${row.name}` });
    return done("erfolg", `Der Zugang „${row.name}“ ist widerrufen. Die nächste Anfrage mit diesem Zugang wird abgelehnt.`);
  });
}
