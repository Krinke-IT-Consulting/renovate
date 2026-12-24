import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_ERROR } from "@/actions/result";
import { callTool, listTools, TOOLS } from "./registry";
import type { AgentTier } from "./tokens";
import type { ToolContext } from "./types";

const principal = (tier: AgentTier) => ({ tokenId: "t", tenantId: "x", name: "bot", tier, actor: "agent:bot" });
const ctx = (tier: AgentTier, deps: Partial<ToolContext["deps"]> = {}): ToolContext => ({
  principal: principal(tier),
  deps: deps as ToolContext["deps"],
});
const names = (tier: AgentTier) => listTools(tier).map((t) => t.name);

describe("Werkzeugliste nach Stufe", () => {
  it("Stufe 0: nur die sechs lesenden Werkzeuge", () => {
    expect(names(0)).toEqual([
      "get_overview",
      "list_repos",
      "get_repo",
      "list_pull_requests",
      "list_problems",
      "list_jobs",
    ]);
  });

  it("Stufe 1 ergänzt Lauf und Neuaufbau, aber kein Merge-Werkzeug", () => {
    expect(names(1)).toEqual([...names(0), "trigger_run", "rebase_pull_request"]);
    expect(names(1)).not.toContain("merge_pull_request");
  });

  it("Stufe 2 ergänzt merge_pull_request, Stufe 3 den Rest", () => {
    expect(names(2)).toEqual([...names(1), "merge_pull_request"]);
    expect(names(3)).toEqual([
      ...names(2),
      "merge_all_green",
      "close_pull_request",
      "trigger_all_runs",
      "onboard_repo",
      "rollout_build_check",
      "set_own_ci",
    ]);
    expect(names(3)).toHaveLength(TOOLS.length);
  });

  it("kein Werkzeug betrifft Tokens, Stufen oder Einstellungen", () => {
    for (const t of TOOLS) {
      expect(t.name).not.toMatch(/token|tier|stufe|setting|einstell|zugang|agent/i);
    }
  });

  it("Namen sind eindeutig, Eingabeschemata sind Objekte ohne $schema", () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of listTools(3)) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.inputSchema).not.toHaveProperty("$schema");
    }
  });
});

describe("Kennzeichnung", () => {
  const byName = Object.fromEntries(listTools(3).map((t) => [t.name, t]));

  it("Stufe 0 lesend, 1 und 2 ändernd, 3 einschneidend (Ausnahme: merge_pull_request bleibt ändernd)", () => {
    for (const t of TOOLS) {
      const a = byName[t.name]!.annotations;
      if (t.tier === 0) expect(a).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      else if (t.tier < 3 || t.name === "merge_pull_request") {
        expect(a).toMatchObject({ readOnlyHint: false, destructiveHint: false });
      } else expect(a).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    }
  });

  it("close_pull_request nennt, dass Renovate die Version nicht erneut vorschlägt", () => {
    expect(byName.close_pull_request!.description).toMatch(/nicht erneut vor/);
  });

  it("rebase_pull_request warnt vor verworfenen Commits", () => {
    expect(byName.rebase_pull_request!.description).toMatch(/verwirft Commits/);
  });

  it("jede Beschreibung nennt die Wirkung (lesend, ändernd oder einschneidend)", () => {
    for (const t of listTools(3)) expect(t.description).toMatch(/^(Lesend|Ändernd|Einschneidend)/);
  });
});

describe("callTool", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lehnt ein Werkzeug über der Stufe ab und nennt die nötige Stufe", async () => {
    const out = await callTool(ctx(1), "merge_pull_request", { repo: "o/a", number: 1, expected_head_sha: "abcdef1" });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("Stufe 2");
    expect(out.text).toContain("nichts ausgeführt");
  });

  it("Stufe 2 darf kein close_pull_request (Stufe 3)", async () => {
    const out = await callTool(ctx(2), "close_pull_request", { repo: "o/a", number: 1 });
    expect(out).toMatchObject({ isError: true });
    expect(out.text).toContain("Stufe 3");
  });

  it("unbekanntes Werkzeug", async () => {
    expect(await callTool(ctx(3), "create_token", {})).toEqual({ text: "Unbekanntes Werkzeug.", isError: true });
  });

  it("ungültige Eingabe nennt Feld und Regel, nie den Wert", async () => {
    const out = await callTool(ctx(1), "trigger_run", { repo: "kein-slash-geheim123" });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("repo");
    expect(out.text).not.toContain("geheim123");
  });

  it("unerwarteter Fehler: feste Rückfallmeldung, im Log nur Name, Auslöser und Fehlerklasse", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = {
      select() {
        throw new Error("verbindung zu postgres://user:geheim@host abgebrochen");
      },
    };
    const out = await callTool(ctx(0, { db } as never), "list_repos", {});
    expect(out).toEqual({ text: FALLBACK_ERROR, isError: true });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("list_repos");
    expect(logged).toContain("agent:bot");
    expect(logged).not.toContain("geheim");
  });
});

describe("Dokumentation", () => {
  it("feature-documentation/agent-mcp.md nennt jedes Werkzeug der Registry", () => {
    const doc = readFileSync(path.join(process.cwd(), "..", "feature-documentation", "agent-mcp.md"), "utf8");
    for (const t of TOOLS) expect(doc, t.name).toContain(`\`${t.name}\``);
  });
});
