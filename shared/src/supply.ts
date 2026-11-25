import { buildingLevel, type BuildingLevel } from './data/buildings';
import { SUPPLY } from './data/supply';
import { alliedSet, atWar, pairKey } from './relations';
import type {
  Army,
  ArmyId,
  BuildingType,
  GameState,
  NationId,
  Province,
  ProvinceId,
} from './types';
import { getNation, getProvince } from './world';

/**
 * Red de suministro de un grupo de aliados (naciones con el mismo conjunto de aliados: comparten
 * red). Se calcula con una sola búsqueda de coste mínimo desde todas las fuentes a la vez.
 */
export interface SupplyNetwork {
  /** La nación y sus aliados. */
  members: NationId[];
  /** Provincias alcanzadas desde alguna fuente, con la mejor ruta. */
  nodes: Partial<Record<ProvinceId, SupplyNode>>;
  /** Capacidad de cada provincia propia o aliada (ya reducida si está disputada). */
  capacity: Partial<Record<ProvinceId, number>>;
  /** Provincias conectadas con una capital (sin pasar por depósitos): ahí se rellenan. */
  linkedToCapital: Set<ProvinceId>;
}

export interface SupplyNode {
  /** Coste de paso acumulado desde la fuente. */
  cost: number;
  source: ProvinceId;
  /** Provincia anterior en la ruta (null en la fuente). */
  previous: ProvinceId | null;
  /** Capacidad de la ruta marítima por la que se llega aquí (null si se llega por tierra). */
  seaCapacity: number | null;
}

/** Tramo de una ruta que limita la capacidad: una provincia o una ruta marítima. */
export interface SupplyLink {
  /** Id de la provincia, o `sea:a|b` para una ruta marítima. */
  key: string;
  capacity: number;
}

/** Cómo se abastece un ejército en este tick. */
export interface ArmySupply {
  source: ProvinceId;
  /** De la fuente a la provincia del ejército. */
  path: ProvinceId[];
  cost: number;
  /** 1 hasta SUPPLY.fullSupplyCost y luego baja SUPPLY.lossPerCost por punto. */
  distanceFactor: number;
  /** Tramo con menos capacidad respecto a lo que pasa por él (null si no atraviesa ninguno). */
  bottleneck: (SupplyLink & { load: number }) | null;
  /** min(1, capacidad / carga) del cuello de botella. */
  capacityFactor: number;
  /** Si la fuente es un depósito: min(1, reserva / lo que le piden). */
  depotFactor: number;
  /** Nivel al que tiende el suministro del ejército (0-100). */
  target: number;
}

export interface SupplyResult {
  /** Red de cada grupo de aliados, por clave de grupo. */
  networks: Map<string, SupplyNetwork>;
  groupOf: Map<NationId, string>;
  /** Sin entrada: el ejército no tiene ruta hasta ninguna fuente. */
  armies: Partial<Record<ArmyId, ArmySupply>>;
  /** Reserva que piden los ejércitos a cada depósito este tick. */
  depotDraw: Partial<Record<ProvinceId, number>>;
}

/** Datos del nivel del edificio de la provincia que cumple `has` (depósito o puerto). */
function buildingData(
  buildings: Province['buildings'],
  has: (data: BuildingLevel) => boolean,
): BuildingLevel | null {
  for (const [building, level] of Object.entries(buildings)) {
    const data = level ? buildingLevel(building as BuildingType, level) : undefined;
    if (data && has(data)) return data;
  }
  return null;
}

export function depotData(buildings: Province['buildings']): BuildingLevel | null {
  return buildingData(buildings, (data) => data.supplySource === true);
}

/** Capacidad del puerto de la provincia (0 si no tiene). */
export function portCapacity(province: Province): number {
  return (
    buildingData(province.buildings, (data) => data.seaCapacity !== undefined)?.seaCapacity ?? 0
  );
}

/** Estado del depósito para unos edificios: null si no hay depósito. */
export function depotFor(
  buildings: Province['buildings'],
  fill: 'full' | 'empty',
): Province['depot'] {
  const data = depotData(buildings);
  if (!data) return null;
  return { reserve: fill === 'full' ? (data.supplyReserve ?? 0) : 0, connected: true };
}

/** Clave del grupo de aliados: naciones con el mismo conjunto comparten red. */
export function groupKey(friends: Set<NationId>): string {
  return [...friends].sort().join('|');
}

