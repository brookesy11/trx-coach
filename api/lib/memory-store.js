import "../../log-merge.js";

const { mergeWorkout } = globalThis.TRXMerge;

function nowIso() { return new Date().toISOString(); }

function inRange(date, from, to) { return date >= from && date <= to; }

/* In-memory stand-in for tests and scripts/dev-api.mjs. Not used in production. */
export function createMemoryStore() {
  const workouts = new Map();
  const adds = new Map();

  return {
    async ready() {},
    async saveWorkout(row) {
      const prev = workouts.get(row.date) || null;
      const merged = mergeWorkout(prev, row);
      const stored = {
        id: merged.id || ("w:" + row.date),
        date: row.date,
        timeZone: "America/Denver",
        dayType: merged.dayType,
        exercises: merged.exercises,
        durationSec: merged.durationSec,
        rating: merged.rating,
        createdAt: prev ? prev.createdAt : nowIso(),
        updatedAt: nowIso()
      };
      workouts.set(row.date, stored);
      return stored;
    },
    async saveAdd(add) {
      if (!adds.has(add.id)) {
        adds.set(add.id, {
          id: add.id,
          date: add.date,
          timeZone: "America/Denver",
          name: add.name,
          slot: add.slot,
          cat: add.cat,
          createdAt: nowIso()
        });
      }
      return adds.get(add.id);
    },
    async list(from, to) {
      const workoutRows = [...workouts.values()].filter(function (w) { return inRange(w.date, from, to); });
      workoutRows.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
      const addRows = [...adds.values()].filter(function (a) { return inRange(a.date, from, to); });
      addRows.sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
      return { workouts: workoutRows.slice(0, 1000), adds: addRows.slice(0, 2000) };
    }
  };
}
