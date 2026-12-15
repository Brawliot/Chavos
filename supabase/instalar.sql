-- GENERADO con "npm run db:bundle". Instalación completa desde cero, en una base de datos vacía.

begin;

-- >>> migrations/20261214000000_init.sql
-- chavales: esquema inicial
-- Todo lo que cambia datos pasa por funciones (RPC) que comprueban las reglas.
-- Las tablas solo se leen directamente, y solo lo que te toca ver.

-- =====================================================================
-- Tablas
-- =====================================================================

-- Catálogo de juegos. NO se rellena aquí: lo genera "npm run games:sync" en supabase/games.sql
-- a partir de src/games/*/meta.ts, y se aplica después de las migraciones.
create table public.games (
  id text primary key check (id ~ '^[a-z0-9-]{2,30}$'),
  name text not null,
  min_points integer not null default 0 check (min_points >= 0),
  max_points integer not null,
  max_seconds integer not null check (max_seconds > 0), -- duración máxima de una partida
  lower_is_better boolean not null default false, -- true: gana quien hace menos (tiempo, golpes)
  active boolean not null default true,
  check (max_points > min_points)
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (username ~ '^[[:alnum:]_.]{3,20}$'),
  phone text not null check (phone ~ '^\+[0-9]{7,16}$'),
  color smallint not null default 0 check (color between 0 and 6),
  created_at timestamptz not null default now()
);
create unique index profiles_username_key on public.profiles (lower(username));

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  name text not null check (char_length(btrim(name)) between 2 and 30),
  color smallint not null check (color between 0 and 5),
  photo text check (photo is null or (photo like 'data:image/%' and length(photo) <= 200000)),
  mode text not null check (mode in ('random', 'fixed')),
  fixed_game text references public.games (id),
  change_hour smallint not null check (change_hour in (0, 8, 16)), -- hora de España a la que cambia el juego
  first_day date not null, -- fecha de juego del día 1
  streak integer not null default 0, -- días seguidos cerrados con al menos un jugador
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  check ((mode = 'fixed') = (fixed_game is not null))
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  gems integer not null default 0 check (gems >= 0),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id);

-- Un registro por grupo y fecha de juego: qué juego tocó y si ya se repartieron las gemas
create table public.group_days (
  group_id uuid not null references public.groups (id) on delete cascade,
  game_date date not null,
  game_id text not null references public.games (id),
  -- Semilla de la partida: todo el grupo juega el mismo nivel ese día
  seed integer not null default floor(random() * 2147483647)::integer,
  settled boolean not null default false,
  primary key (group_id, game_date)
);

create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  game_date date not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  practice boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  points integer check (points >= 0),
  foreign key (group_id, game_date) references public.group_days (group_id, game_date) on delete cascade
);
create index attempts_day_idx on public.attempts (group_id, game_date);
create unique index attempts_one_practice on public.attempts (group_id, game_date, user_id) where practice;

create table public.messages (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index messages_group_idx on public.messages (group_id, id);

-- =====================================================================
-- Constantes y utilidades
-- =====================================================================

create function public.attempts_per_day() returns integer
language sql immutable as $$ select 3 $$;

-- Hora actual. Las pruebas la sustituyen para simular el paso de los días.
create function public.app_now() returns timestamptz
language sql stable as $$ select now() $$;

-- Fecha de juego en la que cae un instante, según la hora de cambio del grupo
create function public.game_date_at(p_change_hour integer, p_at timestamptz) returns date
language sql immutable as $$
  select ((p_at at time zone 'Europe/Madrid') - make_interval(hours => p_change_hour))::date
$$;

-- Instante en que termina una fecha de juego
create function public.game_date_end(p_change_hour integer, p_date date) returns timestamptz
language sql immutable as $$
  select ((p_date + 1)::timestamp + make_interval(hours => p_change_hour)) at time zone 'Europe/Madrid'
$$;

create function public.is_member(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = p_group and user_id = auth.uid())
$$;

create function public.require_user() returns uuid
language plpgsql stable as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  return auth.uid();
end $$;

create function public.require_profile() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_user uuid := require_user();
begin
  if not exists (select 1 from profiles where id = v_user) then
    raise exception 'no_profile';
  end if;
  return v_user;
end $$;

-- =====================================================================
-- Cierre de días: gemas y racha
-- =====================================================================

-- Mejor puntuación de cada jugador en un día (solo intentos de verdad terminados).
-- "Mejor" depende del juego: más puntos, o menos tiempo/golpes.
-- Gemas: 10 por jugar + 10 por cada amigo al que superas. Los empates no cuentan.
create function public.day_scores(p_group uuid, p_date date)
returns table (user_id uuid, points integer, attempts integer, gems integer)
language sql stable security definer set search_path = public as $$
  with game as (
    select gm.lower_is_better as low
    from group_days d join games gm on gm.id = d.game_id
    where d.group_id = p_group and d.game_date = p_date
  ),
  tries as (
    select a.user_id,
           case when (select low from game) then min(a.points) else max(a.points) end as best,
           count(*)::integer as n
    from attempts a
    where a.group_id = p_group and a.game_date = p_date and not a.practice
    group by a.user_id
  ),
  scored as (
    select * from tries where best is not null
  )
  select s.user_id, s.best, s.n,
         10 + 10 * (
           select count(*) from scored o
           where case when (select low from game) then o.best > s.best else o.best < s.best end
         )::integer
  from scored s
  order by case when (select low from game) then s.best end asc,
           case when (select low from game) then null else s.best end desc
$$;

-- Reparte las gemas de un día y actualiza la racha. Solo una vez por día.
create function public.settle_day(p_group uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_players integer;
begin
  update group_days set settled = true
  where group_id = p_group and game_date = p_date and not settled;
  if not found then
    return;
  end if;

  update group_members m
  set gems = m.gems + d.gems
  from day_scores(p_group, p_date) d
  where m.group_id = p_group and m.user_id = d.user_id;

  select count(*) into v_players from day_scores(p_group, p_date);
  update groups
  set streak = case when v_players > 0 then streak + 1 else 0 end
  where id = p_group;
end $$;

-- Cierra los días pasados y crea el de hoy si no existe. Devuelve la fecha de juego de hoy.
create function public.ensure_day(p_group uuid) returns date
language plpgsql security definer set search_path = public as $$
declare
  g groups;
  v_today date;
  v_last date;
  v_prev_game text;
  v_game text;
  d record;
begin
  select * into g from groups where id = p_group for update;
  if not found then
    raise exception 'group_not_found';
  end if;
  v_today := game_date_at(g.change_hour, app_now());

  -- Días anteriores sin cerrar. Se dejan 5 minutos de margen para enviar la última partida.
  for d in
    select game_date from group_days
    where group_id = p_group and not settled and game_date < v_today
      and game_date_end(g.change_hour, game_date) + interval '5 minutes' <= app_now()
    order by game_date
  loop
    perform settle_day(p_group, d.game_date);
  end loop;

  if exists (select 1 from group_days where group_id = p_group and game_date = v_today) then
    return v_today;
  end if;

  -- Si hubo días sin que nadie abriera el grupo, la racha se rompe
  select max(game_date) into v_last from group_days where group_id = p_group;
  if v_last is not null and v_last < v_today - 1 then
    update groups set streak = 0 where id = p_group;
  end if;

  if g.mode = 'fixed' then
    v_game := g.fixed_game;
  else
    -- Al azar, sin repetir el juego del día anterior si hay más de uno
    select game_id into v_prev_game from group_days
    where group_id = p_group order by game_date desc limit 1;
    select id into v_game from games
    where active and id is distinct from v_prev_game
    order by random() limit 1;
    if v_game is null then
      select id into v_game from games where active order by random() limit 1;
    end if;
  end if;

  insert into group_days (group_id, game_date, game_id) values (p_group, v_today, v_game);
  return v_today;
end $$;

-- =====================================================================
-- RPC: cuenta
-- =====================================================================

create function public.create_profile(p_username text, p_phone text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
begin
  p_username := btrim(p_username);
  if exists (select 1 from profiles where lower(username) = lower(p_username) and id <> v_user) then
    raise exception 'username_taken';
  end if;
  insert into profiles (id, username, phone, color)
  values (v_user, p_username, p_phone, floor(random() * 7)::smallint)
  on conflict (id) do update set username = excluded.username, phone = excluded.phone;
end $$;

-- =====================================================================
-- RPC: grupos
-- =====================================================================

create function public.new_group_code() returns text
language plpgsql volatile set search_path = public as $$
declare
  chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- sin 0/O ni 1/I
  v_code text;
begin
  loop
    select string_agg(substr(chars, 1 + floor(random() * length(chars))::integer, 1), '')
      into v_code from generate_series(1, 6);
    exit when not exists (select 1 from groups where code = v_code);
  end loop;
  return v_code;
end $$;

create function public.create_group(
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

-- Vista previa para el enlace de invitación: no hace falta ser miembro
create function public.group_preview(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
  g groups;
begin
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
    'member_count', (select count(*) from group_members where group_id = g.id),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'color', p.color) order by m.joined_at)
      from (select * from group_members where group_id = g.id order by joined_at limit 8) m
      join profiles p on p.id = m.user_id
    ), '[]'::jsonb)
  );
end $$;

create function public.join_group(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  v_id uuid;
begin
  select id into v_id from groups where code = upper(btrim(p_code));
  if v_id is null then
    raise exception 'group_not_found';
  end if;
  if (select count(*) from group_members where group_id = v_id) >= 50 then
    raise exception 'group_full';
  end if;
  insert into group_members (group_id, user_id) values (v_id, v_user) on conflict do nothing;
  return v_id;
end $$;

-- Salir de un grupo. Si eras el último, el grupo se borra.
create function public.leave_group(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  delete from group_members where group_id = p_group and user_id = v_user;
  if not found then
    raise exception 'not_member';
  end if;
  if not exists (select 1 from group_members where group_id = p_group) then
    delete from groups where id = p_group;
  end if;
end $$;

-- Estado completo de un grupo para la pantalla del grupo.
-- El ranking de hoy solo viene si ya has terminado al menos una partida de verdad.
create function public.group_state(p_group uuid) returns jsonb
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
    'played_by', coalesce((select jsonb_agg(user_id) from day_scores(p_group, v_today)), '[]'::jsonb),
    'results', case when v_played then coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id, 'points', s.points, 'attempts', s.attempts, 'gems', s.gems
      ))
      from day_scores(p_group, v_today) s -- ya viene ordenado de mejor a peor
    ), '[]'::jsonb) end
  );
end $$;

-- Lista de inicio: tus grupos con el juego de hoy, la racha y tu puesto
create function public.my_groups() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  r record;
  v_out jsonb := '[]'::jsonb;
begin
  for r in select group_id from group_members where user_id = v_user order by joined_at loop
    v_out := v_out || jsonb_build_array((
      select jsonb_build_object(
        'id', s->'id', 'name', s->'name', 'color', s->'color', 'photo', s->'photo',
        'mode', s->'mode', 'game_id', s->'game_id', 'streak', s->'streak',
        'members', s->'members'
      )
      from (select group_state(r.group_id) as s) x
    ));
  end loop;
  return v_out;
end $$;

-- =====================================================================
-- RPC: partidas
-- =====================================================================

create function public.start_attempt(p_group uuid, p_practice boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  v_today date;
  v_game text;
  v_seed integer;
  v_used integer;
  v_id uuid;
begin
  if not is_member(p_group) then
    raise exception 'not_member';
  end if;
  v_today := ensure_day(p_group);
  select game_id, seed into v_game, v_seed from group_days where group_id = p_group and game_date = v_today;

  -- Bloquea al jugador en este día para que dos partidas a la vez no se salten el límite
  perform pg_advisory_xact_lock(hashtext(p_group::text || v_user::text || v_today::text));
  select count(*) into v_used from attempts
  where group_id = p_group and game_date = v_today and user_id = v_user and not practice;

  if v_used >= attempts_per_day() then
    raise exception 'no_attempts_left';
  end if;
  if p_practice and exists (
    select 1 from attempts
    where group_id = p_group and game_date = v_today and user_id = v_user and practice
  ) then
    raise exception 'practice_used';
  end if;

  insert into attempts (group_id, game_date, user_id, practice, started_at)
  values (p_group, v_today, v_user, p_practice, app_now())
  returning id into v_id;

  return jsonb_build_object('attempt_id', v_id, 'game_id', v_game, 'seed', v_seed, 'practice', p_practice);
end $$;

-- Guarda la puntuación de una partida empezada. Controles básicos contra trampas:
-- solo tu partida, una vez, a tiempo, y dentro de los límites del juego.
create function public.finish_attempt(p_attempt uuid, p_points integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  a attempts;
  v_game games;
  v_hour integer;
  v_settled boolean;
begin
  select * into a from attempts where id = p_attempt for update;
  if not found or a.user_id <> v_user then
    raise exception 'attempt_not_found';
  end if;
  if a.finished_at is not null then
    raise exception 'attempt_finished';
  end if;

  select gm.* into v_game from games gm
  join group_days d on d.game_id = gm.id
  where d.group_id = a.group_id and d.game_date = a.game_date;
  select change_hour into v_hour from groups where id = a.group_id;
  select settled into v_settled from group_days where group_id = a.group_id and game_date = a.game_date;

  if v_settled or app_now() > game_date_end(v_hour, a.game_date) + interval '5 minutes' then
    raise exception 'day_over';
  end if;
  if app_now() > a.started_at + make_interval(secs => v_game.max_seconds + 30) then
    raise exception 'attempt_expired';
  end if;
  if p_points is null or p_points < v_game.min_points or p_points > v_game.max_points then
    raise exception 'invalid_points';
  end if;

  update attempts set finished_at = app_now(), points = p_points where id = p_attempt;
  return jsonb_build_object('points', p_points, 'practice', a.practice);
end $$;

-- =====================================================================
-- Permisos
-- =====================================================================

alter table public.games enable row level security;
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_days enable row level security;
alter table public.attempts enable row level security;
alter table public.messages enable row level security;

-- Nadie escribe en las tablas directamente salvo los mensajes del chat
revoke all on all tables in schema public from anon, authenticated;
grant select on public.games, public.groups, public.group_members, public.group_days, public.attempts
  to authenticated;
-- El teléfono no se comparte con nadie
grant select (id, username, color, created_at) on public.profiles to authenticated;
grant select, insert on public.messages to authenticated;

create policy games_read on public.games for select to authenticated using (true);

create policy profiles_read on public.profiles for select to authenticated using (
  id = auth.uid()
  or exists (
    select 1 from public.group_members a
    join public.group_members b on b.group_id = a.group_id
    where a.user_id = auth.uid() and b.user_id = profiles.id
  )
);

create policy groups_read on public.groups for select to authenticated using (public.is_member(id));
create policy members_read on public.group_members for select to authenticated using (public.is_member(group_id));
create policy days_read on public.group_days for select to authenticated using (public.is_member(group_id));
-- Los intentos de los demás solo se ven a través de group_state (ranking oculto)
create policy attempts_read on public.attempts for select to authenticated using (user_id = auth.uid());

create policy messages_read on public.messages for select to authenticated using (public.is_member(group_id));
create policy messages_write on public.messages for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(group_id));

-- Funciones: solo las RPC son públicas, y solo con sesión
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.create_profile(text, text),
  public.create_group(text, integer, text, text, text, integer),
  public.group_preview(text),
  public.join_group(text),
  public.leave_group(uuid),
  public.group_state(uuid),
  public.my_groups(),
  public.start_attempt(uuid, boolean),
  public.finish_attempt(uuid, integer),
  public.is_member(uuid)
to authenticated;

-- Chat en tiempo real
alter publication supabase_realtime add table public.messages;


-- >>> migrations/20261215000000_historial_chat_avisos.sql
-- chavales: historial, resumen de ayer, chat (borrar y límite), perfil, borrar cuenta y avisos

-- =====================================================================
-- Tablas
-- =====================================================================

-- Preferencias de avisos
alter table public.profiles
  add column notify_new_game boolean not null default true,
  add column notify_overtaken boolean not null default true;

-- Si se borra la cuenta de quien creó un grupo, el grupo sigue
alter table public.groups alter column created_by drop not null;
alter table public.groups drop constraint groups_created_by_fkey;
alter table public.groups add constraint groups_created_by_fkey
  foreign key (created_by) references public.profiles (id) on delete set null;

-- Mensajes borrados: se quedan como "Mensaje eliminado" sin texto
alter table public.messages add column deleted boolean not null default false;
alter table public.messages drop constraint messages_body_check;
alter table public.messages add constraint messages_body_check
  check (deleted or char_length(btrim(body)) between 1 and 500);
create index messages_user_time_idx on public.messages (user_id, created_at);

-- Suscripciones de avisos (una por navegador o móvil)
create table public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- Avisos pendientes de enviar. Los envía la función send-push (supabase/functions).
create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  game_date date not null,
  kind text not null check (kind in ('new_game', 'overtaken')),
  actor_id uuid references public.profiles (id) on delete cascade, -- quién te ha superado
  title text not null,
  body text not null,
  url text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
-- Como mucho un aviso de cada tipo por persona, grupo, día (y quién te supera)
create unique index notifications_once on public.notifications
  (user_id, group_id, game_date, kind, coalesce(actor_id, '00000000-0000-0000-0000-000000000000'));
create index notifications_pending_idx on public.notifications (id) where sent_at is null;

-- =====================================================================
-- Historial
-- =====================================================================

-- Un día cerrado: qué juego tocó y cómo quedó
create function public.day_json(p_group uuid, p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'date', d.game_date,
    'day', d.game_date - g.first_day + 1,
    'game_id', d.game_id,
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id, 'points', s.points, 'attempts', s.attempts, 'gems', s.gems
      ))
      from day_scores(p_group, d.game_date) s
    ), '[]'::jsonb)
  )
  from group_days d join groups g on g.id = d.group_id
  where d.group_id = p_group and d.game_date = p_date
$$;

-- Días anteriores ya cerrados, del más reciente al más antiguo
create function public.group_history(p_group uuid, p_before date, p_limit integer) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_profile();
  if not is_member(p_group) then
    raise exception 'not_member';
  end if;
  perform ensure_day(p_group);
  return coalesce((
    select jsonb_agg(day_json(p_group, d.game_date) order by d.game_date desc)
    from (
      select game_date from group_days
      where group_id = p_group and settled and (p_before is null or game_date < p_before)
      order by game_date desc
      limit least(greatest(coalesce(p_limit, 10), 1), 30)
    ) d
  ), '[]'::jsonb);
end $$;

-- =====================================================================
-- Avisos
-- =====================================================================

-- Avisa a los miembros de que hay juego nuevo
create function public.notify_new_game(p_group uuid, p_date date) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, group_id, game_date, kind, title, body, url)
  select m.user_id, g.id, p_date, 'new_game', g.name, 'Nuevo juego: ' || gm.name || '. ¡A jugar!', '/#/grupo/' || g.id
  from groups g
  join group_members m on m.group_id = g.id
  join profiles p on p.id = m.user_id and p.notify_new_game
  join group_days d on d.group_id = g.id and d.game_date = p_date
  join games gm on gm.id = d.game_id
  where g.id = p_group
  on conflict do nothing
$$;

-- Cierra días y crea el de hoy en todos los grupos que lo necesiten.
-- Lo llama pg_cron cada pocos minutos (supabase/cron-dias.sql) para que los avisos de juego nuevo
-- salgan a su hora aunque nadie abra la app.
create function public.roll_days() returns integer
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
  return n;
end $$;

-- Igual que en la migración inicial, y además avisa del juego nuevo (salvo el primer día del grupo)
create or replace function public.ensure_day(p_group uuid) returns date
language plpgsql security definer set search_path = public as $$
declare
  g groups;
  v_today date;
  v_last date;
  v_prev_game text;
  v_game text;
  d record;
begin
  select * into g from groups where id = p_group for update;
  if not found then
    raise exception 'group_not_found';
  end if;
  v_today := game_date_at(g.change_hour, app_now());

  for d in
    select game_date from group_days
    where group_id = p_group and not settled and game_date < v_today
      and game_date_end(g.change_hour, game_date) + interval '5 minutes' <= app_now()
    order by game_date
  loop
    perform settle_day(p_group, d.game_date);
  end loop;

  if exists (select 1 from group_days where group_id = p_group and game_date = v_today) then
    return v_today;
  end if;

  select max(game_date) into v_last from group_days where group_id = p_group;
  if v_last is not null and v_last < v_today - 1 then
    update groups set streak = 0 where id = p_group;
  end if;

  if g.mode = 'fixed' then
    v_game := g.fixed_game;
  else
    select game_id into v_prev_game from group_days
    where group_id = p_group order by game_date desc limit 1;
    select id into v_game from games
    where active and id is distinct from v_prev_game
    order by random() limit 1;
    if v_game is null then
      select id into v_game from games where active order by random() limit 1;
    end if;
  end if;

  insert into group_days (group_id, game_date, game_id) values (p_group, v_today, v_game);
  if v_last is not null then
    perform notify_new_game(p_group, v_today);
  end if;
  return v_today;
end $$;

-- Igual que en la migración inicial, y además avisa a quien acabas de superar
create or replace function public.finish_attempt(p_attempt uuid, p_points integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
  a attempts;
  v_game games;
  v_group groups;
  v_settled boolean;
  v_prev integer;
  v_name text;
  o record;
begin
  select * into a from attempts where id = p_attempt for update;
  if not found or a.user_id <> v_user then
    raise exception 'attempt_not_found';
  end if;
  if a.finished_at is not null then
    raise exception 'attempt_finished';
  end if;

  select gm.* into v_game from games gm
  join group_days d on d.game_id = gm.id
  where d.group_id = a.group_id and d.game_date = a.game_date;
  select * into v_group from groups where id = a.group_id;
  select settled into v_settled from group_days where group_id = a.group_id and game_date = a.game_date;

  if v_settled or app_now() > game_date_end(v_group.change_hour, a.game_date) + interval '5 minutes' then
    raise exception 'day_over';
  end if;
  if app_now() > a.started_at + make_interval(secs => v_game.max_seconds + 30) then
    raise exception 'attempt_expired';
  end if;
  if p_points is null or p_points < v_game.min_points or p_points > v_game.max_points then
    raise exception 'invalid_points';
  end if;

  -- Tu mejor marca antes de esta partida
  select case when v_game.lower_is_better then min(points) else max(points) end into v_prev
  from attempts
  where group_id = a.group_id and game_date = a.game_date and user_id = v_user
    and not practice and points is not null;

  update attempts set finished_at = app_now(), points = p_points where id = p_attempt;

  if not a.practice then
    select username into v_name from profiles where id = v_user;
    for o in
      select s.user_id, s.points from day_scores(a.group_id, a.game_date) s
      join profiles p on p.id = s.user_id and p.notify_overtaken
      where s.user_id <> v_user
    loop
      -- Ahora le ganas y antes no
      if (case when v_game.lower_is_better then p_points < o.points else p_points > o.points end)
         and (v_prev is null
              or not (case when v_game.lower_is_better then v_prev < o.points else v_prev > o.points end)) then
        insert into notifications (user_id, group_id, game_date, kind, actor_id, title, body, url)
        values (o.user_id, a.group_id, a.game_date, 'overtaken', v_user, v_group.name,
                v_name || ' te ha superado en ' || v_game.name || '. ¿Revancha?', '/#/grupo/' || a.group_id)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  return jsonb_build_object('points', p_points, 'practice', a.practice);
end $$;

create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then
    raise exception 'invalid_subscription';
  end if;
  insert into push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, v_user, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create function public.delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;

-- =====================================================================
-- Perfil y cuenta
-- =====================================================================

create function public.my_profile() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  return (
    select jsonb_build_object(
      'id', id, 'username', username, 'color', color,
      'notify_new_game', notify_new_game, 'notify_overtaken', notify_overtaken
    )
    from profiles where id = v_user
  );
end $$;

create function public.update_profile(p_username text, p_color integer) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  p_username := btrim(p_username);
  if exists (select 1 from profiles where lower(username) = lower(p_username) and id <> v_user) then
    raise exception 'username_taken';
  end if;
  update profiles set username = p_username, color = p_color where id = v_user;
end $$;

create function public.update_notifications(p_new_game boolean, p_overtaken boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  update profiles set notify_new_game = p_new_game, notify_overtaken = p_overtaken where id = v_user;
end $$;

-- Borra la cuenta y todo lo suyo: perfil, partidas, mensajes y suscripciones.
-- Sale de sus grupos; los que se quedan vacíos se borran.
create function public.delete_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
  r record;
begin
  for r in select group_id from group_members where user_id = v_user loop
    delete from group_members where group_id = r.group_id and user_id = v_user;
    if not exists (select 1 from group_members where group_id = r.group_id) then
      delete from groups where id = r.group_id;
    end if;
  end loop;
  delete from profiles where id = v_user;
  delete from auth.users where id = v_user;
end $$;

-- =====================================================================
-- Chat
-- =====================================================================

-- Al escribir: fecha del servidor y como mucho 15 mensajes por minuto
create function public.messages_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.deleted := false;
  if (select count(*) from messages where user_id = new.user_id and created_at > now() - interval '1 minute') >= 15 then
    raise exception 'too_many_messages';
  end if;
  return new;
end $$;
create trigger messages_before_insert before insert on public.messages
  for each row execute function public.messages_before_insert();

create function public.delete_message(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  update messages set deleted = true, body = '' where id = p_id and user_id = v_user and not deleted;
  if not found then
    raise exception 'message_not_found';
  end if;
end $$;

-- =====================================================================
-- Estado del grupo: ahora con el resumen de ayer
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
    'played_by', coalesce((select jsonb_agg(user_id) from day_scores(p_group, v_today)), '[]'::jsonb),
    'results', case when v_played then coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id, 'points', s.points, 'attempts', s.attempts, 'gems', s.gems
      ))
      from day_scores(p_group, v_today) s
    ), '[]'::jsonb) end,
    -- Resumen de ayer: solo si ayer hubo juego y ya está cerrado
    'last_day', (
      select day_json(p_group, d.game_date) from group_days d
      where d.group_id = p_group and d.game_date = v_today - 1 and d.settled
    )
  );
end $$;

-- =====================================================================
-- Permisos
-- =====================================================================

alter table public.push_subscriptions enable row level security;
alter table public.notifications enable row level security;
-- Sin políticas: solo las funciones y la función de envío (service_role) las tocan
revoke all on public.push_subscriptions, public.notifications from anon, authenticated;

-- Las funciones nuevas nacen ejecutables por todos: se vuelve a cerrar y se abren solo las RPC
revoke execute on all functions in schema public from public, anon, authenticated;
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
  public.group_state(uuid),
  public.group_history(uuid, date, integer),
  public.my_groups(),
  public.start_attempt(uuid, boolean),
  public.finish_attempt(uuid, integer),
  public.delete_message(bigint),
  public.is_member(uuid)
to authenticated;


-- >>> migrations/20261216000000_admin_limites_estadisticas.sql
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


-- >>> migrations/20261217000000_sin_telefono.sql
-- chavales: el registro ya no pide teléfono (no se usaba para nada; minimización de datos, RGPD).
-- Se borra la columna y los teléfonos que hubiera guardados.

drop function public.create_profile(text, text);
alter table public.profiles drop column phone;

create function public.create_profile(p_username text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_user();
begin
  p_username := btrim(p_username);
  if exists (select 1 from profiles where lower(username) = lower(p_username) and id <> v_user) then
    raise exception 'username_taken';
  end if;
  insert into profiles (id, username, color)
  values (v_user, p_username, floor(random() * 7)::smallint)
  on conflict (id) do update set username = excluded.username;
end $$;

revoke execute on function public.create_profile(text) from public, anon;
grant execute on function public.create_profile(text) to authenticated;


-- >>> migrations/20261218000000_search_path.sql
-- chavales: fija el search_path de las funciones auxiliares (aviso "Function Search Path Mutable"
-- del Security Advisor de Supabase). Solo usan funciones del sistema o con esquema escrito,
-- así que con un search_path vacío funcionan igual y nadie puede colarles otra función.

alter function public.attempts_per_day() set search_path = '';
alter function public.max_groups_per_user() set search_path = '';
alter function public.app_now() set search_path = '';
alter function public.game_date_at(integer, timestamptz) set search_path = '';
alter function public.game_date_end(integer, date) set search_path = '';
alter function public.require_user() set search_path = '';
alter function estadisticas.dia(timestamptz) set search_path = '';


-- >>> migrations/20261219000000_foto_perfil.sql
-- chavales: foto de perfil (opcional).
-- La app la recorta en cuadrado y la reduce a 128 px (unos 5 KB), y viaja con los datos de los miembros.

alter table public.profiles
  add column photo text check (photo is null or (photo like 'data:image/%' and length(photo) <= 40000));

-- Poner o quitar la foto (null la quita)
create function public.update_photo(p_photo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  perform hit_limit('update_photo', 20, interval '1 hour');
  update profiles set photo = p_photo where id = v_user;
end $$;

create or replace function public.my_profile() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := require_profile();
begin
  return (
    select jsonb_build_object(
      'id', id, 'username', username, 'color', color, 'photo', photo,
      'notify_new_game', notify_new_game, 'notify_overtaken', notify_overtaken
    )
    from profiles where id = v_user
  );
end $$;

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
      select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'color', p.color, 'photo', p.photo) order by m.joined_at)
      from (select * from group_members where group_id = g.id order by joined_at limit 8) m
      join profiles p on p.id = m.user_id
    ), '[]'::jsonb)
  );
end $$;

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
        'id', p.id, 'username', p.username, 'color', p.color, 'photo', p.photo,
        'gems', m.gems,
        'rank', 1 + (select count(*) from group_members o where o.group_id = p_group and o.gems > m.gems)
      ) order by m.gems desc, m.joined_at)
      from group_members m join profiles p on p.id = m.user_id
      where m.group_id = p_group
    ),
    'banned', case when g.created_by = v_user then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'color', p.color, 'photo', p.photo) order by b.banned_at desc)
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

revoke execute on function public.update_photo(text) from public, anon;
grant execute on function public.update_photo(text) to authenticated;


-- >>> migrations/20261220000000_fotos_ligeras.sql
-- chavales: fotos de grupo más ligeras.
-- La app las reduce ahora a 168 px (se ven como mucho a 84 px; el doble para pantallas nítidas),
-- unos 5-10 KB en vez de 20-30 KB. Viajan cada vez que se abre el inicio o un grupo.
-- El límite baja para las fotos nuevas; las que ya hubiera (not valid) se quedan como están.

alter table public.groups drop constraint groups_photo_check;
alter table public.groups
  add constraint groups_photo_check
  check (photo is null or (photo like 'data:image/%' and length(photo) <= 40000)) not valid;


-- >>> games.sql
-- GENERADO con "npm run games:sync" a partir de src/games/*/meta.ts. No editar a mano.
-- Se aplica después de las migraciones. Se puede ejecutar varias veces.

insert into public.games (id, name, min_points, max_points, max_seconds, lower_is_better, active) values
  ('reflejos', 'Reflejos', 80, 2000, 120, true, true),
  ('toques', 'Toques', 0, 300, 40, false, true)
on conflict (id) do update set
  name = excluded.name,
  min_points = excluded.min_points,
  max_points = excluded.max_points,
  max_seconds = excluded.max_seconds,
  lower_is_better = excluded.lower_is_better,
  active = excluded.active;

-- Los juegos que ya no existen en la app se desactivan (su historial se conserva)
update public.games set active = false
where id not in ('reflejos', 'toques');


commit;
