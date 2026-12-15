// Servidor simulado en el navegador (localStorage). Aplica las mismas reglas que el SQL
// para poder desarrollar y probar sin Supabase. No simula el cambio de día.
//
//   ?reset   borra todo y vuelve a los datos de prueba
//   ?rapido  quita la espera artificial de red

import { GAMES, gameMeta } from '../games/registry';
import { ATTEMPTS_PER_DAY } from '../constants';
import { ApiError } from './errors';
import { dayScores, rankByGems, type AttemptRow } from './scoring';
import type {
  Api,
  Attempt,
  ChangeHour,
  ChatMessage,
  GameMode,
  GroupPreview,
  GroupState,
  GroupSummary,
  HistoryDay,
  Member,
  NewGroup,
  Profile,
  PushKeys,
  Settings,
} from './types';

const ME = 'me';
const KEY = 'chavales:mock';
const VERSION = 6;

interface MockUser {
  id: string;
  username: string;
  photo?: string | null;
  color: number;
}
interface MockAttempt {
  id: string;
  userId: string;
  practice: boolean;
  startedAt: number;
  points: number | null;
}
interface MockGroup {
  id: string;
  code: string;
  name: string;
  color: number;
  photo: string | null;
  mode: GameMode;
  fixedGame: string | null;
  gameId: string;
  changeHour: ChangeHour;
  day: number;
  seed: number;
  streak: number;
  members: { userId: string; gems: number; joinedAt: number }[];
  attempts: MockAttempt[];
  messages: ChatMessage[];
  history: HistoryDay[]; // días cerrados, el más reciente primero
  createdBy: string; // administrador
  bans: string[];
}
interface MockState {
  version: number;
  registered: boolean;
  users: MockUser[];
  groups: MockGroup[];
  nextMessageId: number;
  settings: Settings;
  pushes: PushKeys[];
}

// ---------- Fechas de juego ----------

/** Fecha de juego de hoy (AAAA-MM-DD) para una hora de cambio, en hora de España */
function gameDate(changeHour: number, offsetDays = 0): string {
  const wall = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Madrid' }));
  wall.setHours(wall.getHours() - changeHour);
  const d = new Date(Date.UTC(wall.getFullYear(), wall.getMonth(), wall.getDate() + offsetDays));
  return d.toISOString().slice(0, 10);
}

/** Puntuación creíble para inventar partidas */
function samplePoints(gameId: string): number {
  const meta = gameMeta(gameId);
  if (gameId === 'toques') return 15 + Math.floor(Math.random() * 45);
  if (gameId === 'reflejos') return 200 + Math.floor(Math.random() * 250);
  const span = meta.score.max - meta.score.min;
  return meta.score.min + Math.floor((Math.random() * span) / 4);
}

function fakeHistory(today: number, changeHour: number, fixedGame: string | null, players: string[]): HistoryDay[] {
  const days: HistoryDay[] = [];
  let prev: string | null = null;
  for (let day = Math.max(1, today - 20); day < today; day++) {
    const options = GAMES.map((x) => x.id).filter((id) => id !== prev);
    const gameId = fixedGame ?? options[Math.floor(Math.random() * options.length)] ?? GAMES[0].id;
    prev = gameId;
    const rows: AttemptRow[] = [];
    for (const userId of players) {
      if (Math.random() > (userId === ME ? 0.85 : 0.7)) continue;
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) rows.push({ userId, practice: false, points: samplePoints(gameId) });
    }
    days.unshift({
      date: gameDate(changeHour, day - today),
      day,
      gameId,
      results: dayScores(rows, gameMeta(gameId).score.better === 'lower'),
    });
  }
  return days;
}

// ---------- Datos de prueba ----------

