-- Envío de avisos. Se ejecuta UNA vez en el SQL Editor, DESPUÉS de desplegar la función
-- send-push (supabase/functions/send-push) y de configurar sus secretos.
-- Cambia antes los dos valores entre <>.

create extension if not exists pg_net with schema extensions;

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
