import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';

function file() {
  const dir = process.env.LINTAS_RUNTIME;
  if (!dir) throw Error('LINTAS_RUNTIME belum tersedia.');
  return join(dir, 'settings.json');
}

export function readAgentEnabled() {
  try {
    const path = file();
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 4096) return true;
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return value?.agentEnabled !== false;
  } catch {
    return true;
  }
}

export function writeAgentEnabled(enabled: boolean) {
  const target = file();
  const temp = join(dirname(target), 'lintas-settings-' + randomUUID() + '.tmp');
  try {
    writeFileSync(temp, JSON.stringify({ agentEnabled: enabled }) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}
