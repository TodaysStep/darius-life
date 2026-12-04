import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("the production route serves the mobile application and its same-origin script", async () => {
  const response = await worker.fetch(new Request("https://example.test/findthetime/"), {});
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type").includes("text/html"));
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  const html = await response.text();
  for (const phrase of ["OLD FRIENDS,", "NEW MEMORIES", "Find a day", "Pick a place", "Reconnect"]) assert.ok(html.includes(phrase), phrase);
  assert.ok(html.includes('<script src="/findthetime/app.js" defer></script>'));
  assert.ok(!html.includes("livinginstruments.com/correspondence"));
  const scriptResponse = await worker.fetch(new Request("https://example.test/findthetime/app.js"), {});
  assert.equal(scriptResponse.status, 200);
  const script = await scriptResponse.text();
  for (const phrase of ["Start a reunion", "CREATE THE GATHERING", "ADD A PERSON", "SEND MY RESPONSE", "CONFIRM THE GATHERING"]) assert.ok(script.includes(phrase), phrase);
  assert.doesNotThrow(() => new Function(script), "same-origin application script parses");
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

test("calendar export requires the organizer session", async () => {
  const response = await worker.fetch(new Request("https://example.test/findthetime/api/reunions/00000000-0000-0000-0000-000000000000/calendar.ics"), {});
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "This organizer session is not available in this browser." });
});
