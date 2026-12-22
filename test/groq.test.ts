import assert from "node:assert/strict";
import { test } from "node:test";
import { maxInputChars, parseGroqDuration, stripReasoning } from "../src/providers/groq.ts";

test("parseGroqDuration reads Groq's reset headers", () => {
  assert.equal(parseGroqDuration("29.017s"), 29_017);
  assert.equal(parseGroqDuration("14m24s"), 864_000);
  assert.equal(parseGroqDuration("1h2m3s"), 3_723_000);
  assert.equal(parseGroqDuration("250ms"), 250);
  assert.equal(parseGroqDuration(null), null);
  assert.equal(parseGroqDuration("soon"), null);
});

test("maxInputChars keeps the whole request under the token cap", () => {
  const chars = maxInputChars(2500);
  const estimatedRequestTokens = chars / 3.5 + 300 + 800;
  assert.ok(estimatedRequestTokens <= 2500);
  assert.equal(maxInputChars(100), 1_500);
});

test("stripReasoning removes <think> blocks some Groq models emit", () => {
  assert.equal(stripReasoning("<think>hmm\nlet me see</think>\nA new database engine."), "A new database engine.");
});
