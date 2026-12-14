-- chavales: administrador del grupo y expulsiones, límites contra abusos y estadísticas de uso

-- =====================================================================
-- Administrador y expulsiones
-- =====================================================================
-- El administrador es groups.created_by: quien creó el grupo.
-- Si se va o borra su cuenta, pasa a ser el miembro más antiguo.

create table public.group_bans (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  banned_by uuid references public.profiles (id) on delete set null,
  banned_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- Tras salir alguien: si el grupo se queda vacío se borra; si se fue el administrador, se pasa el cargo
create function public.after_member_left(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from group_members where group_id = p_group) then
    delete from groups where id = p_group;
    return;
  end if;
  update groups g
  set created_by = (
    select user_id from group_members where group_id = p_group order by joined_at, user_id limit 1
  )
  where g.id = p_group
    and (g.created_by is null
         or not exists (select 1 from group_members m where m.group_id = p_group and m.user_id = g.created_by));
end $$;

create or replace function public.leave_group(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  delete from group_members where group_id = p_group and user_id = v_user;
  if not found then
    raise exception 'not_member';
  end if;
  perform after_member_left(p_group);
end $$;

-- Echar a alguien: solo el administrador. Su partida de hoy deja de contar y no puede volver con el código.
create function public.kick_member(p_group uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  v_today date;
begin
  if not exists (select 1 from groups where id = p_group and created_by = v_user) then
    raise exception 'not_admin';
  end if;
  if p_user = v_user then
    raise exception 'cannot_kick_self';
  end if;
  delete from group_members where group_id = p_group and user_id = p_user;
  if not found then
    raise exception 'not_member';
  end if;
  v_today := ensure_day(p_group);
  delete from attempts where group_id = p_group and game_date = v_today and user_id = p_user;
  insert into group_bans (group_id, user_id, banned_by) values (p_group, p_user, v_user)
  on conflict (group_id, user_id) do update set banned_by = excluded.banned_by, banned_at = now();
end $$;

-- Dejar volver a alguien expulsado (tendrá que entrar otra vez con el código)
create function public.unban_member(p_group uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  if not exists (select 1 from groups where id = p_group and created_by = v_user) then
    raise exception 'not_admin';
  end if;
  delete from group_bans where group_id = p_group and user_id = p_user;
end $$;

-- =====================================================================
-- Límites contra abusos
-- =====================================================================

create table public.rate_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  at timestamptz not null default now()
);
create index rate_events_idx on public.rate_events (user_id, kind, at);

-- Cuenta una acción y falla si se pasa del máximo en la ventana de tiempo
create function public.hit_limit(p_kind text, p_max integer, p_window interval) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
begin
  if (select count(*) from rate_events where user_id = v_user and kind = p_kind and at > now() - p_window) >= p_max then
    raise exception 'too_many_requests';
  end if;
  insert into rate_events (user_id, kind) values (v_user, p_kind);
end $$;

-- Máximo de grupos por persona
create function public.max_groups_per_user() returns integer
language sql immutable as $$ select 30 $$;

create or replace function public.create_group(
  p_name text,
  p_color integer,
  p_photo text,
  p_mode text,
  p_game text,
  p_change_hour integer
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  v_id uuid;
begin
  if p_mode = 'fixed' and not exists (select 1 from games where id = p_game and active) then
    raise exception 'game_not_found';
  end if;
  if (select count(*) from group_members where user_id = v_user) >= max_groups_per_user() then
    raise exception 'too_many_groups';
  end if;
  perform hit_limit('create_group', 10, interval '1 day');
  insert into groups (code, name, color, photo, mode, fixed_game, change_hour, first_day, created_by)
  values (
    new_group_code(), btrim(p_name), p_color, p_photo, p_mode,
    case when p_mode = 'fixed' then p_game end,
    p_change_hour, game_date_at(p_change_hour, app_now()), v_user
  )
  returning id into v_id;
  insert into group_members (group_id, user_id) values (v_id, v_user);
  perform ensure_day(v_id);
  return v_id;
end $$;

create or replace function public.join_group(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  v_id uuid;
begin
  perform hit_limit('join_group', 30, interval '1 hour');
  select id into v_id from groups where code = upper(btrim(p_code));
  if v_id is null then
    raise exception 'group_not_found';
  end if;
  if exists (select 1 from group_members where group_id = v_id and user_id = v_user) then
    return v_id;
  end if;
  if exists (select 1 from group_bans where group_id = v_id and user_id = v_user) then
    raise exception 'banned';
  end if;
  if (select count(*) from group_members where group_id = v_id) >= 50 then
    raise exception 'group_full';
  end if;
  if (select count(*) from group_members where user_id = v_user) >= max_groups_per_user() then
    raise exception 'too_many_groups';
  end if;
  insert into group_members (group_id, user_id) values (v_id, v_user);
  return v_id;
end $$;

-- Igual que antes, con límite para que nadie vaya probando códigos al azar, y avisa si te echaron
create or replace function public.group_preview(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
  g groups;
begin
  perform hit_limit('group_preview', 60, interval '1 hour');
  select * into g from groups where code = upper(btrim(p_code));
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', g.id,
    'code', g.code,
    'name', g.name,
    'color', g.color,
    'photo', g.photo,
    'mode', g.mode,
    'fixed_game', g.fixed_game,
    'change_hour', g.change_hour,
    'is_member', exists (select 1 from group_members where group_id = g.id and user_id = v_user),
    'is_banned', exists (select 1 from group_bans where group_id = g.id and user_id = v_user),
    'member_count', (select count(*) from group_members where group_id = g.id),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'color', p.color) order by m.joined_at)
      from (select * from group_members where group_id = g.id order by joined_at limit 8) m
      join profiles p on p.id = m.user_id
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.update_profile(p_username text, p_color integer) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  perform hit_limit('update_profile', 10, interval '1 hour');
  p_username := btrim(p_username);
  if exists (select 1 from profiles where lower(username) = lower(p_username) and id <> v_user) then
    raise exception 'username_taken';
  end if;
  update profiles set username = p_username, color = p_color where id = v_user;
end $$;

create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
  r record;
begin
  for r in select group_id from group_members where user_id = v_user loop
    delete from group_members where group_id = r.group_id and user_id = v_user;
    perform after_member_left(r.group_id);
  end loop;
  delete from profiles where id = v_user;
  -- Si no hubiera permiso sobre auth.users, la limpieza diaria lo borrará más tarde
  begin
    delete from auth.users where id = v_user;
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- Cambio de día (pg_cron) y, de paso, limpieza: avisos viejos, registros de límites
-- y cuentas anónimas que nunca terminaron el registro
create or replace function public.roll_days() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select g.id from groups g
    where not exists (
      select 1 from group_days d
      where d.group_id = g.id and d.game_date = game_date_at(g.change_hour, app_now())
    )
    or exists (
      select 1 from group_days d
      where d.group_id = g.id and not d.settled
        and game_date_end(g.change_hour, d.game_date) + interval '5 minutes' <= app_now()
    )
  loop
    perform ensure_day(r.id);
    n := n + 1;
  end loop;
  delete from notifications where sent_at < app_now() - interval '7 days';
  delete from rate_events where at < now() - interval '2 days';
  begin
    delete from auth.users u
    where u.is_anonymous
      and u.created_at < now() - interval '1 day'
      and not exists (select 1 from profiles p where p.id = u.id);
  exception when insufficient_privilege or undefined_column then
    null;
  end;
  return n;
end $$;

-- =====================================================================
-- Estado del grupo: ahora con el administrador y los expulsados (solo los ve el administrador)
-- =====================================================================

create or replace function public.group_state(p_group uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  g groups;
  v_today date;
  v_day group_days;
  v_used integer;
  v_practice boolean;
  v_played boolean;
begin
  if not is_member(p_group) then
    raise exception 'not_member';
  end if;
  v_today := ensure_day(p_group);
  perform after_member_left(p_group); -- arregla grupos sin administrador
  select * into g from groups where id = p_group;
  select * into v_day from group_days where group_id = p_group and game_date = v_today;

  select count(*) filter (where not practice),
         coalesce(bool_or(practice), false),
         coalesce(bool_or(not practice and points is not null), false)
    into v_used, v_practice, v_played
  from attempts where group_id = p_group and game_date = v_today and user_id = v_user;

  return jsonb_build_object(
    'id', g.id,
    'code', g.code,
    'name', g.name,
    'color', g.color,
    'photo', g.photo,
    'mode', g.mode,
    'change_hour', g.change_hour,
    'admin_id', g.created_by,
    'day', v_today - g.first_day + 1,
    'game_id', v_day.game_id,
    'ends_at', game_date_end(g.change_hour, v_today),
    'streak', g.streak + case when exists (select 1 from day_scores(p_group, v_today)) then 1 else 0 end,
    'attempts_per_day', attempts_per_day(),
    'me', jsonb_build_object(
      'attempts_used', v_used,
      'practice_used', v_practice,
      'played', v_played
    ),
    'members', (
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'username', p.username, 'color', p.color,
        'gems', m.gems,
        'rank', 1 + (select count(*) from group_members o where o.group_id = p_group and o.gems > m.gems)
      ) order by m.gems desc, m.joined_at)
      from group_members m join profiles p on p.id = m.user_id
      where m.group_id = p_group
    ),
    'banned', case when g.created_by = v_user then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'color', p.color) order by b.banned_at desc)
      from group_bans b join profiles p on p.id = b.user_id
      where b.group_id = p_group
    ), '[]'::jsonb) else '[]'::jsonb end,
    'played_by', coalesce((select jsonb_agg(user_id) from day_scores(p_group, v_today)), '[]'::jsonb),
    'results', case when v_played then coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id, 'points', s.points, 'attempts', s.attempts, 'gems', s.gems
      ))
      from day_scores(p_group, v_today) s
    ), '[]'::jsonb) end,
    'last_day', (
      select day_json(p_group, d.game_date) from group_days d
      where d.group_id = p_group and d.game_date = v_today - 1 and d.settled
    )
  );
