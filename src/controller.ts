import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { definitions, request, failure, Fault, type Action, type Args, type Result } from './common.ts';
import { checked, read, type Reading } from './reader.ts';

export interface Desktop {
  open(id: string, url: string, signal: AbortSignal): Promise<Reading>;
  observe(id: string): Promise<Reading>;
  show(id: string): Promise<void>;
  close(id: string): Promise<void>;
}
type Evidence = Pick<Reading, 'title' | 'url' | 'mode' | 'partial'> & {
  observed_at: string;
  excerpt: string;
};
type Session = {
  id: string;
  owner: string;
  label: string;
  task: string;
  rev: number;
  last: number;
  state: 'agent' | 'human';
  stop: AbortController;
  busy: boolean;
  evidence: Evidence[];
  page?: Reading;
};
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
          rev: 1,
          last: Date.now(),
          state: 'agent',
          stop: new AbortController(),
          busy: false,
          evidence: [],
        };
        this.#sessions.set(s.id, s);
        return { ok: true, id: s.id, desktop: !!this.#desktop };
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
      let mode: 'html' | 'chromium' = r.tool === 'page_read' ? 'html' : 'chromium';
      let target = a.url;
      if (r.tool === 'page_follow') {
        const link = s.page?.links[a.link! - 1];
        if (a.revision !== s.rev || !link || !s.page)
          throw new Fault('STALE_PAGE', 'Baca ulang halaman dan pilih tautan baru.');
        mode = s.page.mode;
        target = link.url;
      }
      if (target) target = checked(target).href;
      const desktop = this.#desktop;
      if (mode === 'chromium' && !desktop)
        throw new Fault(
          'NO_BROWSER',
          'Mulai mode desktop dengan ./lintas start atau gunakan page_read.',
        );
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
        const page =
          mode === 'html'
            ? await this.#read(target!, signal)
            : target
              ? await desktop!.open(s.id, target, signal)
              : await desktop!.observe(s.id);
        if (signal.aborted) throw signal.reason;
        if (Date.now() > r.expires)
          throw new Fault('TIMEOUT', 'Periksa keadaan terakhir sebelum mencoba lagi.');
        s.page = page;
        const { url, title, partial } = page;
        const observed_at = new Date().toISOString();
        const evidence = { url, title, observed_at, mode, partial, excerpt: page.text.slice(0, 600) };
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
    if (action === 'resume' && s.busy)
      throw new Fault('BUSY', 'Tunggu operasi lama berhenti sebelum melanjutkan.');
    if (action !== 'resume' && action !== 'take') throw new Fault('DENIED', 'Aksi tidak tersedia.');
    s.state = action === 'take' ? 'human' : 'agent';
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
