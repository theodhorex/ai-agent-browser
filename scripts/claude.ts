import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const target = resolve('.mcp.json');
const config = {
  mcpServers: { lintas: { type: 'stdio', command: resolve('lintas'), args: ['mcp', 'Claude Code'] } },
};
if (existsSync(target)) {
  console.log('Konfigurasi lama dipertahankan. Periksa dengan ./lintas claude mcp get lintas.');
  console.log('Jika belum ada, gabungkan entri berikut ke mcpServers di .mcp.json.');
  console.log(JSON.stringify(config.mcpServers, null, 2));
} else {
  writeFileSync(target, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.log('Konfigurasi proyek dibuat. Tinjau permintaan persetujuan saat membuka Claude Code.');
}
