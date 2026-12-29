import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { launch, Workspace } from '../src/desktop.ts';
import { Controller } from '../src/controller.ts';
import { demoURL } from '../src/common.ts';

async function startLocalSite() {
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/form') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><title>Formulir Lokal</title><h1>Masuk lokal</h1>' +
          '<form method="post" action="/welcome"><label for="name">Nama</label>' +
          '<input id="name" name="name" autocomplete="off"><button type="submit">Kirim</button></form>',
      );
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
          'set-cookie': 'lintas_human=ok; Path=/; Max-Age=3600; SameSite=Lax',
        });
        res.end(`<!doctype html><title>Halaman Lokal</title><h1>Halo, ${safe}</h1>`);
      });
      return;
    }
    if (url.pathname === '/check') {
      const cookie = /(?:^|;\s*)lintas_human=([^;]+)/.exec(req.headers.cookie || '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><title>Cek Cookie</title><p>${cookie ? 'Cookie ' + cookie[1] : 'Tanpa cookie'}</p>`,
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

function agentRequest(tool: string, args: Record<string, unknown>, owner = randomUUID()) {
  return { owner, label: 'Agen', tool, args, expires: Date.now() + 10000 };
}

test(
  'satu Chromium: tab manusia bebas, panel bersama, sesi agen tetap terisolasi',
  { timeout: 60000 },
  async () => {
    const site = await startLocalSite();
    const browser = await launch(process.env.LINTAS_HEADED !== '1');
    try {
      const desktop = new Workspace(browser),
        controller = new Controller(desktop);
      const panel = await desktop.panel(controller);

      // Tab manual memakai konteks manusia yang sama dengan panel dan tidak masuk daftar sesi agen.
      await panel.getByLabel('Buka alamat atau cari di web').fill(site.origin + '/form');
      await panel.getByRole('button', { name: 'Buka tab', exact: true }).click();
      await panel.waitForFunction(
        () => !(document.querySelector('#navigate button') as HTMLButtonElement).disabled,
      );
      const human = await waitForPage(desktop, site.origin + '/form');
      assert.equal(human.context(), panel.context());
      assert.equal(desktop.tabs.size, 0);
      assert.equal(controller.list().length, 0);

      // Navigasi, formulir POST, dan cookie bekerja seperti browser biasa.
      await human.getByLabel('Nama').fill('Theo');
      await Promise.all([
        human.waitForURL('**/welcome'),
        human.getByRole('button', { name: 'Kirim' }).click(),
      ]);
      assert.match(await human.locator('h1').innerText(), /Halo, Theo/);
      assert.deepEqual(
        (await human.context().cookies(site.origin)).map((c) => [c.name, c.value]),
        [['lintas_human', 'ok']],
      );

      // Dua sesi agen: konteks ephemeral terpisah dari tab manusia dan dari satu sama lain.
      const button = (name: string, index = 0) =>
        panel.getByRole('button', { name, exact: true }).nth(index);
      await button('Coba dua sesi').click();
      await panel.getByRole('button', { name: 'Lihat tab', exact: true }).first().waitFor({
        timeout: 20000,
      });
      const [a, b] = controller.list();
      assert.equal(desktop.tabs.size, 2);
      const first = desktop.tabs.get(a.id)!,
        second = desktop.tabs.get(b.id)!;
      assert.notEqual(first.context(), second.context());
      assert.notEqual(first.context(), human.context());
      assert.notEqual(second.context(), human.context());
      assert.equal(first.context().browser(), second.context().browser());
      assert.equal(first.context().browser(), human.context().browser());
      assert.match((await desktop.observe(a.id)).text, /2–4 orang/);
      assert.match((await desktop.observe(b.id)).text, /Pasar Sisa/);
      await first.context().addCookies([{ url: demoURL, name: 'synthetic', value: 'one' }]);
      assert.equal((await first.context().cookies(demoURL)).length, 1);
      assert.deepEqual(await second.context().cookies(demoURL), []);
      assert.equal(
        (await human.context().cookies(site.origin)).some((c) => c.name === 'lintas_human'),
        true,
      );

      await button('Ambil alih').click();
      await panel.getByRole('button', { name: 'Lanjutkan agen', exact: true }).waitFor();
      assert.deepEqual(
        controller.list().map((s) => s.state),
        ['human', 'agent'],
      );
      await button('Lanjutkan agen').click();
      await panel.getByText('Kendali kamu').waitFor({ state: 'hidden' });
      assert.deepEqual(
        controller.list().map((s) => s.state),
        ['agent', 'agent'],
      );
      await button('Tutup sesi').click();
      await button('Hapus sesi dan tab').click();
      await panel.getByText('Contoh A').waitFor({ state: 'hidden' });
      assert.equal(desktop.tabs.size, 1);
      await controller.expire(Infinity);
      assert.equal(desktop.tabs.size, 0);
    } finally {
      await browser.close();
      await site.close();
    }
  },
);

test(
  'sakelar Lintas mematikan agen tanpa menutup browser manusia',
  { timeout: 45000 },
  async () => {
    const site = await startLocalSite();
    const browser = await launch(process.env.LINTAS_HEADED !== '1');
    try {
      const changes: boolean[] = [];
      const desktop = new Workspace(browser),
        controller = new Controller(desktop, undefined, (enabled) => {
          changes.push(enabled);
        });
      const panel = await desktop.panel(controller);
      const toggle = panel.locator('#agent-toggle');
      assert.equal(await toggle.getAttribute('aria-checked'), 'true');

      // Buka tab manusia dulu; ini harus tetap hidup saat agen dimatikan.
      await panel.getByLabel('Buka alamat atau cari di web').fill(site.origin + '/form');
      await panel.getByRole('button', { name: 'Buka tab', exact: true }).click();
      await panel.waitForFunction(
        () => !(document.querySelector('#navigate button') as HTMLButtonElement).disabled,
      );
      const human = await waitForPage(desktop, site.origin + '/form');

      // Agen berjalan dengan tab Chromium sungguhan.
      const owner = randomUUID();
      const opened = await controller.call(agentRequest('session_open', { task: 'Cek' }, owner));
      assert.equal(opened.ok, true);
      const navigated = await controller.call(
        agentRequest('page_open', { id: opened.id, url: demoURL + 'aturan' }, owner),
      );
      assert.equal(navigated.ok, true);
      assert.equal(desktop.tabs.size, 1);

      // Matikan Lintas: sesi dan tab agen ditutup, permintaan agen ditolak.
      await toggle.click();
      await panel.getByRole('heading', { name: 'Lintas agen dimatikan' }).waitFor();
      assert.equal(await toggle.getAttribute('aria-checked'), 'false');
      assert.equal(controller.enabled, false);
      assert.equal(controller.list().length, 0);
      assert.equal(desktop.tabs.size, 0);
      assert.deepEqual(changes, [false]);
      assert.equal(
        (await controller.call(agentRequest('session_open', { task: 'Lagi' }, owner))).code,
        'DISABLED',
      );

      // Browser manusia tetap bisa dipakai: tab lama masih terbuka dan tab baru bisa dibuka.
      await human.getByLabel('Nama').fill('Tetap');
      await Promise.all([
        human.waitForURL('**/welcome'),
        human.getByRole('button', { name: 'Kirim' }).click(),
      ]);
      assert.match(await human.locator('h1').innerText(), /Halo, Tetap/);
      await panel.getByLabel('Buka alamat atau cari di web').fill(site.origin + '/check');
      await panel.getByRole('button', { name: 'Buka tab', exact: true }).click();
      await panel.waitForFunction(
        () => !(document.querySelector('#navigate button') as HTMLButtonElement).disabled,
      );
      const check = await waitForPage(desktop, site.origin + '/check');
      await check.getByText('Cookie ok').waitFor();

      // Nyalakan lagi: agen dapat membuka sesi baru.
      await toggle.click();
      await panel.getByRole('heading', { name: 'Belum ada sesi' }).waitFor();
      assert.equal(await toggle.getAttribute('aria-checked'), 'true');
      assert.equal(controller.enabled, true);
      assert.deepEqual(changes, [false, true]);
      const again = await controller.call(agentRequest('session_open', { task: 'Baru' }, owner));
      assert.equal(again.ok, true);
      await controller.expire(Infinity);
    } finally {
      await browser.close();
      await site.close();
    }
  },
);
