import { fooledMany, type HostGameState, type LeaderboardEntry, type SurvivalInfo } from '../../../shared/protocol';

// The lunch game's radio broadcast: what Fabio and Luciana talk about, read off the big screen's
// state. `detect` compares the state before and after a change (and runs on a timer for the clock)
// and returns the moments worth a take; the Booth plays them. They only ever talk about what the
// screen already shows (never a question or its answer before the reveal). Between the reactions
// runs a thread: a short word as each question comes up (its number and kind: on screen already),
// and every other question some talk of their own while it's answered (stories told in chapters,
// a line about a guest's costume, the table), quietly underneath (`bg`).

/** A moment for the booth: `ev` names the takes (`<ev>.<n>[@<guest>].mp3`), `who` = a guest-list name. */
export interface Moment {
  ev: string;
  who?: string;
  /** Full screen (the connection, a pause, the goodbye); otherwise a window in a corner. */
  full?: boolean;
  /** Higher first when there are too many. */
  prio: number;
  /** Still worth saying in this state (the screen it was about is still on). */
  valid: (g: HostGameState) => boolean;
  /** Old news after this (server ms): what everyone has already seen and laughed at isn't told. */
  until?: number;
  /** Not before this (server ms): e.g. the lava's fall comes after its drum roll. */
  at?: number;
  /** Talk underneath the question (voices only, quieter; no booth on screen). */
  bg?: boolean;
  /** Must be over by then (server ms): only a take that fits is played, else none. */
  fitBy?: number;
  /** This very take (the tutorial's chapters). */
  take?: string;
  /** What `mem.done` has for it, to forget if it's cut off. */
  key?: string;
  /** Tried in turn when `ev` has no take that fits. */
  alt?: string[];
}

/** The moment that is the question itself, read aloud. */
export const READING = 'pregunta';

/** The stories told in chapters (`<story>.<chapter>.mp3`), one after the other. */
export const STORIES = ['hilo_bigote', 'hilo_apuesta', 'hilo_cafe'];
/** Question kinds with words of their own as they come up (`sig_<type>`). */
const KIND_LINES = new Set(['number', 'true_false', 'likely']);
/** The talk underneath ends this long before the question does (on those questions it fills the time: no last-seconds line). */
export const TALK_MARGIN_MS = 1500;
/** …and starts this long after it opens (time to read the options). */
const TALK_DELAY_MS = 3000;

/** Where the intruder comes from, take by take (default: up from behind the desk). */
export const ENTRANCES: Record<string, 'techo'> = { intruso_4: 'techo' };
/** The map is on this long before the intruder cuts in. */
export const INTRUDER_DELAY_MS = 2500;

/** What has been said already, across calls. */
export interface BroadcastMemory {
  done: Set<string>;
  leader: string | null;
  streaks: Map<string, number>;
  /** Chapters told per story. */
  chapters: Record<string, number>;
  /** How many times they've talked underneath (what comes next takes turns). */
  talks: number;
  /** How often each guest has been the news: with several to tell, whoever has been named least goes first. */
  named: Record<string, number>;
  /** The last thing told, so that the next is something else if it can be. */
  last: string;
  /** The question last read aloud: its reveal may have a jab of its own (`zasca_…`). */
  read?: { qi: number; take: string };
  /** The jabs there are (`zasca_<h>` or `zasca_<h>@<guest>`), from the takes' list (Booth). */
  jabs?: Set<string>;
  /** The opening film is still to come (Present: `Opening.tsx`): the lobby is the film's, they don't greet anyone yet. */
  quiet?: boolean;
  /** The opening film has been shown: they greet whoever is in, however many. */
  opened?: boolean;
}

export const newMemory = (): BroadcastMemory => ({ done: new Set(), leader: null, streaks: new Map(), chapters: {}, talks: 0, named: {}, last: '' });

/**
 * A question's jab at its reveal: `zasca_<h>.1.mp3` (h = its reading's, `pregunta_<h>.1.mp3`), about whoever the question was
 * about; on a "most likely" one, `zasca_<h>.1@<guest>.mp3`, about whoever the room voted (alone at the top). Not every
 * question has one (then the usual reveal talk); in the lava after the falls.
 */
/**
 * A new question's bumper on the big screen (`Bumper.tsx`): it comes up on a wager, or on an intro not after one.
 * The word before the question lands with it; the reading waits until it's gone and a breath more.
 */
