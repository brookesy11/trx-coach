/* Read the workout log. The device key stays in the environment, never in this file.
   DEVICE_KEY=... TRX_API_BASE=https://your-project.vercel.app node scripts/read-workouts.mjs 2026-11-01 2026-12-31
*/
const base = (process.env.TRX_API_BASE || "").replace(/\/+$/, "");
const key = process.env.DEVICE_KEY || "";
const from = process.argv[2] || "";
const to = process.argv[3] || "";

if (!base || !key) {
  console.error("Set TRX_API_BASE and DEVICE_KEY in the environment.");
  process.exit(1);
}

const url = new URL(base + "/api/workouts");
if (from) url.searchParams.set("from", from);
if (to) url.searchParams.set("to", to);

const res = await fetch(url, { headers: { Authorization: "Bearer " + key } });
const text = await res.text();
if (!res.ok) {
  console.error("Log request failed (" + res.status + ").");
  process.exit(1);
}
process.stdout.write(text.endsWith("\n") ? text : text + "\n");
