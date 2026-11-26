import { ACTION_TYPES, BUILDINGS, TECHS, UNIT_TYPES } from '@juego/shared';
import type {
  EventOf,
  GameResult,
  GameEvent,
  GameModeConfig,
  NationId,
  ProvinceId,
  Resource,
} from '@juego/shared';

/** Fecha de juego del tick 0. 1 tick = 1 hora. */
export const GAME_START_UTC = Date.UTC(1939, 8, 1, 6);

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "1 sep 1939 · 06:00" (en UTC: no depende de la zona horaria del dispositivo). */
export function formatGameDate(tick: number): string {
  const date = new Date(GAME_START_UTC + tick * 3_600_000);
  const hours = String(date.getUTCHours()).padStart(2, '0');
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} · ${hours}:00`;
}

/** Día de partida (1, 2, ...). */
export function gameDay(tick: number): number {
  return Math.floor(tick / 24) + 1;
}

/** Entero con puntos de millar: 12345.6 → "12.345". Desde un millón, "1,2 M". */
export function formatAmount(value: number): string {
  const sign = value < 0 ? '−' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1).replace('.', ',')} M`;
  const digits = String(Math.floor(abs));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Balance por tick: "+12,5/h", "−0,3/h", "0/h". */
export function formatRate(perTick: number): string {
  const rounded = Math.round(perTick * 10) / 10;
  if (rounded === 0) return '0/h';
  const text = Math.abs(rounded)
    .toFixed(Number.isInteger(rounded) ? 0 : 1)
    .replace('.', ',');
  return `${rounded > 0 ? '+' : '−'}${text}/h`;
}

export const RESOURCE_LABELS: Record<Resource, string> = {
  money: 'Dinero',
  food: 'Víveres',
  oil: 'Petróleo',
  steel: 'Acero',
  manpower: 'Reclutas',
};

/** "Tiempo real ×4 · 30 días" o "Por turnos de 6 h (plazo 1 h) · 30 días". */
export function formatConfig(config: GameModeConfig): string {
  const days = `${Math.round(config.maxTick / 24)} días`;
  if (config.mode === 'realtime') return `Tiempo real ×${config.speed} · ${days}`;
  return `Por turnos de ${config.ticksPerTurn} h (plazo ${formatDuration(config.turnSeconds)}) · ${days}`;
}

/** 90 → "1 min 30 s"; 3600 → "1 h"; 86400 → "24 h". */
export function formatDuration(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds >= 60) {
    const rest = seconds % 60;
    return `${Math.floor(seconds / 60)} min${rest ? ` ${rest} s` : ''}`;
  }
  return `${seconds} s`;
}

/** Nombres para mostrar de naciones y provincias, por id. */
export interface Names {
  nation(id: NationId | null): string;
  province(id: ProvinceId): string;
}

type Describe<T extends GameEvent['type']> = (event: EventOf<T>, names: Names) => string;

export const END_REASONS: Record<GameResult['reason'], string> = {
  time: 'se acabó el tiempo',
  capitals: 'victoria por capitales',
  allAllied: 'todos aliados',
};

const TREATIES = {
  peace: 'paz',
  alliance: 'alianza',
  armistice: 'armisticio',
  switchSide: 'cambio de bando',
} as const;

/**
 * Texto de cada tipo de evento (un tipo nuevo no compila hasta que se añade aquí). `name` da el
 * nombre de una nación por su id.
 */
