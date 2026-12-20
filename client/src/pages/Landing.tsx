import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isNameAllowed } from '../../../shared/names';
import { NAME_MAX, cleanName, isPin, type LiveErrorCode } from '../../../shared/protocol';
import { useAuth } from '../auth';
import { useForcedLang, useT } from '../i18n';
import { clientId, savedPin, setSavedPin, socket } from '../socket';

export function Landing() {
  const t = useT();
  const navigate = useNavigate();
  const { user } = useAuth();
  // Invite links look like /daerosquiz/?pin=123456 (shown on the host screen).
  const [pin, setPin] = useState(() => new URLSearchParams(location.search).get('pin')?.replace(/\D/g, '').slice(0, 6) ?? '');
  const [name, setName] = useState('');
  const [error, setError] = useState<LiveErrorCode | 'need_name' | null>(null);
  const [busy, setBusy] = useState(false);
  const current = savedPin();
  // A game with a guest list: tap your own name instead of typing one.
  const [roster, setRoster] = useState<{ roster: string[]; taken: string[]; away: string[] } | null>(null);
  // Once the PIN names a game, its quiz's language rules the page.
  const [gameLang, setGameLang] = useState<'en' | 'es' | null>(null);
  useForcedLang(isPin(pin) ? gameLang : null);
  useEffect(() => {
    setRoster(null);
    if (!isPin(pin)) return;
    let live = true;
    socket
      .timeout(5000)
      .emitWithAck('player:roster', { pin })
      .then((r) => {
        if (!live || !r.ok) return;
        if (r.language) setGameLang(r.language);
        if (r.roster.length > 0) setRoster({ roster: r.roster, taken: r.taken, away: r.away ?? [] });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pin]);

  const join = async (e: FormEvent | null, picked?: string) => {
    e?.preventDefault();
    const as = picked ?? name;
    if (!isPin(pin)) return setError('game_not_found');
    if (!cleanName(as)) return setError('need_name');
    if (!picked && !isNameAllowed(as)) return setError('name_not_allowed');
    setError(null);
    setBusy(true);
    try {
      const r = await socket.timeout(5000).emitWithAck('player:join', { pin, name: as, clientId: clientId() });
      if (!r.ok) {
        // Someone took that name meanwhile: refresh who's left.
        if (r.error === 'name_taken') socket.emit('player:roster', { pin }, (x) => x.ok && setRoster({ roster: x.roster, taken: x.taken, away: x.away ?? [] }));
        return setError(r.error);
      }
      setSavedPin(pin);
      navigate('/play');
    } catch {
      setError('rate_limited');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {current && (
        <div className="banner info row-between">
          <span>{t('live_return_banner', { pin: current })}</span>
          <Link className="button small primary" to="/play">
            {t('live_return')}
          </Link>
        </div>
      )}
      <form className="card" onSubmit={join} noValidate>
        <h2>{t('join_title')}</h2>
        <label>
          {t('game_pin')}
          <input
            className="pin"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder={t('game_pin_ph')}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </label>
        {roster ? (
          <div className="roster-pick">
            <p className="roster-title">{t('join_who_are_you')}</p>
            {roster.roster.map((n) => {
              const taken = roster.taken.includes(n);
              // Their phone died or left: tap to carry on with their score from this phone.
              const away = roster.away.includes(n);
              return (
                <button key={n} type="button" className="big" disabled={busy || taken} onClick={() => join(null, n)}>
                  {n}
                  {taken && <span className="muted"> · {t('join_taken')}</span>}
                  {away && <span className="muted"> · ↩ {t('join_away')}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <label>
            {t('your_name')}
            <input maxLength={NAME_MAX} autoComplete="nickname" placeholder={t('your_name_ph')} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        {error && <div className="form-error">{t(error === 'need_name' ? 'live_need_name' : `live_err_${error}`)}</div>}
        {!roster && (
          <button className="primary big" disabled={busy || pin.length !== 6}>
            {t('join')}
          </button>
        )}
        <p className="hint center">
          {t('join_privacy')} <Link to="/privacy">{t('privacy_link')}</Link>
        </p>
      </form>

      <section className="card">
        <h2>{t('host_title')}</h2>
        {user ? (
          <>
            <p className="muted">{t('host_blurb_in', { name: user.displayName })}</p>
            <Link className="button" to="/host">
              {t('go_my_quizzes')}
            </Link>
          </>
        ) : (
          <>
            <p className="muted">{t('host_blurb')}</p>
            <div className="row-actions">
              <Link className="button primary" to="/login">
                {t('nav_login')}
              </Link>
              <Link className="button" to="/signup">
                {t('signup_cta')}
              </Link>
            </div>
          </>
        )}
      </section>
    </>
  );
}
