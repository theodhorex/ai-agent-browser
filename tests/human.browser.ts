import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserContext } from 'playwright-core';
import { launchProfile, Workspace } from '../src/desktop.ts';
import { Controller } from '../src/controller.ts';

async function startLocalSite() {
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/form') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><title>Formulir Lokal</title><h1>Masuk lokal</h1>' +
          '<form method="post" action="/welcome"><label for="name">Nama</label>' +
          '<input id="name" name="name" autocomplete="off"><button type="submit">Kirim</button></form>' +
          '<a href="/download">Unduh berkas</a>',
      );
      return;
    }
    if (url.pathname === '/download') {
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': 'attachment; filename="contoh-lintas.txt"',
      });
      res.end('isi unduhan Lintas\n');
      return;
    }
    if (url.pathname === '/welcome' && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const name = new URLSearchParams(body).get('name') || 'tamu';
        const safe = name.replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': 'lintas_login=ya; Path=/; Max-Age=3600; SameSite=Lax',
        });
        res.end(`<!doctype html><title>Halaman Lokal</title><h1>Halo, ${safe}</h1>`);
      });
      return;
    }
    if (url.pathname === '/check') {
      const cookie = /(?:^|;\s*)lintas_login=([^;]+)/.exec(req.headers.cookie || '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><title>Cek Login</title><p>${cookie ? 'Login ' + cookie[1] : 'Belum login'}</p>`,
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Tidak ditemukan');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function waitForPage(desktop: Workspace, prefix: string, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const page = desktop.humanPages.find((p) => p.url().startsWith(prefix));
    if (page) return page;
    await delay(50);
  }
  throw Error('Tab manusia tidak muncul: ' + prefix);
}

function agentRequest(tool: string, args: Record<string, unknown>) {
  return { owner: randomUUID(), label: 'Agen', tool, args, expires: Date.now() + 10000 };
}

