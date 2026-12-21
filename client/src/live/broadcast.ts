import type { HostGameState, LeaderboardEntry } from '../../../shared/protocol';

// The lunch game's radio broadcast: what Fabio and Luciana talk about, read off the big screen's
// state. `detect` compares the state before and after a change (and runs on a timer for the clock)
// and returns the moments worth a take; the Booth plays them. They only ever talk about what the
// screen already shows (never a question or its answer before the reveal) and never while a
// question is being read (intro).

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
  /** Not before this (server ms): e.g. the lava's fall comes after its drum roll. */
  at?: number;
}

/** What has been said already, across calls. */
export interface BroadcastMemory {
  done: Set<string>;
  leader: string | null;
  streaks: Map<string, number>;
}

export const newMemory = (): BroadcastMemory => ({ done: new Set(), leader: null, streaks: new Map() });

/** The lava's reveal (Arcade.tsx LavaPit): the drum roll, then the first loss at about this long after it starts. */
export const LAVA_HIT_MS = 4200;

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
  if (prev && prev.paused && !g.paused) add('sigue', 9, (x) => !x.paused, undefined, true);
  if (g.paused) return out;

  // The connection, full screen: once most of the guest list is in (the QR code is no longer needed),
  // or at once without a list.
  const inside = g.players.filter((p) => p.connected).length;
  const most = g.roster?.length ? inside >= Math.ceil(g.roster.length * 0.75) : true;
  if (g.phase === 'lobby' && most && once(mem, 'saludo')) add('saludo', 10, (x) => x.phase === 'lobby', undefined, true);

  // Who arrives (lobby) or comes back (mid-game).
  if (prev) {
    const was = new Map(prev.players.map((p) => [p.id, p.connected]));
    for (const p of g.players) {
      if (!p.connected) continue;
      if (!was.has(p.id) && g.phase === 'lobby' && once(mem, `llega:${p.name}`)) add('llega', 3, (x) => x.phase === 'lobby', named(p.name));
      else if (was.get(p.id) === false && g.phase !== 'lobby' && g.phase !== 'intro' && once(mem, `vuelve:${p.name}:${g.questionIndex}`))
        add('vuelve', 1, (x) => x.phase !== 'intro' && x.phase !== 'ended', named(p.name));
    }
  }
  if (g.phase === 'lobby' && g.roster?.length && g.roster.every((n) => g.players.some((p) => p.name === n && p.connected)) && once(mem, 'todos_listos'))
    add('todos_listos', 6, (x) => x.phase === 'lobby');

  const qi = g.questionIndex;
  // Betting.
  if (g.phase === 'wager' && g.wager) {
    if (entered) {
      if (g.wager.mode === 'final' && once(mem, 'final_apuestas')) add(chance(0.5) ? 'final_fase' : 'final_apuestas', 6, here);
      else add('apuesta_abre', 4, here);
    }
    if (g.wager.decided >= g.playerCount && g.playerCount > 1 && once(mem, `apuestas_cerradas:${qi}`)) add('apuestas_cerradas', 3, here);
  }

  // The question's time (only once it's open: the intro is for reading).
  if (g.phase === 'open' && !g.buzz) {
    const left = g.closesAt === null ? Infinity : g.closesAt - now;
    const all = g.answeredCount >= g.playerCount && g.playerCount > 1;
    if (all && left > 5000 && once(mem, `todos_respondieron:${qi}`)) add('todos_respondieron', 3, here);
    else if (!all && left <= 7000 && left > 2500 && once(mem, `pregunta_fin:${qi}`)) add('pregunta_fin', 2, here);
  }

  // The reveal.
  if (g.phase === 'reveal' && entered) out.push(...revealMoments(g, mem, here, named, now));

  // The standings.
  if (g.phase === 'leaderboard' && entered && g.leaderboard?.length) out.push(...standingsMoments(g.leaderboard, mem, here, named));

  // Duels.
  if (g.phase === 'duel' && g.duel && entered) {
    const d = g.duel;
    if (d.stage === 'pick' && d.picker) add('duelo_elige', 5, here, named(d.picker.person ?? d.picker.name));
    if (d.stage === 'vs' && d.a && d.b) {
      add('duelo_lado_a', 7, here, named(d.a.person ?? d.a.name));
      add('duelo_lado_b', 6, here, named(d.b.person ?? d.b.name));
      add(chance(0.35) ? 'duelo_apuestas' : 'duelo_vs', 5, here);
    }
    if (d.stage === 'result') {
      const w = d.winner === 'a' ? d.a : d.winner === 'b' ? d.b : null;
      const l = d.winner === 'a' ? d.b : d.winner === 'b' ? d.a : null;
      if (w) add('duelo_ko', 8, here, named(w.person ?? w.name));
      else add('duelo_empate', 8, here);
      if (l && d.steal > 0) add('duelo_pierde', 4, here, named(l.person ?? l.name));
    }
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
    if (at(3)) add('podio_tercero', 5, podium, named(at(3)));
    if (at(2)) add('podio_segundo', 6, podium, named(at(2)));
    if (at(1)) add('campeon', 9, podium, named(at(1)));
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
    const fell = s.players.filter((p) => p.outAt === s.number && p.lost > 0);
    if (s.saved) out.push({ ev: 'lava_salvados', prio: 8, valid: here, at: hit });
    for (const p of fell.slice(0, 2)) {
      const who = named(p.person ?? p.name);
      if (who) out.push({ ev: 'lava_cae', prio: 9, valid: here, who, at: hit });
    }
    if (!s.saved && !fell.length && s.players.some((p) => p.lost > 0)) add('lava_redoble', 6);
    if (s.ghosts.length && chance(0.6)) add('fantasma', 3, named(s.ghosts[0].person ?? s.ghosts[0].name));
    if (s.players.filter((p) => p.outAt === null).length === 2 && once(mem, 'quedan_dos')) add('quedan_dos', 7);
    return top(out, 3);
  }
  if (g.duel && g.duel.stage === 'play') {
    const side = g.duel.point === 'a' ? g.duel.a : g.duel.point === 'b' ? g.duel.b : null;
    if (side) add('duelo_punto', 6, named(side.person ?? side.name));
    return out;
  }
  const r = g.reveal;
  if (!r) return out;
  if (r.fooled) add('engana', 9, named(r.fooled.name));
  if (r.shamed?.names.length) add('verguenza', 9, named(r.shamed.names[0]));
  // How the room did (not on a question about someone: that's their moment).
  const ans = g.players.filter((p) => p.fraction !== null);
  if (g.questionIndex === 0 && once(mem, 'empieza')) add('empieza', 10);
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
  if (!r.fooled && !r.shamed && ans.length >= 2) {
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
  return top(out, 2);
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
  return top(out, 2);
}

const top = (ms: Moment[], n: number) => [...ms].sort((a, b) => b.prio - a.prio).slice(0, n);
