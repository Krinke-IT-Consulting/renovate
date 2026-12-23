/**
 * Auswahl und Texte für Agenten-Zugänge (Spec agent-access). Bewusst ohne "use server": Server
 * Actions, Kernlogik und Oberfläche teilen sich diese Definitionen.
 */

export const AGENT_TIERS = [
  { value: 0, label: "Lesen", text: "Übersicht, Repos, Pull Requests, Probleme und Jobs ansehen." },
  { value: 1, label: "Anstoßen", text: "Zusätzlich einen Renovate-Lauf für ein Repo anstoßen und Pull Requests neu aufbauen." },
  { value: 2, label: "Mergen", text: "Zusätzlich Patch- und Minor-PRs mergen." },
  {
    value: 3,
    label: "Eingreifen",
    text: "Zusätzlich Major-PRs mergen, PRs schließen, alle Repos anstoßen sowie Onboarding und Build-Check ausrollen.",
  },
] as const;

export type AgentTierValue = (typeof AGENT_TIERS)[number]["value"];

export const AGENT_VALIDITIES = [
  { value: "30", label: "30 Tage", days: 30 },
  { value: "90", label: "90 Tage", days: 90 },
  { value: "365", label: "365 Tage", days: 365 },
  { value: "unlimited", label: "Unbegrenzt", days: null },
] as const;

export type AgentValidity = (typeof AGENT_VALIDITIES)[number]["value"];

export const DEFAULT_VALIDITY: AgentValidity = "90";
export const DEFAULT_TIER: AgentTierValue = 0;

export const AGENT_NAME_MAX = 64;
/** Der Name steht als `agent:<name>` im AuditLog: keine Steuerzeichen, kein Doppelpunkt. */
export const AGENT_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u;
export const AGENT_NAME_HINT =
  "Buchstaben, Ziffern, Leerzeichen, Punkt, Unterstrich und Bindestrich, höchstens 64 Zeichen.";

export function tierLabel(tier: number): string {
  const t = AGENT_TIERS.find((x) => x.value === tier);
  return t ? `Stufe ${t.value} (${t.label.toLowerCase()})` : `Stufe ${tier}`;
}

export function expiryOf(validity: AgentValidity, now: Date): Date | null {
  const days = AGENT_VALIDITIES.find((v) => v.value === validity)?.days ?? null;
  return days === null ? null : new Date(now.getTime() + days * 86_400_000);
}

export type AgentTokenStatus = "aktiv" | "abgelaufen" | "widerrufen";

/** Ergebnis der Anlege-Action: der Klartext steht nur hier und nie in der Datenbank. */
export type CreateTokenState =
  | { status: "error"; message: string }
  | {
      status: "created";
      name: string;
      token: string;
      prefix: string;
      tier: number;
      /** ISO-Zeitpunkt oder null (unbegrenzt). */
      expiresAt: string | null;
    };