/** Coste de entrar en una provincia por una conexión terrestre. */
export function landCost(province: Province, distanceKm: number): number {
  const infrastructure = SUPPLY.infrastructure[province.infrastructure] ?? SUPPLY.infrastructure[0];
  return (
    (distanceKm / 100) *
    SUPPLY.terrain[province.terrain].cost *
    (infrastructure?.costMultiplier ?? 1)
  );
}

/** Capacidad de transporte de una provincia sin disputar. */
export function provinceCapacity(province: Province): number {
  const infrastructure = SUPPLY.infrastructure[province.infrastructure] ?? SUPPLY.infrastructure[0];
  return (infrastructure?.capacity ?? 0) * SUPPLY.terrain[province.terrain].capacity;
}

/**
 * Punto de extensión para submarinos y flotas: hoy ninguna ruta marítima se puede cortar ni
 * reducir. Aquí se comprobará si el enemigo controla el mar entre `from` y `to` (y se devolverá
 * un multiplicador de capacidad entre 0 y 1; 0 corta la ruta). `members`: el grupo que la usa.
 */
export const seaRouteFactor: (
  state: GameState,
  from: ProvinceId,
  to: ProvinceId,
  members: NationId[],
) => number = () => 1;

/** Cola de prioridad mínima por (coste, id): el orden es determinista. */
type HeapItem = [number, ProvinceId];

function before(a: HeapItem, b: HeapItem): boolean {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
}

function heapPush(heap: HeapItem[], item: HeapItem): void {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    const up = heap[parent];
    if (!up || !before(item, up)) break;
    heap[i] = up;
    i = parent;
  }
  heap[i] = item;
}

function heapPop(heap: HeapItem[]): HeapItem | undefined {
  const top = heap[0];
  const last = heap.pop();
  if (top === undefined || last === undefined || heap.length === 0) return top;
  let i = 0;
  for (;;) {
    const left = 2 * i + 1;
    const right = left + 1;
    let smallest = last;
    let next = -1;
    const l = heap[left];
    const r = heap[right];
    if (l && before(l, smallest)) {
      smallest = l;
      next = left;
    }
    if (r && before(r, smallest)) {
      smallest = r;
      next = right;
    }
    if (next < 0) break;
    heap[i] = smallest;
    i = next;
  }
  heap[i] = last;
  return top;
}

interface Edge {
  to: Province;
  cost: number;
  seaCapacity: number | null;
}

/**
 * Conexiones utilizables desde una provincia del grupo: por tierra y por mar. `ports`: capacidad
 * del puerto de cada provincia del grupo que lo tiene.
 */
function edgesFrom(
  state: GameState,
  province: Province,
  friendly: (province: Province) => boolean,
  ports: Map<ProvinceId, number>,
  members: NationId[],
): Edge[] {
  const edges: Edge[] = [];
  for (const neighbor of province.neighbors) {
    const to = getProvince(state, neighbor.id);
    if (friendly(to))
      edges.push({ to, cost: landCost(to, neighbor.distanceKm), seaCapacity: null });
  }
  const ownPort = ports.get(province.id) ?? 0;
  if (ownPort === 0) return edges;
  for (const route of province.seaRoutes) {
    const to = getProvince(state, route.id);
    if (!friendly(to)) continue;
    const capacity =
      Math.min(ownPort, ports.get(to.id) ?? 0) * seaRouteFactor(state, province.id, to.id, members);
    if (capacity <= 0) continue;
    edges.push({
      to,
      cost: (route.distanceKm / 100) * SUPPLY.seaCostPer100Km,
      seaCapacity: capacity,
    });
  }
  return edges;
}