function seedState(): MockState {
  const t = Date.now();
  let msg = 1;
  const m = (userId: string, body: string, minsAgo: number): ChatMessage => ({
    id: msg++,
    userId,
    body,
    deleted: false,
    createdAt: new Date(t - minsAgo * 60_000).toISOString(),
  });
  // Charla antigua para probar "ver mensajes anteriores"
  const oldChat = (who: string[]) =>
    Array.from({ length: 55 }, (_, i) =>
      m(who[i % who.length], ['jajaja', 'mañana os gano', 'qué lag', 'otra vez tú?', 'ni de broma', 'buena'][i % 6], 60 * 24 * 3 - i * 30),
    );
  const att = (userId: string, points: number | null, practice = false): MockAttempt => ({
    id: crypto.randomUUID(),
    userId,
    practice,
    startedAt: t - 3_600_000,
    points,
  });
  const members = (gems: Record<string, number>) =>
    Object.entries(gems).map(([userId, g], i) => ({ userId, gems: g, joinedAt: t - (100 - i) * 86_400_000 }));
  const seed = () => Math.floor(Math.random() * 2_147_483_647);

  return {
    version: VERSION,
    registered: false,
    nextMessageId: 1000,
    settings: { notifyNewGame: true, notifyOvertaken: true },
    pushes: [],
    users: [
      { id: ME, username: 'tú', color: 0 },
      { id: 'al', username: 'Alcoholibri', color: 1 },
      { id: 'jv', username: 'Javi', color: 2 },
      { id: 're', username: 'Recio', color: 3 },
      { id: 'co', username: 'Cositas', color: 4 },
      { id: 'mr', username: 'Marta', color: 5 },
      { id: 'lu', username: 'Lucía', color: 6 },
      { id: 'pe', username: 'Pepe', color: 1 },
      { id: 'na', username: 'Nacho', color: 2 },
      { id: 'da', username: 'Dani', color: 3 },
    ],
    groups: [
      {
        id: 'pueblo',
        code: 'PUEB42',
        name: 'los del pueblo',
        color: 2,
        photo: null,
        mode: 'fixed',
        fixedGame: 'toques',
        gameId: 'toques',
        changeHour: 8,
        day: 32,
        seed: seed(),
        streak: 194,
        members: members({ me: 512, mr: 600, lu: 540, pe: 300, jv: 200, da: 150 }),
        attempts: [
          att('mr', 54),
          att('lu', 30),
          att('lu', 48),
          att(ME, 20),
          att(ME, 41),
          att(ME, 35),
          att(ME, 44, true),
          att('pe', 22),
        ],
        messages: [m('mr', 'hoy 54, quién da más', 90), m('pe', 'el círculo se mueve demasiado rápido', 45)],
        history: fakeHistory(32, 8, 'toques', [ME, 'mr', 'lu', 'pe', 'jv', 'da']),
        createdBy: 'mr',
        bans: [],
      },
      {
        id: 'pizza',
        code: 'PIZZA7',
        name: 'equipo pizza',
        color: 1,
        photo: null,
        mode: 'random',
        fixedGame: null,
        gameId: 'toques',
        changeHour: 0,
        day: 6,
        seed: seed(),
        streak: 40,
        members: members({ me: 120, na: 90, da: 80, re: 60 }),
        attempts: [],
        messages: [],
        history: fakeHistory(6, 0, null, [ME, 'na', 'da', 're']),
        createdBy: ME, // aquí eres el administrador: puedes echar gente
        bans: ['pe'],
      },
      {
        id: 'clase',
        code: 'CLASE2',
        name: 'clase 2ºB',
        color: 0,
        photo: null,
        mode: 'random',
        fixedGame: null,
        gameId: 'reflejos',
        changeHour: 16,
        day: 14,
        seed: seed(),
        streak: 182,
        members: members({ al: 450, jv: 420, re: 400, co: 380, me: 367, mr: 300, lu: 250, pe: 200, na: 100 }),
        attempts: [
          att('al', 260),
          att('al', 231),
          att('jv', 245),
          att('re', 330),
          att('re', 310),
          att('co', 352),
          att('co', 380),
        ],
        history: fakeHistory(14, 16, null, ['al', 'jv', 're', 'co', ME, 'mr', 'lu', 'pe', 'na']),
        createdBy: 'al',
        bans: [],
        messages: [...oldChat(['al', 'jv', 're', 'co', 'mr']), m('al', 'Os he reventado otra vez', 120), m('jv', '14 milisegundos, CATORCE', 60), m('re', 'mañana os veo', 10)],
      },
      {
        id: 'futbol',
        code: 'FUTBOL',
        name: 'fútbol los jueves',
        color: 3,
        photo: null,
        mode: 'fixed',
        fixedGame: 'reflejos',
        gameId: 'reflejos',
        changeHour: 0,
        day: 3,
        seed: seed(),
        streak: 3,
        members: members({ jv: 40, co: 50, da: 20 }),
        attempts: [att('co', 280)],
        messages: [m('jv', 'quién se apunta el jueves', 30)],
        history: fakeHistory(3, 0, 'reflejos', ['jv', 'co', 'da']),
        createdBy: 'jv',
        bans: [],
      },
    ],
  };
}

