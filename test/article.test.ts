import assert from "node:assert/strict";
import { test } from "node:test";
import { extractReadableText, htmlFragmentToText, isFetchableUrl } from "../src/article.ts";

test("isFetchableUrl allows public http(s) and refuses local targets", () => {
  assert.equal(isFetchableUrl("https://example.com/post"), true);
  assert.equal(isFetchableUrl("http://8.8.8.8/x"), true);
  for (const url of [
    "ftp://example.com",
    "http://localhost:3000",
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://192.168.1.1/",
    "http://172.20.0.1/",
    "http://169.254.169.254/latest",
    "http://[::1]/",
    "http://printer.local/",
    "not a url",
  ]) {
    assert.equal(isFetchableUrl(url), false, url);
  }
});

test("extractReadableText pulls the article body and drops page chrome", () => {
  const paragraph = "Rust 2.0 ships a new borrow checker that accepts more programs while staying sound. ".repeat(6);
  const html = `<html><head><title>Rust 2.0</title></head><body>
    <nav>Home | About | Login</nav>
    <article><h1>Rust 2.0</h1><p>${paragraph}</p><p>${paragraph}</p></article>
    <footer>Copyright</footer></body></html>`;
  const result = extractReadableText(html, "https://example.com/rust");
  assert.ok(result);
  assert.match(result.text, /new borrow checker/);
  assert.doesNotMatch(result.text, /Login/);
});

test("extractReadableText returns null for pages without real content", () => {
  assert.equal(extractReadableText("<html><body><p>Hi</p></body></html>", "https://example.com"), null);
});

test("htmlFragmentToText turns HN post HTML into plain text", () => {
  const text = htmlFragmentToText("First line<p>Second &amp; <i>third</i> <a href=\"https://x.y\">link</a>");
  assert.equal(text, "First line\nSecond & third link");
});
