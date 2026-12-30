import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  definitions,
  request,
  failure,
  Fault,
  type Action,
  type Args,
  type BridgeAction,
  type Result,
} from './common.ts';
import { bridgeTarget, bridgeURL, checked, read, type Reading } from './reader.ts';

export interface Desktop {
  open(id: string, url: string, signal: AbortSignal): Promise<Reading>;
  openBridge?(id: string, url: string, signal: AbortSignal): Promise<Reading>;
  act?(id: string, action: BridgeAction, signal: AbortSignal): Promise<Reading>;
  login?(id: string, signal: AbortSignal): Promise<Reading>;
  canBridge?(url: string): Promise<boolean>;
  observe(id: string): Promise<Reading>;
  show(id: string): Promise<void>;
  close(id: string): Promise<void>;
}
type Evidence = Pick<Reading, 'title' | 'url' | 'mode' | 'partial'> & {
  observed_at: string;
  excerpt: string;
};
type SessionMode = 'read' | 'bridge';
type Grants = { write: boolean; credentialHosts: Set<string> };
type Session = {
  id: string;
  owner: string;
  label: string;
  task: string;
  mode: SessionMode;
  grants: Grants;
  rev: number;
  last: number;
  state: 'agent' | 'human';
  stop: AbortController;
  busy: boolean;
  evidence: Evidence[];
  page?: Reading;
};
function freshGrants(): Grants {
  return { write: false, credentialHosts: new Set() };
}
export class Controller {
  #sessions = new Map<string, Session>();
  #desktop?: Desktop;
  #read: typeof read;
  #enabled = true;
  #onEnabled?: (enabled: boolean) => void | Promise<void>;
  constructor(
    desktop?: Desktop,
    reader = read,
    onEnabled?: (enabled: boolean) => void | Promise<void>,
  ) {
    this.#desktop = desktop;
    this.#read = reader;
    this.#onEnabled = onEnabled;
  }
  get enabled() {
    return this.#enabled;
  }
  #bridgeState(s: Session) {
    if (s.mode !== 'bridge') return undefined;
    const host = s.page ? new URL(s.page.url).hostname : '';
    return { write: s.grants.write, credential: !!host && s.grants.credentialHosts.has(host) };
  }
  async #bridgeAllowed(desktop: Desktop, url: string) {
    if (desktop.canBridge) return await desktop.canBridge(url);
    try {
      bridgeTarget(url);
      return true;
    } catch {
      return false;
    }
  }
  #bridgeDenied() {
    return new Fault(
      'DENIED',
      'Host tidak termasuk allowed-hosts.json atau kredensial Brave yang tersimpan.',
    );
  }
  async setEnabled(enabled: boolean, notify = true) {
    this.#enabled = enabled;
    if (!enabled) await this.expire(Infinity);
    if (notify) await this.#onEnabled?.(enabled);
  }
  async call(raw: unknown): Promise<Result> {
    try {
      const r = request.parse(raw);
      if (r.expires < Date.now()) throw new Fault('TIMEOUT', 'Permintaan sudah kedaluwarsa.');
      if (!this.#enabled) {
        if (r.tool === 'disconnect') return { ok: true };
        throw new Fault(
          'DISABLED',
          'Lintas agen sedang dimatikan. Nyalakan di panel atau dengan ./lintas on.',
        );
      }
      const active = [...this.#sessions.values()].find((s) => s.owner === r.owner);
      if (r.tool === 'disconnect') {
        if (active) await this.#remove(active);
        return { ok: true };
      }
      const a = z.object(definitions[r.tool].shape).strict().parse(r.args) as Args;
      if (r.tool === 'session_open') {
        if (active || this.#sessions.size >= 2)
          throw new Fault('BUSY', 'Kapasitas dua sesi, satu per klien. Tutup sesi yang sudah selesai.');
        const s: Session = {
          id: randomUUID(),
          owner: r.owner,
          label: r.label,
          task: a.task!,
          mode: a.mode ?? 'read',
          grants: freshGrants(),
          rev: 1,
          last: Date.now(),
          state: 'agent',
          stop: new AbortController(),
          busy: false,
          evidence: [],
        };
        this.#sessions.set(s.id, s);
        return { ok: true, id: s.id, desktop: !!this.#desktop, mode: s.mode };
      }
      if (!active || a.id !== active.id)
        throw new Fault('DENIED', 'Sesi tidak tersedia untuk klien ini.');
      const s = active;
      s.last = Date.now();
      if (r.tool === 'session_status')
        return {
          ok: true,
          id: s.id,
          state: s.state,
          busy: s.busy,
          revision: s.rev,
          desktop: !!this.#desktop,
          mode: s.mode,
          bridge: this.#bridgeState(s),
        };
      if (s.state === 'human')
        throw new Fault('NEEDS_USER', 'Pengguna memegang kendali. Tunggu pengguna melanjutkan sesi.');
      if (r.tool === 'session_pause') return await this.control(s.id, 'take');
      if (r.tool === 'session_close') {
        await this.#remove(s);
        return { ok: true };
      }
      if (s.busy) throw new Fault('BUSY', 'Tunggu operasi sebelumnya selesai.');
      if (r.tool === 'evidence_export') return { ok: true, sources: s.evidence.slice() };

      const interactive = r.tool === 'page_fill' || r.tool === 'page_select' || r.tool === 'page_click';
      const login = r.tool === 'page_login';
      if (s.mode === 'read' && (interactive || login))
        throw new Fault('DENIED', 'Alat ini hanya untuk sesi bridge. Buka sesi dengan mode bridge.');
      if (s.mode === 'bridge' && r.tool === 'page_read')
        throw new Fault('DENIED', 'Sesi bridge memakai page_open atau page_observe, bukan page_read.');

      let mode: 'html' | 'chromium' = r.tool === 'page_read' ? 'html' : 'chromium';
      let target = a.url;
      if (r.tool === 'page_follow') {
        const link = s.page?.links[a.link! - 1];
        if (a.revision !== s.rev || !link || !s.page)
          throw new Fault('STALE_PAGE', 'Baca ulang halaman dan pilih tautan baru.');
        mode = s.mode === 'bridge' ? 'chromium' : s.page.mode;
        target = link.url;
      }
      const bridgeNav = s.mode === 'bridge' && (r.tool === 'page_open' || r.tool === 'page_follow');
      if (target) target = bridgeNav ? bridgeURL(target).href : checked(target).href;
      const desktop = this.#desktop;
      if (mode === 'chromium' && !desktop)
        throw new Fault(
          'NO_BROWSER',
          'Mulai mode desktop dengan ./lintas start atau gunakan page_read.',
        );
      if (bridgeNav && !desktop?.openBridge)
        throw new Fault('NO_BROWSER', 'Mode desktop tidak mendukung sesi bridge.');
      if (bridgeNav && desktop && target && !(await this.#bridgeAllowed(desktop, target)))
        throw this.#bridgeDenied();
      if (interactive || login) {
        if (!desktop?.act || !desktop?.login)
          throw new Fault('NO_BROWSER', 'Mode desktop tidak mendukung interaksi bridge.');
        if (interactive) {
          if (!s.grants.write)
            throw new Fault(
              'NEEDS_APPROVAL',
              'Pengguna perlu menekan Izinkan interaksi di panel Lintas sebelum agen mengisi atau mengklik halaman.',
            );
          if (
            a.revision !== s.rev ||
            !s.page?.elements?.some((element) => element.element === a.element)
          )
            throw new Fault('STALE_PAGE', 'Baca ulang halaman dan pilih elemen baru.');
        }
        if (login) {
          if (!s.page) throw new Fault('NO_TAB', 'Buka dan amati halaman login terlebih dahulu.');
          let host: string;
          try {
            const active = bridgeURL(s.page.url);
            if (!(await this.#bridgeAllowed(desktop, active.href))) throw this.#bridgeDenied();
            host = active.hostname;
          } catch (e) {
            if (e instanceof Fault && e.code === 'DENIED') throw e;
            throw new Fault('DENIED', 'Halaman aktif bukan halaman bridge yang diizinkan.');
          }
          if (!s.grants.credentialHosts.has(host))
            throw new Fault(
              'NEEDS_APPROVAL',
              `Pengguna perlu menekan Izinkan kredensial Brave di panel Lintas untuk ${host}.`,
            );
        }
      }

      const signal = s.stop.signal;
      s.busy = true;
      try {
        if (r.tool === 'page_follow' && mode === 'chromium') {
          const current = await desktop!.observe(s.id);
          if (
            signal.aborted ||
            current.url !== s.page?.url ||
            current.links[a.link! - 1]?.url !== target
          )
            throw new Fault('STALE_PAGE', 'Tautan berubah. Baca ulang halaman.');
        }
        s.rev++;
        s.page = undefined;
        let page: Reading;
        if (interactive) {
          const action: BridgeAction = {
            kind: r.tool === 'page_fill' ? 'fill' : r.tool === 'page_select' ? 'select' : 'click',
            element: a.element!,
            ...(r.tool === 'page_fill' || r.tool === 'page_select' ? { value: a.value } : {}),
          };
          page = await desktop!.act!(s.id, action, signal);
        } else if (login) {
          page = await desktop!.login!(s.id, signal);
        } else if (mode === 'html') {
          page = await this.#read(target!, signal);
        } else if (target) {
          page = bridgeNav
            ? await desktop!.openBridge!(s.id, target, signal)
            : await desktop!.open(s.id, target, signal);
        } else {
          page = await desktop!.observe(s.id);
        }
        if (signal.aborted) throw signal.reason;
        if (Date.now() > r.expires)
          throw new Fault('TIMEOUT', 'Periksa keadaan terakhir sebelum mencoba lagi.');
        s.page = page;
        const { url, title, partial } = page;
        const observed_at = new Date().toISOString();
        const evidence = {
          url,
          title,
          observed_at,
          mode: page.mode,
          partial,
          excerpt: page.text.slice(0, 600),
        };
        s.evidence = [...s.evidence.filter((e) => e.url !== url), evidence].slice(-12);
        return {
          ok: true,
          id: s.id,
          revision: s.rev,
          ...page,
          links: page.links.map((l, i) => ({ link: i + 1, ...l })),
          observed_at,
          untrusted: true,
        };
      } catch (e) {
        if (signal.aborted) throw new Fault('INTERRUPTED', 'Kendali sudah berpindah. Hasil dibuang.');
        if (e instanceof Error && e.name === 'TimeoutError')
          throw new Fault('TIMEOUT', 'Waktu baca habis.');
        throw e;
      } finally {
        s.busy = false;
      }
    } catch (e) {
      return failure(e);
    }
  }
  list() {
    return [...this.#sessions.values()].map((s) => ({
      id: s.id,
      label: s.label,
      task: s.task,
      state: s.state,
      busy: s.busy,
      sources: s.evidence.length,
      host: s.page ? new URL(s.page.url).hostname : '',
      mode: s.page?.mode,
      sessionMode: s.mode,
      bridge: this.#bridgeState(s),
      rev: s.rev,
    }));
  }
  async control(id: string, action: Action): Promise<Result> {
    const s = this.#sessions.get(id);
    if (!s) return failure(new Fault('GONE', 'Sesi sudah ditutup.'));
    if (action === 'close') {
      await this.#remove(s);
      return { ok: true };
    }
    if (action === 'show') {
      if (!this.#desktop) throw new Fault('NO_BROWSER', 'Mode baca aktif.');
      await this.#desktop.show(s.id);
      return { ok: true };
    }
    if (action === 'allowWrite' || action === 'allowCredential') {
      if (s.mode !== 'bridge') throw new Fault('DENIED', 'Izin hanya berlaku untuk sesi bridge.');
      if (s.state === 'human') throw new Fault('NEEDS_USER', 'Kendali sedang di pengguna.');
      if (action === 'allowWrite') s.grants.write = true;
      else {
        if (!s.page) throw new Fault('NO_TAB', 'Buka halaman login terlebih dahulu.');
        let host: string;
        try {
          const active = bridgeURL(s.page.url);
          if (this.#desktop && !(await this.#bridgeAllowed(this.#desktop, active.href)))
            throw this.#bridgeDenied();
          host = active.hostname;
        } catch (e) {
          if (e instanceof Fault && e.code === 'DENIED') throw e;
          throw new Fault('DENIED', 'Halaman aktif tidak diizinkan.');
        }
        s.grants.credentialHosts.add(host);
      }
      s.last = Date.now();
      return { ok: true, grants: this.#bridgeState(s) };
    }
    if (action === 'resume' && s.busy)
      throw new Fault('BUSY', 'Tunggu operasi lama berhenti sebelum melanjutkan.');
    if (action !== 'resume' && action !== 'take') throw new Fault('DENIED', 'Aksi tidak tersedia.');
    s.state = action === 'take' ? 'human' : 'agent';
    s.grants = freshGrants();
    s.stop.abort();
    s.stop = new AbortController();
    s.rev++;
    s.last = Date.now();
    s.page = undefined;
    if (action === 'take') await this.#desktop?.show(s.id).catch(() => {});
    return { ok: true, state: s.state };
  }
  async #remove(s: Session) {
    this.#sessions.delete(s.id);
    s.stop.abort();
    await this.#desktop?.close(s.id);
  }
  async expire(before: number) {
    await Promise.all(
      [...this.#sessions.values()].filter((s) => s.last < before).map((s) => this.#remove(s)),
    );
  }
}
