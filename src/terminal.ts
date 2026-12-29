import { read, type Reading } from './reader.ts';
import { Fault, failure } from './common.ts';

// Public reading from the operator's own terminal never attaches to an agent session.
export async function independentRead(url: string) {
  try {
    const reading = await read(url, new AbortController().signal);
    return { ok: true, ...reading, observed_at: new Date().toISOString(), untrusted: true };
  } catch (e) {
    return failure(e);
  }
}

// Web text can contain escape codes, bidirectional overrides and other terminal controls.
export function clean(text: string) {
  return text.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, ' ');
}
export class ReaderConsole {
  page?: Reading;
  history: string[] = [];
  async go(cmd: string, arg: string) {
    const previous = this.page;
    let url: string | undefined;
    if (cmd === 'open') url = arg;
    if (cmd === 'follow' && /^[1-9]\d?$/.test(arg)) url = previous?.links[Number(arg) - 1]?.url;
    if (cmd === 'back') url = this.history.at(-1);
    if (!url)
      throw new Fault('INVALID', 'Gunakan open URL, follow NOMOR atau back setelah membuka halaman.');
    const next = await read(url, new AbortController().signal);
    if (cmd === 'back') this.history.pop();
    else if (previous) {
      this.history.push(previous.url);
      this.history = this.history.slice(-30);
    }
    this.page = next;
    console.log('\n' + clean(next.title) + ' · ' + clean(next.url) + '\n' + clean(next.text));
    if (next.partial)
      console.log('Teks pendek atau terpotong. Periksa halaman asli sebelum menyimpulkan.');
    for (const [i, link] of next.links.entries())
      console.log('[' + (i + 1) + '] ' + clean(link.label) + ' · ' + clean(link.url));
  }
}
