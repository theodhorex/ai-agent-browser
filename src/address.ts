import { Fault } from './common.ts';

const search = 'https://duckduckgo.com/?q=';

// Browser-style address handling for the human tab. Unlike the agent allowlist,
// this accepts any public http(s) destination, local addresses and search terms.
export function humanAddress(raw: string) {
  const input = raw.trim();
  if (!input) throw new Fault('INVALID', 'Masukkan alamat atau kata pencarian.');
  if (input.length > 1500) throw new Fault('INVALID', 'Alamat terlalu panjang.');
  if (/[\x00-\x1f\x7f]/.test(input)) throw new Fault('INVALID', 'Alamat memuat karakter kontrol.');
  // Host:port (localhost:3000, example.com:8080, 127.0.0.1:8080) must be checked
  // before generic scheme syntax, otherwise the browser misreads "localhost:" as a scheme.
  const hostLike =
    /^(?:localhost|\[[0-9a-f:.]+\]|(?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;
  if (hostLike.test(input) && !/\s/.test(input)) {
    const local =
      /^(?:localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(input);
    try {
      const url = new URL((local ? 'http://' : 'https://') + input);
      if (url.hostname) return url.href;
    } catch {}
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw new Fault('INVALID', 'Alamat tidak valid.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new Fault(
        'DENIED',
        'Panel hanya membuka alamat http atau https. Gunakan bilah alamat Chromium untuk alamat lain.',
      );
    return url.href;
  }
  return search + encodeURIComponent(input);
}
