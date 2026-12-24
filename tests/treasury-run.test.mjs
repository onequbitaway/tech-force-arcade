import test from 'node:test';
import assert from 'node:assert/strict';
import { DrivingGame, neutralInput } from '../src/games/treasury-run/engine.ts';
import {
  BUILDINGS, DROP_SITES, PROPS, RAMPS, ROADS, add, angleWrap, clamp, findRoute, forwardOf, groundHeight, headingOf, length, mul, projectRoad, sub,
} from '../src/games/treasury-run/map.ts';
import { readGamepad } from '../src/games/treasury-run/input.ts';

function drive(game, seconds, controls = {}) {
  const input = { ...neutralInput(), ...controls };
  for (let frame = 0; frame < Math.round(seconds * 60); frame++) game.step(1 / 60, input);
}
function placed(position, heading = 0, speed = 0) {
  const game = new DrivingGame();
  game.start();
  Object.assign(game, { position: { ...position }, heading, altitude: groundHeight(position), velocity: mul(forwardOf(heading), speed), objects: [] });
  game.projection = projectRoad(position);
  return game;
}
const street = { x: 480, z: 700 };

test('launch, braking and reverse respond promptly', () => {
  const game = placed(street);
  drive(game, 3.2, { throttle: 1 });
  assert.ok(game.mph >= 60);
  const start = game.position;
  drive(game, 2, { brake: 1 });
  assert.ok(game.forwardSpeed <= 0 && length(sub(game.position, start)) < 50);
  drive(game, 1, { brake: 1 });
  assert.equal(game.gear, 'R');
  assert.ok(game.forwardSpeed < -6);
});

test('steering bites quickly, centres quickly and stays planted at every speed', () => {
  for (const speed of [10, 20, 30, 45]) {
    const game = placed(street, 0, speed);
    drive(game, 0.2, { steer: 1, throttle: 0.5 });
    const early = game.yawRate;
    drive(game, 0.3, { steer: 1, throttle: 0.5 });
    assert.ok(early > game.yawRate * 0.85, 'most of the turn arrives within 0.2 s at ' + speed);
    assert.ok(Math.abs(game.lateralSpeed) < 2.5);
    drive(game, 0.25, { throttle: 0.5 });
    assert.ok(Math.abs(game.yawRate) < 0.15);
  }
});

test('handbrake starts a drift that recovers without a spin', () => {
  const slip = handbrake => {
    const game = placed(street, 0, 28);
    drive(game, 0.7, { steer: 1, throttle: 1, handbrake });
    return game;
  };
  const drift = slip(true);
  assert.ok(Math.abs(drift.lateralSpeed) > 4 * Math.abs(slip(false).lateralSpeed));
  assert.ok(drift.drifting);
  drive(drift, 1.2, { throttle: 1 });
  assert.ok(Math.abs(drift.lateralSpeed) < 1 && Math.abs(drift.yawRate) < 0.1 && drift.speed > 20);
});

test('grass is drivable but has less grip and speed than asphalt', () => {
  const top = position => { const game = placed(position, 0); drive(game, 6, { throttle: 1 }); return game.speed; };
  const road = top(street), grass = top({ x: 960, z: 1000 });
  assert.ok(grass > 25 && grass < road);
});

test('a ramp launches the truck and it lands on its wheels', () => {
  const ramp = RAMPS[0], forward = forwardOf(ramp.heading);
  const game = placed(add(ramp, mul(forward, -30)), ramp.heading, 30);
  let highest = 0;
  for (let i = 0; i < 180; i++) { drive(game, 1 / 60, { throttle: 1 }); highest = Math.max(highest, game.altitude - groundHeight(game.position)); }
  assert.ok(highest > 2);
  assert.ok(game.events.some(event => event.type === 'landed' && event.airtime > 0.6));
  assert.equal(game.airborne, false);
});

test('the truck can cross open ground, and recovery returns it to the nearest road', () => {
  const game = placed({ x: -900, z: -900 }, 1, 20);
  drive(game, 2, { throttle: 1 });
  assert.ok(game.offRoad && game.projection.separation > 30);
  game.recover();
  assert.ok(game.projection.separation < 0.01);
  assert.equal(game.speed, 0);
});

test('Treasury wall collision bounces the vehicle and charges one penalty', () => {
  const game = placed({ x: 30, z: 60 }, 0, 20);
  Object.assign(game, { mode: 'delivery', timeRemaining: 50, drops: [DROP_SITES[0]] });
  drive(game, 0.5);
  assert.ok(game.position.z > 55 && game.velocity.z > 0);
  assert.equal(game.collisions, 1);
  assert.ok(Math.abs(47.5 - game.timeRemaining) < 0.01);
});

