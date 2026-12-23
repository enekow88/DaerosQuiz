import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { fail, requireUser } from '../auth/middleware';
import type { GameManager } from '../live/manager';

// The lunch game's radio broadcast: voiced clips of two commentators that name the guests, so,
// like the avatar pack's faces, they live in the server's data folder and only reach whoever runs
// the game: `<avatarDir>/<pack>.transmision/` (settings.avatarPack) holds the takes (`<moment>.<n>[@<guest>].mp3`),
// `_turnos.json` (who speaks when in each take), the booth's sounds (`son-*.mp3`) and the opening film (`intro.mp4`).
// A game without that folder simply has no broadcast (404).

const FILE = /^(?:_turnos\.json|(?:intro|creditos)\.mp4|son-[a-z]+\.mp3|[a-z][a-z0-9_]*\.\d+(?:@[a-z_]+)?\.mp3)$/;

export function broadcastRoutes(deps: { games: GameManager; avatarDir?: string }) {
  const router = Router();
  router.get('/:pin/:file', requireUser(), (req, res) => {
    const g = deps.games.get(String(req.params.pin));
    const u = req.user!;
    if (!g || !(g.hostId === u.id || u.role === 'admin')) return fail(res, 404, 'not_found');
    const pack = g.doc.settings.avatarPack;
    const file = String(req.params.file);
    if (!deps.avatarDir || !pack || !/^[a-z0-9-]{1,40}$/.test(pack) || !FILE.test(file)) return fail(res, 404, 'not_found');
    const full = path.join(deps.avatarDir, `${pack}.transmision`, file);
    // The opening film: sent with byte ranges, as a video element asks for it.
    if (file.endsWith('.mp4'))
      return res.sendFile(full, { headers: { 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } }, (err) => {
        if (err && !res.headersSent) fail(res, 404, 'not_found');
      });
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) return fail(res, 404, 'not_found');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type(file.endsWith('.json') ? 'application/json' : 'audio/mpeg');
      fs.createReadStream(full).pipe(res);
    });
  });
  return router;
}
