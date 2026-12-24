export type Vec2 = { x: number; z: number };
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, z: a.z + b.z });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, z: a.z - b.z });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, z: a.z * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.z * b.z;
export const length = (a: Vec2): number => Math.hypot(a.x, a.z);
export const normalize = (a: Vec2): Vec2 => mul(a, 1 / (length(a) || 1));
export const clamp = (n: number, low: number, high: number): number => Math.max(low, Math.min(high, n));
export const angleWrap = (n: number): number => Math.atan2(Math.sin(n), Math.cos(n));
export const headingOf = (v: Vec2): number => Math.atan2(v.x, -v.z);
export const forwardOf = (heading: number): Vec2 => ({ x: Math.sin(heading), z: -Math.cos(heading) });
export const rightOf = (forward: Vec2): Vec2 => ({ x: -forward.z, z: forward.x });
const noise = (seed: number): number => { const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };

export const WORLD_LIMIT = 1150;
export type Surface = 'asphalt' | 'dirt' | 'grass';

const HILLS = [
  { x: -690, z: 150, height: 17, spread: 70 }, { x: -880, z: -230, height: 25, spread: 85 },
  { x: -660, z: -330, height: 13, spread: 60 }, { x: -970, z: 430, height: 21, spread: 80 },
  { x: -1010, z: 30, height: 15, spread: 65 }, { x: -720, z: 620, height: 14, spread: 70 },
  { x: -870, z: -620, height: 19, spread: 80 },
];
export const elevation = (p: Vec2): number => {
  let height = 2.8 * Math.sin(p.z / 150) + 1.6 * Math.cos(p.x / 190);
  if (p.x < -380) for (const hill of HILLS) {
    height += hill.height * Math.exp(-((p.x - hill.x) ** 2 + (p.z - hill.z) ** 2) / (2 * hill.spread ** 2));
  }
  return height;
};

export type Road = { name: string; surface: 'asphalt' | 'dirt'; halfWidth: number; points: Vec2[]; distances: number[]; length: number };

function spline(anchors: Vec2[], closed: boolean): Vec2[] {
  const at = (i: number) => closed ? anchors[(i + anchors.length) % anchors.length] : anchors[clamp(i, 0, anchors.length - 1)];
  const points: Vec2[] = [];
  for (let i = 0; i < anchors.length - (closed ? 0 : 1); i++) {
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    for (let j = 0; j < 14; j++) {
      const t = j / 14, t2 = t * t, t3 = t2 * t;
      const axis = (k: 'x' | 'z') => 0.5 * (2 * b[k] + (c[k] - a[k]) * t
        + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - 3 * c[k] + d[k] - a[k]) * t3);
      points.push({ x: axis('x'), z: axis('z') });
    }
  }
  points.push({ ...at(closed ? 0 : anchors.length - 1) });
  return points;
}
function road(name: string, coordinates: number[][], options: { curve?: 'open' | 'closed'; dirt?: boolean } = {}): Road {
  const anchors = coordinates.map(([x, z]) => ({ x, z }));
  const points = options.curve ? spline(anchors, options.curve === 'closed') : anchors;
  const distances = [0];
  for (let i = 1; i < points.length; i++) distances.push(distances[i - 1] + length(sub(points[i], points[i - 1])));
  return {
    name, points, distances, length: distances[distances.length - 1],
    surface: options.dirt ? 'dirt' : 'asphalt', halfWidth: options.dirt ? 7 : 14,
  };
}

