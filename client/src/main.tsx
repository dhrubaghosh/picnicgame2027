import { StrictMode, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, Navigate, useNavigate } from 'react-router-dom';
import { CircleHelp, Gamepad2, Radio, ShieldCheck, Trophy } from 'lucide-react';
import { enableAudio, send, socket } from './game';
import type { Game, PlayerSession } from './game';
import { Admin } from './Admin';
import { Play } from './Play';
import './styles.css';

const stored = sessionStorage.getItem('player');
let hostPassword: string | undefined;

function App() {
  const [player, setPlayer] = useState<PlayerSession | null>(() => stored ? JSON.parse(stored) : null);
  const [hostToken, setHostToken] = useState(() => sessionStorage.getItem('hostToken'));
  const [game, setGame] = useState<Game>();
  const [online, setOnline] = useState(socket.connected);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  function savePlayer(session: PlayerSession | null) {
    setPlayer(session);
    if (session) sessionStorage.setItem('player', JSON.stringify(session));
    else sessionStorage.removeItem('player');
  }

  function saveHost(token: string | null) {
    setHostToken(token);
    if (token) sessionStorage.setItem('hostToken', token);
    else sessionStorage.removeItem('hostToken');
  }

  useEffect(() => {
    let active = true;
    function update(state: Game) { setGame(state); }
    function removed(message: string) {
      savePlayer(null);
      setGame(undefined);
      setError(message);
      navigate('/');
    }
    async function reconnect() {
      setOnline(true);
      try {
        if (player) {
          const result = await send<{ state?: Game; invalidSession?: boolean }>('player:join', {
            code: player.roomCode, name: player.playerName, playerId: player.playerId
          });
          if (!active) return;
          if (result.invalidSession) removed('This player is no longer in the room.');
          else setGame(result.state);
        } else if (hostToken || hostPassword) {
          const result = await send<{ state?: Game }>('host:login', { token: hostToken, password: hostPassword });
          if (active && result.state) setGame(result.state);
        }
      } catch (err) {
        if (active) setError((err as Error).message);
      }
    }
    function offline() { setOnline(false); }
    socket.on('connect', reconnect);
    socket.on('disconnect', offline);
    socket.on('player:removed', removed);
    const events = ['room:state', 'question:start', 'question:timeout'];
    events.forEach(event => socket.on(event, update));
    if (socket.connected) void reconnect();
    return () => {
      active = false;
      socket.off('connect', reconnect);
      socket.off('disconnect', offline);
      socket.off('player:removed', removed);
      events.forEach(event => socket.off(event, update));
    };
  }, [hostToken, player, navigate]);

  async function join(code: string, name: string) {
    const result = await send<{ player: { id: string; name: string }; state: Game }>('player:join', { code, name });
    hostPassword = undefined;
    saveHost(null);
    savePlayer({ roomCode: code, playerId: result.player.id, playerName: result.player.name });
    setGame(result.state);
    setError('');
    navigate('/play');
  }

  async function login(password: string) {
    await send('host:login', { password });
    hostPassword = password;
    saveHost(null);
    savePlayer(null);
    setGame(undefined);
    setError('');
    navigate('/admin');
  }

  return <>
    <header className="topbar">
      <Link to="/" className="brand"><span className="brand-mark"><Trophy size={22} /></span> Picnic Quiz - 2027</Link>
      <span className={online ? 'connection' : 'connection offline'}><Radio size={15} />{online ? 'Connected' : 'Connectingâ€¦'}</span>
    </header>
    {error && <p className="alert global" role="alert">{error} <button className="link" onClick={() => setError('')}>Dismiss</button></p>}
    <Routes>
      <Route path="/" element={<Landing join={join} login={login} online={online} resume={player ? '/play' : hostToken || hostPassword ? '/admin' : undefined} />} />
      <Route path="/play" element={player ? <Play player={player} game={game} online={online} update={setGame} /> : <Navigate to="/" replace />} />
      <Route path="/admin" element={hostToken || hostPassword ? <Admin game={game} online={online} onCreate={(token, state) => {
        saveHost(token);
        setGame(state);
      }} /> : <Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </>;
}

function Landing({ join, login, online, resume }: {
  join: (code: string, name: string) => Promise<void>;
  login: (password: string) => Promise<void>;
  online: boolean;
  resume?: string;
}) {
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState<{ role: string; text: string }>();
  async function submit(event: FormEvent, role: string, action: () => Promise<void>) {
    event.preventDefault();
    if (pending) return;
    enableAudio();
    setPending(role);
    setError(undefined);
    try { await action(); } catch (err) { setError({ role, text: (err as Error).message }); }
    finally { setPending(''); }
  }
  return <main className="landing">
    <section className="hero">
      <div className="hero-medallion"><CircleHelp size={48} strokeWidth={1.25} /></div>
      <h1>Take the <em>hot seat.</em></h1>
      <p>A live multiplayer quiz for your next get-together.</p>
      {resume && <Link className="link" to={resume}>Resume your session</Link>}
    </section>
    <div className="entry-grid">
      <form className="panel entry" onSubmit={event => void submit(event, 'player', () => join(pin, name))}>
        <div className="section-icon"><Gamepad2 size={22} /></div>
        <h2>Join Quiz</h2>
        <label>Room PIN<input value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" pattern="[0-9]{4}" placeholder="Enter 4-digit PIN" required /></label>
        <label>Player name<input value={name} onChange={event => setName(event.target.value)} maxLength={40} placeholder="Enter your name" autoComplete="nickname" required /></label>
        {error?.role === 'player' && <p role="alert" className="alert">{error.text}</p>}
        <button className="gold" disabled={!online || !!pending}>{pending === 'player' ? 'Joiningâ€¦' : 'Join Quiz'}</button>
      </form>
      <form className="panel entry" onSubmit={event => void submit(event, 'host', () => login(password))}>
        <div className="section-icon"><ShieldCheck size={22} /></div>
        <h2>Host Quiz</h2>
        <label>Admin passcode<input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter admin passcode" required autoComplete="current-password" /></label>
        {error?.role === 'host' && <p role="alert" className="alert">{error.text}</p>}
        <button className="secondary host-submit" disabled={!online || !!pending}>{pending === 'host' ? 'Signing inâ€¦' : 'Open Quiz Master'}</button>
      </form>
    </div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
