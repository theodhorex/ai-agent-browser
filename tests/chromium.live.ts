import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, Workspace } from '../src/desktop.ts';
import { Controller } from '../src/controller.ts';
import { demoURL } from '../src/common.ts';

test(
  'satu Chromium, dua konteks, pengambilalihan via panel dan cookie terpisah',
  { timeout: 45000 },
  async () => {
    const browser = await launch(process.env.LINTAS_HEADED !== '1');
    try {
      const desktop = new Workspace(browser),
        controller = new Controller(desktop);
      const panel = await desktop.panel(controller);
      await panel.getByLabel('Buka halaman publik').fill(demoURL + 'aturan');
      await panel.getByRole('button', { name: 'Buka tab', exact: true }).click();
      await panel.waitForFunction(
        () => !(document.querySelector('#navigate button') as HTMLButtonElement).disabled,
      );
      assert.match((await desktop.observe('manual')).text, /2–4 orang/);
      assert.equal(controller.list().length, 0);
      await desktop.close('manual');
      const button = (name: string) => panel.getByRole('button', { name, exact: true }).first();
      await button('Coba dua sesi').click();
      await button('Lihat tab').waitFor({ timeout: 20000 });
      const [a, b] = controller.list();
      assert.equal(desktop.tabs.size, 2);
      const first = desktop.tabs.get(a.id)!,
        second = desktop.tabs.get(b.id)!;
      assert.notEqual(first.context(), second.context());
      assert.equal(first.context().browser(), second.context().browser());
      assert.match((await desktop.observe(a.id)).text, /2–4 orang/);
      assert.match((await desktop.observe(b.id)).text, /Pasar Sisa/);
      await first.context().addCookies([{ url: demoURL, name: 'synthetic', value: 'one' }]);
      assert.equal((await first.context().cookies(demoURL)).length, 1);
      assert.deepEqual(await second.context().cookies(demoURL), []);
      await button('Ambil alih').click();
      await button('Lanjutkan agen').waitFor();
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
    }
  },
);
