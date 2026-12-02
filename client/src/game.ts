import { io } from 'socket.io-client';

export const socket = io(import.meta.env.VITE_SOCKET_URL?.trim() || undefined, {
  transports: ['websocket', 'polling'],
  tryAllTransports: true
});
export const letters = ['A', 'B', 'C', 'D'];
export type Question = { text: string; options: string[]; correct: number; seconds: number; points: number };
export type Row = { id?: string; name: string; score: number; correct: number; rank: number };
export type PlayerSession = { roomCode: string; playerId: string; playerName: string };
export type Game = {
  code: string;
  phase: 'lobby' | 'question' | 'reveal' | 'leaderboard' | 'finished';
  questionIndex: number;
  totalQuestions: number;
  serverNow: number;
  serverStartTime?: number;
  endTime?: number;
  durationSeconds?: number;
  question?: { text: string; options: string[]; correct?: number };
  answer?: { selectedOption: number | null; isCorrect?: boolean; pointsEarned?: number };
  leaderboard?: Row[];
  players?: { id: string; name: string; online: boolean }[];
  playerCount: number;
  questions?: Question[];
};

export async function send<T = Record<string, never>>(event: string, body: object = {}): Promise<T> {
  if (!socket.connected) throw Error('Connection lost. Reconnecting…');
  const result = await socket.timeout(6000).emitWithAck(event, body);
  if (!result.ok) throw Error(result.error);
  return result;
}

export const blankQuestion = (): Question => ({ text: '', options: ['', '', '', ''], correct: 0, seconds: 30, points: 1000 });

export const sample: Question[] = [
  ['Which game uses a shuttlecock?', 'Cricket', 'Badminton', 'Volleyball', 'Hockey', 1],
  ['What is the largest planet in our solar system?', 'Earth', 'Neptune', 'Jupiter', 'Mars', 2],
  ['Which ingredient gives lemonade its tart flavor?', 'Lemon juice', 'Mint', 'Sugar', 'Ice', 0],
  ['How many legs does a butterfly have?', 'Two', 'Four', 'Eight', 'Six', 3],
  ['Which musical instrument typically has 88 keys?', 'Guitar', 'Piano', 'Violin', 'Flute', 1]
].map(([text, a, b, c, d, correct]) => ({ ...blankQuestion(), text: String(text), options: [a, b, c, d].map(String), correct: Number(correct) }));

let context: AudioContext | undefined;
export function enableAudio() {
  try {
    context ??= new AudioContext();
    void context.resume().catch(() => {});
  } catch { /* Audio is optional on devices without Web Audio. */ }
}

export function sound(kind: 'suspense' | 'lock' | 'correct' | 'wrong') {
  if (context?.state !== 'running' || sessionStorage.getItem('muted') === '1') return;
  const audio = context;
  const notes = { suspense: [130, 110], lock: [350, 520], correct: [523, 659, 784, 1047], wrong: [165, 104] };
  notes[kind].forEach((note, index) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + index * .13;
    oscillator.type = kind === 'wrong' ? 'sawtooth' : 'sine';
    oscillator.frequency.value = note;
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(.12, start + .025);
    gain.gain.exponentialRampToValueAtTime(.001, start + .23);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + .24);
  });
}