test('every road, drop and ramp runout is clear of buildings, and every drop is reachable', () => {
  const blocked = p => BUILDINGS.some(b => Math.abs(p.x - b.x) < b.width / 2 + 2 && Math.abs(p.z - b.z) < b.depth / 2 + 2);
  for (const road of ROADS) for (const point of road.points) assert.ok(!blocked(point), road.name);
  for (const ramp of RAMPS) for (const distance of [-40, -20, 20, 40, 60]) assert.ok(!blocked(add(ramp, mul(forwardOf(ramp.heading), distance))));
  for (const site of DROP_SITES) {
    const route = findRoute({ x: 39, z: 170 }, site);
    assert.ok(route.length > 5 && length(sub(route[0], { x: 39, z: 170 })) < 30, site.name);
  }
  assert.ok(PROPS.length > 500);
});

test('pause freezes countdown, motion and timer, and delivery expires', () => {
  const game = new DrivingGame();
  game.start('delivery');
  game.pause();
  drive(game, 1);
  assert.equal(game.countdown, 3);
  game.togglePause();
  drive(game, 4, { throttle: 1 });
  const { position, timeRemaining } = game;
  game.pause();
  drive(game, 1, { throttle: 1 });
  assert.deepEqual(game.position, position);
  assert.equal(game.timeRemaining, timeRemaining);
  game.togglePause();
  game.timeRemaining = 0.1;
  drive(game, 1);
  assert.equal(game.phase, 'finished');
  assert.equal(game.delivered, false);
  game.roam();
  assert.equal(game.phase, 'driving');
  assert.equal(game.mode, 'free');
});

test('drops count in any order, and free drive bonds do not carry into the score', () => {
  const game = new DrivingGame();
  game.start();
  game.bonds = 9;
  game.position = { x: 700, z: 480 };
  game.dispatch();
  assert.equal(game.bonds, 0);
  assert.deepEqual(game.position, { x: 700, z: 480 });
  drive(game, 3.1);
  for (const site of [...game.drops].reverse()) {
    assert.equal(game.phase, 'driving');
    game.position = { x: site.x, z: site.z };
    game.altitude = groundHeight(site);
    drive(game, 1 / 60);
  }
  assert.ok(game.delivered);
});

test('a driven delivery from the far side of the map finishes in time', () => {
  const game = new DrivingGame();
  game.start();
  game.position = { x: 1050, z: -600 };
  game.altitude = groundHeight(game.position);
  game.dispatch();
  for (let frame = 0; frame < 18000 && game.phase !== 'finished'; frame++) {
    const { route, position } = game;
    const gap = p => length(sub(p, position));
    let nearest = 0;
    route.forEach((p, i) => { if (gap(p) < gap(route[nearest])) nearest = i; });
    const bearing = reach => {
      const p = route.slice(nearest).find(each => gap(each) > reach) ?? route.at(-1);
      return angleWrap(headingOf(sub(p, position)) - game.heading);
    };
    const pace = Math.abs(bearing(game.speed * 1.7 + 10)) > 0.35 ? 14 : 34;
    game.step(1 / 60, {
      ...neutralInput(), steer: clamp(bearing(16 + game.speed * 0.55) * 2.2, -1, 1),
      throttle: Number(game.speed < pace), brake: Number(game.speed > pace + 3),
    });
  }
  assert.ok(game.delivered && game.timeRemaining > 0);
  assert.equal(game.score, 250000 + game.bonds * 10000 + Math.floor(game.timeRemaining) * 2500);
});

test('Xbox standard axes, analog triggers, bumpers, face buttons and D-pad', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad = { buttons, axes: [0.08, 0, -1, 1] };
  buttons[6].value = 0.25;
  buttons[7].value = 0.8;
  for (const i of [0, 1, 4]) buttons[i].pressed = true;
  assert.deepEqual(readGamepad(pad), {
    throttle: 0.8, brake: 0.25, steer: 0, cameraX: -1, cameraY: 1,
    boost: true, handbrake: true, lookBack: true,
  });
  buttons[0].pressed = false;
  buttons[5].pressed = true;
  pad.axes[0] = 1;
  assert.equal(readGamepad(pad).boost, true);
  assert.equal(readGamepad(pad).steer, 1);
  buttons[14].pressed = true;
  assert.equal(readGamepad(pad).steer, -1);
});