export const BUMPER_MS = 1500;
export const showsBumper = (prev: Pick<HostGameState, 'phase' | 'questionIndex'> | null, g: Pick<HostGameState, 'phase' | 'questionIndex' | 'wager'>) =>
  (g.phase === 'wager' || (g.phase === 'intro' && !g.wager)) && !!prev && (prev.phase !== g.phase || prev.questionIndex !== g.questionIndex);
const WORD_LEAD_MS = 350;
export const READ_LEAD_MS = BUMPER_MS + 1000;

/** A vote tied at the top: its own jab (`voto_empate.<n>.mp3`), whichever vote it is. */
export const TIE_JAB = 'voto_empate';

export const jabOf = (take: string) => take.replace(/^pregunta_/, 'zasca_').replace(/\.\d+\.mp3$/, '');

/** A guest's own lines (their costume): this many each (`personal.<n>@<guest>.mp3`). */
export const PERSONAL_LINES = 3;

/** Someone among `names` with an own line left, booked; or undefined. */
function personal(mem: BroadcastMemory, names: string[]): string | undefined {
  const left = (n: string) => [...Array(PERSONAL_LINES).keys()].filter((i) => !mem.done.has(`personal:${n}:${i + 1}`));
  const name = pick(names.filter((n) => left(n).length));
  if (name) mem.done.add(`personal:${name}:${left(name)[0] + 1}`);
  return name;
}

/** The next chapter to tell (story and number), or null when all are told. */
export function nextChapter(mem: BroadcastMemory, have: (story: string, n: number) => boolean): [string, number] | null {
  for (const story of STORIES) {
    const n = (mem.chapters[story] ?? 0) + 1;
    if (have(story, n)) return [story, n];
  }
  return null;
}

/**
 * A lava reveal, step by step (ms from its start), for the picture (Arcade.tsx) and the voices: the hearts break, those
 * out of lives fall one after another, those who come back climb out one after another, and sudden death is announced.
 */
export const PIT = { hit: 3900, each: 650, settle: 1600, back: 1100, sign: 1100 };
export const pitBackAt = (losers: number): number => PIT.hit + losers * PIT.each + (losers ? PIT.settle : 0);
export const suddenDelay = (s: SurvivalInfo): number =>
  pitBackAt(s.players.filter((p) => p.lost > 0).length) + s.players.filter((p) => p.back).length * PIT.back + PIT.sign;
/** Everyone's place over the lava: most lives at the start first. It's also the order they fall in. */
export const pitOrder = (s: SurvivalInfo): SurvivalInfo['players'] => [...s.players].sort((a, b) => b.start - a.start || a.name.localeCompare(b.name));

/** A reaction starts within this of what it's about, or it isn't said. */
export const FRESH_MS = 4000;
/** Not reactions: what they say carries the game (its rules, its ceremonies), however long it takes to get to it. */
const NOT_NEWS = /^(todos_listos|muerte_subita|tip_|reparto_|remontada|descanso_|gracias|intruso_|duelo_(elige|lado|vs|apuestas)|podio_|campeon|final_|lava_empieza|ultimo_en_pie)/;

/**
 * What to say next out of `queue`, and when: whatever's time has come (first the most important), else the one that's
 * next to come. What's old news or belongs to a screen that's gone is left out (`gone`).
 */
export function nextUp(queue: Moment[], g: HostGameState, now: number): { m: Moment | null; wait: number; rest: Moment[]; gone: Moment[] } {
  const stands = (m: Moment) => m.valid(g) && !(m.until !== undefined && now > m.until);
  const live = queue.filter(stands);
  const gone = queue.filter((m) => !stands(m));
  const due = live.filter((m) => (m.at ?? 0) <= now).sort((a, b) => b.prio - a.prio);
  const m = due[0] ?? [...live].sort((a, b) => a.at! - b.at!)[0] ?? null;
  return { m, wait: m ? Math.max(0, (m.at ?? 0) - now) : 0, rest: live.filter((x) => x !== m), gone };
}

/** They speak just after what they saw. */
const VOICE_LAG_MS = 300;
/** How far the shout for the falls may run into somebody climbing out. */
const SHOUT_OVER_MS = 1700;
/** When they may talk about who fell. */
export const LAVA_HIT_MS = PIT.hit + VOICE_LAG_MS;
/** Never cut short by Next: the rules change with it. */
export const SUDDEN = 'muerte_subita';

/** The file-name form of a guest's name (as the takes were saved). */
export const guestSlug = (name: string) => name.toLowerCase().replace(/ /g, '_');

