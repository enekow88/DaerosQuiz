import { useEffect, useState } from 'react';
import { REST_MS, type PublicGameState } from '../../../shared/protocol';
import { useT } from '../i18n';
import { serverNow } from '../socket';
import { AvatarFace } from './Avatar';
import { Countdown } from './components';

// A hydration break: a minute nobody can skip, to bring the drinks out. The commentators talk through it
// (Booth, on the right of the big screen) convinced that they're off the air.

const DRINKS = ['🥃 Patxaran', '🍸 Gin-tonic', '🍷 Kalimotxo'];

/** True once the break may end. */
function useOver(g: PublicGameState): boolean {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), 250);
    return () => clearInterval(id);
  }, []);
  return !!g.rest && !g.paused && now >= g.rest.endsAt;
}

export function RestScreen({ g, big }: { g: PublicGameState; big?: boolean }) {
  const t = useT();
  const over = useOver(g);
  if (!g.rest) return null;
  const thanks = g.rest.kind === 'thanks';
  // The winner and the last.
  const board = g.leaderboard ?? [];
  const ends = board.length > 1 ? [board[0], board[board.length - 1]] : board;
  return (
    <section className={big ? 'rest' : 'card center rest-phone'}>
      <h2>{t(thanks ? 'rest_thanks' : 'rest_title')}</h2>
      <ul>
        {thanks
          ? ends.map((e, i) => (
              <li key={e.playerId}>
                {i ? '🥄' : '🏆'} <AvatarFace who={e.name} px={big ? 84 : 44} /> {e.name}
              </li>
            ))
          : DRINKS.map((d) => <li key={d}>{d}</li>)}
      </ul>
      {over ? <p className="rest-over" style={g.interrupted ? { visibility: 'hidden' } : undefined}>{t(big ? 'rest_go' : 'rest_soon')}</p> : <Countdown endsAt={g.rest.endsAt} totalMs={REST_MS} pausedAt={g.pausedAt} />}
      {!big && !thanks && <p className="hint">{t('rest_no_hurry')}</p>}
    </section>
  );
}
