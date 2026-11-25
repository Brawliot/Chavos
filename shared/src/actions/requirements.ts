import type { ActionRequirement } from '../data/actions';
import { BUILDINGS } from '../data/buildings';
import { TECHS } from '../data/techs';
import { techsOf } from '../techs';
import type { GameState, NationId, ProvinceId } from '../types';

function requirementError(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId | null,
  requirement: ActionRequirement,
): string | null {
  const province = provinceId === null ? undefined : state.provinces[provinceId];
  switch (requirement.type) {
    case 'provinceTerrain':
      return province && requirement.terrains.includes(province.terrain)
        ? null
        : 'La provincia no tiene el terreno necesario';
    case 'building':
      return (province?.buildings[requirement.building] ?? 0) >= requirement.level
        ? null
        : `Hace falta ${BUILDINGS[requirement.building].name} de nivel ${requirement.level}`;
    case 'tech':
      return techsOf(state, nationId).includes(requirement.tech)
        ? null
        : `Hace falta investigar ${TECHS[requirement.tech].name}`;
  }
}

/** Primer requisito incumplido, o null si se cumplen todos. */
export function unmetRequirement(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId | null,
  requirements: ActionRequirement[],
): string | null {
  for (const requirement of requirements) {
    const error = requirementError(state, nationId, provinceId, requirement);
    if (error) return error;
  }
  return null;
}
