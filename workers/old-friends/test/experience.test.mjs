import test from "node:test";
import assert from "node:assert/strict";
import worker, { overlapSummary } from "../src/index.js";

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
  for (const phrase of ["Start a reunion", "CREATE THE GATHERING", "ADD A PERSON", "SEND MY RESPONSE", "CONFIRM THE GATHERING", "Your shared guest link", "Your email", "No account is needed", "OPEN EMAIL DRAFT", "not verified", "Correspondence &amp; receptionist desk", "RECORD ORIGINAL MESSAGE", "SAVE INTERPRETATION FOR REVIEW", "APPROVE &amp; APPLY RESPONSE", "AI INTERPRET REPLY", "OPEN FOLLOW-UP EMAIL DRAFT", "reserves 40 neurons", "No paid model fallback", "ten requests maximum", "sends this message and the offered date windows to Cloudflare Workers AI"]) assert.ok(script.includes(phrase), phrase);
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
  for (const phrase of ["Your name", "Your email", "Possible dates", "Place or activity ideas", "SEND MY RESPONSE", "Group availability so far", "Only combined counts are shown", "self-reported", "/findtime/api/public/" + publicToken + "/respond"]) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes("other@example.com"));
});

function fakeDb({reunion = null, participant = null, session = null, existingMessage = null, correspondence = null, prior = null, aiReservation = { neurons: 150 }, aggregateRows = []} = {}) {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("request_limits")) return { hits: 1 };
          if (sql.includes("ai_usage")) return aiReservation;
          if (sql.includes("organizer_sessions")) return session;
          if (sql.includes("WHERE public_token")) return reunion;
          if (sql.includes("FROM participants p JOIN reunions")) return participant;
          if (sql.includes("FROM reunions WHERE id")) return reunion;
          if (sql.includes("correspondence_messages") && sql.includes("dedupe_key")) return existingMessage;
          if (sql.includes("correspondence_messages")) return correspondence;
          if (sql.includes("SELECT id FROM participants")) return participant;
          if (sql.includes("FROM responses")) return prior;
          return null;
        },
        async all() {
          if (sql.includes("FROM date_options")) return { results: [{ date: "2027-01-10", start_time: "17:00", end_time: "21:00" }] };
          if (sql.includes("FROM availability a JOIN responses")) return { results: aggregateRows };
          return { results: [] };
        },
        async run() { statements.push({ sql, args: this.args }); return { success: true }; }
      };
      return statement;
    }
  };
}

test("organizer can create a reunion and receives separate private and guest links", async () => {
  const DB = fakeDb();
  const env = { DB };
  const request = new Request("https://example.test/findtime/api/reunions", {
    method: "POST",
    headers: { "content-type": "application/json", "origin": "https://example.test" },
    body: JSON.stringify({
      title: "Synthetic reunion",
      organizer_name: "Test Organizer",
      organizer_email: "test-organizer@example.com",
      timezone: "America/Los_Angeles",
      date_options: [{ date: "2027-01-10", start_time: "17:00", end_time: "21:00" }]
    })
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.match(result.public_link, /^https:\/\/example\.test\/findtime\/g\/[a-f0-9]{64}$/);
  assert.match(result.return_link, /^https:\/\/example\.test\/findtime\/#access=[a-f0-9]{64}$/);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO reunions")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO date_options")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO organizer_sessions")));
});

test("a guest can submit a no-account response through the shared link and receives a private return link", async () => {
  const publicToken = "b".repeat(64);
  const reunion = { id: "reunion-1", title: "Synthetic reunion", description: "", timezone: "America/Los_Angeles", location: "", status: "planning" };
  const DB = fakeDb({ reunion });
  const env = { DB };
  const body = new URLSearchParams({
    name: "Test Guest",
    email: "test-guest@example.com",
    status: "interested",
    date_0: "2027-01-10",
    start_time_0: "18:00",
    end_time_0: "20:00",
    availability_0: "available",
    place_suggestions: "Test Cafe\\nTown Park",
    note: "Synthetic test only"
  });
  const request = new Request("https://example.test/findtime/api/public/" + publicToken + "/respond", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "origin": "https://example.test" },
    body
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 201);
  const html = await response.text();
  assert.match(html, /Your response is saved/);
  assert.match(html, /\/findtime\/join\/[a-f0-9]{64}/);
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO participants")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO responses")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO availability")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO audit_events")));
});