end $$;

-- =====================================================================
-- Estadísticas de uso
-- =====================================================================
-- Solo para ti, desde el SQL Editor de Supabase. La app no puede leerlas.
--   select * from estadisticas.resumen;
--   select * from estadisticas.por_dia;
--   select * from estadisticas.juegos;
--   select * from estadisticas.grupos;

create schema estadisticas;
revoke all on schema estadisticas from public, anon, authenticated;

-- Fecha en España de un instante
create function estadisticas.dia(p_at timestamptz) returns date
language sql immutable as $$ select (p_at at time zone 'Europe/Madrid')::date $$;

create view estadisticas.resumen as
select
  (select count(*) from public.profiles) as usuarios,
  (select count(*) from public.profiles where created_at > now() - interval '7 days') as usuarios_nuevos_7d,
  (select count(*) from public.groups) as grupos,
  (select count(distinct user_id) from public.attempts
     where not practice and points is not null and estadisticas.dia(started_at) = estadisticas.dia(now())) as jugadores_hoy,
  (select count(distinct user_id) from public.attempts
     where not practice and points is not null and started_at > now() - interval '7 days') as jugadores_7d,
  (select count(distinct user_id) from public.attempts
     where not practice and points is not null and started_at > now() - interval '30 days') as jugadores_30d,
  (select count(*) from public.attempts where points is not null) as partidas_totales,
  (select count(*) from public.messages where created_at > now() - interval '7 days') as mensajes_7d,
  (select count(*) from public.push_subscriptions) as moviles_con_avisos;

