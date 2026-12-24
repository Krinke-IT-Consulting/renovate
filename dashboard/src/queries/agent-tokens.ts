import { asc, desc } from "drizzle-orm";
import type { Db } from "@/db/client";
import { agentTokens } from "@/db/schema";
import type { AgentTokenStatus } from "@/domain/agent-tokens";

export type AgentTokenRow = {
  id: string;
  name: string;
  tier: number;
  prefix: string;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  status: AgentTokenStatus;
};

export function statusOf(
  t: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date,
): AgentTokenStatus {
  if (t.revokedAt) return "widerrufen";
  if (t.expiresAt && t.expiresAt.getTime() <= now.getTime()) return "abgelaufen";
  return "aktiv";
}

const RANK: Record<AgentTokenStatus, number> = { aktiv: 0, abgelaufen: 1, widerrufen: 2 };

/** Alle Zugänge ohne Hash; aktive zuerst, dann nach Anlage absteigend. Nie ein Token-Wert. */
export async function listAgentTokens(db: Db, now: Date = new Date()): Promise<AgentTokenRow[]> {
  const rows = await db
    .select({
      id: agentTokens.id,
      name: agentTokens.name,
      tier: agentTokens.tier,
      prefix: agentTokens.tokenPrefix,
      createdAt: agentTokens.createdAt,
      expiresAt: agentTokens.expiresAt,
      revokedAt: agentTokens.revokedAt,
      lastUsedAt: agentTokens.lastUsedAt,
    })
    .from(agentTokens)
    .orderBy(desc(agentTokens.createdAt), asc(agentTokens.name));
  return rows
    .map((r) => ({ ...r, status: statusOf(r, now) }))
    .sort((a, b) => RANK[a.status] - RANK[b.status]);
}
