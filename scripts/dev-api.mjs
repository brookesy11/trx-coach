/* Local fake of POST/GET /api/workouts. Data lives in memory and disappears when this stops.
   The device key below is for this process only. It is not a production secret. */
import { createServer } from "node:http";
import { handle } from "../api/lib/handle.js";
import { createMemoryStore } from "../api/lib/memory-store.js";

const store = createMemoryStore();
const env = { DEVICE_KEY: "local-test-device-key" };
const port = Number(process.env.PORT || 8787);

const server = createServer(async function (req, res) {
  try {
    const host = req.headers.host || "127.0.0.1:" + port;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const headers = {};
    Object.keys(req.headers).forEach(function (k) {
      if (/^(host|connection|content-length|transfer-encoding|keep-alive|upgrade)$/i.test(k)) return;
      const v = req.headers[k];
      if (v != null) headers[k] = Array.isArray(v) ? v.join(", ") : v;
    });
    const init = { method: req.method, headers: headers };
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") init.body = body;
    const response = await handle(new Request("http://" + host + req.url, init), { store: store, env: env });
    res.statusCode = response.status;
    response.headers.forEach(function (value, key) { res.setHeader(key, value); });
    const out = Buffer.from(await response.arrayBuffer());
    res.end(out);
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: "dev api failed" }));
  }
});

server.listen(port, "127.0.0.1", function () {
  console.log("Fake workout log at http://127.0.0.1:" + port + "/api/workouts");
  console.log("Local device key: local-test-device-key");
});