const once = (mem: BroadcastMemory, key: string) => {
  if (mem.done.has(key)) return false;
  mem.done.add(key);
  return true;
};

/** The same screen: phase, question and the duel's / last-one-standing's stage. */
const screenOf = (g: HostGameState) => `${g.phase}|${g.questionIndex}|${g.duel?.stage ?? ''}|${g.survival?.stage ?? ''}|${g.awardIndex}`;
const sameScreen = (g0: HostGameState) => {
  const s = screenOf(g0);
  return (g: HostGameState) => !g.paused && screenOf(g) === s;
};
const pick = <T,>(a: T[]): T | undefined => a[Math.floor(Math.random() * a.length)];
const chance = (p: number) => Math.random() < p;

/**
 * The moments `g` brings after `prev` (null: the first state seen). `now` is the server's clock
 * (for the end of a question's time). Mutates `mem`.
 */
export function detect(prev: HostGameState | null, g: HostGameState, mem: BroadcastMemory, now: number): Moment[] {
  const ms = moments(prev, g, mem, now);
  for (const m of ms) if (!m.bg && !m.full && !NOT_NEWS.test(m.ev)) m.until ??= (m.at ?? now) + FRESH_MS;
  return ms;
}

function moments(prev: HostGameState | null, g: HostGameState, mem: BroadcastMemory, now: number): Moment[] {
  const out: Moment[] = [];
  const add = (ev: string, prio: number, valid: Moment['valid'], who?: string | null, full?: boolean) => {
    if (who === null) return;
    out.push({ ev, prio, valid, who: who ?? undefined, full });
  };
  const here = sameScreen(g);
  const entered = !prev || screenOf(prev) !== screenOf(g);
  const named = (name: string | null | undefined) => (name && (!g.roster || g.roster.includes(name)) ? name : null);

  // Pauses: a word on the way out and on the way back.
  if (prev && !prev.paused && g.paused) add('pausa', 9, (x) => x.paused, undefined, true);
  if (prev && prev.paused && !g.paused) {
    // Never over a question (and a question being read is simply read again).
    if (!['wager', 'intro', 'open'].includes(g.phase)) add('sigue', 9, (x) => !x.paused, undefined, true);
    else if (!(g.phase === 'intro' && g.voice)) out.push({ ev: 'sigue', prio: 9, valid: (x) => !x.paused, bg: true });
  }
  if (g.paused) return out;

  // The connection, full screen: once most of the guest list is in (the QR code is no longer needed),
  // or at once without a list.
  const inside = g.players.filter((p) => p.connected).length;
  const most = (g.roster?.length ? inside >= Math.ceil(g.roster.length * 0.75) : true) || !!mem.opened;
  // Before the opening film the booth isn't on the air yet: no greeting, nobody's arrival told.
  const hush = g.phase === 'lobby' && !!mem.quiet;
  if (g.phase === 'lobby' && !hush && most && once(mem, 'saludo')) add('saludo', 10, (x) => x.phase === 'lobby', undefined, true);

  // Who arrives (lobby) or comes back (mid-game).
  if (prev) {
    const was = new Map(prev.players.map((p) => [p.id, p.connected]));
    for (const p of g.players) {
      if (!p.connected) continue;
      if (!was.has(p.id) && g.phase === 'lobby' && !hush && once(mem, `llega:${p.name}`)) add('llega', 3, (x) => x.phase === 'lobby', named(p.name));
      else if (was.get(p.id) === false && g.phase !== 'lobby' && g.phase !== 'intro' && once(mem, `vuelve:${p.name}:${g.questionIndex}`))
        add('vuelve', 1, (x) => x.phase !== 'intro' && x.phase !== 'ended', named(p.name));
    }
  }
  if (g.phase === 'lobby' && !hush && g.roster?.length && g.roster.every((n) => g.players.some((p) => p.name === n && p.connected)) && once(mem, 'todos_listos'))
    add('todos_listos', 6, (x) => x.phase === 'lobby');

  const qi = g.questionIndex;
  if (g.phase === 'intro' && g.voice) mem.read = { qi, take: g.voice.take };
  // Betting.
  if (g.phase === 'wager' && g.wager) {
    if (entered) {
      if (g.wager.mode === 'final' && once(mem, 'final_apuestas')) add(chance(0.5) ? 'final_fase' : 'final_apuestas', 6, here);
      else add('apuesta_abre', 4, here);
    }
    if (g.wager.decided >= g.playerCount && g.playerCount > 1 && once(mem, `apuestas_cerradas:${qi}`)) add('apuestas_cerradas', 3, here);
  }

  // A word as each question comes up: its number and kind are on screen; never what it's about.
  // After the bumper (not when the question was bet on first: its bumper came then).
  const lead = g.phase === 'intro' && entered && !g.wager ? now : null;
  if (g.phase === 'intro' && entered && once(mem, `sig:${qi}`)) {
    const intro = (x: HostGameState) => x.phase === 'intro' && x.questionIndex === qi;
    const kind = g.question?.type;
    const last = qi === g.questionCount - 1 && !g.survival;
    const ev = g.survival
      ? 'sig_lava'
      : g.duel?.stage === 'play'
        ? 'sig_duelo'
        : qi === 0
          ? 'sig_primera'
          : last
            ? 'sig_ultima'
            : qi >= Math.floor(g.questionCount * 0.7) && once(mem, 'sig_recta')
              ? 'sig_recta'
              : kind && KIND_LINES.has(kind) && chance(0.6)
                ? `sig_${kind}`
                : 'sig';
    // The first number and the first vote: how they score.
    const tip = !g.survival && g.duel?.stage !== 'play' && (kind === 'number' || kind === 'likely') && once(mem, `tip:${kind}`);
    // With the question read aloud the reading is the thread: a word before it only now and then (or when it says something).
    const special = tip || ['sig_primera', 'sig_ultima', 'sig_recta'].includes(ev) || ((ev === 'sig_lava' || ev === 'sig_duelo') && once(mem, ev));
    // The plain word is mostly the lively one that marks the change (`sig_vamos`, both of them).
    const word = tip ? `tip_${kind}` : ev === 'sig' && chance(0.75) ? 'sig_vamos' : ev;
    const at = lead === null ? undefined : lead + WORD_LEAD_MS;
    if (!g.voice || special || chance(0.6)) out.push({ ev: word, prio: g.voice ? 101 : 7, valid: intro, bg: true, alt: tip ? [ev, 'sig'] : ['sig'], at });
  }
  // Sudden death not announced yet (the radio was off, or the screen came back just now): before its first question.
  if (g.phase === 'intro' && entered && g.survival?.sudden && g.survival.number === g.survival.suddenAfter + 1 && once(mem, SUDDEN))
    out.push({ ev: SUDDEN, key: SUDDEN, prio: 102, valid: (x) => x.phase === 'intro' && x.questionIndex === qi, bg: true });
  // The question, read aloud: the clock waits for it (Booth tells the server). Again after a pause cut it off.
  if (g.phase === 'intro' && g.voice && (entered || prev?.paused)) {
    out.push({ ev: READING, take: g.voice.take, prio: 100, valid: (x) => x.phase === 'intro' && x.questionIndex === qi && !x.paused, bg: true, at: entered && lead !== null ? lead + READ_LEAD_MS : undefined });
  }

  // Talk underneath, every other question (not in duels, the lava or a buzz): after a moment to read,
  // and over before the last seconds.
  const plain = !g.buzz && !g.survival && g.duel?.stage !== 'play';
  if (g.phase === 'open' && plain && qi % 2 === 1 && g.closesAt !== null && once(mem, `charla:${qi}`)) {
    const open = (x: HostGameState) => x.phase === 'open' && x.questionIndex === qi && !x.paused && x.answeredCount < x.playerCount * 0.8;
    const base = { prio: 5, valid: open, bg: true, at: now + TALK_DELAY_MS, fitBy: g.closesAt - TALK_MARGIN_MS };
    const k = mem.talks++;
    const people = g.players.filter((p) => p.connected && named(p.name));
    const thinking = people.filter((p) => !p.answered);
    const byScore = [...people].sort((a, b) => b.score - a.score);
    if (k % 2 === 0) out.push({ ...base, ev: 'hilo', alt: ['charla'] });
    else {
      const r = Math.random();
      const who = (p: (typeof people)[number] | undefined) => (p ? p.name : undefined);
      // A guest's own line (their costume), the leader, the last one, someone still thinking, or talk.
      const guest = r < 0.5 ? personal(mem, people.map((p) => p.name)) : undefined;
      if (guest) out.push({ ...base, ev: 'personal', who: guest, alt: ['charla'] });
      else if (r < 0.65 && byScore.length > 2 && once(mem, `charla_lider:${who(byScore[0])}`))
        out.push({ ...base, ev: 'charla_lider', who: who(byScore[0]), alt: ['charla'] });
      else if (r < 0.75 && byScore.length > 2 && once(mem, `charla_colista:${who(byScore[byScore.length - 1])}`))
        out.push({ ...base, ev: 'charla_colista', who: who(byScore[byScore.length - 1]), alt: ['charla'] });
      else if (r < 0.85 && thinking.length)
        out.push({ ...base, ev: 'charla_pensando', who: who(pick(thinking)), alt: ['charla'], valid: (x) => open(x) && x.answeredCount < x.playerCount });
      else out.push({ ...base, ev: 'charla' });
    }
  }

  // The question's time (only once it's open: the intro is for reading).
  if (g.phase === 'open' && !g.buzz) {
    const left = g.closesAt === null ? Infinity : g.closesAt - now;
    const all = g.answeredCount >= g.playerCount && g.playerCount > 1;
    if (all && left > 5000 && once(mem, `todos_respondieron:${qi}`)) add('todos_respondieron', 3, here);
    else if (!all && left <= 7000 && left > 2500 && !mem.done.has(`charla:${qi}`) && once(mem, `pregunta_fin:${qi}`)) add('pregunta_fin', 2, here);
  }

  // The reveal.
  if (g.phase === 'reveal' && entered) out.push(...revealMoments(g, mem, here, named, now));

  // The standings.
  if (g.phase === 'leaderboard' && entered && g.leaderboard?.length) {
    const st = standingsMoments(g.leaderboard, mem, here, named);
    // Nothing big on the table: half the time, a guest's own line instead of a word about it.
    const guest = st.length === 1 && st[0].ev === 'clasificacion' && chance(0.5) ? personal(mem, g.leaderboard.map((e) => e.name).filter((n) => named(n))) : undefined;
    out.push(...(guest ? [{ ev: 'personal', who: guest, prio: 2, valid: here, alt: ['clasificacion'] }] : st));
  }

  // Duels.
  if (g.phase === 'duel' && g.duel && entered) {
    const d = g.duel;
    if (d.stage === 'pick' && once(mem, 'tip:duelo')) add('tip_duelo', 6, here);
    if (d.stage === 'pick' && d.picker) add('duelo_elige', 5, here, named(d.picker.person ?? d.picker.name));
    if (d.stage === 'vs' && d.a && d.b) {
      add('duelo_lado_a', 7, here, named(d.a.person ?? d.a.name));
      add('duelo_lado_b', 6, here, named(d.b.person ?? d.b.name));
      add(chance(0.35) ? 'duelo_apuestas' : 'duelo_vs', 5, here);
    }
    if (d.stage === 'result') {
      const w = d.winner === 'a' ? d.a : d.winner === 'b' ? d.b : null;
      const l = d.winner === 'a' ? d.b : d.winner === 'b' ? d.a : null;
      // One of the two, mostly whoever won.
      if (l && d.steal > 0 && named(l.person ?? l.name) && chance(0.3)) add('duelo_pierde', 8, here, named(l.person ?? l.name));
      else if (w) add('duelo_ko', 8, here, named(w.person ?? w.name));
      else add('duelo_empate', 8, here);
    }
  }

  // Somebody barges into the booth: after the first phase's first, third and fifth duels, the second's first
  // and last (or, with only one there, just before the last-one-standing round; `intruso_3` ends the goodbye, below).
  if (g.phase === 'map' && entered && g.journey) {
    const { phase, closed, duels, nextDuel } = g.journey;
    const past = phase < 3 ? duels[phase - 1].filter((n) => n <= closed).length : 0;
    const ev = phase === 3 ? 'intruso_6' : phase === 2 ? closed > 0 && (!mem.done.has('intruso_2') ? 'intruso_2' : nextDuel === null && 'intruso_6') : ({ 1: 'intruso_1', 3: 'intruso_4', 5: 'intruso_5' } as Record<number, string>)[past];
    // The map first, long enough to think that nothing is going to happen.
    if (ev && once(mem, ev)) out.push({ ev, key: ev, prio: 10, valid: here, full: true, at: now + INTRUDER_DELAY_MS });
  }

  // A break: they talk through it, sure that nobody hears them.
  if (g.phase === 'rest' && g.rest && entered) {
    if (g.rest.kind === 'thanks') {
      // The goodbye, in pieces: to all, to the winner, to the last, and the end. It stands in for the end screen's own.
      const board = g.leaderboard ?? [];
      add('gracias', 10, here);
      add('gracias_ganador', 9, here, named(board[0]?.name));
      if (board.length > 1) add('gracias_ultimo', 8, here, named(board[board.length - 1].name));
      // Ends with the intruder's last visit, if this game has one.
      out.push({ ev: 'intruso_3', alt: ['gracias_fin'], prio: 7, valid: here });
      once(mem, 'fin');
    } else {
      // They gossip about the intruder's last visit too: `…s` is the same talk without him, if it hasn't happened.
      const n = g.rest.kind === 'final' ? 3 : Math.min(g.rest.number, 2);
      const talk = `descanso_${n}`;
      out.push(mem.done.has(['intruso_4', 'intruso_5', 'intruso_6'][n - 1]) ? { ev: talk, prio: 10, valid: here } : { ev: `${talk}s`, alt: [talk], prio: 10, valid: here });
    }
  }

  // Lives dealt at the end of a phase; at the second, whoever came back from the bottom.
  if (g.phase === 'deal' && g.deal && entered) {
    add(`reparto_${g.deal.number}`, 8, here);
    const back = g.deal.rows.find((r) => r.comeback);
    if (back) add('remontada', 7, here, named(back.person ?? back.name));
  }

  // Last one standing.
  if (g.phase === 'survival' && g.survival && entered) {
    const s = g.survival;
    if (s.stage === 'intro') add('lava_empieza', 7, here);
    if (s.stage === 'result' && s.winner) add('ultimo_en_pie', 9, here, named(s.winner.person ?? s.winner.name));
  }

  // The end.
  if (g.phase === 'podium' && entered && g.leaderboard?.length) {
    const at = (r: number) => g.leaderboard!.find((e) => e.rank === r)?.name;
    const podium = (x: HostGameState) => x.phase === 'podium';
    // From the third up: each step rises as they start on it (Present.tsx).
    if (at(3)) add('podio_tercero', 9, podium, named(at(3)));
    if (at(2)) add('podio_segundo', 8, podium, named(at(2)));
    if (at(1)) add('campeon', 7, podium, named(at(1)));
  }
  if (g.phase === 'awards' && entered && g.awards?.[g.awardIndex]?.winner) add('premio', 4, here, named(g.awards[g.awardIndex].winner));
  if (g.phase === 'ended' && once(mem, 'fin')) add('fin', 10, (x) => x.phase === 'ended', undefined, true);

  return out;
}

