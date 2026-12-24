import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { pullRequests, repositories } from "@/db/schema";
import type { UpdateType } from "@/domain/pull-requests";

/**
 * Zielsuche der Werkzeuge (Spec "Nur bekannte Update-PRs und Repos"): Agenten nennen Repo und
 * PR-Nummer, nie interne IDs. Gefunden wird nur, was das Dashboard aus dem Abgleich kennt.
 */
export type KnownRepo = { id: string; fullName: string };

export async function findRepo(db: Db, fullName: string): Promise<KnownRepo | null> {
  const [row] = await db
    .select({ id: repositories.id, fullName: repositories.fullName })
    .from(repositories)
    .where(and(eq(repositories.fullName, fullName), isNull(repositories.removedAt)))
    .limit(1);
  return row ?? null;
}

export type KnownPullRequest = {
  id: string;
  number: number;
  updateType: UpdateType;
  headSha: string | null;
  repoFullName: string;
  mergeMethods: string[];
};

export async function findOpenUpdatePr(db: Db, fullName: string, number: number): Promise<KnownPullRequest | null> {
  const [row] = await db
    .select({
      id: pullRequests.id,
      number: pullRequests.number,
      updateType: pullRequests.updateType,
      headSha: pullRequests.headSha,
      repoFullName: repositories.fullName,
      mergeMethods: repositories.mergeMethods,
    })
    .from(pullRequests)
    .innerJoin(repositories, eq(repositories.id, pullRequests.repositoryId))
    .where(
      and(
        eq(repositories.fullName, fullName),
        eq(pullRequests.number, number),
        eq(pullRequests.state, "open"),
        isNull(repositories.removedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}
