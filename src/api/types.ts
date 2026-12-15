// Forma de los datos que intercambian la app y el servidor.
// Coincide con lo que devuelven las funciones de supabase/migrations (en camelCase).

export type GameMode = 'random' | 'fixed';
export type ChangeHour = 0 | 8 | 16;

export interface Profile {
  id: string;
  username: string;
  color: number;
  /** Foto de perfil (data:image/jpeg, 128 px) o null: entonces se ven sus iniciales */
  photo: string | null;
}

export interface Member {
  id: string;
  username: string;
  color: number;
  photo: string | null;
  gems: number; // acumuladas de días cerrados
  rank: number; // puesto por gemas (empates comparten puesto)
}

export interface DayResult {
  userId: string;
  points: number; // mejor partida del día
  attempts: number; // intentos de verdad usados
  gems: number; // gemas que se llevaría hoy
}

export interface GroupSummary {
  id: string;
  name: string;
  color: number;
  photo: string | null;
  mode: GameMode;
  gameId: string;
  streak: number;
  members: Member[];
}

export interface GroupState extends GroupSummary {
  code: string;
  /** Quien administra el grupo (puede echar gente). null solo un instante si se fue */
  adminId: string | null;
  /** Expulsados: solo llegan si tú eres el administrador */
  banned: Pick<Member, 'id' | 'username' | 'color' | 'photo'>[];
  changeHour: ChangeHour;
  day: number;
  endsAt: string; // ISO
  attemptsPerDay: number;
  me: { attemptsUsed: number; practiceUsed: boolean; played: boolean };
  playedBy: string[];
  /** null si aún no has jugado hoy: el ranking está oculto */
  results: DayResult[] | null;
  /** Cómo quedó ayer (solo si ayer hubo juego y ya está cerrado) */
  lastDay: HistoryDay | null;
}

/** Un día ya cerrado de un grupo */
export interface HistoryDay {
  date: string; // AAAA-MM-DD, fecha de juego
  day: number;
  gameId: string;
  results: DayResult[]; // de mejor a peor
}

export interface Settings {
  notifyNewGame: boolean;
  notifyOvertaken: boolean;
}

export interface PushKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface GroupPreview {
  id: string;
  code: string;
  name: string;
  color: number;
  photo: string | null;
  mode: GameMode;
  fixedGame: string | null;
  changeHour: ChangeHour;
  isMember: boolean;
  /** Te echaron de este grupo: no puedes volver salvo que el administrador te readmita */
  isBanned: boolean;
  memberCount: number;
  members: Pick<Member, 'id' | 'username' | 'color' | 'photo'>[];
}

export interface NewGroup {
  name: string;
  color: number;
  photo: string | null;
  mode: GameMode;
  gameId: string | null; // obligatorio en modo fijo
  changeHour: ChangeHour;
}

export interface Attempt {
  attemptId: string;
  gameId: string;
  seed: number;
  practice: boolean;
}

export interface ChatMessage {
  id: number;
  userId: string;
  body: string; // vacío si está borrado
  deleted: boolean;
  createdAt: string; // ISO
}

export interface Api {
  /** Perfil de la sesión guardada en este móvil, o null si aún no se ha registrado */
  session(): Promise<Profile | null>;
  register(username: string): Promise<Profile>;
  /** photo: undefined la deja como está; null la quita */
  updateProfile(username: string, color: number, photo?: string | null): Promise<Profile>;
  settings(): Promise<Settings>;
  updateSettings(s: Settings): Promise<void>;
  savePush(keys: PushKeys): Promise<void>;
  removePush(endpoint: string): Promise<void>;
  /** Borra la cuenta y todo lo suyo. No se puede deshacer. */
  deleteAccount(): Promise<void>;

  myGroups(): Promise<GroupSummary[]>;
  groupState(groupId: string): Promise<GroupState>;
  createGroup(input: NewGroup): Promise<string>;
  preview(code: string): Promise<GroupPreview | null>;
  join(code: string): Promise<string>;
  leave(groupId: string): Promise<void>;
  /** Solo el administrador */
  kick(groupId: string, userId: string): Promise<void>;
  unban(groupId: string, userId: string): Promise<void>;
  inviteLink(code: string): string;

  startAttempt(groupId: string, practice: boolean): Promise<Attempt>;
  finishAttempt(attemptId: string, points: number): Promise<void>;
  /** Días cerrados, del más reciente al más antiguo. before: fecha (AAAA-MM-DD) para la página siguiente */
  history(groupId: string, before?: string): Promise<HistoryDay[]>;

  /** Los últimos 50 mensajes, o los 50 anteriores a beforeId; de más antiguo a más nuevo */
  messages(groupId: string, beforeId?: number): Promise<ChatMessage[]>;
  sendMessage(groupId: string, body: string): Promise<ChatMessage>;
  deleteMessage(id: number): Promise<void>;
  /** Avisa de mensajes nuevos o borrados. Devuelve una función para dejar de escuchar. */
  onMessage(groupId: string, cb: (m: ChatMessage) => void): () => void;
}
