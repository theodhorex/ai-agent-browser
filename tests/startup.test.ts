import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoURL } from '../src/common.ts';

function isolated(args: string[], input = '') {
  const dir = mkdtempSync(join(tmpdir(), 'lintas-repro-'));
  writeFileSync(join(dir, 'input'), input);
  const fd = openSync(join(dir, 'input'), 'r');
  try {
    const r = spawnSync('./lintas', args, {
      stdio: [fd, 'pipe', 'pipe'],
      timeout: 10000,
      encoding: 'utf8',
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        LINTAS_RUNTIME: dir,
        PLAYWRIGHT_BROWSERS_PATH: join(dir, 'missing'),
      },
    });
    assert.ifError(r.error);
    return r;
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
}
test('kegagalan Chromium tetap menyediakan pembaca terminal yang dapat mengikuti tautan', () => {
  const r = isolated(['start'], 'open ' + demoURL + 'aturan\nfollow 1\nquit\n');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /Chromium/);
  assert.match(r.stdout, /LINTAS_READY reader/);
  assert.match(r.stdout, /12 Mei 2027/);
  assert.match(r.stdout, /Rute Teduh/);
});
test('read mandiri dapat dipakai tanpa membuka layanan dan tetap menolak alamat lokal', () => {
  const page = isolated(['read', demoURL + 'aturan']);
  assert.equal(page.status, 0, page.stdout);
  assert.equal(JSON.parse(page.stdout).url, demoURL + 'aturan');
  const denied = isolated(['read', 'https://127.0.0.1/']);
  assert.equal(denied.status, 1);
  assert.equal(JSON.parse(denied.stdout).code, 'DENIED');
});

test('pembaca dan Chromium memakai URL final yang divalidasi pada setiap pengalihan', async () => {
  const { loadDocument } = await import('../src/reader.ts');
  const calls: string[] = [];
  const signal = new AbortController().signal;
  const doc = await loadDocument(demoURL + 'lama', signal, async (url: string) => {
    calls.push(url);
    if (calls.length === 1)
      return { status: 301, url, location: '/aturan', type: 'text/plain', body: Buffer.alloc(0) };
    return { status: 200, url, type: 'text/html', body: Buffer.from('<h1>Contoh</h1>') };
  });
  assert.equal(doc.url, demoURL + 'aturan');
  assert.deepEqual(calls, [demoURL + 'lama', demoURL + 'aturan']);
  let count = 0;
  await assert.rejects(
    loadDocument(demoURL, signal, async (url: string) => {
      count++;
      return {
        status: 302,
        url,
        type: 'text/plain',
        body: Buffer.alloc(0),
        location: 'https://127.0.0.1/',
      };
    }),
    { code: 'DENIED' },
  );
  assert.equal(count, 1);
});

test('dua klien MCP tetap dapat bekerja ketika panel tidak dapat dimulai', async () => {
  const { startFixture } = await import('../scripts/fixture.ts');
  const f = await startFixture('fallback');
  try {
    const info = spawnSync(f.command, ['status'], {
      env: f.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 3000,
    });
    assert.deepEqual(JSON.parse(info.stdout), { ok: true, mode: 'reader' });
    const a = await f.peer('A'),
      b = await f.peer('B');
    const [first, second] = await Promise.all([
      a.call('session_open', { task: 'aturan' }),
      b.call('session_open', { task: 'galeri' }),
    ]);
    assert.equal(first.desktop, false);
    assert.equal(
      (await a.call('page_open', { id: first.id, url: demoURL + 'aturan' })).code,
      'NO_BROWSER',
    );
    const [one, two] = await Promise.all([
      a.call('page_read', { id: first.id, url: demoURL + 'aturan' }),
      b.call('page_read', { id: second.id, url: demoURL + 'galeri' }),
    ]);
    assert.match(String(one.text), /2–4 orang/);
    assert.match(String(two.text), /Pasar Sisa/);
  } finally {
    await f.end();
  }
});
