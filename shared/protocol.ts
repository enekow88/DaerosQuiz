// Socket protocol shared by client and server. One source of truth: change
// here first. Bump PROTOCOL_VERSION whenever an event's shape changes, so a
// stale browser tab (open across a deploy) is told to reload instead of
// sending messages the new server no longer understands.
import type { ShownAward } from './awards';
import type { Answer, AnswerSummary, Solution } from './questionTypes';
import type { PlayIssue, PublicQuestion } from './questionTypes/common';
import type { WagerZone } from './scoring';

/** The subject fooled as many as caught them, or more: worth a fuss (figures, commentators). */
export const fooledMany = (f?: { fooled: number; right?: number } | null): boolean => !!f && f.fooled >= (f.right ?? 0);

export const PROTOCOL_VERSION = 29;
/** The server repeats the game's state to every screen this often: a screen that hears nothing for much longer has lost it. */
export const HEARTBEAT_MS = 10_000;
export const SILENCE_MS = 25_000;

export interface HelloRequest {
  protocol: number;
}

export type HelloResponse =
  | { ok: true; protocol: number; serverTime: number }
  | { ok: false; error: 'protocol_mismatch'; protocol: number };

// ---------------------------------------------------------------- live games

/**
 * lobby → ([wager] → intro → open → reveal → [leaderboard])×N → podium → [awards] → ended.
 * wager = players bet part of their score (wager questions only; the prompt stays hidden);
 * intro = question shown, answers hidden (reading isn't timed); open = timer
 * running; reveal = correct answer + distribution; podium = final results;
 * awards = one end-of-game award at a time (skipped when nobody won one).
 * duel = a 1 v 1 between questions (settings.duelEvery): its pick, its "VS" (the others bet on it) and its
 * result; its own questions run through intro → open → reveal with `PublicGameState.duel` set (stage `play`).
 * survival = the final elimination round (settings.survivalLives), after the last question: its lives
 * (intro) and its winner (result); its questions run through intro → open → reveal with
 * `PublicGameState.survival` set (stage `play`).
 * deal = lives given out at the end of a phase (settings.phaseLives); map = where the game is and what's next
 * (at the start, after each duel and each deal). rest = a break nobody can skip (settings.restAt), then the map. Both only in a game with two deals.
 */
export type GamePhase = 'lobby' | 'wager' | 'intro' | 'open' | 'reveal' | 'leaderboard' | 'podium' | 'awards' | 'ended' | 'duel' | 'survival' | 'deal' | 'map' | 'rest';

/** How long a break lasts at least: until then the host's Next does nothing. */
export const REST_MS = 60_000;
/** break = during the first phase or after its deal; final = before the last-one-standing round; thanks = after the awards. */
export type RestKind = 'break' | 'final' | 'thanks';

/** A player's row when lives are dealt, in the phase's order. */
export interface DealRow {
  playerId: string;
  name: string;
  person: string | null;
  rank: number;
  score: number;
  /** Lives from the first deal (0 at the first). */
  had: number;
  /** Lives won now, the comeback one included. */
  gained: number;
  comeback: boolean;
}
export interface DealInfo {
  number: 1 | 2;
  rows: DealRow[];
}

/** Where a game with two deals of lives is. Counts are of its normal questions (not a duel's or the final round's). */
export interface JourneyInfo {
  /** 3 = the last-one-standing round. */
  phase: 1 | 2 | 3;
  /** Questions of this phase already closed. */
  closed: number;
  /** The number, in this phase, of the question on screen (until it leaves), else of the next one. */
  number: number;
  /** Questions in phases 1 and 2. */
  totals: [number, number];
  /** After how many questions of each phase a duel comes. */
  duels: [number[], number[]];
  /** After how many questions of each phase a break comes. */
  rests: [number[], number[]];
  /** The host cut this phase short: what's on is its last. */
  ending: boolean;
  /** One more just before the last-one-standing round. */
  restFinal: boolean;
  /** Questions left until the next break (null: none left in this phase). */
  nextRest: number | null;
  /** Questions left until the next duel (null: none left in this phase). */
  nextDuel: number | null;
  /** The next deal's lives by place (past the end, the last), or null after the last deal. */
  lives: number[] | null;
  /** The first phase's last this-many may win one more life at the second deal. */
  comeback: number;
  steal: number;
}

