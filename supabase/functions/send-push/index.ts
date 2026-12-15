// Envía los avisos pendientes de la tabla notifications a los móviles suscritos.
// La llama pg_cron cada minuto (supabase/cron-avisos.sql). Se despliega con:
//   supabase functions deploy send-push --no-verify-jwt
// Variables (supabase secrets set ...):
//   PUSH_SECRET          contraseña larga inventada; la misma que en cron-avisos.sql
//   VAPID_PUBLIC_KEY     de "npm run push:keys" (también va en VITE_VAPID_PUBLIC_KEY)
//   VAPID_PRIVATE_KEY    de "npm run push:keys" (solo aquí, nunca en la app)
//   VAPID_SUBJECT        mailto:tu-correo
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY las pone Supabase solo.

import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT')!,
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!,
);
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  if (req.headers.get('authorization') !== `Bearer ${Deno.env.get('PUSH_SECRET')}`) {
    return new Response('no', { status: 401 });
  }

  const { data: pending, error } = await db
    .from('notifications')
    .select('id, user_id, kind, group_id, title, body, url')
    .is('sent_at', null)
    .order('id')
    .limit(300);
  if (error) return new Response(error.message, { status: 500 });
  if (!pending?.length) return Response.json({ sent: 0 });

  // Se marcan antes de enviar: si algo falla a medias, mejor perder un aviso que repetirlo
  await db.from('notifications').update({ sent_at: new Date().toISOString() }).in('id', pending.map((n) => n.id));

  const users = [...new Set(pending.map((n) => n.user_id))];
  const { data: subs } = await db.from('push_subscriptions').select('endpoint, user_id, p256dh, auth').in('user_id', users);

  let sent = 0;
  const dead: string[] = [];
  await Promise.all(
    pending.flatMap((n) =>
      (subs ?? [])
        .filter((s) => s.user_id === n.user_id)
        .map(async (s) => {
          try {
            await webpush.sendNotification(
              { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
              JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: `${n.kind}:${n.group_id}` }),
              { TTL: 60 * 60 * 6 },
            );
            sent++;
          } catch (e) {
            const status = (e as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) dead.push(s.endpoint); // el móvil ya no existe o quitó el permiso
            else console.error(status, (e as Error).message);
          }
        }),
    ),
  );
  if (dead.length) await db.from('push_subscriptions').delete().in('endpoint', dead);

  return Response.json({ sent, dead: dead.length });
});
