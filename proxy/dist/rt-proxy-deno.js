// server/src/rt/decode.ts
var td = new TextDecoder();
var Reader = class _Reader {
  constructor(buf, start = 0, end = buf.length) {
    this.buf = buf;
    this.end = end;
    this.pos = start;
  }
  pos;
  more() {
    return this.pos < this.end;
  }
  /** Varint als [lo, hi] (je 32 Bit, ohne Vorzeichen) */
  varint() {
    let lo = 0;
    let hi = 0;
    let shift = 0;
    let b;
    do {
      if (this.pos >= this.end) throw new Error("Feed abgeschnitten");
      b = this.buf[this.pos++];
      if (shift < 28) lo |= (b & 127) << shift;
      else if (shift === 28) {
        lo |= (b & 15) << 28;
        hi |= (b & 127) >> 4;
      } else hi |= (b & 127) << shift - 32;
      shift += 7;
    } while (b & 128);
    return [lo >>> 0, hi >>> 0];
  }
  uint() {
    const [lo, hi] = this.varint();
    return hi * 4294967296 + lo;
  }
  int32() {
    return this.varint()[0] | 0;
  }
  int64() {
    const [lo, hi] = this.varint();
    return (hi | 0) * 4294967296 + lo;
  }
  tag() {
    const t = this.uint();
    return [Math.floor(t / 8), t & 7];
  }
  bytes() {
    const len = this.uint();
    const s = this.pos;
    this.pos += len;
    if (this.pos > this.end) throw new Error("Feed abgeschnitten");
    return [s, this.pos];
  }
  string() {
    const [s, e] = this.bytes();
    return td.decode(this.buf.subarray(s, e));
  }
  sub() {
    const [s, e] = this.bytes();
    return new _Reader(this.buf, s, e);
  }
  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.bytes();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`Unbekannter Protobuf-Typ ${wire}`);
  }
};
function readTripDesc(r) {
  const d = { tripId: "", startDate: "", rel: 0 };
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) d.tripId = r.string();
    else if (f === 3 && w === 2) d.startDate = r.string();
    else if (f === 4 && w === 0) d.rel = r.uint();
    else r.skip(w);
  }
  return d;
}
function peekTripId(r) {
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const t = r.sub();
      while (t.more()) {
        const [g, x] = t.tag();
        if (g === 1 && x === 2) return t.string();
        t.skip(x);
      }
      return null;
    }
    r.skip(w);
  }
  return null;
}
function readTranslated(r) {
  let first = "";
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const t = r.sub();
      let text = "";
      let lang = "";
      while (t.more()) {
        const [g, x] = t.tag();
        if (g === 1 && x === 2) text = t.string();
        else if (g === 2 && x === 2) lang = t.string();
        else t.skip(x);
      }
      if (!first || lang.startsWith("de")) first = text;
    } else r.skip(w);
  }
  return first.trim();
}
function readAlert(r) {
  const a = { header: "", description: "", trips: [], start: null, end: null };
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const p = r.sub();
      while (p.more()) {
        const [g, x] = p.tag();
        if (g === 1 && x === 0) a.start = p.uint() * 1e3;
        else if (g === 2 && x === 0) a.end = p.uint() * 1e3;
        else p.skip(x);
      }
    } else if (f === 5 && w === 2) {
      const s = r.sub();
      while (s.more()) {
        const [g, x] = s.tag();
        if (g === 4 && x === 2) a.trips.push(readTripDesc(s.sub()));
        else s.skip(x);
      }
    } else if (f === 10 && w === 2) a.header = readTranslated(r.sub());
    else if (f === 11 && w === 2) a.description = readTranslated(r.sub());
    else r.skip(w);
  }
  return a;
}
function filterFeed(buf, keep) {
  const parts = [];
  let size = 0;
  const r = new Reader(buf);
  while (r.more()) {
    const start = r.pos;
    const [f, w] = r.tag();
    if (f === 2 && w === 2) {
      const [s, end] = r.bytes();
      if (!entityMatches(buf, s, end, keep)) continue;
    } else r.skip(w);
    parts.push(buf.subarray(start, r.pos));
    size += r.pos - start;
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function entityMatches(buf, s, end, keep) {
  const e = new Reader(buf, s, end);
  while (e.more()) {
    const [g, x] = e.tag();
    if (g === 3 && x === 2) {
      const id = peekTripId(e.sub());
      return !!id && keep(id);
    }
    if (g === 5 && x === 2) return readAlert(e.sub()).trips.some((t) => keep(t.tripId));
    e.skip(x);
  }
  return false;
}

// proxy/src/worker.ts
var DEFAULT_RT = "https://realtime.gtfs.de/realtime-free.pb";
var FEED_TTL = 2e4;
var TRIPS_TTL = 6 * 36e5;
var feed = null;
var upstreamEtag = null;
var trips = null;
async function loadTrips(env2) {
  if (!env2.TRIPS_URL || env2.FILTER === "0") return null;
  if (trips && Date.now() - trips.at < TRIPS_TTL) return trips.set;
  try {
    const res = await fetch(env2.TRIPS_URL);
    if (!res.ok) return trips?.set ?? null;
    const set = new Set((await res.text()).split("\n").filter(Boolean));
    trips = { at: Date.now(), set };
    return set;
  } catch {
    return trips?.set ?? null;
  }
}
async function refresh(env2) {
  if (feed && Date.now() - feed.at < FEED_TTL) return;
  const headers = {
    "User-Agent": "DresdenLive-Proxy (privat, nicht-kommerziell)"
  };
  if (feed && upstreamEtag) headers["If-None-Match"] = upstreamEtag;
  const res = await fetch(env2.RT_URL || DEFAULT_RT, { headers });
  if (res.status === 304 && feed) {
    feed.at = Date.now();
    return;
  }
  if (!res.ok) throw new Error(`Quelle: HTTP ${res.status}`);
  const raw = new Uint8Array(await res.arrayBuffer());
  upstreamEtag = res.headers.get("ETag");
  const set = await loadTrips(env2);
  const body = set ? filterFeed(raw, (id) => set.has(id)) : raw;
  const etag = `"${(upstreamEtag ?? String(Date.now())).replace(/"/g, "")}${set ? "-f" : ""}"`;
  feed = { at: Date.now(), etag, body };
}
var worker_default = {
  async fetch(req, env2 = {}) {
    const cors = {
      "Access-Control-Allow-Origin": env2.ALLOW_ORIGIN || "*",
      "Access-Control-Allow-Headers": "If-None-Match",
      "Access-Control-Expose-Headers": "ETag"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "GET") return new Response("Nur GET", { status: 405, headers: cors });
    try {
      await refresh(env2);
    } catch (err) {
      if (!feed)
        return new Response(err instanceof Error ? err.message : "Fehler", {
          status: 502,
          headers: cors
        });
    }
    const f = feed;
    const headers = {
      ...cors,
      ETag: f.etag,
      "Cache-Control": "public, max-age=15",
      "Content-Type": "application/x-protobuf"
    };
    if (req.headers.get("If-None-Match") === f.etag)
      return new Response(null, { status: 304, headers });
    return new Response(f.body, { status: 200, headers });
  }
};

// proxy/src/deno.ts
var env = {
  RT_URL: Deno.env.get("RT_URL"),
  TRIPS_URL: Deno.env.get("TRIPS_URL"),
  FILTER: Deno.env.get("FILTER"),
  ALLOW_ORIGIN: Deno.env.get("ALLOW_ORIGIN")
};
Deno.serve((req) => worker_default.fetch(req, env));
