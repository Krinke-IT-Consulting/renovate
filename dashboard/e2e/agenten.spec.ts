import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { queryE2e, seed } from "./db";

/**
 * Agenten-Zugänge (Change agent-mcp-zugang, Tasks 5.2 und 5.3): Anlegen mit einmaliger Anzeige des
 * Werts, nur das Präfix nach dem Neuladen, Namensprüfung, "unbegrenzt" und Widerruf. Geprüft wird
 * gegen die echte Server-Logik und die Wegwerf-Datenbank; der Fake-Outpost meldet den Nutzer "fixture".
 */
const audit = () => queryE2e<{ actor: string; action: string; target: string }>("select actor, action, target from audit_log order by created_at");

test.beforeEach(async () => {
  await seed();
});

test.afterAll(async () => {
  await seed();
});

/** Zeile der Tabelle (Desktop) bzw. Karte (Mobil) mit diesem Text. */
function item(page: Page, info: TestInfo, text: string) {
  const items =
    info.project.name === "mobil"
      ? page.getByRole("list", { name: "Agenten-Zugänge" }).getByRole("listitem")
      : page.getByRole("table").locator("tbody tr");
  return items.filter({ hasText: text });
}

async function create(page: Page, name: string, opts: { tier?: number; validity?: string } = {}) {
  await page.getByLabel("Name", { exact: true }).fill(name);
  if (opts.tier !== undefined) await page.getByRole("radio", { name: new RegExp(`^Stufe ${opts.tier}:`) }).check();
  if (opts.validity) await page.getByRole("radio", { name: opts.validity, exact: true }).check();
  await page.getByRole("button", { name: "Zugang anlegen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("Seite Agenten-Zugänge", () => {
  test("Leer: Formular mit Vorgaben und Leerzustand, Eintrag in der Navigation", async ({ page }, info) => {
    await page.goto("/agenten");
    await expect(page.getByRole("heading", { name: "Agenten-Zugänge", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Noch kein Zugang", level: 2 })).toBeVisible();
    // Vorgaben: geringstes Recht und 90 Tage.
    await expect(page.getByRole("radio", { name: /^Stufe 0:/ })).toBeChecked();
    await expect(page.getByRole("radio", { name: "90 Tage", exact: true })).toBeChecked();
    if (info.project.name === "desktop") {
      await expect(page.getByRole("navigation").getByRole("link", { name: "Agenten" }).first()).toHaveAttribute("href", "/agenten");
    }
  });

  test("Anlegen: Dialog nennt Stufe und Ablauf, Wert genau einmal, nach Neuladen nur das Präfix", async ({ page, context }, info) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/agenten");
    const dialog = await create(page, "renovate-verwalter", { tier: 2 });
    await expect(dialog.getByRole("heading", { name: "Zugang „renovate-verwalter“ anlegen?" })).toBeVisible();
    await expect(dialog).toContainText("Stufe 2 (mergen)");
    await expect(dialog).toContainText(/Er läuft am \d{2}\.\d{2}\.\d{4} ab\./);
    // Abbrechen legt nichts an.
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    expect(await queryE2e("select 1 from agent_tokens")).toHaveLength(0);
    expect(await audit()).toEqual([]);

    await page.getByRole("button", { name: "Zugang anlegen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Zugang anlegen" }).click();

    const reveal = page.getByRole("region", { name: /ist angelegt/ });
    await expect(reveal).toBeVisible();
    const value = (await reveal.getByTestId("agent-token-value").innerText()).trim();
    expect(value).toMatch(/^rnv_mcp_[A-Za-z0-9_-]{43}$/);
    // Genau einmal auf der Seite.
    expect((await page.content()).split(value).length - 1).toBe(1);
    await reveal.getByRole("button", { name: "Wert kopieren" }).click();
    await expect(reveal.getByText("In die Zwischenablage kopiert.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);

    // Die Liste führt den Zugang mit Präfix, Stufe, Ablauf und Status.
    const prefix = value.slice("rnv_mcp_".length, "rnv_mcp_".length + 8);
    const row = item(page, info, "renovate-verwalter");
    await expect(row).toContainText(`rnv_mcp_${prefix}…`);
    await expect(row).toContainText("Stufe 2 (mergen)");
    await expect(row).toContainText("Aktiv");
    await expect(row).not.toContainText("läuft nicht ab");

    // Gespeichert sind nur Hash und Präfix; das AuditLog trägt den Namen des Betreibers.
    const stored = await queryE2e<Record<string, unknown>>("select * from agent_tokens");
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(value);
    expect(stored[0]!.token_prefix).toBe(prefix);
    expect((await audit()).map((a) => [a.actor, a.action])).toEqual([["fixture", "agent_token.create"]]);
    expect(JSON.stringify(await audit())).not.toContain(value);

    // "Fertig" verwirft die Anzeige, Neuladen sowieso.
    await reveal.getByRole("button", { name: "Fertig" }).click();
    await expect(reveal).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Agenten-Zugänge", level: 1 })).toBeVisible();
    expect(await page.content()).not.toContain(value);
    await expect(item(page, info, "renovate-verwalter")).toContainText(`rnv_mcp_${prefix}…`);
  });

  test("Anzeige bleibt nach dem Anlegen bis zum Neuladen stehen, auch ohne Klick auf Fertig", async ({ page }) => {
    await page.goto("/agenten");
    const dialog = await create(page, "ohne-fertig");
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    const reveal = page.getByRole("region", { name: /ist angelegt/ });
    await expect(reveal).toBeVisible();
    const value = (await reveal.getByTestId("agent-token-value").innerText()).trim();
    await page.reload();
    await expect(page.getByRole("region", { name: /ist angelegt/ })).toHaveCount(0);
    expect(await page.content()).not.toContain(value);
  });

  test("Name schon vergeben: kein zweiter Zugang, Meldung nennt den Grund", async ({ page }) => {
    await page.goto("/agenten");
    let dialog = await create(page, "doppelt");
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("region", { name: /ist angelegt/ })).toBeVisible();

    dialog = await create(page, "doppelt");
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Ein aktiver Zugang heißt schon „doppelt“" })).toBeVisible();
    expect(await queryE2e("select 1 from agent_tokens")).toHaveLength(1);
    expect((await audit()).map((a) => a.action)).toEqual(["agent_token.create"]);
  });

  test("Ungültiger oder leerer Name: Meldung ohne Dialog", async ({ page }) => {
    await page.goto("/agenten");
    await page.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Bitte geben Sie einen Namen an." })).toBeVisible();
    await page.getByLabel("Name", { exact: true }).fill("agent:admin");
    await page.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "unzulässige Zeichen" })).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test("Unbegrenzt: Hinweis am Feld, Dialog nennt es ausdrücklich, Liste zeigt „läuft nicht ab“", async ({ page }, info) => {
    await page.goto("/agenten");
    await page.getByRole("radio", { name: "Unbegrenzt", exact: true }).check();
    await expect(page.getByText("Ein unbegrenzter Zugang läuft nie ab.")).toBeVisible();
    const dialog = await create(page, "dauerhaft", { validity: "Unbegrenzt" });
    await expect(dialog).toContainText("Er läuft nie ab und gilt, bis Sie ihn widerrufen.");
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("region", { name: /ist angelegt/ })).toBeVisible();
    await expect(item(page, info, "dauerhaft")).toContainText("läuft nicht ab");
    const [row] = await queryE2e<{ expires_at: string | null }>("select expires_at from agent_tokens");
    expect(row!.expires_at).toBeNull();
  });

  test("Widerruf: Dialog, Status wechselt, AuditLog, Knopf verschwindet", async ({ page }, info) => {
    await page.goto("/agenten");
    const dialog = await create(page, "zu-widerrufen");
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("region", { name: /ist angelegt/ })).toBeVisible();

    const row = item(page, info, "zu-widerrufen");
    const button = row.getByRole("button", { name: "Widerrufen zu-widerrufen" }).locator("visible=true");
    await button.click();
    const revoke = page.getByRole("alertdialog");
    await expect(revoke.getByRole("heading", { name: "Zugang „zu-widerrufen“ widerrufen?" })).toBeVisible();
    await expect(revoke).toContainText("Die nächste Anfrage mit diesem Wert wird abgelehnt.");
    await revoke.getByRole("button", { name: "Abbrechen" }).click();
    expect((await audit()).map((a) => a.action)).toEqual(["agent_token.create"]);

    await button.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "ist widerrufen" }).locator("visible=true").first()).toBeVisible();
    await expect(row).toContainText("Widerrufen");
    await expect(row.getByRole("button", { name: /^Widerrufen/ })).toHaveCount(0);
    expect((await audit()).map((a) => [a.actor, a.action, a.target])).toEqual([
      ["fixture", "agent_token.create", expect.stringContaining("agent:zu-widerrufen")],
      ["fixture", "agent_token.revoke", "agent:zu-widerrufen"],
    ]);
    const [db] = await queryE2e<{ revoked_at: string | null; revoked_by: string | null }>("select revoked_at, revoked_by from agent_tokens");
    expect(db!.revoked_at).not.toBeNull();
    expect(db!.revoked_by).toBe("fixture");
  });

  test("Abgelaufene Zugänge zeigen Status mit Text", async ({ page }, info) => {
    await page.goto("/agenten");
    const dialog = await create(page, "kurzlebig", { validity: "30 Tage" });
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("region", { name: /ist angelegt/ })).toBeVisible();
    await queryE2e("update agent_tokens set expires_at = now() - interval '1 day'");
    await page.reload();
    await expect(item(page, info, "kurzlebig")).toContainText("Abgelaufen");
  });
});

test.describe("Handy", () => {
  test("Keine waagerechte Seitenleiste mit Wert und Liste, Knöpfe mindestens 44 px", async ({ page }, info) => {
    test.skip(info.project.name !== "mobil", "nur 375 px");
    await page.goto("/agenten");
    const dialog = await create(page, "mobil-agent-mit-langem-namen-damit-es-umbrechen-muss", { tier: 3, validity: "Unbegrenzt" });
    await dialog.getByRole("button", { name: "Zugang anlegen" }).click();
    await expect(page.getByRole("region", { name: /ist angelegt/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const box = (await page.getByRole("button", { name: "Wert kopieren" }).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    const revoke = item(page, info, "mobil-agent").getByRole("button", { name: /^Widerrufen/ });
    expect((await revoke.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