export const ROADS: Road[] = [
  road('Treasury Loop', [[0, 240], [-200, 200], [-300, 60], [-270, -130], [-120, -240], [100, -250], [270, -150], [310, 60], [200, 230]], { curve: 'closed' }),
  road('Pennsylvania Avenue', [[-480, -480], [800, -480]]),
  road('Constitution Avenue', [[-480, 480], [800, 480]]),
  road('Independence Avenue', [[-480, 800], [1050, 800]]),
  road('Mint Street', [[-480, -800], [1050, -800]]),
  road('Reserve Street', [[310, 60], [1050, 60]]),
  road('Monument Drive', [[-480, 60], [-300, 60]]),
  road('Potomac Parkway', [[-480, -800], [-480, 800]]),
  road('Fourth Street', [[480, -800], [480, 800]]),
  road('Eighth Street', [[800, -800], [800, 800]]),
  road('Harbor Road', [[1050, -800], [1050, 800]]),
  road('Appropriations Way', [[39, 160], [39, 800]]),
  road('Ledger Street', [[100, -250], [100, -800]]),
  road('Bond Avenue', [[270, -150], [480, -480]]),
  road('Revenue Avenue', [[-200, 200], [-480, 480]]),
  road('Customs Avenue', [[-270, -130], [-480, -480]]),
  road('Audit Trail', [[-480, 60], [-610, 30], [-760, -110], [-900, -70], [-985, 160], [-860, 350], [-680, 340], [-480, 480]], { curve: 'open', dirt: true }),
  road('Backlog Trail', [[-760, -110], [-810, -390], [-700, -640], [-480, -800]], { curve: 'open', dirt: true }),
];

export type RoadPoint = { position: Vec2; forward: Vec2; right: Vec2; heading: number };
export function sampleRoad(target: Road, distance: number): RoadPoint {
  const d = clamp(distance, 0, target.length);
  let i = 1;
  while (i < target.points.length - 1 && target.distances[i] < d) i++;
  const a = target.points[i - 1], b = target.points[i], forward = normalize(sub(b, a));
  return { position: add(a, mul(forward, d - target.distances[i - 1])), forward, right: rightOf(forward), heading: headingOf(forward) };
}

export type Projection = { road: Road; position: Vec2; forward: Vec2; separation: number };
/** Nearest road surface. Overlapping roads resolve to the one whose edge is deepest under the point. */
export function projectRoad(p: Vec2, ignore?: Road): Projection {
  let best: Projection = { road: ROADS[0], position: ROADS[0].points[0], forward: { x: 0, z: -1 }, separation: Infinity };
  for (const candidate of ROADS) {
    if (candidate === ignore) continue;
    for (let i = 1; i < candidate.points.length; i++) {
      const a = candidate.points[i - 1], b = candidate.points[i], segment = sub(b, a);
      const t = clamp(dot(sub(p, a), segment) / dot(segment, segment), 0, 1);
      const position = add(a, mul(segment, t)), separation = length(sub(p, position));
      if (separation - candidate.halfWidth < best.separation - best.road.halfWidth) {
        best = { road: candidate, position, forward: normalize(segment), separation };
      }
    }
  }
  return best;
}
const onPlaza = (p: Vec2): boolean => Math.abs(p.x) < 115 && p.z > 55 && p.z < 170;
export function surfaceAt(p: Vec2, projection: Projection): Surface {
  if (onPlaza(p)) return 'asphalt';
  return projection.separation <= projection.road.halfWidth + 0.8 ? projection.road.surface : 'grass';
}
export function areaName(p: Vec2, projection: Projection): string {
  if (onPlaza(p)) return 'Treasury Plaza';
  if (projection.separation <= projection.road.halfWidth + 6) return projection.road.name;
  if (p.x < -480) return 'Potomac Hills';
  if (p.x < 20 && p.z > 240) return 'National Mall';
  return 'Off road';
}

export type Ramp = { x: number; z: number; heading: number; width: number; length: number; height: number };
const ramp = (x: number, z: number, degrees: number, height = 2.8, size = 15): Ramp =>
  ({ x, z, heading: degrees * Math.PI / 180, width: 8, length: size, height });
