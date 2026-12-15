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
