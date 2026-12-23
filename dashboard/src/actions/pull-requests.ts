"use server";

/**
 * Server Actions für PR-Aktionen (Change agent-mcp-zugang): dünne Hüllen um die Logik in
 * `core/pull-requests.ts`, gedacht für `bind` + `useActionState`. Die Oberfläche übergibt nur die
 * ID des PRs; Zustand und Branch prüft der Kern live.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { getPullRequestPlatform } from "@/platform/pull-requests-runtime";
import { requireActor } from "./context";
import { closePullRequestCore, rebasePullRequestCore } from "./core/pull-requests";
import { getCeClientFromEnv } from "./deps";
import { runAction, type ActionState } from "./result";

/** Renovate den PR neu aufbauen lassen (Rebase-Häkchen setzen, Lauf einreihen). */
export async function rebasePullRequest(pullRequestId: string): Promise<ActionState> {
  return runAction(async () => {
    const actor = await requireActor();
    const state = await rebasePullRequestCore(
      { db: getDb(), platform: getPullRequestPlatform(), ce: getCeClientFromEnv() },
      { pullRequestId, actor },
    );
    revalidatePath("/", "layout");
    return state;
  });
}

/** Einen offenen Update-PR schließen, ohne ihn zu mergen. */
export async function closePullRequest(pullRequestId: string): Promise<ActionState> {
  return runAction(async () => {
    const actor = await requireActor();
    const state = await closePullRequestCore(
      { db: getDb(), platform: getPullRequestPlatform(), ce: getCeClientFromEnv() },
      { pullRequestId, actor },
    );
    revalidatePath("/", "layout");
    return state;
  });
}