export const RAMPS: Ramp[] = [
  ramp(-160, 330, 270), ramp(-250, 400, 90, 3.4, 17), ramp(-120, 600, 0, 3.4, 17), ramp(-300, 650, 90), ramp(-60, 700, 270),
  ramp(-560, 230, 200), ramp(-790, 60, 330, 3.4, 17), ramp(-900, 230, 180), ramp(-620, -170, 20), ramp(-760, -480, 150, 3.4, 17),
  ramp(-560, 640, 270), ramp(-1000, -120, 0),
  ramp(660, 487, 90, 2.4), ramp(807, -120, 180, 2.4), ramp(300, -807, 270, 2.4), ramp(-487, -250, 0, 2.4), ramp(1057, 420, 180, 3.4, 17),
];
export function rampHeight(p: Vec2): number {
  for (const r of RAMPS) {
    if (Math.abs(p.x - r.x) > 15 || Math.abs(p.z - r.z) > 15) continue;
    const forward = forwardOf(r.heading), delta = sub(p, r), along = dot(delta, forward) + r.length / 2;
    if (along >= 0 && along <= r.length && Math.abs(dot(delta, rightOf(forward))) <= r.width / 2) return r.height * along / r.length;
  }
  return 0;
}
export const groundHeight = (p: Vec2): number => elevation(p) + rampHeight(p);

export type DropSite = Vec2 & { name: string };
export const DROP_SITES: DropSite[] = [
  { name: 'U.S. Mint', x: 640, z: -800 },
  { name: 'Federal Reserve', x: 1050, z: 160 },
  { name: 'Engraving Bureau', x: -220, z: 480 },
  { name: 'Internal Revenue', x: 480, z: 300 },
  { name: 'Secret Service', x: 800, z: -300 },
  { name: 'Customs House', x: -300, z: -480 },
  { name: 'Hilltop Vault', x: -860, z: 350 },
  { name: 'Harbor Depot', x: 650, z: 800 },
  { name: 'Ledger Archive', x: 100, z: -640 },
];
export const DROP_RADIUS = 14;

export type Building = Vec2 & { width: number; depth: number; height: number };
export const FOUNTAIN = { x: 0, z: 112, radius: 17 };
export const MONUMENT: Building = { x: -210, z: 520, width: 8, depth: 8, height: 76 };
function placeBuildings(): Building[] {
  const buildings: Building[] = [{ x: 0, z: 5, width: 146, depth: 98, height: 24 }];
  let seed = 1;
  for (let x = -430; x <= 1120; x += 84) for (let z = -960; z <= 960; z += 84) {
    seed++;
    if (Math.abs(x) < 370 && Math.abs(z) < 300) continue;
    if (x < 30 && z > 240 && z < 800) continue;
    const width = 44 + noise(seed) * 24, depth = 44 + noise(seed + 0.3) * 24;
    const building = { x, z, width, depth, height: 16 + noise(seed + 0.6) * (x > 420 ? 58 : 26) };
    const corners = [-0.5, 0, 0.5].flatMap(i => [-0.5, 0, 0.5].map(j => ({ x: x + i * width, z: z + j * depth })));
    const clear = corners.every(corner => { const near = projectRoad(corner); return near.separation > near.road.halfWidth + 7; })
      && RAMPS.every(r => Math.hypot(r.x - x, r.z - z) > 90 || projectRoad(r).separation < 14);
    if (clear) buildings.push(building);
  }
  return buildings;
}
export const BUILDINGS = placeBuildings();
export const COLLIDERS = [...BUILDINGS, MONUMENT];

