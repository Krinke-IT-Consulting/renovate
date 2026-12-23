import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { queryE2e, seed } from "./db";

/**
 * "Neu aufbauen" und "Schließen" in PR-Liste und Repo-Ansicht (Change agent-mcp-zugang, Task 4.3):
 * Knöpfe, Dialoge mit ihren Hinweisen und die Ausführung gegen die Server-Logik und den
 * Plattform-Ersatz. Fixture: kasse #59 (minor, grüne CI) und shop-api #98 (rote CI).
 */
const audit = () => queryE2e<{ actor: string; action: string }>("select actor, action from audit_log order by created_at");
const prState = (repo: string, n: number) =>
  queryE2e<{ state: string }>(
    "select p.state from pull_requests p join repositories r on r.id = p.repository_id where r.full_name = $1 and p.number = $2",
    [repo, n],
  ).then((rows) => rows[0]?.state);

test.beforeEach(async () => {
  await seed();
});

test.afterAll(async () => {
  await seed();
});

function prItem(page: Page, info: TestInfo, text: string) {
  const items =
    info.project.name === "mobil"
      ? page.getByRole("list", { name: "Offene Pull Requests" }).getByRole("listitem")
      : page.getByRole("table").locator("tbody tr");
  return items.filter({ hasText: text });
}

const button = (scope: Page | ReturnType<Page["locator"]>, label: string, repo: string, n: number) =>
  scope.getByRole("button", { name: `${label} ${repo} #${n}`, exact: true }).locator("visible=true").first();

async function open(page: Page, trigger: ReturnType<Page["locator"]>) {
  await trigger.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("Neu aufbauen und Schließen in der PR-Liste", () => {
  test("Beide Knöpfe stehen bei jedem offenen PR, auch bei roter CI", async ({ page }, info) => {
    await page.goto("/pull-requests");
    for (const [text, repo, n] of [
      ["expo monorepo", "beispiel-firma/kasse", 59],
      ["next to v16", "beispiel-firma/shop-api", 98],
    ] as const) {
      const row = prItem(page, info, text);
      await expect(button(row, "Neu aufbauen", repo, n)).toBeVisible();
      await expect(button(row, "Schließen", repo, n)).toBeVisible();
    }
  });

  test("Neu aufbauen: Dialog warnt vor verlorenen Commits, Abbrechen protokolliert nichts", async ({ page }, info) => {
    await page.goto("/pull-requests");
    const trigger = button(prItem(page, info, "expo monorepo"), "Neu aufbauen", "beispiel-firma/kasse", 59);
    const dialog = await open(page, trigger);
    await expect(dialog.getByRole("heading", { name: "beispiel-firma/kasse #59 neu aufbauen?" })).toBeVisible();
    await expect(dialog).toContainText("Eigene Commits auf dem Branch gehen dabei verloren.");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await audit()).toEqual([]);
  });

  test("Schließen: Dialog sagt, dass Renovate die Version nicht erneut vorschlägt, Abbrechen protokolliert nichts", async ({ page }, info) => {
    await page.goto("/pull-requests");
    const dialog = await open(page, button(prItem(page, info, "expo monorepo"), "Schließen", "beispiel-firma/kasse", 59));
    await expect(dialog.getByRole("heading", { name: "beispiel-firma/kasse #59 schließen?" })).toBeVisible();
    await expect(dialog).toContainText("Renovate schlägt diese Version nicht erneut vor.");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(dialog).toBeHidden();
    expect(await audit()).toEqual([]);
    expect(await prState("beispiel-firma/kasse", 59)).toBe("open");
  });

  test("Neu aufbauen ausführen: Meldung, AuditLog pr.rebase plus eingereihter Lauf, PR bleibt offen", async ({ page }, info) => {
    await page.goto("/pull-requests");
    const dialog = await open(page, button(prItem(page, info, "expo monorepo"), "Neu aufbauen", "beispiel-firma/kasse", 59));
    await dialog.getByRole("button", { name: "Neu aufbauen", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /#59|neu aufgebaut|Neuaufbau/i }).locator("visible=true").first()).toBeVisible();
    expect((await audit()).map((a) => [a.actor, a.action])).toEqual([
      ["fixture", "pr.rebase"],
      ["fixture", "job.trigger"],
    ]);
    expect(await prState("beispiel-firma/kasse", 59)).toBe("open");
  });

  test("Schließen ausführen: PR verschwindet aus der Liste, Stand closed, AuditLog pr.close", async ({ page }, info) => {
    await page.goto("/pull-requests");
    const dialog = await open(page, button(prItem(page, info, "expo monorepo"), "Schließen", "beispiel-firma/kasse", 59));
    await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
    await expect(prItem(page, info, "expo monorepo")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: /geschlossen/ }).locator("visible=true").first()).toBeVisible();
    expect(await prState("beispiel-firma/kasse", 59)).toBe("closed");
    expect((await audit()).map((a) => [a.actor, a.action])).toEqual([["fixture", "pr.close"]]);
  });
});

test.describe("Repo-Ansicht", () => {
  test("Dieselben Knöpfe und Dialoge in der PR-Tabelle des Repos", async ({ page }) => {
    await page.goto("/repos/beispiel-firma/kasse");
    const region = page.getByRole("region", { name: /^Offene PRs/ });
    let dialog = await open(page, button(region, "Neu aufbauen", "beispiel-firma/kasse", 59));
    await expect(dialog).toContainText("Eigene Commits auf dem Branch gehen dabei verloren.");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    dialog = await open(page, button(region, "Schließen", "beispiel-firma/kasse", 59));
    await expect(dialog).toContainText("Renovate schlägt diese Version nicht erneut vor.");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    expect(await audit()).toEqual([]);
  });
});

test.describe("Handy", () => {
  test("Karten: Knöpfe mindestens 44 px, keine waagerechte Seitenleiste", async ({ page }, info) => {
    test.skip(info.project.name !== "mobil", "nur 375 px");
    await page.goto("/pull-requests");
    const row = prItem(page, info, "expo monorepo");
    for (const label of ["Neu aufbauen", "Schließen"]) {
      const box = (await button(row, label, "beispiel-firma/kasse", 59).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThan(140);
    }
    for (const path of ["/pull-requests", "/repos/beispiel-firma/kasse", "/agenten"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
    }
  });
});
