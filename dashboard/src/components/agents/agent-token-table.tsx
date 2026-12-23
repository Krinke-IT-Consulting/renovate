"use client";

import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { revokeAgentToken } from "@/actions/agent-tokens";
import { ConfirmAction } from "@/components/actions/confirm-action";
import { DataTable, type ColumnMeta } from "@/components/data/data-table";
import { StatusText } from "@/components/status/status";
import { tierLabel, type AgentTokenStatus } from "@/domain/agent-tokens";
import type { StatusTone } from "@/domain/status-tone";
import { formatDate, formatDateTime } from "@/lib/format";
import type { AgentTokenRow } from "@/queries/agent-tokens";

/** Schlüssel der Widerrufsmeldung: bleibt stehen, auch wenn sich die Zeile ändert. */
export const AGENT_TOKEN_RESULT_KEY = "agent-token";

const STATUS: Record<AgentTokenStatus, { tone: StatusTone; label: string }> = {
  aktiv: { tone: "erfolg", label: "Aktiv" },
  abgelaufen: { tone: "warnung", label: "Abgelaufen" },
  widerrufen: { tone: "neutral", label: "Widerrufen" },
};

function Status({ row }: { row: AgentTokenRow }) {
  const s = STATUS[row.status];
  return (
    <StatusText tone={s.tone} className="whitespace-nowrap">
      {s.label}
    </StatusText>
  );
}

const Prefix = ({ row }: { row: AgentTokenRow }) => <span className="font-mono text-sm">rnv_mcp_{row.prefix}…</span>;

const expires = (row: AgentTokenRow) => (row.expiresAt ? formatDate(row.expiresAt) : "läuft nicht ab");
const lastUsed = (row: AgentTokenRow) => (row.lastUsedAt ? formatDateTime(row.lastUsedAt) : "noch nie");

function RevokeCell({ row, wide = false }: { row: AgentTokenRow; wide?: boolean }) {
  if (row.status === "widerrufen") return null;
  return (
    <ConfirmAction
      action={revokeAgentToken.bind(null, row.id)}
      label={
        <span className="relative">
          Widerrufen<span className="sr-only"> {row.name}</span>
        </span>
      }
      title={`Zugang „${row.name}“ widerrufen?`}
      effect="Der Zugang wird sofort gesperrt: Die nächste Anfrage mit diesem Wert wird abgelehnt. Das lässt sich nicht rückgängig machen."
      confirmLabel="Widerrufen"
      variant="quiet"
      wide={wide}
      resultKey={AGENT_TOKEN_RESULT_KEY}
    />
  );
}

/** Liste der Agenten-Zugänge (Karten unter 768 px). Nie ein Token-Wert, nur das Präfix. */
export function AgentTokenTable({ rows }: { rows: AgentTokenRow[] }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columns = useMemo<ColumnDef<AgentTokenRow, any>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        enableSorting: false,
        cell: ({ row }) => <span className="font-medium [overflow-wrap:anywhere]">{row.original.name}</span>,
      },
      {
        id: "stufe",
        header: "Stufe",
        enableSorting: false,
        cell: ({ row }) => <span className="text-sm whitespace-nowrap">{tierLabel(row.original.tier)}</span>,
      },
      { id: "kennung", header: "Kennung", enableSorting: false, cell: ({ row }) => <Prefix row={row.original} /> },
      {
        id: "ablauf",
        header: "Läuft ab",
        enableSorting: false,
        cell: ({ row }) => <span className="text-sm whitespace-nowrap">{expires(row.original)}</span>,
      },
      {
        id: "genutzt",
        header: "Zuletzt genutzt",
        enableSorting: false,
        meta: { className: "hidden lg:table-cell" } satisfies ColumnMeta,
        cell: ({ row }) => <span className="text-sm whitespace-nowrap text-ink-soft">{lastUsed(row.original)}</span>,
      },
      { id: "status", header: "Status", enableSorting: false, cell: ({ row }) => <Status row={row.original} /> },
      {
        id: "aktion",
        header: () => (
          <span className="relative block">
            <span className="sr-only">Aktion</span>
          </span>
        ),
        enableSorting: false,
        meta: { align: "right" } satisfies ColumnMeta,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <RevokeCell row={row.original} />
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <DataTable
      caption="Agenten-Zugänge"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      renderCard={(r) => (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium [overflow-wrap:anywhere]">{r.name}</span>
            <Status row={r} />
          </div>
          <p className="text-sm text-ink-soft">{tierLabel(r.tier)}</p>
          <p className="text-sm">
            <Prefix row={r} />
          </p>
          <p className="text-sm text-ink-soft">
            Läuft ab: {expires(r)}. Zuletzt genutzt: {lastUsed(r)}.
          </p>
          {r.status !== "widerrufen" ? (
            <div className="pt-1">
              <RevokeCell row={r} wide />
            </div>
          ) : null}
        </div>
      )}
    />
  );
}
