"use server";

/**
 * Server Actions für Agenten-Zugänge (Change agent-mcp-zugang): dünne Hüllen um die Logik in
 * `core/agent-tokens.ts`. Nur mit gültiger Sitzung (`requireActor`); Agenten-Tokens erreichen die
 * Seite nicht (Proxy). Der Token-Wert steht nur in der Antwort von `createAgentToken`.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import type { CreateTokenState } from "@/domain/agent-tokens";
import { requireActor } from "./context";
import { createAgentTokenCore, revokeAgentTokenCore } from "./core/agent-tokens";
import { ActionError, FALLBACK_ERROR, runAction, type ActionState } from "./result";

/** Zugang anlegen; der Klartext geht genau einmal an den Client zurück. */
export async function createAgentToken(input: { name: string; tier: number; validity: string }): Promise<CreateTokenState> {
  try {
    const actor = await requireActor();
    const created = await createAgentTokenCore({ db: getDb() }, { ...input, actor });
    revalidatePath("/agenten");
    return {
      status: "created",
      name: created.name,
      token: created.token,
      prefix: created.prefix,
      tier: created.tier,
      expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
    };
  } catch (e) {
    if (e instanceof ActionError) return { status: "error", message: e.message };
    // Nur die Fehlerklasse ins Log: die Meldung könnte Eingaben enthalten.
    console.error(`Zugang anlegen fehlgeschlagen: ${e instanceof Error ? e.name : "unbekannt"}`);
    return { status: "error", message: FALLBACK_ERROR };
  }
}

/** Zugang widerrufen; wirkt ab der nächsten Anfrage. */
export async function revokeAgentToken(tokenId: string): Promise<ActionState> {
  return runAction(async () => {
    const actor = await requireActor();
    const state = await revokeAgentTokenCore({ db: getDb() }, { tokenId, actor });
    revalidatePath("/agenten");
    return state;
  });
}