/** Red del grupo de `friends`: fuentes, búsqueda multi-fuente y capacidades. */
export function buildNetwork(state: GameState, friends: Set<NationId>): SupplyNetwork {
  const members = [...friends].sort();
  const friendly = (province: Province): boolean =>
    province.owner !== null && friends.has(province.owner);

  const enemies = new Set(
    Object.keys(state.nations).filter((id) => members.some((member) => atWar(state, member, id))),
  );
  const contested = new Set<ProvinceId>();
  for (const army of Object.values(state.armies)) {
    if (enemies.has(army.owner)) contested.add(army.province);
  }
  const capacity: Partial<Record<ProvinceId, number>> = {};
  const capitals: ProvinceId[] = [];
  const nodes: Partial<Record<ProvinceId, SupplyNode>> = {};
  const heap: HeapItem[] = [];
  const capitalSet = new Set(members.flatMap((id) => getNation(state, id).capitals));
  const ports = new Map<ProvinceId, number>();

  // Una pasada por las provincias del grupo: capacidad, puerto y fuentes.
  for (const province of Object.values(state.provinces)) {
    if (!friendly(province)) continue;
    const disputed = province.combat !== null || contested.has(province.id);
    capacity[province.id] =
      provinceCapacity(province) * (disputed ? SUPPLY.contestedCapacityMultiplier : 1);
    if (province.seaRoutes.length > 0) ports.set(province.id, portCapacity(province));
    const isCapital = capitalSet.has(province.id);
    if (isCapital) capitals.push(province.id);
    if (isCapital || (province.depot !== null && province.depot.reserve > 0)) {
      nodes[province.id] = { cost: 0, source: province.id, previous: null, seaCapacity: null };
      heapPush(heap, [0, province.id]);
    }
  }

  // Las conexiones de cada provincia se calculan una vez y sirven a la búsqueda y al recorrido
  // desde las capitales.
  const adjacency = new Map<ProvinceId, Edge[]>();
  const edgesOf = (id: ProvinceId): Edge[] => {
    let edges = adjacency.get(id);
    if (!edges) {
      edges = edgesFrom(state, getProvince(state, id), friendly, ports, members);
      adjacency.set(id, edges);
    }
    return edges;
  };

  const done = new Set<ProvinceId>();
  for (let item = heapPop(heap); item; item = heapPop(heap)) {
    const [cost, id] = item;
    if (done.has(id)) continue;
    done.add(id);
    const node = nodes[id];
    if (!node) continue;
    for (const edge of edgesOf(id)) {
      const candidate = cost + edge.cost;
      const known = nodes[edge.to.id];
      if (known && known.cost <= candidate) continue;
      nodes[edge.to.id] = {
        cost: candidate,
        source: node.source,
        previous: id,
        seaCapacity: edge.seaCapacity,
      };
      heapPush(heap, [candidate, edge.to.id]);
    }
  }

  const linkedToCapital = new Set<ProvinceId>(capitals);
  const queue = [...capitals];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const edge of edgesOf(id)) {
      if (linkedToCapital.has(edge.to.id)) continue;
      linkedToCapital.add(edge.to.id);
      queue.push(edge.to.id);
    }
  }
  return { members, nodes, capacity, linkedToCapital };
}

/** Red de la nación (la de su grupo de aliados). */
export function supplyNetworkOf(state: GameState, nationId: NationId): SupplyNetwork {
  return buildNetwork(state, alliedSet(state, nationId));
}

/** Redes de un estado, calculadas como mucho una vez por grupo de aliados. */
export interface NetworkCache {
  networks: Map<string, SupplyNetwork>;
  groupOf: Map<NationId, string>;
  networkOf: (nationId: NationId) => SupplyNetwork;
}

/** Solo vale mientras el estado no cambie (un paso del tick, un recálculo de indicadores). */
export function createNetworkCache(state: GameState): NetworkCache {
  const networks = new Map<string, SupplyNetwork>();
  const groupOf = new Map<NationId, string>();
  const networkOf = (nationId: NationId): SupplyNetwork => {
    let key = groupOf.get(nationId);
    if (key === undefined) {
      const friends = alliedSet(state, nationId);
      key = groupKey(friends);
      groupOf.set(nationId, key);
      if (!networks.has(key)) networks.set(key, buildNetwork(state, friends));
    }
    const network = networks.get(key);
    if (!network) throw new Error('Red de suministro');
    return network;
  };
  return { networks, groupOf, networkOf };
}

interface Route {
  source: ProvinceId;
  path: ProvinceId[];
  cost: number;
  /** Tramos que atraviesa el suministro antes de llegar a la provincia del ejército. */
  links: SupplyLink[];
}

/**
 * Mejor ruta hasta el ejército: su provincia si está en la red, o un último paso desde una
 * provincia vecina de la red (así un ejército que ataca una provincia fronteriza sigue
 * abastecido). Empate: su propia provincia, y luego el orden de las vecinas.
 */