// ---------- Estado ----------

function load(): MockState {
  const params = new URLSearchParams(location.search);
  if (params.has('reset')) {
    localStorage.removeItem(KEY);
    params.delete('reset');
    const q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : '') + location.hash);
  }
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockState;
      if (parsed.version === VERSION) return parsed;
    }
  } catch {
    // datos corruptos: empezamos de cero
  }
  return seedState();
}

let state = load();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // sin espacio (fotos grandes): seguimos en memoria
  }
}

// Otra pestaña ha cambiado los datos: recargamos
window.addEventListener('storage', (e) => {
  if (e.key === KEY) state = load();
});

const FAST = new URLSearchParams(location.search).has('rapido');

async function net(): Promise<void> {
  if (!navigator.onLine) throw new ApiError('offline');
  if (!FAST) await new Promise((r) => setTimeout(r, 120 + Math.random() * 250));
}

// ---------- Utilidades ----------

function user(id: string): MockUser {
  return state.users.find((u) => u.id === id) ?? { id, username: '?', color: 0, photo: null };
}

function requireProfile(): void {
  if (!state.registered) throw new ApiError('no_profile');
}

function memberGroup(id: string): MockGroup {
  const g = state.groups.find((x) => x.id === id);
  if (!g || !g.members.some((m) => m.userId === ME)) throw new ApiError('not_member');
  return g;
}

function lowerIsBetter(gameId: string): boolean {
  return gameMeta(gameId).score.better === 'lower';
}

function membersOf(g: MockGroup): Member[] {
  return rankByGems(
    g.members.map((m) => {
      const u = user(m.userId);
      return { id: u.id, username: u.username, color: u.color, photo: u.photo ?? null, gems: m.gems };
    }),
  );
}

