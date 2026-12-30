import { readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { Fault, demoHost } from './common.ts';

const allowed: string[] = JSON.parse(
  readFileSync(new URL('../allowed-hosts.json', import.meta.url), 'utf8'),
);
const hosts = new Set([...allowed, demoHost]);
const maxBody = 2 * 1024 * 1024;
const samples = new Map(
  ['/aturan', '/galeri'].map((k) => [
    k,
    readFileSync(new URL('../samples' + k + '.html', import.meta.url)),
  ]),
);

export function checked(raw: string, base?: string) {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    throw new Fault('DENIED', 'Alamat tidak valid.');
  }
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    isIP(u.hostname) ||
    !hosts.has(u.hostname) ||
    u.href.length > 1500 ||
    u.search
  ) {
    throw new Fault(
      'DENIED',
      'Pakai URL HTTPS publik dari allowed-hosts.json tanpa parameter, port atau kredensial.',
    );
  }
  u.hash = '';
  return u;
}
export function bridgeURL(raw: string, base?: string) {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    throw new Fault('DENIED', 'Alamat tidak valid.');
  }
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    isIP(u.hostname) ||
    !u.hostname ||
    u.href.length > 1500
  ) {
    throw new Fault('DENIED', 'Pakai URL HTTPS publik tanpa port atau kredensial.');
  }
  return u;
}
export function bridgeTarget(raw: string, base?: string) {
  const u = bridgeURL(raw, base);
  if (!isAllowedHost(u.hostname)) {
    throw new Fault(
      'DENIED',
      'Host tidak termasuk allowed-hosts.json atau kredensial Brave yang tersimpan.',
    );
  }
  return u;
}
export function isAllowedHost(hostname: string) {
  return hosts.has(hostname.toLowerCase());
}
const hostChecks = new Map<string, Promise<boolean>>();
export async function publicHostname(hostname: string) {
  const host = hostname.toLowerCase();
  if (!host || isIP(host) || host.length > 253) return false;
  let check = hostChecks.get(host);
  if (!check) {
    check = Promise.race([
      lookup(host, { all: true }).then((addresses) => {
        pickPublicDestination(addresses);
        return true;
      }),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2500)),
    ]).catch(() => false);
    if (hostChecks.size > 200) hostChecks.clear();
    hostChecks.set(host, check);
  }
  return check;
}
export function publicAddress(ip: string) {
  if (!isIP(ip) || ip.includes('%') || /^198\.(18|19)\./.test(ip)) return false;
  const a = ipaddr.parse(ip);
  return a.range() === 'unicast' && (a.kind() === 'ipv4' || /^[23]/i.test(a.toNormalizedString()));
}
export function pickPublicDestination(addresses: { address: string; family: number }[]) {
  // Local resolvers may return private or translation addresses next to public ones.
  // Discard those and pin only an address that passed the public-range check.
  const valid = addresses.filter(
    (a) =>
      (a.family === 4 || a.family === 6) &&
      a.family === isIP(a.address) &&
      publicAddress(a.address),
  );
  if (!valid.length) throw new Fault('DENIED', 'Alamat jaringan tidak diizinkan.');
  return valid.find((a) => a.family === 4) ?? valid[0];
}
export type Resource = { body: Buffer; type: string; status: number; url: string; location?: string };
export async function resource(raw: string, signal: AbortSignal): Promise<Resource> {
  const u = checked(raw);
  signal.throwIfAborted();
  if (u.hostname === demoHost) {
    const body = samples.get(u.pathname);
    if (!body) throw new Fault('NOT_FOUND', 'Pilih /aturan atau /galeri untuk demo.');
    return { body, type: 'text/html; charset=utf-8', status: 200, url: u.href };
  }
  const addresses = await Promise.race([
    lookup(u.hostname, { all: true }),
    new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    ),
  ]);
  // Pin a validated public destination, keeping the original TLS hostname and certificate checks.
  const dest = pickPublicDestination(addresses);
  return new Promise((resolve, reject) => {
    const req = get(
      u,
      {
        agent: false,
        signal,
        family: dest.family,
        lookup: (_host, _options, done) => done(null, dest.address, dest.family),
        headers: { 'user-agent': 'LintasBrowser/0.5 (public research)', 'accept-encoding': 'identity' },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.on('error', reject);
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          try {
            const location = checked(res.headers.location, u.href).href;
            resolve({ url: u.href, status, type: 'text/plain', body: Buffer.alloc(0), location });
          } catch (e) {
            reject(e);
          }
          res.destroy();
          return;
        }
        if (status !== 200 || (res.headers['content-encoding'] ?? 'identity') !== 'identity') {
          reject(
            new Fault(
              'SOURCE_UNAVAILABLE',
              'Sumber tidak tersedia untuk pembacaan publik. HTTP ' + status,
            ),
          );
          res.destroy();
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBody) res.destroy(new Fault('LIMIT', 'Sumber melebihi 2 MiB.'));
          else chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({
            url: u.href,
            status,
            body: Buffer.concat(chunks),
            type: res.headers['content-type'] ?? '',
          }),
        );
      },
    );
    req.on('error', reject);
  });
}