test("a guest who declines is never counted as available", async () => {
  const publicToken = "c".repeat(64);
  const reunion = { id: "reunion-2", title: "Synthetic reunion", description: "", timezone: "America/Los_Angeles", location: "", status: "planning" };
  const DB = fakeDb({ reunion });
  const env = { DB };
  const body = new URLSearchParams({
    name: "Declining Guest",
    email: "declining-guest@example.com",
    status: "not_interested",
    date_0: "2027-01-10",
    start_time_0: "17:00",
    end_time_0: "21:00",
    availability_0: "available"
  });
  const response = await worker.fetch(new Request("https://example.test/findtime/api/public/" + publicToken + "/respond", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "origin": "https://example.test" },
    body
  }), env);
  assert.equal(response.status, 201);
  const availabilityInsert = DB.statements.find(x => x.sql.includes("INSERT INTO availability"));
  assert.equal(availabilityInsert.args[7], "unavailable");
});

test("correspondence keeps the original message separate from interpretation and requires approval to apply", async () => {
  const session = { reunion_id: "a0000000-0000-4000-8000-000000000001" };
  const reunion = { id: "a0000000-0000-4000-8000-000000000001", timezone: "America/Los_Angeles" };
  const correspondence = {
    id: "b0000000-0000-4000-8000-000000000002",
    review_status: "ready_for_review",
    clarification_question: null,
    proposed_status: "interested",
    participant_id: "participant-1",
    proposed_availability: JSON.stringify([{ date: "2027-01-10", start_time: "18:00", end_time: "20:00", availability: "available" }]),
    proposed_place_suggestions: "[]",
    sender_email: "test-guest@example.com",
    interpretation: "The guest is available from 6 to 8."
  };
  const DB = fakeDb({ session, reunion, correspondence });
  const env = { DB };
  const headers = { "content-type": "application/json", "origin": "https://example.test", "cookie": "ofnm_session=test-session" };
  const record = await worker.fetch(new Request("https://example.test/findtime/api/reunions/a0000000-0000-4000-8000-000000000001/correspondence", {
    method: "POST", headers,
    body: JSON.stringify({ sender_name: "Test Guest", sender_email: "test-guest@example.com", subject: "Reunion", original_body: "I can make Friday from six until eight." })
  }), env);
  assert.equal(record.status, 201);
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO correspondence_messages")));
  const interpreted = await worker.fetch(new Request("https://example.test/findtime/api/reunions/a0000000-0000-4000-8000-000000000001/correspondence/b0000000-0000-4000-8000-000000000002/interpret", {
    method: "POST", headers,
    body: JSON.stringify({ interpretation: "The guest is available from 6 to 8.", proposed_status: "interested", proposed_availability: [{ date: "2027-01-10", start_time: "18:00", end_time: "20:00", availability: "available" }] })
  }), env);
  assert.equal(interpreted.status, 200);
  assert.equal((await interpreted.json()).review_status, "ready_for_review");
  const blocked = await worker.fetch(new Request("https://example.test/findtime/api/reunions/a0000000-0000-4000-8000-000000000001/correspondence/b0000000-0000-4000-8000-000000000002/apply", {
    method: "POST", headers, body: JSON.stringify({ approved: false })
  }), env);
  assert.equal(blocked.status, 403);
  const applied = await worker.fetch(new Request("https://example.test/findtime/api/reunions/a0000000-0000-4000-8000-000000000001/correspondence/b0000000-0000-4000-8000-000000000002/apply", {
    method: "POST", headers, body: JSON.stringify({ approved: true })
  }), env);
  assert.equal(applied.status, 200);
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO responses")));
  assert.ok(DB.statements.some(x => x.sql.includes("UPDATE correspondence_messages SET participant_id")));
});

