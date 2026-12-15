import { neon } from "@neondatabase/serverless";
import "../../log-merge.js";

const { mergeWorkout } = globalThis.TRXMerge;

let sqlClient = null;
let schemaPromise = null;

function databaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
}

function db() {
  const url = databaseUrl();
  if (!url) {
    const err = new Error("no-database");
    err.code = "NO_DATABASE";
    throw err;
  }
  if (!sqlClient) sqlClient = neon(url);
  return sqlClient;
}

function asDate(v) {
  if (v == null) return "";
  if (typeof v === "string") return v.slice(0, 10);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function asIso(v) {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function asExercises(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v) {
    try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch (e) { return []; }
  }
  return [];
}

function mapWorkout(row) {
  if (!row) return null;
  return {
    id: row.id,
    date: asDate(row.workout_date),
    timeZone: "America/Denver",
    dayType: row.day_type,
    exercises: asExercises(row.exercises),
    durationSec: row.duration_sec,
    rating: row.rating || null,
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at)
  };
}

function mapAdd(row) {
  return {
    id: row.id,
    date: asDate(row.workout_date),
    timeZone: "America/Denver",
    name: row.name,
    slot: row.slot == null ? null : row.slot,
    cat: row.cat || null,
    createdAt: asIso(row.created_at)
  };
}

async function ensureSchema(sql) {
  if (!schemaPromise) {
    schemaPromise = (async function () {
      await sql`CREATE TABLE IF NOT EXISTS workouts (
        id TEXT PRIMARY KEY,
        workout_date DATE NOT NULL UNIQUE,
        day_type TEXT NOT NULL,
        exercises JSONB NOT NULL,
        duration_sec INTEGER NOT NULL CHECK (duration_sec >= 0 AND duration_sec <= 86400),
        rating TEXT CHECK (rating IS NULL OR rating IN ('easy', 'solid', 'brutal')),
        time_zone TEXT NOT NULL DEFAULT 'America/Denver',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS workout_adds (
        id TEXT PRIMARY KEY,
        workout_date DATE NOT NULL,
        name TEXT NOT NULL,
        slot INTEGER,
        cat TEXT,
        time_zone TEXT NOT NULL DEFAULT 'America/Denver',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS workout_adds_date_idx ON workout_adds (workout_date)`;
    })().catch(function (err) { schemaPromise = null; throw err; });
  }
  return schemaPromise;
}

export function createNeonStore() {
  return {
    async ready() { await ensureSchema(db()); },
    async saveWorkout(row) {
      const sql = db();
      await ensureSchema(sql);
      const found = await sql`SELECT id, workout_date, day_type, exercises, duration_sec, rating, time_zone, created_at, updated_at
        FROM workouts WHERE workout_date = ${row.date}`;
      const prev = mapWorkout(found[0]);
      const merged = mergeWorkout(prev, row);
      const id = (prev && prev.id) || merged.id || ("w:" + row.date);
      const exercises = JSON.stringify(merged.exercises || []);
      await sql`INSERT INTO workouts (id, workout_date, day_type, exercises, duration_sec, rating, time_zone)
        VALUES (${id}, ${row.date}, ${merged.dayType}, ${exercises}::jsonb, ${merged.durationSec}, ${merged.rating}, 'America/Denver')
        ON CONFLICT (workout_date) DO UPDATE SET
          day_type = EXCLUDED.day_type,
          exercises = EXCLUDED.exercises,
          duration_sec = EXCLUDED.duration_sec,
          rating = EXCLUDED.rating,
          time_zone = EXCLUDED.time_zone,
          updated_at = now()`;
      const again = await sql`SELECT id, workout_date, day_type, exercises, duration_sec, rating, time_zone, created_at, updated_at
        FROM workouts WHERE workout_date = ${row.date}`;
      return mapWorkout(again[0]);
    },
    async saveAdd(add) {
      const sql = db();
      await ensureSchema(sql);
      await sql`INSERT INTO workout_adds (id, workout_date, name, slot, cat, time_zone)
        VALUES (${add.id}, ${add.date}, ${add.name}, ${add.slot}, ${add.cat}, 'America/Denver')
        ON CONFLICT (id) DO NOTHING`;
      const rows = await sql`SELECT id, workout_date, name, slot, cat, created_at FROM workout_adds WHERE id = ${add.id}`;
      return mapAdd(rows[0]);
    },
    async list(from, to) {
      const sql = db();
      await ensureSchema(sql);
      const workouts = await sql`SELECT id, workout_date, day_type, exercises, duration_sec, rating, time_zone, created_at, updated_at
        FROM workouts
        WHERE workout_date >= ${from} AND workout_date <= ${to}
        ORDER BY workout_date DESC
        LIMIT 1000`;
      const adds = await sql`SELECT id, workout_date, name, slot, cat, created_at
        FROM workout_adds
        WHERE workout_date >= ${from} AND workout_date <= ${to}
        ORDER BY created_at ASC
        LIMIT 2000`;
      return { workouts: workouts.map(mapWorkout), adds: adds.map(mapAdd) };
    }
  };
}
