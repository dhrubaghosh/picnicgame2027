import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ListChecks, Play as StartIcon, Plus, Trash2, Users } from 'lucide-react';
import { blankQuestion, letters, sample, send } from './game';
import type { Game, Question } from './game';
import { Rankings } from './Play';

export function Admin({ game, online, onCreate }: {
  game?: Game; online: boolean; onCreate: (token: string, state: Game) => void;
}) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [saved, setSaved] = useState<Question[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [bigScreen, setBigScreen] = useState(false);
  const code = game?.code;
  const savedText = JSON.stringify(game?.questions || []);
  const dirty = JSON.stringify(questions) !== JSON.stringify(saved);

  useEffect(() => {
    const current = JSON.parse(savedText) as Question[];
    setSaved(current);
    setQuestions(current);
  }, [code, savedText]);

  async function act(action: () => Promise<unknown>, message = '') {
    if (pending) return;
    setPending(true);
    setError('');
    setStatus('');
    try {
      await action();
      setStatus(message);
    } catch (err) { setError((err as Error).message); }
    finally { setPending(false); }
  }

  const control = (action: string) => void act(() => send('host:control', { action, questionIndex: game?.questionIndex }));
  const create = () => void act(async () => {
    const result = await send<{ token: string; state: Game }>('host:create');
    onCreate(result.token, result.state);
  });

  function edit(index: number, values: Partial<Question>) {
    setQuestions(questions.map((question, position) => position === index ? { ...question, ...values } : question));
  }

  if (bigScreen && game?.leaderboard) return <main className="admin big-screen">
    <button className="secondary" onClick={() => setBigScreen(false)}>Back to dashboard</button>
    <Rankings rows={game.leaderboard} final={game.phase === 'finished'} />
  </main>;

  return <main className="admin">
    <div className="admin-head"><div><h1>Quiz Master</h1><p>{game ? 'Manage your quiz and run the live game.' : 'Create a room to get your quiz started.'}</p></div>
      {code && <div className="pin"><span>Room PIN</span><strong>{code}</strong></div>}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {status && <p role="status" className="success">{status}</p>}
    {!game ? <button className="gold" disabled={!online || pending} onClick={create}><Plus size={19} /> Create room</button> : <>
      <div className="admin-grid">
        <section className="panel dashboard-card">
          <h2><StartIcon size={21} /> Game controls</h2>
          <p>{game.phase === 'lobby' ? 'Lobby open' : game.phase === 'finished' ? 'Quiz finished' : 'Question ' + (game.questionIndex + 1) + ' of ' + game.totalQuestions}</p>
          {game.question && <p>Correct option: {letters[game.question.correct ?? 0]} Â· {game.question.options[game.question.correct ?? 0]}</p>}
          <div className="controls">
            <button className="gold" disabled={!online || pending || dirty || game.totalQuestions < 5 || !['lobby', 'reveal', 'leaderboard'].includes(game.phase) || game.questionIndex + 1 >= game.totalQuestions} onClick={() => control('next')}>{game.phase === 'lobby' ? 'Start game' : 'Push next question'}</button>
            <button className="secondary" disabled={!online || pending || !['reveal', 'leaderboard'].includes(game.phase)} onClick={() => control('leaderboard')}>Show live leaderboard</button>
            <button className="secondary" disabled={!online || pending || ['lobby', 'finished'].includes(game.phase)} onClick={() => control('end')}>End quiz & show podium</button>
          </div>
        </section>
        <section className="panel dashboard-card">
          <h2><Users size={21} /> Players <span className="count">{game.playerCount}</span></h2>
          {game.players?.length ? <ul className="player-list">{game.players.map(player =>
            <li key={player.id}><strong>{player.name}</strong><span className={player.online ? 'online' : ''}>{player.online ? 'Online' : 'Offline'}</span><button className="icon-button" aria-label={'Kick ' + player.name} title="Kick player" disabled={!online || pending} onClick={() => {
              if (window.confirm('Remove ' + player.name + ' and their answers?')) void act(() => send('host:kick', { id: player.id }));
            }}><Trash2 size={17} /></button></li>
          )}</ul> : <p>Share the room PIN to invite players.</p>}
        </section>
      </div>
      {game.phase === 'lobby' ? <section className="panel dashboard-card editor">
        <h2><ListChecks size={23} /> Question editor</h2>
        <p>{questions.length} / 10 questions. Save at least 5 to start.</p>
        <div className="controls">
          <button className="secondary" onClick={() => setQuestions(structuredClone(sample))}>Load Sample Picnic Quiz (5 Questions)</button>
        </div>
        <form onSubmit={event => {
          event.preventDefault();
          void act(() => send('host:save', { questions }), 'Questions saved.');
        }}>
          {questions.map((question, index) => <fieldset key={index}>
            <legend>Question {index + 1}</legend>
            <div className="question-actions">
              <button type="button" className="icon-button" aria-label="Move up" disabled={!index} onClick={() => {
                const copy = [...questions]; [copy[index - 1], copy[index]] = [copy[index], copy[index - 1]]; setQuestions(copy);
              }}><ArrowUp size={18} /></button>
              <button type="button" className="icon-button" aria-label="Move down" disabled={index === questions.length - 1} onClick={() => {
                const copy = [...questions]; [copy[index + 1], copy[index]] = [copy[index], copy[index + 1]]; setQuestions(copy);
              }}><ArrowDown size={18} /></button>
              <button type="button" className="icon-button" aria-label="Delete question" onClick={() => setQuestions(questions.filter((_, position) => position !== index))}><Trash2 size={18} /></button>
            </div>
            <label>Question text<input value={question.text} maxLength={400} required onChange={event => edit(index, { text: event.target.value })} /></label>
            <div className="option-fields">{question.options.map((option, i) =>
              <label key={i}>Option {letters[i]}<input value={option} maxLength={180} required onChange={event => edit(index, { options: question.options.map((value, j) => j === i ? event.target.value : value) })} /></label>
            )}</div>
            <div className="settings-fields">
              <label>Correct option<select value={question.correct} onChange={event => edit(index, { correct: Number(event.target.value) })}>{letters.map((letter, i) => <option key={letter} value={i}>{letter}</option>)}</select></label>
              <label>Timer (seconds)<input type="number" min={5} max={180} required value={Number.isNaN(question.seconds) ? '' : question.seconds} onChange={event => edit(index, { seconds: event.target.valueAsNumber })} /></label>
              <label>Base points<input type="number" min={1} max={100000} required value={Number.isNaN(question.points) ? '' : question.points} onChange={event => edit(index, { points: event.target.valueAsNumber })} /></label>
            </div>
          </fieldset>)}
          <div className="controls">
            <button type="button" className="secondary" disabled={questions.length >= 10} onClick={() => setQuestions([...questions, blankQuestion()])}><Plus size={18} /> Add question</button>
            <button className="gold" disabled={!online || pending || questions.length < 5 || !dirty}>Save questions</button>
          </div>
        </form>
      </section> : <section className="panel dashboard-card">
        <h2>Results</h2>
        <div className="controls">
          <button className="secondary" disabled={!['leaderboard', 'finished'].includes(game.phase)} onClick={() => setBigScreen(true)}>Open big-screen view</button>
          {game.phase === 'finished' && <button className="gold" disabled={!online || pending} onClick={create}>Create a new room</button>}
        </div>
      </section>}
    </>}
  </main>;
}