const DESCRIBE: { [T in GameEvent['type']]: Describe<T> } = {
  orderRejected: (e) => `Orden rechazada: ${e.reason}`,
  armyArrived: (e, n) =>
    `Un ejército de ${n.nation(e.nationId)} llega a ${n.province(e.provinceId)}`,
  armyRetreating: (e, n) =>
    `${n.nation(e.nationId)} se retira de ${n.province(e.from)} a ${n.province(e.to)}`,
  armySurrendered: (e, n) =>
    `Un ejército de ${n.nation(e.nationId)} se rinde en ${n.province(e.provinceId)}`,
  armyDestroyed: (e, n) =>
    `Un ejército de ${n.nation(e.nationId)} es destruido en ${n.province(e.provinceId)}`,
  armyOutOfSupply: (e, n) => `Un ejército de ${n.nation(e.nationId)} se queda sin suministro`,
  armyRerouted: () => 'Un ejército cambia de ruta',
  combatStarted: (e, n) =>
    `Combate en ${n.province(e.provinceId)}: ${e.nationIds.map(n.nation).join(' contra ')}`,
  combatEnded: (e, n) =>
    `Termina el combate en ${n.province(e.provinceId)}${e.winners.length ? `: vence ${e.winners.map(n.nation).join(' y ')}` : ''}`,
  provinceConquered: (e, n) => `${n.nation(e.to)} conquista ${n.province(e.provinceId)}`,
  actionCompleted: (e, n) =>
    `Terminado: ${ACTION_TYPES[e.actionType].name}${e.provinceId ? ` en ${n.province(e.provinceId)}` : ''}`,
  actionsCancelled: (e, n) => `Se pierden las órdenes en curso en ${n.province(e.provinceId)}`,
  buildingCompleted: (e, n) =>
    `Construido: ${BUILDINGS[e.building].name} (nivel ${e.level}) en ${n.province(e.provinceId)}`,
  unitsRecruited: (e, n) =>
    `Reclutadas ${e.count} × ${UNIT_TYPES[e.unit].name} en ${n.province(e.provinceId)}`,
  techResearched: (e) => `Investigación completada: ${TECHS[e.tech].name}`,
  warDeclared: (e, n) => `${n.nation(e.by)} declara la guerra a ${n.nation(e.target)}`,
  treatyProposed: (e, n) =>
    e.proposal.treaty === 'switchSide'
      ? `${n.nation(e.proposal.from)} pide cambiar de bando`
      : `${n.nation(e.proposal.from)} propone ${TREATIES[e.proposal.treaty]} a ${n.nation(e.proposal.to)}`,
  treatySigned: (e, n) =>
    `Firmado: ${TREATIES[e.treaty]} entre ${e.nations.map(n.nation).join(' y ')}`,
  treatyRejected: (e) => `Rechazada la propuesta de ${TREATIES[e.proposal.treaty]}`,
  proposalExpired: (e) => `Caduca la propuesta de ${TREATIES[e.proposal.treaty]}`,
  sideSwitched: (e, n) => `${n.nation(e.nationId)} cambia de bando`,
  armisticeEnded: (e, n) => `Fin del armisticio entre ${e.nations.map(n.nation).join(' y ')}`,
  allianceBroken: (e, n) => `Rota la alianza entre ${e.nations.map(n.nation).join(' y ')}`,
  resourcesSent: (e, n) => `${n.nation(e.from)} envía recursos a ${n.nation(e.to)}`,
  resourcesDelivered: (e, n) => `Llegan los recursos de ${n.nation(e.from)} a ${n.nation(e.to)}`,
  shipmentLost: (e, n) => `Se pierde un envío de ${n.nation(e.from)} a ${n.nation(e.to)}`,
  nationEliminated: (e, n) => `${n.nation(e.nationId)} queda eliminada`,
  intelReport: (e) => `Informe de inteligencia: ${e.kind} (${e.success ? 'éxito' : 'fracaso'})`,
  spyDiscovered: (e, n) => `Descubierto un espía de ${n.nation(e.spy)} en ${n.nation(e.target)}`,
  infrastructureImproved: (e, n) =>
    `Infraestructura de ${n.province(e.provinceId)} a nivel ${e.level}`,
  depotEmpty: (e, n) => `El depósito de ${n.province(e.provinceId)} se ha vaciado`,
  depotIsolated: (e, n) => `El depósito de ${n.province(e.provinceId)} ha quedado aislado`,
  gameEnded: (e) => `Fin de la partida: ${END_REASONS[e.result.reason]}`,
};

export function describeEvent(event: GameEvent, names: Names): string {
  return (DESCRIBE[event.type] as (e: GameEvent, n: Names) => string)(event, names);
}

/** Eventos importantes (se resaltan en la lista). */
export function isMajorEvent(event: GameEvent): boolean {
  return [
    'warDeclared',
    'treatySigned',
    'provinceConquered',
    'nationEliminated',
    'sideSwitched',
    'gameEnded',
  ].includes(event.type);
}
