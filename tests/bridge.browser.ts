import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Controller } from '../src/controller.ts';
import { launch, Workspace, type BridgeIntercept } from '../src/desktop.ts';
import type { BraveCredential, CredentialProvider } from '../src/brave.ts';
import type { Result } from '../src/common.ts';

const demo = 'demo.lintas.invalid';
const demoURL = `https://${demo}`;
const username = 'bridge-user@example.test';
const password = 'bridge-secret-123';

function page(body: string) {
  return `<!doctype html><html lang="id"><meta charset="utf-8"><body>${body}</body></html>`;
}

test(
  'sesi bridge Chromium memakai kredensial Brave tanpa membocorkan password dan membatasi navigasi',
  { timeout: 120000 },
  async () => {
    const paused: { host: string; path: string; method: string; resourceType: string }[] = [];
    let loginBody = '';
    let loginPosts = 0;
    const credentials: { find(url: string): Promise<BraveCredential | null> } = {
      async find(url: string) {
        const target = new URL(url);
        if (target.protocol === 'https:' && target.hostname === demo) {
          return {
            origin: `https://${demo}/`,
            username,
            password,
            profile: 'Uji',
          };
        }
        return null;
      },
    };
    const intercept: BridgeIntercept = async (request, actions) => {
      const target = new URL(request.url);
      paused.push({
        host: target.hostname,
        path: target.pathname + target.search,
        method: request.method,
        resourceType: request.resourceType,
      });
      if (target.hostname !== demo) return false;
      const fulfill = (body: string, status = 200, headers: Record<string, string> = {}) =>
        actions.fulfill({
          status,
          headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
          body,
        });
      if (request.method === 'GET' && target.pathname === '/login') {
        await fulfill(
          page(
            '<h1>Masuk Demo</h1><form method="post" action="/session">' +
              '<label for="email">Email</label>' +
              '<input id="email" name="email" type="email" autocomplete="username" required>' +
              '<label for="password">Password</label>' +
              '<input id="password" name="password" type="password" autocomplete="current-password" required>' +
              '<button type="submit">Masuk</button></form>' +
              '<a href="/projects?tab=mine">Proyek saya</a>' +
              '<a href="https://example.com/outside">Keluar</a>',
          ),
        );
        return true;
      }
      if (request.method === 'POST' && target.pathname === '/session') {
        loginPosts++;
        loginBody = request.postData;
        const params = new URLSearchParams(loginBody);
        const ok =
          params.get('email') === username && params.get('password') === password;
        if (ok) {
          await fulfill(
            page('<h1>Login berhasil</h1><a href="/form">Formulir</a>'),
            200,
            { 'set-cookie': 'lintas_bridge=ok; Path=/; SameSite=Lax' },
          );
        } else {
          await fulfill(page('<h1>Login gagal</h1>'), 200);
        }
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/welcome') {
        await fulfill(
          page(
            '<h1>Halaman masuk</h1><p id="cookie"></p>' +
              '<script>document.getElementById("cookie").textContent = "Cookie: " + document.cookie;</script>',
          ),
        );
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/form') {
        await fulfill(
          page(
            '<h1>Formulir Demo</h1><form id="f">' +
              '<label for="title">Judul proyek</label><input id="title" name="title" type="text">' +
              '<label for="category">Kategori</label><select id="category" name="category">' +
              '<option value="ai">AI</option><option value="web3">Web3</option></select>' +
              '<label><input id="agree" name="agree" type="checkbox"> Setuju</label>' +
              '<button type="submit">Simpan</button></form><p id="result"></p>' +
              '<a href="https://example.com/outside">Keluar</a>' +
              '<script>document.getElementById("f").addEventListener("submit", function (event) {' +
              'event.preventDefault(); document.getElementById("result").textContent = ' +
              'document.getElementById("title").value + " / " + document.getElementById("category").value + " / " + document.getElementById("agree").checked; });</script>',
          ),
        );
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/redirect-out') {
        await actions.fulfill({
          status: 302,
          headers: { location: 'https://example.com/redirected' },
        });
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/projects') {
        await fulfill(page('<h1>Proyek ' + (target.searchParams.get('tab') || '') + '</h1>'));
        return true;
      }
      await fulfill(page('<h1>Tidak ditemukan</h1>'), 404);
      return true;
    };

    const browser = await launch(process.env.LINTAS_HEADED !== '1');
    try {
      const workspace = new Workspace(browser, undefined, {
        credentials,
        bridgeIntercept: intercept,
      });
      const controller = new Controller(workspace);
      const panel = await workspace.panel(controller);
      const owner = randomUUID();
      const agent = (tool: string, args: Record<string, unknown> = {}): Promise<Result> =>
        controller.call({
          owner,
          label: 'Agen',
          tool,
          args,
          expires: Date.now() + 30000,
        });
      const seenResults: Result[] = [];
      const record = (result: Result) => {
        seenResults.push(result);
        return result;
      };

      const opened = record(await agent('session_open', { task: 'Bridge DoraHacks', mode: 'bridge' }));
      assert.equal(opened.ok, true);
      assert.equal(opened.mode, 'bridge');
      const id = opened.id as string;

      const loginPage = record(
        await agent('page_open', { id, url: `${demoURL}/login?next=%2Fprojects` }),
      );
      assert.equal(loginPage.ok, true);
      assert.match(String(loginPage.text), /Masuk Demo/);
      assert.equal(loginPage.mode, 'chromium');
      const loginElements = loginPage.elements as {
        element: number;
        tag: string;
        type: string;
        label: string;
      }[];
      const passwordElement = loginElements.find(
        (element) => element.tag === 'input' && element.type === 'password',
      );
      const emailElement = loginElements.find(
        (element) => element.tag === 'input' && element.type === 'email',
      );
      assert.ok(passwordElement);
      assert.ok(emailElement);
      assert.match(JSON.stringify(loginPage), /Masuk Demo/);

      let result = record(await agent('page_login', { id }));
      assert.equal(result.code, 'NEEDS_APPROVAL');

      await panel.getByRole('button', { name: 'Izinkan interaksi', exact: true }).click();
      await panel.getByText('Interaksi diizinkan', { exact: true }).waitFor({ timeout: 10000 });

      result = record(
        await agent('page_fill', {
          id,
          revision: loginPage.revision,
          element: passwordElement.element,
          value: 'bukan-sandi',
        }),
      );
      assert.equal(result.ok, false);
      assert.equal(result.code, 'DENIED');
      assert.match(String(result.message), /page_login/);

      const loginAgain = record(await agent('page_observe', { id }));
      assert.equal(loginAgain.ok, true);
      await panel
        .getByRole('button', { name: 'Izinkan kredensial Brave', exact: true })
        .waitFor({ timeout: 10000 });
      await panel.getByRole('button', { name: 'Izinkan kredensial Brave', exact: true }).click();
      await panel
        .getByText('Kredensial Brave diizinkan', { exact: true })
        .waitFor({ timeout: 10000 });

      result = record(await agent('page_login', { id }));
      assert.equal(result.ok, true);
      assert.equal(loginPosts, 1);
      assert.deepEqual(result.login, {
        source: 'brave',
        profile: 'Uji',
        filled: ['username', 'password'],
        submitted: true,
      });
      assert.match(String(result.text), /Login berhasil/);
      const posted = new URLSearchParams(loginBody);
      assert.equal(posted.get('email'), username);
      assert.equal(posted.get('password'), password);

      result = record(await agent('page_open', { id, url: `${demoURL}/welcome` }));
      assert.equal(result.ok, true);
      assert.match(String(result.text), /Cookie: lintas_bridge=ok/);

      const form = record(await agent('page_open', { id, url: `${demoURL}/form` }));
      assert.equal(form.ok, true);
      const formElements = form.elements as {
        element: number;
        tag: string;
        type: string;
        label: string;
        options?: string[];
      }[];
      const titleElement = formElements.find((element) => element.label === 'Judul proyek');
      const categoryElement = formElements.find((element) => element.tag === 'select');
      const agreeElement = formElements.find((element) => element.type === 'checkbox');
      const saveElement = formElements.find(
        (element) => element.tag === 'button' && element.label === 'Simpan',
      );
      const outsideElement = formElements.find((element) => element.label === 'Keluar');
      assert.ok(titleElement && categoryElement && agreeElement && saveElement && outsideElement);
      assert.deepEqual(categoryElement.options, ['AI', 'Web3']);
      const wsBlocked = await workspace.tabs.get(id)!.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            let settled = false;
            const finish = (blocked: boolean) => {
              if (settled) return;
              settled = true;
              resolve(blocked);
            };
            const socket = new WebSocket(`wss://${location.hostname}/socket`);
            socket.onopen = () => {
              socket.close();
              finish(false);
            };
            socket.onerror = () => finish(true);
            socket.onclose = () => finish(true);
            setTimeout(() => finish(true), 2000);
          }),
      );
      assert.equal(wsBlocked, true);

      result = record(
        await agent('page_fill', {
          id,
          revision: form.revision,
          element: titleElement.element,
          value: 'Proyek Bridge',
        }),
      );
      assert.equal(result.ok, true);
      result = record(
        await agent('page_select', {
          id,
          revision: result.revision,
          element: categoryElement.element,
          value: 'Web3',
        }),
      );
      assert.equal(result.ok, true);
      result = record(
        await agent('page_click', {
          id,
          revision: result.revision,
          element: agreeElement.element,
        }),
      );
      assert.equal(result.ok, true);
      result = record(
        await agent('page_click', {
          id,
          revision: result.revision,
          element: saveElement.element,
        }),
      );
      assert.equal(result.ok, true);
      assert.match(String(result.text), /Proyek Bridge \/ web3 \/ true/);

      const beforeExternal = paused.filter((entry) => entry.host === 'example.com').length;
      result = record(
        await agent('page_click', {
          id,
          revision: result.revision,
          element: outsideElement.element,
        }),
      );
      assert.equal(result.ok, false);
      assert.equal(result.code, 'FAILED');
      assert.equal(
        paused.filter((entry) => entry.host === 'example.com' && entry.method === 'GET').length > beforeExternal,
        true,
      );
      const stillForm = record(await agent('page_observe', { id }));
      assert.equal(stillForm.ok, true);
      assert.equal(new URL(String(stillForm.url)).hostname, demo);

      result = record(
        await agent('page_open', { id, url: 'https://example.com/outside' }),
      );
      assert.equal(result.code, 'DENIED');

      result = record(
        await agent('page_open', { id, url: `${demoURL}/redirect-out` }),
      );
      assert.equal(result.ok, false);
      assert.equal(result.code, 'SOURCE_UNAVAILABLE');
      assert.equal(
        paused.some(
          (entry) =>
            entry.host === 'example.com' &&
            entry.resourceType === 'Document' &&
            entry.path === '/redirected',
        ),
        true,
      );

      await panel.getByRole('button', { name: 'Ambil alih', exact: true }).click();
      await panel.getByRole('button', { name: 'Lanjutkan agen', exact: true }).waitFor({
        timeout: 10000,
      });
      assert.equal(controller.list()[0].state, 'human');
      assert.deepEqual(controller.list()[0].bridge, { write: false, credential: false });
      result = record(
        await agent('page_fill', { id, revision: 1, element: 1, value: 'x' }),
      );
      assert.equal(result.code, 'NEEDS_USER');

      await panel.getByRole('button', { name: 'Lanjutkan agen', exact: true }).click();
      await panel
        .getByRole('button', { name: 'Izinkan interaksi', exact: true })
        .waitFor({ timeout: 10000 });
      assert.equal(controller.list()[0].state, 'agent');
      assert.deepEqual(controller.list()[0].bridge, { write: false, credential: false });

      const observedAgain = record(await agent('page_observe', { id }));
      assert.equal(observedAgain.ok, true);
      result = record(
        await agent('page_fill', {
          id,
          revision: observedAgain.revision,
          element: 1,
          value: 'x',
        }),
      );
      assert.equal(result.code, 'NEEDS_APPROVAL');
      result = record(await agent('page_login', { id }));
      assert.equal(result.code, 'NEEDS_APPROVAL');

      await panel.locator('#agent-toggle').click();
      await panel.getByRole('heading', { name: 'Lintas agen dimatikan' }).waitFor({
        timeout: 10000,
      });
      assert.equal(controller.enabled, false);
      assert.equal(controller.list().length, 0);
      assert.equal(workspace.tabs.size, 0);
      await panel.locator('#agent-toggle').click();
      await panel.getByRole('heading', { name: 'Belum ada sesi' }).waitFor({ timeout: 10000 });
      assert.equal(controller.enabled, true);

      const serialized = JSON.stringify(seenResults);
      assert.equal(serialized.includes(password), false);
      assert.equal(serialized.includes(username), false);
      for (const item of seenResults) {
        assert.equal(JSON.stringify(item).includes(password), false);
        assert.equal(JSON.stringify(item).includes(username), false);
      }
    } finally {
      await browser.close().catch(() => {});
    }
  },
);

