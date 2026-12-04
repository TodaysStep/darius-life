import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("the production route serves the mobile application and its same-origin script", async () => {
  const response = await worker.fetch(new Request("https://example.test/findtime/"), {});
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type").includes("text/html"));
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  const html = await response.text();
  for (const phrase of ["OLD FRIENDS,", "NEW MEMORIES", "Find a day", "Pick a place", "Reconnect"]) assert.ok(html.includes(phrase), phrase);
  assert.ok(html.includes('<script src="/findtime/app.js" defer></script>'));
  assert.ok(html.includes("Start a reunion"));
  assert.ok(html.includes('name="organizer_email"'));
  assert.ok(html.includes("CREATE THE GATHERING"));
  assert.ok(!html.includes("livinginstruments.com/correspondence"));
  const scriptResponse = await worker.fetch(new Request("https://example.test/findtime/app.js"), {});
  assert.equal(scriptResponse.status, 200);
  const script = await scriptResponse.text();
  for (const phrase of ["Start a reunion", "CREATE THE GATHERING", "ADD A PERSON", "SEND MY RESPONSE", "CONFIRM THE GATHERING", "Your shared guest link", "Your email", "No account is needed"]) assert.ok(script.includes(phrase), phrase);
  assert.doesNotThrow(() => new Function(script), "same-origin application script parses");
});

test("organizer dashboard is not exposed without its private browser session", async () => {
  const response = await worker.fetch(new Request("https://example.test/findtime/api/reunions/00000000-0000-0000-0000-000000000000"), {});
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "This organizer session is not available in this browser." });
});

test("unknown routes do not expose an API or application surface", async () => {
  const response = await worker.fetch(new Request("https://example.test/findtime/not-a-route"), {});
  assert.equal(response.status, 404);
});

test("the database health endpoint verifies the live D1 binding", async () => {
  const env = { DB: { prepare: () => ({ first: async () => ({ ok: 1 }) }) } };
  const response = await worker.fetch(new Request("https://example.test/findtime/api/health"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, database: "connected" });
});

test("calendar export requires the organizer session", async () => {
  const response = await worker.fetch(new Request("https://example.test/findtime/api/reunions/00000000-0000-0000-0000-000000000000/calendar.ics"), {});
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "This organizer session is not available in this browser." });
});

test("the shared guest link renders a private no-account response form", async () => {
  const publicToken = "a".repeat(64);
  const env = { DB: { prepare(sql) {
    return {
      bind() { return this; },
      first: async () => ({ id: "reunion-1", title: "Old friends", description: "A hello", timezone: "America/Los_Angeles", location: "", status: "planning" }),
      all: async () => ({ results: [{ date: "2027-01-10", start_time: "17:00", end_time: "21:00" }] })
    };
  } } };
  const response = await worker.fetch(new Request("https://example.test/findtime/g/" + publicToken), env);
  assert.equal(response.status, 200);
  const html = await response.text();
  for (const phrase of ["Your name", "Your email", "Possible dates", "Place or activity ideas", "SEND MY RESPONSE", "/findtime/api/public/" + publicToken + "/respond"]) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes("other@example.com"));
});
