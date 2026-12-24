import {
  COLLIDERS, DROP_RADIUS, DROP_SITES, FOUNTAIN, RAMPS, ROADS, WORLD_LIMIT, add, angleWrap, areaName, clamp, dot, elevation, findRoute,
  forwardOf, groundHeight, headingOf, length, mul, normalize, projectRoad, propsNear, rightOf, routeLength, sampleRoad, sub, surfaceAt,
} from './map.ts';
import type { DropSite, Surface, Vec2 } from './map.ts';

export type Phase = 'title' | 'countdown' | 'driving' | 'paused' | 'finished';
export type DriveMode = 'free' | 'delivery';
export type DrivingInput = {
  steer: number; throttle: number; brake: number; boost: boolean; handbrake: boolean;
  cameraX: number; cameraY: number; lookBack: boolean;
};
export const neutralInput = (): DrivingInput => ({
  steer: 0, throttle: 0, brake: 0, boost: false, handbrake: false, cameraX: 0, cameraY: 0, lookBack: false,
});

export type WorldObject = {
  id: number; kind: 'bond' | 'barrier' | 'sedan' | 'van'; position: Vec2; heading: number; resolved: boolean;
  road: number; distance: number; direction: 1 | -1; pace: number;
};
export type GameEvent =
  | { type: 'countdown'; number: number }
  | { type: 'drop'; name: string; remaining: number }
  | { type: 'landed'; airtime: number }
  | { type: 'go' | 'bond' | 'collision' | 'smash' | 'recovered' | 'dispatch' | 'finish' };

export const DROPS_PER_DELIVERY = 3;
export const DROP_BONUS_SECONDS = 10;
const GRAVITY = 20;
const WHEELBASE = 3.1;
/** Tyre and drivetrain limits in metres and seconds. topSpeed is where drag cancels full throttle. */
const SURFACES: Record<Surface, { grip: number; cornering: number; drive: number; topSpeed: number; brake: number }> = {
  asphalt: { grip: 32, cornering: 24, drive: 15, topSpeed: 56, brake: 30 },
  dirt: { grip: 20, cornering: 18, drive: 13, topSpeed: 47, brake: 22 },
  grass: { grip: 17, cornering: 16, drive: 11.5, topSpeed: 39, brake: 19 },
};
const SPAWN = { position: { x: 39, z: 150 }, heading: Math.PI };

const lanePose = (object: WorldObject) => {
  const sample = sampleRoad(ROADS[object.road], object.distance);
  return {
    position: add(sample.position, mul(sample.right, object.direction * 6.5)),
    heading: object.direction > 0 ? sample.heading : angleWrap(sample.heading + Math.PI),
  };
};
function makeObjects(): WorldObject[] {
  const objects: WorldObject[] = [];
  const push = (object: Partial<WorldObject> & Pick<WorldObject, 'kind'>) => {
    objects.push({ id: objects.length, position: { x: 0, z: 0 }, heading: 0, resolved: false, road: 0, distance: 0, direction: 1, pace: 0, ...object });
  };
  ROADS.forEach(road => {
    for (let d = 110, i = 0; d < road.length - 50; d += 190, i++) {
      const s = sampleRoad(road, d);
      push({ kind: 'bond', position: add(s.position, mul(s.right, [-0.45, 0, 0.45][i % 3] * road.halfWidth)) });
    }
  });
  for (const ramp of RAMPS) push({ kind: 'bond', position: add(ramp, mul(forwardOf(ramp.heading), 34)) });
  ROADS.forEach((road, index) => {
    if (road.surface === 'dirt' || road.length < 500) return;
    for (const direction of [1, -1] as const) {
      push({ kind: direction > 0 ? 'sedan' : 'van', road: index, direction, distance: road.length * (direction > 0 ? 0.3 : 0.72), pace: direction > 0 ? 15 : 12 });
    }
    const s = sampleRoad(road, road.length * 0.58);
    push({ kind: 'barrier', position: add(s.position, mul(s.right, road.halfWidth - 2.6)), heading: s.heading });
  });
  for (const object of objects) if (object.pace) Object.assign(object, lanePose(object));
  return objects;
}