-- Últimos 60 días
create view estadisticas.por_dia as
with dias as (
  select generate_series(estadisticas.dia(now()) - 59, estadisticas.dia(now()), interval '1 day')::date as dia
)
select
  d.dia,
  (select count(*) from public.profiles p where estadisticas.dia(p.created_at) = d.dia) as altas,
  (select count(distinct a.user_id) from public.attempts a
     where not a.practice and a.points is not null and estadisticas.dia(a.started_at) = d.dia) as jugadores,
  (select count(*) from public.attempts a where a.points is not null and estadisticas.dia(a.started_at) = d.dia) as partidas,
  (select count(distinct a.group_id) from public.attempts a
     where a.points is not null and estadisticas.dia(a.started_at) = d.dia) as grupos_activos,
  (select count(*) from public.messages m where estadisticas.dia(m.created_at) = d.dia) as mensajes
from dias d
order by d.dia desc;

-- Qué juegos gustan: cuánto se juegan cuando tocan
create view estadisticas.juegos as
with dias as (
  select d.game_id, d.group_id, d.game_date,
    (select count(distinct a.user_id) from public.attempts a
       where a.group_id = d.group_id and a.game_date = d.game_date and not a.practice and a.points is not null) as jugadores,
    (select count(*) from public.attempts a
       where a.group_id = d.group_id and a.game_date = d.game_date and not a.practice and a.points is not null) as partidas
  from public.group_days d
)
select
  g.id as juego,
  g.name as nombre,
  g.active as activo,
  count(x.game_date) as dias_que_toco,
  coalesce(sum(x.partidas), 0) as partidas,
  (select count(distinct a.user_id) from public.attempts a
     join public.group_days d2 on d2.group_id = a.group_id and d2.game_date = a.game_date
     where d2.game_id = g.id and not a.practice and a.points is not null) as jugadores_distintos,
  round(avg(x.jugadores), 2) as jugadores_por_dia_y_grupo,
  round(100.0 * count(*) filter (where x.jugadores > 0) / nullif(count(x.game_date), 0), 1) as pct_dias_con_partidas