function revealMoments(g: HostGameState, mem: BroadcastMemory, here: Moment['valid'], named: (n: string | null | undefined) => string | null, now: number): Moment[] {
  const out: Moment[] = [];
  const add = (ev: string, prio: number, who?: string | null) => {
    if (who !== null) out.push({ ev, prio, valid: here, who: who ?? undefined });
  };
  const s = g.survival;
  if (s && s.stage === 'play') {
    // The lava: the screen plays its own drum roll, so they speak after it (who falls, or nobody);
    // with nothing to fall they talk over it.
    const hit = now + LAVA_HIT_MS;
    const losers = pitOrder(s).filter((p) => p.lost > 0);
    const fell = losers.filter((p) => p.outAt === s.number);
    const backs = s.players.filter((p) => p.back);
    // They fall one after another (Arcade.tsx LavaPit): this is when the picture gets to each.
    const seen = (p: (typeof losers)[number]) => hit + losers.indexOf(p) * PIT.each;
    const nameOf = (p: (typeof losers)[number]) => named(p.person ?? p.name);
    if (backs.length) {
      // Somebody climbs out, after the falls: that's the news. The falls get a shout, over by then.
      const up = now + pitBackAt(losers.length) + VOICE_LAG_MS;
      if (fell.length) out.push({ ev: 'lava_uy', prio: 9, valid: here, at: seen(fell[0]), fitBy: up + SHOUT_OVER_MS });
      const who = nameOf(backs[0]);
      if (backs.length > 1) out.push({ ev: 'resucitan', prio: 10, valid: here, at: up });
      else if (who) out.push({ ev: 'resucita', prio: 10, valid: here, who, at: up });
    } else if (s.saved) out.push({ ev: 'lava_salvados', prio: 8, valid: here, at: hit });
    else if (s.players.filter((p) => p.outAt === null).length === 2 && once(mem, 'quedan_dos')) out.push({ ev: 'quedan_dos', prio: 9, valid: here, at: now + pitBackAt(losers.length) });
    // One is a name; several, all of them at once, as they go down (told one by one they'd still be at it with everyone long gone).
    else if (fell.length > 1) out.push({ ev: fell.length === 2 ? 'lava_caen' : 'lava_caen_varios', prio: 9, valid: here, at: seen(fell[1]) });
    else if (fell.length) {
      const who = nameOf(fell[0]);
      if (who) out.push({ ev: 'lava_cae', prio: 9, valid: here, who, at: seen(fell[0]) });
    } else if (losers.length) add('lava_redoble', 6);
    else if (s.ghosts.length && chance(0.6)) add('fantasma', 3, named(s.ghosts[0].person ?? s.ghosts[0].name));
    // The question's jab, once the pit has settled (after the news, before a change of rules).
    const jab = jabMoment(g, mem, here, named);
    if (jab) out.push({ ...jab, prio: 4, at: now + pitBackAt(losers.length) + VOICE_LAG_MS });
    // The rules change: that's what is said last, whatever else happened (Next waits for it).
    if (s.suddenNext && once(mem, SUDDEN)) out.push({ ev: SUDDEN, key: SUDDEN, prio: 5, valid: here, at: now + suddenDelay(s) });
    return out;
  }
  const jab = jabMoment(g, mem, here, named);
  if (jab) return [jab];
  if (g.duel && g.duel.stage === 'play') {
    const side = g.duel.point === 'a' ? g.duel.a : g.duel.point === 'b' ? g.duel.b : null;
    if (side) add('duelo_punto', 6, named(side.person ?? side.name));
    return out;
  }
  const r = g.reveal;
  if (!r) return out;
  // Everyone fell for it, or at least as many as didn't; fewer than that is only told on screen.
  const fooled = fooledMany(r.fooled) ? r.fooled! : null;
  if (fooled) out.push({ ev: fooled.right ? 'engana_muchos' : 'engana', prio: 9, valid: here, who: named(fooled.name) ?? undefined });
  // (Only one at the top: a tie would name just one of them.)
  if (r.shamed?.names.length === 1) add('verguenza', 9, named(r.shamed.names[0]));
  // How the room did (not on a question about someone: that's their moment).
  const ans = g.players.filter((p) => p.fraction !== null);
  // (Only if the first answer brings no news of its own.)
  if (g.questionIndex === 0 && once(mem, 'empieza')) add('empieza', 1);
  // A number: someone spot on, or the room miles away.
  if (r.summary.kind === 'number' && r.solution.kind === 'number' && ans.length >= 2) {
    const sol = r.solution;
    const far = Math.max(sol.tolerance * 3, Math.abs(sol.value) * 0.5, 1);
    if (r.summary.exact > 0 && r.summary.closest[0]) add('numero_clavado', 8, named(r.summary.closest[0].name));
    else if (r.summary.median !== null && Math.abs(r.summary.median - sol.value) > far && chance(0.7)) add('numero_lejos', 6);
  }
  // The herd: most of the room on the same wrong option.
  const herd = (() => {
    if (r.summary.kind !== 'choice' || r.solution.kind !== 'choice' || ans.length < 4) return false;
    const correct = r.solution.correct;
    return Object.entries(r.summary.counts).some(([k, n]) => !correct.includes(k) && n >= ans.length * 0.5);
  })();
  if (!fooled && !r.shamed && ans.length >= 2) {
    const right = ans.filter((p) => (p.fraction ?? 0) >= 1);
    const share = right.length / ans.length;
    if (herd) add('rebano', 8);
    else if (right.length === ans.length) add('todos_aciertan', 7);
    else if (right.length === 0 && ans.every((p) => (p.fraction ?? 0) < 0.5)) add('nadie_acierta', 7);
    else if (right.length === 1 && ans.length >= 4) add('uno_solo', 7, named(right[0].name));
    else if (share >= 0.35 && share <= 0.65 && chance(0.6)) add('mitad', 3);
  }
  // Bets: the biggest loss and the biggest win; a loss with nothing left to lose.
  const bets = g.players.filter((p) => p.bet !== null);
  const loss = bets.filter((p) => (p.bet ?? 0) < 0).sort((a, b) => (a.bet ?? 0) - (b.bet ?? 0))[0];
  const win = bets.filter((p) => (p.bet ?? 0) > 0).sort((a, b) => (b.bet ?? 0) - (a.bet ?? 0))[0];
  const floor = bets.find((p) => p.bet === 0 && (p.fraction ?? 0) < 1);
  if (loss) add('apuesta_pierde', 8, named(loss.name));
  if (win && chance(0.7)) add('apuesta_gana', 6, named(win.name));
  if (!loss && floor) add('suelo', 5, named(floor.name));
  // Someone who didn't answer at all (now and then).
  const silent = g.players.filter((p) => p.connected && p.fraction === null && !p.answered);
  if (silent.length && chance(0.4)) add('sin_responder', 2, named(pick(silent)!.name));
  return theNews(out, mem);
}

