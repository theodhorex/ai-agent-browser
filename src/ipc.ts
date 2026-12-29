// Local, short-lived messages published by atomic rename. No TCP listener or debugging port.
import { lstatSync, readFileSync, writeFileSync, renameSync, rmSync, watch, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Fault, failure, type Request, type Result } from './common.ts';
const dir = process.env.LINTAS_RUNTIME!;
const path = (name: string) => join(dir, name);
const match = /^lintas-[a-f0-9-]{36}\.(req|res|tmp)$/;
function safe() {
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid!() || info.mode & 0o077)
    throw new Fault('DENIED', 'Direktori layanan tidak privat.');
}
function publish(name: string, content: string) {
  const temp = path('lintas-' + randomUUID() + '.tmp');
  writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
  renameSync(temp, path(name));
}
function message(name: string, limit: number) {
  try {
    const info = lstatSync(path(name));
    if (!info.isFile() || info.size > limit) throw Error();
    return JSON.parse(readFileSync(path(name), 'utf8'));
  } finally {
    rmSync(path(name), { force: true });
  }
}
export function serve(handle: (v: unknown) => Promise<Result>) {
  safe();
  const generation = randomUUID();
  let closed = false;
  const cleanup = () => {
    for (const f of readdirSync(dir)) if (match.test(f)) rmSync(path(f), { force: true });
  };
  cleanup();
  async function consume(name: string) {
    if (closed || !match.test(name) || !name.endsWith('.req')) return;
    let msg;
    try {
      msg = message(name, 16384);
    } catch {
      return;
    }
    if (msg?.generation !== generation || closed) return;
    const answer = await handle(msg.request).catch(failure);
    if (closed) return;
    const reply = name.slice(0, -4) + '.res';
    publish(reply, JSON.stringify(answer));
    setTimeout(() => rmSync(path(reply), { force: true }), 30000).unref();
  }
  const watcher = watch(dir, (_event, file) => {
    if (file) void consume(file);
  });
  const sweep = setInterval(() => {
    for (const name of readdirSync(dir)) void consume(name);
  }, 1000);
  publish('ready', generation);
  return () => {
    closed = true;
    watcher.close();
    clearInterval(sweep);
    rmSync(path('ready'), { force: true });
    cleanup();
  };
}
export function connect(label: string) {
  const owner = randomUUID();
  let generation: string | undefined;
  let used = false;
  return async function send(tool: string, args: unknown = {}): Promise<Result> {
    try {
      if (tool === 'disconnect' && !used) return { ok: true };
      safe();
      const current = readFileSync(path('ready'), 'utf8');
      if (current !== generation && generation && tool !== 'session_open')
        throw new Fault('RESTARTED', 'Layanan dimulai ulang. Buka sesi baru.');
      generation = current;
      const id = 'lintas-' + randomUUID(),
        reply = id + '.res',
        start = Date.now();
      const timeout = tool === 'disconnect' ? 1000 : 25000;
      const request = { owner, label, tool: tool as Request['tool'], args, expires: start + timeout };
      const data = JSON.stringify({ generation, request });
      if (Buffer.byteLength(data) > 16384) throw new Fault('LIMIT', 'Permintaan terlalu panjang.');
      return await new Promise<Result>((resolve, reject) => {
        const finish = () => {
          watcher.close();
          clearInterval(poll);
        };
        function check() {
          try {
            lstatSync(path(reply));
            const result = message(reply, 128000);
            finish();
            resolve(result);
            return;
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
              finish();
              reject(e);
              return;
            }
          }
          let alive = false;
          try {
            alive = readFileSync(path('ready'), 'utf8') === current;
          } catch {}
          if (!alive) {
            finish();
            rmSync(path(id + '.req'), { force: true });
            reject(
              new Fault(
                'RESTARTED',
                'Layanan terputus. Periksa hasil terakhir sebelum memulai sesi baru.',
              ),
            );
            return;
          }
          if (Date.now() - start > timeout) {
            finish();
            rmSync(path(id + '.req'), { force: true });
            reject(new Fault('TIMEOUT', 'Layanan tidak menjawab. Periksa sesi sebelum mengulang.'));
          }
        }
        const watcher = watch(dir, (_event, file) => {
          if (file === reply) check();
        });
        const poll = setInterval(check, 125);
        try {
          publish(id + '.req', data);
          used = true;
        } catch (e) {
          finish();
          reject(e);
        }
      });
    } catch (e) {
      return failure(
        e instanceof Fault
          ? e
          : new Fault('OFFLINE', 'Jalankan ./lintas start atau ./lintas reader di terminal lain.'),
      );
    }
  };
}
