import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Controller, type Desktop } from '../src/controller.ts';
import { bridgeURL, isAllowedHost, type Reading } from '../src/reader.ts';
import { sameCredentialHost } from '../src/brave.ts';
import type { BridgeAction } from '../src/common.ts';

function fakeDesktop(savedHosts: string[] = []) {
  const calls: unknown[] = [];
  let current: Reading = {
    url: 'about:blank',
    title: '',
    text: '',
    links: [],
    mode: 'chromium',
    partial: false,
  };
  const reading = (url: string): Reading => ({
    url,
    title: 'Halaman Uji',
    text: 'Isi halaman uji tanpa rahasia.',
    links: [
      { label: 'Proyek', url: 'https://dorahacks.io/projects?tab=mine' },
      { label: 'Akun', url: 'https://www.saved.test/akun' },
    ],
    mode: 'chromium',
    partial: false,
    elements: [
      { element: 1, tag: 'input', type: 'email', label: 'Email' },
      { element: 2, tag: 'input', type: 'password', label: 'Password' },
      { element: 3, tag: 'button', type: 'submit', label: 'Masuk' },
    ],
  });
  const desktop: Desktop = {
    async open() {
      calls.push(['open']);
      throw new Error('open read tidak dipakai di sesi bridge');
    },
    async openBridge(_id, url) {
      calls.push(['openBridge', url]);
      current = reading(url);
      return current;
    },
    async act(_id, action: BridgeAction) {
      calls.push(['act', action]);
      return { ...current };
    },
    async login(_id) {
      calls.push(['login']);
      return {
        ...current,
        text: 'Dasbor berhasil dimuat.',
        login: {
          source: 'brave',
          profile: 'Default',
          filled: ['username', 'password'],
          submitted: true,
        },
      };
    },
    async canBridge(raw) {
      try {
        const host = bridgeURL(raw).hostname;
        return (
          isAllowedHost(host) || savedHosts.some((origin) => sameCredentialHost(host, origin))
        );
      } catch {
        return false;
      }
    },
    async observe() {
      return current;
    },
    async show() {},
    async close() {
      calls.push(['close']);
    },
  };
  return { desktop, calls };
}
function peer(c: Controller, owner = randomUUID()) {
  return (tool: string, args: object = {}) =>
    c.call({ tool, args, owner, label: 'Agen', expires: Date.now() + 30000 });
}

test('sesi bridge memvalidasi host, query, dan izin interaksi bertahap', async () => {
  const { desktop, calls } = fakeDesktop();
  const c = new Controller(desktop);
  const agent = peer(c);
  const opened = await agent('session_open', { task: 'Bridge', mode: 'bridge' });
  assert.equal(opened.ok, true);
  assert.equal(opened.mode, 'bridge');
  const id = opened.id as string;

  assert.equal((await agent('page_read', { id, url: 'https://dorahacks.io/' })).code, 'DENIED');
  assert.equal((await agent('page_open', { id, url: 'https://example.com/' })).code, 'DENIED');
  assert.equal((calls as unknown[][]).some((call) => call[0] === 'openBridge'), false);

  const page = await agent('page_open', {
    id,
    url: 'https://dorahacks.io/login?next=%2Fprojects',
  });
  assert.equal(page.ok, true);
  assert.equal(page.mode, 'chromium');
  assert.equal((page.elements as unknown[]).length, 3);
  assert.deepEqual((calls as unknown[][]).at(-1), [
    'openBridge',
    'https://dorahacks.io/login?next=%2Fprojects',
  ]);

  const followed = await agent('page_follow', { id, revision: page.revision, link: 1 });
  assert.equal(followed.ok, true);
  assert.deepEqual((calls as unknown[][]).at(-1), [
    'openBridge',
    'https://dorahacks.io/projects?tab=mine',
  ]);
  const observed = await agent('page_observe', { id });
  assert.equal(observed.ok, true);

  const revision = observed.revision as number;
  let result = await agent('page_fill', { id, revision, element: 1, value: 'halo' });
  assert.equal(result.code, 'NEEDS_APPROVAL');
  assert.match(String(result.message), /Izinkan interaksi/);

  assert.equal((await c.control(id, 'allowWrite')).ok, true);
  result = await agent('page_fill', { id, revision: revision - 1, element: 1, value: 'halo' });
  assert.equal(result.code, 'STALE_PAGE');
  result = await agent('page_fill', { id, revision, element: 99, value: 'halo' });
  assert.equal(result.code, 'STALE_PAGE');

  result = await agent('page_fill', { id, revision, element: 1, value: 'halo' });
  assert.equal(result.ok, true);
  assert.equal(result.revision, revision + 1);
  assert.deepEqual((calls as unknown[][]).at(-1), [
    'act',
    { kind: 'fill', element: 1, value: 'halo' },
  ]);

  result = await agent('page_select', {
    id,
    revision: result.revision,
    element: 2,
    value: 'Web3',
  });
  assert.equal(result.ok, true);
  assert.deepEqual((calls as unknown[][]).at(-1), [
    'act',
    { kind: 'select', element: 2, value: 'Web3' },
  ]);

  result = await agent('page_click', { id, revision: result.revision, element: 3 });
  assert.equal(result.ok, true);
  assert.deepEqual((calls as unknown[][]).at(-1), ['act', { kind: 'click', element: 3 }]);

  result = await agent('page_login', { id });
  assert.equal(result.code, 'NEEDS_APPROVAL');
  assert.match(String(result.message), /dorahacks\.io/);

  const grant = await c.control(id, 'allowCredential');
  assert.equal(grant.ok, true);
  assert.deepEqual(grant.grants, { write: true, credential: true });
  result = await agent('page_login', { id });
  assert.equal(result.ok, true);
  assert.deepEqual(result.login, {
    source: 'brave',
    profile: 'Default',
    filled: ['username', 'password'],
    submitted: true,
  });
  assert.deepEqual((calls as unknown[][]).at(-1), ['login']);

  result = await agent('page_open', { id, url: 'https://devpost.com/login' });
  assert.equal(result.ok, true);
  result = await agent('page_login', { id });
  assert.equal(result.code, 'NEEDS_APPROVAL');
  assert.match(String(result.message), /devpost\.com/);
  await c.control(id, 'allowCredential');
  assert.equal((await agent('page_login', { id })).ok, true);

  await c.control(id, 'take');
  assert.equal((await c.list())[0].bridge?.write, false);
  result = await agent('page_fill', { id, revision: 1, element: 1, value: 'x' });
  assert.equal(result.code, 'NEEDS_USER');
  await c.control(id, 'resume');
  const afterResume = await agent('page_observe', { id });
  assert.equal(afterResume.ok, true);
  assert.deepEqual((await c.list())[0].bridge, { write: false, credential: false });
  result = await agent('page_fill', {
    id,
    revision: afterResume.revision,
    element: 1,
    value: 'x',
  });
  assert.equal(result.code, 'NEEDS_APPROVAL');
  result = await agent('page_login', { id });
  assert.equal(result.code, 'NEEDS_APPROVAL');
});

