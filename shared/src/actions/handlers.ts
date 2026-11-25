import { createArmy, mergeInto, newArmyId } from '../armies';
import type { ActionRequirement } from '../data/actions';
import { BUILDINGS, buildingLevel } from '../data/buildings';
import { RESOURCES, RULES } from '../data/rules';
import { TECHS } from '../data/techs';
import { UNIT_TYPES } from '../data/units';
import { SPY_MISSIONS } from '../data/intel';
import { SUPPLY } from '../data/supply';
import {
  buildingPlacementError,
  completeReconnaissance,
  completeSpyMission,
  validateReconnaissance,
  validateSpyMission,
} from '../intel';
import { buildingCost, completeTech, techsOf, unitCost, unitStats } from '../techs';
import type {
  ActionOf,
  ActionPayloads,
  ActionType,
  BuildingType,
  GameEvent,
  GameState,
  NationId,
  ProvinceId,
  Resources,
  TechId,
  UnitType,
} from '../types';
import { getNation, getProvince } from '../world';
import { unmetRequirement } from './requirements';

export interface ActionHandler<K extends ActionType> {
  /**
   * Valida los datos propios del tipo. Llegan de la red, así que se reciben como `unknown`.
   * Devuelve el motivo del rechazo, o null si son válidos.
   */
  validateData(
    state: GameState,
    nationId: NationId,
    provinceId: ProvinceId | null,
    data: unknown,
  ): string | null;
  /** Coste y ticks cuando dependen de los datos; si no se indican, los de ACTION_TYPES. */
  cost?(
    state: GameState,
    nationId: NationId,
    provinceId: ProvinceId | null,
    data: ActionPayloads[K],
  ): Partial<Resources>;
  ticks?(
    state: GameState,
    nationId: NationId,
    provinceId: ProvinceId | null,
    data: ActionPayloads[K],
  ): number;
  /** Efecto al terminar la acción (el evento actionCompleted lo emite el sistema de colas). */
  complete(state: GameState, action: ActionOf<K>, events: GameEvent[]): void;
}

function isRecord(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data);
}

function hasOnlyKeys(data: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(data).every((key) => keys.includes(key));
}

/** Requisito de tecnología para usar algo que lo indica en sus datos (unidad o edificio). */
function techRequirement(tech: TechId | undefined): ActionRequirement[] {
  return tech ? [{ type: 'tech', tech }] : [];
}

/** Nivel que alcanzará la próxima construcción: actual + las ya encoladas + 1. */
function nextBuildLevel(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId,
  building: BuildingType,
): number {
  const current = getProvince(state, provinceId).buildings[building] ?? 0;
  const queued = (getNation(state, nationId).queues.provinces[provinceId] ?? []).filter(
    (action) => action.type === 'build' && action.data.building === building,
  ).length;
  return current + queued + 1;
}

/** Nivel que alcanzará la próxima mejora de infraestructura: actual + las encoladas + 1. */
function nextInfrastructureLevel(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId,
): number {
  const queued = (getNation(state, nationId).queues.provinces[provinceId] ?? []).filter(
    (action) => action.type === 'buildInfrastructure',
  ).length;
  return getProvince(state, provinceId).infrastructure + queued + 1;
}

function multiply(cost: Partial<Resources>, times: number): Partial<Resources> {
  const total: Partial<Resources> = {};
  for (const resource of RESOURCES) {
    const amount = cost[resource];
    if (amount) total[resource] = amount * times;
  }
  return total;
}