from public.games g
left join dias x on x.game_id = g.id
group by g.id, g.name, g.active
order by partidas desc;

create view estadisticas.grupos as
select
  count(*) as grupos,
  round(avg(n), 1) as miembros_media,
  max(n) as miembros_max,
  round(avg(streak), 1) as racha_media,
  max(streak) as racha_max,
  count(*) filter (where activo) as activos_7d
from (
  select g.streak,
         (select count(*) from public.group_members m where m.group_id = g.id) as n,
         exists (select 1 from public.attempts a where a.group_id = g.id and a.started_at > now() - interval '7 days') as activo
  from public.groups g
) x;

revoke all on all tables in schema estadisticas from public, anon, authenticated;

-- =====================================================================
-- Permisos
-- =====================================================================

alter table public.group_bans enable row level security;
alter table public.rate_events enable row level security;
revoke all on public.group_bans, public.rate_events from anon, authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema estadisticas from public, anon, authenticated;
grant execute on function
  public.create_profile(text, text),
  public.my_profile(),
  public.update_profile(text, integer),
  public.update_notifications(boolean, boolean),
  public.delete_account(),
  public.save_push_subscription(text, text, text),
  public.delete_push_subscription(text),
  public.create_group(text, integer, text, text, text, integer),
  public.group_preview(text),
  public.join_group(text),
  public.leave_group(uuid),
  public.kick_member(uuid, uuid),
  public.unban_member(uuid, uuid),
  public.group_state(uuid),
  public.group_history(uuid, date, integer),
  public.my_groups(),
  public.start_attempt(uuid, boolean),
  public.finish_attempt(uuid, integer),
  public.delete_message(bigint),
  public.is_member(uuid)
to authenticated;
