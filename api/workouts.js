import { handle } from "./lib/handle.js";
import { createNeonStore } from "./lib/neon-store.js";

let store;
function getStore() {
  if (!store) store = createNeonStore();
  return store;
}

function run(request) {
  return handle(request, { store: getStore(), env: process.env });
}

export function GET(request) { return run(request); }
export function POST(request) { return run(request); }
export function OPTIONS(request) { return run(request); }
