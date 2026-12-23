import { z } from "zod";

/** Gemeinsame Eingabe-Bausteine der Werkzeuge. */
export const repoField = z
  .string()
  .trim()
  .max(140)
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "Erwartet \"owner/name\".")
  .describe('Repo als "owner/name", wie list_repos es liefert.');

export const prNumberField = z.number().int().positive().describe("PR-Nummer, wie list_pull_requests sie liefert.");
