import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { actions, demoURL, Fault, failure, type Action } from './common.ts';
import type { Controller, Desktop } from './controller.ts';
import { checked, resource, loadDocument, linksOnPage, type Reading, type Resource } from './reader.ts';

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
export class Workspace implements Desktop {
  browser: Browser;
  tabs = new Map<string, Page>();
  // Chromium gets the validated document once, at its final URL. It does not need a second fetch.
  #pending = new WeakMap<BrowserContext, Resource>();
  constructor(browser: Browser) {
    this.browser = browser;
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
  async panel(controller: Controller) {
    const ctx = await this.browser.newContext({ serviceWorkers: 'block', viewport: null });
    await ctx.route('**/*', (route) =>
      route.request().url() === panelURL
        ? route.fulfill({ body: template, contentType: 'text/html; charset=utf-8' })
        : route.abort(),
    );
    const p = await ctx.newPage();
    await p.exposeBinding('lintas', async ({ frame, page }, action: string, id: string) => {
      if (page !== p || frame !== p.mainFrame() || frame.url() !== panelURL) throw Error('DENIED');
      if (action === 'openPublic') {
        try {
          const snapshot = await this.open('manual', id, AbortSignal.timeout(23000));
          await this.show('manual');
          return { ok: true, url: snapshot.url };
        } catch (e) {
          return failure(e);
        }
      }
      if (action === 'list')
        return controller.list().map((s) => ({ ...s, hasTab: this.tabs.has(s.id) }));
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
    return p;
  }
}
