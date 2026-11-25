import { BUILDINGS, buildingLevel } from './data/buildings';
import { INTEL, SPY_MISSIONS } from './data/intel';
import { TECHS } from './data/techs';
import { reviewRoutes } from './diplomacy';
import { buildingsOf } from './economy';
import { isAllied, relation, setRelation } from './relations';
import { nextRandom } from './rng';
import { completeTech } from './techs';
import type {
  ActionOf,
  Army,
  ArmyDetail,
  ArmySighting,
  ArmySize,
  BuildingType,
  GameEvent,
  GameState,
  IntelReport,
  NationId,
  ProvinceId,
  SpyMissionType,
  TechId,
  UnitType,
} from './types';
import { getNation, getProvince } from './world';

// ---------------------------------------------------------------- lo que se ve de un ejército

export function armySize(army: Army): ArmySize {
  const count = army.units.length;
  if (count <= INTEL.armySize.small) return 'small';
  return count <= INTEL.armySize.medium ? 'medium' : 'large';
}

/** Tipo con más unidades (empate: el primero en aparecer). */
export function mainUnitType(army: Army): UnitType {
  const counts = new Map<UnitType, number>();
  for (const unit of army.units) counts.set(unit.type, (counts.get(unit.type) ?? 0) + 1);
  let best: UnitType = army.units[0]?.type ?? 'infantry';
  for (const [type, count] of counts) if (count > (counts.get(best) ?? 0)) best = type;
  return best;
}

export function armyDetail(army: Army): ArmyDetail {
  return {
    units: army.units.map((unit) => ({ ...unit })),
    formation: army.formation,
    posture: army.posture,
    morale: army.morale,
  };
}

export function sightArmy(state: GameState, army: Army, detailed: boolean): ArmySighting {
  return {
    tick: state.tick,
    owner: army.owner,
    province: army.province,
    size: armySize(army),
    mainType: mainUnitType(army),
    detail: detailed ? armyDetail(army) : null,
  };
}

// ---------------------------------------------------------------- informes vigentes

export function activeReports(
  state: GameState,
  nationId: NationId,
  kind: IntelReport['kind'],
): IntelReport[] {
  return (state.nations[nationId]?.intelReports ?? []).filter(
    (report) =>
      report.kind === kind &&
      report.success &&
      report.expiresAt !== null &&
      report.expiresAt > state.tick,
  );
}

/** Provincias que la nación ve con detalle por un reconocimiento vigente. */
export function reconnoitredProvinces(state: GameState, nationId: NationId): Set<ProvinceId> {
  return new Set(
    activeReports(state, nationId, 'reconnaissance').flatMap((report) =>
      report.provinceId === null ? [] : [report.provinceId],
    ),
  );
}

// ---------------------------------------------------------------- oficina y probabilidades

/** Nivel de la oficina de inteligencia de la nación (0 si no tiene). */
export function officeLevel(state: GameState, nationId: NationId): number {
  let level = 0;
  for (const province of Object.values(state.provinces)) {
    if (province.owner === nationId) {
      level = Math.max(level, province.buildings.intelligenceOffice ?? 0);
    }
  }
  return level;
}

function officeEffect(
  state: GameState,
  nationId: NationId,
  key: 'spySuccessBonus' | 'counterIntelligence',
): number {
  return buildingLevel('intelligenceOffice', officeLevel(state, nationId))?.[key] ?? 0;
}

function clampChance(value: number): number {
  return Math.min(INTEL.maxChance, Math.max(INTEL.minChance, value));
}

/** Probabilidades de éxito y de ser descubierto de una misión de `spy` contra `target`. */
export function missionChances(
  state: GameState,
  spy: NationId,
  target: NationId,
  mission: SpyMissionType,
): { success: number; detection: number } {
  const offense = officeEffect(state, spy, 'spySuccessBonus');
  const defense = officeEffect(state, target, 'counterIntelligence');
  const def = SPY_MISSIONS[mission];
  return {
    success: clampChance(def.baseSuccess + offense - defense),
    detection: clampChance(def.baseDetection - offense + defense),
  };
}

// ---------------------------------------------------------------- reconocimiento

/** Distancia en km (por la red de provincias) desde territorio propio o aliado, hasta `maxKm`. */
export function distanceToFriendlyKm(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId,
  maxKm: number,
): number {
  const dist = new Map<ProvinceId, number>([[provinceId, 0]]);
  const open: ProvinceId[] = [provinceId];
  while (open.length > 0) {
    const current = open.reduce((best, id) =>
      (dist.get(id) ?? Infinity) < (dist.get(best) ?? Infinity) ? id : best,
    );
    open.splice(open.indexOf(current), 1);
    const here = dist.get(current) ?? Infinity;
    const province = getProvince(state, current);
    if (province.owner !== null && isAllied(state, nationId, province.owner)) return here;
    for (const neighbor of province.neighbors) {
      const candidate = here + neighbor.distanceKm;
      if (candidate > maxKm || candidate >= (dist.get(neighbor.id) ?? Infinity)) continue;
      if (!dist.has(neighbor.id)) open.push(neighbor.id);
      dist.set(neighbor.id, candidate);
    }
  }
  return Infinity;
}

