import { INTEL } from './intel';
import type { ActionType, BuildingType, Resources, TechId, Terrain } from '../types';

/** Requisito para encolar una acción. Se comprueban en actions/queues.ts (requirementError). */
export type ActionRequirement =
  | { type: 'provinceTerrain'; terrains: Terrain[] }
  /** La provincia tiene ese edificio con al menos ese nivel. */
  | { type: 'building'; building: BuildingType; level: number }
  /** La nación tiene esa tecnología completada. */
  | { type: 'tech'; tech: TechId };

export interface ActionTypeDef {
  name: string;
  /**
   * 'province': cola de la provincia objetivo. 'research' e 'intel': colas globales de la nación
   * (investigación; reconocimiento y espionaje).
   */
  queue: 'province' | 'research' | 'intel';
  /**
   * Coste (se paga completo al encolar) y duración fijos del tipo. Si dependen de los datos de
   * la acción (nivel del edificio, unidades), los calcula su manejador a partir de los datos de
   * BUILDINGS, UNIT_TYPES o TECHS y aquí no se indican.
   */
  cost?: Partial<Resources>;
  ticks?: number;
  requires: ActionRequirement[];
}

export const ACTION_TYPES: Record<ActionType, ActionTypeDef> = {
  noop: {
    name: 'Acción de prueba',
    queue: 'province',
    cost: { money: 20 },
    ticks: 3,
    requires: [],
  },
  build: {
    name: 'Construir',
    queue: 'province',
    requires: [],
  },
  recruit: {
    name: 'Reclutar',
    queue: 'province',
    requires: [{ type: 'building', building: 'barracks', level: 1 }],
  },
  research: {
    name: 'Investigar',
    queue: 'research',
    requires: [],
  },
  buildInfrastructure: {
    name: 'Mejorar infraestructura',
    queue: 'province',
    requires: [],
  },
  reconnaissance: {
    name: 'Reconocimiento',
    queue: 'intel',
    cost: INTEL.reconnaissance.cost,
    ticks: INTEL.reconnaissance.ticks,
    requires: [],
  },
  spyMission: {
    name: 'Misión de espionaje',
    queue: 'intel',
    requires: [],
  },
};
