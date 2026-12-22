import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyPatch, defaultSettings, publicSettings, resolveApiKey, SettingsError, SettingsStore } from "../src/settings.ts";

test("applyPatch updates provider, model and key", () => {
  const next = applyPatch(defaultSettings(), { provider: "groq", groq: { apiKey: " gsk_secret1234 ", model: "llama-3.3-70b-versatile" } });
  assert.equal(next.provider, "groq");
  assert.equal(next.groq.apiKey, "gsk_secret1234");
  assert.equal(next.groq.model, "llama-3.3-70b-versatile");
  assert.equal(next.anthropic.model, defaultSettings().anthropic.model);
});

test("applyPatch removes a key with null or an empty string", () => {
  const withKey = applyPatch(defaultSettings(), { groq: { apiKey: "gsk_abc" } });
  assert.equal(applyPatch(withKey, { groq: { apiKey: null } }).groq.apiKey, null);
  assert.equal(applyPatch(withKey, { groq: { apiKey: "" } }).groq.apiKey, null);
});

test("applyPatch rejects bad input", () => {
  assert.throws(() => applyPatch(defaultSettings(), { provider: "openai" }), SettingsError);
  assert.throws(() => applyPatch(defaultSettings(), { groq: { model: "" } }), SettingsError);
  assert.throws(() => applyPatch(defaultSettings(), { groq: { model: "two words" } }), SettingsError);
  assert.throws(() => applyPatch(defaultSettings(), "nope"), SettingsError);
});

test("applyPatch validates Groq rate limits", () => {
  const next = applyPatch(defaultSettings(), { groq: { requestsPerMinute: 10, maxTokensPerRequest: "3000" } });
  assert.equal(next.groq.requestsPerMinute, 10);
  assert.equal(next.groq.maxTokensPerRequest, 3000);
  assert.throws(() => applyPatch(defaultSettings(), { groq: { requestsPerMinute: 0 } }), SettingsError);
  assert.throws(() => applyPatch(defaultSettings(), { groq: { maxTokensPerRequest: 2.5 } }), SettingsError);
});

test("publicSettings never exposes the key", () => {
  const settings = applyPatch(defaultSettings(), { groq: { apiKey: "gsk_supersecretvalue9876" } });
  const json = JSON.stringify(publicSettings(settings));
  assert.doesNotMatch(json, /supersecret/);
  assert.match(json, /…9876/);
});

test("a saved key wins over the environment variable", () => {
  process.env.GROQ_API_KEY = "from-env";
  try {
    assert.equal(resolveApiKey(defaultSettings(), "groq"), "from-env");
    assert.equal(resolveApiKey(applyPatch(defaultSettings(), { groq: { apiKey: "saved" } }), "groq"), "saved");
  } finally {
    delete process.env.GROQ_API_KEY;
  }
});

test("SettingsStore round-trips and writes an owner-only file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "augur-settings-"));
  try {
    const store = new SettingsStore(dir);
    assert.deepEqual(await store.load(), defaultSettings());
    const settings = applyPatch(defaultSettings(), { provider: "groq", groq: { apiKey: "k" } });
    await store.save(settings);
    assert.deepEqual(await store.load(), settings);
    assert.equal((await stat(path.join(dir, "settings.json"))).mode & 0o777, 0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
