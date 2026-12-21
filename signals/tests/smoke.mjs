// End-to-end smoke test against a running *seeded dev* server.
//   node tests/smoke.mjs [baseUrl]
// Needs a superuser admin@example.test / adminpassword123 (see README) —
// never run this against production.

const B = process.argv[2] || "http://127.0.0.1:8090";
const ADMIN = { identity: "admin@example.test", password: "adminpassword123" };
let failures = 0;

function check(name, cond, extra) {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${!cond && extra ? " — " + JSON.stringify(extra).slice(0, 300) : ""}`);
  if (!cond) failures++;
}

async function api(method, path, body, token) {
  const res = await fetch(B + path, {
    method,
    headers: Object.assign(
      { "content-type": "application/json" },
      token ? { authorization: token } : {}
    ),
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json };
}

const admin = (await api("POST", "/api/collections/_superusers/auth-with-password", ADMIN)).json.token;
check("superuser login", !!admin);

const suffix = Date.now().toString(36).slice(-6);
const email = `smoke_${suffix}@example.test`;
const username = `smoke_${suffix}`;

// --- signup
let r = await api("POST", "/api/collections/users/records", {
  email,
  username,
  password: "smokepassword123",
  passwordConfirm: "smokepassword123",
  tier: "pro",
});
check("signup cannot set tier", r.status === 400, r.json);
r = await api("POST", "/api/collections/users/records", {
  email,
  username: username.toUpperCase(),
  password: "smokepassword123",
  passwordConfirm: "smokepassword123",
});
check("signup works", r.status === 200 && r.json.username === username && r.json.tier === "free", r.json);
const userId = r.json.id;

r = await api("POST", "/api/collections/users/auth-with-password", { identity: username, password: "smokepassword123" });
check("login with username", r.status === 200, r.json);
let token = r.json.token;

// --- find an open question
r = await api("GET", `/api/collections/questions/records?filter=${encodeURIComponent('status="open"')}&sort=-featured`);
const q = r.json.items[0];
check("open questions listed", !!q);
r = await api("GET", `/api/collections/questions/records?filter=${encodeURIComponent('status="draft"')}`);
check("drafts hidden from public", r.json.totalItems === 0, r.json);

// --- unverified cannot forecast
r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: q.id, probability: 0.6 }, token);
check("unverified user cannot forecast", r.status === 400 || r.status === 403, r);

// verify via superuser (stands in for the email link)
r = await api("PATCH", `/api/collections/users/records/${userId}`, { verified: true }, admin);
check("admin verifies user", r.status === 200, r.json);
token = (await api("POST", "/api/collections/users/auth-with-password", { identity: email, password: "smokepassword123" })).json.token;

// --- validation
r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: q.id, probability: 0.555 }, token);
check("rejects non-whole percent", r.status === 400, r.json);
r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: q.id, probability: 1 }, token);
check("rejects 100%", r.status === 400, r.json);
r = await api("POST", "/api/collections/forecasts/records", { user: "someoneelse00", question: q.id, probability: 0.5 }, token);
check("cannot forecast as someone else", r.status >= 400, r.json);

r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: q.id, probability: 0.62, rationale: "smoke" }, token);
check("verified user forecasts", r.status === 200, r.json);
const fid = r.json.id;
r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: q.id, probability: 0.64 }, token);
check("rate limited within 60s", r.status === 429, r);

r = await api("PATCH", `/api/collections/forecasts/records/${fid}`, { probability: 0.9 }, token);
check("forecasts cannot be updated", r.status >= 400, r);
r = await api("DELETE", `/api/collections/forecasts/records/${fid}`, null, token);
check("forecasts cannot be deleted", r.status >= 400, r);

// --- visibility: on an open question you see only your own forecasts
r = await api("GET", `/api/collections/forecasts/records?filter=${encodeURIComponent(`question="${q.id}"`)}`, null, token);
check("only own forecasts visible on open question", r.json.items.length === 1 && r.json.items[0].user === userId, r.json);
r = await api("GET", `/api/collections/forecasts/records?filter=${encodeURIComponent(`question="${q.id}"`)}`);
check("anonymous sees no forecasts on open question", r.json.items.length === 0, r.json);
r = await api("GET", `/api/collections/forecasts/records?filter=${encodeURIComponent('question.status="resolved"')}`);
check("forecasts on resolved questions are public", r.json.totalItems > 0, r.json);

// --- cards
r = await api("GET", `/api/signals/cards?ids=${q.id}`);
check("cards endpoint", r.status === 200 && r.json[q.id] && r.json[q.id].n >= 1, r.json);

// --- scores are read-only
r = await api("POST", "/api/collections/scores/records", { user: userId, question: q.id, brier: 0 }, token);
check("users cannot write scores", r.status >= 400, r);

// --- status transitions (superuser)
const qNew = await api(
  "POST",
  "/api/collections/questions/records",
  {
    title: `Smoke test question ${suffix}`,
    resolution_criteria: "Resolves YES if the smoke test passes.",
    resolution_source: "This test",
    region: "MULTI",
    category: "macro",
    close_time: new Date(Date.now() + 86400000).toISOString(),
    resolve_by: new Date(Date.now() + 2 * 86400000).toISOString(),
  },
  admin
);
check("admin creates question (slug + defaults)", qNew.status === 200 && qNew.json.status === "draft" && !!qNew.json.slug, qNew.json);
const qid = qNew.json.id;
r = await api("PATCH", `/api/collections/questions/records/${qid}`, { status: "closed" }, admin);
check("draft → closed rejected", r.status === 400, r.json);
r = await api("PATCH", `/api/collections/questions/records/${qid}`, { status: "open" }, admin);
check("draft → open", r.status === 200 && !!r.json.open_time, r.json);
r = await api("PATCH", `/api/collections/questions/records/${qid}`, { status: "resolved", resolution: "yes" }, admin);
check("open → resolved rejected", r.status === 400, r.json);
r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: qid, probability: 0.8 }, token);
check("forecast on new question", r.status === 200, r.json);
r = await api("PATCH", `/api/collections/questions/records/${qid}`, { status: "closed" }, admin);
check("open → closed (close_time pulled to now)", r.status === 200 && new Date(r.json.close_time.replace(" ", "T")) <= new Date(), r.json);
r = await api("POST", "/api/collections/forecasts/records", { user: userId, question: qid, probability: 0.7 }, token);
check("no forecasts after close", r.status === 400 || r.status === 429, r.json);
r = await api("PATCH", `/api/collections/questions/records/${qid}`, { status: "resolved", resolution: "yes" }, admin);
check("resolve needs note + link", r.status === 400, r.json);
r = await api(
  "PATCH",
  `/api/collections/questions/records/${qid}`,
  { status: "resolved", resolution: "yes", resolution_note: "Passed.", resolution_link: "https://example.com/r" },
  admin
);
check("closed → resolved", r.status === 200, r.json);
r = await api("GET", `/api/collections/scores/records?filter=${encodeURIComponent(`question="${qid}"`)}`);
check("score written on resolve", r.json.totalItems === 1 && Math.abs(r.json.items[0].brier - 0.04) < 1e-9, r.json);
r = await api("PATCH", `/api/collections/questions/records/${qid}`, { resolution: "no" }, admin);
check("resolution is final", r.status === 400, r.json);

r = await api("GET", `/api/signals/profile/${username}`);
check("profile shows the score", r.status === 200 && r.json.stats.resolved === 1, r.json);
r = await api("GET", `/api/signals/leaderboard?period=12m&region=CN`);
check("leaderboard filters", r.status === 200 && Array.isArray(r.json.entries), r.json);

// cleanup
await api("DELETE", `/api/collections/questions/records/${qid}`, null, admin);
await api("DELETE", `/api/collections/users/records/${userId}`, null, admin);

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