export type Prop = Vec2 & { id: number; kind: 'tree' | 'lamp'; heading: number };
const cellSize = 24;
const cellKey = (x: number, z: number) => Math.floor(x / cellSize) + ':' + Math.floor(z / cellSize);
function placeProps(): Prop[] {
  const props: Prop[] = [];
  const place = (p: Vec2, kind: Prop['kind'], heading = 0) => {
    const near = projectRoad(p);
    if (near.separation < near.road.halfWidth + 2.2 || onPlaza(p) || Math.abs(p.x) > WORLD_LIMIT || Math.abs(p.z) > WORLD_LIMIT) return;
    if (COLLIDERS.some(b => Math.abs(p.x - b.x) < b.width / 2 + 4 && Math.abs(p.z - b.z) < b.depth / 2 + 4)) return;
    if (RAMPS.some(r => {
      const delta = sub(p, r), forward = forwardOf(r.heading), along = dot(delta, forward);
      return along > -45 && along < 60 && Math.abs(dot(delta, rightOf(forward))) < 10;
    })) return;
    props.push({ ...p, id: props.length, kind, heading });
  };
  for (const r of ROADS) {
    const step = r.surface === 'dirt' ? 34 : 38;
    for (let d = 12; d < r.length; d += step) {
      const s = sampleRoad(r, d);
      for (const side of [-1, 1]) place(add(s.position, mul(s.right, side * (r.halfWidth + 7 + noise(d + side) * 4))), 'tree');
      if (r.surface === 'asphalt' && Math.round((d - 12) / step) % 2 === 0) place(add(s.position, mul(s.right, r.halfWidth + 3)), 'lamp', s.heading);
    }
  }
  for (let i = 0; i < 260; i++) place({ x: -520 - noise(i + 0.11) * 600, z: -1000 + noise(i + 0.57) * 2000 }, 'tree');
  for (let i = 0; i < 40; i++) place({ x: -440 + noise(i + 0.23) * 440, z: 270 + noise(i + 0.71) * 500 }, 'tree');
  return props;
}
export const PROPS = placeProps();
const propCells = new Map<string, Prop[]>();
for (const prop of PROPS) {
  const key = cellKey(prop.x, prop.z);
  propCells.set(key, [...propCells.get(key) ?? [], prop]);
}
export function propsNear(p: Vec2): Prop[] {
  const found: Prop[] = [];
  for (const x of [-3, 3]) for (const z of [-3, 3]) {
    const cell = propCells.get(cellKey(p.x + x, p.z + z));
    if (cell) for (const prop of cell) if (!found.includes(prop)) found.push(prop);
  }
  return found;
}

type NavNode = Vec2 & { links: { to: number; cost: number }[] };
function buildNavigation(): NavNode[] {
  const nodes: NavNode[] = [], owners: number[] = [];
  const link = (a: number, b: number) => {
    const cost = length(sub(nodes[a], nodes[b]));
    nodes[a].links.push({ to: b, cost }); nodes[b].links.push({ to: a, cost });
  };
  ROADS.forEach((r, owner) => {
    const count = Math.ceil(r.length / 24);
    for (let i = 0; i <= count; i++) {
      nodes.push({ ...sampleRoad(r, r.length * i / count).position, links: [] }); owners.push(owner);
      if (i) link(nodes.length - 2, nodes.length - 1);
    }
  });
  const first = nodes[0], last = owners.lastIndexOf(0);
  if (length(sub(first, nodes[last])) < 1) link(0, last);
  for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
    if (owners[a] !== owners[b] && length(sub(nodes[a], nodes[b])) < 20) link(a, b);
  }
  return nodes;
}
const NAVIGATION = buildNavigation();
const nearestNode = (p: Vec2): number => {
  let best = 0;
  NAVIGATION.forEach((node, i) => { if (length(sub(node, p)) < length(sub(NAVIGATION[best], p))) best = i; });
  return best;
};
/** Shortest suggested street route. Guidance only: nothing requires the player to follow it. */
export function findRoute(from: Vec2, to: Vec2): Vec2[] {
  const start = nearestNode(from), goal = nearestNode(to);
  const costs = NAVIGATION.map(() => Infinity), previous = NAVIGATION.map(() => -1), open = new Set([start]), done = new Set<number>();
  costs[start] = 0;
  while (open.size) {
    let current = -1;
    for (const candidate of open) if (current < 0 || costs[candidate] < costs[current]) current = candidate;
    if (current === goal) break;
    open.delete(current); done.add(current);
    for (const { to: next, cost } of NAVIGATION[current].links) {
      if (done.has(next) || costs[current] + cost >= costs[next]) continue;
      costs[next] = costs[current] + cost; previous[next] = current; open.add(next);
    }
  }
  const route: Vec2[] = [{ x: to.x, z: to.z }];
  for (let i = goal; i >= 0; i = previous[i]) route.unshift({ x: NAVIGATION[i].x, z: NAVIGATION[i].z });
  return route;
}
export const routeLength = (route: Vec2[]): number => route.reduce((sum, p, i) => i ? sum + length(sub(p, route[i - 1])) : 0, 0);
