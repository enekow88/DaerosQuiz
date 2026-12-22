// Plays a whole game in real browsers and records every screen:
// 1 presenter (the PC on the TV, driven with the space bar) + 12 phones
// (tapping their name, the bet buttons, the answer tiles and the keypad).
// One phone reloads mid-game and one loses its connection, to show recovery.
//
//   node rehearse.mjs --quiz quiz.json --url http://localhost:3102 --base /daerosquiz --out dir [--seed 3]
import { chromium, devices, webkit } from 'playwright-core';
import { io } from 'socket.io-client';
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { execSync, spawn } from 'child_process';

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
// --fast [N]: the script's own pauses (players thinking, the room laughing, the podium) N times
// shorter (default 10) and 1 s of reading time: a whole game in a couple of minutes.
const FAST = process.argv.includes('--fast') ? Number(/^\d+$/.test(process.argv[process.argv.indexOf('--fast') + 1] ?? '') ? process.argv[process.argv.indexOf('--fast') + 1] : 10) : 1;
const sleep = (ms) => realSleep(ms / FAST);

const arg = (n, d = '') => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const URL_ = arg('url', 'http://localhost:3102');
// --phones URL: the phones come in by another address (the TV on localhost, them over the network by plain http).
const PHONES = arg('phones', URL_);
const BASE = arg('base', '/daerosquiz');
const OUT = arg('out', './video');
const EMAIL = process.env.SIM_EMAIL;
const PASSWORD = process.env.SIM_PASSWORD;
const CHROME = process.env.CHROME ?? `${process.env.HOME}/.local/bin/chromium`;
mkdirSync(OUT, { recursive: true });
const CHAOS = process.argv.includes('--chaos');
const RECORD = !process.argv.includes('--no-video');
// --spawn DIR: run the server ourselves (so it can be killed mid-game and restarted).
const SPAWN = arg('spawn');
let server = null;
async function startServer() {
  const port = new URL(URL_).port;
  server = spawn('npx', ['tsx', 'src/index.ts'], { cwd: new URL('../../server/', import.meta.url).pathname, env: { ...process.env, DATA_DIR: SPAWN, PORT: port, BASE_PATH: BASE }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  server.stdout.on('data', (d) => writeFileSync(`${OUT}/server.log`, d, { flag: 'a' }));
  server.stderr.on('data', (d) => writeFileSync(`${OUT}/server.log`, d, { flag: 'a' }));
  for (let k = 0; k < 100; k++) {
    try {
      if ((await fetch(`${URL_}${BASE}/health`)).ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error('server did not start');
}
async function crashServer() {
  // Like a power cut: no graceful shutdown (the checkpoint is whatever was saved last).
  // The whole process group (npx → tsx → node), so the real server dies too.
  const pid = server.pid;
  await new Promise((r) => {
    server.once('exit', r);
    process.kill(-pid, 'SIGKILL');
  });
  // Wait until the port is really free.
  for (let k = 0; k < 50; k++) {
    try {
      await fetch(`${URL_}${BASE}/health`);
      await sleep(200);
    } catch {
      return;
    }
  }
  throw new Error('server still answering after kill -9');
}
if (SPAWN) await startServer();
const exp = JSON.parse(readFileSync(arg('quiz'), 'utf8'));
const doc = exp.quiz;
if (FAST > 1) doc.settings.readSeconds = Math.min(doc.settings.readSeconds ?? 0, 1);
const roster = doc.settings.roster;
let seed = Number(arg('seed', '3')) >>> 0;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const events = [];
const t0 = Date.now();
const note = (s) => {
  const line = `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${s}`;
  events.push(line);
  console.log(line);
};

// --- host session + game
const login = await fetch(`${URL_}${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DQ': '1' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
const [cname, cval] = cookie.split('=');
const imp = await (await fetch(`${URL_}${BASE}/api/quizzes/import`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DQ': '1', Cookie: cookie }, body: JSON.stringify(exp) })).json();
if (!imp.ok) throw new Error(JSON.stringify(imp));
const host = io(URL_, { path: `${BASE}/socket.io`, extraHeaders: { Cookie: cookie } });
let pinForAttach = null;
host.on('connect', () => pinForAttach && host.emit('host:attach', { pin: pinForAttach }, () => {}));
await new Promise((r) => host.once('connect', r));
const opened = await host.timeout(5000).emitWithAck('host:open', { quizId: imp.quiz.id });
if (!opened.ok) throw new Error(JSON.stringify(opened));
const pin = opened.pin;
pinForAttach = pin;
let hs = null;
host.on('host:state', (s) => (hs = s));
note(`game ${pin} opened (${doc.questions.length} questions)`);

// --- browsers
// --sound: the browsers aren't muted (headless ones are by default); with PULSE_SINK=… the TV's sound can be recorded.
const SOUND = process.argv.includes('--sound');
const browser = await chromium.launch({ executablePath: CHROME, args: ['--autoplay-policy=no-user-gesture-required', '--disable-gpu'], ...(SOUND ? { ignoreDefaultArgs: ['--mute-audio'] } : {}) });
const TV = process.env.TV ? { width: +process.env.TV.split('x')[0], height: +process.env.TV.split('x')[1] } : { width: 1280, height: 720 };
// --qshots: the TV during and after each of the first questions (sizes on the big screen).
const QSHOTS = process.argv.includes('--qshots');
// --gallery DIR: every screen the game goes through, TV + a few phones, with a manifest (gallery.json).
const GALLERY = arg('gallery');
if (GALLERY) mkdirSync(GALLERY, { recursive: true });
const shotsMade = [];
let shotN = 0;
async function shot(page, view, who, label) {
  if (!GALLERY) return;
  const file = `${String(++shotN).padStart(3, '0')}-${view}.png`;
  try {
    await page.screenshot({ path: `${GALLERY}/${file}` });
    shotsMade.push({ file, view, who, label, phase: hs?.phase ?? 'join', stage: hs?.duel?.stage ?? hs?.survival?.stage ?? null, q: hs ? hs.questionIndex + 1 : 0, type: hs?.question?.type ?? null });
    writeFileSync(`${GALLERY}/gallery.json`, JSON.stringify(shotsMade, null, 1));
  } catch {}
}
const PHONE = { width: 360, height: 640 };
// --safari: the phones are iPhones of several sizes on Safari's engine (`playwright-core install webkit`); the TV stays on Chromium.
const safari = process.argv.includes('--safari') ? await webkit.launch() : null;
const IPHONES = ['iPhone SE', 'iPhone SE (3rd gen)', 'iPhone 13', 'iPhone 16 Pro Max'];
const phoneCtx = (i, extra) => (safari ? newCtx({ ...devices[IPHONES[i % IPHONES.length]], ...extra }, safari) : newCtx({ viewport: PHONE, isMobile: true, hasTouch: true, ...extra }));
const rec = (dir, size) => (RECORD ? { recordVideo: { dir: `${OUT}/${dir}`, size } } : {});
// Every text any screen shows (body text + titles/placeholders), to check the language.
// Browsers are in English on the TV and every other phone: the game must still be all Spanish.
const texts = new Set();
const ENGLISH = 'en-US';
async function newCtx(opts, on = browser) {
  const ctx = await on.newContext(opts);
  await ctx.exposeBinding('__dqText', (_src, lines) => lines.forEach((l) => texts.add(l)));
  await ctx.addInitScript(() => {
    setInterval(() => {
      if (!document.body) return;
      const attrs = [...document.querySelectorAll('[title],[placeholder],[aria-label],[alt]')].flatMap((e) => ['title', 'placeholder', 'aria-label', 'alt'].map((a) => e.getAttribute(a)));
      const lines = [...document.body.innerText.split('\n'), ...attrs].map((l) => (l ?? '').trim()).filter(Boolean);
      window.__dqText(lines).catch(() => {});
    }, 500);
  });
  return ctx;
}
const tvCtx = await newCtx({ viewport: TV, ...rec('tv', TV), locale: ENGLISH });
await tvCtx.addCookies([{ name: cname, value: cval, url: `${URL_}${BASE}/` }]);
const tv = await tvCtx.newPage();
const tvStart = Date.now();
await tv.goto(`${URL_}${BASE}/host/present/${pin}${PHONES === URL_ ? '' : `?join=${PHONES}${BASE}/`}`);
if (QSHOTS) setTimeout(() => tv.screenshot({ path: `${OUT}/lobby-0.png` }).catch(() => {}), 9000);
const errors = [];
const watch = (page, who) => {
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/status of 40[14]|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED/.test(m.text()) && errors.push(`${who} console: ${m.text()}`));
  // Failed requests, with their URL (players have no session: /auth/me answering 401 is expected).
  page.on('response', (res) => res.status() >= 400 && !(res.status() === 401 && res.url().endsWith('/auth/me')) && errors.push(`${who} HTTP ${res.status()} ${res.url()}`));
};
watch(tv, 'TV');
// --badnet: one in five of the radio's files never answers, one in five fails (the first time each is asked for).
if (process.argv.includes('--badnet')) {
  const asked = new Set();
  let n = 0;
  await tvCtx.route(/\/api\/broadcast\//, async (route) => {
    const u = route.request().url();
    if (asked.has(u)) return route.continue();
    asked.add(u);
    n++;
    if (n % 5 === 1) return; // never
    if (n % 5 === 3) return route.abort();
    return route.continue();
  });
}

const phones = [];
const webProcs = () => (safari ? execSync('pgrep -f WPEWebProcess || true').toString().split('\n').filter(Boolean).map(Number).filter((p) => p !== process.pid) : []);
for (let i = 0; i < roster.length; i++) {
  const before = webProcs();
  const ctx = await phoneCtx(i, { ...(safari ? {} : { deviceScaleFactor: GALLERY ? 2 : 1 }), ...rec(`p${String(i + 1).padStart(2, '0')}`, PHONE), locale: i % 2 ? 'es-ES' : ENGLISH });
  const page = await ctx.newPage();
  watch(page, roster[i]);
  phones.push({ name: roster[i], ctx, page, pid: webProcs().find((x) => !before.includes(x)), started: Date.now(), know: 0.8 - (0.5 * i) / (roster.length - 1) });
}
writeFileSync(`${OUT}/starts.json`, JSON.stringify({ tv: tvStart, phones: phones.map((p) => p.started), t0 }));
writeFileSync(`${OUT}/names.json`, JSON.stringify(roster));

// Everyone scans the QR (opens the PIN link) and taps their name, a few seconds apart.
for (const p of phones) {
  await p.page.goto(`${PHONES}${BASE}/?pin=${pin}`);
}
const late = CHAOS ? phones[phones.length - 1] : null;
async function tapName(p) {
  const btn = p.page.locator('.roster-pick button', { hasText: p.name }).first();
  await btn.waitFor({ timeout: 10_000 });
  await btn.click();
  await p.page.waitForURL(/\/play$/, { timeout: 10_000 });
  p.joined = true;
}
if (GALLERY) {
  await phones[0].page.locator('.roster-pick button').first().waitFor({ timeout: 10_000 });
  await shot(phones[0].page, 'phone', phones[0].name, 'Elegir tu nombre');
}
for (const p of phones) {
  if (p === late) continue;
  await sleep(400 + rnd() * 600);
  await tapName(p);
  if (GALLERY && p === phones[0]) {
    await realSleep(1500);
    await shot(p.page, 'phone', p.name, 'Esperando en la sala');
  }
  note(`${p.name} joined`);
}
await sleep(3000);

const waitHost = async (pred, ms, what) => {
  let until = Date.now() + ms;
  while (!(hs && pred(hs))) {
    if (Date.now() > until) {
      // The radio holds the TV's Next until Fabio and Luciana are done: that time doesn't count.
      if (await tv.locator('.booth-hold').count()) {
        await sleep(250);
        until = Date.now() + 3000; // then the game moves on: a little time for that
        continue;
      }
      throw new Error(`timeout: ${what} (phase ${hs?.phase} q${hs?.questionIndex + 1})`);
    }
    await sleep(50);
  }
};
const space = async () => {
  await tv.bringToFront();
  // A screen that has just come up ignores the key (nobody means it that soon).
  await realSleep(800);
  await tv.keyboard.press('Space');
  // To cut a clock short the TV wants it twice.
  await realSleep(150);
  if (await tv.locator('.press-again').count()) await tv.keyboard.press('Space');
};

// --havoc (with --spawn): the first time the game is in each kind of screen, the server is killed there (kill -9)
// and started again, and then the TV is reloaded: the same screen, scores and people have to come back.
const HAVOC = process.argv.includes('--havoc');
const wrecked = new Set();
const screenNow = () => [hs.phase, hs.questionIndex, hs.duel?.stage ?? '', hs.survival?.stage ?? '', hs.rest?.kind ?? ''].join('|');
const scoresNow = () => hs.players.map((p) => `${p.name}:${p.score}`).sort().join(',');
async function havoc(what) {
  const only = arg('havoc-only', null); // just the screens whose name has this
  if (!HAVOC || wrecked.has(what) || (only && !what.includes(only))) return;
  wrecked.add(what);
  await realSleep(900); // (what happened a moment before the crash is saved within 2 s)
  const was = { screen: screenNow(), scores: scoresNow(), in: hs.interrupted, people: hs.players.filter((p) => p.connected).length };
  note(`💥 kill -9 in: ${what}${was.in ? ' (the intruder is in)' : ''}`);
  await crashServer();
  hs = null;
  await realSleep(1500);
  await startServer();
  for (let k = 0; k < 100 && !(hs && hs.players.filter((p) => p.connected).length >= was.people); k++) await realSleep(200);
  if (!hs) return errors.push(`${what}: the game didn't come back`);
  const back = hs.players.filter((p) => p.connected).length;
  if (back < was.people) errors.push(`${what}: ${back} of ${was.people} phones back after the crash`);
  if (screenNow() !== was.screen) errors.push(`${what}: ${was.screen} → ${screenNow()} after the crash`);
  if (scoresNow() !== was.scores) errors.push(`${what}: the scores changed in the crash`);
  if (was.in) {
    for (let k = 0; k < 20 && !hs.interrupted; k++) await realSleep(200);
    if (!hs.interrupted) errors.push(`${what}: the server doesn't know the intruder is still in`);
  }
  const wasPaused = hs.paused;
  await tv.reload();
  await tv.locator('.present-foot').waitFor({ timeout: 15_000 }).catch(() => errors.push(`${what}: the TV didn't come back`));
  await realSleep(was.in ? 300 : 4000);
  if (was.in) {
    // Somebody hits Next right away: he still has to come back (the radio loads first).
    await tv.keyboard.press('Space');
    for (let k = 0; k < 60 && !hs.interrupted; k++) await realSleep(200);
  }
  if (was.in && hs.interrupted) note('   he is back after the reload');
  if (was.in && !hs.interrupted) errors.push(`${what}: the intruder didn't come back after the TV's reload`);
  if (screenNow() !== was.screen && wasPaused) errors.push(`${what}: ${was.screen} → ${screenNow()} after the TV's reload`);
  if (hs.paused) {
    await tv.keyboard.press('Space');
    await waitHost((s) => !s.paused, 5000, `${what}: resumed`);
  }
}

// The room's favourite for each "most likely to" question.
const favourite = new Map(doc.questions.map((q) => [q, pick(roster)]));
// One person question nobody gets right (to show the 😈 bonus).
const foolQ = doc.questions.find((q, i) => i > 3 && !q.duel && q.type === 'single' && q.subject && q.prompt.startsWith('¿Quién'));
// Duel questions go into the game when a duel needs them: the game's question is found by its prompt.
const played = new Set();
const docQuestion = () => {
  const q = doc.questions.find((x) => x.prompt === hs.question?.prompt && !played.has(x)) ?? doc.questions.find((x) => x.prompt === hs.question?.prompt);
  played.add(q);
  return q;
};
// --lock (with --safari): iPhone 3 locks itself: its page is frozen whole for LOCK_S seconds, as iOS does, and then wakes up.
const LOCK_S = 60;
async function lockPhone(p) {
  note(`🔒 ${p.name}'s iPhone locks (page frozen ${LOCK_S} s)`);
  p.joined = false;
  p.frozen = true;
  process.kill(p.pid, 'SIGSTOP');
  await realSleep(LOCK_S * 1000);
  note(`   the server ${hs.players.find((x) => x.name === p.name).connected ? 'still thinks they are there' : 'sees them away'}; now ${hs.phase} q${hs.questionIndex + 1}`);
  process.kill(p.pid, 'SIGCONT');
  p.frozen = false;
  const t = Date.now();
  // Back for good: connected, and showing the screen the game is on (its question, or what comes after).
  for (;;) {
    await realSleep(250);
    const here = hs.players.find((x) => x.name === p.name).connected;
    const text = await p.page.evaluate(() => document.body.innerText).catch(() => '');
    if (here && !/reconect|reconnect|conectando/i.test(text) && (hs.phase !== 'open' || !hs.question || text.includes(hs.question.prompt.slice(0, 20)) || /enviada|sent/i.test(text))) break;
    if (Date.now() - t > 45_000) return errors.push(`${p.name}'s iPhone didn't come back after being locked: ${text.slice(0, 120)}`);
  }
  p.joined = true;
  note(`🔓 ${p.name}'s iPhone is back ${((Date.now() - t) / 1000).toFixed(1)} s after unlocking`);
}
let locking = null;
// --gestures: phones 1 and 2 try to get out by accident: back three times, back right after a reload, a pull down to reload.
async function gestures(p) {
  const wrong = [];
  const inGame = async (what) => {
    await realSleep(1500);
    const ok = await p.page.evaluate(() => location.pathname.endsWith('/play') && !!document.querySelector('.play-bar')).catch(() => false);
    if (!ok) wrong.push(`${what}: out of the game (${p.page.url()})`);
  };
  const back = () => p.page.evaluate(() => history.back()).catch(() => {});
  for (let n = 1; n <= 3; n++) {
    await back();
    await realSleep(400);
    if (n === 1 && !(await p.page.locator('.stay-put').count())) wrong.push('no notice after going back');
    await inGame(`back ${n}`);
  }
  const pulled = await p.page.evaluate(() => {
    const el = document.querySelector('.play');
    const ev = (type, y) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: [{ clientX: 100, clientY: y }] });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    };
    window.scrollTo(0, 0);
    ev('touchstart', 100);
    const down = ev('touchmove', 160);
    ev('touchstart', 160);
    return { down, up: ev('touchmove', 100) };
  });
  if (!pulled.down) wrong.push('pulling down would reload');
  if (pulled.up) wrong.push('scrolling the page is blocked');
  await p.page.reload();
  await inGame('reload');
  await back();
  await inGame('back right after a reload');
  if (wrong.length) errors.push(`${p.name}'s gestures: ${wrong.join('; ')}`);
  else note(`👆 ${p.name}: back, pull down and reload don't take them out`);
}
let gesturing = false;
async function restStep(i) {
  await havoc(`break (${hs.rest.kind})`);
  note(`🥃 break ${hs.rest.number} (${hs.rest.kind})`);
  const { endsAt } = hs.rest;
  await realSleep(4000);
  await space(); // too early: nothing may happen
  await realSleep(1500);
  if (hs.phase !== 'rest') errors.push('the break was skipped');
  await tv.screenshot({ path: `${OUT}/rest-${i}.png` }).catch(() => {});
  await phones[0].page.screenshot({ path: `${OUT}/rest-${i}-phone.png` }).catch(() => {});
  await realSleep(Math.max(0, endsAt - Date.now()) + 1500);
  await tv.screenshot({ path: `${OUT}/rest-${i}-over.png` }).catch(() => {});
  await space();
  await waitHost((s) => s.phase !== 'rest', 60_000, 'after the break');
}
const OVER = ['podium', 'awards', 'ended'];
let galleryDone = false;

// A duel's own screens: the leader picks on the phone (once the server draws: the TV skips the pick), the rest back a side.
async function duelSteps() {
  if (hs.phase === 'duel' && hs.duel?.stage === 'pick') {
    await havoc('duel: the leader picks');
    const d = hs.duel;
    const picker = phones.find((p) => p.name === d.picker?.name && p.joined);
    note(`⚔️ duel ${d.number}: ${d.picker?.name ?? '—'} picks${d.fixed ? ` (${d.fixed.name} is set)` : ''} among ${d.eligible.map((e) => e.name).join(', ')}`);
    await sleep(2500);
    if (picker && d.number !== 2) {
      const need = d.fixed ? 1 : 2;
      await fits(picker, 'picks');
      const names = [...d.eligible].sort(() => rnd() - 0.5).slice(0, need).map((e) => e.name);
      for (const n of names) await picker.page.locator('.duel-choices button', { hasText: new RegExp(`^${n}( |$)`) }).first().click({ timeout: 8000 });
      await picker.page.locator('.duel-go').click({ timeout: 5000 });
    } else {
      note('  📺 nobody picks: the TV draws');
      await space();
    }
    await waitHost((s) => !(s.phase === 'duel' && s.duel?.stage === 'pick'), 40_000, 'duel pick');
  }
  if (hs.phase === 'duel' && hs.duel?.stage === 'vs') {
    await havoc('duel: VS');
    const d = hs.duel;
    note(`  ${d.a.name} VS ${d.b.name}`);
    // --shots: the TV's VS screen at a few moments (the arcade, with bets flying in).
    if (process.argv.includes('--shots')) {
      const n = d.number;
      for (const [k, ms] of [[1, 1200], [2, 2600], [3, 3300], [4, 6500]]) setTimeout(() => tv.screenshot({ path: `${OUT}/vs${n}-${k}.png` }).catch(() => {}), ms);
    }
    await Promise.all(
      phones
        .filter((p) => p.joined && p.name !== d.a.name && p.name !== d.b.name)
        .map(async (p) => {
          await sleep(800 + rnd() * 4000);
          await p.page.locator('.duel-choices.two button').nth(rnd() < 0.5 ? 0 : 1).click({ timeout: 8000 });
        })
        .map((t) => t.catch((e) => errors.push(`duel bet: ${e.message.split('\n')[0]}`))),
    );
    await waitHost((s) => s.phase !== 'duel', 20_000, 'duel VS');
  }
}

async function bet(p, i) {
  if (!p.joined) return;
  const btns = p.page.locator('.wager-buttons button');
  await btns.first().waitFor({ timeout: 8000 });
  const n = await btns.count();
  const k = phones.indexOf(p);
  const sure = rnd() < p.know;
  const idx = sure ? n - 1 : rnd() < 0.2 ? 1 : 0;
  await sleep(800 + rnd() * 3500);
  await btns.nth(idx).click({ timeout: 5000 });
}

// --covered: what's written on the TV that the commentators' window or the lava pit covers, looked at all game long (covered.json + a picture of each).
if (process.argv.includes('--covered'))
  (async () => {
    const seen = {};
    let screen = '';
    let since = 0;
    for (;;) {
      await sleep(350);
      // A new screen gets a moment to settle: the pit coming up, the window flying in.
      const now = [hs?.phase, hs?.questionIndex, hs?.duel?.stage, hs?.survival?.stage].join();
      if (now !== screen) [screen, since] = [now, Date.now()];
      if (Date.now() - since < 2500) continue;
      const got = await tv
        .evaluate(() => {
          const over = [...document.querySelectorAll('.booth-pip, .booth-hold, .booth-onair, .lava-overlay')].map((e) => [e, e.getBoundingClientRect()]);
          const out = [];
          const walk = document.createTreeWalker(document.querySelector('.present') ?? document.body, NodeFilter.SHOW_TEXT);
          while (over.length && walk.nextNode()) {
            const n = walk.currentNode;
            const el = n.parentElement;
            if (!n.data.trim() || el.closest('.booth, .booth-onair, .reactions, .present-foot, .booth-hold') || getComputedStyle(el).visibility === 'hidden') continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const [e, o] of over) {
              if (e.contains(el)) continue;
              for (const r of range.getClientRects()) {
                const w = Math.min(r.right, o.right) - Math.max(r.left, o.left);
                const h = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
                if (w > 4 && h > r.height * 0.3) { out.push(`${e.classList.contains('lava-overlay') ? 'pit' : 'booth'}: ${n.data.trim().slice(0, 40)} (${el.className || el.tagName})`); break; }
              }
            }
          }
          return out;
        })
        .catch(() => []);
      if (!got.length || !hs || now !== [hs.phase, hs.questionIndex, hs.duel?.stage, hs.survival?.stage].join()) continue;
      const key = [hs.phase, hs.duel?.stage, hs.survival && 'lava'].filter(Boolean).join('-');
      seen[key] ??= {};
      const first = !Object.keys(seen[key]).length;
      for (const g of got) seen[key][g] = (seen[key][g] ?? 0) + 1;
      if (first) await tv.screenshot({ path: `${OUT}/covered-${key}.png` }).catch(() => {});
      writeFileSync(`${OUT}/covered.json`, JSON.stringify(seen, null, 1));
    }
  })();
// --phoneshots: the first four phones on each kind of screen, once, and just before they tap; and what doesn't fit on them.
const PHONESHOTS = process.argv.includes('--phoneshots');
const shotKeys = new Set();
async function fits(p, key) {
  const k = phones.indexOf(p);
  if (!PHONESHOTS || p.frozen || shotKeys.has(`${key}-${k}`)) return;
  shotKeys.add(`${key}-${k}`);
  await p.page.screenshot({ path: `${OUT}/ph-${key}-${k}.png` }).catch(() => {});
  const bad = await p.page
    .evaluate(() => {
      const out = [];
      if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`wider than the screen (${document.documentElement.scrollWidth} > ${innerWidth})`);
      for (const b of document.querySelectorAll('button.tile, .keypad .key, .likely-pick button, .duel-choices button, .duel-go, .number-input button.primary, .wager button')) {
        const r = b.getBoundingClientRect();
        if (r.width && r.bottom > innerHeight + 1) out.push(`"${b.textContent.trim().slice(0, 20)}" ends ${Math.round(r.bottom - innerHeight)} px below the screen`);
        if (r.width && (r.height < 36 || r.width < 36)) out.push(`"${b.textContent.trim().slice(0, 20)}" is only ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    })
    .catch(() => []);
  if (bad.length) note(`  📱 ${key} on ${IPHONES[k % IPHONES.length]}: ${bad.slice(-2).join('; ')}${bad.length > 2 ? ` (+${bad.length - 2})` : ''}`);
}
if (PHONESHOTS)
  (async () => {
    for (;;) {
      await realSleep(250);
      if (!hs) continue;
      const key = [hs.phase, hs.phase === 'reveal' ? hs.question?.type : '', hs.duel ? `duel-${hs.duel.stage}` : '', hs.survival ? `lava-${hs.survival.stage}` : ''].filter(Boolean).join('_');
      if (hs.phase === 'open' || shotKeys.has(`${key}-0`)) continue;
      await realSleep(700);
      for (const p of phones.slice(0, 4)) await fits(p, key);
    }
  })();
async function answer(p, i, q, sure = false) {
  if (!p.joined) return;
  const page = p.page;
  const know = sure || ((rnd() < p.know || q.subject === p.name) && q !== foolQ);
  await sleep(1200 + rnd() * 6000);
  if (phones.indexOf(p) < 4) await fits(p, `tap_${q.type}${hs.duel ? '_duel' : hs.survival ? '_lava' : ''}`);
  if (q.type === 'number') {
    const value = know ? q.answer : Math.max(1, Math.round(q.answer * (0.4 + rnd() * 1.3)));
    for (const d of String(value)) await page.locator('.keypad .key', { hasText: new RegExp(`^${d}$`) }).first().click();
    await page.locator('.number-input button.primary').click();
    return;
  }
  let text;
  if (q.type === 'true_false') text = (know ? q.answer : rnd() < 0.5) ? 'Verdadero' : 'Falso';
  else if (q.type === 'likely') text = rnd() < 0.6 ? favourite.get(q) : pick(roster);
  else {
    const right = q.options.find((o) => o.correct).text;
    const wrong = q.options.filter((o) => !o.correct).map((o) => o.text);
    text = know ? right : pick(wrong);
    if (q === foolQ && q.subject === p.name) text = right;
  }
  const sel = q.type === 'likely' ? page.locator('.likely-pick button', { hasText: new RegExp(`^${text}$`) }) : page.locator('button.tile', { hasText: text });
  await sel.first().click({ timeout: 8000 });
}

await waitHost((s) => s.players.length === roster.length - (late ? 1 : 0), 10_000, 'all joined');
if (GALLERY) {
  await realSleep(2500);
  await shot(tv, 'tv', 'TV', 'Sala de espera');
  (async () => {
    let last = '';
    const ph = (name) => phones.find((p) => p.name === name);
    while (!galleryDone) {
      await realSleep(150);
      if (!hs) continue;
      const key = [hs.phase, hs.questionIndex, hs.duel?.stage, hs.survival?.stage, hs.paused].join('|');
      if (key === last) continue;
      last = key;
      const s0 = hs;
      const q = doc.questions.find((x) => x.prompt === s0.question?.prompt);
      const lbl = `${s0.phase}${s0.duel ? ' · duelo ' + s0.duel.stage : ''}${s0.survival ? ' · final ' + s0.survival.stage : ''}`;
      // Which phones say something different here.
      const who = new Map([[phones[0].name, 'Eneko']]);
      if (s0.duel?.stage === 'pick' && s0.duel.picker) who.set(s0.duel.picker.name, 'elige');
      if (s0.duel?.a) {
        who.set(s0.duel.a.name, 'en el duelo');
        const watcher = phones.find((p) => p.name !== s0.duel.a.name && p.name !== s0.duel.b.name);
        if (watcher) who.set(watcher.name, 'mirando el duelo');
      }
      if (q?.subject && ['wager', 'open'].includes(s0.phase)) who.set(q.subject, 'de quien va la pregunta');
      if (s0.survival) {
        const ghost = s0.survival.players.find((x) => x.outAt !== null);
        if (ghost) who.set(ghost.name, 'fantasma');
      }
      const cap = async (tag) => {
        if (hs.phase !== s0.phase) return;
        await shot(tv, 'tv', 'TV', lbl + tag);
        if (s0.phase === 'reveal' || s0.phase === 'leaderboard' || s0.phase === 'podium') {
          const right = s0.players?.find((x) => x.fraction === 1 && x.name !== phones[0].name);
          const wrong = s0.players?.find((x) => x.fraction === 0 && x.name !== phones[0].name);
          if (s0.phase === 'reveal') {
            if (right) who.set(right.name, 'ha acertado');
            if (wrong) who.set(wrong.name, 'ha fallado');
          }
        }
        for (const [n, why] of who) if (ph(n)?.joined) await shot(ph(n).page, 'phone', n, `${lbl}${tag} · ${why}`);
      };
      (async () => {
        await realSleep(1400);
        await cap('');
        if (s0.phase === 'open' || s0.phase === 'podium' || s0.phase === 'awards' || s0.phase === 'duel' || s0.phase === 'survival' || s0.phase === 'reveal') {
          await realSleep(s0.phase === 'open' ? 7500 : 3500);
          await cap(' (después)');
        }
      })();
    }
  })();
}
if (QSHOTS) {
  await sleep(1200);
  await tv.screenshot({ path: `${OUT}/lobby-1.png` });
  await sleep(3000);
  await tv.screenshot({ path: `${OUT}/lobby-2.png` });
}
note(`${hs.players.length} phones in the lobby; TV starts the game`);
await sleep(4000);
await space();
// The rules come first when the radio has them (once what's being said is over). --tutorial: heard to the end, a
// picture per chapter (and nothing after it); otherwise skipped.
for (let k = 0; k < 160 && hs.phase === 'lobby' && !(await tv.locator('.tuto').count()); k++) await realSleep(250);
if (await tv.locator('.tuto').count()) {
  if (process.argv.includes('--tutorial')) {
    for (let n = 1; n <= 5; n++) {
      await tv.locator('.tuto-keys', { hasText: `${n} / 5` }).waitFor({ timeout: 90_000 });
      note(`tutorial ${n}`);
      await realSleep(3500);
      await tv.screenshot({ path: `${OUT}/tuto-${n}.png` });
      await realSleep(22_000);
      await tv.screenshot({ path: `${OUT}/tuto-${n}-late.png` });
    }
    await tv.locator('.booth-off').waitFor({ state: 'attached', timeout: 60_000 });
    note('tutorial heard');
    await space();
  } else await tv.keyboard.press('Escape');
}

const reloadAt = 3; // a phone reloads its page during this question
const dropAt = 6; // a phone loses its connection during this question
for (let i = 0; ; i++) {
  await waitHost((s) => OVER.includes(s.phase) || ['survival', 'deal', 'map', 'rest'].includes(s.phase) || (s.questionIndex === i && ['wager', 'intro', 'open'].includes(s.phase)), 20_000, `q${i + 1} start`);
  if (OVER.includes(hs.phase)) break;
  // A game in phases: the map, and the lives dealt.
  if (hs.phase === 'rest') {
    await restStep(i);
    i--;
    continue;
  }
  if (hs.phase === 'deal' || hs.phase === 'map') {
    const at = hs.phase;
    await havoc(at === 'deal' ? 'lives dealt' : 'the map');
    const j = hs.journey;
    note(at === 'deal' ? `❤️ deal ${hs.deal.number}: ${hs.deal.rows.map((r) => `${r.name} ${r.had}+${r.gained}${r.comeback ? '*' : ''}`).join(', ')}` : `🗺️ map: phase ${j.phase}, ${j.closed} of ${j.totals}, duel in ${j.nextDuel}`);
    await realSleep(3800);
    await tv.screenshot({ path: `${OUT}/${at}-${j.phase}-${i}.png` }).catch(() => {});
    // The radio's intruder: whatever the host presses, the game waits for him.
    if (hs.interrupted) {
      note('   🃏 the intruder is in');
      for (const k of ['Space', 'n', 'm', 'p', 'ArrowRight']) await tv.keyboard.press(k);
      await realSleep(6000);
      if (hs.phase !== at || hs.paused || !hs.interrupted) errors.push('the intruder was skipped');
      await havoc('the intruder is in');
    }
    await phones[0].page.screenshot({ path: `${OUT}/${at}-${j.phase}-${i}-phone.png` }).catch(() => {});
    await space();
    await waitHost((s) => s.phase !== at, 90_000, `after the ${at}`);
    i--;
    continue;
  }
  // The final elimination round's own screens: everyone's lives, then (at the end) the last one standing.
  if (hs.phase === 'survival') {
    const sv = hs.survival;
    await havoc(`lava: ${sv.stage}`);
    note(`💀 last one standing: ${sv.stage} — ${sv.players.map((p) => `${p.name} ${p.lives}/${p.start}`).join(', ')}${sv.winner ? ` → ${sv.winner.name} wins` : ''}`);
    if (QSHOTS) for (const ms of [1200, 4000]) setTimeout(() => tv.screenshot({ path: `${OUT}/survival-${sv.stage}-${ms}.png` }).catch(() => {}), ms);
    await sleep(5000);
    await space();
    await waitHost((s) => s.phase !== 'survival' || s.survival?.stage !== sv.stage, 5000, 'survival screen');
    i--;
    continue;
  }
  const duel = hs.duel;
  const sv = hs.survival;
  const shots = QSHOTS && (i < 8 || (sv && sv.number <= 3));
  if (shots)
    (async () => {
      for (let k = 0; k < 60 && hs.phase !== 'intro'; k++) await sleep(250);
      if (hs.phase !== 'intro') return;
      await sleep(900);
      await tv.screenshot({ path: `${OUT}/q${i + 1}-intro.png` }).catch(() => {});
    })();
  note(`Q${i + 1}${duel ? ` ⚔️ ${duel.a.name} ${duel.a.wins}–${duel.b.wins} ${duel.b.name}` : ''}${hs.phase === 'wager' ? ' (bets first)' : ''}`);
  if (hs.phase === 'wager') {
    if (CHAOS && i === 2) {
      note('📺 the TV loses its connection for 5 s during the bets');
      await tvCtx.setOffline(true);
      await sleep(5000);
      await tvCtx.setOffline(false);
    }
    if (CHAOS && i === 6) {
      note('📶 the Wi-Fi drops for every phone for 6 s during the bets');
      await Promise.all(phones.map((p) => p.ctx.setOffline(true)));
      await sleep(6000);
      await Promise.all(phones.map((p) => p.ctx.setOffline(false)));
      note('Wi-Fi back');
    }
    await havoc('bets');
    await Promise.all(phones.map((p) => bet(p, i).catch((e) => errors.push(`bet ${p.name} q${i + 1}: ${e.message.split('\n')[0]}`))));
    await waitHost((s) => s.phase !== 'wager' || s.questionIndex !== i, 15_000, `q${i + 1} bets`);
  }
  if (hs.phase === 'intro') await havoc(hs.survival ? 'lava question being read' : duel ? 'duel question being read' : 'question being read');
  await waitHost((s) => s.phase === 'open' && s.questionIndex === i, 70_000, `q${i + 1} open`);
  await havoc(hs.survival ? 'lava question open' : duel ? 'duel question open' : 'question open');
  if (shots) setTimeout(() => tv.screenshot({ path: `${OUT}/q${i + 1}-open.png` }).catch(() => {}), 1500);
  if (hs.survival?.sudden && !wrecked.has('sudden')) {
    wrecked.add('sudden');
    note(`☠️ sudden death from the lava's question ${hs.survival.number}`);
    await realSleep(600);
    await tv.screenshot({ path: `${OUT}/sudden.png` }).catch(() => {});
    const p = phones.find((x) => hs.survival.players.some((y) => y.name === x.name && y.lives > 1)) ?? phones[0];
    await p.page.screenshot({ path: `${OUT}/sudden-phone.png` }).catch(() => {});
  }
  if (process.argv.includes('--gestures') && !gesturing && i === 1) {
    gesturing = true;
    for (const p of phones.slice(0, 2)) void gestures(p);
  }
  if (process.argv.includes('--lock') && safari && !locking && i === 1) locking = lockPhone(phones[2]);
  // --cut: the host ends each phase early (T twice): the first on its second question, the second in its first duel.
  if (process.argv.includes('--cut') && hs.journey && hs.journey.phase < 3 && !wrecked.has(`cut${hs.journey.phase}`) && (hs.journey.phase === 1 ? i === 1 : duel)) {
    const n = hs.journey.phase;
    wrecked.add(`cut${n}`);
    await tv.keyboard.press('t');
    await realSleep(400);
    await tv.screenshot({ path: `${OUT}/cut-${n}-ask.png` });
    await tv.keyboard.press('t');
    await waitHost((s) => s.journey?.ending, 5000, 'the phase cut short');
    await realSleep(700);
    await tv.screenshot({ path: `${OUT}/cut-${n}-on.png` });
    note(`✂️ phase ${n} ends here: totals ${hs.journey.totals}`);
  }
  // The question itself only shows once the bets are in.
  const q = docQuestion();
  note(`  ${q.type}${q.subject ? ` (sobre ${q.subject})` : ''}: ${q.prompt}`);
  if (CHAOS && i === 2 && late) {
    note(`${late.name} arrives late and joins mid-game`);
    await late.page.reload();
    await tapName(late);
    await waitHost((s) => s.players.length === roster.length, 10_000, 'late joiner');
  }
  if (CHAOS && i === 11) {
    // Battery dies: that phone is gone for good; the player borrows another one.
    const p = phones[6];
    note(`🔋 ${p.name}'s phone dies; they pick up another phone`);
    await p.ctx.close();
    await waitHost((s) => !s.players.find((x) => x.name === p.name).connected, 40_000, 'dead phone noticed');
    p.ctx = await phoneCtx(6, { ...rec(`p07`, PHONE), locale: ENGLISH });
    p.page = await p.ctx.newPage();
    watch(p.page, p.name);
    await p.page.goto(`${PHONES}${BASE}/?pin=${pin}`);
    await p.page.locator('.roster-pick button', { hasText: p.name }).first().waitFor();
    await tapName(p);
    note(`${p.name} carries on from the new phone`);
  }
  if (CHAOS && i === 12) {
    const p = phones[1];
    note(`${p.name} taps "Salir" by mistake, confirms, and comes back`);
    p.page.once('dialog', (d) => d.accept());
    await p.page.locator('.play-bar button.link').click();
    await p.page.waitForURL((u) => !u.pathname.endsWith('/play'));
    await p.page.goto(`${PHONES}${BASE}/?pin=${pin}`);
    await tapName(p);
  }
  if (CHAOS && i === 4) {
    note('TV page reloads mid-question');
    await tv.reload();
    await tv.locator('.present-foot').waitFor({ timeout: 15_000 });
  }
  if (CHAOS && i === 8 && SPAWN) {
    await sleep(2500);
    note('💥 SERVER CRASH (kill -9) while the question is open');
    await crashServer();
    await sleep(3000);
    await startServer();
    note('server back; waiting for the game to come back paused');
    await waitHost((s) => s.paused && s.restored, 30_000, 'restored game');
    await waitHost((s) => s.players.filter((p) => p.connected).length === roster.length, 60_000, 'all phones back');
    note('all phones reconnected by themselves; TV presses Space to resume');
    await sleep(2000);
    await space();
    await waitHost((s) => !s.paused, 5000, 'resumed');
  }
  if (CHAOS && i === 10) {
    const p = phones[2];
    note(`${p.name} closes the tab and opens the web again`);
    await p.page.close();
    p.page = await p.ctx.newPage();
    watch(p.page, p.name);
    await p.page.goto(`${PHONES}${BASE}/`);
    await p.page.locator('.banner a.button').click();
    await p.page.waitForURL(/\/play$/);
  }
  const tasks = phones.map(async (p, k) => {
    // In a duel only its two answer.
    if (duel && !duel.watchBonus && p.name !== duel.a.name && p.name !== duel.b.name) return;
    if (i === reloadAt && k === 4) {
      note(`${p.name} reloads the page mid-question`);
      await p.page.reload();
      await p.page.locator('.tiles, .keypad, .likely-pick').first().waitFor({ timeout: 10_000 });
    }
    if (i === dropAt && k === 8) {
      note(`${p.name} loses the connection for 4 s`);
      await p.ctx.setOffline(true);
      await sleep(4000);
      await p.ctx.setOffline(false);
      note(`${p.name} back online`);
      await p.page.locator('.tiles, .keypad, .likely-pick').first().waitFor({ timeout: 20_000 });
    }
    // Out of the final round: a ghost answers now and then, and may well be too late (nobody waits for them).
    if (sv && sv.players.find((x) => x.name === p.name)?.outAt !== null) {
      // --ghosts: they always do, and right, to see them come back.
      if (process.argv.includes('--ghosts') || rnd() < 0.5) await answer(p, i, q, process.argv.includes('--ghosts')).catch(() => {});
      return;
    }
    await answer(p, i, q);
  });
  await Promise.all(tasks.map((t, k) => t.catch((e) => errors.push(`answer ${phones[k].name} q${i + 1}: ${e.message.split('\n')[0]}`))));
  await waitHost((s) => s.phase === 'reveal' && s.questionIndex === i, 40_000, `q${i + 1} reveal`);
  await havoc(hs.survival ? 'lava reveal' : duel ? 'duel reveal' : 'reveal');
  const r = hs.reveal;
  // The final round's reveal moves: the answer, the camera down to the pit, the drum roll, the falls.
  for (const ms of hs.survival ? [1000, 3000, 4300, 7400] : [3000]) if (shots) setTimeout(() => tv.screenshot({ path: `${OUT}/q${i + 1}-reveal${hs.survival ? `-${ms}` : ''}.png` }).catch(() => {}), ms);
  if (hs.survival) note(`  💀 ${hs.survival.players.map((p) => `${p.name} ${p.lives}${p.lost ? ` (−${p.lost})` : ''}${p.back ? ' 🔥BACK' : p.run ? ` 👻${p.run}` : ''}`).join(', ')}${hs.survival.saved ? ' — all wrong, nobody loses' : ''}`);
  note(`  reveal: ${r?.fooled ? `😈 ${r.fooled.name} +${r.fooled.points}` : ''}${r?.shamed ? `😳 ${r.shamed.names.join(',')} −${r.shamed.points}` : ''} ${hs.players.filter((p) => p.fraction === 1).length} right`);
  if (hs.survival?.suddenNext) {
    // Next at once: the game has to wait until it has been announced.
    const t0 = Date.now();
    await space();
    for (let k = 0; k < 80 && !(await tv.locator('.sudden-sign').count()); k++) await realSleep(250);
    await realSleep(900);
    await tv.screenshot({ path: `${OUT}/sudden-next.png` }).catch(() => {});
    await phones[0].page.screenshot({ path: `${OUT}/sudden-next-phone.png` }).catch(() => {});
    await waitHost((s) => s.phase !== 'reveal', 60_000, 'the announcement over');
    note(`☠️ announced: Next pressed at once waited ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    continue;
  }
  if (hs.survival?.players.some((p) => p.back) && !wrecked.has('back')) {
    wrecked.add('back');
    const who = phones.find((p) => p.name === hs.survival.players.find((x) => x.back).name);
    for (const ms of [3500, 3000, 1200, 1200]) {
      await realSleep(ms);
      await tv.screenshot({ path: `${OUT}/back-${ms}-${Date.now() % 100000}.png` }).catch(() => {});
    }
    await who.page.screenshot({ path: `${OUT}/back-phone.png` }).catch(() => {});
  }
  await sleep(hs.survival ? 8000 : 7000); // the room laughs
  if (duel && hs.duel?.point) note(`  ⚔️ point to ${hs.duel.point === 'a' ? duel.a.name : duel.b.name}`);
  await space(); // → leaderboard (or podium, a duel, its next question or its result)
  await waitHost((s) => s.phase !== 'reveal', 40_000, `q${i + 1} leaderboard`); // (Next waits for the radio)
  if (hs.phase === 'duel' && hs.duel?.stage === 'result') {
    await havoc('duel result');
    const d = hs.duel;
    if (QSHOTS) setTimeout(() => tv.screenshot({ path: `${OUT}/duel${d.number}-result.png` }).catch(() => {}), 2500);
    note(`  ⚔️ result ${d.a.name} ${d.a.wins}–${d.b.wins} ${d.b.name}: ${d.winner ? `${d.winner === 'a' ? d.a.name : d.b.name} steals ${d.steal}` : 'draw'}`);
    await sleep(5000);
    await space();
    await waitHost((s) => s.phase !== 'duel', 40_000, 'duel result');
  }
  await duelSteps();
  if (hs.phase === 'leaderboard') {
    await havoc('standings');
    if (QSHOTS && i < 8) setTimeout(() => tv.screenshot({ path: `${OUT}/q${i + 1}-board.png` }).catch(() => {}), 3000);
    await sleep(4500);
    await space();
  }
}
// Podium and the awards, one by one.
// (By the clock: with the radio on, each one waits until they've finished talking.)
const endBy = Date.now() + 300_000;
for (let k = 0; Date.now() < endBy && hs.phase !== 'ended'; k++) {
  if (QSHOTS) for (const ms of hs.phase === 'podium' ? [2500, 8000] : [2500]) setTimeout(() => tv.screenshot({ path: `${OUT}/end${k}-${ms}.png` }).catch(() => {}), ms);
  if (hs.phase === 'rest') {
    await restStep('end');
    continue;
  }
  await havoc(hs.phase);
  await sleep(hs.phase === 'podium' ? 9000 : 5000);
  if (hs.phase !== 'ended') await space();
}
await sleep(6000);
if (hs.phase !== 'ended') errors.push(`the game never ended (${hs.phase})`);
// Integrity: every phone ends on the same score the host sees.
for (const p of phones) {
  const shown = await p.page.locator('body').innerText();
  const score = hs.players.find((x) => x.name === p.name)?.score;
  if (score === undefined || !shown.replace(/\./g, '').includes(String(score))) errors.push(`${p.name}: phone doesn't show final score ${score}`);
}
note(`game over: ${[...hs.players].sort((a, b) => b.score - a.score).map((p) => `${p.name} ${p.score}`).join(', ')}`);
galleryDone = true;
writeFileSync(`${OUT}/texts.txt`, [...texts].sort().join('\n') + '\n');
writeFileSync(`${OUT}/events.txt`, events.join('\n') + '\n\nERRORS:\n' + errors.join('\n'));
await tvCtx.close();
for (const p of phones) await p.ctx.close();
await browser.close();
host.close();
if (server) await crashServer();
console.log(errors.length ? `ERRORS (${errors.length}):\n${errors.slice(0, 40).join('\n')}` : 'no errors');
process.exit(0);