export type Link = { label: string; url: string };
export type ElementInfo = {
  element: number;
  tag: string;
  type: string;
  label: string;
  options?: string[];
  checked?: boolean;
};
export type LoginInfo = {
  source: 'brave';
  profile: string;
  filled: ('username' | 'password')[];
  submitted: boolean;
};
export type Reading = {
  url: string;
  title: string;
  text: string;
  links: Link[];
  mode: 'html' | 'chromium';
  partial: boolean;
  elements?: ElementInfo[];
  login?: LoginInfo;
};
export function linksOnPage(items: Link[], base: string, allowQuery = false) {
  const validate = allowQuery ? bridgeTarget : checked;
  const found = new Map<string, Link>();
  for (const { label, url } of items) {
    if (!label.trim() || !url || url.startsWith('#')) continue;
    try {
      const href = validate(url, base).href;
      if (href !== base && !found.has(href))
        found.set(href, { url: href, label: label.trim().slice(0, 100) });
    } catch {
      continue;
    }
    if (found.size >= 24) break;
  }
  return [...found.values()];
}
export function bridgeLinkCandidates(items: Link[], base: string, limit = 300) {
  const found = new Map<string, Link>();
  for (const { label, url } of items) {
    if (!label.trim() || !url || url.startsWith('#')) continue;
    try {
      const href = bridgeURL(url, base).href;
      if (href !== base && !found.has(href))
        found.set(href, { url: href, label: label.trim().slice(0, 100) });
    } catch {
      continue;
    }
    if (found.size >= limit) break;
  }
  return [...found.values()];
}
type Node = DefaultTreeAdapterMap['node'];
const omit = new Set([
  'script',
  'style',
  'template',
  'iframe',
  'object',
  'svg',
  'noscript',
  'form',
  'input',
  'textarea',
  'button',
  'select',
]);
export function extract(html: string, url: string): Reading {
  const tree = parse(html);
  const links: Link[] = [];
  let title = '';
  function visit(n: Node, depth: number): string {
    if (depth > 128) return '';
    if ('value' in n && n.nodeName === '#text') return n.value;
    if (!('childNodes' in n)) return '';
    const attr = (key: string) =>
      'attrs' in n ? n.attrs.find((a) => a.name === key)?.value : undefined;
    if (omit.has(n.nodeName) || attr('hidden') !== undefined || attr('aria-hidden') === 'true')
      return '';
    const s = n.childNodes
      .map((c) => visit(c, depth + 1))
      .join(' ')
      .trim();
    if (n.nodeName === 'title') {
      title = s.slice(0, 200);
      return '';
    }
    if (n.nodeName === 'a' && attr('href') && links.length < 300)
      links.push({ label: s, url: attr('href')! });
    return s;
  }
  const text = visit(tree, 0).replace(/\s+/gu, ' ').trim();
  return {
    url,
    title,
    text: text.slice(0, 6000),
    links: linksOnPage(links, url),
    mode: 'html',
    partial: text.length < 80 || text.length > 6000,
  };
}
export async function loadDocument(
  raw: string,
  stop: AbortSignal,
  fetchResource = resource,
): Promise<Resource> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(12000)]);
  let next = checked(raw).href;
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted();
    const r = await fetchResource(next, signal);
    if (r.location) {
      next = checked(r.location, next).href;
      continue;
    }
    if (!/^text\/html\b/i.test(r.type)) throw new Fault('UNSUPPORTED', 'Sumber bukan HTML.');
    return r;
  }
  throw new Fault('LIMIT', 'Terlalu banyak pengalihan.');
}

export async function read(raw: string, stop: AbortSignal): Promise<Reading> {
  const doc = await loadDocument(raw, stop);
  return extract(doc.body.toString('utf8'), doc.url);
}
