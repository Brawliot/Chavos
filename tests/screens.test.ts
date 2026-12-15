// Pruebas de pantallas: arranca la app entera en un navegador simulado (happy-dom)
// contra el servidor simulado y la usa como lo haría una persona.
//   npm test
// Las pruebas van en orden y comparten la misma sesión, como un uso real de la app.

import { beforeAll, describe, expect, it } from 'vitest';

const app = () => document.getElementById('app')!;
const text = () => app().textContent ?? '';
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => app().querySelector<T>(sel);

/** Espera a que se cumpla algo (la app carga datos de forma asíncrona) */
async function until(check: () => unknown, what = 'la condición', ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`No se cumplió: ${what}. Pantalla: ${text().slice(0, 300)}`);
}

async function goTo(hash: string, ready: () => unknown, what = hash): Promise<void> {
  location.hash = hash;
  await until(ready, what);
}

function fill(input: HTMLInputElement | null, value: string): void {
  if (!input) throw new Error('falta el campo');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function submit(form: HTMLFormElement | null): void {
  if (!form) throw new Error('falta el formulario');
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

const button = (label: string) =>
  [...app().querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim().includes(label));

beforeAll(async () => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
  await import('../src/main');
  await until(() => $('form'), 'la pantalla de registro');
});

describe('registro', () => {
  it('pide nombre y la casilla de edad', async () => {
    submit($('form'));
    await until(() => $('[data-error="username"]')?.textContent, 'error de nombre');
    expect($('[data-error="age"]')!.textContent).toContain('14 años');
    expect($('[data-error="age"]')!.getAttribute('role')).toBe('alert');
  });

  it('la política de privacidad se abre sin registrarse', async () => {
    await goTo('#/privacidad', () => text().includes('Política de privacidad'));
    expect(text()).toContain('No pedimos tu nombre real, tu teléfono');
    await goTo('#/', () => $('input[name="username"]'));
  });

  it('se registra y llega a sus grupos', async () => {
    fill($('input[name="username"]'), 'prueba');
    $<HTMLInputElement>('input[name="age"]')!.checked = true;
    submit($('form'));
    await until(() => app().querySelectorAll('[data-group]').length === 3, 'los 3 grupos de ejemplo');
    expect($('[data-tab="groups"]')!.getAttribute('aria-current')).toBe('page');
  });
});

describe('grupo', () => {
  it('muestra el día, el juego y el chat', async () => {
    await goTo('#/grupo/clase', () => $('.game-card'));
    expect(text()).toContain('Hoy');
    expect(text()).toContain('Os he reventado otra vez');
  });

  it('la ventana de intentos se abre y se cierra con Escape', async () => {
    $('.game-card')!.click();
    const sheet = $('[data-sheet]')!;
    await until(() => !sheet.hidden, 'ventana abierta');
    expect(text()).toContain('Jugar ahora');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await until(() => sheet.hidden, 'ventana cerrada');
  });

  it('enviar y borrar un mensaje', async () => {
    fill($('[data-composer] input'), 'hola desde las pruebas');
    submit($('[data-composer]'));
    await until(() => text().includes('hola desde las pruebas'), 'mensaje enviado');
    const mine = [...app().querySelectorAll<HTMLElement>('[data-mine]')].pop()!;
    mine.click();
    mine.parentElement!.querySelector<HTMLElement>('[data-delete]')!.click();
    await until(() => text().includes('Mensaje eliminado'), 'mensaje borrado');
  });

  it('se puede entrar a la partida', async () => {
    await goTo('#/grupo/clase/jugar', () => button('Empezar'));
    expect(text()).toContain('Intento 1 de 3');
  });

  it('el historial lista los días anteriores', async () => {
    await goTo('#/grupo/clase/historial', () => app().querySelectorAll('.history-day, [data-day]').length > 0 || text().includes('Día 13'));
    expect(text()).toContain('Día 13');
  });
});

describe('crear y unirse', () => {
  it('crear un grupo pide nombre', async () => {
    await goTo('#/crear', () => $('input[name="name"]'));
    submit($('form'));
    await until(() => $('[data-error="name"]')?.textContent, 'error de nombre del grupo');
  });

  it('crea el grupo y enseña el código para invitar', async () => {
    fill($('input[name="name"]'), 'grupo de prueba');
    submit($('form'));
    await until(() => text().includes('Grupo creado'), 'pantalla de invitar');
    expect(text()).toMatch(/[A-Z0-9]{6}/);
    expect(text()).toContain('#/unirse/');
  });

  it('un código que no existe da error', async () => {
    await goTo('#/unirse', () => $('input[name="code"]'));
    fill($('input[name="code"]'), 'ZZZZZZ');
    submit($('form'));
    await until(() => $('[data-error="code"]')?.textContent, 'error de código');
  });

  it('unirse con un enlace de invitación', async () => {
    await goTo('#/unirse/FUTBOL', () => button('Unirme al grupo'));
    expect(text()).toContain('fútbol los jueves');
    button('Unirme al grupo')!.click();
    await until(() => location.hash === '#/grupo/futbol' && $('.game-card'), 'grupo de fútbol abierto');
  });
});

describe('administrar el grupo', () => {
  it('el administrador echa a alguien y le deja volver', async () => {
    await goTo('#/grupo/pizza/info', () => $('[data-kick]'));
    const kick = $('[data-kick]')!;
    const name = kick.closest('.member')?.textContent?.trim().split(/\s+/)[0] ?? '';
    kick.click();
    await until(() => !$('[data-sheet]')!.hidden, 'confirmación');
    $('[data-action="confirm"]')!.click();
    await until(() => document.body.textContent?.includes('ya no está en el grupo'), 'aviso de expulsión');
    await until(() => app().querySelectorAll('[data-unban]').length >= 2, 'lista de expulsados');
    expect(name).not.toBe('');
    const before = app().querySelectorAll('[data-unban]').length;
    $('[data-unban]')!.click();
    await until(() => app().querySelectorAll('[data-unban]').length === before - 1, 'readmitido');
  });
});

describe('perfil y ajustes', () => {
  it('no deja coger un nombre que ya existe', async () => {
    await goTo('#/perfil', () => $('input[name="username"]'));
    fill($('input[name="username"]'), 'Javi');
    submit($('form'));
    await until(() => $('[data-error="username"]')?.textContent, 'nombre cogido');
  });

  it('cambia el nombre', async () => {
    fill($('input[name="username"]'), 'nuevo_nombre');
    submit($('form'));
    await until(() => location.hash === '#/', 'vuelta al inicio');
    $('[data-tab="profile"]')!.click();
    await until(() => text().includes('nuevo_nombre'), 'nombre nuevo en el perfil');
  });

  it('los ajustes tienen interruptores accesibles', async () => {
    await goTo('#/ajustes', () => $('[data-setting]'));
    for (const s of app().querySelectorAll('[data-setting]')) expect(s.getAttribute('role')).toBe('switch');
  });

  it('borrar la cuenta vuelve al registro', async () => {
    $('[data-action="delete"]')!.click();
    $('[data-action="confirm-delete"]')!.click();
    await until(() => $('input[name="username"]') && $('input[name="age"]'), 'pantalla de registro');
  });
});
