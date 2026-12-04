import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("the production route serves the complete reunion experience", async () => {
  const response = await worker.fetch(new Request("https://example.test/findthetime/"), {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("content-security-policy"), /script-src 'nonce-/);
  const html = await response.text();
  for (const phrase of ["OLD FRIENDS,", "NEW MEMORIES", "Find a day", "Pick a place", "Reconnect", "Start a reunion", "CREATE THE GATHERING"]) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes("livinginstruments.com/correspondence"));
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, "nonce-protected application script is present");
  assert.doesNotThrow(() => new Function(script), "application script parses");
});

test("organizer dashboard is not exposed without its private browser session", async () => {
  const response = await worker.fetch(new Request("https://example.test/findthetime/api/reunions/00000000-0000-0000-0000-000000000000"), {});
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "This organizer session is not available in this browser." });
});

test("unknown routes do not expose an API or application surface", async () => {
  const response = await worker.fetch(new Request("https://example.test/findthetime/not-a-route"), {});
  assert.equal(response.status, 404);
});

test("the database health endpoint verifies the live D1 binding", async () => {
  const env = { DB: { prepare: () => ({ first: async () => ({ ok: 1 }) }) } };
  const response = await worker.fetch(new Request("https://example.test/findthetime/api/health"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, database: "connected" });
});
