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
