import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read } from '../src/reader.ts';
import { launch, Workspace } from '../src/desktop.ts';

const liveURL = 'https://ethglobal.com/showcase';

test('halaman publik ETHGlobal terbaca lewat jalur HTML', { timeout: 45000 }, async () => {
  const r = await read(liveURL, AbortSignal.timeout(25000));
  assert.match(r.title, /ETHGlobal/);
  assert.ok(r.text.length > 200);
  assert.ok(r.links.length > 0);
  assert.equal(r.url, liveURL);
});

test(
  'halaman publik ETHGlobal terbuka di Chromium dan teksnya dapat diamati',
  { timeout: 60000 },
  async () => {
    const browser = await launch(true);
    try {
      const ws = new Workspace(browser);
      const r = await ws.open('live', liveURL, AbortSignal.timeout(25000));
      assert.match(r.title, /ETHGlobal/);
      assert.equal(r.mode, 'chromium');
      assert.ok(r.text.length > 200);
      assert.ok(r.links.length > 0);
      await ws.close('live');
    } finally {
      await browser.close();
    }
  },
);
