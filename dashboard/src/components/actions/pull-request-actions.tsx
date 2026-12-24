"use client";

import { closePullRequest, rebasePullRequest } from "@/actions/pull-requests";
import { ConfirmAction } from "./confirm-action";
import { MERGE_RESULT_KEY } from "./merge-action";

/**
 * "Neu aufbauen" und "Schließen" für einen offenen Update-PR, mit Bestätigung. Die Meldungen
 * landen im selben Ergebnisfeld wie die des Mergens (`MERGE_RESULT_KEY`): Nach dem Schließen
 * verschwindet der PR samt Knopf aus der Liste.
 */
export function RebaseAction({
  pullRequestId,
  repoFullName,
  prNumber,
  wide = false,
}: {
  pullRequestId: string;
  repoFullName: string;
  prNumber: number;
  wide?: boolean;
}) {
  const name = `${repoFullName} #${prNumber}`;
  return (
    <ConfirmAction
      action={rebasePullRequest.bind(null, pullRequestId)}
      label={
        <span className="relative whitespace-nowrap">
          Neu aufbauen<span className="sr-only"> {name}</span>
        </span>
      }
      title={`${name} neu aufbauen?`}
      effect={`Renovate baut den Branch von ${name} neu auf. Eigene Commits auf dem Branch gehen dabei verloren.`}
      confirmLabel="Neu aufbauen"
      variant="quiet"
      wide={wide}
      resultKey={MERGE_RESULT_KEY}
    />
  );
}

export function ClosePullRequestAction({
  pullRequestId,
  repoFullName,
  prNumber,
  wide = false,
}: {
  pullRequestId: string;
  repoFullName: string;
  prNumber: number;
  wide?: boolean;
}) {
  const name = `${repoFullName} #${prNumber}`;
  return (
    <ConfirmAction
      action={closePullRequest.bind(null, pullRequestId)}
      label={
        <span className="relative">
          Schließen<span className="sr-only"> {name}</span>
        </span>
      }
      title={`${name} schließen?`}
      effect={`${name} wird geschlossen, ohne zu mergen. Renovate schlägt diese Version nicht erneut vor.`}
      confirmLabel="Schließen"
      variant="quiet"
      wide={wide}
      resultKey={MERGE_RESULT_KEY}
    />
  );
}
