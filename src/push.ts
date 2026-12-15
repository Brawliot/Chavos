// Avisos del móvil (Web Push).
// El servidor guarda la suscripción y la función send-push manda los avisos.
// Sin VITE_VAPID_PUBLIC_KEY (simulador) solo se pide el permiso: no hay servidor que los envíe.

import { api } from './api';
import { serviceWorkerUrl } from './update';

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

/**
 * ok           se pueden activar
 * install      iPhone/iPad: antes hay que añadir la app a la pantalla de inicio
 * denied       el usuario los bloqueó en el navegador
 * unsupported  este navegador no tiene avisos
 */
export type PushSupport = 'ok' | 'install' | 'denied' | 'unsupported';

export function pushSupport(): PushSupport {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window)) {
    return ios && !standalone ? 'install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}

/** ¿Este móvil tiene los avisos activados? */
export async function pushEnabledHere(): Promise<boolean> {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return false;
  if (!VAPID) return true;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // En desarrollo el service worker no se registra al arrancar: solo para los avisos
  if (!(await navigator.serviceWorker.getRegistration())) {
    await navigator.serviceWorker.register(serviceWorkerUrl());
  }
  return navigator.serviceWorker.ready;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Pide permiso y suscribe este móvil. Devuelve false si el usuario no da permiso. */
export async function enablePush(): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false;
  if (!VAPID) return true;
  const reg = await registration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) }));
  const keys = sub.toJSON().keys!;
  await api.savePush({ endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth });
  return true;
}

/** Deja de recibir avisos en este móvil */
export async function disablePush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api.removePush(sub.endpoint);
  await sub.unsubscribe();
}

/** Muestra un aviso de ejemplo en este móvil (zona de pruebas) */
export async function testNotification(title: string, body: string, url: string): Promise<void> {
  const reg = await registration();
  await reg.showNotification(title, { body, icon: '/icon-192.png', badge: '/icon-192.png', data: { url } });
}
