import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BraveBridge, decryptBravePassword } from '../src/brave.ts';

function encryptPassword(plain: string, secret: string, prefix = 'v10') {
  const key = pbkdf2Sync(secret, 'saltysalt', 1, 16, 'sha1');
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  return Buffer.concat([
    Buffer.from(prefix, 'latin1'),
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ]);
}

type SeedRow = [string, string, Uint8Array, number];
function profile(root: string, name: string, rows: SeedRow[]) {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'Login Data'));
  try {
    db.exec(
      'CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, date_last_used INTEGER)',
    );
    const insert = db.prepare('INSERT INTO logins VALUES (?, ?, ?, ?)');
    for (const row of rows) insert.run(...row);
  } finally {
    db.close();
  }
}

test('dekripsi password Brave menolak kunci atau format yang salah', () => {
  const valid = encryptPassword('rahasia-uji', 'kunci-keyring');
  assert.equal(decryptBravePassword(valid, 'kunci-keyring')?.toString('utf8'), 'rahasia-uji');
  assert.equal(decryptBravePassword(valid, 'kunci-salah'), null);
  assert.equal(decryptBravePassword(Buffer.from('bukan-blob'), 'kunci-keyring'), null);
  const v11 = encryptPassword('unicode-✓', 'kunci-keyring', 'v11');
  assert.equal(decryptBravePassword(v11, 'kunci-keyring')?.toString('utf8'), 'unicode-✓');
  const empty = encryptPassword('', 'kunci-keyring');
  assert.equal(decryptBravePassword(empty, 'kunci-keyring'), null);
});

test('BraveBridge membaca profil, mencocokkan host www, dan memakai fallback peanuts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lintas-brave-'));
  try {
    const key = 'kunci-keyring-uji';
    profile(root, 'Default', [
      ['https://example.com/login', 'pengguna-example', encryptPassword('sandi-example', key), 200],
      ['https://other.test/', 'pengguna-lain', encryptPassword('sandi-lain', key), 900],
    ]);
    // Brave can store date_last_used values beyond JavaScript's safe integer range.
    const defaultDb = new DatabaseSync(join(root, 'Default', 'Login Data'));
    try {
      defaultDb
        .prepare('UPDATE logins SET date_last_used = 13441121152233619 WHERE origin_url = ?')
        .run('https://other.test/');
    } finally {
      defaultDb.close();
    }
    profile(root, 'Profile 3', [
      ['https://www.example.com/masuk', 'pengguna-www', encryptPassword('sandi-www', key), 300],
      ['https://sub.example.com/', 'pengguna-sub', encryptPassword('sandi-sub', key), 500],
    ]);
    const provider = new BraveBridge({ root, secret: () => key });
    const exact = await provider.find('https://example.com/hackathon?tab=1');
    assert.deepEqual(
      exact && { username: exact.username, password: exact.password, profile: exact.profile },
      { username: 'pengguna-example', password: 'sandi-example', profile: 'Default' },
    );
    const www = await new BraveBridge({ root, secret: () => key }).find(
      'https://www.example.com/',
    );
    assert.equal(www?.username, 'pengguna-www');
    assert.equal(www?.profile, 'Profile 3');
    assert.equal((await provider.find('https://sub.example.com/'))?.username, 'pengguna-sub');
    assert.equal(await provider.find('https://deep.example.com/'), null);
    assert.equal(await provider.find('http://example.com/'), null);
    assert.equal(await provider.find('https://unseeded.test/'), null);

    const fallbackRoot = mkdtempSync(join(tmpdir(), 'lintas-brave-fallback-'));
    try {
      profile(fallbackRoot, 'Default', [
        ['https://fallback.test/', 'pengguna-fallback', encryptPassword('sandi-fallback', 'peanuts'), 1],
      ]);
      profile(fallbackRoot, 'Profile 2', [
        ['https://wrong.test/', 'pengguna-salah', encryptPassword('sandi-salah', 'kunci-lain'), 1],
      ]);
      const fallback = new BraveBridge({ root: fallbackRoot, secret: () => null });
      assert.equal((await fallback.find('https://fallback.test/'))?.username, 'pengguna-fallback');

      const wrong = new BraveBridge({ root: fallbackRoot, secret: () => 'bukan-kuncinya' });
      assert.equal(await wrong.find('https://wrong.test/'), null);
    } finally {
      rmSync(fallbackRoot, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
