// Piezas de interfaz compartidas por todas las pantallas

import { AVATAR_COLORS, GROUP_COLORS } from './constants';
import { errorText } from './api';
import { go } from './router';

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function icon(name: string): string {
  return `<i class="ti ${name}" aria-hidden="true"></i>`;
}

export function initialsOf(name: string): string {
  const parts = name.replace(/[_.\-]+/g, ' ').trim().split(/\s+/);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2);
  return letters.toUpperCase();
}

/** Foto de perfil o, si no tiene, sus iniciales sobre su color */
export function avatar(p: { username: string; color: number; photo?: string | null }, size: number, extra = ''): string {
  const [bg, fg] = AVATAR_COLORS[p.color % AVATAR_COLORS.length];
  const inner = p.photo && p.photo.startsWith('data:image/') ? `<img src="${esc(p.photo)}" alt="" />` : esc(initialsOf(p.username));
  return `<div class="avatar ${extra}" aria-hidden="true" title="${esc(p.username)}" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.8)}px;background:${bg};color:${fg}">${inner}</div>`;
}

/** Recorta una foto en cuadrado y la reduce a size px (JPEG) para que ocupe poco */
export function shrinkPhoto(file: File, size: number, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const c = canvas.getContext('2d')!;
      c.fillStyle = '#fff'; // las PNG transparentes no quedan negras
      c.fillRect(0, 0, size, size);
      c.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('imagen no válida'));
    };
    img.src = url;
  });
}

/** Foto del grupo o, si no tiene, sus iniciales sobre su color */
export function groupBadge(g: { name: string; color: number; photo: string | null }, size: number): string {
  const [bg, fg] = GROUP_COLORS[g.color % GROUP_COLORS.length];
  const inner = g.photo && g.photo.startsWith('data:image/')
    ? `<img src="${esc(g.photo)}" alt="" />`
    : esc(g.name.trim().slice(0, 2).toUpperCase());
  return `<div class="group-badge" aria-hidden="true" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.6)}px;background:${bg};color:${fg}">${inner}</div>`;
}

export function toast(text: string): void {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2300);
}

export function topbar(title: string, backTo: string, backIcon = 'ti-arrow-left'): string {
  return `
    <header class="topbar bar-title">
      <button class="icon-btn" data-back="${esc(backTo)}" aria-label="Volver">${icon(backIcon)}</button>
      <span>${esc(title)}</span>
      <span style="width:38px"></span>
    </header>`;
}

export function bindBack(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-back]').forEach((el) =>
    el.addEventListener('click', () => go(el.dataset.back!)),
  );
}

// ---------- Carga y errores ----------

export type Cleanup = () => void;

export interface ScreenCtx {
  /** false si el usuario ya se ha ido a otra pantalla: no pintes nada */
  alive(): boolean;
  params: URLSearchParams;
}

export function loadingView(): string {
  return `<div class="state-view" aria-busy="true"><div class="spinner" role="progressbar" aria-label="Cargando"></div></div>`;
}

export function errorView(message: string): string {
  return `
    <div class="state-view">
      <i class="ti ti-cloud-off" aria-hidden="true"></i>
      <strong>${esc(message)}</strong>
      <button class="btn btn-primary" data-retry style="width:auto;padding:0 28px">Reintentar</button>
      <button class="link-btn" data-home style="align-self:center;margin:0">Ir al inicio</button>
    </div>`;
}

/**
 * Pinta una pantalla que necesita datos: muestra "cargando", pide los datos
 * y luego llama a render. Si falla, enseña el error con "Reintentar".
 */
export async function withData<T>(
  root: HTMLElement,
  ctx: ScreenCtx,
  fetch: () => Promise<T>,
  render: (data: T) => Cleanup | void,
  shell = '',
): Promise<Cleanup | void> {
  root.innerHTML = shell + loadingView();
  try {
    const data = await fetch();
    if (!ctx.alive()) return;
    return render(data);
  } catch (e) {
    if (!ctx.alive()) return;
    console.error(e);
    root.innerHTML = shell + errorView(errorText(e));
    bindBack(root);
    root.querySelector('[data-retry]')!.addEventListener('click', () => withData(root, ctx, fetch, render, shell));
    root.querySelector('[data-home]')!.addEventListener('click', () => go('/'));
  }
}

/** Pone un botón en "cargando" mientras dura una acción */
export async function busy<T>(button: HTMLButtonElement, action: () => Promise<T>): Promise<T> {
  const html = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="spinner small" aria-hidden="true"></span>`;
  try {
    return await action();
  } finally {
    button.disabled = false;
    button.innerHTML = html;
  }
}