/** World-space rigid body: yaw follows steering, tyre grip pulls velocity round to match, and lost grip becomes drift. */
export class DrivingGame {
  phase: Phase = 'title';
  mode: DriveMode = 'free';
  position: Vec2 = { ...SPAWN.position };
  altitude = groundHeight(SPAWN.position);
  verticalSpeed = 0;
  airborne = false;
  airtime = 0;
  heading = SPAWN.heading;
  velocity: Vec2 = { x: 0, z: 0 };
  yawRate = 0;
  steering = 0;
  steeringAngle = 0;
  traction = 1;
  bodyRoll = 0;
  bodyPitch = 0;
  wheelTravel = 0;
  timeRemaining = 0;
  boostReserve = 100;
  bonds = 0;
  collisions = 0;
  countdown = 0;
  elapsed = 0;
  invulnerability = 0;
  boosting = false;
  braking = false;
  handbraking = false;
  delivered = false;
  drops: DropSite[] = [];
  route: Vec2[] = [];
  projection = projectRoad(this.position);
  objects = makeObjects();
  smashed = new Set<number>();
  events: GameEvent[] = [];
  private resumePhase: Phase = 'driving';
  private lastCountdown = 3;
  private routeAge = 0;
  private contractNumber = 0;
  private origin = { ...SPAWN };

  get forward(): Vec2 { return forwardOf(this.heading); }
  get right(): Vec2 { return rightOf(this.forward); }
  get speed(): number { return length(this.velocity); }
  get forwardSpeed(): number { return dot(this.velocity, this.forward); }
  get lateralSpeed(): number { return dot(this.velocity, this.right); }
  get surface(): Surface { return surfaceAt(this.position, this.projection); }
  get offRoad(): boolean { return this.surface !== 'asphalt'; }
  get drifting(): boolean { return !this.airborne && this.speed > 8 && Math.abs(this.lateralSpeed) > 4; }
  get area(): string { return areaName(this.position, this.projection); }
  get mph(): number { return Math.floor(this.speed * 2.23694); }
  get gear(): string { return this.forwardSpeed < -0.5 ? 'R' : this.speed < 0.3 ? 'N' : String(Math.min(6, 1 + Math.floor(this.speed / 11))); }
  get score(): number { return this.bonds * 10_000 + (this.delivered ? 250_000 + Math.floor(this.timeRemaining) * 2_500 : 0); }
  get target(): DropSite | null {
    let best: DropSite | null = null;
    for (const drop of this.drops) if (!best || length(sub(drop, this.position)) < length(sub(best, this.position))) best = drop;
    return best;
  }

  start(mode: DriveMode = 'free') {
    const contractNumber = this.contractNumber;
    Object.assign(this, new DrivingGame());
    this.contractNumber = contractNumber;
    this.phase = 'driving';
    this.events = [{ type: 'go' }];
    if (mode === 'delivery') this.dispatch();
  }
  /** Begin a delivery from wherever the truck is standing. */
  dispatch() {
    if (this.mode === 'delivery' && this.phase !== 'finished') return;
    this.origin = { position: { ...this.position }, heading: this.heading };
    this.contractNumber++;
    this.beginContract();
  }
  retryDelivery() {
    this.place(this.origin.position, this.origin.heading);
    this.beginContract();
  }
  private beginContract() {
    const available = DROP_SITES.filter(site => length(sub(site, this.position)) > 260);
    // Stepping by 2 through a rotating list spreads the three drops around the map.
    this.drops = Array.from({ length: DROPS_PER_DELIVERY }, (_, i) => available[(this.contractNumber + i * 2) % available.length]);
    let from = this.position, distance = 0;
    const remaining = [...this.drops];
    while (remaining.length) {
      remaining.sort((a, b) => length(sub(a, from)) - length(sub(b, from)));
      const next = remaining.shift()!;
      distance += routeLength(findRoute(from, next)); from = next;
    }
    this.mode = 'delivery'; this.delivered = false; this.bonds = 0; this.collisions = 0; this.elapsed = 0;
    this.timeRemaining = Math.ceil(20 + distance / 26);
    this.boostReserve = 100; this.velocity = { x: 0, z: 0 }; this.yawRate = 0;
    this.objects.forEach(object => { if (object.kind === 'bond') object.resolved = false; });
    this.countdown = 3; this.lastCountdown = 3; this.phase = 'countdown';
    this.updateRoute();
    this.events.push({ type: 'dispatch' }, { type: 'countdown', number: 3 });
  }
  /** Return to free roam in place after a delivery ends. */
  roam() {
    if (this.phase !== 'finished') return;
    this.mode = 'free'; this.phase = 'driving'; this.drops = []; this.route = []; this.delivered = false;
  }
  pause() {
    if (this.phase === 'driving' || this.phase === 'countdown') {
      this.resumePhase = this.phase; this.phase = 'paused'; this.boosting = false;
    }
  }
  togglePause() { if (this.phase === 'paused') this.phase = this.resumePhase; else this.pause(); }
  toTitle() { Object.assign(this, new DrivingGame()); }
  drainEvents(): GameEvent[] { const events = this.events; this.events = []; return events; }

