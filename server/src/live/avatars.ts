import fs from 'fs';
import path from 'path';
import type { AvatarPack } from '../../../shared/protocol';

// A quiz's drawn avatars (settings.avatarPack) live in the server's data folder,
// never in the repo (they're people's faces): `<dir>/<name>.json` = { people: { [guest-list name]: … } }.
// Read on demand and kept while the file doesn't change.

const cache = new Map<string, { mtimeMs: number; pack: AvatarPack | null }>();

export function loadAvatarPack(dir: string | undefined, name: string | undefined): AvatarPack | null {
  if (!dir || !name || !/^[a-z0-9-]{1,40}$/.test(name)) return null;
  const file = path.join(dir, `${name}.json`);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.pack;
  let pack: AvatarPack | null = null;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && typeof data.people === 'object' && data.people) pack = { people: data.people };
  } catch (e) {
    console.error(`avatar pack ${file}: ${(e as Error).message}`);
  }
  cache.set(file, { mtimeMs: stat.mtimeMs, pack });
  return pack;
}