export function validateReconnaissance(
  state: GameState,
  nationId: NationId,
  province: unknown,
): string | null {
  if (typeof province !== 'string' || !Object.hasOwn(state.provinces, province)) {
    return 'Provincia desconocida';
  }
  const owner = getProvince(state, province).owner;
  if (owner !== null && isAllied(state, nationId, owner)) return 'Ya ves esa provincia con detalle';
  const range = INTEL.reconnaissance.rangeKm;
  return distanceToFriendlyKm(state, nationId, province, range) <= range
    ? null
    : 'Demasiado lejos de territorio propio o aliado';
}

function newReport(
  state: GameState,
  nationId: NationId,
  report: Omit<IntelReport, 'id' | 'tick'>,
  events: GameEvent[],
): IntelReport {
  const full: IntelReport = { id: `r${state.nextId++}`, tick: state.tick, ...report };
  getNation(state, nationId).intelReports.push(full);
  events.push({
    type: 'intelReport',
    tick: state.tick,
    nationId,
    reportId: full.id,
    kind: full.kind,
    success: full.success,
  });
  return full;
}

/** El reconocimiento siempre tiene éxito y no se descubre. */
export function completeReconnaissance(
  state: GameState,
  action: ActionOf<'reconnaissance'>,
  events: GameEvent[],
): void {
  newReport(
    state,
    action.nationId,
    {
      kind: 'reconnaissance',
      target: getProvince(state, action.data.province).owner,
      provinceId: action.data.province,
      success: true,
      discovered: false,
      expiresAt: state.tick + INTEL.reconnaissance.revealTicks,
      findings: {},
    },
    events,
  );
}

// ---------------------------------------------------------------- misiones de espionaje

/** Tecnologías que el objetivo tiene, el espía no y cuyos requisitos el espía ya cumple. */
function stealableTechs(state: GameState, spy: NationId, target: NationId): TechId[] {
  const own = getNation(state, spy).techs;
  return getNation(state, target).techs.filter(
    (tech) => !own.includes(tech) && TECHS[tech].requires.every((r) => own.includes(r)),
  );
}

interface MissionEffect {
  /** Comprueba los parámetros propios de la misión; null si son válidos. */
  validate(state: GameState, spy: NationId, target: NationId, province: unknown): string | null;
  /** Aplica el efecto de una misión con éxito y rellena los datos obtenidos del informe. */
  apply(
    state: GameState,
    spy: NationId,
    target: NationId,
    province: ProvinceId | undefined,
    report: Omit<IntelReport, 'id' | 'tick'>,
  ): void;
}

/** Efecto de cada misión. Añadir una misión: su tipo, sus datos en SPY_MISSIONS y su efecto aquí. */
export const MISSION_EFFECTS: Record<SpyMissionType, MissionEffect> = {
  stealIntel: {
    validate: () => null,
    apply: (state, _spy, target, _province, report) => {
      report.expiresAt = state.tick + (SPY_MISSIONS.stealIntel.revealTicks ?? 0);
      report.findings.indicators = structuredClone(getNation(state, target).indicators);
    },
  },
  /**
   * Se roba la tecnología completa. El motor no tiene investigación parcial (una investigación
   * es una acción con ticks restantes), así que un "porcentaje de avance" obligaría a guardar
   * progreso por tecnología; en su lugar, la misión es cara, lenta y con poca probabilidad.
   * Solo se roban tecnologías cuyos requisitos ya tienes, para que el árbol siga siendo válido.
   */
  /**
   * Se acepta siempre (con un objetivo válido): el espía no ve las tecnologías del objetivo, así
   * que validarlo revelaría si tiene alguna. Si al completarse no hay nada que robar, el informe
   * lo dice (nothingFound).
   */
  stealTech: {
    validate: () => null,
    apply: (state, spy, target, _province, report) => {
      const tech = stealableTechs(state, spy, target)[0];
      if (!tech) {
        report.success = false;
        report.findings.nothingFound = true;
        return;
      }
      completeTech(state, spy, tech);
      report.findings.tech = tech;
    },
  },
  /**
   * Baja un nivel un edificio (elegido al azar con el RNG) de la provincia indicada. No se valida
   * que tenga edificios (los de una provincia que no se ve son privados): si al completarse no
   * hay ninguno, el informe lo dice (nothingFound).
   */
  sabotage: {
    validate: (state, _spy, target, province) => {
      if (typeof province !== 'string' || !Object.hasOwn(state.provinces, province)) {
        return 'Provincia desconocida';
      }
      return getProvince(state, province).owner === target
        ? null
        : 'La provincia no es del objetivo';
    },
    apply: (state, _spy, target, province, report) => {
      const place = province === undefined ? undefined : state.provinces[province];
      const buildings = place && place.owner === target ? buildingsOf(place) : [];
      if (place && place.owner === target && buildings.length === 0) {
        report.success = false;
        report.findings.nothingFound = true;
        return;
      }
      const chosen = buildings[Math.floor(nextRandom(state) * buildings.length)];
      if (!place || !chosen) {
        report.success = false;
        return;
      }
      const [building, level] = chosen;
      if (level > 1) place.buildings[building] = level - 1;
      else delete place.buildings[building];
      report.findings.sabotaged = { building: building as BuildingType, level: level - 1 };
    },
  },
  intercept: {
    validate: () => null,
    apply: (state, _spy, target, _province, report) => {
      report.expiresAt = state.tick + (SPY_MISSIONS.intercept.revealTicks ?? 0);
      report.findings.proposals = Object.values(state.diplomacy.proposals)
        .filter((p) => p.from === target || (p.treaty !== 'switchSide' && p.to === target))
        .map((p) => structuredClone(p));
    },
  },
};

