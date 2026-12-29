import { createInterface } from 'node:readline';
import { actions, failure, Fault, type Action } from './common.ts';
import { boot } from './startup.ts';
import { ReaderConsole } from './terminal.ts';
import { serve } from './ipc.ts';
import { readAgentEnabled, writeAgentEnabled } from './settings.ts';

async function start() {
  const { browser, context, controller, mode, workspace } = await boot(
    process.argv[2] === 'start',
    {
      agentEnabled: readAgentEnabled(),
      onEnabledChange: (enabled) => writeAgentEnabled(enabled),
    },
  );
  async function openPanel() {
    if (!workspace)
      throw new Fault(
        'NO_BROWSER',
        'Mode baca aktif tanpa jendela browser. Mulai ulang dengan ./lintas start untuk membuka panel.',
      );
    await workspace.panel(controller);
    return { ok: true, enabled: controller.enabled };
  }
  let close: () => void;
  try {
    close = serve(async (r) => {
      if (r && typeof r === 'object' && 'tool' in r) {
        const tool = (r as { tool?: unknown }).tool;
        const args = (r as { args?: Record<string, unknown> }).args;
        if (tool === 'service_status') return { ok: true, mode, enabled: controller.enabled };
        if (tool === 'service_panel') {
          try {
            return await openPanel();
          } catch (e) {
            return failure(e);
          }
        }
        if (tool === 'service_agent') {
          const next = typeof args?.enabled === 'boolean' ? args.enabled : !controller.enabled;
          await controller.setEnabled(next);
          return { ok: true, enabled: controller.enabled };
        }
      }
      return controller.call(r);
    });
  } catch (e) {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    throw e;
  }
  const timer = setInterval(() => void controller.expire(Date.now() - 30 * 60_000), 15000);
  const lines = createInterface({ input: process.stdin, terminal: false });
  const reader = new ReaderConsole();
  let exiting = false;
  async function quit() {
    if (exiting) return;
    exiting = true;
    clearInterval(timer);
    lines.close();
    close();
    await controller.expire(Infinity);
    await browser?.close().catch(() => {});
    process.exit(0);
  }
  browser?.on('disconnected', () => void quit());
  context?.on('close', () => void quit());
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(sig, () => void quit());
  const help =
    'Terminal kendali · open URL | follow NOMOR | back | list | take ID | resume ID | show ID | close ID | panel | quit';
  console.log('LINTAS_READY ' + mode);
  console.log(help);
  if (!controller.enabled)
    console.log('Lintas agen nonaktif. Jalankan ./lintas on atau nyalakan sakelar di panel.');
  if (process.stdin.isTTY)
    console.log('Browser manusia bebas dibuka dari bilah alamat Chromium atau tombol Buka tab di panel.');
  // Process terminal input in order, while the MCP service handles other sessions independently.
  for await (const line of lines) {
    const [cmd, arg = ''] = line.trim().split(/\s+/);
    try {
      if (cmd === 'quit') {
        await quit();
        return;
      }
      if (cmd === 'list') {
        console.log(JSON.stringify(controller.list()));
        continue;
      }
      if (cmd === 'panel') {
        console.log(JSON.stringify(await openPanel()));
        continue;
      }
      if (actions.includes(cmd as Action)) {
        console.log(JSON.stringify(await controller.control(arg, cmd as Action)));
      } else if (['open', 'follow', 'back'].includes(cmd)) await reader.go(cmd, arg);
      else console.log(help);
    } catch (e) {
      console.log(JSON.stringify(failure(e)));
    }
  }
}
start().catch((e) => {
  console.error('Layanan tidak dapat dimulai.', failure(e).message);
  process.exitCode = 1;
});
