import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Controller, type Desktop } from '../src/controller.ts';
import { demoURL } from '../src/common.ts';
import {
  checked,
  extract,
  pickPublicDestination,
  publicAddress,
  read,
  type Reading,
} from '../src/reader.ts';
import { demo } from '../scripts/demo.ts';
import { startFixture } from '../scripts/fixture.ts';

function peer(c: Controller, owner = randomUUID()) {
  return (tool: string, args: object = {}) =>
    c.call({ tool, args, owner, label: 'Agen', expires: Date.now() + 30000 });
}
const url = demoURL + 'aturan';
const sample = () => read(url, new AbortController().signal);

test('dua proses MCP menggunakan satu layanan, bukti tetap terpisah', { timeout: 15000 }, async () => {
  await demo(() => {});
});
test('satu layanan per direktori, hanya pemilik yang dapat mengakses, koneksi lepas dibersihkan', async () => {
  const f = await startFixture();
  try {
    const second = spawnSync(f.command, ['reader'], {
      env: f.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 2000,
    });
    assert.equal(second.status, 73);
    assert.equal(statSync(f.env.LINTAS_RUNTIME).mode & 0o777, 0o700);
    const p = await f.peer('Codex');
    assert.equal((await p.call('session_open', { task: 'A' })).ok, true);
    await p.client.close();
    for (let i = 0; i < 20; i++) {
      const sessions = await f.admin('list');
      if (Array.isArray(sessions) && !sessions.length) break;
      await delay(50);
    }
    assert.deepEqual(await f.admin('list'), []);
    assert.deepEqual(readdirSync(f.env.LINTAS_RUNTIME).sort(), ['lock', 'ready']);
  } finally {
    await f.end();
  }
});
test('CLI baca halaman dan lepas sesi', async () => {
  const f = await startFixture();
  try {
    const r = spawnSync(f.command, ['read', url], {
      env: f.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 4000,
      encoding: 'utf8',
    });
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).title, 'Aturan · Reka Kota');
    assert.deepEqual(await f.admin('list'), []);
  } finally {
    await f.end();
  }
});
test('dua agen dengan nama yang sama tidak dapat saling menggantikan', async () => {
  const c = new Controller(),
    a = peer(c),
    b = peer(c),
    d = peer(c);
  const one = await a('session_open', { task: 'A' });
  assert.equal((await a('session_open', { task: 'B' })).code, 'BUSY');
  const two = await b('session_open', { task: 'A' });
  assert.equal((await d('session_open', { task: 'C' })).code, 'BUSY');
  for (const tool of ['session_close', 'session_status', 'session_pause', 'evidence_export']) {
    assert.equal((await a(tool, { id: two.id })).code, 'DENIED');
  }
  assert.equal((await a('session_status', { id: one.id })).state, 'agent');
  assert.equal((await a('page_open', { id: one.id, url })).code, 'NO_BROWSER');
  assert.equal((await b('session_pause', { id: two.id })).state, 'human');
  assert.equal((await b('session_close', { id: two.id })).code, 'NEEDS_USER');
  assert.equal((await b('resume', { id: two.id })).code, 'INVALID');
  await c.expire(Infinity);
  assert.deepEqual(c.list(), []);
});
test('sakelar agen menutup sesi berjalan dan menolak permintaan baru', async () => {
  const events: string[] = [],
    changes: boolean[] = [];
  const desk: Desktop = {
    async open() {
      throw Error('tidak dipakai');
    },
    async observe() {
      throw Error('tidak dipakai');
    },
    async show() {},
    async close(id) {
      events.push('close ' + id);
    },
  };
  const c = new Controller(desk, undefined, (enabled) => {
    changes.push(enabled);
  });
  const a = peer(c);
  const { id } = await a('session_open', { task: 'A' });
  await c.setEnabled(false);
  assert.equal(c.enabled, false);
  assert.deepEqual(c.list(), []);
  assert.deepEqual(events, ['close ' + id]);
  assert.deepEqual(changes, [false]);
  assert.equal((await a('session_open', { task: 'B' })).code, 'DISABLED');
  assert.equal((await a('session_status', { id })).code, 'DISABLED');
  await c.setEnabled(true, false);
  assert.equal(c.enabled, true);
  assert.deepEqual(changes, [false]);
  assert.equal((await a('session_open', { task: 'C' })).ok, true);
});
test('pengambilalihan saat permintaan berjalan membuang hasil yang belum dikirim', async () => {
  let finish!: (r: Reading) => void;
  const c = new Controller(
    undefined,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const send = peer(c),
    { id } = await send('session_open', { task: 'Tunda' });
  const work = send('page_read', { id, url });
  assert.equal((await send('page_read', { id, url })).code, 'BUSY');
  await c.control(String(id), 'take');
  await assert.rejects(c.control(String(id), 'resume'), { code: 'BUSY' });
  finish(await sample());
  assert.equal((await work).code, 'INTERRUPTED');
  await c.control(String(id), 'resume');
  assert.deepEqual((await send('evidence_export', { id })).sources, []);
});
test('validasi sebelum navigasi, revisi halaman dan penutupan konteks', async () => {
  const reading: Reading = { ...(await sample()), mode: 'chromium' };
  const events: string[] = [];
  const desk: Desktop = {
    async open(id) {
      events.push('open ' + id);
      return reading;
    },
    async observe() {
      return { ...reading, links: [] };
    },
    async show(id) {
      events.push('show ' + id);
    },
    async close(id) {
      events.push('close ' + id);
    },
  };
  const c = new Controller(desk),
    a = peer(c),
    { id } = await a('session_open', { task: 'Uji' });
  assert.equal((await a('page_open', { id, url: 'file:///tmp/a' })).code, 'DENIED');
  const view = await a('page_open', { id, url });
  assert.equal((await a('page_follow', { id, revision: view.revision, link: 1 })).code, 'STALE_PAGE');
  await a('session_pause', { id });
  await c.control(String(id), 'resume');
  await a('session_close', { id });
  assert.deepEqual(events, ['open ' + id, 'show ' + id, 'close ' + id]);
});
test('hanya URL HTTPS pada daftar izin, termasuk tautan relatif', () => {
  for (const raw of [
    '//example.org',
    '//demo.lintas.invalid:999/',
    'file:///x',
    'https://example.com',
    'http://ethglobal.com',
    'https://user@devpost.com/',
    'https://devpost.com/?x=1',
    'https://ethglobal.com.evil.invalid',
    'https://127.0.0.1',
    'https://[::1]/',
    'javascript:alert(1)',
    'data:text/html,hi',
  ])
    assert.throws(() => checked(raw, url), { code: 'DENIED' });
  assert.equal(checked('/galeri#foo', url).href, demoURL + 'galeri');
});
test('tolak jaringan lokal dan rentang khusus', () => {
  for (const ip of [
    '0.0.0.0',
    '127.0.0.1',
    '169.254.169.254',
    '10.0.0.3',
    '100.64.1.3',
    '172.17.1.2',
    '192.168.1.1',
    '198.18.1.1',
    '::1',
    '::ffff:127.0.0.1',
    '2001:db8::1',
    'fe80::1',
    'fc00::1',
    'bad',
  ])
    assert.equal(publicAddress(ip), false, ip);
  for (const ip of ['1.1.1.1', '2606:4700:4700::1111']) assert.equal(publicAddress(ip), true);
});
test('DNS campuran hanya memilih alamat publik yang tervalidasi', () => {
  assert.deepEqual(
    pickPublicDestination([
      { address: 'fd00:aa:bb:2040::681a:96', family: 6 },
      { address: '104.26.0.150', family: 4 },
      { address: '2606:4700:20::681a:96', family: 6 },
    ]),
    { address: '104.26.0.150', family: 4 },
  );
  assert.deepEqual(
    pickPublicDestination([
      { address: '10.0.0.3', family: 4 },
      { address: '2606:4700:20::681a:96', family: 6 },
    ]),
    { address: '2606:4700:20::681a:96', family: 6 },
  );
  assert.throws(
    () =>
      pickPublicDestination([
        { address: '127.0.0.1', family: 4 },
        { address: 'fd00::1', family: 6 },
      ]),
    { code: 'DENIED' },
  );
  assert.throws(() => pickPublicDestination([]), { code: 'DENIED' });
  assert.throws(
    () => pickPublicDestination([{ address: '104.26.0.150', family: 6 }]),
    { code: 'DENIED' },
  );
});
test('parser inert membuang formulir, skrip dan tautan di luar izin', () => {
  const v = extract(
    '<title>Judul</title><p>Publik</p><script>no()</script><form><textarea>privat</textarea></form><span hidden>privat</span><a href="/galeri">Baca</a><a href="file:///etc">Luar</a>',
    url,
  );
  assert.equal(v.title, 'Judul');
  assert.equal(v.text, 'Publik Baca Luar');
  assert(v.partial);
  assert.deepEqual(v.links, [{ label: 'Baca', url: demoURL + 'galeri' }]);
  const long = extract('a'.repeat(6400), url);
  assert.equal(long.text.length, 6000);
  assert(long.partial);
});
test('tidak menyimpan hasil gagal atau menjalankan ulang permintaan lama', async () => {
  const c = new Controller(),
    a = peer(c);
  const req = {
    owner: randomUUID(),
    label: 'Agen',
    expires: Date.now() - 1,
    tool: 'session_open',
    args: { task: 'A' },
  };
  assert.equal((await c.call(req)).code, 'TIMEOUT');
  assert.equal(c.list().length, 0);
  const { id } = await a('session_open', { task: 'A' });
  assert.equal((await a('page_read', { id, url: demoURL + 'kosong' })).code, 'NOT_FOUND');
  assert.deepEqual((await a('evidence_export', { id })).sources, []);
  await a('page_read', { id, url });
  await a('page_read', { id, url });
  const facts = (await a('evidence_export', { id })).sources as { url: string; observed_at: string }[];
  assert.equal(facts.length, 1);
  assert.equal(facts[0].url, url);
  assert(!isNaN(Date.parse(facts[0].observed_at)));
});

test('klien tidak mewarisi izin sesi lama setelah layanan dihidupkan kembali', async () => {
  const f = await startFixture();
  try {
    const p = await f.peer('Klien A');
    const initial = await p.call('session_open', { task: 'Sebelum mulai ulang' });
    assert(initial.ok);
    const { once } = await import('node:events');
    const { spawn } = await import('node:child_process');
    const exit = once(f.service, 'exit');
    f.service.stdin.end('quit\n');
    await exit;
    const replacement = spawn(f.command, ['reader'], { env: f.env, stdio: ['pipe', 'pipe', 'inherit'] });
    try {
      await once(replacement.stdout, 'data', { signal: AbortSignal.timeout(3500) });
      assert.equal((await p.call('page_read', { id: initial.id, url })).code, 'RESTARTED');
      const other = await p.call('session_open', { task: 'Sesi baru' });
      assert(other.ok);
      assert.notEqual(initial.id, other.id);
      assert.equal((await p.call('session_status', { id: initial.id })).code, 'DENIED');
      await p.call('session_close', { id: other.id });
    } finally {
      const exited = once(replacement, 'exit');
      replacement.stdin.end('quit\n');
      await exited;
    }
  } finally {
    await f.end();
  }
});