  private place(position: Vec2, heading: number) {
    this.position = { ...position }; this.heading = heading; this.velocity = { x: 0, z: 0 };
    this.altitude = groundHeight(position); this.verticalSpeed = 0; this.airborne = false; this.airtime = 0;
    this.yawRate = 0; this.steering = 0; this.steeringAngle = 0; this.traction = 1; this.bodyRoll = 0; this.bodyPitch = 0;
    this.projection = projectRoad(position);
  }
  recover() {
    if (this.phase !== 'driving') return;
    const { position, forward } = this.projection;
    this.place(position, headingOf(dot(forward, this.forward) < 0 ? mul(forward, -1) : forward));
    this.penalize();
    this.events.push({ type: 'recovered' });
  }
  private penalize() { if (this.mode === 'delivery') this.timeRemaining = Math.max(0, this.timeRemaining - 2); }
  private updateRoute() {
    const target = this.target;
    this.route = target ? findRoute(this.position, target) : [];
    this.routeAge = 0;
  }

  step(rawDelta: number, input: DrivingInput) {
    const dt = clamp(Number.isFinite(rawDelta) ? rawDelta : 0, 0, 0.05);
    if (!dt) return;
    if (this.phase === 'countdown') {
      this.countdown = Math.max(0, this.countdown - dt);
      const number = Math.ceil(this.countdown);
      if (number > 0 && number !== this.lastCountdown) {
        this.lastCountdown = number; this.events.push({ type: 'countdown', number });
      }
      if (this.countdown === 0) { this.phase = 'driving'; this.events.push({ type: 'go' }); }
      return;
    }
    if (this.phase !== 'driving') return;
    const count = Math.max(1, Math.ceil(dt * 120 - 1e-6));
    for (let i = 0; i < count && this.phase === 'driving'; i++) this.integrate(dt / count, input);
    this.routeAge += dt;
    if (this.mode === 'delivery' && this.routeAge > 0.8) this.updateRoute();
  }

