// Prüft die bedingten hostRules in renovate-ce/config.js.
// Aufruf: node --test tests/engine-config/*.test.js
// Es werden nur Platzhalterwerte verwendet, keine echten Zugangsdaten.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const configPath = path.resolve(__dirname, "../../renovate-ce/config.js");
const KEYS = ["SCW_REGISTRY_SECRET_KEY", "GHCR_READ_TOKEN"];

function loadConfig(env) {
  const saved = {};
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  Object.assign(process.env, env);
  delete require.cache[configPath];
  try {
    return require(configPath);
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    delete require.cache[configPath];
  }
}

test("ohne Variablen ist hostRules leer", () => {
  assert.deepEqual(loadConfig({}).hostRules, []);
});

test("nur SCW_REGISTRY_SECRET_KEY: Scaleway-Regel", () => {
  assert.deepEqual(loadConfig({ SCW_REGISTRY_SECRET_KEY: "platzhalter-scw" }).hostRules, [
    {
      matchHost: "rg.nl-ams.scw.cloud",
      hostType: "docker",
      username: "nologin",
      password: "platzhalter-scw",
    },
  ]);
});

test("nur GHCR_READ_TOKEN: ghcr.io-Regel", () => {
  assert.deepEqual(loadConfig({ GHCR_READ_TOKEN: "platzhalter-ghcr" }).hostRules, [
    {
      matchHost: "ghcr.io",
      hostType: "docker",
      username: "x-access-token",
      password: "platzhalter-ghcr",
    },
  ]);
});

test("leere GHCR_READ_TOKEN-Variable erzeugt keine Regel", () => {
  assert.deepEqual(loadConfig({ GHCR_READ_TOKEN: "" }).hostRules, []);
});

test("beide Variablen: beide Regeln, Scaleway zuerst", () => {
  const rules = loadConfig({
    SCW_REGISTRY_SECRET_KEY: "platzhalter-scw",
    GHCR_READ_TOKEN: "platzhalter-ghcr",
  }).hostRules;
  assert.deepEqual(
    rules.map((r) => r.matchHost),
    ["rg.nl-ams.scw.cloud", "ghcr.io"],
  );
});