test("AI receptionist interpretation is a draft, bounded by the daily free-neuron budget, and never auto-applies", async () => {
  const reunionId = "a0000000-0000-4000-8000-000000000001";
  const messageId = "b0000000-0000-4000-8000-000000000002";
  const session = { reunion_id: reunionId };
  const correspondence = { id: messageId, participant_id: "guest-1", sender_email: "guest@example.com", original_body: "Friday evening should work, but I need to check with my partner.", review_status: "received" };
  const DB = fakeDb({ session, correspondence, reunion: { id: reunionId, timezone: "America/Los_Angeles" } });
  const env = {
    DB,
    AI: { async run(model, options) {
      assert.equal(model, "@cf/meta/llama-3.1-8b-instruct-fp8-fast");
      assert.equal(options.max_tokens, 192);
      return { usage: { neurons: 4.1 }, response: {
        interpretation: "The guest is tentative and needs to confirm.",
        response_status: "maybe",
        confidence: 0.8,
        proposed_availability: [],
        place_suggestions: [],
        clarification_question: "Can you confirm after checking with your partner?",
        suggested_reply: "Thanks. Let us know when you have confirmed."
      } };
    } }
  };
  const response = await worker.fetch(new Request("https://example.test/findtime/api/reunions/" + reunionId + "/correspondence/" + messageId + "/ai-interpret", {
    method: "POST",
    headers: { "content-type": "application/json", "origin": "https://example.test", "cookie": "ofnm_session=test-session" },
    body: JSON.stringify({})
  }), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).review_status, "needs_clarification");
  assert.ok(DB.statements.some(x => x.sql.includes("UPDATE correspondence_messages SET interpretation")));
  assert.ok(DB.statements.some(x => x.sql.includes("UPDATE ai_usage SET neurons")));
  assert.ok(!DB.statements.some(x => x.sql.includes("INSERT INTO responses")));
});

test("an unreadable AI draft keeps its actual neuron usage and never changes the guest response", async () => {
  const reunionId = "a0000000-0000-4000-8000-000000000001";
  const messageId = "b0000000-0000-4000-8000-000000000002";
  const DB = fakeDb({
    session: { reunion_id: reunionId },
    correspondence: { id: messageId, participant_id: "guest-1", sender_email: "guest@example.com", original_body: "I might be able to come.", review_status: "received" },
    reunion: { id: reunionId, timezone: "America/Los_Angeles" }
  });
  const env = { DB, AI: { async run() { return { usage: { neurons: 12.5 }, response: "not structured output" }; } } };
  const response = await worker.fetch(new Request("https://example.test/findtime/api/reunions/" + reunionId + "/correspondence/" + messageId + "/ai-interpret", {
    method: "POST",
    headers: { "content-type": "application/json", "origin": "https://example.test", "cookie": "ofnm_session=test-session" },
    body: "{}"
  }), env);
  assert.equal(response.status, 502);
  const usageUpdate = DB.statements.find(x => x.sql.includes("UPDATE ai_usage SET neurons=MAX(0,neurons-?)+?"));
  assert.equal(usageUpdate.args[1], 12.5);
  assert.ok(!DB.statements.some(x => x.sql.includes("INSERT INTO responses")));
});

test("the private guest return link renders a server-side update form", async () => {
  const secret = "d".repeat(64);
  const participant = { id: "guest-1", name: "Test Guest", email: "test-guest@example.com", reunion_id: "reunion-3", title: "Old friends", description: "", timezone: "America/Los_Angeles", location: "", status: "planning" };
  const DB = fakeDb({ participant });
  const response = await worker.fetch(new Request("https://example.test/findtime/join/" + secret), { DB });
  assert.equal(response.status, 200);
  const html = await response.text();
  for (const phrase of ["Your personal response", "Test Guest", "test-guest@example.com", "UPDATE MY RESPONSE", "Group availability so far", "/findtime/api/join/" + secret + "/respond"]) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes("other@example.com"));
});

test("a guest can update their response through the private link without JavaScript", async () => {
  const secret = "e".repeat(64);
  const participant = { id: "guest-1", name: "Test Guest", email: "test-guest@example.com", reunion_id: "reunion-3", title: "Old friends", timezone: "America/Los_Angeles" };
  const DB = fakeDb({ participant });
  const body = new URLSearchParams({
    name: "Test Guest Updated",
    status: "interested",
    date_0: "2027-01-10",
    start_time_0: "18:00",
    end_time_0: "20:00",
    availability_0: "available",
    place_suggestions: "Test Cafe",
    note: "Updated availability"
  });
  const response = await worker.fetch(new Request("https://example.test/findtime/api/join/" + secret + "/respond", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "origin": "https://example.test" },
    body
  }), { DB });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Your response is updated/);
  assert.ok(DB.statements.some(x => x.sql.includes("UPDATE participants SET name")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO responses")));
  assert.ok(DB.statements.some(x => x.sql.includes("INSERT INTO availability")));
});

