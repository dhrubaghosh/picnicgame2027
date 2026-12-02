import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';

const data = await mkdtemp(join(tmpdir(), 'picnic-quiz-'));
const clients = [];
let child;
let url;
async function start() {
  child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', DATA_DIR: data, ADMIN_PASSCODE: 'test-passcode' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const [output] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  url = 'http://127.0.0.1:' + output.toString().trim().split(' ').at(-1);
}
async function stop() {
  clients.splice(0).forEach(client => client.disconnect());
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}
async function connect(transport) {
  const client = io(url, { transports: [transport], reconnection: false });
  clients.push(client);
  await once(client, 'connect', { signal: AbortSignal.timeout(5000) });
  return client;
}
function event(client, name) {
  return once(client, name, { signal: AbortSignal.timeout(8000) }).then(([payload]) => payload);
}
async function ok(client, name, payload = {}) {
  const result = await client.timeout(3000).emitWithAck(name, payload);
  assert.equal(result.ok, true, result.error);
  return result;
}
const questions = Array.from({ length: 5 }, (_, index) => ({
  text: 'Test question ' + index, options: ['A', 'B', 'C', 'D'], correct: 0, seconds: 5, points: 1000
}));

try {
  await start();
  for (const path of ['/', '/admin', '/play', '/healthz']) assert.equal((await fetch(url + path)).status, 200);
  const host = await connect('websocket');
  const player = await connect('polling');
  const other = await connect('websocket');
  assert.equal((await player.emitWithAck('host:create', {})).ok, false);
  await ok(host, 'host:login', { password: 'test-passcode' });
  const { state, token } = await ok(host, 'host:create');
  const code = state.code;
  await ok(host, 'host:save', { questions });
  const { player: identity } = await ok(player, 'player:join', { code, name: 'First' });
  const { player: otherIdentity } = await ok(other, 'player:join', { code, name: 'Second' });
  const started = event(player, 'question:start');
  await ok(host, 'host:control', { action: 'next', questionIndex: -1 });
  const first = await started;
  assert.equal(first.question.correct, undefined);
  assert.equal(first.durationSeconds, 5);
  await Promise.all([
    ok(player, 'player:lock_answer', { questionIndex: 0, selectedOption: 0 }),
    ok(other, 'player:lock_answer', { questionIndex: 0, selectedOption: 1 })
  ]);
  const duplicate = await ok(player, 'player:lock_answer', { questionIndex: 0, selectedOption: 2 });
  assert.equal(duplicate.state.answer.selectedOption, 0);
  assert.equal(duplicate.state.answer.pointsEarned, undefined);
  player.disconnect();
  const resumed = await connect('websocket');
  assert.equal((await ok(resumed, 'player:join', { code, playerId: identity.id })).state.answer.selectedOption, 0);
  await stop();
  await start();
  const master = await connect('websocket');
  const peer = await connect('websocket');
  assert.equal((await ok(master, 'host:login', { token })).state.phase, 'question');
  const restored = await ok(peer, 'player:join', { code, playerId: otherIdentity.id });
  assert.equal(restored.state.answer.selectedOption, 1);
  const timedOut = await event(peer, 'question:timeout');
  assert.equal(timedOut.question.correct, 0);
  assert.equal(timedOut.answer.isCorrect, false);
  assert.equal((await peer.emitWithAck('player:lock_answer', { questionIndex: 0, selectedOption: 0 })).state.answer.selectedOption, 1);
  const published = event(peer, 'room:state');
  await ok(master, 'host:control', { action: 'leaderboard', questionIndex: 0 });
  const board = (await published).leaderboard;
  assert.equal(board[0].id, undefined);
  assert.equal(board[1].id, otherIdentity.id);
  await ok(master, 'host:control', { action: 'next', questionIndex: 0 });
  const next = (await ok(peer, 'player:join', { code, playerId: otherIdentity.id })).state;
  await new Promise(resolve => setTimeout(resolve, Math.max(0, next.endTime - Date.now() + 15)));
  const reveal = event(peer, 'question:timeout');
  await ok(peer, 'player:lock_answer', { questionIndex: 1, selectedOption: 0, automatic: true });
  assert.equal((await reveal).answer.pointsEarned, 1000);
  await ok(master, 'host:control', { action: 'end', questionIndex: 1 });
  const { results } = await ok(master, 'host:results');
  assert.equal(results.leaderboard[0].name, 'First');
  assert.ok(results.leaderboard[0].score > 1000);
  assert.equal(results.leaderboard[1].score, 1000);
  assert.equal(Object.keys(results.answers[0]).length, 2);
  console.log('Passed HTTP routes, both transports, concurrent locks, duplicate protection, reconnect, restart, timeout, automatic lock, leaderboard and results.');
} finally {
  await stop();
  await rm(join(data, 'backup.json'), { force: true });
  await rm(join(data, 'backup.json.tmp'), { force: true });
  await rmdir(data);
}
