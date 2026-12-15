import { createHash, timingSafeEqual } from "node:crypto";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RATINGS = {
  1: "easy", "1": "easy", easy: "easy",
  2: "solid", "2": "solid", solid: "solid", right: "solid",
  3: "brutal", "3": "brutal", brutal: "brutal", hard: "brutal"
};
const MIN_FROM = "1970-01-01";
const MAX_TO = "2999-12-31";

export function keysMatch(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string" || !expected || !provided) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function allowOrigin(origin) {
  if (!origin || typeof origin !== "string") return "";
  if (origin === "https://brookesy11.github.io") return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  if (/^https:\/\/trx-coach(-[a-z0-9-]+)?\.vercel\.app$/.test(origin)) return origin;
  return "";
}

function corsHeaders(request) {
  const headers = {
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type, X-Device-Key",
    "access-control-max-age": "86400",
    vary: "Origin"
  };
  const allowed = allowOrigin(request.headers.get("origin"));
  if (allowed) headers["access-control-allow-origin"] = allowed;
  return headers;
}

function json(request, status, body) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: Object.assign({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }, corsHeaders(request))
  });
}

function providedKey(request) {
  const auth = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(auth);
  if (match) return match[1];
  const header = request.headers.get("x-device-key");
  return header ? header.trim() : "";
}

function requestUrl(request) {
  try { return new URL(request.url); }
  catch (e) { return new URL(request.url, "https://trx-coach.local"); }
}

export function validDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const p = value.split("-");
  const y = +p[0], m = +p[1], d = +p[2];
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  const s = value.replace(/\s+/g, " ").trim();
  if (!s || s.length > max) return "";
  return s;
}

export function normalizeRating(value) {
  if (value == null || value === "" || value === 0 || value === "0") return null;
  const key = typeof value === "string" ? value.trim().toLowerCase() : value;
  return Object.prototype.hasOwnProperty.call(RATINGS, key) ? RATINGS[key] : undefined;
}

function normalizeExercise(item, index) {
  if (typeof item === "string") {
    const name = cleanText(item, 80);
    if (!name) return null;
    return { slot: index + 1, name: name, swapped: false };
  }
  if (!item || typeof item !== "object") return null;
  const name = cleanText(item.name, 80);
  if (!name) return null;
  const out = { slot: intOr(item.slot, index + 1, 1, 8), name: name, swapped: !!item.swapped };
  if (item.setsDone != null) out.setsDone = intOr(item.setsDone, 0, 0, 20);
  if (item.sets != null) out.sets = intOr(item.sets, 0, 0, 20);
  return out;
}

function intOr(value, fallback, min, max) {
  const n = typeof value === "number" ? value : typeof value === "string" && /^-?\d+$/.test(value) ? +value : NaN;
  if (!Number.isInteger(n)) return fallback;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function normalizeWorkout(body) {
  if (!validDate(body.date)) return { error: "date must be YYYY-MM-DD (America/Denver calendar day)" };
  if (body.timeZone && body.timeZone !== "America/Denver") return { error: "timeZone must be America/Denver" };
  const dayType = cleanText(body.dayType, 40);
  if (!dayType) return { error: "dayType is required" };
  const partial = !!body.partial;
  if (!Array.isArray(body.exercises)) return { error: "exercises must be a list" };
  if (body.exercises.length > 8) return { error: "too many exercises" };
  const exercises = [];
  for (let i = 0; i < body.exercises.length; i++) {
    const ex = normalizeExercise(body.exercises[i], i);
    if (!ex) return { error: "exercise " + (i + 1) + " is invalid" };
    exercises.push(ex);
  }
  if (!partial && !exercises.length) return { error: "exercises must list the moves that were done" };
  const durationSec = intOr(body.durationSec, -1, 0, 86400);
  if (durationSec < 0) return { error: "durationSec must be a whole number of seconds" };
  const rating = normalizeRating(body.rating);
  if (rating === undefined) return { error: "rating must be easy, solid, or brutal" };
  const adds = [];
  if (body.adds != null) {
    if (!Array.isArray(body.adds) || body.adds.length > 20) return { error: "adds must be a short list" };
    for (let i = 0; i < body.adds.length; i++) {
      const add = normalizeAdd(Object.assign({}, body.adds[i], { date: body.date }));
      if (add.error) return add;
      adds.push(add.add);
    }
  }
  return {
    workout: {
      id: body.id ? cleanId(body.id) : ("w:" + body.date),
      date: body.date,
      timeZone: "America/Denver",
      dayType: dayType,
      exercises: exercises,
      durationSec: durationSec,
      rating: rating,
      partial: partial
    },
    adds: adds
  };
}

function cleanId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,80}$/.test(value)) return "";
  return value;
}

