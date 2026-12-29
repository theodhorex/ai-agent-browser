import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const folder = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'applications');
const launcher = join(folder, 'lintas-browser.desktop');
const root = process.cwd();
if (/[\x00-\x1f"\\$`%]/.test(root)) throw new Error('Gunakan jalur proyek Linux tanpa karakter khusus.');
// Some GNOME installations have no default terminal registered for Terminal=true.
const terminal = existsSync('/usr/bin/alacritty');
const command = root.includes(' ') ? '"' + root + '/lintas"' : root + '/lintas';
const exec = terminal
  ? '/usr/bin/alacritty --title "Lintas Browser" --command ' + command + ' app'
  : command + ' app';
const entry = [
  '[Desktop Entry]',
  'Type=Application',
  'Version=1.0',
  'Name=Lintas Browser',
  'Comment=Jelajah situs publik dan kelola sesi riset agen',
  'Exec=' + exec,
  'Icon=' + root + '/panel/lintas.svg',
  'Terminal=' + String(!terminal),
  'Categories=Network;WebBrowser;',
  'StartupNotify=false',
  'X-Lintas-Managed=true',
  '',
].join('\n');
mkdirSync(folder, { recursive: true });
if (existsSync(launcher) && !readFileSync(launcher, 'utf8').includes('\nX-Lintas-Managed=true\n'))
  throw new Error('Peluncur lain sudah memakai nama ini. Tidak ada yang diubah.');
const tmp = launcher + '.' + randomUUID();
writeFileSync(tmp, entry, { flag: 'wx', mode: 0o644 });
renameSync(tmp, launcher);
console.log('Peluncur siap di ' + launcher);
