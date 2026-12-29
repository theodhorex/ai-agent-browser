import type { Browser, BrowserContext } from 'playwright-core';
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
  if (/ProcessSingleton|SingletonLock|profile.*(lock|in use|digunakan)/i.test(log))
    return 'Profil browser Lintas sedang dipakai proses lain. Tutup jendela Lintas yang lama lalu coba lagi.';
  return 'Chromium atau panel gagal dimulai. Jalankan ./lintas doctor untuk diagnosis.';
}
export type BootOptions = {
  agentEnabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void | Promise<void>;
};
export async function boot(desktop: boolean, options: BootOptions = {}) {
  let context: BrowserContext | undefined;
  let browser: Browser | undefined;
  if (desktop) {
    try {
      const driver = await import('./desktop.ts');
      context = await driver.launchProfile();
      browser = context.browser() ?? undefined;
      if (!browser) throw Error('Browser unavailable');
      const ws: Workspace = new driver.Workspace(browser, context);
      const controller = new Controller(ws, undefined, options.onEnabledChange);
      await controller.setEnabled(options.agentEnabled ?? true, false);
      const panel = await ws.panel(controller);
      if (!browser.isConnected() || panel.isClosed()) throw Error('Panel unavailable');
      return {
        browser,
        context,
        controller,
        panel,
        workspace: ws,
        mode: 'desktop' as const,
      };
    } catch (e) {
      await context?.close().catch(() => {});
      await browser?.close().catch(() => {});
      console.error(reasonFor(e));
      console.error(
        'Mode baca aktif tanpa tab Chromium. Perintah open dan page_read tetap tersedia jika jaringan terhubung.',
      );
    }
  }
  const controller = new Controller(undefined, undefined, options.onEnabledChange);
  await controller.setEnabled(options.agentEnabled ?? true, false);
  return {
    controller,
    mode: 'reader' as const,
    browser: undefined,
    context: undefined,
    panel: undefined,
    workspace: undefined,
  };
}
