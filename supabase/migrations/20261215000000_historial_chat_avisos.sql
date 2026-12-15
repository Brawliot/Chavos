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
