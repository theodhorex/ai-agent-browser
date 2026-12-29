import type { Browser } from 'playwright-core';
import type { Workspace } from './desktop.ts';
import { Controller } from './controller.ts';

export function reasonFor(error: unknown) {
  const log = String(error);
  if (/Operation not permitted|\bEPERM\b|No usable sandbox/i.test(log))
    return 'Sistem menolak operasi yang dibutuhkan Chromium. Buka Lintas Browser dari menu aplikasi Linux. Sandbox Chromium tetap aktif.';
  if (/Executable doesn't exist|executablePath.*(not found|does not exist)/i.test(log))
    return 'Chromium belum tersedia. Jalankan node node_modules/playwright-core/cli.js install chromium.';
  if (/Missing X server|cannot open display|DISPLAY is not set|failed to open wayland/i.test(log))
    return 'Layar tidak tersedia. Jalankan dari sesi desktop Linux yang aktif.';
  if (/shared librar|missing dependencies/i.test(log))
    return 'Pustaka sistem untuk Chromium belum lengkap. Periksa pemasangan browser.';
  return 'Chromium atau panel gagal dimulai. Jalankan ./lintas doctor untuk diagnosis.';
}
export async function boot(desktop: boolean) {
  let browser: Browser | undefined;
  if (desktop) {
    try {
      const driver = await import('./desktop.ts');
      browser = await driver.launch();
      const ws: Workspace = new driver.Workspace(browser);
      const controller = new Controller(ws);
      const panel = await ws.panel(controller);
      if (!browser.isConnected() || panel.isClosed()) throw Error('Panel unavailable');
      return { browser, controller, panel, mode: 'desktop' as const };
    } catch (e) {
      await browser?.close().catch(() => {});
      console.error(reasonFor(e));
      console.error(
        'Mode baca aktif tanpa tab Chromium. Perintah open dan page_read tetap tersedia jika jaringan terhubung.',
      );
    }
  }
  return { controller: new Controller(), mode: 'reader' as const, browser: undefined, panel: undefined };
}