test(
  'profil persisten menyimpan login dan toggle agen tidak menutup tab manusia',
  { timeout: 90000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'lintas-profile-'));
    const profile = join(root, 'profil');
    const downloads = join(root, 'unduhan');
    const previousDownloads = process.env.LINTAS_DOWNLOADS;
    process.env.LINTAS_DOWNLOADS = downloads;
    const site = await startLocalSite();
    const headless = process.env.LINTAS_HEADED !== '1';
    let first: BrowserContext | undefined, second: BrowserContext | undefined;
    try {
      // Sesi pertama: mode browser manusia, panel dan tab manual berbagi satu konteks persisten.
      first = await launchProfile(profile, headless);
      assert.equal(statSync(profile).mode & 0o777, 0o700);
      const browser1 = first.browser();
      assert.ok(browser1);
      const ws1 = new Workspace(browser1, first);
      const c1 = new Controller(ws1);
      const panel1 = await ws1.panel(c1);
      await panel1.getByLabel('Buka alamat atau cari di web').fill(site.origin + '/form');
      await panel1.getByRole('button', { name: 'Buka tab', exact: true }).click();
      await panel1.waitForFunction(
        () => !(document.querySelector('#navigate button') as HTMLButtonElement).disabled,
      );
      const human1 = await waitForPage(ws1, site.origin + '/form');
      assert.equal(human1.context(), panel1.context());
      assert.equal(first.pages().filter((p) => !p.isClosed()).length >= 2, true);

      await human1.getByLabel('Nama').fill('Persisten');
      await Promise.all([
        human1.waitForURL('**/welcome'),
        human1.getByRole('button', { name: 'Kirim' }).click(),
      ]);
      assert.match(await human1.locator('h1').innerText(), /Halo, Persisten/);
      assert.equal(
        (await first.cookies(site.origin)).some((c) => c.name === 'lintas_login' && c.value === 'ya'),
        true,
      );

      // Unduhan manusia disimpan sebagai berkas biasa dan tetap ada setelah browser ditutup.
      await human1.goto(site.origin + '/form', { waitUntil: 'domcontentloaded' });
      const [download] = await Promise.all([
        human1.waitForEvent('download'),
        human1.getByRole('link', { name: 'Unduh berkas' }).click(),
      ]);
      assert.equal(download.suggestedFilename(), 'contoh-lintas.txt');
      const saved = join(downloads, 'contoh-lintas.txt');
      const readIf = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
      for (let i = 0; i < 100 && readIf(saved) !== 'isi unduhan Lintas\n'; i++) await delay(50);
      assert.equal(readIf(saved), 'isi unduhan Lintas\n');
      const [downloadAgain] = await Promise.all([
        human1.waitForEvent('download'),
        human1.getByRole('link', { name: 'Unduh berkas' }).click(),
      ]);
      assert.equal(downloadAgain.suggestedFilename(), 'contoh-lintas.txt');
      const duplicate = join(downloads, 'contoh-lintas (1).txt');
      for (let i = 0; i < 100 && readIf(duplicate) !== 'isi unduhan Lintas\n'; i++) await delay(50);
      assert.equal(readIf(duplicate), 'isi unduhan Lintas\n');
      await first.close();
      first = undefined;
      assert.equal(existsSync(join(downloads, 'contoh-lintas.txt')), true);
      await delay(200);

      // Sesi kedua dengan profil yang sama: cookie login masih ada tanpa login ulang.
      second = await launchProfile(profile, headless);
      const browser2 = second.browser();
      assert.ok(browser2);
      assert.equal(
        (await second.cookies(site.origin)).some((c) => c.name === 'lintas_login' && c.value === 'ya'),
        true,
      );
      const check = await second.newPage();
      await check.goto(site.origin + '/check', { waitUntil: 'domcontentloaded' });
      await check.getByText('Login ya').waitFor();

      const ws2 = new Workspace(browser2, second);
      const c2 = new Controller(ws2);
      let panel2 = await ws2.panel(c2);
      let toggle = panel2.locator('#agent-toggle');
      assert.equal(await toggle.getAttribute('aria-checked'), 'true');

      // Menutup tab panel tidak menutup browser atau tab manusia; panel bisa dibuka kembali.
      await panel2.close();
      assert.equal(panel2.isClosed(), true);
      assert.equal(browser2.isConnected(), true);
      await check.goto(site.origin + '/check', { waitUntil: 'domcontentloaded' });
      await check.getByText('Login ya').waitFor();
      panel2 = await ws2.panel(c2);
      await panel2.locator('#connection').filter({ hasText: 'Terhubung' }).waitFor();
      toggle = panel2.locator('#agent-toggle');

      // Matikan agen: MCP ditolak, browser manusia tetap terbuka dan bisa login/bernavigasi.
      await toggle.click();
      await panel2.getByRole('heading', { name: 'Lintas agen dimatikan' }).waitFor();
      assert.equal(c2.enabled, false);
      assert.equal((await c2.call(agentRequest('session_open', { task: 'A' }))).code, 'DISABLED');
      await check.goto(site.origin + '/form', { waitUntil: 'domcontentloaded' });
      await check.getByLabel('Nama').fill('Tetap jalan');
      await Promise.all([
        check.waitForURL('**/welcome'),
        check.getByRole('button', { name: 'Kirim' }).click(),
      ]);
      assert.match(await check.locator('h1').innerText(), /Halo, Tetap jalan/);

      await toggle.click();
      await panel2.getByRole('heading', { name: 'Belum ada sesi' }).waitFor();
      assert.equal(c2.enabled, true);
      assert.equal((await c2.call(agentRequest('session_open', { task: 'B' }))).ok, true);
      await c2.expire(Infinity);
    } finally {
      await first?.close().catch(() => {});
      await second?.close().catch(() => {});
      await site.close();
      if (previousDownloads === undefined) delete process.env.LINTAS_DOWNLOADS;
      else process.env.LINTAS_DOWNLOADS = previousDownloads;
      rmSync(root, { recursive: true, force: true });
    }
  },
);