test("maximum overlap merges adjacent intervals and reports the longest continuous window", () => {
  const result = overlapSummary([
    { start_time: "17:00", end_time: "18:00", availability: "available" },
    { start_time: "17:30", end_time: "18:30", availability: "available" },
    { start_time: "18:00", end_time: "19:00", availability: "available" }
  ]);
  assert.equal(result.best_overlap, 2);
  assert.equal(result.best_window, "17:30–18:30");
});

test("the receptionist refuses further AI work after the daily request budget is reserved", async () => {
  const reunionId = "a0000000-0000-4000-8000-000000000001";
  const messageId = "b0000000-0000-4000-8000-000000000002";
  const DB = fakeDb({
    session: { reunion_id: reunionId },
    correspondence: { id: messageId, participant_id: "guest-1", sender_email: "guest@example.com", original_body: "I can attend.", review_status: "received" },
    reunion: { id: reunionId, timezone: "America/Los_Angeles" },
    aiReservation: null
  });
  let modelCalls = 0;
  const env = { DB, AI: { async run() { modelCalls++; return {}; } } };
  const response = await worker.fetch(new Request("https://example.test/findtime/api/reunions/" + reunionId + "/correspondence/" + messageId + "/ai-interpret", {
    method: "POST",
    headers: { "content-type": "application/json", "origin": "https://example.test", "cookie": "ofnm_session=test-session" },
    body: "{}"
  }), env);
  assert.equal(response.status, 429);
  assert.equal(modelCalls, 0);
});

test("duplicate correspondence is recognized without creating a second record", async () => {
  const reunionId = "a0000000-0000-4000-8000-000000000001";
  const DB = fakeDb({ session: { reunion_id: reunionId }, existingMessage: { id: "existing-message" } });
  const response = await worker.fetch(new Request("https://example.test/findtime/api/reunions/" + reunionId + "/correspondence", {
    method: "POST",
    headers: { "content-type": "application/json", "origin": "https://example.test", "cookie": "ofnm_session=test-session" },
    body: JSON.stringify({ sender_email: "guest@example.com", subject: "Reunion", original_body: "I can make Friday." })
  }), { DB });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).duplicate, true);
  assert.ok(!DB.statements.some(x => x.sql.includes("INSERT INTO correspondence_messages")));
});

test("a returning guest response appends a correction that supersedes the prior response", async () => {
  const publicToken = "f".repeat(64);
  const reunion = { id: "reunion-4", title: "Synthetic reunion", description: "", timezone: "America/Los_Angeles", location: "", status: "planning" };
  const participant = { id: "guest-4", name: "Returning Guest", email: "returning@example.com" };
  const prior = { id: "prior-response" };
  const DB = fakeDb({ reunion, participant, prior });
  const response = await worker.fetch(new Request("https://example.test/findtime/api/public/" + publicToken + "/respond", {
    method: "POST",
    headers: { "content-type": "application/json", "origin": "https://example.test" },
    body: JSON.stringify({ name: "Returning Guest", email: "returning@example.com", status: "interested", availability: [{ date: "2027-01-10", start_time: "18:00", end_time: "20:00", availability: "available" }] })
  }), { DB });
  assert.equal(response.status, 200);
  const responseInsert = DB.statements.find(x => x.sql.includes("INSERT INTO responses"));
  assert.equal(responseInsert.args[7], "prior-response");
});

test("shared guests receive aggregate availability only, never participant identities", async () => {
  const publicToken = "9".repeat(64);
  const reunion = { id: "reunion-5", title: "Synthetic reunion", description: "A hello", timezone: "America/Los_Angeles", location: "", status: "planning" };
  const aggregateRows = [
    { date: "2027-01-10", start_time: "17:00", end_time: "19:00", availability: "available" },
    { date: "2027-01-10", start_time: "18:00", end_time: "20:00", availability: "available" },
    { date: "2027-01-10", start_time: "18:00", end_time: "20:00", availability: "maybe" }
  ];
  const response = await worker.fetch(new Request("https://example.test/findtime/api/public/" + publicToken), { DB: fakeDb({ reunion, aggregateRows }) });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.aggregate[0].available, 2);
  assert.equal(data.aggregate[0].maybe, 1);
  assert.equal(data.aggregate[0].best_overlap, 2);
  assert.equal(data.aggregate[0].best_window, "18:00–19:00");
  assert.ok(!JSON.stringify(data.aggregate).includes("email"));
  assert.ok(!JSON.stringify(data.aggregate).includes("name"));
});
