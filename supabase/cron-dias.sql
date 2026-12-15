-- Cambio de día automático. Se ejecuta UNA vez en el SQL Editor de Supabase.
--
-- Cada 5 minutos: cierra los días que han terminado (reparte gemas y actualiza la racha),
-- crea el juego nuevo de cada grupo a su hora y limpia datos viejos
-- (cuentas anónimas sin registro, avisos enviados, registros de límites).
-- Sin esto, todo eso solo pasa cuando alguien abre el grupo.

create extension if not exists pg_cron with schema pg_catalog;

-- Si ya existía, cron.schedule la sustituye (mismo nombre)
select cron.schedule('chavales-dias', '*/5 * * * *', $$ select public.roll_days() $$);

-- Comprobación: debe salir una fila con "chavales-dias"
select jobid, jobname, schedule, active from cron.job;

-- Para ver las últimas ejecuciones (status = succeeded):
--   select jobname, status, return_message, start_time
--   from cron.job_run_details d join cron.job j using (jobid)
--   order by start_time desc limit 10;