export function validateSpyMission(
  state: GameState,
  nationId: NationId,
  data: Record<string, unknown>,
): string | null {
  const { mission, target, province } = data;
  if (typeof mission !== 'string' || !Object.hasOwn(SPY_MISSIONS, mission)) {
    return 'Misión desconocida';
  }
  if (
    typeof target !== 'string' ||
    !Object.hasOwn(state.nations, target) ||
    state.nations[target]?.eliminatedAt !== null
  ) {
    return 'Nación desconocida';
  }
  if (target === nationId) return 'No puedes espiarte a ti mismo';
  return MISSION_EFFECTS[mission as SpyMissionType].validate(state, nationId, target, province);
}

/**
 * Consecuencias de ser descubierto: el objetivo sabe quién fue (evento), el espía pierde
 * reputación y, si estaban en paz o aliados, se cancelan sus propuestas pendientes entre ambos; si
 * eran aliados, además la alianza se rompe y pasan a estar en paz.
 */
function discovered(
  state: GameState,
  spy: NationId,
  target: NationId,
  mission: SpyMissionType,
  events: GameEvent[],
): void {
  const nation = getNation(state, spy);
  nation.reputation = Math.max(0, nation.reputation - INTEL.discoveredReputationPenalty);
  events.push({ type: 'spyDiscovered', tick: state.tick, spy, target, mission });
  const current = relation(state, spy, target);
  if (current === 'war') return;
  for (const proposal of Object.values(state.diplomacy.proposals)) {
    if (proposal.treaty === 'switchSide') continue;
    const between =
      (proposal.from === spy && proposal.to === target) ||
      (proposal.from === target && proposal.to === spy);
    if (between) delete state.diplomacy.proposals[proposal.id];
  }
  if (current === 'alliance') {
    setRelation(state, spy, target, 'peace');
    reviewRoutes(state, events);
  }
}

/** Resuelve una misión al terminar: dos tiradas con el RNG (éxito y ser descubierto). */
export function completeSpyMission(
  state: GameState,
  action: ActionOf<'spyMission'>,
  events: GameEvent[],
): void {
  const { mission, target, province } = action.data;
  const spy = action.nationId;
  const chances = missionChances(state, spy, target, mission);
  const succeeded = nextRandom(state) < chances.success;
  const caught = nextRandom(state) < chances.detection;
  const report: Omit<IntelReport, 'id' | 'tick'> = {
    kind: mission,
    target,
    provinceId: province ?? null,
    success: succeeded,
    discovered: caught,
    expiresAt: null,
    findings: {},
  };
  const targetAlive = state.nations[target]?.eliminatedAt === null;
  if (succeeded && targetAlive)
    MISSION_EFFECTS[mission].apply(state, spy, target, province, report);
  else report.success = false;
  newReport(state, spy, report, events);
  if (caught && targetAlive) discovered(state, spy, target, mission, events);
}

/** Si la definición de un edificio pide que esté en una capital y que sea único por nación. */
export function buildingPlacementError(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId,
  building: BuildingType,
): string | null {
  const def = BUILDINGS[building];
  const nation = getNation(state, nationId);
  if (def.capitalOnly && !nation.capitals.includes(provinceId)) {
    return 'Solo se puede construir en una capital';
  }
  if (def.requiresSeaRoute && getProvince(state, provinceId).seaRoutes.length === 0) {
    return 'La provincia no tiene rutas marítimas';
  }
  if (def.onePerNation) {
    const elsewhere = Object.values(state.provinces).some(
      (p) => p.id !== provinceId && p.owner === nationId && (p.buildings[building] ?? 0) > 0,
    );
    const queuedElsewhere = Object.entries(nation.queues.provinces).some(
      ([id, queue]) =>
        id !== provinceId &&
        (queue ?? []).some((a) => a.type === 'build' && a.data.building === building),
    );
    if (elsewhere || queuedElsewhere) return 'Solo puede haber uno por nación';
  }
  return null;
}