/** intro = everyone's lives; play = its questions; result = the last one standing. */
export type SurvivalStage = 'intro' | 'play' | 'result';

/** A player in the final elimination round. */
export interface SurvivalPlayer {
  playerId: string;
  name: string;
  person: string | null;
  /** Lives now… */
  lives: number;
  /** …and at the start (from their place). */
  start: number;
  /** The round's question they fell at (1 = its first); null while alive. */
  outAt: number | null;
  /** At a reveal: lives lost on this question. */
  lost: number;
  /** Out, but may still come back (`reviveRun`): right answers in a row so far; null = no way back. */
  run: number | null;
  /** At a reveal: just came back from the lava. */
  back: boolean;
}

/** The final elimination round, the same for every screen. */
export interface SurvivalInfo {
  stage: SurvivalStage;
  /** Everyone in it, alive first (most lives first), then the fallen, last to fall first. */
  players: SurvivalPlayer[];
  /** The round's question on screen (1 = its first); 0 before the first. */
  number: number;
  /** The question on screen costs every life (sudden death)… */
  sudden: boolean;
  /** …from the question after this many (0: never). */
  suddenAfter: number;
  /** At the last reveal before it (and the round goes on): the next question is sudden death. */
  suddenNext: boolean;
  /** Right answers in a row that bring a ghost back (0: never), up to question `reviveUntil`. */
  reviveRun: number;
  reviveUntil: number;
  /** At a reveal: everyone still in got it wrong, so nobody lost a life. */
  saved: boolean;
  /** At a reveal: the question was about this player (still in): it cost them nothing. */
  immune: DuelPlayer | null;
  /** At a reveal: players already out who got it right anyway (ghosts). */
  ghosts: DuelPlayer[];
  /** Result: the last one standing. */
  winner: DuelPlayer | null;
}

/** The leader has this long to pick who duels (then the server picks). */
export const DUEL_PICK_MS = 30_000;
/** The "VS" screen: the others bet on a duellist meanwhile. */
export const DUEL_VS_MS = 12_000;
/** Points to win a duel (best of 3)… */
export const DUEL_WINS = 2;
/** …and the most questions one may take (nobody scoring) before it ends as it stands. */
export const DUEL_MAX_QUESTIONS = 5;

export type DuelSide = 'a' | 'b';
/** pick = the leader picks who duels; vs = the face-off (others bet); play = its questions; result = who stole what. */
export type DuelStage = 'pick' | 'vs' | 'play' | 'result';

export interface DuelPlayer {
  playerId: string;
  name: string;
  /** Their name on the guest list (it picks their avatar), if the game has one. */
  person: string | null;
}

/** A duellist's score in the duel, and their place and points in the game. */
export interface DuelSideStats {
  wins: number;
  rank: number;
  score: number;
}

/**
 * A quiz's avatar pack (settings.avatarPack): drawn people, by guest-list name. Opaque to the
 * game: it lives in the server's data folder (never in the repo: faces) and only reaches the
 * screens of a game that uses it.
 */
export interface AvatarPack {
  people: Record<string, unknown>;
}

/** The duel being played (from its pick to its result), the same for every screen. */
export interface DuelInfo {
  /** 1 = the game's first duel. */
  number: number;
  stage: DuelStage;
  /** Who picks (pick stage): the leader. Null: nobody can, the server picks. */
  picker: DuelPlayer | null;
  /** Pick stage: who may be picked (those who haven't duelled yet, while there are two). */
  eligible: DuelPlayer[];
  /** Pick stage: a duellist already set (the last one who hadn't duelled); the leader only picks the rival. */
  fixed: DuelPlayer | null;
  a: (DuelPlayer & DuelSideStats) | null;
  b: (DuelPlayer & DuelSideStats) | null;
  /** When the pick or the VS runs out. */
  endsAt: number | null;
  /** Duel questions played so far. */
  played: number;
  /** At a duel question's reveal: who took its point (null: nobody). */
  point: DuelSide | null;
  /** Result: the winner (null: a draw). */
  winner: DuelSide | null;
  /** Result: points the winner took from the loser. */
  steal: number;
  /** How many backed each side… */
  bets: { a: number; b: number };
  /** …and who, in the order they bet: duel bets are public (the big screen shows the supporters' faces). */
  backers: { a: DuelPlayer[]; b: DuelPlayer[] };
  /** What a right bet wins. */
  betBonus: number;
  /** What the winner takes from the loser (settings.duelSteal; the floor may leave less). */
  stake: number;
  /** The others may answer its questions too, for this many points (0: only the two answer). */
  watchBonus: number;
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  score: number;
  rank: number;
  /** Rank before the last scored question (null before the second question), for ▲/▼ movement. */
  prevRank: number | null;
  /** Points won on the last scored question. */
  gained: number;
  /** Consecutive correct answers (🔥 from STREAK_FLAME). */
  streak: number;
}

