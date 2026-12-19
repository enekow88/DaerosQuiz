// Rehearse a whole game with bot phones: imports a quiz export, opens it, and
// plays it with one bot per guest on the quiz's roster (or --players N bots)
// while a host socket presses Next like the presenter's space bar would.
// Each bot "knows" a share of the answers (best to worst) and bets the most
// when it knows, sometimes blind. Checks the rules on the way:
//   - nothing says who a question is about before the reveal;
//   - nobody ever drops to 0 points;
//   - the subject never scores but the "fooled" bonus; the most voted pays.
// One bot drops out and comes back mid-game (a phone going to sleep).
//
//   SIM_EMAIL=host@example.com SIM_PASSWORD=… npx tsx src/scripts/simParty.ts \
//     --quiz quiz.json [--url http://localhost:3002] [--base /daerosquiz] [--seed 1] [--fast]
//
// --fast sets the reading time to 0 (the timers still run: bets and answers close early when everyone is in).
import { readFileSync } from 'fs';
import { io as connect, type Socket } from 'socket.io-client';
import { CSRF_HEADER } from '../../../shared/api';
import { PROTOCOL_VERSION, type ClientToServerEvents, type HostGameState, type PlayerSelf, type PublicGameState, type ServerToClientEvents } from '../../../shared/protocol';