test('sesi bridge menerima host kredensial dinamis dan varian www tanpa membuka host lain', async () => {
  const { desktop, calls } = fakeDesktop(['saved.test']);
  const c = new Controller(desktop);
  const agent = peer(c);
  const opened = await agent('session_open', { task: 'Bridge dinamis', mode: 'bridge' });
  assert.equal(opened.ok, true);
  const id = opened.id as string;

  const saved = await agent('page_open', { id, url: 'https://saved.test/login' });
  assert.equal(saved.ok, true);
  assert.deepEqual((calls as unknown[][]).at(-1), [
    'openBridge',
    'https://saved.test/login',
  ]);

  const followed = await agent('page_follow', { id, revision: saved.revision, link: 2 });
  assert.equal(followed.ok, true);
  assert.deepEqual((calls as unknown[][]).at(-1), [
    'openBridge',
    'https://www.saved.test/akun',
  ]);
  assert.equal((await agent('page_open', { id, url: 'https://www.saved.test/' })).ok, true);

  const rejected = [
    await agent('page_open', { id, url: 'https://sub.saved.test/' }),
    await agent('page_open', { id, url: 'https://unknown.test/' }),
  ];
  assert.deepEqual(
    rejected.map((result) => result.code),
    ['DENIED', 'DENIED'],
  );
  assert.equal(
    (calls as unknown[][]).filter((call) => call[0] === 'openBridge').length,
    3,
  );

  assert.equal((await agent('page_open', { id, url: 'https://saved.test/login' })).ok, true);
  let result = await agent('page_login', { id });
  assert.equal(result.code, 'NEEDS_APPROVAL');
  const grant = await c.control(id, 'allowCredential');
  assert.equal(grant.ok, true);
  assert.deepEqual(grant.grants, { write: false, credential: true });
  result = await agent('page_login', { id });
  assert.equal(result.ok, true);
  assert.deepEqual((calls as unknown[][]).at(-1), ['login']);
});

test('sesi read menolak alat bridge dan parameter URL', async () => {
  const { desktop, calls } = fakeDesktop();
  const c = new Controller(desktop);
  const agent = peer(c);
  const opened = await agent('session_open', { task: 'Baca' });
  assert.equal(opened.mode, 'read');
  const id = opened.id as string;
  assert.equal(
    (await agent('page_open', { id, url: 'https://dorahacks.io/login?next=1' })).code,
    'DENIED',
  );
  assert.equal(
    (await agent('page_fill', { id, revision: 1, element: 1, value: 'x' })).code,
    'DENIED',
  );
  assert.equal((await agent('page_login', { id })).code, 'DENIED');
  await assert.rejects(c.control(id, 'allowWrite'), { code: 'DENIED' });
  await assert.rejects(c.control(id, 'allowCredential'), { code: 'DENIED' });
  assert.equal((calls as unknown[][]).length, 0);
});