/** How long players have to place their bet on a wager question. */
export const WAGER_MS = 10_000;

export type WagerMode = 'share' | 'ladder' | 'final';

/** The wager on the current question (wager questions only, until its reveal). */
export interface WagerInfo {
  points: number;
  /** `share` = bets are a % of your score; `ladder` = a cap by place; `final` = the final phase, % up to half (shared/scoring.ts). */
  mode: WagerMode;
  /** The `share` values the buttons send (WAGER_SHARES or LADDER_SHARES). */
  shares: number[];
  /** The author's hint (may be empty). */
  hint: string;
  /** When betting closes (wager phase only). */
  endsAt: number | null;
  /** Players who have chosen (0% included). Bets themselves stay private. */
  decided: number;
  /** Players who bet 100% (ladder: their whole cap). */
  allIn: number;
  /** Players who won their bet (reveal only). */
  won: number | null;
}

/** Streaks this long or longer get a flame. */
export const STREAK_FLAME = 3;

/** The reveal of a question; `solution` and `summary` are shaped by the question type. */
export interface RevealInfo {
  /** What was right (choice: the correct tally keys; number: the value; order: the item order). */
  solution: Solution;
  /** How the room answered (choice: picks per key; number: a histogram; order: right per position). */
  summary: AnswerSummary;
  answered: number;
  explanation: string;
  /** A question about a player: who they fooled (`fooled` answered wrong, `right` caught them) and what they won. */
  fooled?: { name: string; points: number; fooled: number; right?: number } | null;
  /** Most likely to…: who the room named (ties: all of them), with how many votes and what it cost. */
  shamed?: { names: string[]; votes: number; points: number } | null;
}

/**
 * What every player sees — identical for all players, broadcast once per
 * change, and never containing correct answers before REVEAL. Times are
 * server epoch ms; `serverNow` lets the client correct for clock skew.
 */
export interface PublicGameState {
  pin: string;
  title: string;
  /** The quiz's language: every game screen shows it, whatever the browser's language. */
  language: 'en' | 'es';
  phase: GamePhase;
  paused: boolean;
  /** When the pause began (server ms): countdowns show the time left as of then. */
  pausedAt: number | null;
  /** Paused because the server restarted; the host resumes once players are back. */
  restored: boolean;
  locked: boolean;
  playerCount: number;
  answeredCount: number;
  questionIndex: number;
  questionCount: number;
  question: PublicQuestion | null;
  introEndsAt: number | null;
  /** The question is being read aloud (in the intro): no countdown, it opens when the voice ends. */
  reading: boolean;
  /** Length of the intro (reading time), for the countdown bar. */
  readMs: number;
  openedAt: number | null;
  closesAt: number | null;
  /** While a mini game (Coin catch, Echo) is open: its seed, so every phone plays the same game. */
  playSeed: string | null;
  /** Buzz in: whose turn it is (the question's clock is stopped meanwhile: `closesAt` is null). */
  buzz: BuzzInfo | null;
  reveal: RevealInfo | null;
  leaderboard: LeaderboardEntry[] | null;
  /** Whether players may send emoji reactions right now (host setting + phase). */
  reactions: boolean;
  wager: WagerInfo | null;
  /** Awards revealed so far (awards phase), all of them once ended; null before. */
  awards: ShownAward[] | null;
  /** The award on screen in the awards phase. */
  awardIndex: number;
  awardCount: number;
  /** A duel, from its pick to its result (also while its questions are on). */
  duel: DuelInfo | null;
  /** The final elimination round, from its lives to its winner (also while its questions are on). */
  survival: SurvivalInfo | null;
  /** Before it: the lives each place would start it with (1st, 2nd…; past the end, the last). Null: no such round. */
  survivalLives: number[] | null;
  /** Lives being dealt (deal phase). */
  deal: DealInfo | null;
  /** A break (rest phase): which one, and when it may end. */
  rest: { number: number; kind: RestKind; endsAt: number } | null;
  /** The radio's intruder is on the air: the game waits (nobody can go on) and every phone shows static. */
  interrupted: boolean;
  /** In the lobby, the big screen is playing the opening film: phones say to look at it. */
  film: boolean;
  /** Two deals of lives: where the game is (null in any other game, in the lobby and once over). */
  journey: JourneyInfo | null;
  /** The game ended with that round: the ranking is its order, not points (podiums show no scores, the best scores get their own medals). */
  lastStanding: boolean;
  serverNow: number;
}