function normalizeAdd(body) {
  const id = cleanId(body.id);
  if (!id) return { error: "add id is required" };
  if (!validDate(body.date)) return { error: "date must be YYYY-MM-DD (America/Denver calendar day)" };
  if (body.timeZone && body.timeZone !== "America/Denver") return { error: "timeZone must be America/Denver" };
  const name = cleanText(body.name, 80);
  if (!name) return { error: "add name is required" };
  const cat = body.cat == null || body.cat === "" ? null : cleanText(body.cat, 40);
  if (body.cat && !cat) return { error: "add cat is invalid" };
  return {
    add: {
      id: id,
      date: body.date,
      timeZone: "America/Denver",
      name: name,
      slot: body.slot == null ? null : intOr(body.slot, 0, 1, 8),
      cat: cat
    }
  };
}

function rangeFrom(url) {
  const from = url.searchParams.get("from") || MIN_FROM;
  const to = url.searchParams.get("to") || MAX_TO;
  if (!validDate(from) || !validDate(to)) return { error: "from and to must be YYYY-MM-DD" };
  if (from > to) return { error: "from must be on or before to" };
  return { from: from, to: to };
}

function dbUnavailable(err) {
  return err && (err.code === "NO_DATABASE" || /no-database/.test(err.message || ""));
}

export async function handle(request, deps) {
  const method = request.method || "GET";
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (method !== "GET" && method !== "POST") return json(request, 405, { error: "method not allowed" });

  const env = (deps && deps.env) || process.env;
  const expected = env.DEVICE_KEY || "";
  if (!expected) return json(request, 503, { error: "log is not configured" });
  if (!keysMatch(providedKey(request), expected)) return json(request, 401, { error: "unauthorized" });

  const store = deps && deps.store;
  if (!store) return json(request, 503, { error: "log is not configured" });

  try {
    if (method === "GET") {
      const range = rangeFrom(requestUrl(request));
      if (range.error) return json(request, 400, { error: range.error });
      const data = await store.list(range.from, range.to);
      return json(request, 200, {
        timeZone: "America/Denver",
        workouts: data.workouts || [],
        adds: data.adds || []
      });
    }

    const text = await request.text();
    if (text.length > 32000) return json(request, 400, { error: "body too large" });
    let body;
    try { body = JSON.parse(text); } catch (e) { return json(request, 400, { error: "body must be JSON" }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(request, 400, { error: "body must be a JSON object" });

    if (body.kind === "add") {
      const add = normalizeAdd(body);
      if (add.error) return json(request, 400, { error: add.error });
      const stored = await store.saveAdd(add.add);
      return json(request, 200, { ok: true, add: stored });
    }

    const workout = normalizeWorkout(body);
    if (workout.error) return json(request, 400, { error: workout.error });
    if (!workout.workout.id) return json(request, 400, { error: "workout id is invalid" });
    const stored = await store.saveWorkout(workout.workout);
    const adds = [];
    for (let i = 0; i < workout.adds.length; i++) adds.push(await store.saveAdd(workout.adds[i]));
    return json(request, 200, { ok: true, workout: stored, adds: adds });
  } catch (err) {
    if (dbUnavailable(err)) return json(request, 503, { error: "log is not configured" });
    console.error("workout log failed", err && err.code ? err.code : "error");
    return json(request, 503, { error: "log unavailable" });
  }
}
