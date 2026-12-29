import { createInterface } from 'node:readline';
import { actions, failure, type Action } from './common.ts';
import { boot } from './startup.ts';
import { ReaderConsole } from './terminal.ts';
import { serve } from './ipc.ts';

async function start() {
  const { browser, controller, panel, mode } = await boot(process.argv[2] === 'start');
  let close: () => void;
  try {
    close = serve(async (r) => {
      if (r && typeof r === 'object' && 'tool' in r && r.tool === 'service_status')
        return { ok: true, mode };
      return controller.call(r);
    });
  } catch (e) {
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
  panel?.on('close', () => void quit());
  browser?.on('disconnected', () => void quit());
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(sig, () => void quit());
  const help =
    'Terminal kendali · open URL | follow NOMOR | back | list | take ID | resume ID | show ID | close ID | quit';
  console.log('LINTAS_READY ' + mode);
  console.log(help);
  if (process.stdin.isTTY)
    console.log('Coba open https://ethglobal.com/showcase untuk membaca sumber publik.');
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
