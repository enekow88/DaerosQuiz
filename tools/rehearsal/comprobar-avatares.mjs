// Joins a live game as a throwaway player, asks for its avatar pack, prints only counts, leaves.
//   node comprobar-avatares.mjs https://elnuevos.es/txokoan PIN
import { io } from 'socket.io-client';
const [base, pin] = process.argv.slice(2);
const u = new URL(base);
const s = io(u.origin, { path: u.pathname.replace(/\/$/, '') + '/socket.io', transports: ['websocket'] });
const ack = (ev, arg) => new Promise((r) => (arg === undefined ? s.emit(ev, r) : s.emit(ev, arg, r)));
s.on('connect', async () => {
  console.log('hello:', JSON.stringify(await ack('hello', { protocol: 29 })));
  const j = await ack('player:join', { pin, name: process.argv[4] || 'Prueba Claude', clientId: 'claude-check-' + Date.now() });
  console.log('join:', j.ok ? 'ok' : JSON.stringify(j));
  const a = await ack('game:avatars');
  if (!a.ok) console.log('avatars: error', a.error);
  else if (!a.pack) console.log('avatars: SIN PAQUETE (el quiz no tiene avatarPack o falta el archivo en el servidor)');
  else console.log('avatars: OK,', Object.keys(a.pack.people).length, 'personas');
  s.emit('player:leave');
  setTimeout(() => process.exit(0), 500);
});
s.on('connect_error', (e) => { console.log('connect_error', e.message); process.exit(1); });
