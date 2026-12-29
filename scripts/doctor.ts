import { existsSync } from 'node:fs';
import { chromium, type Browser } from 'playwright-core';
import { launch, Workspace } from '../src/desktop.ts';
import { Controller } from '../src/controller.ts';
import { reasonFor } from '../src/startup.ts';
import { independentRead } from '../src/terminal.ts';
import { demoURL } from '../src/common.ts';

console.log('Node', process.version);
console.log('Chromium', existsSync(chromium.executablePath()) ? 'tersedia' : 'belum terpasang');
console.log(
  'Layar',
  process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? 'terdeteksi' : 'tidak terdeteksi',
);
const html = await independentRead(demoURL + 'aturan');
console.log('Pembaca lokal', html.ok ? 'lulus' : 'gagal');
if (!html.ok) process.exitCode = 1;
const web = process.argv.includes('--web');
let b: Browser | undefined;
try {
  b = await launch(true);
  const ws = new Workspace(b);
  await ws.panel(new Controller(ws));
  const r = await ws.open('test', demoURL + 'galeri', AbortSignal.timeout(12000));
  if (!r.text.includes('Pasar Sisa')) throw Error('Contoh tidak terbaca.');
  console.log('Chromium', b.version(), 'panel dan tab lokal lulus');
  if (web) {
    try {
      const live = await ws.open(
        'web',
        'https://ethglobal.com/showcase',
        AbortSignal.timeout(25000),
      );
      if (!/ethglobal/i.test(live.title) || live.text.length < 200)
        throw Error('Isi halaman live terlalu pendek.');
      console.log('ETHGlobal · Chromium membaca halaman:', live.title, `(${live.text.length} karakter)`);
      await ws.close('web');
    } catch (e) {
      console.error('ETHGlobal · Chromium gagal:', reasonFor(e));
      process.exitCode = 1;
    }
  }
} catch (e) {
  console.error('Uji Chromium gagal.', reasonFor(e));
  process.exitCode = 1;
} finally {
  await b?.close();
}
if (web) {
  const result = await independentRead('https://ethglobal.com/showcase');
  if (!('code' in result))
    console.log('ETHGlobal · HTML diterima:', result.title, `(${result.text.length} karakter)`);
  else {
    console.error('ETHGlobal ·', result.code, result.message);
    process.exitCode = 1;
  }
} else
  console.log('Jaringan belum diperiksa. Gunakan ./lintas doctor --web untuk menguji akses ETHGlobal.');
