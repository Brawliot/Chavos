import type { NationId, Side } from '@juego/shared';

/** Texto de presentación (sin reglas): bandos y una descripción breve de cada nación. */
export const SIDE_LABELS: Record<Side, string> = {
  allies: 'Aliados',
  axis: 'Eje',
  neutral: 'Neutral',
};

const DESCRIPTIONS: Partial<Record<NationId, string>> = {
  azul: 'La mayor potencia aliada. Dos capitales: el núcleo del oeste y una capital este aislada tras las líneas del Eje.',
  rojo: 'La potencia central del Eje. Blindados en la frontera norte, un depósito de suministro y salida al mar.',
  verde:
    'Pequeña nación aliada del noreste. Buena inteligencia, pero sin cuarteles: tendrá que construirlos.',
  negro:
    'Pequeña nación del Eje en el sureste, a las puertas de la capital este de la República Azul.',
  gris: 'Confederación neutral del sur. La lleva la IA.',
};

export function nationDescription(id: NationId): string {
  return DESCRIPTIONS[id] ?? '';
}
