import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { agentTokens } from "@/db/schema";

/**
 * Zugangs-Tokens für den MCP-Endpunkt (Spec agent-access, design.md Entscheidung 4).
 * Der Klartext existiert nur beim Erzeugen; gespeichert werden SHA-256 (hex) und ein kurzes Präfix.
 * Nichts in diesem Modul gibt einen Token-Wert in Fehlern oder Logs aus.
 */

export const TOKEN_PREFIX = "rnv_mcp_";
/** 32 Zufallsbytes, base64url ohne Padding = 43 Zeichen. */
const RANDOM_BYTES = 32;
const TOKEN_LENGTH = TOKEN_PREFIX.length + 43;
/** Zeichen nach dem Präfix, die zur Wiedererkennung gespeichert werden. */
export const TOKEN_PREFIX_DISPLAY_LENGTH = 8;

export type AgentTier = 0 | 1 | 2 | 3;

/** Ein geprüftes Token: wer anfragt und mit welcher Stufe. */
export type AgentPrincipal = {
  tokenId: string;
  tenantId: string;
  name: string;
  tier: AgentTier;
  /** Auslöser für AuditLog und Kernfunktionen (design.md Entscheidung 6). */
  actor: string;
};

export type GeneratedToken = {
  /** Klartext, nur für die einmalige Anzeige; nie speichern oder loggen. */
  token: string;
  tokenHash: string;
  tokenPrefix: string;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateToken(): GeneratedToken {
  const token = TOKEN_PREFIX + randomBytes(RANDOM_BYTES).toString("base64url");
  return {
    token,
    tokenHash: hashToken(token),
    tokenPrefix: token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + TOKEN_PREFIX_DISPLAY_LENGTH),
  };
}

/**
 * Liest das Token aus dem Authorization-Header, mit oder ohne "Bearer ". Gibt null zurück, wenn
 * der Header fehlt oder der Wert nicht wie ein Token aussieht (dann ist kein Datenbankzugriff nötig).
 */
export function extractToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const value = header.trim().replace(/^bearer\s+/i, "");
  if (value.length !== TOKEN_LENGTH || !value.startsWith(TOKEN_PREFIX)) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return value;
}

type TokenDb = Pick<Db, "select" | "update">;

/**
 * Prüft den Header. Nur ein bekanntes, nicht widerrufenes, nicht abgelaufenes Token ergibt einen
 * Principal; jeder andere Fall, auch ein Datenbankfehler, ergibt null (fail-closed, ohne Grund).
 */
export async function verifyToken(
  db: TokenDb,
  header: string | null | undefined,
): Promise<AgentPrincipal | null> {
  const token = extractToken(header);
  if (!token) return null;
  try {
    const [row] = await db
      .select({
        id: agentTokens.id,
        tenantId: agentTokens.tenantId,
        name: agentTokens.name,
        tier: agentTokens.tier,
      })
      .from(agentTokens)
      .where(
        and(
          eq(agentTokens.tokenHash, hashToken(token)),
          isNull(agentTokens.revokedAt),
          or(isNull(agentTokens.expiresAt), gt(agentTokens.expiresAt, sql`now()`)),
        ),
      )
      .limit(1);
    if (!row) return null;
    await touchLastUsed(db, row.id);
    return {
      tokenId: row.id,
      tenantId: row.tenantId,
      name: row.name,
      tier: row.tier as AgentTier,
      actor: `agent:${row.name}`,
    };
  } catch (e) {
    // Nur die Fehlerklasse, nie die Meldung: sie könnte Anfrage-Parameter enthalten.
    console.error(`MCP-Token-Prüfung fehlgeschlagen (${e instanceof Error ? e.name : "Fehler"}).`);
    return null;
  }
}

/** Setzt "zuletzt genutzt" höchstens einmal je Minute (bedingtes UPDATE, kein Lesen vorweg). */
export async function touchLastUsed(db: Pick<Db, "update">, tokenId: string): Promise<void> {
  await db
    .update(agentTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(agentTokens.id, tokenId),
        or(isNull(agentTokens.lastUsedAt), sql`${agentTokens.lastUsedAt} < now() - interval '1 minute'`),
      ),
    );
}
