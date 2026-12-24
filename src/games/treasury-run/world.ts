import * as THREE from 'three';
import { DuskSky, PixelPass } from './pixel';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  BUILDINGS, DROP_RADIUS, DROP_SITES, FOUNTAIN, MONUMENT, PROPS, RAMPS, ROADS, add, angleWrap, clamp, elevation, forwardOf, groundHeight,
  mul, projectRoad, rightOf, sampleRoad,
} from './map';
import type { Prop, Road, Vec2 } from './map';
import type { DrivingGame, DrivingInput } from './engine';

type Vehicle = {
  root: THREE.Group; body: THREE.Group; wheels: { pivot: THREE.Group; axle: THREE.Group; front: boolean }[];
  brakes: THREE.MeshStandardMaterial;
};
type BoxPlacement = { x: number; y: number; z: number; w: number; h: number; d: number; yaw?: number };

/** All scenery, vehicles, lighting, and decals are generated locally. No model or texture downloads. */
export class TreasuryWorld {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.4, 3600);
  private readonly pixels = new PixelPass();
  private pixelSize = 2;
  private readonly sky = new DuskSky();
  private readonly sun = new THREE.DirectionalLight(0xffa45e, 3.4);
  private readonly player: Vehicle;
  private readonly objects = new Map<number, THREE.Group>();
  private readonly signs = new Map<string, THREE.MeshBasicMaterial>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly textures = new Set<THREE.Texture>();
  private readonly resizeObserver: ResizeObserver;
  private readonly beacons = new Map<string, THREE.Group>();
  private propMeshes!: { trunks: THREE.InstancedMesh; foliage: THREE.InstancedMesh; posts: THREE.InstancedMesh; heads: THREE.InstancedMesh };
  private readonly fallen = new Map<number, { age: number; heading: number }>();
  private readonly cameraTarget = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private lookingBack = false;
  private cameraReady = false;
  private cameraHeading = 0;
  private cameraAltitude = 0;
  private cameraDistance = 11;
  private orbit = 0;
  private orbitHeight = 0;
  private lastPhase = '';
  private skidIndex = 0;
  private skidTime = 0;
  private readonly skidmarks: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  cameraMode: 'chase' | 'hood' = 'chase';
  private width = 1;
  private height = 1;
  private reducedMotion: boolean;
  private host: HTMLElement;

  constructor(host: HTMLElement, game: DrivingGame) {
    this.host = host;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.setAttribute('aria-label', '3D Treasury district and armored vehicle');
    this.host.appendChild(this.renderer.domElement);
    this.scene.fog = new THREE.FogExp2(0x7a3672, 0.0011);
    this.lighting();
    this.terrain();
    this.roads();
    this.district();
    this.vegetation();
    this.ramps();
    this.dropSites();
    this.player = this.vehicle(0x3fc472, true);
    this.scene.add(this.player.root);
    for (const object of game.objects) {
      let node: THREE.Group;
      if (object.kind === 'bond') node = this.bond();
      else if (object.kind === 'barrier') node = this.barrier();
      else node = this.vehicle(object.kind === 'sedan' ? 0xa84937 : 0xd7cdb8, object.kind === 'van').root;
      this.objects.set(object.id, node);
      this.scene.add(node);
    }
    const skidMaterial = new THREE.MeshBasicMaterial({ color: 0x222824, transparent: true, opacity: 0.24, depthWrite: false });
    this.skidmarks = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.32, 1.6), skidMaterial, 240);
    this.skidmarks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.skidmarks.frustumCulled = false;
    for (let i = 0; i < 240; i++) { this.dummy.scale.setScalar(0); this.dummy.updateMatrix(); this.skidmarks.setMatrixAt(i, this.dummy.matrix); }
    this.scene.add(this.skidmarks);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  private material(color: number, roughness = 0.75, metalness = 0): THREE.MeshStandardMaterial {
    const key = `${color}-${roughness}-${metalness}`;
    let material = this.materials.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness, metalness });
      this.materials.set(key, material);
    }
    return material;
  }

  private box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number,
    material: THREE.Material | number, rounded = false): THREE.Mesh {
    const geometry = rounded ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.1, h / 5)) : new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geometry, typeof material === 'number' ? this.material(material) : material);
    mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
    return mesh;
  }

  private batchBoxes(placements: BoxPlacement[], material: THREE.Material, castShadow = true) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, placements.length);
    const transform = new THREE.Object3D();
    placements.forEach((p, i) => {
      transform.position.set(p.x, p.y, p.z); transform.rotation.set(0, p.yaw ?? 0, 0); transform.scale.set(p.w, p.h, p.d);
      transform.updateMatrix(); mesh.setMatrixAt(i, transform.matrix);
    });
    mesh.castShadow = castShadow; mesh.receiveShadow = true; this.scene.add(mesh);
    return mesh;
  }

  private lighting() {
    this.scene.add(this.sky);
    this.scene.add(new THREE.HemisphereLight(0xa894ff, 0x5a3468, 3.1));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -85, right: 85, top: 85, bottom: -85, near: 10, far: 340 });
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.bias = -0.0001;
    this.scene.add(this.sun, this.sun.target);
  }

  private terrain() {
    const geometry = new THREE.PlaneGeometry(2700, 2700, 270, 270);
    geometry.rotateX(-Math.PI / 2);
    const positions = geometry.attributes.position, colors: number[] = [];
    const base = new THREE.Color();
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), z = positions.getZ(i);
      positions.setY(i, elevation({ x, z }) - 0.04);
      const variation = 0.94 + Math.sin(x * 0.031) * Math.cos(z * 0.027) * 0.055;
      base.setHex(0x3fae5c).multiplyScalar(variation); colors.push(base.r, base.g, base.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    ground.receiveShadow = true; this.scene.add(ground);
    const mountains = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 24, 12), this.material(0x4a2d6b), 28);
    const transform = new THREE.Object3D();
    for (let i = 0; i < 28; i++) {
      const angle = i / 28 * Math.PI * 2, radius = 1560 + Math.sin(i * 7) * 90, height = 60 + (i * 37 % 95);
      transform.position.set(Math.sin(angle) * radius, -20, Math.cos(angle) * radius);
      transform.rotation.y = i; transform.scale.set(240 + i % 4 * 45, height, 240 + i % 3 * 40);
      transform.updateMatrix(); mountains.setMatrixAt(i, transform.matrix);
    }
    this.scene.add(mountains);
  }

  private strip(road: Road, left: number, right: number, material: THREE.Material, height: number) {
    const vertices: number[] = [], indices: number[] = [], across = Math.max(1, Math.ceil((right - left) / 5));
    const count = Math.ceil(road.length / 8), closed = road === ROADS[0];
    for (let i = 0; i <= count; i++) {
      const sample = sampleRoad(road, closed && i === count ? 0 : road.length * i / count);
      for (let j = 0; j <= across; j++) {
        const p = add(sample.position, mul(sample.right, left + (right - left) * j / across));
        vertices.push(p.x, elevation(p) + height, p.z);
      }
      if (i < count) for (let j = 0; j < across; j++) {
        const n = i * (across + 1) + j, next = n + across + 1;
        indices.push(n, n + 1, next, n + 1, next + 1, next);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material); mesh.receiveShadow = true; this.scene.add(mesh);
  }

  private pavedRectangle(x: number, z: number, width: number, depth: number, material: THREE.Material) {
    const geo = new THREE.PlaneGeometry(width, depth, 20, 20); geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      p.setXYZ(i, p.getX(i) + x, elevation({ x: p.getX(i) + x, z: p.getZ(i) + z }) + 0.05, p.getZ(i) + z);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material); mesh.receiveShadow = true; this.scene.add(mesh);
  }

  private roads() {
    const lines: BoxPlacement[] = [], edges: BoxPlacement[] = [], whiteCurbs: BoxPlacement[] = [], redCurbs: BoxPlacement[] = [];
    ROADS.forEach((road, index) => {
      if (road.surface === 'dirt') {
        this.strip(road, -road.halfWidth, road.halfWidth, this.material(0x8a5a4c, 1), 0.07);
        return;
      }
      const half = road.halfWidth;
      this.strip(road, -half - 3.4, half + 3.4, this.material(0x7a6a94), 0.03);
      this.strip(road, -half, half, this.material(0x35305a, 0.96), 0.07 + index * 0.0015);
      const mark = (distance: number, offset: number, size: Pick<BoxPlacement, 'w' | 'h' | 'd'>, target: BoxPlacement[]) => {
        const s = sampleRoad(road, distance), p = add(s.position, mul(s.right, offset)), other = projectRoad(p, road);
        if (other.separation < other.road.halfWidth + 0.5) return;
        target.push({ x: p.x, y: elevation(p) + 0.1 + size.h / 3, z: p.z, yaw: -s.heading, ...size });
      };
      for (let d = 0; d < road.length; d += 9) {
        for (const offset of [-0.2, 0.2]) mark(d, offset, { w: 0.14, h: 0.02, d: 9 }, lines);
        for (const offset of [-7, 7]) mark(d, offset, { w: 0.17, h: 0.02, d: 3.6 }, lines);
        for (const offset of [-13.4, 13.4]) mark(d, offset, { w: 0.34, h: 0.02, d: 9 }, edges);
      }
      if (index === 0) for (let d = 0; d < road.length; d += 3.2) {
        for (const offset of [-14.6, 14.6]) mark(d, offset, { w: 0.8, h: 0.14, d: 3.22 }, Math.floor(d / 3.2) % 2 ? whiteCurbs : redCurbs);
      }
    });
    this.batchBoxes(lines, new THREE.MeshBasicMaterial({ color: 0xf5b840 }), false);
    this.batchBoxes(edges, new THREE.MeshBasicMaterial({ color: 0x2fb9d6 }), false);
    this.batchBoxes(whiteCurbs, this.material(0xf2dfc4), false);
    this.batchBoxes(redCurbs, this.material(0xd8452f), false);
    this.pavedRectangle(0, 112, 230, 116, this.material(0x71638f));
  }

  private ramps() {
    const deck = this.material(0xe08a34, 0.85), dirt = this.material(0xa8643f, 1), stripe = this.material(0xa64b3c);
    for (const r of RAMPS) {
      const root = new THREE.Group();
      root.position.set(r.x, elevation(r), r.z); root.rotation.y = -r.heading;
      const profile = new THREE.Shape();
      profile.moveTo(-r.length / 2, -0.8); profile.lineTo(-r.length / 2, 0); profile.lineTo(r.length / 2, r.height);
      profile.lineTo(r.length / 2, -0.8); profile.closePath();
      const paved = projectRoad(r).separation < 14;
      const wedge = new THREE.Mesh(new THREE.ExtrudeGeometry(profile, { depth: r.width, bevelEnabled: false }), paved ? deck : dirt);
      wedge.rotation.y = Math.PI / 2; wedge.position.x = -r.width / 2;
      wedge.castShadow = true; wedge.receiveShadow = true; root.add(wedge);
      const slope = Math.atan2(r.height, r.length);
      for (const x of [-r.width / 2 + 0.4, r.width / 2 - 0.4]) {
        this.box(root, 0.5, 0.05, r.length, x, r.height / 2 + 0.03, 0, stripe).rotation.x = slope;
      }
      this.sign(root, 'EXPEDITE', 0, r.height * 0.55, -r.length / 2 - 0.03, 6, 1, '#efe0bb', '#a64b3c', Math.PI);
      this.scene.add(root);
    }
  }

  private dropSites() {
    const glow = new THREE.MeshBasicMaterial({ color: 0xc8372d, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const paint = new THREE.MeshBasicMaterial({ color: 0xc8372d, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
    for (const site of DROP_SITES) {
      const beacon = new THREE.Group(); beacon.position.set(site.x, elevation(site), site.z);
      const column = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 170, 20, 1, true), glow); column.position.y = 85;
      const ring = new THREE.Mesh(new THREE.RingGeometry(DROP_RADIUS - 1.4, DROP_RADIUS, 48), paint);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.35; beacon.add(column, ring); beacon.visible = false;
      this.beacons.set(site.name, beacon); this.scene.add(beacon);
      const near = projectRoad(site), sign = new THREE.Group();
      const p = add(site, mul(rightOf(near.forward), near.road.halfWidth + 6));
      sign.position.set(p.x, elevation(p), p.z); sign.rotation.y = -Math.atan2(near.forward.x, -near.forward.z);
      for (const x of [-3.4, 3.4]) this.box(sign, 0.3, 4, 0.3, x, 2, 0, 0x3a3563);
      this.box(sign, 8, 1.8, 0.3, 0, 4.2, 0, 0x355c4c);
      for (const side of [1, -1]) this.sign(sign, site.name.toUpperCase(), 0, 4.2, side * 0.17, 7.6, 1.4, '#eee3c7', '#355c4c', side > 0 ? 0 : Math.PI);
      this.scene.add(sign);
    }
  }

  private district() {
    const treasury = new THREE.Group(), y = elevation({ x: 0, z: 0 });
    treasury.position.y = y; this.scene.add(treasury);
    const stone = this.material(0xb79aa8), trim = this.material(0xe6c3a4);
    this.box(treasury, 143, 3, 80, 0, 0, 0, 0x8a7396);
    this.box(treasury, 138, 22, 74, 0, 12, 0, stone);
    this.box(treasury, 143, 1.6, 78, 0, 24, 0, trim);
    this.box(treasury, 145, 0.7, 80, 0, 25.3, 0, trim);
    for (let i = 0; i < 5; i++) this.box(treasury, 151 - i * 3, 0.45, 13 - i * 2, 0, 0.5 + i * 0.45, 43 + i * 0.8, trim);
    const columns = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.1, 1.45, 18, 12), trim, 26);
    const transform = new THREE.Object3D();
    for (let i = 0; i < 26; i++) {
      transform.position.set(-65 + i * 5.2, 12, 41); transform.updateMatrix(); columns.setMatrixAt(i, transform.matrix);
      this.box(treasury, 3.2, 0.8, 3.2, -65 + i * 5.2, 3.2, 41, trim);
      this.box(treasury, 3.4, 0.7, 3.4, -65 + i * 5.2, 21.3, 41, trim);
    }
    columns.castShadow = true; columns.receiveShadow = true; treasury.add(columns);
    this.box(treasury, 140, 2, 10, 0, 23, 41, trim);
    const pediment = new THREE.Shape(); pediment.moveTo(-40, 0); pediment.lineTo(0, 10); pediment.lineTo(40, 0); pediment.closePath();
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(pediment, { depth: 10, bevelEnabled: false }), trim);
    roof.position.set(0, 25.7, 32); roof.castShadow = true; treasury.add(roof);
    const windows: BoxPlacement[] = [];
    for (let i = 0; i < 25; i++) for (let row = 0; row < 3; row++) {
      for (const z of [-37.1, 37.1]) windows.push({ x: -63 + i * 5.2, y: y + 5 + row * 5.4, z, w: 2.1, h: 3.2, d: 0.12 });
    }
    this.batchBoxes(windows, new THREE.MeshBasicMaterial({ color: 0xffb93f }), false);
    this.sign(treasury, 'UNITED STATES TREASURY', 0, 23.3, 46.1, 69, 1.9, '#efe5c8', '#394d40');
    this.flag(treasury, 0, 36, 0);
    const walls: BoxPlacement[][] = [[], [], [], []], roofs: BoxPlacement[] = [], panes: BoxPlacement[][] = [[], [], []], piers: BoxPlacement[] = [];
    BUILDINGS.slice(1).forEach((b, index) => {
      const base = elevation(b) - 1.2, depth = b.height + 1.2;
      walls[index % 4].push({ x: b.x, y: base + depth / 2, z: b.z, w: b.width, h: depth, d: b.depth });
      roofs.push({ x: b.x, y: base + depth, z: b.z, w: b.width + 1.6, h: 1.1, d: b.depth + 1.6 });
      roofs.push({ x: b.x + b.width * 0.12, y: base + depth + 2, z: b.z, w: b.width * 0.35, h: 3.2, d: b.depth * 0.35 });
      for (let h = 4.5; h < b.height - 2; h += 5) panes[(index * 7 + Math.round(h * 3)) % 5 < 2 ? 0 : b.height > 46 ? 2 : 1].push({ x: b.x, y: base + 1.2 + h, z: b.z, w: b.width + 0.16, h: 2.7, d: b.depth + 0.16 });
      for (let i = 0; i <= 6; i++) {
        piers.push({ x: b.x + (i / 6 - 0.5) * (b.width - 1.8), y: base + depth / 2, z: b.z, w: 1.6, h: depth, d: b.depth + 0.7 });
        piers.push({ x: b.x, y: base + depth / 2, z: b.z + (i / 6 - 0.5) * (b.depth - 1.8), w: b.width + 0.7, h: depth, d: 1.6 });
      }
    });
    walls.forEach((group, i) => this.batchBoxes(group, this.material([0x5b4a86, 0x453f7d, 0x7a4f77, 0x66558f][i])));
    this.batchBoxes(piers, this.material(0x76629c), false);
    this.batchBoxes(roofs, this.material(0x9079ac), false);
    panes.forEach((group, i) => this.batchBoxes(group, new THREE.MeshBasicMaterial({ color: [0x2a2352, 0xf0a035, 0x35bfe0][i] }), false));
    const fountain = new THREE.Group(); fountain.position.set(FOUNTAIN.x, elevation(FOUNTAIN), FOUNTAIN.z); this.scene.add(fountain);
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(16, 17, 1.1, 48), trim); basin.position.y = 0.5; basin.receiveShadow = true; fountain.add(basin);
    const water = new THREE.Mesh(new THREE.CircleGeometry(14.8, 48), new THREE.MeshBasicMaterial({ color: 0x2fb4d8 }));
    water.rotation.x = -Math.PI / 2; water.position.y = 1.1; fountain.add(water);
    this.box(fountain, 3.8, 3.4, 3.8, 0, 2.7, 0, stone);
    const seal = new THREE.Mesh(new THREE.IcosahedronGeometry(3.1, 1), new THREE.MeshBasicMaterial({ color: 0xffc64a }));
    seal.position.y = 6.2; fountain.add(seal);
    // Washington Monument on the National Mall.
    const monument = new THREE.Group(); monument.position.set(MONUMENT.x, elevation(MONUMENT), MONUMENT.z);
    this.box(monument, 7, 76, 7, 0, 38, 0, trim);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(5, 9, 4), trim); tip.rotation.y = Math.PI / 4; tip.position.y = 80; monument.add(tip);
    this.scene.add(monument);
  }

  private flag(parent: THREE.Group, x: number, y: number, z: number) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 16, 8), this.material(0xaaa899, 0.3, 0.7));
    pole.position.set(x, y, z); parent.add(pole);
    const texture = this.canvasTexture(260, 140, ctx => {
      for (let i = 0; i < 13; i++) { ctx.fillStyle = i % 2 ? '#ece2cd' : '#a7443a'; ctx.fillRect(0, i * 140 / 13, 260, 140 / 13 + 1); }
      ctx.fillStyle = '#35465a'; ctx.fillRect(0, 0, 106, 76);
      ctx.fillStyle = '#ece2cd';
      for (let row = 0; row < 5; row++) for (let col = 0; col < 6; col++) ctx.fillRect(8 + col * 16, 8 + row * 14, 3, 3);
    });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.8), new THREE.MeshStandardMaterial({ map: texture, side: THREE.DoubleSide, roughness: 1 }));
    flag.position.set(x + 4.5, y + 5, z); parent.add(flag);
  }

  private vegetation() {
    const trees = PROPS.filter(prop => prop.kind === 'tree').length, lamps = PROPS.length - trees;
    const box = () => new THREE.BoxGeometry(1, 1, 1);
    this.propMeshes = {
      trunks: new THREE.InstancedMesh(new THREE.CylinderGeometry(0.32, 0.55, 4, 6), this.material(0x5a3547), trees),
      foliage: new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), this.material(0x2aa45a), trees),
      posts: new THREE.InstancedMesh(box(), this.material(0x3a3563, 0.45, 0.4), lamps),
      heads: new THREE.InstancedMesh(box(), new THREE.MeshBasicMaterial({ color: 0xffd977 }), lamps),
    };
    PROPS.forEach(prop => this.setProp(prop, 0, 0));
    for (const mesh of Object.values(this.propMeshes)) {
      mesh.castShadow = true; mesh.computeBoundingSphere(); this.scene.add(mesh);
    }
  }

  private readonly propIndex = new Map<number, number>();
  private setProp(prop: Prop, tilt: number, heading: number) {
    if (!this.propIndex.size) {
      const counts = { tree: 0, lamp: 0 };
      for (const each of PROPS) this.propIndex.set(each.id, counts[each.kind]++);
    }
    const index = this.propIndex.get(prop.id)!, { trunks, foliage, posts, heads } = this.propMeshes;
    const root = new THREE.Object3D(), part = new THREE.Object3D(); root.add(part);
    root.position.set(prop.x, elevation(prop), prop.z); root.rotation.order = 'YXZ'; root.rotation.set(-tilt, -heading, 0);
    const write = (mesh: THREE.InstancedMesh, x: number, y: number, scale: [number, number, number], yaw: number) => {
      part.position.set(x * Math.cos(yaw), y, -x * Math.sin(yaw)); part.rotation.y = yaw; part.scale.set(...scale);
      root.updateMatrixWorld(true); mesh.setMatrixAt(index, part.matrixWorld); mesh.instanceMatrix.needsUpdate = true;
    };
    if (prop.kind === 'tree') {
      write(trunks, 0, 2, [1, 1, 1], 0);
      write(foliage, 0, 6, [2.9 + prop.id % 3 * 0.4, 3.4 + prop.id % 4 * 0.4, 3], prop.id);
    } else {
      const yaw = -prop.heading + heading;
      write(posts, 0, 5, [0.22, 10, 0.22], yaw);
      write(heads, -1.3, 10, [2.8, 0.22, 0.65], yaw);
    }
  }
  private updateProps(game: DrivingGame, dt: number) {
    if (this.fallen.size > game.smashed.size) {
      for (const id of this.fallen.keys()) this.setProp(PROPS[id], 0, 0);
      this.fallen.clear();
    }
    for (const id of game.smashed) {
      let state = this.fallen.get(id);
      if (!state) { state = { age: 0, heading: game.heading }; this.fallen.set(id, state); }
      if (state.age >= 0.7) continue;
      state.age = Math.min(0.7, state.age + dt);
      this.setProp(PROPS[id], (state.age / 0.7) ** 2 * 1.5, state.heading);
    }
  }

  private vehicle(color: number, armored: boolean): Vehicle {
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const paint = this.material(color, 0.35, 0.45), glass = this.material(0x243b44, 0.12, 0.45), trim = this.material(0x25302f, 0.6);
    const wheels: Vehicle['wheels'] = [];
    const brakes = new THREE.MeshStandardMaterial({ color: 0xa72116, emissive: 0xc93216, emissiveIntensity: 0.5, roughness: 0.35 });
    this.box(body, 2.25, 0.55, 4.6, 0, 0.85, 0, paint, true);
    if (armored) {
      this.box(body, 2.25, 1.65, 2.75, 0, 1.75, 0.7, paint, true);
      this.box(body, 2.16, 1.25, 1.55, 0, 1.65, -1.45, paint, true);
      this.box(body, 2.05, 0.45, 0.85, 0, 1.14, -2.1, paint, true);
      this.box(body, 1.85, 0.66, 0.06, 0, 1.86, -2.245, glass).rotation.x = -0.1;
      this.box(body, 0.06, 0.62, 1.08, -1.09, 1.91, -1.43, glass);
      this.box(body, 0.06, 0.62, 1.08, 1.09, 1.91, -1.43, glass);
      for (const x of [-0.49, 0.49]) this.box(body, 0.76, 0.54, 0.025, x, 2.06, 2.09, glass);
      this.box(body, 0.025, 1.42, 0.03, 0, 1.65, 2.1, trim);
      for (const side of [-1, 1]) {
        this.sign(body, 'U.S. TREASURY', side * 1.13, 1.83, 0.76, 2.36, 0.46, '#355c49', '#e6cf94', side * Math.PI / 2);
      }
      this.sign(body, '$', 0, 1.48, 2.115, 0.8, 0.8, '#e6cf94', '#355c49');
      this.sign(body, 'TR–01', 0, 0.87, 2.35, 0.65, 0.2, '#304a3c', '#e6dcc1');
      this.box(body, 1.6, 0.12, 1.5, 0, 2.64, 0.2, 0x8c9a84, true);
    } else {
      this.box(body, 1.9, 0.9, 2.55, 0, 1.4, 0.2, paint, true);
      this.box(body, 1.72, 0.6, 0.04, 0, 1.5, -1.09, glass).rotation.x = -0.24;
      this.box(body, 1.72, 0.55, 0.04, 0, 1.5, 1.49, glass).rotation.x = 0.24;
      for (const x of [-0.97, 0.97]) this.box(body, 0.035, 0.62, 2.05, x, 1.5, 0.2, glass);
    }
    for (const side of [-1, 1]) {
      this.box(body, 0.28, 0.26, 0.4, side * 1.23, 1.75, -1.65, trim, true);
      this.box(body, 0.4, 0.25, 0.06, side * 0.86, 0.98, 2.32, brakes);
      const headlight = new THREE.MeshStandardMaterial({ color: 0xffe3aa, emissive: 0xffcf7e, emissiveIntensity: 0.7 });
      this.box(body, 0.6, 0.24, 0.08, side * 0.7, 1.1, -2.37, headlight);
    }
    this.box(body, 2.32, 0.18, 0.23, 0, 0.66, 2.35, 0xb6baaa, true);
    this.box(body, 2.28, 0.2, 0.2, 0, 0.71, -2.39, 0x737e76, true);
    this.box(body, 0.7, 0.3, 0.04, 0, 1.07, -2.39, trim);
    for (const x of [-1.14, 1.14]) for (const z of [-1.6, 1.5]) {
      const pivot = new THREE.Group(), axle = new THREE.Group();
      pivot.position.set(x, 0.56, z); pivot.add(axle); root.add(pivot);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.35, 18), this.material(0x202624, 0.95));
      tire.rotation.z = Math.PI / 2; tire.castShadow = true; axle.add(tire);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.37, 10), this.material(0xaeb5ac, 0.25, 0.8));
      rim.rotation.z = Math.PI / 2; axle.add(rim);
      this.box(axle, 0.4, 0.1, 0.55, 0, 0, 0, 0x59665f);
      wheels.push({ pivot, axle, front: z < 0 });
    }
    return { root, body, wheels, brakes };
  }

  private bond(): THREE.Group {
    const group = new THREE.Group();
    this.box(group, 2.4, 1.15, 0.12, 0, 0, 0, this.material(0xbda264, 0.25, 0.6), true);
    this.sign(group, '$10,000', 0, 0, 0.071, 2.25, 0.95, '#f1dfab', '#406247');
    this.sign(group, '$10,000', 0, 0, -0.071, 2.25, 0.95, '#f1dfab', '#406247', Math.PI);
    return group;
  }

  private barrier(): THREE.Group {
    const group = new THREE.Group();
    for (const x of [-1.8, 1.8]) this.box(group, 0.25, 1.4, 0.7, x, 0.7, 0, 0x5a6058);
    this.box(group, 4.6, 0.8, 0.25, 0, 1.3, 0, 0xd7bc93);
    for (let i = 0; i < 6; i++) this.box(group, 0.32, 0.8, 0.27, -2.05 + i * 0.8, 1.3, 0, 0xa64b3c).rotation.z = -0.3;
    this.sign(group, 'RED TAPE', 0, 1.3, 0.15, 1.8, 0.45, '#703c31', '#efe0bb');
    return group;
  }

  private canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) draw(ctx);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy()); this.textures.add(texture);
    return texture;
  }

  private sign(parent: THREE.Object3D, text: string, x: number, y: number, z: number, width: number, height: number,
    ink: string, background: string, rotation = 0) {
    const key = [text, ink, background, width, height].join('/');
    let material = this.signs.get(key);
    if (!material) {
      const texture = this.canvasTexture(512, Math.max(64, Math.round(512 * height / width)), ctx => {
        const w = ctx.canvas.width, h = ctx.canvas.height; ctx.fillStyle = background; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = ink; ctx.font = `bold ${Math.min(h * 0.65, w / Math.max(1, text.length) * 1.45)}px monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, w / 2, h / 2, w * 0.94);
      });
      material = new THREE.MeshBasicMaterial({ map: texture });
      this.signs.set(key, material);
    }
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    plane.position.set(x, y, z); plane.rotation.y = rotation; parent.add(plane);
  }

  onResize?: () => void;

  reduceQuality() {
    if (this.pixelSize < 4) { this.pixelSize++; this.resize(); }
    else this.renderer.shadowMap.enabled = false;
  }

  resize() {
    this.width = Math.max(1, this.host.clientWidth); this.height = Math.max(1, this.host.clientHeight);
    const columns = Math.ceil(this.width / this.pixelSize), rows = Math.ceil(this.height / this.pixelSize);
    this.renderer.setSize(columns, rows, false); this.pixels.setSize(columns, rows);
    this.camera.aspect = this.width / this.height; this.camera.updateProjectionMatrix();
    this.onResize?.();
  }

  cycleCamera() { this.cameraMode = this.cameraMode === 'chase' ? 'hood' : 'chase'; this.cameraReady = false; }
  resetCamera() { this.cameraReady = false; this.orbit = 0; this.orbitHeight = 0; }

  update(game: DrivingGame, dt: number, clock: number, input: DrivingInput) {
    const title = game.phase === 'title', p = game.position, f = game.forward, r = game.right;
    const baseY = game.altitude;
    this.player.root.position.set(p.x, baseY + 0.09, p.z);
    this.player.root.rotation.y = -game.heading;
    const slope = game.airborne ? clamp(game.verticalSpeed / Math.max(12, game.speed), -0.3, 0.3)
      : (groundHeight(add(p, mul(f, 1.7))) - groundHeight(add(p, mul(f, -1.7)))) / 3.4;
    const sideSlope = game.airborne ? 0 : (elevation(add(p, mul(r, 1))) - elevation(add(p, mul(r, -1)))) / 2;
    const tilt = 1 - Math.exp(-dt * 14), chassis = this.player.root.rotation;
    chassis.order = 'YXZ';
    chassis.x += (clamp(slope, -0.4, 0.4) - chassis.x) * tilt; chassis.z += (sideSlope - chassis.z) * tilt;
    this.player.body.rotation.set(game.bodyPitch, 0, game.bodyRoll);
    this.player.body.position.y = game.offRoad && !game.airborne && game.speed > 3 && !this.reducedMotion ? Math.sin(clock * 33) * 0.025 : 0;
    for (const wheel of this.player.wheels) {
      wheel.pivot.rotation.y = wheel.front ? -game.steeringAngle : 0;
      wheel.axle.rotation.x = -game.wheelTravel / 0.54;
    }
    this.player.brakes.emissiveIntensity = game.braking ? 2.8 : 0.4;
    for (const object of game.objects) {
      const node = this.objects.get(object.id);
      if (!node) continue;
      const { position, heading, kind } = object;
      node.visible = !object.resolved && Math.hypot(position.x - p.x, position.z - p.z) < (kind === 'bond' ? 260 : 420);
      if (!node.visible) continue;
      node.position.set(position.x, elevation(position) + (kind === 'bond' ? 1.8 + Math.sin(clock * 2 + object.id) * 0.2 : 0.09), position.z);
      node.rotation.y = kind === 'bond' ? clock * 0.75 + object.id : -heading;
    }
    for (const [name, beacon] of this.beacons) beacon.visible = game.drops.some(drop => drop.name === name);
    this.updateProps(game, dt);
    this.sun.position.set(p.x - 120, baseY + 95, p.z - 105); this.sun.target.position.set(p.x, baseY, p.z);
    if (this.lookingBack !== input.lookBack) {
      this.lookingBack = input.lookBack;
      this.cameraReady = false;
    }
    if (game.phase !== this.lastPhase && (title || this.lastPhase === 'title')) this.cameraReady = false;
    this.lastPhase = game.phase;
    if (title) {
      const angle = this.reducedMotion ? 0.95 : 0.95 + Math.sin(clock * 0.1) * 0.18;
      const portrait = this.width < 800;
      const radius = portrait ? 12 : 8;
      this.cameraTarget.set(p.x + radius * Math.cos(angle), baseY + 3, p.z + radius * Math.sin(angle));
      this.lookTarget.set(p.x, baseY + 1.5, p.z);
      this.camera.fov = 47;
      this.camera.setViewOffset(this.width, this.height, portrait ? 0 : -this.width * 0.17,
        portrait ? this.height * 0.23 : -this.height * 0.06, this.width, this.height);
    } else {
      if (this.camera.view?.enabled) this.camera.clearViewOffset();
      if (Math.abs(input.cameraX) > 0.05) this.orbit += input.cameraX * dt * 2.3;
      else this.orbit *= Math.exp(-dt * 3);
      if (Math.abs(input.cameraY) > 0.05) this.orbitHeight = clamp(this.orbitHeight - input.cameraY * dt * 2, -0.5, 1.4);
      else this.orbitHeight *= Math.exp(-dt * 3);
      // Follow travel through a drift, and keep a rigid follow distance so speed never makes the truck surge on screen.
      const slip = game.forwardSpeed > 6 ? clamp(Math.atan2(game.lateralSpeed, game.forwardSpeed), -0.7, 0.7) : 0;
      if (!this.cameraReady) {
        this.cameraHeading = game.heading; this.cameraAltitude = baseY; this.cameraDistance = 11 + (this.reducedMotion ? 0 : game.speed * 0.045);
      }
      this.cameraHeading = angleWrap(this.cameraHeading + angleWrap(game.heading + slip * 0.55 - this.cameraHeading) * (1 - Math.exp(-dt * 7)));
      this.cameraAltitude += (baseY - this.cameraAltitude) * (1 - Math.exp(-dt * (game.airborne ? 5 : 11)));
      this.cameraDistance += (11 + (this.reducedMotion ? 0 : game.speed * 0.045) - this.cameraDistance) * (1 - Math.exp(-dt * 3));
      const hood = this.cameraMode === 'hood' && !input.lookBack;
      const cameraForward = forwardOf((hood ? game.heading : this.cameraHeading) + this.orbit + (input.lookBack ? Math.PI : 0));
      if (hood) {
        this.cameraTarget.set(p.x + f.x * 1.1, baseY + 2.22, p.z + f.z * 1.1);
        this.lookTarget.set(p.x + cameraForward.x * 45, baseY + 2.35 + (Math.tan(this.player.root.rotation.x) * 40) + this.orbitHeight * 5, p.z + cameraForward.z * 45);
      } else {
        const cp = add(p, mul(cameraForward, -this.cameraDistance));
        this.cameraTarget.set(cp.x, Math.max(this.cameraAltitude + 4.6 + this.orbitHeight * 3, groundHeight(cp) + 1.8), cp.z);
        this.lookTarget.set(p.x + cameraForward.x * 7, this.cameraAltitude * 0.6 + baseY * 0.4 + 1.5, p.z + cameraForward.z * 7);
      }
      this.keepCameraClear(p);
      this.camera.fov += ((this.reducedMotion ? 60 : 58 + game.speed * 0.2 + (game.boosting ? 5 : 0)) - this.camera.fov) * Math.min(1, dt * 4);
    }
    this.player.root.visible = title || this.cameraMode === 'chase' || input.lookBack;
    this.camera.position.copy(this.cameraTarget);
    this.cameraReady = !title;
    this.camera.lookAt(this.lookTarget);
    this.camera.updateProjectionMatrix();
    if ((game.drifting || game.handbraking && game.speed > 7) && !game.airborne && !game.offRoad && game.phase === 'driving') {
      this.skidTime += dt;
      if (this.skidTime > 0.035) {
        this.skidTime = 0;
        for (const side of [-1, 1]) {
          const point = add(add(p, mul(f, -1.5)), mul(r, side * 1.13));
          this.dummy.position.set(point.x, groundHeight(point) + 0.11, point.z);
          this.dummy.rotation.order = 'YXZ'; this.dummy.rotation.set(-Math.PI / 2, -game.heading, 0);
          this.dummy.scale.set(1, 1, 1); this.dummy.updateMatrix();
          this.skidmarks.setMatrixAt(this.skidIndex++ % 240, this.dummy.matrix);
        }
        this.skidmarks.instanceMatrix.needsUpdate = true;
      }
    }
    this.sky.position.copy(this.camera.position);
    this.pixels.render(this.renderer, this.scene, this.camera);
  }

  /** Pull the chase camera in front of any building between it and the truck. */
  private keepCameraClear(p: Vec2) {
    const target = this.cameraTarget, dx = target.x - p.x, dz = target.z - p.z;
    let reach = 1;
    for (const b of BUILDINGS) {
      if (Math.abs(b.x - p.x) > 110 || Math.abs(b.z - p.z) > 90) continue;
      const slab = (origin: number, delta: number, center: number, half: number): [number, number] => {
        if (Math.abs(delta) < 1e-6) return Math.abs(origin - center) < half ? [-Infinity, Infinity] : [Infinity, -Infinity];
        const a = (center - half - origin) / delta, c = (center + half - origin) / delta;
        return [Math.min(a, c), Math.max(a, c)];
      };
      const [enterX, leaveX] = slab(p.x, dx, b.x, b.width / 2 + 0.9), [enterZ, leaveZ] = slab(p.z, dz, b.z, b.depth / 2 + 0.9);
      const enter = Math.max(enterX, enterZ);
      if (enter >= 0 && enter <= Math.min(leaveX, leaveZ)) reach = Math.min(reach, enter);
    }
    if (reach < 1) target.set(p.x + dx * Math.max(0.12, reach), target.y + (1 - reach) * 2, p.z + dz * Math.max(0.12, reach));
  }

  dispose() {
    this.resizeObserver.disconnect();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.scene.traverse(node => {
      if (node instanceof THREE.InstancedMesh) node.dispose();
      if (node instanceof THREE.Mesh) {
        geometries.add(node.geometry);
        (Array.isArray(node.material) ? node.material : [node.material]).forEach(material => materials.add(material));
      }
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    this.textures.forEach(texture => texture.dispose());
    this.sun.shadow.dispose(); this.pixels.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}