function jabMoment(g: HostGameState, mem: BroadcastMemory, here: Moment['valid'], named: (n: string | null | undefined) => string | null): Moment | null {
  if (!mem.read || mem.read.qi !== g.questionIndex || !mem.jabs?.size) return null;
  const ev = jabOf(mem.read.take);
  if (mem.jabs.has(ev)) return { ev, prio: 20, valid: here };
  const top = g.reveal?.shamed?.names ?? [];
  // A tie at the top of a vote: a jab at the room's indecision (no names: there are two or more).
  if (top.length > 1) return mem.jabs.has(TIE_JAB) ? { ev: TIE_JAB, prio: 20, valid: here } : null;
  const who = top.length === 1 ? named(top[0]) : null;
  return who && mem.jabs.has(`${ev}@${guestSlug(who)}`) ? { ev, prio: 20, valid: here, who } : null;
}

function standingsMoments(lb: LeaderboardEntry[], mem: BroadcastMemory, here: Moment['valid'], named: (n: string | null | undefined) => string | null): Moment[] {
  const out: Moment[] = [];
  const add = (ev: string, prio: number, who?: string | null) => {
    if (who !== null) out.push({ ev, prio, valid: here, who: who ?? undefined });
  };
  const ranked = [...lb].sort((a, b) => a.rank - b.rank);
  const leader = ranked[0].name;
  if (mem.leader !== leader) add('lider_nuevo', 7, named(leader));
  else if (chance(0.5)) add('lider_sigue', 4, named(leader));
  mem.leader = leader;
  const moved = ranked.filter((e) => e.prevRank !== null);
  const up = [...moved].sort((a, b) => b.prevRank! - b.rank - (a.prevRank! - a.rank))[0];
  if (up && up.prevRank! - up.rank >= 3) add('sube', 6, named(up.name));
  const down = [...moved].sort((a, b) => b.rank - b.prevRank! - (a.rank - a.prevRank!))[0];
  if (down && down.rank - down.prevRank! >= 3) add('baja', 5, named(down.name));
  for (const e of ranked) {
    const before = mem.streaks.get(e.name) ?? 0;
    if (e.streak >= 4 && e.streak > before && before < 4) add('racha', 6, named(e.name));
    mem.streaks.set(e.name, e.streak);
  }
  if (ranked.length >= 4 && chance(0.4)) add('ultimo', 3, named(ranked[ranked.length - 1].name));
  if (!out.length) add('clasificacion', 2);
  return theNews(out, mem);
}

