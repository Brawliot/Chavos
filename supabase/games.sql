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
