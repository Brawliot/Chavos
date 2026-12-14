-- Tareas programadas. Se ejecuta UNA vez en el SQL Editor de Supabase, después de las migraciones
-- y de desplegar la función send-push. Cambia antes los dos valores entre <>.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Cada 5 minutos: cierra los días que han terminado (gemas y racha) y crea el juego nuevo.
-- Así el aviso de "juego nuevo" sale a su hora aunque nadie abra la app.
select cron.schedule('chavales-dias', '*/5 * * * *', $$ select public.roll_days() $$);

-- Cada minuto: envía los avisos pendientes
select cron.schedule(
  'chavales-avisos',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://<ID-DEL-PROYECTO>.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Authorization', 'Bearer <PUSH_SECRET>')
  )
  $$
);