  private integrate(dt: number, input: DrivingInput) {
    this.elapsed += dt;
    if (this.mode === 'delivery') this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    this.invulnerability = Math.max(0, this.invulnerability - dt);
    const throttle = clamp(input.throttle, 0, 1), brake = clamp(input.brake, 0, 1), steer = clamp(input.steer, -1, 1);
    const tyres = SURFACES[this.surface];
    const along = this.forwardSpeed, side = this.lateralSpeed;
    this.handbraking = input.handbrake;
    this.braking = brake > 0.08 || input.handbrake;
    this.boosting = input.boost && this.boostReserve > 0 && throttle > 0.1 && brake < 0.1 && along >= 0;
    this.boostReserve = clamp(this.boostReserve + (this.boosting ? -22 : this.drifting ? 16 : 6) * dt, 0, 100);

    // Wheels swing in within about a ninth of a second and centre faster, so key taps stay precise.
    const releasing = Math.abs(steer) < Math.abs(this.steering) || steer * this.steering < 0;
    const swing = (releasing ? 12 : 9) * dt;
    this.steering += clamp(steer - this.steering, -swing, swing);

    const previousAlong = along;
    let forwardSpeed = along;
    if (!this.airborne) {
      const drive = tyres.drive + (this.boosting ? 9 : 0), topSpeed = tyres.topSpeed + (this.boosting ? 14 : 0);
      let acceleration = 0;
      if (throttle > 0) acceleration += throttle * (along < -0.5 ? tyres.brake : Math.max(0, drive * (1 - (along / topSpeed) ** 2)));
      if (brake > 0) acceleration -= brake * (along > 0.5 ? tyres.brake : along > -14 ? 11 : 0);
      if (input.handbrake) acceleration -= Math.sign(along) * Math.min(9, Math.abs(along) / dt);
      const coasting = (throttle ? 0 : 2.6) + Math.max(0, Math.abs(along) - topSpeed) * 1.5;
      acceleration -= Math.sign(along) * Math.min(coasting, Math.abs(along) / dt);
      forwardSpeed += acceleration * dt;

      this.traction = input.handbrake ? Math.max(0.3, this.traction - dt * 6) : Math.min(1, this.traction + dt * 1.6);
      const slide = 1 - this.traction;
      const mechanical = Math.abs(forwardSpeed) / WHEELBASE * Math.tan(0.58);
      const available = tyres.cornering * (1 + slide * 0.75) / Math.max(5, Math.abs(forwardSpeed));
      const slipAngle = Math.abs(forwardSpeed) > 5 ? Math.atan2(side, Math.abs(forwardSpeed)) : 0;
      // The tail wants to line up with travel, which keeps drifts catchable instead of spinning out.
      const targetYaw = this.steering * Math.min(mechanical, available, 2.4) * Math.sign(forwardSpeed || 1)
        + (forwardSpeed > 0 ? slipAngle * (0.6 + slide * 1.1) : 0);
      this.yawRate += (targetYaw - this.yawRate) * (1 - Math.exp(-dt * 15));
      this.steeringAngle = this.steering * clamp(Math.atan(WHEELBASE * available / Math.max(4, Math.abs(forwardSpeed))) * 1.5, 0.14, 0.58);
    } else {
      this.yawRate += (this.steering * 0.7 - this.yawRate) * (1 - Math.exp(-dt * 1.2));
    }

    const momentum = add(mul(this.forward, forwardSpeed), mul(this.right, side));
    this.heading = angleWrap(this.heading + this.yawRate * dt);
    if (this.airborne) this.velocity = momentum;
    else {
      const slip = dot(momentum, this.right), limit = tyres.grip * this.traction * dt;
      this.velocity = add(mul(this.forward, dot(momentum, this.forward)),
        mul(this.right, slip - clamp(slip * (1 - Math.exp(-14 * dt)), -limit, limit)));
      if (!throttle && !brake && this.speed < 0.15) this.velocity = { x: 0, z: 0 };
    }

    const previous = this.position;
    this.position = add(this.position, mul(this.velocity, dt));
    this.resolveGround(previous, dt);
    this.wheelTravel += this.forwardSpeed * dt;
    const settle = 1 - Math.exp(-dt * 8);
    this.bodyRoll += (clamp(-this.yawRate * forwardSpeed * 0.0045, -0.12, 0.12) - this.bodyRoll) * settle;
    this.bodyPitch += (clamp((forwardSpeed - previousAlong) / dt * 0.0035, -0.08, 0.07) - this.bodyPitch) * settle;
    this.resolveBuildings();
    this.resolveObjects(dt);
    this.resolveProps();
    for (const axis of ['x', 'z'] as const) if (Math.abs(this.position[axis]) > WORLD_LIMIT) {
      const edge = Math.sign(this.position[axis]);
      this.position[axis] = edge * WORLD_LIMIT;
      if (this.velocity[axis] * edge > 0) this.velocity[axis] *= -0.2;
    }
    this.projection = projectRoad(this.position);
    this.checkDrops();
    if (this.mode === 'delivery' && this.timeRemaining <= 0 && this.phase === 'driving') this.finish(false);
  }

  private resolveGround(previous: Vec2, dt: number) {
    let ground = groundHeight(this.position);
    if (ground - this.altitude > 0.8) {
      this.position = previous; ground = groundHeight(previous);
      this.velocity = mul(this.velocity, -0.25); this.collision(6);
    }
    const fallSpeed = this.verticalSpeed - GRAVITY * dt, flight = this.altitude + fallSpeed * dt;
    if (flight > ground + (this.airborne ? 0 : 0.04)) {
      this.altitude = flight; this.verticalSpeed = fallSpeed; this.airborne = true; this.airtime += dt;
      return;
    }
    if (this.airborne) {
      if (this.airtime > 0.45) {
        this.events.push({ type: 'landed', airtime: this.airtime });
        this.boostReserve = Math.min(100, this.boostReserve + this.airtime * 15);
      }
      this.airborne = false; this.airtime = 0; this.verticalSpeed = 0; this.bodyPitch = -0.07;
    } else {
      // Clipping the side of a ramp lifts the truck without turning the step into a launch.
      const climb = this.speed * 0.25;
      this.verticalSpeed = clamp((ground - this.altitude) / dt, -climb, climb);
    }
    this.altitude = ground;
  }

