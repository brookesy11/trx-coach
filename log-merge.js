/* Merge two workout snapshots. Longer (or equal) finishes win. A partial
   backfill never erases exercises that a real finish already recorded.
   Loaded as a classic script in the phone app and as a module by the API. */
(function (root) {
  "use strict";

  function list(v) { return Array.isArray(v) ? v : []; }

  function mergeWorkout(existing, incoming) {
    if (!incoming) return existing || null;
    if (!existing) return copy(incoming);
    var incomingEx = list(incoming.exercises);
    var existingEx = list(existing.exercises);
    var incomingFull = !incoming.partial && incomingEx.length > 0;
    var existingFull = existingEx.length > 0;
    var takeNew = false;
    if (incoming.partial) takeNew = !existingFull && incomingEx.length > 0;
    else if (incomingFull && !existingFull) takeNew = true;
    else if (!incoming.partial && (incoming.durationSec || 0) >= (existing.durationSec || 0)) takeNew = true;
    return {
      id: existing.id || incoming.id || null,
      date: existing.date || incoming.date,
      timeZone: "America/Denver",
      dayType: takeNew ? (incoming.dayType || existing.dayType) : (existing.dayType || incoming.dayType),
      exercises: takeNew ? incomingEx : existingEx,
      durationSec: Math.max(existing.durationSec || 0, incoming.durationSec || 0),
      rating: incoming.rating || existing.rating || null
    };
  }

  function copy(row) {
    return {
      id: row.id || null,
      date: row.date,
      timeZone: "America/Denver",
      dayType: row.dayType,
      exercises: list(row.exercises),
      durationSec: row.durationSec || 0,
      rating: row.rating || null
    };
  }

  root.TRXMerge = { mergeWorkout: mergeWorkout };
})(typeof globalThis !== "undefined" ? globalThis : this);
