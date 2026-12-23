import type { PullRequestPlatform } from "@/actions/core/pull-requests";
import { ActionError } from "@/actions/result";
import { getGitHubAdapter } from "@/platform/github/runtime";
import { createE2eFakeAdapter, e2eFakePlatformEnabled } from "@/rollout/e2e-fake-adapter";

const GLOBAL_KEY = Symbol.for("dashboard.pullRequestPlatform");

/**
 * Plattform für die PR-Aktionen (Neu aufbauen, Schließen): im Betrieb die eine `GitHubAdapter`-
 * Instanz je Prozess (Kontingent-Pause und Token-Cache werden mit Abgleich und Merge geteilt), im
 * E2E der Plattform-Ersatz. Träge; die Fehlermeldung nennt keine Werte.
 */
export function getPullRequestPlatform(): PullRequestPlatform {
  const g = globalThis as { [GLOBAL_KEY]?: PullRequestPlatform };
  if (g[GLOBAL_KEY]) return g[GLOBAL_KEY];
  let platform: PullRequestPlatform;
  if (e2eFakePlatformEnabled()) {
    platform = createE2eFakeAdapter();
  } else {
    try {
      platform = getGitHubAdapter();
    } catch {
      throw new ActionError(
        "Die Verbindung zur Plattform ist nicht konfiguriert. Pull Requests können gerade nicht geändert werden.",
      );
    }
  }
  g[GLOBAL_KEY] = platform;
  return platform;
}
