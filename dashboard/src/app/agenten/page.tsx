import { ActionResult } from "@/components/actions/confirm-action";
import { AgentTokenForm } from "@/components/agents/agent-token-form";
import { AGENT_TOKEN_RESULT_KEY, AgentTokenTable } from "@/components/agents/agent-token-table";
import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/db/client";
import { plural } from "@/lib/format";
import { listAgentTokens } from "@/queries/agent-tokens";

export const dynamic = "force-dynamic";

export const metadata = { title: "Agenten-Zugänge - Krinke-IT - Update Zentrale" };

export default async function Page() {
  const rows = await listAgentTokens(getDb());
  const active = rows.filter((r) => r.status === "aktiv").length;
  const summary =
    rows.length === 0
      ? "Noch kein Zugang angelegt."
      : `${plural(active, "aktiver Zugang", "aktive Zugänge")} von ${rows.length}. Den Wert eines Zugangs zeigt das Dashboard nur einmal, direkt nach dem Anlegen.`;

  return (
    <>
      <PageHeader title="Agenten-Zugänge" description={summary} />
      <AgentTokenForm />
      {/* Bleibt eingehängt, auch wenn der Widerrufen-Knopf nach dem Erfolg verschwindet. */}
      <ActionResult resultKey={AGENT_TOKEN_RESULT_KEY} />
      {rows.length === 0 ? (
        <EmptyState title="Noch kein Zugang">
          <p>Ein Zugang erlaubt einem Agenten, über den MCP-Endpunkt mit der Update Zentrale zu arbeiten. Legen Sie oben den ersten an.</p>
        </EmptyState>
      ) : (
        <AgentTokenTable rows={rows} />
      )}
    </>
  );
}