/** A turn on a Buzz in question. */
export interface BuzzInfo {
  playerId: string;
  name: string;
  /** A controller seat's number, or null for a phone. */
  seat: number | null;
  /** When the turn runs out (server ms); null when the host judges it. */
  endsAt: number | null;
  /** When they buzzed (server ms): the question's clock stopped then… */
  at: number;
  /** …with this much time left on it (ms). */
  left: number;
}

export interface QuestionResult {
  questionIndex: number;
  answered: boolean;
  /** 1 correct, 0 wrong, in between = partial credit. */
  fraction: number;
  points: number;
  streak: number;
  /** Part of `points` that came from the comeback bonus. */
  comebackBonus: number;
  /** The bet on a wager question: `delta` is +amount (won) or what was lost; not part of `points`. */
  wager: { amount: number; delta: number } | null;
  /** The question was about me: my answer and bet didn't count; `bonus` = what I won (nobody got it). */
  subject?: { bonus: number } | null;
  /** Most likely to…: the room named me; I lost this many points. */
  shamed?: number;
  /** A duel's result: as a duellist (won / lost / draw) or as a backer (bet_won / bet_lost); `delta` = points moved. */
  duel?: { role: 'won' | 'lost' | 'draw' | 'bet_won' | 'bet_lost'; delta: number };
  /** A question of the final elimination round: lives left and lost, just out, a ghost (out before), about me, nobody lost. */
  survival?: { lives: number; lost: number; out: boolean; ghost: boolean; immune: boolean; saved: boolean; /** A ghost: just came back; else how far they are (null: no way back). */ back?: boolean; run?: number | null };
}

/** One player's private view (sent only to that player's sockets). */
export interface PlayerSelf {
  playerId: string;
  /**
   * The question this view was made for. `game:state` for a new question can
   * arrive just before it, so `myAnswer` / `optionOrder` only apply when it matches.
   */
  questionIndex: number;
  name: string;
  score: number;
  rank: number;
  streak: number;
  /** Below the median score: the comeback bonus applies to the current question. */
  comeback: boolean;
  /** My answer to the current question, if I've answered (its shape depends on the type). */
  myAnswer: Answer | null;
  /** Option (or item) ids in the order *this* player sees them (per-player shuffle). */
  optionOrder: string[] | null;
  /** My bet on the current wager question (share in %, points staked). */
  bet: { share: number; amount: number } | null;
  /** Ladder wagers, while betting: my zone and the most I may bet. */
  wagerOffer: { zone: WagerZone; cap: number } | null;
  lastResult: QuestionResult | null;
  /** The player ranked just above me, for "x points behind Ana". */
  ahead: { name: string; gap: number } | null;
  /** My end-of-game numbers (podium onwards). */
  card: PlayerCard | null;
  /** The current duel: who I backed (I'm not in it). */
  duelBet: DuelSide | null;
}

/** The personal card on a player's phone at the end (rank and score are in PlayerSelf). */
export interface PlayerCard {
  correct: number;
  /** Scored questions the player was in the game for. */
  questions: number;
  bestStreak: number;
  /** Fastest fully-correct answer. */
  fastestMs: number | null;
  avgMs: number | null;
}

