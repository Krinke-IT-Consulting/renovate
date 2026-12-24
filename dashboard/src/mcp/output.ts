import type { MergeOutcome } from "@/merge/types";
import type { BulkMergeResult } from "@/actions/core/merge";
import { bulkResultToState } from "@/actions/core/merge";
import type { ActionState } from "@/actions/result";
import type { ToolOutput } from "./types";

/**
 * Abbildung der Ergebnisse der Kernlogik auf Werkzeugantworten: deutscher Text plus strukturierter
 * Inhalt, nie Roh-Antworten der Plattform oder Token-Werte (die Meldungen der Kernlogik enthalten
 * keine).
 */
export function fromActionState(state: ActionState): ToolOutput {
  if (state.status === "error") return { text: state.message, isError: true, data: { status: "error" } };
  if (state.status === "idle") return { text: "Keine Aktion ausgeführt.", data: { status: "idle" } };
  const link = state.link ? { href: state.link.href, label: state.link.label, external: state.link.external } : undefined;
  const text = link ? `${state.message} ${link.label}: ${link.href}` : state.message;
  return { text, data: { status: "done", tone: state.tone, message: state.message, ...(link ? { link } : {}) } };
}

/** Nicht gemergt (übersprungen oder fehlgeschlagen) ist für den Agenten ein Fehler: es ist nichts passiert. */
/** Die Meldung der Oberfläche ("Ansicht neu laden") passt nicht für Agenten; sie nennt stattdessen den Weg über die Werkzeuge. */
const CHANGED_FOR_AGENTS =
  "Der PR hat sich geändert (neuer Head-Commit). Bitte den PR mit list_pull_requests erneut abfragen, prüfen und mit dem aktuellen head_sha erneut mergen.";

export function fromMergeOutcome(o: MergeOutcome): ToolOutput {
  const label = o.repoFullName && o.prNumber !== null ? `${o.repoFullName} #${o.prNumber}` : "PR";
  switch (o.status) {
    case "merged":
      return {
        text: `${label} ist gemergt. ${o.prUrl}`,
        data: { status: "merged", repo: o.repoFullName, number: o.prNumber, url: o.prUrl },
      };
    case "skipped":
      return {
        text: `${label} wurde nicht gemergt: ${o.reason === "changed" ? CHANGED_FOR_AGENTS : o.message}`,
        isError: true,
        data: { status: "skipped", reason: o.reason, repo: o.repoFullName, number: o.prNumber },
      };
    case "failed":
      return {
        text: `${label} wurde nicht gemergt: ${o.message}`,
        isError: true,
        data: { status: "failed", repo: o.repoFullName, number: o.prNumber },
      };
  }
}

export function fromBulkResult(result: BulkMergeResult): ToolOutput {
  const state = bulkResultToState(result);
  const out = fromActionState(state);
  return {
    ...out,
    data: {
      ...out.data,
      merged: result.outcomes.filter((o) => o.status === "merged").length,
      problems: result.outcomes
        .filter((o) => o.status !== "merged")
        .map((o) => ({
          repo: o.repoFullName,
          number: o.prNumber,
          status: o.status,
          message: o.message,
        })),
      notAttempted: result.notAttempted,
      ignored: result.ignored,
      stopped: result.stopped,
    },
  };
}
