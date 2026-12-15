-- chavales: fotos de grupo más ligeras.
-- La app las reduce ahora a 168 px (se ven como mucho a 84 px; el doble para pantallas nítidas),
-- unos 5-10 KB en vez de 20-30 KB. Viajan cada vez que se abre el inicio o un grupo.
-- El límite baja para las fotos nuevas; las que ya hubiera (not valid) se quedan como están.

alter table public.groups drop constraint groups_photo_check;
alter table public.groups
  add constraint groups_photo_check
  check (photo is null or (photo like 'data:image/%' and length(photo) <= 40000)) not valid;