export interface HostPlayer {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  answered: boolean;
  /** A physical controller's seat (1–6), played through the presenter page; null for phones. */
  seat: number | null;
  /** At the reveal: how right this player's answer was (null = no answer). */
  fraction: number | null;
  /** At the reveal of a wager question: what their bet moved (+ won, − lost, 0 lost at the floor); null = no bet. */
  bet: number | null;
}

/** The host's control view: public state plus players, live tallies and answers. */
export interface HostGameState extends PublicGameState {
  quizId: number;
  /** The quiz's guest list (settings.roster), null without one: the lobby shows who's still missing. */
  roster: string[] | null;
  players: HostPlayer[];
  /** The answers so far, summed up like at the reveal (host only, while OPEN). */
  liveSummary: AnswerSummary | null;
  /** What's right on the current question (host only: never render before REVEAL on a shared screen). */
  solution: Solution | null;
  /** The picture under an image cover before the reveal (host only, for peeking: never render it on a shared screen). */
  peekImage: string | null;
  /** The take that reads this question aloud, during its intro. */
  voice: { take: string; ms: number } | null;
  /** Player cap for this game. */
  maxPlayers: number;
  /** Host switch for emoji reactions (on by default). */
  reactionsOn: boolean;
  /** In the lobby: questions controller seats can't answer (they must be skipped before a game with seats starts). */
  buttonless: { question: number; type: string; prompt: string }[] | null;
}

/** The only emojis players can send. Index = what goes over the wire. */
export const REACTIONS = ['😂', '🔥', '😮', '👏', '😭', '💀'] as const;
/** One reaction per player per this long; the server drops extra taps. */
export const REACTION_COOLDOWN_MS = 1000;
/** Reaction counts since the last batch, by index into REACTIONS. */
export type ReactionBatch = Record<number, number>;

export type LiveErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'game_not_found'
  | 'game_locked'
  | 'game_full'
  | 'name_not_allowed'
  | 'name_taken'
  | 'not_on_list'
  | 'kicked'
  | 'not_in_game'
  | 'quiz_not_found'
  | 'quiz_not_ready'
  | 'feature_restricted'
  | 'too_many_games'
  | 'no_players'
  | 'too_late'
  | 'already_answered'
  | 'paused'
  | 'wrong_phase'
  | 'seats_incompatible'
  | 'not_dueling';

export type Ack<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; error: LiveErrorCode; issues?: { question: number; issues: PlayIssue[] }[] };

export interface ClientToServerEvents {
  hello: (req: HelloRequest, cb: (res: HelloResponse) => void) => void;

  // Players (no account).
  'player:join': (req: { pin: string; name: string; clientId: string }, cb: (res: Ack<{ playerId: string }>) => void) => void;
  /**
   * Before joining: the game's guest list (empty = type any name), the names
   * taken by a player who is here, and those whose player is away (a phone
   * can take them over, score and all).
   */
  'player:roster': (req: { pin: string }, cb: (res: Ack<{ roster: string[]; taken: string[]; away: string[]; language: 'en' | 'es' }>) => void) => void;
  'player:rejoin': (req: { pin: string; clientId: string }, cb: (res: Ack<{ playerId: string }>) => void) => void;
  'player:answer': (req: { questionIndex: number; answer: unknown }, cb: (res: Ack) => void) => void;
  /** Bet on a wager question; `share` is one of WAGER_SHARES. First bet is final. */
  'player:bet': (req: { questionIndex: number; share: number }, cb: (res: Ack) => void) => void;
  /** Buzz in: ask for the turn (the first one wins it). */
  'player:buzz': (req: { questionIndex: number }, cb: (res: Ack) => void) => void;
  /** Duel, pick stage, the leader only: who duels (two players, or one rival when `fixed` is set). */
  'player:duelPick': (req: { players: string[] }, cb: (res: Ack) => void) => void;
  /** Duel, VS stage, anyone not in it: back a side. First pick is final. */
  'player:duelBet': (req: { side: DuelSide }, cb: (res: Ack) => void) => void;
  /** The game's avatar pack (players and its hosts only); null when it has none. */
  'game:avatars': (cb: (res: { ok: true; pack: AvatarPack | null } | { ok: false; error: LiveErrorCode }) => void) => void;
  'player:leave': () => void;
  /** An emoji reaction (index into REACTIONS); fire-and-forget, rate-limited, batched. */
  'player:react': (req: { r: number }) => void;

