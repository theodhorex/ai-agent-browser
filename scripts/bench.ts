// Deliberately small, offline transport + parser benchmark. No browser or model.
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { startFixture } from './fixture.ts';
import { demoURL } from '../src/common.ts';

function measure(roots: number[]) {
  // PSS counts shared mappings proportionally. Sample outside timed sections.
  const pids = new Set(roots);
  let kib = 0;
  for (const pid of pids) {
    const prefix = '/proc/' + pid;
    const children = readFileSync(prefix + '/task/' + pid + '/children', 'utf8').trim();
    if (children) for (const c of children.split(/\s+/)) pids.add(Number(c));
    const value = readFileSync(prefix + '/smaps_rollup', 'utf8').match(/^Pss:\s+(\d+)/m)?.[1];
    if (!value) throw Error('PSS tidak tersedia');
    kib += Number(value);
  }
  return Math.round((kib / 1024) * 10) / 10;
}
const f = await startFixture();
try {
  const peers = await Promise.all(['A', 'B'].map((label) => f.peer(label)));
  const sessions = await Promise.all(peers.map((p) => p.call('session_open', { task: 'Uji lokal' })));
  for (const s of sessions) assert(s.ok);
  const pids = [f.service.pid!, ...peers.map((p) => p.pid)];
  const rounds = [];
  async function pair(n: number) {
    await Promise.all(
      peers.map(async (p, i) => {
        const rules = (i + n) % 2 === 0;
        const url = demoURL + (rules ? 'aturan' : 'galeri');
        const r = await p.call('page_read', { id: sessions[i].id, url });
        assert.equal(r.url, url);
        assert.match(String(r.text), rules ? /12 Mei 2027 pukul 18.00 WIB/ : /Rute Teduh/);
      }),
    );
  }
  await pair(0);
  for (let j = 0; j < 5; j++) {
    const start = performance.now();
    for (let i = 0; i < 15; i++) await pair(i);
    rounds.push({ ms: Math.round((performance.now() - start) * 10) / 10, pssAfterMiB: measure(pids) });
  }
  const median = (a: number[]) => a.sort((l, r) => l - r)[2];
  console.log(
    JSON.stringify(
      {
        mode: 'HTML lokal · 2 klien MCP · 2 halaman fiktif berulang · 30 pembacaan per putaran',
        time: new Date().toISOString(),
        node: process.version,
        readingsVerified: 150,
        medianMs: median(rounds.map((r) => r.ms)),
        medianPssAfterMiB: median(rounds.map((r) => r.pssAfterMiB)),
        rounds,
      },
      null,
      2,
    ),
  );
} finally {
  await f.end();
}
