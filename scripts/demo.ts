import assert from 'node:assert/strict';
import { startFixture } from './fixture.ts';
import { demoURL, names } from '../src/common.ts';

export async function demo(log: (s: string) => void = console.log) {
  const fixture = await startFixture();
  try {
    const [a, b] = await Promise.all([fixture.peer('Klien A'), fixture.peer('Klien B')]);
    for (const p of [a, b]) assert.deepEqual(p.tools.sort(), [...names].sort());
    log('Dua klien MCP lewat stdio · ' + names.length + ' alat per klien · mode baca');
    const [one, two] = await Promise.all([
      a.call('session_open', { task: 'Cek aturan' }),
      b.call('session_open', { task: 'Cari pembanding' }),
    ]);
    assert(one.ok && two.ok && one.id !== two.id);
    const [first, second] = await Promise.all([
      a.call('page_read', { id: one.id, url: demoURL + 'aturan' }),
      b.call('page_read', { id: two.id, url: demoURL + 'galeri' }),
    ]);
    assert.match(String(first.text), /2–4 orang/);
    assert.match(String(second.text), /Pasar Sisa/);
    log('Data fiktif untuk pengujian');
    log('A · ' + first.text);
    log('B · ' + second.text);
    assert.equal((await a.call('evidence_export', { id: two.id })).code, 'DENIED');
    log('Akses silang ditolak.');
    assert.equal((await fixture.admin('take ' + one.id)).state, 'human');
    assert.equal(
      (await a.call('page_read', { id: one.id, url: demoURL + 'galeri' })).code,
      'NEEDS_USER',
    );
    const more = await b.call('page_follow', { id: two.id, revision: second.revision, link: 1 });
    assert.equal(more.url, first.url);
    log('Pengguna mengambil alih A. B tetap bisa mengikuti tautan.');
    assert.equal((await fixture.admin('resume ' + one.id)).state, 'agent');
    const stale = await a.call('page_follow', { id: one.id, revision: first.revision, link: 1 });
    assert.equal(stale.code, 'STALE_PAGE');
    const fresh = await a.call('page_read', { id: one.id, url: demoURL + 'aturan' });
    assert(fresh.ok);
    const exports = await b.call('evidence_export', { id: two.id });
    assert.equal((exports.sources as unknown[]).length, 2);
    log('A dilanjutkan. Tautan lama ditolak dan sumber baru bisa dibaca.');
    const closed = await Promise.all([
      a.call('session_close', { id: one.id }),
      b.call('session_close', { id: two.id }),
    ]);
    assert(closed.every((c) => c.ok));
    assert.deepEqual(await fixture.admin('list'), []);
    log('Lulus · Kedua sesi ditutup. Chromium dan akun asli tidak dipakai.');
  } finally {
    await fixture.end();
  }
}
if (import.meta.main) await demo();
