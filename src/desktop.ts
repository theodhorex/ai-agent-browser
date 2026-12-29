import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { actions, demoURL, Fault, failure, type Action } from './common.ts';
import type { Controller, Desktop } from './controller.ts';
import {
  checked,
  resource,
  loadDocument,
  linksOnPage,
  type Reading,
  type Resource,
} from './reader.ts';
import { humanAddress } from './address.ts';

const panelURL = 'https://panel.lintas.invalid/';
const template = readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8');

export async function launch(headless = false) {
  return chromium.launch({
    headless,
    channel: 'chromium',
    chromiumSandbox: true,
    timeout: 15000,
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    ],
  });
}

export function profileDirectory() {
  if (process.env.LINTAS_PROFILE) return resolve(process.env.LINTAS_PROFILE);
  const state = process.env.XDG_STATE_HOME
    ? resolve(process.env.XDG_STATE_HOME)
    : join(homedir(), '.local', 'state');
  return join(state, 'lintas-browser', 'profile');
}

export function downloadDirectory() {
  if (process.env.LINTAS_DOWNLOADS) return resolve(process.env.LINTAS_DOWNLOADS);
  return join(homedir(), 'Downloads');
}

function privateDirectory(dir: string) {
  try {
    const info = lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw Error('Profil browser Lintas harus berupa direktori biasa.');
    chmodSync(dir, 0o700);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
    mkdirSync(dir, { mode: 0o700 });
    chmodSync(dir, 0o700);
  }
}

function uniqueDownloadPath(dir: string, suggested: string, pending: Set<string>) {
  const cleaned = basename(suggested.replace(/[\\/]/g, '_'))
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/^\.+/, '')
    .trim();
  const name = (cleaned || 'unduhan').slice(0, 200);
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length) || 'unduhan';
  for (let i = 0; ; i++) {
    const candidate = join(dir, i ? `${stem} (${i})${ext}` : name);
    if (!existsSync(candidate) && !pending.has(candidate)) return candidate;
  }
}

// Playwright normally stores accepted downloads under temporary names. Save each
// completed download under its suggested name so the human browser keeps real files.
export function watchDownloads(context: BrowserContext, dir = downloadDirectory()) {
  mkdirSync(dir, { recursive: true });
  const seen = new WeakSet<Page>();
  const pending = new Set<string>();
  const attach = (page: Page) => {
    if (seen.has(page)) return;
    seen.add(page);
    page.on('download', (download) => {
      void (async () => {
        const target = uniqueDownloadPath(dir, download.suggestedFilename(), pending);
        pending.add(target);
        try {
          await download.saveAs(target);
        } catch {
          console.error('Unduhan tidak dapat disimpan ke ' + dir + '.');
        } finally {
          pending.delete(target);
        }
      })();
    });
  };
  for (const page of context.pages()) attach(page);
  context.on('page', attach);
}

export async function launchProfile(profile = profileDirectory(), headless = false) {
  const executable = chromium.executablePath();
  if (!existsSync(executable)) throw Error(`Executable doesn't exist at ${executable}`);
  privateDirectory(profile);
  const context = await chromium.launchPersistentContext(profile, {
    headless,
    channel: 'chromium',
    chromiumSandbox: true,
    timeout: 15000,
    viewport: null,
    acceptDownloads: true,
    args: ['--no-first-run', '--no-default-browser-check'],
  });
  watchDownloads(context);
  return context;
}

