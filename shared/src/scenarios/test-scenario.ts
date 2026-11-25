import type { Point, Scenario } from '../types';

/** Casilla cuadrada de 100×100 en la rejilla (columna, fila). */
function square(col: number, row: number): { center: Point; polygon: Point[] } {
  const x = col * 100;
  const y = row * 100;
  return {
    center: [x + 50, y + 50],
    polygon: [
      [x, y],
      [x + 100, y],
      [x + 100, y + 100],
      [x, y + 100],
    ],
  };
}

const startingResources = { money: 1000, food: 800, oil: 400, steel: 600, manpower: 500 };

/**
 * Rejilla 4×3, una provincia al sur y una isla sin conexiones terrestres (inalcanzable por tierra;
 * una ruta marítima la une con costa-este).
 *
 *   puerto-norte   llanura-norte    bosque-este   capital-verde
 *   capital-azul   llanura-central  capital-roja  capital-azul-este
 *   bosque-sur     montes-sur       costa-este    capital-negra       isla
 *                  capital-gris
 *
 * Cinco naciones:
 * - Aliados: azul (dos capitales, con su parte este separada de la oeste por rojo) y verde.
 * - Eje: rojo y negro.
 * - Neutral: gris. Está en paz con todos: nadie puede cruzar su provincia. No es jugable (IA):
 *   no cuenta para el mejor jugador ni para el ranking.
 *
 * Azul: columna oeste, llanura-norte y capital-azul-este. Rojo: columna 3, montes-sur e isla.
 * Azul tiene una guarnición de 3 infanterías en capital-azul-este.
 * llanura-central no tiene dueño. Las capitales de azul y rojo tienen cuartel y fábrica de nivel 1.
 * Logística: infraestructura 3 en las capitales, 2 en puerto-norte, llanura-norte, costa-este y
 * capital-gris, y 1 en el resto. Rojo tiene un depósito (lleno) en bosque-este y puertos de
 * nivel 1 en costa-este y en la isla.
 */
