// Servidor real: Supabase. Misma interfaz que el simulado (mock.ts).
// Todo lo que cambia datos pasa por funciones del SQL (rpc), que comprueban las reglas.
// Solo el chat se lee y se escribe directamente en la tabla, protegido por RLS.

import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './errors';
import type { Api, ChatMessage, GroupPreview, GroupState, GroupSummary, HistoryDay, Profile } from './types';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string | undefined;
// Sin claves no se crea (se usa el simulado)
const db = (
  URL && KEY
    ? createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'chavales:sesion' } })
    : null
) as SupabaseClient;

// ---------- Utilidades ----------

/** Errores del SQL (raise exception 'codigo') a ApiError con el mismo código */
function toApiError(e: PostgrestError | Error | { message?: string; code?: string }): ApiError {
  const msg = e.message ?? '';
  if (/^[a-z_]+$/.test(msg)) return new ApiError(msg); // raise exception 'username_taken'
  if (!navigator.onLine || /fetch|network/i.test(msg)) return new ApiError('offline');
  if ('code' in e && e.code === 'anonymous_provider_disabled') return new ApiError('signup_disabled');
  if ('code' in e && e.code === '23514') return new ApiError('invalid_input'); // check constraint
  if ('code' in e && e.code === '42501') return new ApiError('not_member'); // permiso denegado por RLS
  console.error(e);
  return new ApiError('unknown');
}

const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** Las funciones devuelven JSON en snake_case; la app usa camelCase */
function camelize<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => camelize(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [camel(k), camelize(v)])) as T;
  }
  return value as T;
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!navigator.onLine) throw new ApiError('offline');
  const { data, error } = await db.rpc(fn, args);
  if (error) throw toApiError(error);
  return camelize<T>(data);
}

async function userId(): Promise<string | null> {
  const { data } = await db.auth.getSession();
  return data.session?.user.id ?? null;
}

interface MessageRow {
  id: number;
  user_id: string;
  body: string;
  deleted: boolean;
  created_at: string;
}
const MESSAGE_COLUMNS = 'id, user_id, body, deleted, created_at';
const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  userId: r.user_id,
  body: r.body,
  deleted: r.deleted,
  createdAt: r.created_at,
});

interface MyProfile extends Profile {
  notifyNewGame: boolean;
  notifyOvertaken: boolean;
}

// ---------- API ----------

export const supabaseApi: Api = {
  async session() {
    if (!(await userId())) return null;
    try {
      const p = await rpc<MyProfile>('my_profile');
      return { id: p.id, username: p.username, color: p.color, photo: p.photo ?? null };
    } catch (e) {
      // Sesión abierta pero sin perfil (el registro se quedó a medias): toca registrarse
      if (e instanceof ApiError && (e.code === 'no_profile' || e.code === 'not_authenticated')) return null;
      throw e;
    }
  },

  async register(username) {
    if (!navigator.onLine) throw new ApiError('offline');
    // Cada móvil es una cuenta anónima. Si un intento anterior falló, se reutiliza.
    if (!(await userId())) {
      const { error } = await db.auth.signInAnonymously();
      if (error) throw toApiError(error);
    }
    await rpc('create_profile', { p_username: username });
    const p = await rpc<MyProfile>('my_profile');
    return { id: p.id, username: p.username, color: p.color, photo: p.photo ?? null };
  },

  async updateProfile(username, color, photo) {
    await rpc('update_profile', { p_username: username, p_color: color });
    if (photo !== undefined) await rpc('update_photo', { p_photo: photo });
    const p = await rpc<MyProfile>('my_profile');
    return { id: p.id, username: p.username, color: p.color, photo: p.photo ?? null };
  },

  async settings() {
    const p = await rpc<MyProfile>('my_profile');
    return { notifyNewGame: p.notifyNewGame, notifyOvertaken: p.notifyOvertaken };
  },

  async updateSettings(s) {
    await rpc('update_notifications', { p_new_game: s.notifyNewGame, p_overtaken: s.notifyOvertaken });
  },

  async savePush(k) {
    await rpc('save_push_subscription', { p_endpoint: k.endpoint, p_p256dh: k.p256dh, p_auth: k.auth });
  },

  async removePush(endpoint) {
    await rpc('delete_push_subscription', { p_endpoint: endpoint });
  },

  async deleteAccount() {
    await rpc('delete_account');
    await db.auth.signOut({ scope: 'local' }).catch(() => {});
  },

  myGroups: () => rpc<GroupSummary[]>('my_groups'),

  groupState: (groupId) => rpc<GroupState>('group_state', { p_group: groupId }),

  async createGroup(g) {
    return rpc<string>('create_group', {
      p_name: g.name,
      p_color: g.color,
      p_photo: g.photo,
      p_mode: g.mode,
      p_game: g.gameId,
      p_change_hour: g.changeHour,
    });
  },

  preview: (code) => rpc<GroupPreview | null>('group_preview', { p_code: code }),

  join: (code) => rpc<string>('join_group', { p_code: code }),

  async leave(groupId) {
    await rpc('leave_group', { p_group: groupId });
  },

  async kick(groupId, userId) {
    await rpc('kick_member', { p_group: groupId, p_user: userId });
  },

  async unban(groupId, userId) {
    await rpc('unban_member', { p_group: groupId, p_user: userId });
  },

  inviteLink(code) {
    return `${location.origin}${location.pathname}#/unirse/${code}`;
  },

  startAttempt: (groupId, practice) => rpc('start_attempt', { p_group: groupId, p_practice: practice }),

  async finishAttempt(attemptId, points) {
    await rpc('finish_attempt', { p_attempt: attemptId, p_points: points });
  },

  history: (groupId, before) =>
    rpc<HistoryDay[]>('group_history', { p_group: groupId, p_before: before ?? null, p_limit: 10 }),

  async messages(groupId, beforeId) {
    if (!navigator.onLine) throw new ApiError('offline');
    let q = db.from('messages').select(MESSAGE_COLUMNS).eq('group_id', groupId).order('id', { ascending: false }).limit(50);
    if (beforeId !== undefined) q = q.lt('id', beforeId);
    const { data, error } = await q;
    if (error) throw toApiError(error);
    return (data as MessageRow[]).reverse().map(toMessage);
  },

  async sendMessage(groupId, body) {
    const text = body.trim();
    if (!text || text.length > 500) throw new ApiError('invalid_message');
    if (!navigator.onLine) throw new ApiError('offline');
    const uid = await userId();
    const { data, error } = await db
      .from('messages')
      .insert({ group_id: groupId, user_id: uid, body: text })
      .select(MESSAGE_COLUMNS)
      .single();
    if (error) throw toApiError(error);
    return toMessage(data as MessageRow);
  },

  async deleteMessage(id) {
    await rpc('delete_message', { p_id: id });
  },

  onMessage(groupId, cb) {
    const channel = db
      .channel(`chat:${groupId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `group_id=eq.${groupId}` },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') cb(toMessage(payload.new as MessageRow));
        },
      )
      .subscribe();
    return () => void db.removeChannel(channel);
  },
};
