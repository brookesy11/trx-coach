-- TRX Coach workout log. Safe to run more than once.
-- The API also applies this on startup (CREATE TABLE IF NOT EXISTS).
-- Dates are America/Denver calendar days (YYYY-MM-DD), not UTC timestamps.

CREATE TABLE IF NOT EXISTS workouts (
  id TEXT PRIMARY KEY,
  workout_date DATE NOT NULL UNIQUE,
  day_type TEXT NOT NULL,
  exercises JSONB NOT NULL,
  duration_sec INTEGER NOT NULL CHECK (duration_sec >= 0 AND duration_sec <= 86400),
  rating TEXT CHECK (rating IS NULL OR rating IN ('easy', 'solid', 'brutal')),
  time_zone TEXT NOT NULL DEFAULT 'America/Denver',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workout_adds (
  id TEXT PRIMARY KEY,
  workout_date DATE NOT NULL,
  name TEXT NOT NULL,
  slot INTEGER,
  cat TEXT,
  time_zone TEXT NOT NULL DEFAULT 'America/Denver',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workout_adds_date_idx ON workout_adds (workout_date);