type Sock = Socket<ServerToClientEvents, ClientToServerEvents>;
const arg = (name: string, def = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const URL_ = arg('url', 'http://localhost:3002').replace(/\/$/, '');
const BASE = arg('base', process.env.BASE_PATH ?? '');
const api = `${URL_}${BASE}/api`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Small seeded RNG (mulberry32), so a run can be repeated.
let seed = Number(arg('seed', '1')) >>> 0;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

async function call(cookie: string, method: string, route: string, body?: unknown) {
  const r = await fetch(`${api}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', [CSRF_HEADER]: '1', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { res: r, json: (await r.json()) as any };
}

const sock = (cookie?: string): Sock => connect(URL_, { path: `${BASE}/socket.io`, forceNew: true, extraHeaders: cookie ? { Cookie: cookie } : undefined });

interface Bot {
  name: string;
  know: number;
  s: Sock;
  clientId: string;
  state: PublicGameState | null;
  me: PlayerSelf | null;
  bet: number;
  answered: number;
  minScore: number;
}

async function main() {
  const exp = JSON.parse(readFileSync(arg('quiz'), 'utf8'));
  if (process.argv.includes('--fast')) exp.quiz.settings.readSeconds = 0;
  const doc = exp.quiz;
  const roster: string[] = doc.settings.roster?.length ? doc.settings.roster : Array.from({ length: Number(arg('players', '12')) }, (_, i) => `Bot ${i + 1}`);

  const login = await call('', 'POST', '/auth/login', { email: process.env.SIM_EMAIL, password: process.env.SIM_PASSWORD });
  const cookie = login.res.headers.get('set-cookie')?.split(';')[0];
  if (!login.res.ok || !cookie) throw new Error(`login failed: ${login.res.status}`);
  const imported = await call(cookie, 'POST', '/quizzes/import', exp);
  if (!imported.json.ok) throw new Error(`import failed: ${JSON.stringify(imported.json)}`);
  const quizId: number = imported.json.quiz.id;

  const host = sock(cookie);
  let hs: HostGameState | null = null;
  host.on('host:state', (s) => (hs = s));
  await new Promise<void>((r) => host.once('connect', () => r()));
  const opened = await host.timeout(5000).emitWithAck('host:open', { quizId });
  if (!opened.ok) throw new Error(`host:open failed: ${JSON.stringify(opened)}`);
  const pin = opened.pin;
  console.log(`quiz ${quizId}, game PIN ${pin}, ${doc.questions.length} questions, ${roster.length} players`);

  const problems: string[] = [];
  const problem = (p: string) => {
    if (problems.length < 30) problems.push(p);
  };
  // A bot's "knowledge": the best knows 75 % of answers, the worst 25 %.
  const knows = roster.map((_, i) => 0.75 - (0.5 * i) / Math.max(1, roster.length - 1));
  // "Most likely to…": the room leans towards one person per question.
  const favourite = doc.questions.map(() => pick(roster));

  const leakCheck = (b: Bot, what: string, x: unknown) => {
    const st = b.state;
    if (!st || st.phase === 'reveal' || st.phase === 'leaderboard' || st.phase === 'podium' || st.phase === 'awards' || st.phase === 'ended') return;
    const j = JSON.stringify(x);
    if (j.includes('"subject"')) problem(`leak: "subject" in ${what} (${st.phase}, q${st.questionIndex + 1}) to ${b.name}`);
  };

  const wire = (b: Bot) => {
    b.s.on('srv:ping', (cb) => cb());
    b.s.on('game:state', (st) => {
      b.state = st;
      leakCheck(b, 'game:state', st);
      act(b);
    });
    b.s.on('game:you', (me) => {
      b.me = me;
      leakCheck(b, 'game:you', me);
      b.minScore = Math.min(b.minScore, me.score);
      act(b);
    });
  };
  /** Whether the bot "knows" question i (fixed per bot and question). */
  const knowTable = roster.map((_, k) => doc.questions.map(() => rnd() < knows[k]));
  const gambleTable = roster.map(() => doc.questions.map(() => rnd() < 0.15));

  function act(b: Bot) {
    const st = b.state;
    const me = b.me;
    if (!st || !me || st.paused || me.questionIndex !== st.questionIndex) return;
    const i = st.questionIndex;
    const k = roster.indexOf(b.name);
    const q = doc.questions[i];
    if (st.phase === 'wager' && b.bet !== i && !me.bet && st.wager) {
      b.bet = i;
      const shares = st.wager.shares;
      const share = knowTable[k][i] ? shares[shares.length - 1] : gambleTable[k][i] ? shares[1] : 0;
      setTimeout(() => b.s.emit('player:bet', { questionIndex: i, share }, (r) => !r.ok && problem(`bet ${b.name} q${i + 1}: ${r.error}`)), 200 + rnd() * 2000);
    }
    if (st.phase === 'open' && b.answered !== i && !me.myAnswer && st.question) {
      b.answered = i;
      const know = knowTable[k][i] || q.subject === b.name;
      let answer: unknown;
      if (q.type === 'true_false') answer = know ? q.answer : rnd() < 0.5;
      else if (q.type === 'number') answer = know ? q.answer : Math.max(0, Math.round(q.answer * (0.4 + rnd() * 1.2)));
      else if (q.type === 'likely') {
        const fav = q.options.find((o: any) => o.text === favourite[i]);
        answer = rnd() < 0.55 ? fav.id : pick(q.options as any[]).id;
      } else answer = know ? q.options.find((o: any) => o.correct).id : pick(q.options as any[]).id;
      setTimeout(() => b.s.emit('player:answer', { questionIndex: i, answer }, (r) => !r.ok && problem(`answer ${b.name} q${i + 1}: ${r.error}`)), 300 + rnd() * 4000);
    }
  }

  // Phones join: look at the guest list, tap their own name.
  const bots: Bot[] = [];
  for (const name of roster) {
    const s = sock();
    await new Promise<void>((r) => s.once('connect', () => r()));
    await s.timeout(5000).emitWithAck('hello', { protocol: PROTOCOL_VERSION });
    const list = await s.timeout(5000).emitWithAck('player:roster', { pin });
    if (!list.ok || (doc.settings.roster?.length && !list.roster.includes(name))) problem(`roster for ${name}: ${JSON.stringify(list)}`);
    const b: Bot = { name, know: 0, s, clientId: `sim-${pin}-${name}`, state: null, me: null, bet: -1, answered: -1, minScore: Infinity };
    wire(b);
    const r = await s.timeout(5000).emitWithAck('player:join', { pin, name, clientId: b.clientId });
    if (!r.ok) throw new Error(`join ${name}: ${r.error}`);
    bots.push(b);
  }
  // A second phone can't take a name that's already taken.
  {
    const s = sock();
    await new Promise<void>((r) => s.once('connect', () => r()));
    await s.timeout(5000).emitWithAck('hello', { protocol: PROTOCOL_VERSION });
    const r = await s.timeout(5000).emitWithAck('player:join', { pin, name: roster[0], clientId: `sim-${pin}-dupe` });
    if (doc.settings.roster?.length && (r.ok || r.error !== 'name_taken')) problem(`duplicate name was not refused: ${JSON.stringify(r)}`);
    s.close();
  }
  console.log(`${bots.length} phones joined`);

  const waitHost = async (pred: (s: HostGameState) => boolean, ms: number, what: string) => {
    const until = Date.now() + ms;
    while (!(hs && pred(hs))) {
      if (Date.now() > until) throw new Error(`timed out waiting for ${what} (phase ${hs?.phase}, q${(hs?.questionIndex ?? 0) + 1})`);
      await sleep(25);
    }
  };
  const press = async () => {
    const s = hs!;
    const r = s.phase === 'lobby' ? await host.timeout(5000).emitWithAck('host:start') : await host.timeout(5000).emitWithAck('host:next', { phase: s.phase, questionIndex: s.questionIndex });
    if (!r.ok) throw new Error(`next failed in ${s.phase}: ${r.error}`);
  };

  const started = Date.now();
  const log: string[] = [];
  const dropAt = Math.floor(doc.questions.length / 3);
  const sleeper = bots[Math.floor(bots.length / 2)];
  await waitHost((s) => s.players.length === bots.length, 5000, 'players');
  await press();
  for (let i = 0; i < doc.questions.length; i++) {
    const q = doc.questions[i];
    if (i === dropAt) {
      // A phone goes to sleep during the betting and comes back while the question is open.
      sleeper.s.disconnect();
      await sleep(500);
      sleeper.s.connect();
      await new Promise<void>((r) => sleeper.s.once('connect', () => r()));
      await sleeper.s.timeout(5000).emitWithAck('hello', { protocol: PROTOCOL_VERSION });
      const r = await sleeper.s.timeout(5000).emitWithAck('player:rejoin', { pin, clientId: sleeper.clientId });
      if (!r.ok) problem(`rejoin failed: ${r.error}`);
    }
    const before = new Map(hs!.players.map((p) => [p.name, p.score]));
    await waitHost((s) => s.phase === 'reveal' && s.questionIndex === i, 90_000, `reveal of q${i + 1}`);
    const s = hs!;
    const after = new Map(s.players.map((p) => [p.name, p.score]));
    const diff = (n: string) => (after.get(n) ?? 0) - (before.get(n) ?? 0);
    let note = '';
    if (q.subject) {
      const d = diff(q.subject);
      const fooled = s.reveal?.fooled;
      if (fooled ? d !== fooled.points : d !== 0) problem(`q${i + 1}: subject ${q.subject} changed by ${d} (fooled: ${JSON.stringify(fooled)})`);
      note = fooled ? `😈 ${fooled.name} engaña a ${fooled.fooled}: +${fooled.points}` : `sobre ${q.subject}: le pillan`;
    }
    if (q.type === 'likely') note = s.reveal?.shamed ? `😳 ${s.reveal.shamed.names.join(', ')} (${s.reveal.shamed.votes} votos) −${s.reveal.shamed.points}` : 'sin votos';
    const mode = s.wager?.mode ?? '-';
    const right = s.players.filter((p) => p.fraction === 1).length;
    log.push(`${String(i + 1).padStart(2)} ${q.type.padEnd(10)} ${mode.padEnd(6)} ${String(right).padStart(2)} bien  ${note}`);
    await press(); // → leaderboard (or podium)
    await waitHost((x) => x.phase !== 'reveal', 5000, 'leaderboard');
    if (hs!.phase === 'leaderboard') await press();
  }
  // Podium → awards → ended.
  for (let k = 0; k < 12 && hs!.phase !== 'ended'; k++) {
    await sleep(100);
    if (hs!.phase === 'podium' || hs!.phase === 'awards') await press().catch(() => {});
  }
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(log.join('\n'));
  const final = [...hs!.players].sort((a, b) => b.score - a.score);
  console.log(`\nfinal (${secs}s of play):`);
  final.forEach((p, r) => {
    const b = bots.find((x) => x.name === p.name)!;
    console.log(`${String(r + 1).padStart(2)}. ${p.name.padEnd(8)} ${String(p.score).padStart(6)}  (sabe ${Math.round(100 * knows[roster.indexOf(p.name)])} %, mínimo ${b.minScore})`);
  });
  for (const b of bots) if (b.minScore <= 0) problem(`${b.name} dropped to ${b.minScore}`);
  console.log(`\nawards: ${(hs!.awards ?? []).map((a: any) => `${a.emoji ?? ''} ${a.name?.es ?? a.id}`).join(' · ') || '(none shown)'}`);
  console.log(problems.length ? `\nPROBLEMS:\n- ${problems.join('\n- ')}` : '\nOK: no leaks, nobody at 0, subjects and shame settled right');
  for (const b of bots) b.s.close();
  host.close();
  process.exit(problems.length ? 1 : 0);
}

main().catch((e) => {
  console.error('sim failed:', e);
  process.exit(1);
});