/** Cuándo cambia el juego (hora de España) */
function nextChange(hour: number): string {
  const now = new Date();
  const wall = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Madrid' }));
  const offset = wall.getTime() - now.getTime();
  const target = new Date(wall);
  target.setHours(hour, 0, 0, 0);
  if (target <= wall) target.setDate(target.getDate() + 1);
  return new Date(target.getTime() - offset).toISOString();
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(): string {
  let code = '';
  do {
    code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (state.groups.some((g) => g.code === code));
  return code;
}

function summary(g: MockGroup): GroupSummary {
  const scores = dayScores(g.attempts, lowerIsBetter(g.gameId));
  return {
    id: g.id,
    name: g.name,
    color: g.color,
    photo: g.photo,
    mode: g.mode,
    gameId: g.gameId,
    streak: g.streak + (scores.length > 0 ? 1 : 0),
    members: membersOf(g),
  };
}

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('chavales-mock') : null;

// ---------- API ----------

export const mockApi: Api = {
  async session(): Promise<Profile | null> {
    if (!state.registered) return null;
    const u = user(ME);
    return { id: u.id, username: u.username, color: u.color, photo: u.photo ?? null };
  },

  async register(username) {
    await net();
    const taken = state.users.some((u) => u.id !== ME && u.username.toLowerCase() === username.toLowerCase());
    if (taken) throw new ApiError('username_taken');
    const me = user(ME);
    me.username = username;
    me.color = Math.floor(Math.random() * 7);
    state.registered = true;
    save();
    return { id: me.id, username: me.username, color: me.color, photo: me.photo ?? null };
  },

  async updateProfile(username, color, photo) {
    await net();
    requireProfile();
    const name = username.trim();
    if (state.users.some((u) => u.id !== ME && u.username.toLowerCase() === name.toLowerCase()))
      throw new ApiError('username_taken');
    const me = user(ME);
    me.username = name;
    me.color = color;
    if (photo !== undefined) me.photo = photo;
    save();
    return { id: me.id, username: me.username, color: me.color, photo: me.photo ?? null };
  },

  async settings() {
    await net();
    requireProfile();
    return { ...state.settings };
  },

  async updateSettings(settings) {
    await net();
    requireProfile();
    state.settings = { ...settings };
    save();
  },

  async savePush(keys) {
    await net();
    requireProfile();
    state.pushes = [...state.pushes.filter((p) => p.endpoint !== keys.endpoint), keys];
    save();
  },

  async removePush(endpoint) {
    await net();
    state.pushes = state.pushes.filter((p) => p.endpoint !== endpoint);
    save();
  },

  async deleteAccount() {
    await net();
    // Empezar de cero: es lo que verías tras borrar la cuenta
    localStorage.removeItem(KEY);
    state = seedState();
  },

  async myGroups() {
    await net();
    requireProfile();
    return state.groups.filter((g) => g.members.some((m) => m.userId === ME)).map(summary);
  },

  async groupState(groupId) {
    await net();
    requireProfile();
    const g = memberGroup(groupId);
    const mine = g.attempts.filter((a) => a.userId === ME);
    const scores = dayScores(g.attempts, lowerIsBetter(g.gameId));
    const played = mine.some((a) => !a.practice && a.points !== null);
    const result: GroupState = {
      ...summary(g),
      code: g.code,
      adminId: g.createdBy,
      banned: g.createdBy === ME ? g.bans.map((id) => {
        const u = user(id);
        return { id: u.id, username: u.username, color: u.color, photo: u.photo ?? null };
      }) : [],
      changeHour: g.changeHour,
      day: g.day,
      endsAt: nextChange(g.changeHour),
      attemptsPerDay: ATTEMPTS_PER_DAY,
      me: {
        attemptsUsed: mine.filter((a) => !a.practice).length,
        practiceUsed: mine.some((a) => a.practice),
        played,
      },
      playedBy: scores.map((s) => s.userId),
      results: played ? scores : null,
      lastDay: g.history[0]?.date === gameDate(g.changeHour, -1) ? g.history[0] : null,
    };
    return result;
  },

  async createGroup(input: NewGroup) {
    await net();
    requireProfile();
    if (input.mode === 'fixed' && !GAMES.some((x) => x.id === input.gameId)) throw new ApiError('game_not_found');
    const gameId =
      input.mode === 'fixed' ? (input.gameId as string) : GAMES[Math.floor(Math.random() * GAMES.length)].id;
    const g: MockGroup = {
      id: 'g' + Date.now().toString(36),
      code: newCode(),
      name: input.name.trim(),
      color: input.color,
      photo: input.photo,
      mode: input.mode,
      fixedGame: input.mode === 'fixed' ? gameId : null,
      gameId,
      changeHour: input.changeHour,
      day: 1,
      seed: Math.floor(Math.random() * 2_147_483_647),
      streak: 0,
      members: [{ userId: ME, gems: 0, joinedAt: Date.now() }],
      attempts: [],
      messages: [],
      history: [],
      createdBy: ME,
      bans: [],
    };
    state.groups.push(g);
    save();
    return g.id;
  },

  async preview(code) {
    await net();
    const g = state.groups.find((x) => x.code === code.trim().toUpperCase());
    if (!g) return null;
    const result: GroupPreview = {
      id: g.id,
      code: g.code,
      name: g.name,
      color: g.color,
      photo: g.photo,
      mode: g.mode,
      fixedGame: g.fixedGame,
      changeHour: g.changeHour,
      isMember: g.members.some((m) => m.userId === ME),
      isBanned: g.bans.includes(ME),
      memberCount: g.members.length,
      members: g.members.slice(0, 8).map((m) => {
        const u = user(m.userId);
        return { id: u.id, username: u.username, color: u.color, photo: u.photo ?? null };
      }),
    };
    return result;
  },

  async join(code) {
    await net();
    requireProfile();
    const g = state.groups.find((x) => x.code === code.trim().toUpperCase());
    if (!g) throw new ApiError('group_not_found');
    if (g.members.some((m) => m.userId === ME)) return g.id;
    if (g.bans.includes(ME)) throw new ApiError('banned');
    if (g.members.length >= 50) throw new ApiError('group_full');
    if (state.groups.filter((x) => x.members.some((m) => m.userId === ME)).length >= 30)
      throw new ApiError('too_many_groups');
    if (!g.members.some((m) => m.userId === ME)) {
      g.members.push({ userId: ME, gems: 0, joinedAt: Date.now() });
      save();
    }
    return g.id;
  },

  async leave(groupId) {
    await net();
    const g = memberGroup(groupId);
    g.members = g.members.filter((m) => m.userId !== ME);
    if (g.members.length === 0) state.groups = state.groups.filter((x) => x.id !== g.id);
    else if (g.createdBy === ME) g.createdBy = [...g.members].sort((a, b) => a.joinedAt - b.joinedAt)[0].userId;
    save();
  },

  async kick(groupId, userId) {
    await net();
    const g = memberGroup(groupId);
    if (g.createdBy !== ME) throw new ApiError('not_admin');
    if (userId === ME) throw new ApiError('cannot_kick_self');
    if (!g.members.some((m) => m.userId === userId)) throw new ApiError('not_member');
    g.members = g.members.filter((m) => m.userId !== userId);
    g.attempts = g.attempts.filter((a) => a.userId !== userId);
    if (!g.bans.includes(userId)) g.bans.push(userId);
    save();
  },

  async unban(groupId, userId) {
    await net();
    const g = memberGroup(groupId);
    if (g.createdBy !== ME) throw new ApiError('not_admin');
    g.bans = g.bans.filter((id) => id !== userId);
    save();
  },

  inviteLink(code) {
    return `${location.origin}${location.pathname}#/unirse/${code}`;
  },

  async startAttempt(groupId, practice) {
    await net();
    const g = memberGroup(groupId);
    const mine = g.attempts.filter((a) => a.userId === ME);
    if (mine.filter((a) => !a.practice).length >= ATTEMPTS_PER_DAY) throw new ApiError('no_attempts_left');
    if (practice && mine.some((a) => a.practice)) throw new ApiError('practice_used');
    const a: MockAttempt = { id: crypto.randomUUID(), userId: ME, practice, startedAt: Date.now(), points: null };
    g.attempts.push(a);
    save();
    const result: Attempt = { attemptId: a.id, gameId: g.gameId, seed: g.seed, practice };
    return result;
  },

  async finishAttempt(attemptId, points) {
    await net();
    const g = state.groups.find((x) => x.attempts.some((a) => a.id === attemptId));
    const a = g?.attempts.find((x) => x.id === attemptId);
    if (!g || !a || a.userId !== ME) throw new ApiError('attempt_not_found');
    if (a.points !== null) throw new ApiError('attempt_finished');
    const meta = gameMeta(g.gameId);
    if (Date.now() > a.startedAt + (meta.maxSeconds + 30) * 1000) throw new ApiError('attempt_expired');
    if (!Number.isInteger(points) || points < meta.score.min || points > meta.score.max)
      throw new ApiError('invalid_points');
    a.points = points;
    save();
  },

  async history(groupId, before) {
    await net();
    return memberGroup(groupId)
      .history.filter((d) => !before || d.date < before)
      .slice(0, 10);
  },

  async messages(groupId, beforeId) {
    await net();
    return memberGroup(groupId)
      .messages.filter((m) => beforeId === undefined || m.id < beforeId)
      .slice(-50);
  },

  async sendMessage(groupId, body) {
    await net();
    const text = body.trim();
    if (!text || text.length > 500) throw new ApiError('invalid_message');
    const g = memberGroup(groupId);
    const minuteAgo = new Date(Date.now() - 60_000).toISOString();
    const recent = state.groups.flatMap((x) => x.messages).filter((x) => x.userId === ME && x.createdAt > minuteAgo);
    if (recent.length >= 15) throw new ApiError('too_many_messages');
    const m: ChatMessage = {
      id: state.nextMessageId++,
      userId: ME,
      body: text,
      deleted: false,
      createdAt: new Date().toISOString(),
    };
    g.messages.push(m);
    save();
    channel?.postMessage({ groupId, message: m });
    return m;
  },

  async deleteMessage(id) {
    await net();
    const g = state.groups.find((x) => x.members.some((mb) => mb.userId === ME) && x.messages.some((m) => m.id === id));
    const m = g?.messages.find((x) => x.id === id);
    if (!g || !m || m.userId !== ME || m.deleted) throw new ApiError('message_not_found');
    m.deleted = true;
    m.body = '';
    save();
    channel?.postMessage({ groupId: g.id, message: m });
  },

  onMessage(groupId, cb) {
    // En el simulador, "los demás" son otras pestañas abiertas
    const listener = (e: MessageEvent) => {
      if (e.data?.groupId === groupId) cb(e.data.message as ChatMessage);
    };
    channel?.addEventListener('message', listener);
    return () => channel?.removeEventListener('message', listener);
  },
};