  private bounce(normal: Vec2) {
    const incoming = -dot(this.velocity, normal);
    if (incoming <= 0) return;
    this.velocity = add(this.velocity, mul(normal, incoming * 1.25));
    this.collision(incoming);
  }
  private resolveBuildings() {
    for (const building of COLLIDERS) {
      const dx = this.position.x - building.x, dz = this.position.z - building.z;
      const overlapX = building.width / 2 + 1.8 - Math.abs(dx), overlapZ = building.depth / 2 + 1.8 - Math.abs(dz);
      if (overlapX <= 0 || overlapZ <= 0) continue;
      const normal = overlapX < overlapZ ? { x: Math.sign(dx) || 1, z: 0 } : { x: 0, z: Math.sign(dz) || 1 };
      this.position = add(this.position, mul(normal, Math.min(overlapX, overlapZ) + 0.02));
      this.bounce(normal);
    }
    const delta = sub(this.position, FOUNTAIN);
    if (length(delta) < FOUNTAIN.radius + 1) {
      const normal = length(delta) > 0 ? normalize(delta) : { x: 1, z: 0 };
      this.position = add(FOUNTAIN, mul(normal, FOUNTAIN.radius + 1.02));
      this.bounce(normal);
    }
  }

  private resolveObjects(dt: number) {
    const clearance = this.altitude - elevation(this.position);
    for (const object of this.objects) {
      if (object.resolved) continue;
      if (object.pace) this.driveTraffic(object, dt);
      const delta = sub(this.position, object.position), radius = object.kind === 'bond' ? 4 : 3;
      if (dot(delta, delta) >= radius * radius) continue;
      if (object.kind === 'bond') {
        object.resolved = true; this.bonds++; this.boostReserve = Math.min(100, this.boostReserve + 18);
        this.events.push({ type: 'bond' });
      } else if (clearance < 1.8) {
        const normal = length(delta) > 0.001 ? normalize(delta) : mul(this.forward, -1);
        this.position = add(object.position, mul(normal, radius + 0.05));
        this.bounce(normal);
      }
    }
  }
  private driveTraffic(object: WorldObject, dt: number) {
    const ahead = sub(this.position, object.position), forward = forwardOf(object.heading), gap = dot(ahead, forward);
    if (gap > 0 && gap < 16 && Math.abs(dot(ahead, rightOf(forward))) < 3.5) return;
    object.distance += object.direction * object.pace * dt;
    const road = ROADS[object.road];
    if (object.road === 0) object.distance = (object.distance + road.length) % road.length;
    else if (object.distance < 0 || object.distance > road.length) {
      object.distance = clamp(object.distance, 0, road.length); object.direction = object.direction > 0 ? -1 : 1;
    }
    Object.assign(object, lanePose(object));
  }
  private resolveProps() {
    if (this.altitude - elevation(this.position) > 3) return;
    for (const prop of propsNear(this.position)) {
      if (this.smashed.has(prop.id) || length(sub(prop, this.position)) > 1.9) continue;
      this.smashed.add(prop.id);
      this.velocity = mul(this.velocity, prop.kind === 'tree' ? 0.86 : 0.93);
      this.events.push({ type: 'smash' });
    }
  }
  private collision(impact: number) {
    if (this.invulnerability > 0 || impact < 5) return;
    this.collisions++; this.invulnerability = 1;
    this.penalize();
    this.events.push({ type: 'collision' });
  }
  private checkDrops() {
    if (this.mode !== 'delivery') return;
    const reached = this.drops.find(drop => length(sub(drop, this.position)) < DROP_RADIUS);
    if (!reached) return;
    this.drops = this.drops.filter(drop => drop !== reached);
    if (!this.drops.length) { this.finish(true); return; }
    this.timeRemaining += DROP_BONUS_SECONDS;
    this.events.push({ type: 'drop', name: reached.name, remaining: this.drops.length });
    this.updateRoute();
  }
  private finish(delivered: boolean) { this.delivered = delivered; this.boosting = false; this.phase = 'finished'; this.events.push({ type: 'finish' }); }
}
