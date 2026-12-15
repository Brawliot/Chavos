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