export const TEST_SCENARIO: Scenario = {
  nations: [
    {
      id: 'azul',
      name: 'República Azul',
      side: 'allies',
      capitals: ['capital-azul', 'capital-azul-este'],
      resources: { ...startingResources },
      techs: [],
      expectations: { military: 78, territorial: 76, economic: 76, geopolitical: 50 },
    },
    {
      id: 'rojo',
      name: 'Imperio Rojo',
      side: 'axis',
      capitals: ['capital-roja'],
      resources: { ...startingResources },
      techs: ['assemblyLine'],
      expectations: { military: 78, territorial: 74, economic: 76, geopolitical: 50 },
    },
    {
      id: 'verde',
      name: 'Liga Verde',
      side: 'allies',
      capitals: ['capital-verde'],
      resources: { ...startingResources },
      techs: [],
      expectations: { military: 72, territorial: 72, economic: 74, geopolitical: 46 },
    },
    {
      id: 'negro',
      name: 'Dominio Negro',
      side: 'axis',
      capitals: ['capital-negra'],
      resources: { ...startingResources },
      techs: [],
      expectations: { military: 72, territorial: 72, economic: 74, geopolitical: 46 },
    },
    {
      id: 'gris',
      name: 'Confederación Gris',
      side: 'neutral',
      playable: false,
      capitals: ['capital-gris'],
      resources: { ...startingResources },
      techs: [],
      expectations: { military: 68, territorial: 72, economic: 74, geopolitical: 32 },
    },
  ],
  provinces: [
    {
      id: 'puerto-norte',
      name: 'Puerto Norte',
      owner: 'azul',
      terrain: 'coast',
      population: 30,
      infrastructure: 2,
      buildings: {},
      ...square(0, 0),
    },
    {
      id: 'capital-azul',
      name: 'Capital Azul',
      owner: 'azul',
      terrain: 'city',
      population: 50,
      infrastructure: 3,
      buildings: { barracks: 1, factory: 1 },
      ...square(0, 1),
    },
    {
      id: 'bosque-sur',
      name: 'Bosque Sur',
      owner: 'azul',
      terrain: 'forest',
      population: 15,
      infrastructure: 1,
      buildings: {},
      ...square(0, 2),
    },
    {
      id: 'llanura-norte',
      name: 'Llanura Norte',
      owner: 'azul',
      terrain: 'plains',
      population: 20,
      infrastructure: 2,
      buildings: {},
      ...square(1, 0),
    },
    {
      id: 'llanura-central',
      name: 'Llanura Central',
      owner: null,
      terrain: 'plains',
      population: 20,
      infrastructure: 1,
      buildings: {},
      ...square(1, 1),
    },
    {
      id: 'montes-sur',
      name: 'Montes del Sur',
      owner: 'rojo',
      terrain: 'mountain',
      population: 10,
      infrastructure: 1,
      buildings: {},
      ...square(1, 2),
    },
    {
      id: 'bosque-este',
      name: 'Bosque Este',
      owner: 'rojo',
      terrain: 'forest',
      population: 15,
      infrastructure: 1,
      buildings: { depot: 1 },
      ...square(2, 0),
    },
    {
      id: 'capital-roja',
      name: 'Capital Roja',
      owner: 'rojo',
      terrain: 'city',
      population: 50,
      infrastructure: 3,
      buildings: { barracks: 1, factory: 1, intelligenceOffice: 1 },
      ...square(2, 1),
    },
    {
      id: 'costa-este',
      name: 'Costa Este',
      owner: 'rojo',
      terrain: 'coast',
      population: 30,
      infrastructure: 2,
      buildings: { port: 1 },
      ...square(2, 2),
    },
    {
      id: 'isla',
      name: 'Isla',
      owner: 'rojo',
      terrain: 'coast',
      population: 10,
      infrastructure: 1,
      buildings: { port: 1 },
      center: [460, 250],
      polygon: [
        [430, 220],
        [490, 220],
        [490, 280],
        [430, 280],
      ],
    },
    {
      id: 'capital-verde',
      name: 'Capital Verde',
      owner: 'verde',
      terrain: 'city',
      population: 40,
      infrastructure: 3,
      buildings: { intelligenceOffice: 1 },
      ...square(3, 0),
    },
    {
      id: 'capital-azul-este',
      name: 'Capital Azul Este',
      owner: 'azul',
      terrain: 'city',
      population: 40,
      infrastructure: 3,
      buildings: {},
      ...square(3, 1),
    },
    {
      id: 'capital-negra',
      name: 'Capital Negra',
      owner: 'negro',
      terrain: 'city',
      population: 40,
      infrastructure: 3,
      buildings: {},
      ...square(3, 2),
    },
    {
      id: 'capital-gris',
      name: 'Capital Gris',
      owner: 'gris',
      terrain: 'plains',
      population: 30,
      infrastructure: 2,
      buildings: {},
      ...square(1, 3),
    },
  ],
  connections: [
    ['puerto-norte', 'capital-azul', 120],
    ['capital-azul', 'bosque-sur', 100],
    ['puerto-norte', 'llanura-norte', 110],
    ['capital-azul', 'llanura-central', 90],
    ['bosque-sur', 'montes-sur', 100],
    ['llanura-norte', 'llanura-central', 90],
    ['llanura-central', 'montes-sur', 100],
    ['llanura-norte', 'bosque-este', 100],
    ['llanura-central', 'capital-roja', 100],
    ['montes-sur', 'costa-este', 100],
    ['bosque-este', 'capital-roja', 100],
    ['capital-roja', 'costa-este', 100],
    // Columna este. capital-roja queda a 120 km de capital-azul-este: fuera de su visión.
    ['bosque-este', 'capital-verde', 100],
    ['capital-roja', 'capital-azul-este', 120],
    ['costa-este', 'capital-negra', 100],
    ['capital-verde', 'capital-azul-este', 100],
    ['capital-azul-este', 'capital-negra', 100],
    // Gris está en el camino corto entre bosque-sur y costa-este (120 km frente a 200).
    ['bosque-sur', 'capital-gris', 60],
    ['montes-sur', 'capital-gris', 100],
    ['capital-gris', 'costa-este', 60],
  ],
  // La isla solo se alcanza por mar (rojo tiene puerto en los dos extremos).
  seaRoutes: [['costa-este', 'isla', 150]],
  armies: [
    {
      id: 'azul-1',
      owner: 'azul',
      province: 'capital-azul',
      units: ['infantry', 'infantry', 'infantry'],
    },
    {
      id: 'azul-2',
      owner: 'azul',
      province: 'llanura-norte',
      units: ['armor', 'armor', 'infantry'],
    },
    { id: 'azul-3', owner: 'azul', province: 'bosque-sur', units: ['artillery', 'infantry'] },
    // Guarnición de la capital este, aislada del resto de azul: aguanta un ataque improvisado.
    {
      id: 'azul-4',
      owner: 'azul',
      province: 'capital-azul-este',
      units: ['infantry', 'infantry', 'infantry'],
    },
    {
      id: 'rojo-1',
      owner: 'rojo',
      province: 'capital-roja',
      units: ['infantry', 'infantry', 'infantry'],
    },
    { id: 'rojo-2', owner: 'rojo', province: 'bosque-este', units: ['armor', 'armor'] },
    { id: 'rojo-3', owner: 'rojo', province: 'montes-sur', units: ['infantry', 'artillery'] },
    { id: 'verde-1', owner: 'verde', province: 'capital-verde', units: ['infantry', 'infantry'] },
    { id: 'negro-1', owner: 'negro', province: 'capital-negra', units: ['infantry', 'infantry'] },
    { id: 'gris-1', owner: 'gris', province: 'capital-gris', units: ['infantry', 'infantry'] },
  ],
  // Una acción en curso en cada capital (ids a1 y a2).
  actions: [
    {
      nationId: 'azul',
      order: { type: 'queueAction', actionType: 'noop', provinceId: 'capital-azul', data: {} },
    },
    {
      nationId: 'rojo',
      order: { type: 'queueAction', actionType: 'noop', provinceId: 'capital-roja', data: {} },
    },
    // Rojo empieza con Producción en cadena e investigando Refinado (id a3).
    {
      nationId: 'rojo',
      order: { type: 'queueAction', actionType: 'research', data: { tech: 'refining' } },
    },
  ],
};