function routeTo(state: GameState, network: SupplyNetwork, army: Army): Route | null {
  const province = getProvince(state, army.province);
  let via: ProvinceId | null = network.nodes[province.id] ? province.id : null;
  let cost = network.nodes[province.id]?.cost ?? Infinity;
  for (const neighbor of province.neighbors) {
    const node = network.nodes[neighbor.id];
    if (!node) continue;
    const candidate = node.cost + landCost(province, neighbor.distanceKm);
    if (candidate < cost) {
      cost = candidate;
      via = neighbor.id;
    }
  }
  if (via === null) return null;

  const chain: ProvinceId[] = [];
  const links: SupplyLink[] = [];
  for (let id: ProvinceId | null = via; id !== null;) {
    const node: SupplyNode | undefined = network.nodes[id];
    if (!node) break;
    chain.push(id);
    if (id !== province.id) links.push({ key: id, capacity: network.capacity[id] ?? 0 });
    if (node.seaCapacity !== null && node.previous !== null) {
      links.push({ key: `sea:${pairKey(id, node.previous)}`, capacity: node.seaCapacity });
    }
    id = node.previous;
  }
  const path = chain.reverse();
  if (via !== province.id) path.push(province.id);
  return { source: path[0] ?? via, path, cost, links };
}

function distanceFactor(cost: number): number {
  return Math.min(
    1,
    Math.max(0, 1 - Math.max(0, cost - SUPPLY.fullSupplyCost) * SUPPLY.lossPerCost),
  );
}

/**
 * Suministro de todos los ejércitos:
 * 1. una red por grupo de aliados y la mejor ruta de cada ejército;
 * 2. carga de cada tramo: la suma de las demandas (unidades) de los ejércitos que pasan por él;
 *    cada ejército recibe min(1, capacidad / carga) de su peor tramo (reparto proporcional);
 * 3. cada depósito reparte su reserva igual: min(1, reserva / lo que le piden).
 */
export function computeSupply(state: GameState): SupplyResult {
  const { networks, groupOf, networkOf } = createNetworkCache(state);

  // Los dueños de depósitos también necesitan su red (¿conectado con una capital?).
  for (const province of Object.values(state.provinces)) {
    if (province.owner !== null && depotData(province.buildings)) networkOf(province.owner);
  }
  // Carga de cada tramo, por grupo (cada grupo tiene su red y sus tramos).
  const loads = new Map<SupplyNetwork, Map<string, number>>();
  const routes: { army: Army; load: Map<string, number>; route: Route }[] = [];
  const depotDraw: Partial<Record<ProvinceId, number>> = {};
  for (const army of Object.values(state.armies)) {
    const network = networkOf(army.owner);
    const route = routeTo(state, network, army);
    if (!route) continue;
    let load = loads.get(network);
    if (!load) loads.set(network, (load = new Map()));
    const demand = army.units.length;
    routes.push({ army, load, route });
    for (const link of route.links) load.set(link.key, (load.get(link.key) ?? 0) + demand);
    if (getProvince(state, route.source).depot) {
      depotDraw[route.source] = (depotDraw[route.source] ?? 0) + demand * SUPPLY.depotDrawPerUnit;
    }
  }

  const armies: Partial<Record<ArmyId, ArmySupply>> = {};
  for (const { army, load, route } of routes) {
    let bottleneck: ArmySupply['bottleneck'] = null;
    let worstRatio = Infinity;
    for (const link of route.links) {
      // Un ejército cuenta en la carga de todos sus tramos: linkLoad > 0.
      const linkLoad = load.get(link.key) ?? 1;
      const ratio = link.capacity / linkLoad;
      if (ratio < worstRatio) {
        bottleneck = { ...link, load: linkLoad };
        worstRatio = ratio;
      }
    }
    const capacityFactor = Math.min(1, worstRatio);
    const depot = getProvince(state, route.source).depot;
    const draw = depotDraw[route.source] ?? 0;
    const depotFactor = depot && draw > 0 ? Math.min(1, depot.reserve / draw) : 1;
    const distance = distanceFactor(route.cost);
    armies[army.id] = {
      source: route.source,
      path: route.path,
      cost: route.cost,
      distanceFactor: distance,
      bottleneck,
      capacityFactor,
      depotFactor,
      target: 100 * distance * capacityFactor * depotFactor,
    };
  }
  return { networks, groupOf, armies, depotDraw };
}
