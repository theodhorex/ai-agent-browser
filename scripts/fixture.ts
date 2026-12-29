import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import type { Result } from '../src/common.ts';

const command = resolve('lintas');
export async function startFixture(mode: 'reader' | 'fallback' = 'reader') {
  const dir = mkdtempSync(join(tmpdir(), 'lintas-test-'));
  const env = { LINTAS_RUNTIME: dir, HOME: process.env.HOME!, PATH: process.env.PATH! };
  const service = spawn(command, [mode === 'fallback' ? 'start' : 'reader'], {
    env: { ...env, PLAYWRIGHT_BROWSERS_PATH: join(dir, 'missing') },
    stdio: ['pipe', 'pipe', mode === 'fallback' ? 'ignore' : 'inherit'],
  });
  const lines = createInterface({ input: service.stdout });
  const exited = once(service, 'exit');
  const clients: Client[] = [];
  async function end() {
    await Promise.allSettled(clients.map((c) => c.close()));
    if (service.exitCode === null && service.signalCode === null) {
      service.stdin.end('quit\n');
      const timeout = setTimeout(() => service.kill(), 2000);
      await exited;
      clearTimeout(timeout);
    }
    lines.close();
    rmSync(dir, { recursive: true, force: true });
  }
  async function admin(cmd: string) {
    const response = once(lines, 'line', { signal: AbortSignal.timeout(3500) });
    service.stdin.write(cmd + '\n');
    const [line] = await response;
    return JSON.parse(line) as Result;
  }
  async function peer(name: string) {
    const client = new Client({ name, version: '0.2.0' });
    clients.push(client);
    const transport = new StdioClientTransport({ command, args: ['mcp', name], env });
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    async function call(tool: string, args: Record<string, unknown> = {}): Promise<Result> {
      const r = await client.callTool({ name: tool, arguments: args });
      const content = r.content as { text: string }[];
      try {
        return JSON.parse(content[0].text);
      } catch {
        return { ok: false, code: 'SCHEMA', message: content[0]?.text };
      }
    }
    return { client, call, tools, pid: transport.pid! };
  }
  try {
    const ready = new Promise<void>((ok, fail) => {
      lines.on('line', (s) => {
        if (s.includes('Terminal kendali')) ok();
      });
      exited.then(() => fail(Error('Layanan berhenti sebelum siap.')));
    });
    await Promise.race([
      ready,
      delay(6000, undefined, { ref: false }).then(() => {
        throw Error('Layanan tidak merespons.');
      }),
    ]);
    return { peer, admin, end, env, command, service };
  } catch (e) {
    await end();
    throw e;
  }
}
