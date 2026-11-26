import type { ChatMessage, GameEvent } from '@juego/shared';
import { describe, expect, it } from 'vitest';
import {
  describeEvent,
  formatAmount,
  formatConfig,
  formatDuration,
  formatGameDate,
  formatRate,
  gameDay,
  type Names,
} from './format';
import { reconnectDelay, socketUrl } from './socket';
import { createStore, initialState, withEvents, withMessage, withoutGame } from './state';

describe('estado', () => {
  it('avisa de cada cambio con el estado nuevo y el anterior, hasta cancelar', () => {
    const store = createStore({ count: 0, name: 'a' });
    const seen: [number, number][] = [];
    const stop = store.subscribe((state, previous) => seen.push([state.count, previous.count]));
    store.set({ count: 1 });
    store.set((s) => ({ count: s.count + 1 }));
    stop();
    store.set({ count: 10 });
    expect(seen).toEqual([
      [1, 0],
      [2, 1],
    ]);
    expect(store.get()).toEqual({ count: 10, name: 'a' });
  });

  it('el estado anterior no cambia (cada cambio crea un objeto nuevo)', () => {
    const store = createStore(initialState());
    const before = store.get();
    store.set({ screen: 'lobby' });
    expect(before.screen).toBe('home');
    expect(store.get()).not.toBe(before);
  });

  it('los eventos nuevos van delante, numerados, con un máximo', () => {
    const event = (tick: number): GameEvent => ({ type: 'nationEliminated', tick, nationId: 'x' });
    let list = withEvents([], [event(1), event(2)]);
    expect(list.map((e) => [e.seq, e.event.tick])).toEqual([
      [2, 2],
      [1, 1],
    ]);
    list = withEvents(list, [event(3), event(4), event(5)], 4);
    expect(list.map((e) => e.seq)).toEqual([5, 4, 3, 2]);
    expect(withEvents(list, [])).toBe(list);
  });

  it('los mensajes no se repiten y van en orden de id', () => {
    const message = (id: string): ChatMessage => ({
      id,
      from: 'azul',
      to: null,
      text: id,
      tick: 0,
    });
    let list = withMessage([], message('10'));
    list = withMessage(list, message('9'));
    list = withMessage(list, message('10'));
    expect(list.map((m) => m.id)).toEqual(['9', '10']);
  });

  it('al salir de una partida se olvida todo lo de la partida', () => {
    const state = { ...initialState(), ...withoutGame() };
    expect(state.gameId).toBeNull();
    expect(state.view).toBeNull();
    expect(state.events).toEqual([]);
  });
});

describe('reconexión', () => {
  it('espera el doble cada intento, hasta un máximo', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => reconnectDelay(n))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
    expect(reconnectDelay(3, 500, 3000)).toBe(3000);
    expect(reconnectDelay(-1)).toBe(1000);
  });

  it('URL del WebSocket: relativa (mismo origen) o absoluta, con el token', () => {
    const http = { protocol: 'http:', host: '192.168.1.10:5173' };
    expect(socketUrl('/api', 'g1', 'a b', http)).toBe(
      'ws://192.168.1.10:5173/api/games/g1/ws?token=a%20b',
    );
    expect(socketUrl('/api', 'g1', 't', { protocol: 'https:', host: 'juego.example' })).toBe(
      'wss://juego.example/api/games/g1/ws?token=t',
    );
    expect(socketUrl('https://api.example', 'g1', 't', http)).toBe(
      'wss://api.example/games/g1/ws?token=t',
    );
  });
});

describe('formato', () => {
  it('fecha de juego: 1 tick = 1 hora desde el 1 de septiembre de 1939', () => {
    expect(formatGameDate(0)).toBe('1 sep 1939 · 06:00');
    expect(formatGameDate(18)).toBe('2 sep 1939 · 00:00');
    expect(formatGameDate(24 * 30)).toBe('1 oct 1939 · 06:00');
    expect(formatGameDate(24 * 122)).toBe('1 ene 1940 · 06:00');
    expect(gameDay(0)).toBe(1);
    expect(gameDay(47)).toBe(2);
  });

  it('recursos y balances', () => {
    expect(formatAmount(0)).toBe('0');
    expect(formatAmount(999.9)).toBe('999');
    expect(formatAmount(12345.6)).toBe('12.345');
    expect(formatAmount(1234567)).toBe('1,2 M');
    expect(formatAmount(-1500)).toBe('−1.500');
    expect(formatRate(12.46)).toBe('+12,5/h');
    expect(formatRate(-0.3)).toBe('−0,3/h');
    expect(formatRate(3)).toBe('+3/h');
    expect(formatRate(0.01)).toBe('0/h');
  });

  it('configuración y duraciones', () => {
    expect(formatConfig({ mode: 'realtime', speed: 4, maxTick: 720, seed: 1 })).toBe(
      'Tiempo real ×4 · 30 días',
    );
    expect(
      formatConfig({ mode: 'turns', ticksPerTurn: 6, turnSeconds: 3600, maxTick: 168, seed: 1 }),
    ).toBe('Por turnos de 6 h (plazo 1 h) · 7 días');
    expect(formatDuration(300)).toBe('5 min');
    expect(formatDuration(90)).toBe('1 min 30 s');
    expect(formatDuration(45)).toBe('45 s');
  });

  it('describe los eventos con los nombres de naciones y provincias', () => {
    const names: Names = {
      nation: (id) => (id === 'azul' ? 'República Azul' : (id ?? 'nadie')),
      province: (id) => (id === 'llanura-central' ? 'Llanura Central' : id),
    };
    expect(
      describeEvent(
        {
          type: 'provinceConquered',
          tick: 3,
          provinceId: 'llanura-central',
          from: null,
          to: 'azul',
        },
        names,
      ),
    ).toBe('República Azul conquista Llanura Central');
    expect(
      describeEvent(
        {
          type: 'unitsRecruited',
          tick: 1,
          nationId: 'azul',
          provinceId: 'x',
          armyId: 'a',
          unit: 'infantry',
          count: 3,
        },
        names,
      ),
    ).toBe('Reclutadas 3 × Infantería en x');
  });
});
