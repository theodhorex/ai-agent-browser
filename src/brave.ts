import { spawnSync } from 'node:child_process';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type BraveCredential = {
  username: string;
  password: string;
  origin: string;
  profile: string;
};

export interface CredentialProvider {
  find(rawUrl: string): Promise<BraveCredential | null>;
  /** Origin hostnames that have saved logins; never usernames or passwords. */
  savedHosts?(): Promise<string[]>;
}

type BraveOptions = {
  root?: string;
  profile?: string;
  secret?: () => string | null;
};

type LoginRow = {
  origin_url?: unknown;
  username_value?: unknown;
  password_value?: unknown;
  date_last_used?: unknown;
};

const salt = 'saltysalt';
const iv = Buffer.alloc(16, 0x20);
const decoder = new TextDecoder('utf-8', { fatal: true });

export function braveRoot() {
  if (process.env.LINTAS_BRAVE_DIR) return resolve(process.env.LINTAS_BRAVE_DIR);
  const base = process.env.XDG_CONFIG_HOME
    ? resolve(process.env.XDG_CONFIG_HOME)
    : join(homedir(), '.config');
  return join(base, 'BraveSoftware', 'Brave-Browser');
}

export function decryptBravePassword(value: Uint8Array, secret: string): Buffer | null {
  const blob = Buffer.from(value);
  if (blob.length < 3 || !/^v1[01]$/.test(blob.subarray(0, 3).toString('latin1'))) return null;
  try {
    const key = pbkdf2Sync(secret, salt, 1, 16, 'sha1');
    const decipher = createDecipheriv('aes-128-cbc', key, iv);
    const plain = Buffer.concat([decipher.update(blob.subarray(3)), decipher.final()]);
    if (!plain.length) return null;
    decoder.decode(plain);
    return plain;
  } catch {
    return null;
  }
}

function readKeyringSecret() {
  if (process.platform !== 'linux') return null;
  // Never pass this through a shell or log stderr: the output is the OS keyring secret.
  const result = spawnSync('secret-tool', ['lookup', 'application', 'brave'], {
    encoding: 'utf8',
    timeout: 2500,
    maxBuffer: 2048,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0 || !result.stdout) return null;
  const secret = result.stdout.trim();
  return secret || null;
}

export function sameCredentialHost(targetHost: string, originHost: string) {
  const host = targetHost.toLowerCase();
  const origin = originHost.toLowerCase();
  if (!host || !origin) return false;
  if (host === origin) return true;
  const bare = (value: string) =>
    value.startsWith('www.') && !value.slice(4).startsWith('www.') ? value.slice(4) : null;
  const hostBase = bare(host);
  const originBase = bare(origin);
  return (hostBase !== null && hostBase === origin) || (originBase !== null && originBase === host);
}

function originHostname(rawOrigin: string) {
  let origin: URL;
  try {
    origin = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.port ||
    !origin.hostname
  )
    return null;
  return origin.hostname.toLowerCase();
}

export function credentialOriginMatches(targetHost: string, rawOrigin: string) {
  const host = originHostname(rawOrigin);
  return !!host && sameCredentialHost(targetHost, host);
}

async function readOrigins(database: string): Promise<string[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(database, { readOnly: true });
      db.exec('PRAGMA query_only = ON');
      const rows = db.prepare('SELECT origin_url FROM logins').all() as {
        origin_url?: unknown;
      }[];
      return rows
        .map((row) => (typeof row.origin_url === 'string' ? row.origin_url : ''))
        .filter(Boolean);
    } catch {
      if (attempt === 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, 40));
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }
  return [];
}

async function readRows(database: string): Promise<{ rows: LoginRow[]; profile: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(database, { readOnly: true });
      db.exec('PRAGMA query_only = ON');
      const rows = db
        .prepare(
          'SELECT origin_url, username_value, password_value, CAST(date_last_used AS REAL) AS date_last_used FROM logins',
        )
        .all() as LoginRow[];
      return { rows, profile: basename(resolve(database, '..')) };
    } catch {
      if (attempt === 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, 40));
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }
  return { rows: [], profile: '' };
}

export class BraveBridge implements CredentialProvider {
  #root?: string;
  #profile?: string;
  #secret?: () => string | null;

  constructor(options: BraveOptions = {}) {
    this.#root = options.root;
    this.#profile = options.profile;
    this.#secret = options.secret;
  }

  #rootDirectory() {
    return this.#root ? resolve(this.#root) : braveRoot();
  }

  #profileName() {
    const selected = this.#profile ?? process.env.LINTAS_BRAVE_PROFILE;
    return selected ? basename(selected) : '';
  }

  #databases() {
    const root = this.#rootDirectory();
    if (!existsSync(root)) return [];
    const selected = this.#profileName();
    if (selected) {
      const database = join(root, selected, 'Login Data');
      return existsSync(database) ? [database] : [];
    }
    try {
      return readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(root, entry.name, 'Login Data'))
        .filter((database) => existsSync(database))
        .sort((a, b) => {
          const left = basename(resolve(a, '..'));
          const right = basename(resolve(b, '..'));
          if (left === 'Default') return -1;
          if (right === 'Default') return 1;
          return left.localeCompare(right);
        });
    } catch {
      return [];
    }
  }

  #secrets() {
    const candidates: string[] = [];
    const stored = this.#secret ? this.#secret() : readKeyringSecret();
    if (stored) candidates.push(stored);
    // Chromium falls back to this built-in key when no OS keyring item exists.
    if (!candidates.includes('peanuts')) candidates.push('peanuts');
    return candidates;
  }

  async savedHosts(): Promise<string[]> {
    const found = new Set<string>();
    for (const database of this.#databases()) {
      for (const raw of await readOrigins(database)) {
        const host = originHostname(raw);
        if (host) found.add(host);
      }
    }
    return [...found].sort();
  }

  async find(rawUrl: string): Promise<BraveCredential | null> {
    let target: URL;
    try {
      target = new URL(rawUrl);
    } catch {
      return null;
    }
    if (target.protocol !== 'https:' || !target.hostname) return null;
    const host = target.hostname.toLowerCase();
    const candidates: {
      database: string;
      profile: string;
      origin: string;
      username: string;
      passwordValue: Uint8Array;
      used: number;
      exact: number;
    }[] = [];
    for (const database of this.#databases()) {
      const { rows, profile } = await readRows(database);
      for (const row of rows) {
        if (typeof row.origin_url !== 'string' || !credentialOriginMatches(host, row.origin_url)) continue;
        if (!(row.password_value instanceof Uint8Array)) continue;
        const originHost = originHostname(row.origin_url);
        if (!originHost) continue;
        candidates.push({
          database,
          profile: profile || basename(resolve(database, '..')),
          origin: row.origin_url,
          username: typeof row.username_value === 'string' ? row.username_value : '',
          passwordValue: row.password_value,
          used: Number(row.date_last_used ?? 0) || 0,
          exact: originHost === host ? 1 : 0,
        });
      }
    }
    candidates.sort((a, b) => b.exact - a.exact || b.used - a.used || a.profile.localeCompare(b.profile));
    if (!candidates.length) return null;
    const secrets = this.#secrets();
    for (const candidate of candidates) {
      for (const secret of secrets) {
        const plain = decryptBravePassword(candidate.passwordValue, secret);
        if (!plain) continue;
        const password = plain.toString('utf8');
        plain.fill(0);
        return {
          username: candidate.username,
          password,
          origin: candidate.origin,
          profile: candidate.profile,
        };
      }
    }
    return null;
  }
}