/**
 * One moment, one comment: a second one would come ten seconds late, about what everyone has seen. The most important; among
 * the ones about as important, not the kind just told, and whoever has been named least.
 */
function theNews(ms: Moment[], mem: BroadcastMemory): Moment[] {
  if (!ms.length) return [];
  const times = (m: Moment) => (m.who ? (mem.named[m.who] ?? 0) : 0);
  const least = Math.min(...ms.map(times));
  const worth = (m: Moment) => m.prio - (m.ev === mem.last ? 2 : 0) - Math.min(2, (times(m) - least) * 0.7);
  const best = [...ms].sort((a, b) => worth(b) - worth(a))[0];
  mem.last = best.ev;
  if (best.who) mem.named[best.who] = times(best) + 1;
  return [best];
}

/** The recorded music (soundtrack.ts). */
export type Track = 'sala' | 'pensar' | 'apuesta' | 'duelo' | 'lava' | 'podio' | 'descanso';

/** What plays now: something quiet while people read and think, nothing at a reveal or the standings. */
export function trackFor(g: Pick<HostGameState, 'phase' | 'survival'>): Track | null {
  if (g.phase === 'lobby') return 'sala';
  if (g.phase === 'podium' || g.phase === 'awards') return 'podio';
  if (g.survival) return g.survival.stage === 'result' ? 'podio' : 'lava';
  if (g.phase === 'rest') return 'descanso';
  if (g.phase === 'wager') return 'apuesta';
  if (g.phase === 'duel') return 'duelo';
  if (g.phase === 'intro' || g.phase === 'open') return 'pensar';
  return null;
}

/** A take's file: moment.number[@guest].mp3 (the server's own check: api/broadcast.ts). */
export const TAKE = /^([a-z][a-z0-9_]*)\.\d+(?:@([a-z_]+))?\.mp3$/;
