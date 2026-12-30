import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
} from 'playwright-core';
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
import { actions, demoURL, Fault, failure, type Action, type BridgeAction } from './common.ts';
import type { Controller, Desktop } from './controller.ts';
import {
  bridgeLinkCandidates,
  bridgeURL,
  checked,
  isAllowedHost,
  publicHostname,
  resource,
  loadDocument,
  linksOnPage,
  type ElementInfo,
  type Link,
  type Reading,
  type Resource,
} from './reader.ts';
import {
  BraveBridge,
  credentialOriginMatches,
  sameCredentialHost,
  type CredentialProvider,
} from './brave.ts';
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

type BridgeElement = {
  selector: string;
  tag: string;
  type: string;
  label: string;
  name: string;
  autocomplete: string;
};
type BridgeControl = BridgeElement & { element: number };
type BridgeState = {
  ctx: BrowserContext;
  elements: Map<number, BridgeElement>;
  credentialHosts: Set<string>;
};
type LoginForm = {
  userField?: BridgeControl;
  passwordField?: BridgeControl;
  submitButton?: BridgeControl;
};
function loginFormFor(state: BridgeState): LoginForm {
  const controls: BridgeControl[] = [...state.elements.entries()].map(([element, target]) => ({
    element,
    ...target,
  }));
  const inputs = controls.filter(
    (control) =>
      control.tag === 'input' &&
      !['hidden', 'submit', 'button', 'reset', 'file', 'checkbox', 'radio'].includes(control.type),
  );
  const passwordField = inputs.find((control) => control.type === 'password');
  const textInputs = inputs.filter(
    (control) =>
      control.type !== 'password' && ['email', 'text', 'tel'].includes(control.type),
  );
  const scoredUsers = textInputs
    .map((control) => {
      let score = 0;
      if (control.type === 'email') score += 5;
      if (control.autocomplete.includes('username') || control.autocomplete.includes('email'))
        score += 6;
      if (/(e-?mail|username|user|login|akun|pengguna)/i.test(control.name || '')) score += 4;
      if (/(e-?mail|username|user|login|akun|pengguna)/i.test(control.label)) score += 3;
      if (control.type === 'text') score += 1;
      if (control.type === 'tel') score -= 2;
      return { control, score };
    })
    .sort((a, b) => b.score - a.score);
  const userField =
    scoredUsers.find((entry) => entry.score > 0)?.control ??
    (textInputs.length === 1 ? textInputs[0] : undefined);
  const buttons = controls.filter(
    (control) =>
      control.tag === 'button' ||
      (control.tag === 'input' && ['submit', 'button'].includes(control.type)) ||
      (control.type === 'button' && control.tag !== 'a'),
  );
  const social = /google|apple|github|facebook|twitter|discord|metamask|wallet|sso/i;
  const submitButton =
    buttons.find(
      (control) =>
        !social.test(control.label) &&
        /^(log\s*-?\s*in|login|masuk|sign\s*-?\s*in|signin|submit|kirim)$/i.test(control.label),
    ) ??
    buttons.find((control) => control.type === 'submit' && !social.test(control.label)) ??
    (passwordField ? undefined : buttons.find((control) => !social.test(control.label)));
  return { userField, passwordField, submitButton };
}
export type BridgeRequest = {
  url: string;
  method: string;
  resourceType: string;
  isNavigation: boolean;
  frameId: string;
  mainFrameId: string;
  headers: Record<string, string>;
  postData: string;
};
export type BridgeResponse = {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
};
export type BridgeActions = {
  continue(): Promise<void>;
  abort(): Promise<void>;
  fulfill(response?: BridgeResponse): Promise<void>;
};
export type BridgeIntercept = (
  request: BridgeRequest,
  actions: BridgeActions,
) => boolean | Promise<boolean>;
export type WorkspaceOptions = {
  credentials?: CredentialProvider;
  bridgeIntercept?: BridgeIntercept;
};
type PausedRequest = {
  requestId: string;
  resourceType: string;
  frameId?: string;
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    postData?: string;
  };
};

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
  #bridge = new Map<string, BridgeState>();
  #credentials: CredentialProvider;
  #bridgeIntercept?: WorkspaceOptions['bridgeIntercept'];
  constructor(browser: Browser, human?: BrowserContext, options: WorkspaceOptions = {}) {
    this.browser = browser;
    this.#human = human;
    this.#credentials = options.credentials ?? new BraveBridge();
    this.#bridgeIntercept = options.bridgeIntercept;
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
  async #newBridgeContext() {
    const ctx = await this.browser.newContext({
      serviceWorkers: 'block',
      acceptDownloads: false,
      viewport: null,
      permissions: [],
    });
    try {
      await ctx.routeWebSocket('**/*', (socket) => socket.close());
      return ctx;
    } catch (e) {
      await ctx.close().catch(() => {});
      throw e;
    }
  }
  async #savedHosts() {
    if (!this.#credentials.savedHosts) return [];
    try {
      const hosts = await this.#credentials.savedHosts();
      return hosts.map((host) => host.toLowerCase()).filter(Boolean);
    } catch {
      return [];
    }
  }
  #savedHostMatches(host: string, savedHosts: string[]) {
    return savedHosts.some((origin) => sameCredentialHost(host, origin));
  }
  async #targetAllowed(target: URL, state?: BridgeState, savedHosts?: string[]) {
    if (isAllowedHost(target.hostname) || state?.credentialHosts.has(target.hostname)) return true;
    const saved = savedHosts ?? (await this.#savedHosts());
    if (!this.#savedHostMatches(target.hostname, saved)) return false;
    state?.credentialHosts.add(target.hostname);
    return true;
  }
  async #rawBridgeAllowed(raw: string, state?: BridgeState) {
    let target: URL;
    try {
      target = bridgeURL(raw);
    } catch {
      return false;
    }
    return this.#targetAllowed(target, state);
  }
  async canBridge(raw: string) {
    return this.#rawBridgeAllowed(raw);
  }
  async #attachBridgePolicy(page: Page, state: BridgeState) {
    // Chromium's Fetch domain pauses every request hop, including redirects.
    // Playwright route interception may skip the request after a server redirect.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.enable');
    const tree = await cdp.send('Page.getFrameTree');
    const mainFrameId = tree.frameTree.frame.id;
    cdp.on('Fetch.requestPaused', (event: PausedRequest) => {
      void this.#bridgePause(cdp, event, mainFrameId, state);
    });
    await cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', requestStage: 'Request' }],
    });
  }
  async #bridgePause(
    cdp: CDPSession,
    event: PausedRequest,
    mainFrameId: string,
    state: BridgeState,
  ) {
    const actions: BridgeActions = {
      continue: async () => {
        await cdp.send('Fetch.continueRequest', { requestId: event.requestId });
      },
      abort: async () => {
        await cdp.send('Fetch.failRequest', {
          requestId: event.requestId,
          errorReason: 'BlockedByClient',
        });
      },
      fulfill: async (response = {}) => {
        const headers = response.headers ?? {};
        const responseHeaders = Object.entries(headers).map(([name, value]) => ({ name, value }));
        const body = response.body ?? '';
        if (body && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
          responseHeaders.push({ name: 'content-type', value: 'text/html; charset=utf-8' });
        }
        await cdp.send('Fetch.fulfillRequest', {
          requestId: event.requestId,
          responseCode: response.status ?? 200,
          responseHeaders,
          ...(body ? { body: Buffer.from(body, 'utf8').toString('base64') } : {}),
        });
      },
    };
    try {
      const request: BridgeRequest = {
        url: event.request.url,
        method: event.request.method,
        resourceType: event.resourceType,
        isNavigation: event.resourceType === 'Document',
        frameId: event.frameId ?? '',
        mainFrameId,
        headers: event.request.headers ?? {},
        postData: event.request.postData ?? '',
      };
      if (this.#bridgeIntercept && (await this.#bridgeIntercept(request, actions))) return;
      const raw = request.url;
      const mainDocument = request.resourceType === 'Document';
      if (/^(data|blob|about):/i.test(raw)) {
        if (mainDocument || request.isNavigation) return await actions.abort();
        return await actions.continue();
      }
      let target: URL;
      try {
        target = new URL(raw);
      } catch {
        return await actions.abort();
      }
      if (target.protocol !== 'https:' || target.username || target.password || target.port)
        return await actions.abort();
      if (isAllowedHost(target.hostname) || state.credentialHosts.has(target.hostname)) {
        if (mainDocument && request.frameId !== mainFrameId) return await actions.abort();
        return await actions.continue();
      }
      if (mainDocument && request.frameId === mainFrameId && request.isNavigation) {
        // A saved Brave login host is admitted for this session, including redirects.
        try {
          bridgeURL(raw);
        } catch {
          return await actions.abort();
        }
        if (await this.#targetAllowed(target, state)) return await actions.continue();
        return await actions.abort();
      }
      // Third-party subresources may only be read with GET/HEAD from public
      // hosts. Documents, form posts and API writes stay inside the allowlist.
      if (
        mainDocument ||
        request.isNavigation ||
        !['GET', 'HEAD'].includes(request.method)
      )
        return await actions.abort();
      if (!(await publicHostname(target.hostname))) return await actions.abort();
      return await actions.continue();
    } catch {
      await actions.abort().catch(() => {});
    }
  }
  async openBridge(id: string, url: string, signal: AbortSignal): Promise<Reading> {
    const parsed = bridgeURL(url);
    const target = parsed.href;
    signal.throwIfAborted();
    let tab = this.tabs.get(id);
    let state = this.#bridge.get(id);
    if (tab?.isClosed()) {
      this.tabs.delete(id);
      state = undefined;
    }
    if (tab && !state) throw new Fault('DENIED', 'Tab sesi ini bukan tab bridge.');
    if (!(await this.#rawBridgeAllowed(target, state)))
      throw new Fault(
        'DENIED',
        'Host tidak termasuk allowed-hosts.json atau kredensial Brave yang tersimpan.',
      );
    signal.throwIfAborted();
    if (!tab || !state) {
      const ctx = await this.#newBridgeContext();
      try {
        const page = await ctx.newPage();
        const created: BridgeState = { ctx, elements: new Map(), credentialHosts: new Set() };
        await this.#attachBridgePolicy(page, created);
        state = created;
        this.tabs.set(id, page);
        this.#bridge.set(id, state);
        ctx.on('page', (p) => {
          if (p !== page) void p.close().catch(() => {});
        });
        page.once('close', () => {
          if (this.tabs.get(id) === page) {
            this.tabs.delete(id);
            if (this.#bridge.get(id) === state) this.#bridge.delete(id);
            void ctx.close().catch(() => {});
          }
        });
        tab = page;
      } catch (e) {
        await ctx.close().catch(() => {});
        throw e;
      }
    }
    if (!isAllowedHost(parsed.hostname)) state.credentialHosts.add(parsed.hostname);
    let previous: string | null = null;
    try {
      const current = bridgeURL(tab.url());
      if (await this.#rawBridgeAllowed(current.href, state)) previous = current.href;
    } catch {}
    try {
      await tab.goto(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await tab.waitForLoadState('load', { timeout: 10000 }).catch(() => {});
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      if (previous && previous !== target) await this.#restoreBridge(tab, previous);
      else if (!previous) await this.close(id).catch(() => {});
      if (e instanceof Error && e.name === 'TimeoutError') throw e;
      throw new Fault(
        'SOURCE_UNAVAILABLE',
        'Navigasi bridge gagal. Periksa jaringan dan izin host atau kredensial Brave.',
      );
    }
    signal.throwIfAborted();
    return this.observe(id);
  }
  async open(id: string, url: string, signal: AbortSignal): Promise<Reading> {
    if (this.#bridge.has(id)) throw new Fault('DENIED', 'Gunakan openBridge untuk sesi bridge.');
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
    const bridge = this.#bridge.get(id);
    if (bridge && bridge.ctx === tab.context()) return this.#observeBridge(id, tab, bridge);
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
  async #restoreBridge(tab: Page, previous: string) {
    // A failed navigation can commit Chromium's error page just after goto rejects.
    // Retry so that late error-page commit cannot interrupt the restoration.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await tab.goto(previous, { waitUntil: 'domcontentloaded', timeout: 10000 });
        if (tab.url() === previous) return true;
      } catch {}
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
    }
    return false;
  }
  async #bridgeCurrentURL(tab: Page, state: BridgeState) {
    let target: URL;
    try {
      target = bridgeURL(tab.url());
    } catch {
      throw new Fault('DENIED', 'Halaman aktif bukan halaman bridge yang diizinkan.');
    }
    if (!(await this.#rawBridgeAllowed(target.href, state)))
      throw new Fault('DENIED', 'Halaman aktif bukan halaman bridge yang diizinkan.');
    return target;
  }
  async #observeBridge(id: string, tab: Page, state: BridgeState): Promise<Reading> {
    const url = (await this.#bridgeCurrentURL(tab, state)).href;
    const data = await tab.evaluate(() => {
      const clean = (value: string | null | undefined) =>
        (value || '').replace(/\s+/gu, ' ').trim().slice(0, 120);
      const visible = (el: Element) => {
        const style = getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) === 0
        )
          return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const selectorFor = (el: Element) => {
        if (el.id) {
          const direct = '#' + CSS.escape(el.id);
          try {
            if (document.querySelectorAll(direct).length === 1) return direct;
          } catch {}
        }
        const parts: string[] = [];
        let current: Element | null = el;
        while (current && current !== document.documentElement) {
          if (current.id) {
            const direct = '#' + CSS.escape(current.id);
            try {
              if (document.querySelectorAll(direct).length === 1) {
                parts.unshift(direct);
                break;
              }
            } catch {}
          }
          const tag = current.tagName.toLowerCase();
          const parent: Element | null = current.parentElement;
          if (!parent) {
            parts.unshift(tag);
            break;
          }
          const siblings = Array.from(parent.children).filter(
            (child) => child.tagName === current!.tagName,
          );
          if (siblings.length === 1) parts.unshift(tag);
          else parts.unshift(`${tag}:nth-of-type(${siblings.indexOf(current) + 1})`);
          current = parent;
        }
        return parts.join(' > ');
      };
      const labelFor = (el: Element) => {
        const aria = clean(el.getAttribute('aria-label'));
        if (aria) return aria;
        const labelledby = el.getAttribute('aria-labelledby');
        if (labelledby) {
          const joined = labelledby
            .split(/\s+/)
            .map((name) => document.getElementById(name)?.textContent || '')
            .join(' ');
          const value = clean(joined);
          if (value) return value;
        }
        if (el.id) {
          try {
            const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            const value = clean(label?.textContent);
            if (value) return value;
          } catch {}
        }
        const wrapping = el.closest('label');
        if (wrapping) {
          const value = clean(wrapping.textContent);
          if (value) return value;
        }
        const tag = el.tagName.toLowerCase();
        const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
        if (tag === 'input' && ['submit', 'button', 'reset'].includes(type)) {
          const value = clean(el.getAttribute('value'));
          if (value) return value;
        }
        if (tag === 'button' || tag === 'a') {
          const value = clean(el.textContent) || clean(el.getAttribute('title'));
          if (value) return value;
        }
        if (tag === 'select') {
          const selected = (el as HTMLSelectElement).selectedOptions[0]?.textContent;
          const value =
            clean(el.getAttribute('name')) || clean(selected) || clean(el.getAttribute('title'));
          if (value) return value;
        }
        const value =
          clean(el.getAttribute('placeholder')) ||
          clean(el.getAttribute('title')) ||
          clean(el.getAttribute('name'));
        if (value) return value;
        if (tag === 'input' && ['checkbox', 'radio'].includes(type)) return type;
        return tag;
      };
      const controls: {
        selector: string;
        tag: string;
        type: string;
        label: string;
        name: string;
        autocomplete: string;
        options?: string[];
        checked?: boolean;
      }[] = [];
      const nodes = Array.from(
        document.querySelectorAll(
          'a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="tab"],[contenteditable="true"]',
        ),
      );
      for (const el of nodes) {
        if (controls.length >= 80) break;
        if (!visible(el)) continue;
        if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
        const nested = el.parentElement?.closest('button,a,[role="button"],[role="link"]');
        if (nested && nested !== el) continue;
        const tag = el.tagName.toLowerCase();
        let type = tag;
        if (tag === 'input') type = (el.getAttribute('type') || 'text').toLowerCase();
        else if (tag === 'button') type = (el as HTMLButtonElement).type || 'button';
        else if (tag === 'a') type = 'link';
        else if (tag === 'select') type = 'select';
        else if (tag === 'textarea') type = 'textarea';
        else if (el.getAttribute('role')) type = el.getAttribute('role')!.toLowerCase();
        else if (el.getAttribute('contenteditable') === 'true') type = 'contenteditable';
        const info: {
          selector: string;
          tag: string;
          type: string;
          label: string;
          name: string;
          autocomplete: string;
          options?: string[];
          checked?: boolean;
        } = {
          selector: selectorFor(el),
          tag,
          type,
          label: labelFor(el),
          name: clean(el.getAttribute('name')).toLowerCase(),
          autocomplete: clean(el.getAttribute('autocomplete')).toLowerCase(),
        };
        if (tag === 'select') {
          info.options = Array.from((el as HTMLSelectElement).options)
            .slice(0, 30)
            .map((option) => clean(option.label || option.textContent || option.value).slice(0, 80));
        }
        if (tag === 'input' && (type === 'checkbox' || type === 'radio'))
          info.checked = (el as HTMLInputElement).checked;
        controls.push(info);
      }
      const links = Array.from(document.querySelectorAll('a[href]'))
        .slice(0, 300)
        .map((node) => ({
          url: node.getAttribute('href') || '',
          label:
            clean(node.getAttribute('aria-label')) ||
            clean(node.textContent) ||
            clean(node.getAttribute('title')),
        }));
      const body = document.body.cloneNode(true) as HTMLElement;
      body
        .querySelectorAll(
          'script,style,template,iframe,noscript,input,textarea,select,option,[hidden],[aria-hidden=true]',
        )
        .forEach((node) => node.remove());
      const text = (body.textContent || '').replace(/\s+/gu, ' ').trim();
      return {
        title: document.title.slice(0, 200),
        text: text.slice(0, 6000),
        partial: text.length < 80 || text.length > 6000,
        links,
        controls,
      };
    });
    let afterUrl: string | null = null;
    try {
      const after = bridgeURL(tab.url());
      if (await this.#rawBridgeAllowed(after.href, state)) afterUrl = after.href;
    } catch {}
    if (afterUrl !== url) throw new Fault('STALE_PAGE', 'Halaman berubah.');
    const savedHosts = await this.#savedHosts();
    const links: Link[] = [];
    for (const candidate of bridgeLinkCandidates(data.links, url)) {
      let host: string;
      try {
        host = bridgeURL(candidate.url).hostname;
      } catch {
        continue;
      }
      if (
        !isAllowedHost(host) &&
        !state.credentialHosts.has(host) &&
        !this.#savedHostMatches(host, savedHosts)
      )
        continue;
      links.push(candidate);
      if (links.length >= 24) break;
    }
    const elements: ElementInfo[] = [];
    const map = new Map<number, BridgeElement>();
    data.controls.forEach((control, index) => {
      const element = index + 1;
      map.set(element, {
        selector: control.selector,
        tag: control.tag,
        type: control.type,
        label: control.label,
        name: control.name,
        autocomplete: control.autocomplete,
      });
      const info: ElementInfo = {
        element,
        tag: control.tag,
        type: control.type,
        label: control.label,
      };
      if (control.options) info.options = control.options;
      if (control.checked !== undefined) info.checked = control.checked;
      elements.push(info);
    });
    state.elements = map;
    return {
      title: data.title,
      text: data.text,
      partial: data.partial,
      links,
      mode: 'chromium',
      elements,
      url,
    };
  }
  async act(id: string, action: BridgeAction, signal: AbortSignal): Promise<Reading> {
    const tab = this.tabs.get(id);
    const state = this.#bridge.get(id);
    if (!tab || tab.isClosed() || !state)
      throw new Fault('NO_TAB', 'Buka halaman bridge terlebih dahulu.');
    const target = state.elements.get(action.element);
    if (!target) throw new Fault('STALE_PAGE', 'Baca ulang halaman dan pilih elemen baru.');
    signal.throwIfAborted();
    let previous: string | null = null;
    try {
      const current = bridgeURL(tab.url());
      if (await this.#rawBridgeAllowed(current.href, state)) previous = current.href;
    } catch {}
    const locator = tab.locator(target.selector).first();
    try {
      if (action.kind === 'fill') {
        if (target.tag === 'select' || target.tag === 'a' || target.tag === 'button')
          throw new Fault('INVALID', 'Elemen ini tidak dapat diisi teks.');
        if (target.tag === 'input' && target.type === 'password')
          throw new Fault('DENIED', 'Gunakan page_login untuk kolom sandi.');
        if (
          target.tag === 'input' &&
          ['checkbox', 'radio', 'file', 'submit', 'button', 'reset', 'hidden'].includes(target.type)
        )
          throw new Fault('INVALID', 'Elemen ini tidak dapat diisi teks.');
        await locator.fill(action.value ?? '', { timeout: 6000 });
      } else if (action.kind === 'select') {
        if (target.tag !== 'select') throw new Fault('INVALID', 'Elemen bukan pilihan select.');
        const value = action.value ?? '';
        try {
          await locator.selectOption({ label: value }, { timeout: 6000 });
        } catch {
          await locator.selectOption(value, { timeout: 6000 });
        }
      } else if (action.kind === 'click') {
        await locator.click({ timeout: 8000 });
      } else {
        throw new Fault('INVALID', 'Aksi tidak dikenal.');
      }
      signal.throwIfAborted();
      await tab.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
      signal.throwIfAborted();
      return await this.observe(id);
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      const allowedAfter = await this.#rawBridgeAllowed(tab.url(), state);
      if (!allowedAfter && previous) await this.#restoreBridge(tab, previous);
      if (e instanceof Fault && allowedAfter) throw e;
      throw new Fault(
        'FAILED',
        allowedAfter
          ? 'Aksi halaman gagal. Periksa sesi dan baca ulang halaman.'
          : 'Navigasi ke host tanpa izin atau kredensial Brave diblokir. Halaman sebelumnya dipulihkan.',
      );
    }
  }
  async login(id: string, signal: AbortSignal): Promise<Reading> {
    const tab = this.tabs.get(id);
    const state = this.#bridge.get(id);
    if (!tab || tab.isClosed() || !state)
      throw new Fault('NO_TAB', 'Buka halaman login terlebih dahulu.');
    const url = (await this.#bridgeCurrentURL(tab, state)).href;
    const previous = url;
    signal.throwIfAborted();
    const credential = await this.#credentials.find(url);
    if (!credential) {
      const host = new URL(url).hostname;
      throw new Fault('NO_CREDENTIAL', `Tidak ada kredensial Brave untuk ${host}.`);
    }
    signal.throwIfAborted();
    const username = credential.username;
    const password = credential.password;
    const filled: ('username' | 'password')[] = [];
    let submitted = false;
    const submit = async (form: LoginForm, includeUser: boolean, includePassword: boolean) => {
      let userLocator: Locator | undefined;
      let passwordLocator: Locator | undefined;
      if (includeUser && form.userField && username) {
        userLocator = tab.locator(form.userField.selector).first();
        await userLocator.fill(username, { timeout: 6000 });
        filled.push('username');
      }
      if (includePassword && form.passwordField && password) {
        passwordLocator = tab.locator(form.passwordField.selector).first();
        await passwordLocator.fill(password, { timeout: 6000 });
        filled.push('password');
      }
      const entry = passwordLocator ?? userLocator;
      if (!entry) throw new Fault('NO_FORM', 'Tidak menemukan kolom login yang dapat diisi.');
      if (form.submitButton) {
        await tab.locator(form.submitButton.selector).first().click({ timeout: 8000 });
      } else {
        await entry.press('Enter', { timeout: 6000 });
      }
      submitted = true;
      signal.throwIfAborted();
      await tab.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
    };
    const blockedMessage =
      'Navigasi login ke host tanpa izin atau kredensial Brave diblokir. Halaman sebelumnya dipulihkan.';
    try {
      const first = loginFormFor(state);
      if (first.passwordField && password) {
        await submit(first, true, true);
      } else if (!first.passwordField && first.userField && username) {
        await submit(first, true, false);
        signal.throwIfAborted();
        await this.observe(id);
        signal.throwIfAborted();
        let next = loginFormFor(state);
        if (!next.passwordField) {
          const appeared = await tab
            .locator('input[type="password"]')
            .first()
            .waitFor({ state: 'visible', timeout: 1200 })
            .then(
              () => true,
              () => false,
            );
          if (appeared) {
            await this.observe(id);
            signal.throwIfAborted();
            next = loginFormFor(state);
          }
        }
        if (next.passwordField && password) {
          const current = bridgeURL(tab.url());
          if (credentialOriginMatches(current.hostname, credential.origin))
            await submit(next, false, true);
        }
      } else {
        throw new Fault('NO_FORM', 'Tidak menemukan kolom login yang dapat diisi.');
      }
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      const allowedAfter = await this.#rawBridgeAllowed(tab.url(), state);
      if (!allowedAfter && previous) await this.#restoreBridge(tab, previous);
      if (e instanceof Fault && allowedAfter) throw e;
      throw new Fault(
        'LOGIN_FAILED',
        allowedAfter
          ? 'Login Brave gagal diisi atau dikirim. Periksa halaman.'
          : blockedMessage,
      );
    } finally {
      credential.password = '';
    }
    signal.throwIfAborted();
    let page: Reading;
    try {
      page = await this.observe(id);
    } catch (e) {
      if (e instanceof Fault) {
        const allowedAfter = await this.#rawBridgeAllowed(tab.url(), state);
        if (!allowedAfter && previous) {
          await this.#restoreBridge(tab, previous);
          throw new Fault('LOGIN_FAILED', blockedMessage);
        }
        throw e;
      }
      throw new Fault('LOGIN_FAILED', 'Hasil login tidak dapat dibaca.');
    }
    return {
      ...page,
      login: { source: 'brave', profile: credential.profile, filled, submitted },
    };
  }
  async show(id: string) {
    const tab = this.tabs.get(id);
    if (!tab) throw new Fault('NO_TAB', 'Tab belum dibuka.');
    await tab.bringToFront();
  }
  async close(id: string) {
    const tab = this.tabs.get(id);
    this.tabs.delete(id);
    this.#bridge.delete(id);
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
