/* Queues workout and "add" writes until the phone has a device key and the API accepts them.
   The ntfy ping queue is separate and is not touched here. */
(function (root) {
  "use strict";

  var QK = "trx:syncq";
  var PK = "trx:syncpark";
  var AK = "trx:adds";
  var BASE = "trx:apiBase";
  var KEY = "trx:deviceKey";

  function create(opts) {
    var storage = opts.storage;
    var fetchFn = opts.fetch || (typeof fetch !== "undefined" ? fetch : null);
    var flushing = false;
    var lastError = "";

    function read(k, dflt) {
      try {
        var v = storage.getItem(k);
        if (v == null || v === "") return dflt;
        return JSON.parse(v);
      } catch (e) { return dflt; }
    }
    function write(k, v) { storage.setItem(k, JSON.stringify(v)); }
    function uid() { return Math.random().toString(36).slice(2, 8) + Date.now().toString(36); }
    function merge(prev, next) {
      var fn = root.TRXMerge && root.TRXMerge.mergeWorkout;
      if (!fn) return next;
      var row = fn(prev, next);
      row.kind = "workout";
      if (next.partial && prev && prev.partial) row.partial = true;
      else if (next.partial && !(prev && prev.exercises && prev.exercises.length)) row.partial = true;
      else row.partial = false;
      return row;
    }

    function normalizeBase(raw) {
      var s = String(raw || "").trim().replace(/\/+$/, "");
      s = s.replace(/\/api\/workouts$/i, "");
      if (!s) return "";
      var u;
      try { u = new URL(s); } catch (e) { return null; }
      if (u.username || u.password || u.search || u.hash) return null;
      if (u.protocol === "https:") return u.origin;
      if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return u.origin;
      return null;
    }
    function normalizeKey(raw) {
      var s = String(raw || "").trim();
      if (s.length < 16 || s.length > 200 || /\s/.test(s)) return null;
      return s;
    }
    function config() {
      var base = read(BASE, "");
      var key = read(KEY, "");
      if (typeof base !== "string") base = "";
      if (typeof key !== "string") key = "";
      return { apiBase: base, paired: !!(base && key) };
    }
    function setConfig(baseRaw, keyRaw) {
      var base = normalizeBase(baseRaw);
      if (base == null || base === "") return "Enter the log address, starting with https://";
      var typed = String(keyRaw || "").trim();
      var key = typed ? normalizeKey(typed) : read(KEY, "");
      if (typeof key !== "string") key = "";
      if (!typed && key) {
        /* keep the key already on this phone */
      } else if (!key) return "Paste the device key (at least 16 characters).";
      write(BASE, base);
      write(KEY, key);
      lastError = "";
      return "";
    }
    function clearKey() { try { storage.removeItem(KEY); } catch (e) {} }

    function endpoint() {
      var base = read(BASE, "");
      var key = read(KEY, "");
      if (typeof base !== "string" || typeof key !== "string" || !base || !key) return null;
      return { base: base.replace(/\/+$/, ""), key: key };
    }

    function queueWorkout(payload) {
      if (!payload || !payload.date) return;
      var body = {
        kind: "workout",
        date: payload.date,
        timeZone: "America/Denver",
        dayType: payload.dayType,
        exercises: payload.exercises || [],
        durationSec: payload.durationSec || 0,
        rating: payload.rating || null,
        partial: !!payload.partial
      };
      var q = read(QK, []);
      if (!Array.isArray(q)) q = [];
      var id = "w:" + body.date;
      var idx = -1;
      for (var i = 0; i < q.length; i++) if (q[i] && q[i].id === id) idx = i;
      if (idx >= 0) body = merge(q[idx].payload, body);
      body.kind = "workout";
      var item = { id: id, nonce: uid(), kind: "workout", payload: body, attempts: 0 };
      if (idx >= 0) q[idx] = item; else q.push(item);
      write(QK, q);
      flush();
    }

    function queueAdd(payload) {
      if (!payload || !payload.date || !payload.name) return "";
      var id = payload.id || ("a-" + uid());
      var body = {
        kind: "add",
        id: id,
        date: payload.date,
        timeZone: "America/Denver",
        name: payload.name,
        slot: payload.slot,
        cat: payload.cat || null
      };
      var adds = read(AK, []);
      if (!Array.isArray(adds)) adds = [];
      if (!adds.some(function (a) { return a && a.id === id; })) {
        adds.push({ id: id, date: body.date, name: body.name, slot: body.slot, cat: body.cat });
        if (adds.length > 200) adds = adds.slice(-200);
        write(AK, adds);
      }
      var q = read(QK, []);
      if (!Array.isArray(q)) q = [];
      q.push({ id: id, nonce: uid(), kind: "add", payload: body, attempts: 0 });
      write(QK, q);
      flush();
      return id;
    }

    function removeNonce(nonce) {
      var q = read(QK, []);
      if (!Array.isArray(q)) q = [];
      var next = q.filter(function (item) { return item && item.nonce !== nonce; });
      write(QK, next);
      return next;
    }
    function bumpAttempt(nonce) {
      var q = read(QK, []);
      if (!Array.isArray(q)) return;
      var idx = -1;
      for (var i = 0; i < q.length; i++) if (q[i] && q[i].nonce === nonce) idx = i;
      if (idx < 0) return;
      q[idx].attempts = (q[idx].attempts || 0) + 1;
      if (q[idx].attempts >= 5) {
        var park = read(PK, []);
        if (!Array.isArray(park)) park = [];
        park.push(q[idx]);
        write(PK, park);
        q.splice(idx, 1);
        write(QK, q);
        flushing = false;
        flush();
        return;
      }
      write(QK, q);
    }
    function retryParked() {
      var park = read(PK, []);
      if (!Array.isArray(park) || !park.length) return;
      var q = read(QK, []);
      if (!Array.isArray(q)) q = [];
      park.forEach(function (item) { if (item) { item.attempts = 0; item.nonce = uid(); q.push(item); } });
      write(PK, []);
      write(QK, q);
    }

    function wake() { lastError = ""; flush(); }
    function flush() {
      if (flushing || !fetchFn) return;
      if (lastError === "unauthorized") return;
      var cfg = endpoint();
      if (!cfg) return;
      var q = read(QK, []);
      if (!Array.isArray(q) || !q.length) return;
      flushing = true;
      var item = q[0];
      var nonce = item.nonce;
      fetchFn(cfg.base + "/api/workouts", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + cfg.key },
        body: JSON.stringify(item.payload)
      }).then(function (res) {
        flushing = false;
        if (!res) { lastError = "offline"; return; }
        if (res.status === 401 || res.status === 403) { lastError = "unauthorized"; return; }
        if (res.ok) { lastError = ""; removeNonce(nonce); flush(); return; }
        if (res.status >= 400 && res.status < 500) { lastError = "rejected"; bumpAttempt(nonce); return; }
        lastError = "server";
      }).catch(function () { flushing = false; lastError = "offline"; });
    }

    function history() {
      var cfg = endpoint();
      if (!cfg) return Promise.resolve({ error: "unpaired", workouts: null, adds: null });
      return fetchFn(cfg.base + "/api/workouts", {
        headers: { "Authorization": "Bearer " + cfg.key }
      }).then(function (res) {
        if (res.status === 401 || res.status === 403) return { error: "unauthorized", workouts: null, adds: null };
        if (!res.ok) return { error: "server", workouts: null, adds: null };
        return res.json().then(function (data) {
          return { error: "", workouts: data.workouts || [], adds: data.adds || [] };
        });
      }).catch(function () { return { error: "offline", workouts: null, adds: null }; });
    }

    return {
      config: config,
      setConfig: setConfig,
      clearKey: clearKey,
      queueWorkout: queueWorkout,
      queueAdd: queueAdd,
      flush: flush,
      wake: wake,
      retryParked: retryParked,
      history: history,
      pendingCount: function () { var q = read(QK, []); return Array.isArray(q) ? q.length : 0; },
      parkedCount: function () { var q = read(PK, []); return Array.isArray(q) ? q.length : 0; },
      lastError: function () { return lastError; },
      ratingName: ratingName
    };
  }

  function ratingName(r) {
    if (r == null || r === "" || r === 0 || r === "0") return null;
    var k = typeof r === "string" ? r.toLowerCase() : r;
    if (k === 1 || k === "1" || k === "easy") return "easy";
    if (k === 2 || k === "2" || k === "solid" || k === "right") return "solid";
    if (k === 3 || k === "3" || k === "brutal" || k === "hard") return "brutal";
    return null;
  }

  root.TRXSync = { create: create, ratingName: ratingName };
})(typeof globalThis !== "undefined" ? globalThis : this);
