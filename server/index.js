import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { createServer } from 'node:http';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const http = createServer(app);
const origins = (process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
const corsOptions = { origin: origins };
app.use(cors(corsOptions));
const io = new Server(http, { cors: corsOptions, transports: ['websocket', 'polling'], maxHttpBufferSize: 64_000 });
const dist = fileURLToPath(new URL('../client/dist/', import.meta.url));
const backup = resolve(process.env.DATA_DIR || 'data', 'backup.json');
const passcode = process.env.ADMIN_PASSCODE || '1555';
const letters = ['A', 'B', 'C', 'D'];
const transitGrace = 350;
const rooms = new Map();
const timers = new Map();
const connections = new Map();
const failedLogins = new Map();

try {
  for (const room of JSON.parse(readFileSync(backup, 'utf8'))) rooms.set(room.code, room);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

function commit(room) {
  const next = new Map(rooms);
  next.set(room.code, room);
  mkdirSync(dirname(backup), { recursive: true });
  writeFileSync(backup + '.tmp', JSON.stringify([...next.values()]), { mode: 0o600, flush: true });
  renameSync(backup + '.tmp', backup);
  rooms.set(room.code, room);
}

function validateQuestions(input) {
  if (!Array.isArray(input) || input.length < 5 || input.length > 10) throw Error('Save between 5 and 10 questions.');
  function clean(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw Error('Check the question and option text lengths.');
    return value.trim();
  }
  return input.map(question => {
    if (!question || !Array.isArray(question.options) || question.options.length !== 4 ||
        !Number.isInteger(question.correct) || question.correct < 0 || question.correct > 3) throw Error('Each question needs four options and one correct answer.');
    const { seconds = 30, points = 1000 } = question;
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180 ||
        !Number.isInteger(points) || points < 1 || points > 100000) throw Error('Use 5–180 seconds and 1–100,000 points.');
    return { text: clean(question.text, 400), options: question.options.map(option => clean(option, 180)), correct: question.correct, seconds, points };
  });
}

function leaderboard(room) {
  return Object.values(room.players).map(player => {
    let score = 0;
    let correct = 0;
    for (const round of Object.values(room.answers)) {
      const answer = round[player.id];
      score += answer?.pointsEarned || 0;
      correct += Number(answer?.isCorrect || false);
    }
    return { id: player.id, name: player.name, score, correct };
  }).sort((a, b) => b.score - a.score || b.correct - a.correct || a.id.localeCompare(b.id))
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function view(room, role, id) {
  const host = role === 'host';
  const question = room.questions[room.index];
  const answer = room.answers[room.index]?.[id];
  return {
    code: room.code, phase: room.phase, questionIndex: room.index, totalQuestions: room.questions.length,
    serverNow: Date.now(), serverStartTime: room.startedAt, endTime: room.endTime, durationSeconds: question?.seconds,
    question: question && { text: question.text, options: question.options, correct: room.phase !== 'question' || host ? question.correct : undefined },
    answer: answer && (room.phase === 'question' ? { selectedOption: answer.selectedOption } : answer),
    leaderboard: host ? leaderboard(room) : ['leaderboard', 'finished'].includes(room.phase)
      ? leaderboard(room).map(({ id: rowId, ...row }) => rowId === id ? { ...row, id: rowId } : row)
      : undefined,
    players: host ? Object.values(room.players).map(player => ({
      id: player.id, name: player.name, online: connections.has(room.code + ':' + player.id)
    })) : undefined,
    playerCount: Object.keys(room.players).length,
    questions: host ? room.questions : undefined
  };
}

function broadcast(room, event = 'room:state') {
  for (const id of io.sockets.adapter.rooms.get(room.code) || []) {
    const peer = io.sockets.sockets.get(id);
    if (!peer) continue;
    peer.emit(event, view(room, peer.data.role, peer.data.playerId));
  }
}

function schedule(room) {
  clearTimeout(timers.get(room.code));
  timers.delete(room.code);
  if (room.phase !== 'question') return;
  timers.set(room.code, setTimeout(() => {
    const current = rooms.get(room.code);
    if (current.phase !== 'question' || current.index !== room.index) return;
    try {
      const next = { ...current, phase: 'reveal' };
      commit(next);
      timers.delete(room.code);
      broadcast(next, 'question:timeout');
    } catch (error) {
      console.error('Could not save timeout, retrying', error);
      timers.set(room.code, setTimeout(() => schedule(current), 1000));
    }
  }, Math.max(0, room.endTime + transitGrace - Date.now())));
}

function detach(socket) {
  const { code, playerId } = socket.data;
  if (!code) return;
  socket.leave(code);
  if (playerId && connections.get(code + ':' + playerId) === socket.id) connections.delete(code + ':' + playerId);
  socket.data = {};
  const room = rooms.get(code);
  if (room) broadcast(room);
}

function bind(socket, room, role, playerId) {
  if (socket.data.code === room.code && socket.data.role === role && socket.data.playerId === playerId) return;
  detach(socket);
  if (playerId) {
    const key = room.code + ':' + playerId;
    const previous = io.sockets.sockets.get(connections.get(key));
    if (previous) {
      previous.emit('player:removed', 'This player session was opened in another tab.');
      detach(previous);
    }
    connections.set(key, socket.id);
  }
  socket.data = { code: room.code, role, playerId };
  socket.join(room.code);
  broadcast(room);
}

for (const room of rooms.values()) schedule(room);

io.on('connection', socket => {
  const on = (event, action) => socket.on(event, (payload, reply) => {
    if (typeof reply !== 'function') return;
    try {
      const result = action(payload ?? {});
      reply({ ok: true, ...result });
    } catch (error) {
      if (error.code) {
        console.error(error);
        reply({ ok: false, error: 'The server could not save this change. Try again.' });
      } else reply({ ok: false, error: error.message });
    }
  });
  const currentRoom = role => {
    if (socket.data.role !== role) throw Error('Reconnect to your room first.');
    return rooms.get(socket.data.code);
  };
  on('host:login', ({ password, token }) => {
    const existing = typeof token === 'string' && [...rooms.values()].find(room => room.hostToken === token);
    if (existing) {
      bind(socket, existing, 'host');
      return { token, state: view(existing, 'host') };
    }
    const now = Date.now();
    for (const [ip, entry] of failedLogins) if (entry.until <= now) failedLogins.delete(ip);
    const ip = process.env.TRUST_PROXY === '1' ? String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',').at(-1).trim() : socket.handshake.address;
    const entry = failedLogins.get(ip) || { count: 0, until: now + 60_000 };
    if (entry.count >= 10) throw Error('Too many attempts. Try again in one minute.');
    const candidate = Buffer.from(typeof password === 'string' ? password : '');
    const expected = Buffer.from(passcode);
    if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
      entry.count++;
      failedLogins.set(ip, entry);
      throw Error('Invalid admin passcode.');
    }
    failedLogins.delete(ip);
    detach(socket);
    socket.data = { authenticated: true };
  });
  on('host:create', () => {
    if (!socket.data.authenticated && socket.data.role !== 'host') throw Error('Sign in as Quiz Master first.');
    if (rooms.size >= 10000) throw Error('All room PINs are in use.');
    let code;
    do code = String(randomInt(10000)).padStart(4, '0'); while (rooms.has(code));
    const room = { code, hostToken: randomUUID(), phase: 'lobby', index: -1, questions: [], players: {}, answers: {} };
    commit(room);
    bind(socket, room, 'host');
    return { token: room.hostToken, state: view(room, 'host') };
  });
  on('host:save', ({ questions }) => {
    const room = currentRoom('host');
    if (room.phase !== 'lobby') throw Error('Questions are fixed once the game starts.');
    const next = { ...room, questions: validateQuestions(questions) };
    commit(next);
    broadcast(next);
  });
  on('host:kick', ({ id }) => {
    const room = currentRoom('host');
    if (typeof id !== 'string' || !Object.hasOwn(room.players, id)) throw Error('Player not found.');
    const next = structuredClone(room);
    delete next.players[id];
    for (const round of Object.values(next.answers)) delete round[id];
    commit(next);
    const peer = io.sockets.sockets.get(connections.get(room.code + ':' + id));
    if (peer) {
      peer.emit('player:removed', 'The Quiz Master removed you from this room.');
      detach(peer);
    }
    broadcast(next);
  });
  on('host:control', ({ action, questionIndex }) => {
    const room = currentRoom('host');
    if (room.index !== questionIndex) throw Error('The question has already changed.');
    const next = { ...room };
    let event = 'room:state';
    switch (action) {
      case 'next':
        if (!['lobby', 'reveal', 'leaderboard'].includes(room.phase) || room.index + 1 >= room.questions.length) throw Error('No next question is available.');
        next.index++;
        next.startedAt = Date.now();
        next.endTime = next.startedAt + room.questions[next.index].seconds * 1000;
        next.phase = 'question';
        event = 'question:start';
        break;
      case 'reveal':
        if (room.phase !== 'question') throw Error('There is no active question.');
        next.phase = 'reveal';
        break;
      case 'leaderboard':
        if (!['reveal', 'leaderboard'].includes(room.phase)) throw Error('Reveal the answer first.');
        next.phase = 'leaderboard';
        break;
      case 'end':
        if (room.index < 0 || room.phase === 'finished') throw Error('There is no game to end.');
        next.phase = 'finished';
        break;
      default: throw Error('Unknown game control.');
    }
    commit(next);
    schedule(next);
    broadcast(next, event);
  });
  on('host:results', () => {
    const room = currentRoom('host');
    return { results: { roomCode: room.code, leaderboard: leaderboard(room), questions: room.questions, answers: room.answers } };
  });
  on('player:join', ({ code, name, playerId }) => {
    if (typeof code !== 'string' || !/^\d{4}$/.test(code)) throw Error('Enter a four-digit PIN.');
    const room = rooms.get(code);
    if (!room && playerId !== undefined) return { invalidSession: true };
    if (!room) throw Error('Room not found.');
    if (playerId !== undefined) {
      const player = typeof playerId === 'string' && Object.hasOwn(room.players, playerId) && room.players[playerId];
      if (!player) return { invalidSession: true };
      bind(socket, room, 'player', player.id);
      return { player, state: view(room, 'player', player.id) };
    }
    if (room.phase !== 'lobby') throw Error('This quiz has already started.');
    name = typeof name === 'string' ? name.trim() : '';
    if (!name || name.length > 40) throw Error('Enter a name of 1–40 characters.');
    if (Object.keys(room.players).length >= 250) throw Error('This room is full.');
    const player = { name, id: randomUUID() };
    const next = { ...room, players: { ...room.players, [player.id]: player } };
    commit(next);
    bind(socket, next, 'player', player.id);
    return { player, state: view(next, 'player', player.id) };
  });
  on('player:lock_answer', ({ questionIndex, selectedOption, automatic }) => {
    const room = currentRoom('player');
    const id = socket.data.playerId;
    const round = room.answers[questionIndex] || {};
    if (Object.hasOwn(round, id)) return { state: view(room, 'player', id) };
    const received = Date.now();
    const cutoff = room.endTime + (automatic === true ? transitGrace : 0);
    if (room.phase !== 'question' || questionIndex !== room.index || received >= cutoff) throw Error('This question is closed.');
    if (selectedOption !== null && (!Number.isInteger(selectedOption) || !letters[selectedOption])) throw Error('Invalid answer.');
    if (selectedOption === null && automatic !== true) throw Error('Select an answer first.');
    const lockedAtTimestamp = Math.min(received, room.endTime);
    const question = room.questions[room.index];
    const isCorrect = question.correct === selectedOption;
    const bonus = Math.floor(question.points * (room.endTime - lockedAtTimestamp) / (2 * question.seconds * 1000));
    const answer = { selectedOption, lockedAtTimestamp, isCorrect, pointsEarned: isCorrect ? question.points + bonus : 0 };
    const next = { ...room, answers: { ...room.answers, [room.index]: { ...round, [id]: answer } } };
    commit(next);
    return { state: view(next, 'player', id) };
  });
  socket.on('disconnecting', () => detach(socket));
});

app.get('/healthz', (_request, response) => response.json({ ok: true }));
app.use(express.static(dist, { index: false }));
app.get('/{*path}', (_request, response) => response.sendFile('index.html', { root: dist, headers: { 'Cache-Control': 'no-cache' } }));
http.listen(process.env.PORT || 8080, () => console.log('Picnic Quiz listening on', http.address().port));
