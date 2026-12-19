#!/usr/bin/env node
// Aufruf: node scripts/compare-vvo.mjs [http://localhost:8787]
// Benötigt einen laufenden Server. Nutzt die öffentliche VVO-WebAPI nur lesend und sparsam (5 Anfragen).
// Vergleicht Abfahrten von Dresden Live mit der VVO-WebAPI (Basis von dvb.de)
const BASE = process.argv[2] ?? 'http://localhost:8787';
const STOPS = [
  ['Postplatz', '33000037'],
  ['Hauptbahnhof', '33000028'],
  ['Albertplatz', '33000013'],
  ['Pirnaischer Platz', '33000005'],
  ['Straßburger Platz', '33000007'],
];
const meta = await (await fetch(`${BASE}/api/meta`)).json();
const lineName = new Map(meta.lines.map((l) => [l.id, l.name]));
const parse = (s) => Number(/Date\((\d+)/.exec(s)?.[1]);
let tot = 0,
  matched = 0,
  diffs = [];
for (const [name, vvoId] of STOPS) {
  const st = meta.stops.find((s) => s.name === name);
  const ours = await (
    await fetch(`${BASE}/api/stops/${encodeURIComponent(st.id)}/departures?limit=100`)
  ).json();
  const r = await fetch('https://webapi.vvo-online.de/dm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ stopid: vvoId, limit: 40, mot: ['Tram', 'CityBus'] }),
  });
  const vvo = await r.json();
  const now = Date.now(),
    horizon = now + 20 * 60e3;
  const vdeps = (vvo.Departures ?? [])
    .filter((d) => /^(\d{1,2}|98[ABC])$/.test(d.LineName))
    .map((d) => ({
      line: d.LineName,
      dir: d.Direction,
      sched: parse(d.ScheduledTime),
      real: parse(d.RealTime ?? d.ScheduledTime),
    }))
    .filter((d) => d.sched < horizon);
  const odeps = ours.departures.map((d) => ({
    line: lineName.get(d.lineId),
    dir: d.headsign,
    sched: d.scheduled,
    real: d.predicted ?? d.scheduled,
    rt: d.realtime,
  }));
  let m = 0;
  for (const v of vdeps) {
    const o = odeps.find((o) => o.line === v.line && Math.abs(o.sched - v.sched) <= 60e3);
    tot++;
    if (o) {
      m++;
      matched++;
      diffs.push((o.real - v.real) / 1000);
    } else
      console.log(
        `  fehlt bei uns: ${name} ${v.line} → ${v.dir} ${new Date(v.sched).toTimeString().slice(0, 5)}`,
      );
  }
  console.log(`${name}: VVO ${vdeps.length} Abfahrten (20 min), davon ${m} bei uns gefunden`);
}
diffs.sort((a, b) => Math.abs(a) - Math.abs(b));
const q = (p) => Math.abs(diffs[Math.floor(p * (diffs.length - 1))]);
console.log(
  `gesamt ${matched}/${tot}; |Abweichung Prognose| Median ${q(0.5)} s, 90% ${q(0.9)} s, max ${q(1)} s`,
);
