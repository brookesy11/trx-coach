import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import "../log-merge.js";
import "../sync.js";
import { handle, keysMatch, allowOrigin } from "../api/lib/handle.js";
import { createMemoryStore } from "../api/lib/memory-store.js";

const { mergeWorkout } = globalThis.TRXMerge;
const { create } = globalThis.TRXSync;

const KEY = "test-device-key-012345";

function memStorage() {
  const m = new Map();
  return {
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); }
  };
}

function workout(over) {
  return Object.assign({
    date: "2099-06-15",
    timeZone: "America/Denver",
    dayType: "Test",
    exercises: [{ slot: 1, name: "Fake move", swapped: false, setsDone: 3, sets: 3 }],
    durationSec: 900,
    rating: "easy"
  }, over);
}

async function call(store, method, path, body, key) {
  const headers = { origin: "https://brookesy11.github.io" };
  if (key) headers.authorization = "Bearer " + key;
  const init = { method: method, headers: headers };
  if (body != null) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await handle(new Request("https://trx-coach.vercel.app" + path, init), {
    store: store,
    env: { DEVICE_KEY: KEY }
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { json = text; }
  return { status: res.status, json: json, headers: res.headers };
}

test("merge keeps the longer finish and a later rating", function () {
  const first = mergeWorkout(null, workout({ durationSec: 900, rating: null, exercises: [{ name: "Fake move" }] }));
  const rated = mergeWorkout(first, workout({ durationSec: 900, rating: "solid" }));
  assert.equal(rated.rating, "solid");
  assert.equal(rated.exercises[0].name, "Fake move");
  const shorter = mergeWorkout(rated, workout({
    durationSec: 700,
    rating: null,
    exercises: [{ name: "Other fake" }]
  }));
  assert.equal(shorter.durationSec, 900);
  assert.equal(shorter.exercises[0].name, "Fake move");
  assert.equal(shorter.rating, "solid");
  const longer = mergeWorkout(shorter, workout({
    durationSec: 1000,
    exercises: [{ name: "Swapped fake", swapped: true }],
    rating: "brutal"
  }));
  assert.equal(longer.durationSec, 1000);
  assert.equal(longer.exercises[0].name, "Swapped fake");
  assert.equal(longer.rating, "brutal");
});

test("partial backfill does not erase recorded moves", function () {
  const full = mergeWorkout(null, workout({}));
  const partial = mergeWorkout(full, workout({ partial: true, exercises: [], durationSec: 1200, rating: "hard" && "brutal" }));
  assert.equal(partial.exercises.length, 1);
  assert.equal(partial.durationSec, 1200);
  const emptyFirst = mergeWorkout(null, { date: "2099-06-15", dayType: "Test", exercises: [], durationSec: 800, rating: null, partial: true });
  const filled = mergeWorkout(emptyFirst, workout({ durationSec: 800, exercises: [{ name: "Fake move" }] }));
  assert.equal(filled.exercises[0].name, "Fake move");
  assert.equal(filled.durationSec, 800);
});

test("device key compare rejects mismatches and missing secrets", function () {
  assert.equal(keysMatch(KEY, KEY), true);
  assert.equal(keysMatch(KEY + "x", KEY), false);
  assert.equal(keysMatch("", KEY), false);
  assert.equal(keysMatch(KEY, ""), false);
  assert.equal(allowOrigin("https://brookesy11.github.io"), "https://brookesy11.github.io");
  assert.equal(allowOrigin("https://evil.example"), "");
  assert.equal(allowOrigin("http://127.0.0.1:8765"), "http://127.0.0.1:8765");
  assert.equal(allowOrigin("https://trx-coach.vercel.app"), "https://trx-coach.vercel.app");
  assert.equal(allowOrigin("https://trx-coach-git-workout-history-db-1bad-brookesy11.vercel.app"), "https://trx-coach-git-workout-history-db-1bad-brookesy11.vercel.app");
});

test("API refuses an open internet and a query-string key", async function () {
  const store = createMemoryStore();
  const open = await handle(new Request("https://example.test/api/workouts"), { store: store, env: {} });
  assert.equal(open.status, 503);
  const missing = await call(store, "GET", "/api/workouts", null, "");
  assert.equal(missing.status, 401);
  const sneaky = await handle(new Request("https://example.test/api/workouts?key=" + KEY), {
    store: store,
    env: { DEVICE_KEY: KEY }
  });
  assert.equal(sneaky.status, 401);
  const header = await handle(new Request("https://example.test/api/workouts", {
    headers: { "x-device-key": KEY, origin: "https://not-allowed.example" }
  }), { store: store, env: { DEVICE_KEY: KEY } });
  assert.equal(header.status, 200);
  assert.equal(header.headers.get("access-control-allow-origin"), null);
});

test("preflight allows the GitHub Pages origin", async function () {
  const res = await handle(new Request("https://trx-coach.vercel.app/api/workouts", {
    method: "OPTIONS",
    headers: { origin: "https://brookesy11.github.io", "access-control-request-method": "POST" }
  }), { store: createMemoryStore(), env: {} });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://brookesy11.github.io");
  assert.match(res.headers.get("access-control-allow-headers"), /Authorization/);
});

test("writes a fake workout, rating, and add, then reads a date range", async function () {
  const store = createMemoryStore();
  const saved = await call(store, "POST", "/api/workouts", workout({ rating: null }), KEY);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.workout.date, "2099-06-15");
  assert.equal(saved.json.workout.timeZone, "America/Denver");
  assert.equal(saved.json.workout.dayType, "Test");
  assert.equal(saved.json.workout.durationSec, 900);
  assert.equal(saved.json.workout.rating, null);
  assert.equal(saved.json.workout.exercises[0].name, "Fake move");

  const rated = await call(store, "POST", "/api/workouts", workout({ rating: "right", durationSec: 900 }), KEY);
  assert.equal(rated.json.workout.rating, "solid");

  const shorter = await call(store, "POST", "/api/workouts", workout({
    durationSec: 601,
    rating: "hard",
    exercises: [{ slot: 1, name: "Should not replace", swapped: true }]
  }), KEY);
  assert.equal(shorter.json.workout.durationSec, 900);
  assert.equal(shorter.json.workout.exercises[0].name, "Fake move");
  assert.equal(shorter.json.workout.rating, "brutal");

  const added = await call(store, "POST", "/api/workouts", {
    kind: "add",
    id: "a-fakeadd01",
    date: "2099-06-15",
    timeZone: "America/Denver",
    name: "Fake custom move",
    slot: 2,
    cat: "push:primary"
  }, KEY);
  assert.equal(added.status, 200);
  const again = await call(store, "POST", "/api/workouts", {
    kind: "add",
    id: "a-fakeadd01",
    date: "2099-06-15",
    name: "Fake custom move",
    slot: 2,
    cat: "push:primary"
  }, KEY);
  assert.equal(again.json.add.name, "Fake custom move");

  const outside = await call(store, "POST", "/api/workouts", workout({ date: "2099-07-01", dayType: "Other" }), KEY);
  assert.equal(outside.status, 200);

  const list = await call(store, "GET", "/api/workouts?from=2099-06-01&to=2099-06-30", null, KEY);
  assert.equal(list.status, 200);
  assert.equal(list.json.timeZone, "America/Denver");
  assert.equal(list.json.workouts.length, 1);
  assert.equal(list.json.workouts[0].date, "2099-06-15");
  assert.equal(list.json.adds.length, 1);
  assert.equal(list.json.adds[0].name, "Fake custom move");
  assert.equal(list.headers.get("cache-control"), "no-store");
});

test("rejects bad workouts", async function () {
  const store = createMemoryStore();
  const badDate = await call(store, "POST", "/api/workouts", workout({ date: "2099-02-31" }), KEY);
  assert.equal(badDate.status, 400);
  const badRange = await call(store, "GET", "/api/workouts?from=2099-08-01&to=2099-01-01", null, KEY);
  assert.equal(badRange.status, 400);
  const badRating = await call(store, "POST", "/api/workouts", workout({ rating: "medium" }), KEY);
  assert.equal(badRating.status, 400);
  const empty = await call(store, "POST", "/api/workouts", workout({ exercises: [] }), KEY);
  assert.equal(empty.status, 400);
  const partial = await call(store, "POST", "/api/workouts", workout({ partial: true, exercises: [], rating: 2 }), KEY);
  assert.equal(partial.status, 200);
  assert.equal(partial.json.workout.rating, "solid");
});

test("phone queue retries after a failure and does not drop a longer unsent finish", async function () {
  const storage = memStorage();
  let calls = 0;
  let mode = "fail";
  const client = create({
    storage: storage,
    fetch: function () {
      calls += 1;
      if (mode === "fail") return Promise.reject(new Error("offline"));
      if (mode === "deny") return Promise.resolve({ ok: false, status: 401 });
      if (mode === "bad") return Promise.resolve({ ok: false, status: 400 });
      return Promise.resolve({ ok: true, status: 200, json: async function () { return { ok: true }; } });
    }
  });
  assert.match(client.setConfig("http://evil.example", KEY), /https/);
  assert.equal(client.setConfig("https://trx-coach.example/api/workouts", "short"), "Paste the device key (at least 16 characters).");
  assert.equal(client.setConfig("https://trx-coach.example/api/workouts/", KEY), "");
  assert.equal(client.config().apiBase, "https://trx-coach.example");
  assert.equal(client.config().paired, true);

  client.queueWorkout(workout({ durationSec: 900, exercises: [{ name: "Fake move" }] }));
  client.queueWorkout(workout({ durationSec: 700, exercises: [{ name: "Shorter fake" }], rating: "easy" }));
  const queued = JSON.parse(storage.getItem("trx:syncq"));
  assert.equal(queued.length, 1);
  assert.equal(queued[0].payload.durationSec, 900);
  assert.equal(queued[0].payload.exercises[0].name, "Fake move");
  assert.equal(queued[0].payload.rating, "easy");

  await new Promise(function (resolve) { setTimeout(resolve, 20); });
  assert.equal(client.pendingCount(), 1);
  assert.ok(calls >= 1);

  mode = "deny";
  client.wake();
  await new Promise(function (resolve) { setTimeout(resolve, 20); });
  assert.equal(client.pendingCount(), 1);
  assert.equal(client.lastError(), "unauthorized");
  const callsAfterDeny = calls;
  client.flush();
  await new Promise(function (resolve) { setTimeout(resolve, 20); });
  assert.equal(calls, callsAfterDeny);

  mode = "ok";
  client.wake();
  await new Promise(function (resolve) { setTimeout(resolve, 30); });
  assert.equal(client.pendingCount(), 0);

  mode = "bad";
  client.queueAdd({ date: "2099-06-15", name: "Fake custom move", slot: 1, cat: "abs" });
  for (var n = 0; n < 6; n++) {
    client.wake();
    await new Promise(function (resolve) { setTimeout(resolve, 15); });
  }
  assert.equal(client.pendingCount(), 0);
  assert.equal(client.parkedCount(), 1);
  mode = "ok";
  client.retryParked();
  client.wake();
  await new Promise(function (resolve) { setTimeout(resolve, 30); });
  assert.equal(client.parkedCount(), 0);
  assert.equal(client.pendingCount(), 0);
});

test("history request sends the device key and surfaces a failure", async function () {
  const storage = memStorage();
  let saw = "";
  const client = create({
    storage: storage,
    fetch: function (url, opts) {
      saw = (opts.headers && opts.headers.Authorization) || "";
      if (String(url).indexOf("down") !== -1) return Promise.reject(new Error("offline"));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async function () { return { workouts: [{ date: "2099-06-15", dayType: "Test" }], adds: [] }; }
      });
    }
  });
  const unpaired = await client.history();
  assert.equal(unpaired.error, "unpaired");
  client.setConfig("https://down.example", KEY);
  const offline = await client.history();
  assert.equal(offline.error, "offline");
  assert.match(saw, /Bearer /);
});

test("service worker cache bumped and ntfy ping left in place", function () {
  const sw = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(sw, /trx-coach-v22/);
  assert.match(sw, /sync\.js/);
  assert.match(sw, /log-merge\.js/);
  assert.match(sw, /\\\/api\\\//);
  assert.match(app, /https:\/\/ntfy\.sh\//);
  assert.match(app, /function flash\(/);
  assert.match(css, /@keyframes flash2/);
  assert.match(html, /id="history"/);
  assert.match(html, /id="next"/);
  assert.doesNotMatch(fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8"), /=.+/);
});

test("neon store fails closed without a database url", async function () {
  const prev = process.env.DATABASE_URL;
  const prev2 = process.env.POSTGRES_URL;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  const { createNeonStore } = await import("../api/lib/neon-store.js");
  const store = createNeonStore();
  await assert.rejects(function () { return store.ready(); }, function (err) { return err.code === "NO_DATABASE"; });
  if (prev === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prev;
  if (prev2 === undefined) delete process.env.POSTGRES_URL; else process.env.POSTGRES_URL = prev2;
});
