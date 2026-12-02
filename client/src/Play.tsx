import { useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Hourglass, LockKeyhole, Trophy, Volume2, VolumeX } from 'lucide-react';
import { enableAudio, letters, send, sound } from './game';
import type { Game, PlayerSession, Row } from './game';

export function Rankings({ rows, self, final }: { rows: Row[]; self?: string; final: boolean }) {
  const mine = self ? rows.find(row => row.id === self) : undefined;
  const displayed = rows.slice(0, 10);
  if (mine && mine.rank > displayed.length) displayed.push(mine);
  return <section className="panel rankings">
    <Trophy className="gold-text mx-auto" size={36} />
    <h1>{final ? 'Final Podium' : 'Live Leaderboard'}</h1>
    {mine && <p>Your rank is #{mine.rank} with {mine.score.toLocaleString()} points.</p>}
    {final && rows.length > 0 && <div className="podium">
      {rows.slice(0, 3).map(row => <div className={'podium-place place-' + row.rank} key={row.rank}>
        <Trophy size={20} /><span>#{row.rank}</span><strong>{row.name}</strong><span>{row.score.toLocaleString()} pts</span>
      </div>)}
    </div>}
    {rows.length ? <ol className="rank-list">{displayed.map((row, index) =>
      <li key={row.rank} className={mine === row ? 'own' : ''} style={{ animationDelay: index * 40 + 'ms' }}>
        <span className="rank">#{row.rank}</span><strong>{row.name}</strong><span>{row.score.toLocaleString()} pts</span>
      </li>
    )}</ol> : <p>No players joined this quiz.</p>}
  </section>;
}

export function Play({ player, game, online, update }: {
  player: PlayerSession; game?: Game; online: boolean; update: (state: Game) => void;
}) {
  const [muted, setMuted] = useState(() => sessionStorage.getItem('muted') === '1');
  const index = game?.questionIndex ?? -1;
  const final = game?.phase === 'finished';
  useEffect(() => {
    if (!final || !game?.leaderboard?.some(row => row.id === player.playerId && row.rank <= 3)) return;
    const key = 'celebrated:' + player.playerId;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    void confetti({ particleCount: 130, spread: 85, origin: { y: .65 }, disableForReducedMotion: true });
  }, [final, game?.leaderboard, player.playerId]);
  return <main className="play">
    <div className="play-meta">
      <div><strong>{player.playerName}</strong><span>Room {player.roomCode}</span></div>
      <button type="button" className="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => {
        enableAudio();
        sessionStorage.setItem('muted', muted ? '0' : '1');
        setMuted(!muted);
      }}>{muted ? <VolumeX size={21} /> : <Volume2 size={21} />}</button>
    </div>
    {!game || game.phase === 'lobby' ? <div className="panel waiting">
      <Hourglass size={42} className="gold-text waiting-icon" /><h1>{game ? 'Youâ€™re in!' : 'Connecting to your roomâ€¦'}</h1>
      {game && <p>Waiting for Quiz Master to startâ€¦</p>}
    </div> : game.leaderboard ? <Rankings rows={game.leaderboard} self={player.playerId} final={final} /> : game.question &&
      <Round key={player.roomCode + ':' + index} game={game} online={online} update={update} />}
  </main>;
}

function Round({ game, online, update }: { game: Game; online: boolean; update: (state: Game) => void }) {
  const question = game.question!;
  const active = game.phase === 'question';
  const [selection, setSelection] = useState<number | null>(null);
  const [remaining, setRemaining] = useState((game.durationSeconds || 0) * 1000);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);
  const clock = useRef({ serverNow: game.serverNow, local: performance.now() });
  const sounded = useRef<string>(undefined);
  const locked = pending || !!game.answer;

  useEffect(() => {
    clock.current = { serverNow: game.serverNow, local: performance.now() };
  }, [game.serverNow]);

  useEffect(() => {
    if (sounded.current === game.phase) return;
    sounded.current = game.phase;
    if (active) sound('suspense');
    else if (game.answer?.selectedOption != null) sound(game.answer.isCorrect ? 'correct' : 'wrong');
  }, [active, game.phase, game.answer]);

  const lock = useCallback((automatic: boolean) => {
    if (!active || !online || submitted.current || game.answer || (!automatic && selection === null)) return;
    enableAudio();
    submitted.current = true;
    setPending(true);
    sound('lock');
    void send<{ state: Game }>('player:lock_answer', { questionIndex: game.questionIndex, selectedOption: selection, automatic })
      .then(result => update(result.state))
      .catch(err => setError(err.message))
      .finally(() => setPending(false));
  }, [active, game.answer, game.questionIndex, online, selection, update]);

  useEffect(() => {
    if (!active || !game.endTime) return;
    const endTime = game.endTime;
    function tick() {
      const time = Math.max(0, endTime - clock.current.serverNow - (performance.now() - clock.current.local));
      setRemaining(time);
      if (time === 0) lock(true);
    }
    tick();
    const timer = window.setInterval(tick, 40);
    return () => window.clearInterval(timer);
  }, [active, game.endTime, lock]);

  const chosen = game.answer ? game.answer.selectedOption : selection;
  const percent = game.durationSeconds ? Math.min(100, remaining / (game.durationSeconds * 10)) : 0;
  return <section className="round">
    <div className="round-number">Question {game.questionIndex + 1} of {game.totalQuestions}</div>
    {active && <div className="timer" style={{ background: 'conic-gradient(var(--gold) ' + percent + '%, #252141 0)' }}>
      <div><strong>{Math.ceil(remaining / 1000)}</strong><span>seconds</span></div>
    </div>}
    <h1 className="question">{question.text}</h1>
    <div className="options">{question.options.map((option, index) => {
      const color = active ? (chosen === index ? 'selected' : '') : index === question.correct ? 'correct' : index === game.answer?.selectedOption ? 'wrong' : '';
      return <button key={index} className={'option ' + color} disabled={!active || locked || remaining === 0} aria-pressed={chosen === index} onClick={() => {
        enableAudio();
        setSelection(index);
      }}><span><b>{letters[index]}.</b>{option}</span></button>;
    })}</div>
    {active ? <div className="lock-area">
      <button className="gold" disabled={selection === null || locked || submitted.current || !online || remaining === 0} onClick={() => lock(false)}><LockKeyhole size={19} /> Lock Kar Diya Jaye</button>
      <p aria-live="polite">{game.answer ? 'Locked! Waiting for revealâ€¦' : pending ? 'Locking answerâ€¦' : remaining === 0 ? 'Timeâ€™s up. Waiting for revealâ€¦' : 'Select an option, then lock your answer.'}</p>
      {error && <p className="alert" role="alert">{error}</p>}
    </div> : <div className="panel reveal" aria-live="polite">
      <h2>{game.answer?.isCorrect ? 'Correct answer!' : game.answer?.selectedOption != null ? 'Incorrect answer' : 'No answer locked'}</h2>
      {question.correct !== undefined && <p>Correct option: {letters[question.correct]} Â· {question.options[question.correct]}</p>}
      <p>+{game.answer?.pointsEarned?.toLocaleString() || 0} points this round</p>
    </div>}
  </section>;
}