  // Hosts (session cookie on the socket handshake).
  'host:open': (req: { quizId: number }, cb: (res: Ack<{ pin: string }>) => void) => void;
  'host:attach': (req: { pin: string }, cb: (res: Ack) => void) => void;
  'host:start': (cb: (res: Ack) => void) => void;
  /**
   * Universal "advance": wager→intro (close bets), intro→open, open→reveal (close early), reveal→next, … podium→awards→ended.
   * Screens send the phase and question they showed; if the game has moved on since (betting or a question
   * closed by itself), the press is ignored with `wrong_phase` instead of skipping a step.
   */
  'host:next': (req: { phase?: GamePhase; questionIndex?: number }, cb: (res: Ack) => void) => void;
  'host:pause': (req: { paused: boolean }) => void;
  /** The big screen's radio: an interruption is coming (hold the game), on the air, or over (null). */
  /** The big screen's radio, reading a question aloud: it needs this much longer (0 = done). */
  'host:reading': (req: { questionIndex: number; leftMs: number }) => void;
  'host:interrupt': (req: { state: 'hold' | 'on' | null }) => void;
  /** The big screen's opening film (lobby only) has started or ended. */
  'host:film': (req: { on: boolean }) => void;
  'host:lock': (req: { locked: boolean }) => void;
  'host:kick': (req: { playerId: string }) => void;
  'host:rename': (req: { playerId: string; name: string }, cb: (res: Ack) => void) => void;
  'host:reactions': (req: { on: boolean }) => void;
  'host:end': () => void;

  // Physical controllers (hardware/CONTROLLERS.md): the presenter page answers for each seat.
  /** A seat's controller came online (joins the game as a player named `name`, or reconnects) or went offline. */
  'host:seat': (req: { seat: number; name: string; online: boolean }, cb: (res: Ack) => void) => void;
  /** A controller seat buzzes (Buzz in), from the presenter page that owns it. */
  'host:seatBuzz': (req: { seat: number; questionIndex: number }, cb: (res: Ack) => void) => void;
  /** Buzz in, judged: the spoken answer of the player whose turn it is was right or wrong. */
  'host:judge': (req: { questionIndex: number; right: boolean }, cb: (res: Ack) => void) => void;
  'host:seatAnswer': (req: { seat: number; questionIndex: number; answer: unknown }, cb: (res: Ack) => void) => void;
  'host:seatBet': (req: { seat: number; questionIndex: number; share: number }, cb: (res: Ack) => void) => void;
  /** Lobby only: leave these questions out of this game (e.g. the ones seats can't answer). */
  /** The question or duel on screen is the last of its phase. */
  'host:endPhase': (cb: (res: Ack) => void) => void;
  'host:skip': (req: { questions: number[] }, cb: (res: Ack) => void) => void;
}

export interface ServerToClientEvents {
  'game:state': (s: PublicGameState) => void;
  'game:you': (s: PlayerSelf) => void;
  'game:kicked': () => void;
  'host:state': (s: HostGameState) => void;
  /** Everyone's reactions, batched (≤ 2 per second, volatile). */
  'game:reactions': (b: ReactionBatch) => void;
  /** Server-initiated ping; the ack round trip measures latency for fair timing. */
  'srv:ping': (cb: () => void) => void;
  /** The server is about to restart (a deploy): keep the page open, it reconnects by itself. */
  'srv:restarting': () => void;
}

/** GET {BASE}/health — also polled by deploy/redeploy.sh to wait for idle. */
export interface HealthResponse {
  ok: true;
  protocol: number;
  liveGames: number;
  players: number;
}

/** Player names: trimmed, single-spaced, no control characters. */
export const NAME_MAX = 20;
export function cleanName(raw: string): string {
  return raw
    .replace(/[\p{C}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX);
}

export const PIN_LENGTH = 6;
export const isPin = (s: string) => /^\d{6}$/.test(s);
export const isClientId = (s: string) => /^[A-Za-z0-9_-]{8,64}$/.test(s);
