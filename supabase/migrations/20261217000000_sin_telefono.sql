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