export class Workspace implements Desktop {
  browser: Browser;
  tabs = new Map<string, Page>();
  // Chromium gets the validated document once, at its final URL. It does not need a second fetch.
  #pending = new WeakMap<BrowserContext, Resource>();
  // Human tabs and the panel share a persistent, unrestricted Chromium profile.
  // Agent sessions always receive separate ephemeral contexts with request interception.
  #human?: BrowserContext;
  #panel?: Page;
  #panelRouted = new WeakSet<BrowserContext>();
  constructor(browser: Browser, human?: BrowserContext) {
    this.browser = browser;
    this.#human = human;
  }
  get humanPages() {
    return this.#human?.pages().filter((p) => !p.isClosed()) ?? [];
  }
  async #humanContext() {
    if (this.#human) return this.#human;
    this.#human = await this.browser.newContext({
      acceptDownloads: true,
      viewport: null,
    });
    return this.#human;
  }
  async #bind(ctx: BrowserContext) {
    await ctx.routeWebSocket('**/*', (socket) => socket.close());
    await ctx.route('**/*', async (route) => {
      try {
        const req = route.request();
        if (
          req.method() !== 'GET' ||
          !['document', 'stylesheet', 'image', 'font', 'script', 'fetch', 'xhr'].includes(
            req.resourceType(),
          )
        )
          return await route.abort();
        if (req.resourceType() === 'document' && req.frame().parentFrame()) return await route.abort();
        // The upstream never receives browser headers, credentials, cookies or form bodies.
        let r = this.#pending.get(ctx);
        if (req.resourceType() === 'document' && r && r.url === req.url()) this.#pending.delete(ctx);
        else r = await resource(req.url(), AbortSignal.timeout(10000));
        if (r.location) {
          // Playwright may skip interception of a redirect's next request. Follow in the reader instead.
          return await route.fulfill({
            status: 409,
            contentType: 'text/plain',
            body: 'Alamat berpindah. Gunakan page_read untuk memperoleh URL akhir.',
          });
        }
        if (req.resourceType() === 'document' && !/^text\/html\b/i.test(r.type))
          return await route.abort();
        await route.fulfill({
          status: 200,
          body: r.body,
          contentType: r.type,
          headers: {
            'content-security-policy':
              "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; connect-src https:; frame-ancestors 'none'",
            'referrer-policy': 'no-referrer',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch {
        await route.abort().catch(() => {});
      }
    });
  }
  async open(id: string, url: string, signal: AbortSignal): Promise<Reading> {
    const doc = await loadDocument(url, signal);
    signal.throwIfAborted();
    let tab = this.tabs.get(id);
    if (!tab || tab.isClosed()) {
      const ctx = await this.browser.newContext({
        serviceWorkers: 'block',
        acceptDownloads: false,
        viewport: null,
        permissions: [],
      });
      try {
        await this.#bind(ctx);
        tab = await ctx.newPage();
        signal.throwIfAborted();
        this.tabs.set(id, tab);
        ctx.on('page', (p) => {
          if (p !== tab) void p.close().catch(() => {});
        });
        tab.once('close', () => {
          if (this.tabs.get(id) === tab) {
            this.tabs.delete(id);
            void ctx.close().catch(() => {});
          }
        });
      } catch (e) {
        await ctx.close();
        throw e;
      }
    }
    let res;
    const ctx = tab.context();
    this.#pending.set(ctx, doc);
    try {
      res = await tab.goto(doc.url, { waitUntil: 'domcontentloaded', timeout: 10000 });
    } catch (e) {
      if (e instanceof Error && e.name === 'TimeoutError') throw e;
      throw new Fault('SOURCE_UNAVAILABLE', 'Navigasi gagal. Periksa jaringan dan izin domain.');
    } finally {
      this.#pending.delete(ctx);
    }
    if (!res?.ok())
      throw new Fault(
        'SOURCE_UNAVAILABLE',
        'Halaman tidak dapat dibuka. Periksa alamat akhir dengan page_read.',
      );
    signal.throwIfAborted();
    return this.observe(id);
  }
  async openHuman(raw: string) {
    const target = humanAddress(raw);
    const ctx = await this.#humanContext();
    const page = await ctx.newPage();
    let error: unknown;
    try {
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
    } catch (e) {
      error = e;
    }
    if (page.isClosed()) throw new Fault('FAILED', 'Tab ditutup sebelum halaman selesai dimuat.');
    await page.bringToFront().catch(() => {});
    if (error && !(error instanceof Error && error.name === 'TimeoutError'))
      throw new Fault('SOURCE_UNAVAILABLE', 'Halaman gagal dimuat. Periksa alamat atau jaringan.');
    const final = page.url();
    return { ok: true as const, url: /^https?:/i.test(final) ? final : target };
  }
  async observe(id: string): Promise<Reading> {
    const tab = this.tabs.get(id);
    if (!tab || tab.isClosed()) throw new Fault('NO_TAB', 'Buka halaman terlebih dahulu.');
    const url = checked(tab.url()).href;
    const data = await tab.evaluate(() => {
      const body = document.body.cloneNode(true) as HTMLElement;
      body
        .querySelectorAll(
          'input,textarea,select,button,form,script,style,template,iframe,[hidden],[aria-hidden=true],[contenteditable]',
        )
        .forEach((n) => n.remove());
      const links = Array.from(body.querySelectorAll('a[href]'))
        .slice(0, 300)
        .map((n) => ({ url: n.getAttribute('href')!, label: n.textContent || '' }));
      const text = (body.textContent || '').replace(/\s+/gu, ' ').trim();
      return {
        title: document.title.slice(0, 200),
        text: text.slice(0, 6000),
        partial: text.length < 80 || text.length > 6000,
        links,
      };
    });
    if (checked(tab.url()).href !== url) throw new Fault('STALE_PAGE', 'Halaman berubah.');
    return { ...data, url, mode: 'chromium', links: linksOnPage(data.links, url) };
  }
  async show(id: string) {
    const tab = this.tabs.get(id);
    if (!tab) throw new Fault('NO_TAB', 'Tab belum dibuka.');
    await tab.bringToFront();
  }
  async close(id: string) {
    const tab = this.tabs.get(id);
    this.tabs.delete(id);
    await tab
      ?.context()
      .close()
      .catch(() => {});
  }
  async #routePanel(ctx: BrowserContext) {
    if (this.#panelRouted.has(ctx)) return;
    this.#panelRouted.add(ctx);
    await ctx.route(/^https:\/\/panel\.lintas\.invalid\//, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/')
        return await route.fulfill({
          status: 200,
          body: template,
          contentType: 'text/html; charset=utf-8',
        });
      return await route.fulfill({ status: 204, body: '' });
    });
  }
  async panel(controller: Controller) {
    if (this.#panel && !this.#panel.isClosed()) {
      await this.#panel.bringToFront();
      return this.#panel;
    }
    const ctx = await this.#humanContext();
    await this.#routePanel(ctx);
    const existing = ctx.pages().filter((p) => !p.isClosed());
    const reuse =
      existing.length === 1 && existing[0].url() === 'about:blank' ? existing[0] : undefined;
    const p = reuse ?? (await ctx.newPage());
    await p.exposeBinding('lintas', async ({ frame, page }, action: string, id: string) => {
      if (page !== p || frame !== p.mainFrame() || frame.url() !== panelURL) throw Error('DENIED');
      if (action === 'openPublic') {
        try {
          return await this.openHuman(id);
        } catch (e) {
          return failure(e);
        }
      }
      if (action === 'list')
        return {
          enabled: controller.enabled,
          items: controller.list().map((s) => ({ ...s, hasTab: this.tabs.has(s.id) })),
        };
      if (action === 'setAgent') {
        await controller.setEnabled(id === 'true' || id === 'on' || id === '1');
        return { ok: true, enabled: controller.enabled };
      }
      if (!controller.enabled)
        return failure(
          new Fault(
            'DISABLED',
            'Lintas agen sedang dimatikan. Nyalakan sakelar di panel atau jalankan ./lintas on.',
          ),
        );
      if (action === 'demo') {
        if (controller.list().length)
          return failure(new Fault('BUSY', 'Tutup sesi lama sebelum membuka demo.'));
        const peers = ['Contoh A', 'Contoh B'].map((label) => ({
          label,
          owner: randomUUID(),
          expires: Date.now() + 25000,
        }));
        const results = await Promise.all(
          peers.map(async (peer, i) => {
            const result = await controller.call({
              ...peer,
              tool: 'session_open',
              args: { task: i ? 'Bandingkan proyek pemenang' : 'Cek syarat dan tenggat pendaftaran' },
            });
            if (!result.ok) return result;
            return controller.call({
              ...peer,
              tool: 'page_open',
              args: { id: result.id, url: demoURL + (i ? 'galeri' : 'aturan') },
            });
          }),
        );
        const error = results.find((r) => !r.ok);
        if (error)
          await Promise.all(
            peers.map((peer) =>
              controller.call({ ...peer, expires: Date.now() + 5000, tool: 'disconnect', args: {} }),
            ),
          );
        await p.bringToFront();
        return error || { ok: true };
      }
      if (!actions.includes(action as Action)) throw Error('DENIED');
      try {
        return await controller.control(id, action as Action);
      } catch (e) {
        return failure(e);
      }
    });
    await p.goto(panelURL, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await p.locator('#connection').filter({ hasText: 'Terhubung' }).waitFor({ timeout: 4000 });
    this.#panel = p;
    p.once('close', () => {
      if (this.#panel === p) this.#panel = undefined;
    });
    return p;
  }
}