/** Un manejador por tipo de acción. Añadir un tipo no requiere tocar el sistema de colas. */
export const ACTION_HANDLERS: { [K in ActionType]: ActionHandler<K> } = {
  noop: {
    validateData: (_state, _nationId, _provinceId, data) =>
      isRecord(data) && Object.keys(data).length === 0 ? null : 'Esta acción no lleva datos',
    complete: () => {},
  },

  build: {
    validateData: (state, nationId, provinceId, data) => {
      if (!isRecord(data) || !hasOnlyKeys(data, ['building'])) return 'Datos inválidos';
      const building = data['building'];
      if (typeof building !== 'string' || !Object.hasOwn(BUILDINGS, building)) {
        return 'Edificio desconocido';
      }
      const def = BUILDINGS[building as BuildingType];
      const missingTech = unmetRequirement(
        state,
        nationId,
        provinceId,
        techRequirement(def.requiresTech),
      );
      if (missingTech) return missingTech;
      if (provinceId === null) return 'Provincia desconocida';
      const level = nextBuildLevel(state, nationId, provinceId, building as BuildingType);
      if (level > def.levels.length) return 'El edificio ya está (o estará) al nivel máximo';
      return buildingPlacementError(state, nationId, provinceId, building as BuildingType);
    },
    cost: (state, nationId, provinceId, { building }) =>
      provinceId === null
        ? {}
        : (buildingCost(
            techsOf(state, nationId),
            building,
            nextBuildLevel(state, nationId, provinceId, building),
          ) ?? {}),
    ticks: (state, nationId, provinceId, { building }) =>
      provinceId === null
        ? 1
        : (buildingLevel(building, nextBuildLevel(state, nationId, provinceId, building))?.ticks ??
          1),
    complete: (state, action, events) => {
      if (action.provinceId === null) return;
      const province = getProvince(state, action.provinceId);
      const { building } = action.data;
      const level = Math.min(
        (province.buildings[building] ?? 0) + 1,
        BUILDINGS[building].levels.length,
      );
      province.buildings[building] = level;
      events.push({
        type: 'buildingCompleted',
        tick: state.tick,
        nationId: action.nationId,
        provinceId: province.id,
        building,
        level,
      });
    },
  },

  recruit: {
    validateData: (state, nationId, provinceId, data) => {
      if (!isRecord(data) || !hasOnlyKeys(data, ['unit', 'count'])) return 'Datos inválidos';
      const { unit, count } = data;
      if (typeof unit !== 'string' || !Object.hasOwn(UNIT_TYPES, unit)) {
        return 'Tipo de unidad desconocido';
      }
      const missingTech = unmetRequirement(
        state,
        nationId,
        provinceId,
        techRequirement(UNIT_TYPES[unit as UnitType].requiresTech),
      );
      if (missingTech) return missingTech;
      if (
        !Number.isInteger(count) ||
        (count as number) < 1 ||
        (count as number) > RULES.maxRecruitBatch
      ) {
        return `Se pueden reclutar entre 1 y ${RULES.maxRecruitBatch} unidades`;
      }
      return null;
    },
    cost: (state, nationId, _provinceId, { unit, count }) =>
      multiply(unitCost(techsOf(state, nationId), unit), count),
    ticks: (state, nationId, provinceId, { unit }) => {
      const barracks =
        provinceId === null ? 0 : (getProvince(state, provinceId).buildings.barracks ?? 0);
      const multiplier = buildingLevel('barracks', barracks)?.recruitTimeMultiplier ?? 1;
      const base = unitStats(techsOf(state, nationId), unit).recruitTicks;
      return Math.max(1, Math.round(base * multiplier));
    },
    complete: (state, action, events) => {
      if (action.provinceId === null) return;
      const province = getProvince(state, action.provinceId);
      const { unit, count } = action.data;
      const units: UnitType[] = Array.from({ length: count }, () => unit);
      // Se une a un ejército propio de la provincia que no combata ni se retire; si no, uno nuevo.
      const host =
        province.combat === null
          ? Object.values(state.armies).find(
              (army) =>
                army.owner === action.nationId &&
                army.province === province.id &&
                army.retreat === null,
            )
          : undefined;
      const recruits = createArmy(
        newArmyId(state),
        action.nationId,
        province.id,
        units,
        techsOf(state, action.nationId),
      );
      if (host) mergeInto(host, recruits);
      else state.armies[recruits.id] = recruits;
      events.push({
        type: 'unitsRecruited',
        tick: state.tick,
        nationId: action.nationId,
        provinceId: province.id,
        armyId: host?.id ?? recruits.id,
        unit,
        count,
      });
    },
  },

  research: {
    validateData: (state, nationId, _provinceId, data) => {
      if (!isRecord(data) || !hasOnlyKeys(data, ['tech'])) return 'Datos inválidos';
      const tech = data['tech'];
      if (typeof tech !== 'string' || !Object.hasOwn(TECHS, tech)) return 'Tecnología desconocida';
      const nation = getNation(state, nationId);
      if (nation.techs.includes(tech as TechId)) return 'Ya está investigada';
      const queued = nation.queues.research.some(
        (action) => action.type === 'research' && action.data.tech === tech,
      );
      if (queued) return 'Ya está en la cola de investigación';
      return unmetRequirement(
        state,
        nationId,
        null,
        TECHS[tech as TechId].requires.map((required) => ({ type: 'tech', tech: required })),
      );
    },
    cost: (_state, _nationId, _provinceId, { tech }) => TECHS[tech].cost,
    ticks: (_state, _nationId, _provinceId, { tech }) => TECHS[tech].ticks,
    complete: (state, action, events) => {
      const { tech } = action.data;
      if (getNation(state, action.nationId).techs.includes(tech)) return;
      completeTech(state, action.nationId, tech);
      events.push({ type: 'techResearched', tick: state.tick, nationId: action.nationId, tech });
    },
  },

  buildInfrastructure: {
    validateData: (state, nationId, provinceId, data) => {
      if (!isRecord(data) || Object.keys(data).length > 0) return 'Esta acción no lleva datos';
      if (provinceId === null) return 'Provincia desconocida';
      return nextInfrastructureLevel(state, nationId, provinceId) > SUPPLY.build.length
        ? 'La infraestructura ya está (o estará) al nivel máximo'
        : null;
    },
    cost: (state, nationId, provinceId) =>
      provinceId === null
        ? {}
        : (SUPPLY.build[nextInfrastructureLevel(state, nationId, provinceId) - 1]?.cost ?? {}),
    ticks: (state, nationId, provinceId) =>
      provinceId === null
        ? 1
        : (SUPPLY.build[nextInfrastructureLevel(state, nationId, provinceId) - 1]?.ticks ?? 1),
    complete: (state, action, events) => {
      if (action.provinceId === null) return;
      const province = getProvince(state, action.provinceId);
      province.infrastructure = Math.min(SUPPLY.build.length, province.infrastructure + 1);
      events.push({
        type: 'infrastructureImproved',
        tick: state.tick,
        nationId: action.nationId,
        provinceId: province.id,
        level: province.infrastructure,
      });
    },
  },

  reconnaissance: {
    validateData: (state, nationId, _provinceId, data) => {
      if (!isRecord(data) || !hasOnlyKeys(data, ['province'])) return 'Datos inválidos';
      return validateReconnaissance(state, nationId, data['province']);
    },
    complete: completeReconnaissance,
  },

  spyMission: {
    validateData: (state, nationId, _provinceId, data) => {
      if (!isRecord(data) || !hasOnlyKeys(data, ['mission', 'target', 'province'])) {
        return 'Datos inválidos';
      }
      return validateSpyMission(state, nationId, data);
    },
    cost: (_state, _nationId, _provinceId, { mission }) => SPY_MISSIONS[mission].cost,
    ticks: (_state, _nationId, _provinceId, { mission }) => SPY_MISSIONS[mission].ticks,
    complete: completeSpyMission,
  },
};