test(
  'bridge dinamis membuka host kredensial Brave, varian www, dan login dua langkah tanpa mengisi sandi lintas host',
  { timeout: 120000 },
  async () => {
    const host = 'saved-bridge.test';
    const wwwHost = `www.${host}`;
    const subHost = `sub.${host}`;
    const secondHost = 'second-bridge.test';
    const outsideHost = 'outside.invalid';
    const secondUser = 'second-user@example.test';
    const secondPassword = 'second-secret-789';
    const paused: { host: string; path: string; method: string; resourceType: string }[] = [];
    let identifyBody = '';
    let identifyCrossBody = '';
    let sessionBody = '';
    let identifyPosts = 0;
    let secondSessionPosts = 0;
    const credentials: CredentialProvider = {
      async find(url: string) {
        const target = new URL(url);
        if (target.protocol !== 'https:') return null;
        if (target.hostname === host || target.hostname === wwwHost)
          return {
            origin: `https://${host}/`,
            username,
            password,
            profile: 'Uji',
          };
        if (target.hostname === secondHost)
          return {
            origin: `https://${secondHost}/`,
            username: secondUser,
            password: secondPassword,
            profile: 'Kedua',
          };
        return null;
      },
      async savedHosts() {
        return [host, secondHost];
      },
    };
    const intercept: BridgeIntercept = async (request, actions) => {
      const target = new URL(request.url);
      paused.push({
        host: target.hostname,
        path: target.pathname + target.search,
        method: request.method,
        resourceType: request.resourceType,
      });
      if (
        target.hostname !== host &&
        target.hostname !== wwwHost &&
        target.hostname !== secondHost
      )
        return false;
      const fulfill = (body: string, status = 200, headers: Record<string, string> = {}) =>
        actions.fulfill({
          status,
          headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
          body,
        });
      if (target.hostname === secondHost) {
        if (request.method === 'GET' && target.pathname === '/password') {
          await fulfill(
            page(
              '<h1>Sandi host kedua</h1><form method="post" action="/second-session">' +
                '<label for="second-password">Password host kedua</label>' +
                '<input id="second-password" name="password" type="password" autocomplete="current-password">' +
                '<button type="submit">Masuk</button></form>',
            ),
          );
          return true;
        }
        if (request.method === 'POST' && target.pathname === '/second-session') {
          secondSessionPosts++;
          await fulfill(page('<h1>Tidak boleh terkirim</h1>'));
          return true;
        }
        await fulfill(page('<h1>Tidak ditemukan</h1>'), 404);
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/login') {
        await fulfill(
          page(
            '<h1>Masuk dua langkah</h1><form method="post" action="/identify">' +
              '<label for="email">Email</label>' +
              '<input id="email" name="email" type="email" autocomplete="username" required>' +
              '<button type="submit">Lanjut</button></form>' +
              `<a href="https://${wwwHost}/account">Akun www</a>` +
              `<a href="https://${subHost}/">Subdomain</a>` +
              `<a href="https://${outsideHost}/outside">Luar</a>`,
          ),
        );
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/cross') {
        await fulfill(
          page(
            '<h1>Masuk lintas host</h1><form method="post" action="/identify-cross">' +
              '<label for="email">Email</label>' +
              '<input id="email" name="email" type="email" autocomplete="username" required>' +
              '<button type="submit">Lanjut</button></form>',
          ),
        );
        return true;
      }
      if (request.method === 'POST' && target.pathname === '/identify') {
        identifyPosts++;
        identifyBody = request.postData;
        const params = new URLSearchParams(identifyBody);
        if (params.get('email') === username) {
          await fulfill(
            page(
              '<h1>Masukkan sandi</h1><form method="post" action="/session">' +
                '<label for="password">Password</label>' +
                '<input id="password" name="password" type="password" autocomplete="current-password" required>' +
                '<button type="submit">Masuk</button></form>',
            ),
          );
        } else {
          await fulfill(page('<h1>Email tidak dikenal</h1>'));
        }
        return true;
      }
      if (request.method === 'POST' && target.pathname === '/identify-cross') {
        identifyCrossBody = request.postData;
        await actions.fulfill({
          status: 302,
          headers: { location: `https://${secondHost}/password` },
        });
        return true;
      }
      if (request.method === 'POST' && target.pathname === '/session') {
        sessionBody = request.postData;
        const params = new URLSearchParams(sessionBody);
        if (params.get('password') === password) {
          await fulfill(
            page('<h1>Login dua langkah berhasil</h1>'),
            200,
            { 'set-cookie': 'lintas_bridge=ok; Path=/; SameSite=Lax' },
          );
        } else {
          await fulfill(page('<h1>Login gagal</h1>'));
        }
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/account') {
        await fulfill(page(`<h1>Akun ${target.hostname}</h1>`));
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/welcome') {
        await fulfill(
          page(
            '<h1>Halaman masuk</h1><p id="cookie"></p>' +
              '<script>document.getElementById("cookie").textContent = "Cookie: " + document.cookie;</script>',
          ),
        );
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/to-out') {
        await actions.fulfill({
          status: 302,
          headers: { location: `https://${outsideHost}/outside-redirect` },
        });
        return true;
      }
      if (request.method === 'GET' && target.pathname === '/to-www') {
        await actions.fulfill({
          status: 302,
          headers: { location: `https://${wwwHost}/account` },
        });
        return true;
      }
      await fulfill(page('<h1>Tidak ditemukan</h1>'), 404);
      return true;
    };

    const browser = await launch(process.env.LINTAS_HEADED !== '1');
    try {
      const workspace = new Workspace(browser, undefined, {
        credentials,
        bridgeIntercept: intercept,
      });
      const controller = new Controller(workspace);
      const owner = randomUUID();
      const agent = (tool: string, args: Record<string, unknown> = {}): Promise<Result> =>
        controller.call({
          owner,
          label: 'Agen',
          tool,
          args,
          expires: Date.now() + 30000,
        });
      const seenResults: Result[] = [];
      const record = (result: Result) => {
        seenResults.push(result);
        return result;
      };

      const opened = record(
        await agent('session_open', { task: 'Bridge dinamis', mode: 'bridge' }),
      );
      assert.equal(opened.ok, true);
      const id = opened.id as string;

      const loginPage = record(
        await agent('page_open', { id, url: `https://${host}/login` }),
      );
      assert.equal(loginPage.ok, true);
      assert.equal(new URL(String(loginPage.url)).hostname, host);
      const initialElements = loginPage.elements as {
        element: number;
        tag: string;
        type: string;
        label: string;
      }[];
      assert.equal(
        initialElements.some((element) => element.tag === 'input' && element.type === 'email'),
        true,
      );
      assert.equal(
        initialElements.some(
          (element) => element.tag === 'input' && element.type === 'password',
        ),
        false,
      );
      const initialLinks = loginPage.links as { link: number; url: string }[];
      assert.equal(
        initialLinks.some((entry) => entry.url === `https://${wwwHost}/account`),
        true,
      );
      assert.equal(
        initialLinks.some((entry) => entry.url.startsWith(`https://${subHost}`)),
        false,
      );
      assert.equal(
        initialLinks.some((entry) => entry.url.startsWith(`https://${outsideHost}`)),
        false,
      );

      let result = record(await agent('page_open', { id, url: `https://${subHost}/` }));
      assert.equal(result.code, 'DENIED');
      result = record(await agent('page_open', { id, url: `https://${outsideHost}/` }));
      assert.equal(result.code, 'DENIED');
      assert.equal(paused.some((entry) => entry.host === subHost), false);
      assert.equal(paused.some((entry) => entry.host === outsideHost), false);

      const observed = record(await agent('page_observe', { id }));
      assert.equal(observed.ok, true);
      const observedLinks = observed.links as { link: number; url: string }[];
      const wwwLink = observedLinks.find((entry) => entry.url === `https://${wwwHost}/account`);
      assert.ok(wwwLink);
      result = record(
        await agent('page_follow', {
          id,
          revision: observed.revision,
          link: wwwLink.link,
        }),
      );
      assert.equal(result.ok, true);
      assert.equal(new URL(String(result.url)).hostname, wwwHost);
      assert.match(String(result.text), /Akun www\.saved-bridge\.test/);

      const crossPage = record(
        await agent('page_open', { id, url: `https://${host}/cross` }),
      );
      assert.equal(crossPage.ok, true);
      result = record(await agent('page_login', { id }));
      assert.equal(result.code, 'NEEDS_APPROVAL');
      const granted = await controller.control(id, 'allowCredential');
      assert.equal(granted.ok, true);
      assert.deepEqual(controller.list()[0].bridge, { write: false, credential: true });

      result = record(await agent('page_login', { id }));
      assert.equal(result.ok, true);
      assert.equal(new URL(String(result.url)).hostname, secondHost);
      assert.equal(new URL(String(result.url)).pathname, '/password');
      assert.match(String(result.text), /Sandi host kedua/);
      assert.deepEqual(result.login, {
        source: 'brave',
        profile: 'Uji',
        filled: ['username'],
        submitted: true,
      });
      assert.equal(new URLSearchParams(identifyCrossBody).get('email'), username);
      assert.equal(secondSessionPosts, 0);
      const secondValue = await workspace
        .tabs.get(id)!
        .locator('input[type="password"]')
        .inputValue();
      assert.equal(secondValue, '');

      const beforeLogin = record(
        await agent('page_open', { id, url: `https://${host}/login` }),
      );
      assert.equal(beforeLogin.ok, true);
      result = record(await agent('page_login', { id }));
      assert.equal(result.ok, true);
      assert.match(String(result.text), /Login dua langkah berhasil/);
      assert.deepEqual(result.login, {
        source: 'brave',
        profile: 'Uji',
        filled: ['username', 'password'],
        submitted: true,
      });
      assert.equal(identifyPosts, 1);
      const identifyParams = new URLSearchParams(identifyBody);
      assert.equal(identifyParams.get('email'), username);
      assert.equal(identifyParams.has('password'), false);
      assert.equal(identifyBody.includes(password), false);
      const sessionParams = new URLSearchParams(sessionBody);
      assert.equal(sessionParams.get('password'), password);
      assert.equal(sessionBody.includes(username), false);

      result = record(await agent('page_open', { id, url: `https://${host}/welcome` }));
      assert.equal(result.ok, true);
      assert.match(String(result.text), /Cookie: lintas_bridge=ok/);

      const account = record(
        await agent('page_open', { id, url: `https://${host}/account` }),
      );
      assert.equal(account.ok, true);
      result = record(await agent('page_open', { id, url: `https://${host}/to-out` }));
      assert.equal(result.code, 'SOURCE_UNAVAILABLE');
      assert.equal(
        paused.some(
          (entry) =>
            entry.host === outsideHost &&
            entry.resourceType === 'Document' &&
            entry.path === '/outside-redirect',
        ),
        true,
      );
      const stillAccount = record(await agent('page_observe', { id }));
      assert.equal(stillAccount.ok, true);
      assert.equal(new URL(String(stillAccount.url)).hostname, host);
      assert.equal(new URL(String(stillAccount.url)).pathname, '/account');

      result = record(await agent('page_open', { id, url: `https://${host}/to-www` }));
      assert.equal(result.ok, true);
      assert.equal(new URL(String(result.url)).hostname, wwwHost);
      assert.equal(new URL(String(result.url)).pathname, '/account');
      assert.match(String(result.text), /Akun www\.saved-bridge\.test/);

      const secondPage = record(
        await agent('page_open', { id, url: `https://${secondHost}/password` }),
      );
      assert.equal(secondPage.ok, true);
      assert.match(String(secondPage.text), /Sandi host kedua/);
      result = record(await agent('page_login', { id }));
      assert.equal(result.code, 'NEEDS_APPROVAL');

      const serialized = JSON.stringify(seenResults);
      for (const secret of [username, password, secondUser, secondPassword])
        assert.equal(serialized.includes(secret), false);
      assert.equal(JSON.stringify(controller.list()).includes(password), false);
    } finally {
      await browser.close().catch(() => {});
    }
  },
);
