// Prueba la base de datos sin Supabase: carga la migración en un Postgres en memoria (PGlite),
// imita lo mínimo de Supabase (auth.uid(), roles) y simula varios días de juego.
// Uso: npm run test:db

import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const db = new PGlite();
let failures = 0;
let passes = 0;

function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    passes++;
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}`, detail ?? '');
  }
}

// Lo que Supabase ya trae y PGlite no
const SUPABASE_STUB = `
  create schema auth;
  create table auth.users (id uuid primary key, is_anonymous boolean not null default true, created_at timestamptz not null default now());
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create role anon nologin;
  create role authenticated nologin;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create publication supabase_realtime;
`;

// Reloj falso para simular días
const FAKE_CLOCK = `
  create or replace function public.app_now() returns timestamptz language sql stable as
    $$ select coalesce(nullif(current_setting('test.now', true), '')::timestamptz, now()) $$;
`;

const USERS = {
  ana: '00000000-0000-0000-0000-00000000000a',
  bea: '00000000-0000-0000-0000-00000000000b',
  carlos: '00000000-0000-0000-0000-00000000000c',
  dani: '00000000-0000-0000-0000-00000000000d',
};
type Who = keyof typeof USERS;

async function setClock(madridLocal: string): Promise<void> {
  // Hora de España: convertimos con Postgres para respetar el horario de invierno/verano
  const r = await db.query<{ t: string }>(
    `select (($1::timestamp) at time zone 'Europe/Madrid')::text as t`,
    [madridLocal],
  );
  await db.exec(`set test.now = '${r.rows[0].t}'`);
}

// Ejecuta como un usuario con sesión, igual que llegaría desde la app
async function as<T = any>(who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec(`reset role; set test.uid = '${USERS[who]}'; set role authenticated;`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

async function rpc<T = any>(who: Who, fn: string, args: unknown[] = []): Promise<T> {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await as<{ r: T }>(who, `select public.${fn}(${placeholders}) as r`, args);
  return rows[0].r;
}

async function fails(who: Who, fn: string, args: unknown[], expected: string): Promise<boolean> {
  try {
    await rpc(who, fn, args);
    return false;
  } catch (e) {
    return String((e as Error).message).includes(expected);
  }
}

async function main(): Promise<void> {
  await db.exec(SUPABASE_STUB);
  const dir = join(import.meta.dirname, '..', 'supabase', 'migrations');
  for (const file of readdirSync(dir).sort()) {
    await db.exec(readFileSync(join(dir, file), 'utf8'));
  }
  // El catálogo sale de las carpetas de juegos, igual que en producción
  await db.exec(readFileSync(join(dir, '..', 'games.sql'), 'utf8'));
  await db.exec(FAKE_CLOCK);
  for (const id of Object.values(USERS)) await db.query('insert into auth.users values ($1)', [id]);
  console.log('Migración cargada\n');

  console.log('Cuentas');
  await setClock('2026-12-14 10:00');
  check('sin perfil no se puede crear grupo', await fails('ana', 'create_group', ['x', 0, null, 'random', null, 0], 'no_profile'));
  await rpc('ana', 'create_profile', ['ana_g']);
  await rpc('bea', 'create_profile', ['bea']);
  await rpc('carlos', 'create_profile', ['carlos']);
  await rpc('dani', 'create_profile', ['dani']);
  check('nombre repetido (sin importar mayúsculas)', await fails('dani', 'create_profile', ['ANA_G'], 'username_taken'));
  check('nombre con caracteres raros', await fails('dani', 'create_profile', ['a b'], 'check'));

  console.log('\nGrupos');
  const groupId = await rpc<string>('ana', 'create_group', ['los primos', 1, null, 'fixed', 'toques', 8]);
  const code = (await as<{ code: string }>('ana', 'select code from groups where id = $1', [groupId]))[0].code;
  check('código de 6 caracteres', /^[A-Z0-9]{6}$/.test(code), code);
  check('modo decidido exige juego', await fails('ana', 'create_group', ['x y', 0, null, 'fixed', null, 0], 'game_not_found'));
  const preview = await rpc<any>('dani', 'group_preview', [code.toLowerCase()]);
  check('vista previa sin ser miembro', preview?.name === 'los primos' && preview.is_member === false && preview.member_count === 1);
  check('código inexistente', (await rpc('dani', 'group_preview', ['ZZZZZZ'])) === null);
  await rpc('bea', 'join_group', [code]);
  await rpc('carlos', 'join_group', [code]);
  await rpc('carlos', 'join_group', [code]); // dos veces no duplica
  check('no miembro no ve el estado', await fails('dani', 'group_state', [groupId], 'not_member'));

  let s = await rpc<any>('ana', 'group_state', [groupId]);
  check('día 1 con toques', s.day === 1 && s.game_id === 'toques', s);
  check('3 miembros', s.members.length === 3);
  check('termina mañana a las 08:00', new Date(s.ends_at).toISOString() === '2026-12-15T07:00:00.000Z', s.ends_at);

  console.log('\nIntentos');
  const a1 = await rpc<any>('ana', 'start_attempt', [groupId, false]);
  check('la partida trae la semilla del día', Number.isInteger(a1.seed), a1);
  const seedB = await rpc<any>('bea', 'start_attempt', [groupId, true]);
  check('misma semilla para todo el grupo', seedB.seed === a1.seed);
  await rpc('ana', 'finish_attempt', [a1.attempt_id, 40]);
  check('no se puede terminar dos veces', await fails('ana', 'finish_attempt', [a1.attempt_id, 99], 'attempt_finished'));
  const a2 = await rpc<any>('ana', 'start_attempt', [groupId, false]);
  check('otro no puede terminar tu partida', await fails('bea', 'finish_attempt', [a2.attempt_id, 10], 'attempt_not_found'));
  check('puntos por encima del máximo', await fails('ana', 'finish_attempt', [a2.attempt_id, 5000], 'invalid_points'));
  await rpc('ana', 'finish_attempt', [a2.attempt_id, 55]);
  const a3 = await rpc<any>('ana', 'start_attempt', [groupId, false]); // se abandona: cuenta igual
  check('cuarto intento bloqueado', await fails('ana', 'start_attempt', [groupId, false], 'no_attempts_left'));
  check('sin intentos tampoco hay prueba', await fails('ana', 'start_attempt', [groupId, true], 'no_attempts_left'));

  check('prueba solo una vez', await fails('bea', 'start_attempt', [groupId, true], 'practice_used'));
  await rpc('bea', 'finish_attempt', [seedB.attempt_id, 199]);
  s = await rpc<any>('bea', 'group_state', [groupId]);
  check('la prueba no cuenta como jugar', s.me.played === false && s.me.practice_used === true && s.me.attempts_used === 0, s.me);
  check('ranking oculto antes de jugar', s.results === null && s.played_by.length === 1, s);

  const b1 = await rpc<any>('bea', 'start_attempt', [groupId, false]);
  await setClock('2026-12-14 10:20');
  check('partida caducada', await fails('bea', 'finish_attempt', [b1.attempt_id, 30], 'attempt_expired'));
  const b2 = await rpc<any>('bea', 'start_attempt', [groupId, false]);
  await rpc('bea', 'finish_attempt', [b2.attempt_id, 30]);
  s = await rpc<any>('bea', 'group_state', [groupId]);
  check('ranking visible tras jugar', Array.isArray(s.results) && s.results.length === 2, s.results);
  const ana = s.results.find((r: any) => r.user_id === USERS.ana);
  check('cuenta la mejor partida y todos los intentos', ana.points === 55 && ana.attempts === 3, ana);
  check('gemas de hoy: 1º 20, 2º 10', ana.gems === 20 && s.results.find((r: any) => r.user_id === USERS.bea).gems === 10);
  check('racha cuenta hoy si alguien jugó', s.streak === 1, s.streak);

  console.log('\nPermisos');
  const myAttempts = await as('bea', 'select * from attempts');
  check('solo ves tus intentos', myAttempts.length === 3 && myAttempts.every((r: any) => r.user_id === USERS.bea));
  const cols = await db.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles'");
  const loose = await db.query("select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'estadisticas') and p.proname <> 'app_now' and p.proconfig is null and p.prolang <> (select oid from pg_language where lanname = 'internal')");
  check('todas las funciones tienen search_path fijo', loose.rows.length === 0, loose.rows.map((r: any) => r.proname));
  check('no se guarda ningún teléfono', !cols.rows.some((c: any) => /phone|tel/.test(c.column_name)), cols.rows);
  check('perfiles visibles: los de tus grupos', (await as('dani', 'select id from profiles')).length === 1);
  check('no miembro no ve el grupo', (await as('dani', 'select * from groups')).length === 0);
  let directWrite = false;
  try {
    await as('ana', `update group_members set gems = 9999`);
    directWrite = true;
  } catch {
    // denegado
  }
  check('no se pueden tocar las gemas a mano', !directWrite);
  await as('bea', 'insert into messages (group_id, user_id, body) values ($1, $2, $3)', [groupId, USERS.bea, 'hola']);
  let foreignMsg = false;
  try {
    await as('dani', 'insert into messages (group_id, user_id, body) values ($1, $2, $3)', [groupId, USERS.dani, 'eh']);
    foreignMsg = true;
  } catch {
    // denegado
  }
  check('solo los miembros escriben en el chat', !foreignMsg);
  let impersonate = false;
  try {
    await as('bea', 'insert into messages (group_id, user_id, body) values ($1, $2, $3)', [groupId, USERS.ana, 'soy ana']);
    impersonate = true;
  } catch {
    // denegado
  }
  check('no se puede escribir en nombre de otro', !impersonate);
  check('funciones internas no accesibles', await fails('ana', 'settle_day', [groupId, '2026-12-14'], 'permission denied'));

  console.log('\nCambio de día');
  await setClock('2026-12-15 08:02'); // dentro del margen de 5 min
  s = await rpc<any>('carlos', 'group_state', [groupId]);
  check('a las 08:02 ya es el día 2', s.day === 2, s.day);
  let gems = Object.fromEntries(s.members.map((m: any) => [m.username, m.gems]));
  check('el día 1 aún no se cierra dentro del margen', gems.ana_g === 0, gems);
  await setClock('2026-12-15 08:06');
  s = await rpc<any>('carlos', 'group_state', [groupId]);
  gems = Object.fromEntries(s.members.map((m: any) => [m.username, m.gems]));
  check('gemas del día 1 repartidas', gems.ana_g === 20 && gems.bea === 10 && gems.carlos === 0, gems);
  check('puesto por gemas', s.members[0].username === 'ana_g' && s.members[0].rank === 1 && s.members[2].rank === 3, s.members);
  check('racha 1 tras cerrar el día', s.streak === 1, s.streak);
  check('nadie ha jugado aún el día 2', s.played_by.length === 0 && s.me.attempts_used === 0);
  check('no se puede terminar una partida de ayer', await fails('ana', 'finish_attempt', [a3.attempt_id, 10], 'day_over'));

  // Día 2: solo juega Carlos y empata consigo mismo; día 3 nadie
  const c1 = await rpc<any>('carlos', 'start_attempt', [groupId, false]);
  await rpc('carlos', 'finish_attempt', [c1.attempt_id, 12]);
  await setClock('2026-12-17 09:00'); // día 4: el día 3 no lo abrió nadie
  s = await rpc<any>('ana', 'group_state', [groupId]);
  gems = Object.fromEntries(s.members.map((m: any) => [m.username, m.gems]));
  check('día 4', s.day === 4, s.day);
  check('jugar solo da 10 gemas', gems.carlos === 10, gems);
  check('racha rota tras un día sin jugar', s.streak === 0, s.streak);

  console.log('\nEmpates');
  for (const who of ['ana', 'bea', 'carlos'] as Who[]) {
    const t = await rpc<any>(who, 'start_attempt', [groupId, false]);
    await rpc(who, 'finish_attempt', [t.attempt_id, who === 'carlos' ? 5 : 50]);
  }
  s = await rpc<any>('ana', 'group_state', [groupId]);
  const byName = (id: string) => s.results.find((r: any) => r.user_id === id).gems;
  check('empatados no se superan: 20, 20, 10', byName(USERS.ana) === 20 && byName(USERS.bea) === 20 && byName(USERS.carlos) === 10, s.results);

  console.log('\nHoras de cambio y modo al azar');
  const night = await rpc<string>('dani', 'create_group', ['noche', 0, null, 'random', null, 0]);
  const evening = await rpc<string>('dani', 'create_group', ['tarde', 2, null, 'random', null, 16]);
  await setClock('2026-12-17 15:59');
  const before = await rpc<any>('dani', 'group_state', [evening]);
  await setClock('2026-12-17 16:00');
  const after = await rpc<any>('dani', 'group_state', [evening]);
  check('grupo de tarde cambia a las 16:00', after.day === before.day + 1, [before.day, after.day]);
  check('fin del día de tarde a las 16:00 del día siguiente', new Date(after.ends_at).toISOString() === '2026-12-18T15:00:00.000Z', after.ends_at);
  const games: string[] = [];
  for (let d = 18; d <= 27; d++) {
    await setClock(`2026-12-${d} 00:30`);
    games.push((await rpc<any>('dani', 'group_state', [night])).game_id);
  }
  check('al azar no repite el día anterior', games.every((g, i) => i === 0 || g !== games[i - 1]), games);
  check('al azar sale más de un juego', new Set(games).size > 1, games);

  const list = await rpc<any[]>('ana', 'my_groups');
  console.log('\nMenos es mejor (tiempo)');
  await setClock('2026-12-28 10:00');
  const fast = await rpc<string>('ana', 'create_group', ['velocidad', 4, null, 'fixed', 'reflejos', 0]);
  const fastCode = (await as<{ code: string }>('ana', 'select code from groups where id = $1', [fast]))[0].code;
  await rpc('bea', 'join_group', [fastCode]);
  await rpc('carlos', 'join_group', [fastCode]);
  const r1 = await rpc<any>('ana', 'start_attempt', [fast, false]);
  check('por debajo del mínimo se rechaza', await fails('ana', 'finish_attempt', [r1.attempt_id, 10], 'invalid_points'));
  await rpc('ana', 'finish_attempt', [r1.attempt_id, 400]);
  const r2 = await rpc<any>('ana', 'start_attempt', [fast, false]);
  await rpc('ana', 'finish_attempt', [r2.attempt_id, 250]);
  for (const [who, ms] of [['bea', 300], ['carlos', 500]] as [Who, number][]) {
    const t2 = await rpc<any>(who, 'start_attempt', [fast, false]);
    await rpc(who, 'finish_attempt', [t2.attempt_id, ms]);
  }
  s = await rpc<any>('ana', 'group_state', [fast]);
  check('cuenta el mejor tiempo (el menor)', s.results[0].user_id === USERS.ana && s.results[0].points === 250, s.results);
  check('orden de menos a más tiempo', s.results.map((r: any) => r.points).join() === '250,300,500', s.results);
  check('gemas: el más rápido gana 30', s.results.map((r: any) => r.gems).join() === '30,20,10', s.results);
  await setClock('2026-12-29 00:10');
  s = await rpc<any>('carlos', 'group_state', [fast]);
  gems = Object.fromEntries(s.members.map((m: any) => [m.username, m.gems]));
  check('gemas repartidas al cerrar el día', gems.ana_g === 30 && gems.bea === 20 && gems.carlos === 10, gems);

  console.log('\nSalir del grupo');
  await rpc('carlos', 'leave_group', [fast]);
  check('ya no eres miembro', await fails('carlos', 'group_state', [fast], 'not_member'));
  check('no puedes salir dos veces', await fails('carlos', 'leave_group', [fast], 'not_member'));
  s = await rpc<any>('ana', 'group_state', [fast]);
  check('los demás siguen', s.members.length === 2);
  await rpc('ana', 'leave_group', [fast]);
  await rpc('bea', 'leave_group', [fast]);
  check('el último en salir borra el grupo', (await db.query('select 1 from groups where id = $1', [fast])).rows.length === 0);

  check('mis grupos', list.length === 1 && list[0].name === 'los primos' && Array.isArray(list[0].members));

  // ------------------------------------------------------------------
  const play = async (who: Who, g: string, points: number) => {
    const t = await rpc<any>(who, 'start_attempt', [g, false]);
    await rpc(who, 'finish_attempt', [t.attempt_id, points]);
  };
  const notes = async (g: string, kind: string, date?: string) =>
    (
      await db.query<{ user_id: string; actor_id: string | null; body: string }>(
        `select user_id, actor_id, body from notifications where group_id = $1 and kind = $2 and ($3::date is null or game_date = $3) order by id`,
        [g, kind, date ?? null],
      )
    ).rows;
  const name = (id: string) => Object.entries(USERS).find(([, v]) => v === id)?.[0];

  console.log('\nHistorial y resumen de ayer');
  await setClock('2027-01-10 12:00');
  const h = await rpc<string>('ana', 'create_group', ['historia', 2, null, 'fixed', 'toques', 0]);
  const hCode = (await as<{ code: string }>('ana', 'select code from groups where id = $1', [h]))[0].code;
  await rpc('bea', 'join_group', [hCode]);
  s = await rpc<any>('ana', 'group_state', [h]);
  check('el primer día no hay resumen de ayer', s.last_day === null, s.last_day);
  check('el primer día no avisa de juego nuevo', (await notes(h, 'new_game')).length === 0);
  await play('ana', h, 30);
  await play('bea', h, 50);
  await setClock('2027-01-11 00:10');
  s = await rpc<any>('ana', 'group_state', [h]);
  check(
    'resumen de ayer con el ganador y las gemas',
    s.last_day?.day === 1 && s.last_day.game_id === 'toques' && s.last_day.results[0].user_id === USERS.bea &&
      s.last_day.results.map((r: any) => r.gems).join() === '20,10',
    s.last_day,
  );
  check('aviso de juego nuevo a los dos', (await notes(h, 'new_game', '2027-01-11')).length === 2);
  await setClock('2027-01-12 00:10');
  s = await rpc<any>('ana', 'group_state', [h]);
  check('ayer nadie jugó: resumen sin resultados', s.last_day?.day === 2 && s.last_day.results.length === 0, s.last_day);
  let hist = await rpc<any[]>('ana', 'group_history', [h, null, 10]);
  check('historial del más reciente al más antiguo', hist.map((d) => d.day).join() === '2,1', hist);
  hist = await rpc<any[]>('ana', 'group_history', [h, '2027-01-11', 10]);
  check('historial: página anterior', hist.length === 1 && hist[0].day === 1, hist);
  check('el día en curso no sale en el historial', !(await rpc<any[]>('ana', 'group_history', [h, null, 10])).some((d) => d.day === 3));
  check('historial solo para miembros', await fails('dani', 'group_history', [h, null, 10], 'not_member'));

  console.log('\nAvisos: te han superado');
  await play('bea', h, 40);
  await play('ana', h, 30);
  check('sin superar a nadie no hay aviso', (await notes(h, 'overtaken', '2027-01-12')).length === 0);
  await play('ana', h, 45);
  let ov = await notes(h, 'overtaken', '2027-01-12');
  check(
    'aviso a quien superas',
    ov.length === 1 && ov[0].user_id === USERS.bea && ov[0].actor_id === USERS.ana && ov[0].body.includes('ana_g'),
    ov,
  );
  await play('ana', h, 50);
  check('superarle otra vez el mismo día no repite el aviso', (await notes(h, 'overtaken', '2027-01-12')).length === 1);
  await rpc('bea', 'update_notifications', [true, false]);
  await rpc('dani', 'join_group', [hCode]);
  await play('dani', h, 60);
  ov = await notes(h, 'overtaken', '2027-01-12');
  check('respeta quien no quiere avisos', ov.length === 2 && ov[1].user_id === USERS.ana && ov[1].actor_id === USERS.dani, ov.map((o) => [name(o.user_id), name(o.actor_id!)]));
  const pr = await rpc<any>('carlos', 'my_groups'); // carlos no está en el grupo: no recibe nada
  check('quien no está en el grupo no recibe avisos', Array.isArray(pr) && !ov.some((o) => o.user_id === USERS.carlos));

  console.log('\nCambio de día automático (pg_cron)');
  await setClock('2027-01-13 00:10');
  check('roll_days no es para la app', await fails('ana', 'roll_days', [], 'permission denied'));
  await db.query('select public.roll_days()');
  const rolled = await db.query('select 1 from group_days where group_id = $1 and game_date = $2', [h, '2027-01-13']);
  check('crea el día aunque nadie abra la app', rolled.rows.length === 1);
  check('y avisa a todos los que quieren avisos', (await notes(h, 'new_game', '2027-01-13')).length === 3);
  const settled = await db.query<{ settled: boolean }>('select settled from group_days where group_id = $1 and game_date = $2', [h, '2027-01-12']);
  check('y cierra el día anterior', settled.rows[0]?.settled === true);
  check('las tablas de avisos no se leen desde la app', await as('ana', 'select * from notifications').then(() => false, (e) => String(e.message).includes('permission denied')));

  console.log('\nChat');
  const insertMsg = (who: Who, body: string, extra = '') =>
    as<{ id: number; created_at: string }>(
      who,
      `insert into messages (group_id, user_id, body${extra ? ', created_at' : ''}) values ($1, $2, $3${extra ? `, '${extra}'` : ''}) returning id, created_at::text`,
      [h, USERS[who], body],
    ).then((r) => r[0]);
  const m1 = await insertMsg('ana', 'hola');
  check('no se puede borrar un mensaje de otro', await fails('bea', 'delete_message', [m1.id], 'message_not_found'));
  check(
    'ni borrar directamente',
    await as('ana', 'delete from messages where id = $1', [m1.id]).then(() => false, (e) => String(e.message).includes('permission denied')),
  );
  await rpc('ana', 'delete_message', [m1.id]);
  const gone = (await db.query<any>('select deleted, body from messages where id = $1', [m1.id])).rows[0];
  check('borrar deja "mensaje eliminado" sin texto', gone.deleted === true && gone.body === '', gone);
  const old = await insertMsg('bea', 'del pasado', '2000-01-01');
  check('la fecha la pone el servidor', !old.created_at.startsWith('2000'), old.created_at);
  for (let i = 0; i < 14; i++) await insertMsg('ana', `spam ${i}`);
  check('límite de 15 mensajes por minuto', await insertMsg('ana', 'uno más').then(() => false, (e) => String(e.message).includes('too_many_messages')));

  console.log('\nPerfil y cuenta');
  check('cambiar a un nombre cogido', await fails('dani', 'update_profile', ['ANA_G', 1], 'username_taken'));
  await rpc('dani', 'update_profile', ['dani_2', 5]);
  const prof = await rpc<any>('dani', 'my_profile');
  check('perfil actualizado', prof.username === 'dani_2' && prof.color === 5 && prof.notify_new_game === true, prof);
  const PIC = 'data:image/jpeg;base64,' + 'A'.repeat(100);
  check('foto de grupo demasiado grande', await fails('ana', 'create_group', ['grande', 0, 'data:image/jpeg;base64,' + 'A'.repeat(50000), 'random', null, 0], 'check'));
  check('foto de grupo normal', typeof (await rpc('ana', 'create_group', ['con foto', 0, PIC, 'random', null, 0])) === 'string');
  check('foto que no es imagen', await fails('ana', 'update_photo', ['javascript:alert(1)'], 'check'));
  check('foto demasiado grande', await fails('ana', 'update_photo', ['data:image/jpeg;base64,' + 'A'.repeat(50000)], 'check'));
  await rpc('ana', 'update_photo', [PIC]);
  check('mi perfil trae la foto', (await rpc<any>('ana', 'my_profile')).photo === PIC);
  s = await rpc<any>('bea', 'group_state', [h]);
  check('los demás ven la foto', s.members.find((m: any) => m.id === USERS.ana)?.photo === PIC);
  check('sin foto sale null', s.members.find((m: any) => m.id === USERS.bea)?.photo === null);
  const mine = await rpc<any[]>('bea', 'my_groups');
  check('también en la lista de grupos', mine.some((g: any) => g.members.some((m: any) => m.photo === PIC)));
  await rpc('ana', 'update_photo', [null]);
  check('quitar la foto', (await rpc<any>('ana', 'my_profile')).photo === null);
  check('suscripción con dirección rara', await fails('dani', 'save_push_subscription', ['http://x', 'k', 'a'], 'invalid_subscription'));
  await rpc('dani', 'save_push_subscription', ['https://push.example/abc', 'k', 'a']);
  const solo = await rpc<string>('dani', 'create_group', ['solo dani', 0, null, 'random', null, 0]);
  const shared = await rpc<string>('dani', 'create_group', ['de dani', 0, null, 'random', null, 0]);
  const sharedCode = (await as<{ code: string }>('dani', 'select code from groups where id = $1', [shared]))[0].code;
  await rpc('bea', 'join_group', [sharedCode]);
  await rpc('dani', 'delete_account');
  const exists = async (sql: string, p: unknown[]) => (await db.query(sql, p)).rows.length > 0;
  check('cuenta borrada', !(await exists('select 1 from profiles where id = $1', [USERS.dani])) && !(await exists('select 1 from auth.users where id = $1', [USERS.dani])));
  check('su grupo vacío se borra', !(await exists('select 1 from groups where id = $1', [solo])));
  check('el grupo con más gente sigue, y bea pasa a administrar', await exists('select 1 from groups where id = $1 and created_by = $2', [shared, USERS.bea]));
  check('sus suscripciones se borran', !(await exists('select 1 from push_subscriptions where user_id = $1', [USERS.dani])));
  s = await rpc<any>('ana', 'group_state', [h]);
  check('ya no sale en el grupo', !s.members.some((m: any) => m.id === USERS.dani));

  // ------------------------------------------------------------------
  console.log('\nAdministrador y expulsiones');
  await setClock('2027-01-13 12:00');
  s = await rpc<any>('ana', 'group_state', [h]);
  check('quien crea el grupo lo administra', s.admin_id === USERS.ana, s.admin_id);
  check('los expulsados están vacíos', Array.isArray(s.banned) && s.banned.length === 0);
  await rpc('carlos', 'join_group', [hCode]);
  await play('carlos', h, 70);
  check('solo el administrador puede echar', await fails('bea', 'kick_member', [h, USERS.carlos], 'not_admin'));
  check('no te puedes echar a ti mismo', await fails('ana', 'kick_member', [h, USERS.ana], 'cannot_kick_self'));
  await rpc('ana', 'kick_member', [h, USERS.carlos]);
  check('el expulsado ya no ve el grupo', await fails('carlos', 'group_state', [h], 'not_member'));
  s = await rpc<any>('ana', 'group_state', [h]);
  check('su partida de hoy deja de contar', !s.played_by.includes(USERS.carlos), s.played_by);
  check('el administrador ve a los expulsados', s.banned.length === 1 && s.banned[0].username === 'carlos', s.banned);
  const sb = await rpc<any>('bea', 'group_state', [h]);
  check('los demás no ven la lista de expulsados', sb.banned.length === 0);
  check('no puede volver con el código', await fails('carlos', 'join_group', [hCode], 'banned'));
  check('la vista previa le avisa', (await rpc<any>('carlos', 'group_preview', [hCode])).is_banned === true);
  check('echar a quien no está', await fails('ana', 'kick_member', [h, USERS.carlos], 'not_member'));
  check('solo el administrador readmite', await fails('bea', 'unban_member', [h, USERS.carlos], 'not_admin'));
  await rpc('ana', 'unban_member', [h, USERS.carlos]);
  await rpc('carlos', 'join_group', [hCode]);
  check('readmitido puede volver a entrar', (await rpc<any>('carlos', 'group_state', [h])).members.some((m: any) => m.id === USERS.carlos));
  await rpc('ana', 'leave_group', [h]);
  s = await rpc<any>('bea', 'group_state', [h]);
  check('si el administrador se va, pasa al más antiguo', s.admin_id === USERS.bea, s.admin_id);
  await rpc('bea', 'kick_member', [h, USERS.carlos]);
  check('y el nuevo administrador puede echar', await fails('carlos', 'group_state', [h], 'not_member'));

  console.log('\nLímites contra abusos');
  let created = 0;
  let limited = false;
  for (let i = 0; i < 12; i++) {
    try {
      const gid = await rpc<string>('carlos', 'create_group', [`spam ${i}`, 0, null, 'random', null, 0]);
      created++;
      await rpc('carlos', 'leave_group', [gid]);
    } catch (e) {
      limited = String((e as Error).message).includes('too_many_requests');
      break;
    }
  }
  check('como mucho 10 grupos creados al día', created === 10 && limited, { created, limited });
  let previews = 0;
  try {
    for (let i = 0; i < 70; i++) {
      await rpc('bea', 'group_preview', ['ZZZZZZ']);
      previews++;
    }
  } catch (e) {
    check('probar códigos al azar se corta a las 60 por hora', previews === 60 && String((e as Error).message).includes('too_many_requests'), previews);
  }
  await db.query(`insert into group_members (group_id, user_id)
    select g.id, $1 from groups g where not exists (select 1 from group_members m where m.group_id = g.id and m.user_id = $1) limit 30`, [USERS.ana]);
  const anaGroups = (await db.query<{ n: number }>('select count(*)::int as n from group_members where user_id = $1', [USERS.ana])).rows[0].n;
  check('como mucho 30 grupos por persona', anaGroups < 30 || (await fails('ana', 'create_group', ['uno más', 0, null, 'random', null, 0], 'too_many_groups')), anaGroups);

  console.log('\nLimpieza diaria');
  const ghost = '00000000-0000-0000-0000-0000000000ff';
  await db.query("insert into auth.users (id, created_at) values ($1, now() - interval '2 days')", [ghost]);
  const fresh = '00000000-0000-0000-0000-0000000000fe';
  await db.query('insert into auth.users (id) values ($1)', [fresh]);
  await db.query("insert into rate_events (user_id, kind, at) values ($1, 'x', now() - interval '3 days')", [USERS.bea]);
  await db.query('select public.roll_days()');
  check('borra cuentas anónimas sin registro de hace más de un día', !(await exists('select 1 from auth.users where id = $1', [ghost])));
  check('pero no las recién creadas', await exists('select 1 from auth.users where id = $1', [fresh]));
  check('ni las que tienen perfil', await exists('select 1 from auth.users where id = $1', [USERS.ana]));
  check('borra registros de límites viejos', !(await exists("select 1 from rate_events where kind = 'x'", [])));

  console.log('\nEstadísticas');
  const res = (await db.query<any>('select * from estadisticas.resumen')).rows[0];
  check('resumen', res.usuarios === 3 && Number(res.partidas_totales) > 0, res);
  const juegos = (await db.query<any>('select * from estadisticas.juegos')).rows;
  check('por juego, también los que no han tocado', juegos.length === 2 && Number(juegos.find((j) => j.juego === 'toques').dias_que_toco) > 0 && Number(juegos.find((j) => j.juego === 'reflejos').partidas) === 0, juegos);
  const dias = (await db.query<any>('select * from estadisticas.por_dia')).rows;
  check('últimos 60 días', dias.length === 60, dias.length);
  const grupos = (await db.query<any>('select * from estadisticas.grupos')).rows[0];
  check('grupos', Number(grupos.grupos) > 0, grupos);
  check(
    'la app no puede leer las estadísticas',
    await as('ana', 'select * from estadisticas.resumen').then(() => false, (e) => String(e.message).includes('permission denied')),
  );

  console.log(`\n${passes} bien, ${failures} mal`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
