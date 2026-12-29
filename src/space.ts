import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp, makeGlow, noRaycast, seeded } from './effects';
import type { Fighter } from './fighter';
import type { SoundEngine } from './audio';

interface Drone {
  group: THREE.Group;
  ring: THREE.Mesh;
  alive: boolean;
  respawn: number;
  phase: number;
  baseX: number;
  baseY: number;
}

interface Explosion {
  group: THREE.Group;
  flash: THREE.Sprite;
  debris: THREE.Mesh[];
  velocities: THREE.Vector3[];
  ring: THREE.Mesh;
  age: number;
  active: boolean;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(g => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const key of Object.keys(n.attributes)) {
      if (key !== 'position' && key !== 'normal') n.deleteAttribute(key);
    }
    if (!n.getAttribute('normal')) n.computeVertexNormals();
    return n;
  });
  const result = mergeGeometries(normalized, false)!;
  for (const g of parts) g.dispose();
  return result;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function wedge(width: number, length: number, height: number, yOffset: number) {
  // Triangular capital-ship hull, with the bow pointing toward +Z.
  const shape = new THREE.Shape();
  shape.moveTo(0, length * 0.5);
  shape.lineTo(-width * 0.5, -length * 0.5);
  shape.lineTo(width * 0.5, -length * 0.5);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: height, bevelEnabled: true, bevelThickness: height * 0.18,
    bevelSize: width * 0.025, bevelSegments: 1, steps: 1,
  });
  g.rotateX(Math.PI / 2);
  g.translate(0, yOffset + height, 0);
  return g;
}

function createStarDestroyer(): THREE.Group {
  const ship = new THREE.Group();
  const rnd = seeded(77);
  const hull: THREE.BufferGeometry[] = [];
  hull.push(wedge(62, 140, 7, -3.5));
  hull.push(wedge(48, 116, 5, 3.5).translate(0, 0, -10));
  hull.push(wedge(32, 88, 5, 8).translate(0, 0, -23));
  hull.push(wedge(50, 120, 5, -10).translate(0, 0, -8));
  hull.push(box(60, 12, 8, 0, 0, -69));

  // Stepped command tower and lateral bridge.
  hull.push(box(19, 7, 20, 0, 15, -43));
  hull.push(box(12, 10, 12, 0, 22, -45));
  hull.push(box(34, 4, 12, 0, 28, -45));
  hull.push(box(25, 3, 9, 0, 31, -45));
  for (const s of [-1, 1]) {
    const dome = new THREE.SphereGeometry(3.4, 16, 10);
    dome.translate(s * 9, 35, -45);
    hull.push(dome);
  }

  // Surface trenches and greebles follow the taper of the hull.
  for (let i = 0; i < 260; i++) {
    const z = -66 + rnd() * 116;
    const half = 30 * (70 - z) / 140;
    const x = (rnd() * 2 - 1) * half * 0.88;
    const inner = Math.abs(x) / Math.max(half, 1);
    const y = inner < 0.35 && z < 20 ? 13.5 : inner < 0.65 && z < 40 ? 9 : 4;
    hull.push(box(0.8 + rnd() * 3.8, 0.5 + rnd() * 1.8, 1 + rnd() * 6, x, y, z));
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const z = -62 + i * 9;
      const x = s * 30 * (70 - z) / 140;
      hull.push(box(2.2, 2.4, 8.5, x, 0, z));
    }
  }
  const material = new THREE.MeshStandardMaterial({ color: 0x59616b, metalness: 0.55, roughness: 0.62, flatShading: true });
  const body = new THREE.Mesh(merge(hull), material);
  ship.add(body);

  const engineMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.5, 3.0), toneMapped: false });
  for (let i = -2; i <= 2; i++) {
    const r = Math.abs(i) === 2 ? 2.4 : 3.8;
    const e = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.15, 3, 20), engineMat);
    e.rotation.x = Math.PI / 2;
    e.position.set(i * 10, 0, -74);
    ship.add(e);
    const glow = makeGlow(0x4b9dff, r * 5, 0.8);
    glow.position.set(i * 10, 0, -76);
    ship.add(glow);
  }

  const lights: number[] = [];
  for (let i = 0; i < 180; i++) {
    const z = -66 + rnd() * 120;
    const s = rnd() > 0.5 ? 1 : -1;
    lights.push(s * 30.5 * (70 - z) / 140, (rnd() - 0.5) * 2.5, z);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
  ship.add(new THREE.Points(lg, new THREE.PointsMaterial({ color: 0xffd9a0, size: 0.85, transparent: true, opacity: 0.8 })));
  noRaycast(ship);
  return ship;
}

export class SpaceWorld {
  readonly group = new THREE.Group();
  score = 0;
  kills = 0;
  hull = 100;
  wave = 1;
  over = false;
  hitFlash = 0;
  damageFlash = 0;
  position = new THREE.Vector3();
  private stars!: THREE.Points;
  private starPositions!: Float32Array;
  private streaks!: THREE.LineSegments;
  private streakPositions!: Float32Array;
  private asteroids: THREE.Mesh[] = [];
  private drones: Drone[] = [];
  private explosions: Explosion[] = [];
  private destroyer: THREE.Group;
  private time = 0;
  private rnd = seeded(194);
  private invulnerable = 0;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private nebula!: THREE.Mesh;

  constructor(scene: THREE.Scene, private audio: SoundEngine) {
    scene.add(this.group);
    this.group.visible = false;
    this.createStars();
    this.createNebula();

    this.destroyer = createStarDestroyer();
    this.destroyer.position.set(-78, 35, 250);
    this.destroyer.rotation.set(0.12, 2.25, -0.16);
    this.destroyer.scale.setScalar(1.25);
    this.group.add(this.destroyer);

    const second = this.destroyer.clone();
    second.position.set(175, 65, 390);
    second.rotation.set(-0.08, -1.9, 0.12);
    second.scale.setScalar(0.7);
    this.group.add(second);

    // Distant planet with a softly illuminated limb.
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(65, 64, 48),
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: `varying vec3 vP; varying vec3 vN;
          void main(){ vP=position; vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `varying vec3 vP; varying vec3 vN;
          void main(){
            vec3 p=normalize(vP);
            float bands=sin(p.y*24.0+sin(p.x*7.0+p.z*4.0)*1.8+sin(p.y*51.0)*0.35);
            float fine=sin(p.y*95.0+sin(p.z*13.0)*2.0)*0.5;
            vec3 col=mix(vec3(0.10,0.16,0.22),vec3(0.38,0.43,0.46),0.5+0.25*bands+0.08*fine);
            float light=clamp(dot(p,normalize(vec3(-0.7,0.45,-0.55))),0.0,1.0);
            gl_FragColor=vec4(col*(0.035+light*0.85),1.0);
          }`,
      }),
    );
    planet.position.set(210, -70, 520);
    this.group.add(planet);

    this.createAsteroids();
    this.createDrones();
    this.createExplosions();
    this.reset();
  }

  private createStars() {
    const count = 4200;
    this.starPositions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // Distribute most stars across a large celestial sphere.
      const u = this.rnd() * 2 - 1;
      const a = this.rnd() * Math.PI * 2;
      const r = 650 + this.rnd() * 150;
      const s = Math.sqrt(1 - u * u);
      this.starPositions.set([Math.cos(a) * s * r, u * r, Math.sin(a) * s * r], i * 3);
      const c = new THREE.Color().setHSL(0.55 + this.rnd() * 0.12, 0.25, 0.65 + this.rnd() * 0.35);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.starPositions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({
      size: 1.65, sizeAttenuation: false, vertexColors: true,
      transparent: true, opacity: 0.95, depthWrite: false,
    }));
    this.stars.frustumCulled = false;
    this.group.add(this.stars);

    const n = 260;
    this.streakPositions = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) this.resetStreak(i, true);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.streakPositions, 3));
    this.streaks = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({
      color: 0x8bbce0, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.streaks.frustumCulled = false;
    this.group.add(this.streaks);
  }

  private resetStreak(i: number, initial = false) {
    let x = (this.rnd() * 2 - 1) * 100;
    let y = (this.rnd() * 2 - 1) * 65;
    if (Math.abs(x) < 12 && Math.abs(y) < 10) x += x < 0 ? -15 : 15;
    const z = initial ? -30 + this.rnd() * 330 : 180 + this.rnd() * 150;
    this.streakPositions.set([x, y, z, x, y, z + 1], i * 6);
  }

  private createNebula() {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        float hash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float noise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
                mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        float fbm(vec3 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = p * 2.03 + 11.7;
            a *= 0.5;
          }
          return v;
        }
        void main() {
          vec3 d = normalize(vDir);
          float n = fbm(d * 3.2 + 4.0);
          float m = fbm(d * 5.0 - 3.0);
          float cloud = smoothstep(0.38, 0.85, n);
          vec3 col = vec3(0.002, 0.004, 0.012);
          col += mix(vec3(0.012, 0.035, 0.085), vec3(0.065, 0.025, 0.09), m) * cloud;
          float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          col += dither * 0.0015;
          gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
        }`,
    });
    this.nebula = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), material);
    this.nebula.renderOrder = -10;
    this.group.add(this.nebula);
  }

  private createAsteroids() {
    const material = new THREE.MeshStandardMaterial({ color: 0x77716b, roughness: 0.94, metalness: 0.08, flatShading: true });
    const geometries: THREE.BufferGeometry[] = [];
    for (let j = 0; j < 5; j++) {
      const geo = new THREE.IcosahedronGeometry(1, 2);
      const p = geo.getAttribute('position');
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const n = 1 + 0.16 * Math.sin(v.x * 4.1 + j) * Math.cos(v.y * 3.7 - j) + 0.10 * Math.sin(v.z * 6.3 + v.x * 2.0 + j * 2);
        v.multiplyScalar(n);
        p.setXYZ(i, v.x, v.y, v.z);
      }
      geo.computeVertexNormals();
      geometries.push(geo);
    }
    for (let i = 0; i < 65; i++) {
      const m = new THREE.Mesh(geometries[i % geometries.length], material);
      this.placeAsteroid(m, true);
      this.asteroids.push(m);
      this.group.add(m);
    }
  }

  private placeAsteroid(m: THREE.Mesh, initial = false) {
    const angle = this.rnd() * Math.PI * 2;
    // Keep the central flight corridor relatively clear, with occasional hazards.
    const radius = 16 + Math.pow(this.rnd(), 0.8) * 100;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * 0.62;
    const z = initial ? -20 + this.rnd() * 360 : 230 + this.rnd() * 130;
    const s = 0.6 + Math.pow(this.rnd(), 2.2) * 4.5;
    m.position.set(x, y, z);
    m.scale.set(s * (0.8 + this.rnd() * 0.5), s * (0.7 + this.rnd() * 0.4), s * (0.8 + this.rnd() * 0.5));
    m.rotation.set(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6);
    m.userData.spin = new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).multiplyScalar(0.4);
    m.userData.radius = s;
  }

  private createDrones() {
    const bodyGeo = new THREE.OctahedronGeometry(0.85, 1);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8b929b, metalness: 0.8, roughness: 0.32 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x252b32, metalness: 0.7, roughness: 0.4 });
    const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.65, 0.12), toneMapped: false });
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.38, 0.12), transparent: true, opacity: 0.9, toneMapped: false });
    for (let i = 0; i < 9; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      group.add(body);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.075, 8, 48), ringMat);
      group.add(ring);
      const outer = new THREE.Mesh(new THREE.TorusGeometry(1.65, 0.12, 6, 6), darkMat);
      outer.rotation.y = Math.PI / 2;
      group.add(outer);
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), coreMat);
      core.position.z = -0.72;
      group.add(core);
      for (const s of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 0.65), darkMat);
        fin.position.x = s * 1.05;
        group.add(fin);
      }
      const glow = makeGlow(0xff6a25, 2.5, 0.55);
      group.add(glow);
      noRaycast(group);
      this.group.add(group);
      const d: Drone = { group, ring, alive: true, respawn: 0, phase: 0, baseX: 0, baseY: 0 };
      this.drones.push(d);
    }
  }

  private spawnDrone(d: Drone, initialIndex?: number) {
    d.alive = true;
    d.group.visible = true;
    d.phase = this.rnd() * Math.PI * 2;
    if (initialIndex === 0) {
      d.baseX = 0;
      d.baseY = 1.2;
      d.group.position.set(0, 1.2, 42);
    } else {
      d.baseX = clamp(this.position.x + (this.rnd() * 2 - 1) * 17, -23, 23);
      d.baseY = clamp(this.position.y + (this.rnd() * 2 - 1) * 10, -11, 12);
      d.group.position.set(d.baseX, d.baseY, initialIndex !== undefined ? 55 + initialIndex * 15 : 125 + this.rnd() * 65);
    }
  }

  private createExplosions() {
    const debrisGeo = new THREE.TetrahedronGeometry(0.22);
    for (let i = 0; i < 14; i++) {
      const group = new THREE.Group();
      const flash = makeGlow(0xffa348, 5, 1);
      group.add(flash);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.018, 6, 48),
        new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      group.add(ring);
      const debris: THREE.Mesh[] = [];
      const velocities: THREE.Vector3[] = [];
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 1.0, 0.25), transparent: true, toneMapped: false });
      for (let j = 0; j < 12; j++) {
        const d = new THREE.Mesh(debrisGeo, mat);
        group.add(d);
        debris.push(d);
        velocities.push(new THREE.Vector3());
      }
      group.visible = false;
      noRaycast(group);
      this.group.add(group);
      this.explosions.push({ group, flash, debris, velocities, ring, age: 0, active: false });
    }
  }

  reset() {
    this.score = 0;
    this.kills = 0;
    this.hull = 100;
    this.wave = 1;
    this.over = false;
    this.hitFlash = 0;
    this.damageFlash = 0;
    this.invulnerable = 0;
    this.position.set(0, 0, 0);
    this.yaw = this.pitch = this.roll = 0;
    this.drones.forEach((d, i) => this.spawnDrone(d, i));
    for (const e of this.explosions) { e.active = false; e.group.visible = false; }
  }

  // Choose a target close to the forward flight axis for gentle targeting assistance.
  getAim(fighter: Fighter): THREE.Vector3 {
    let best: Drone | null = null;
    let bestScore = Infinity;
    for (const d of this.drones) {
      if (!d.alive) continue;
      const p = d.group.position;
      const dz = p.z - fighter.root.position.z;
      if (dz < 2 || dz > 180) continue;
      const dx = p.x - fighter.root.position.x;
      const dy = p.y - (fighter.root.position.y + 0.6);
      const angular = Math.hypot(dx, dy) / dz;
      if (angular < 0.115) {
        const score = angular * 2 + dz / 1500;
        if (score < bestScore) { bestScore = score; best = d; }
      }
    }
    if (best) {
      const p = best.group.position.clone();
      // Lead the target slightly as it approaches.
      const closingSpeed = this.currentSpeed + 3;
      const travel = Math.max(0, p.z - fighter.root.position.z) / (75 + closingSpeed);
      p.z -= closingSpeed * travel;
      return p;
    }
    return new THREE.Vector3(
      fighter.root.position.x - this.yaw * 100,
      fighter.root.position.y + 0.6 - this.pitch * 100,
      fighter.root.position.z + 100,
    );
  }

  private currentSpeed = 20;

  get attitude() { return { yaw: this.yaw, pitch: this.pitch, roll: this.roll }; }

  update(dt: number, fighter: Fighter, input: { yaw: number; pitch: number; roll: number }, throttle: number, boost: number) {
    this.time += dt;
    const active = !this.over;
    const speed = active ? 15 + throttle * 25 + boost * 48 : 0;
    this.currentSpeed = speed;

    // Positive yaw input means turning toward the pilot's left (+X).
    this.yaw = damp(this.yaw, active ? input.yaw : 0, 6, dt);
    this.pitch = damp(this.pitch, active ? input.pitch : 0, 6, dt);
    const bank = clamp(-input.yaw * 0.65 + input.roll * 0.85, -1.2, 1.2);
    this.roll = damp(this.roll, active ? bank : 0, 5, dt);

    if (active) {
      const lateral = 12 + boost * 5;
      this.position.x = clamp(this.position.x + this.yaw * lateral * dt, -25, 25);
      this.position.y = clamp(this.position.y + this.pitch * lateral * 0.8 * dt, -12, 13);
    }
    fighter.root.position.copy(this.position);
    fighter.root.position.y += Math.sin(this.time * 1.7) * 0.08;
    // Forward is +Z. Rotation about X by a negative angle raises +Z.
    fighter.root.rotation.set(-this.pitch * 0.24, this.yaw * 0.30, 0, 'YXZ');
    fighter.root.rotateZ(this.roll);

    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.8);

    for (const a of this.asteroids) {
      a.position.z -= speed * dt;
      const spin = a.userData.spin as THREE.Vector3;
      a.rotation.x += spin.x * dt;
      a.rotation.y += spin.y * dt;
      if (a.position.z < -8) this.placeAsteroid(a);
      if (active && this.invulnerable <= 0) {
        const dx = a.position.x - this.position.x;
        const dy = a.position.y - this.position.y;
        const dz = a.position.z - this.position.z;
        const r = (a.userData.radius as number) * 0.8 + 2.0;
        if (Math.abs(dz) < r && Math.abs(dx) < r + 1.2 && Math.abs(dy) < r + 1.0) {
          this.damage(18);
          this.explode(a.position.clone(), 0.8);
          this.placeAsteroid(a);
        }
      }
    }

    for (const d of this.drones) {
      if (!d.alive) {
        d.respawn -= dt;
        if (d.respawn <= 0 && active) this.spawnDrone(d);
        continue;
      }
      d.group.position.z -= (speed + (active ? 3 : 0)) * dt;
      d.group.position.x = d.baseX + Math.sin(this.time * 0.9 + d.phase) * 0.8;
      d.group.position.y = d.baseY + Math.cos(this.time * 1.1 + d.phase) * 0.55;
      d.ring.rotation.z += dt * 1.5;
      if (d.group.position.z < -5) {
        this.spawnDrone(d);
      } else if (active && Math.abs(d.group.position.z - this.position.z) < 2.2 &&
        Math.hypot(d.group.position.x - this.position.x, d.group.position.y - this.position.y) < 3.0) {
        this.damage(10);
        this.destroyDrone(d, false);
      }
    }

    const segment = new THREE.Line3();
    const closest = new THREE.Vector3();
    for (const b of fighter.bolts) {
      if (!b.alive) continue;
      segment.set(b.prev, b.mesh.position);
      for (const d of this.drones) {
        if (!d.alive) continue;
        segment.closestPointToPoint(d.group.position, true, closest);
        if (closest.distanceToSquared(d.group.position) < 2.25 * 2.25) {
          b.alive = false;
          b.mesh.visible = false;
          this.destroyDrone(d, true);
          break;
        }
      }
      if (!b.alive) continue;
      for (const a of this.asteroids) {
        const r = (a.userData.radius as number) * 0.85;
        if (Math.abs(a.position.z - b.mesh.position.z) > r + 12) continue;
        segment.closestPointToPoint(a.position, true, closest);
        if (closest.distanceToSquared(a.position) < r * r) {
          b.alive = false;
          b.mesh.visible = false;
          this.explode(closest.clone(), 0.65);
          this.placeAsteroid(a);
          this.score += 25;
          this.hitFlash = 1;
          break;
        }
      }
    }

    for (const e of this.explosions) {
      if (!e.active) continue;
      e.age += dt;
      const u = e.age / 1.15;
      if (u >= 1) { e.active = false; e.group.visible = false; continue; }
      e.group.position.z -= speed * dt * 0.35;
      e.flash.scale.setScalar(2 + u * 6);
      e.flash.material.opacity = Math.pow(1 - u, 2);
      e.ring.scale.setScalar(0.5 + u * 3.5);
      (e.ring.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.45;
      e.debris.forEach((d, i) => {
        d.position.addScaledVector(e.velocities[i], dt);
        d.rotation.x += dt * 5;
        d.rotation.y += dt * 3;
        (d.material as THREE.MeshBasicMaterial).opacity = 1 - u;
      });
    }

    const n = this.streakPositions.length / 6;
    for (let i = 0; i < n; i++) {
      const k = i * 6;
      this.streakPositions[k + 2] -= speed * dt;
      if (this.streakPositions[k + 2] < -40) this.resetStreak(i);
      const z = this.streakPositions[k + 2];
      this.streakPositions[k + 5] = z + 0.3 + speed * (0.025 + boost * 0.065);
    }
    this.streaks.geometry.attributes.position.needsUpdate = true;
    (this.streaks.material as THREE.LineBasicMaterial).opacity = 0.18 + boost * 0.5 + throttle * 0.12;
    this.stars.position.copy(this.position).multiplyScalar(0.15);
    this.destroyer.position.x = -78 + Math.sin(this.time * 0.025) * 8;
  }

  private destroyDrone(d: Drone, award: boolean) {
    d.alive = false;
    d.group.visible = false;
    d.respawn = 1.0 + this.rnd() * 0.8;
    this.explode(d.group.position.clone(), 1);
    if (award) {
      this.kills++;
      this.score += 100;
      this.wave = 1 + Math.floor(this.kills / 10);
      this.hitFlash = 1;
    }
  }

  private damage(amount: number) {
    if (this.invulnerable > 0 || this.over) return;
    this.hull = Math.max(0, this.hull - amount);
    this.invulnerable = 1.2;
    this.damageFlash = 1;
    this.audio.explosion();
    if (this.hull <= 0) this.over = true;
  }

  explode(position: THREE.Vector3, scale: number) {
    const e = this.explosions.find(x => !x.active) ?? this.explosions[0];
    e.active = true;
    e.age = 0;
    e.group.visible = true;
    e.group.position.copy(position);
    e.group.scale.setScalar(scale);
    e.debris.forEach((d, i) => {
      d.position.set(0, 0, 0);
      e.velocities[i].set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize().multiplyScalar(3 + this.rnd() * 7);
    });
    this.audio.explosion();
  }

  markers(camera: THREE.Camera, width: number, height: number) {
    const result: { x: number; y: number; distance: number }[] = [];
    for (const d of this.drones) {
      if (!d.alive) continue;
      const p = d.group.position.clone().project(camera);
      if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue;
      result.push({ x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height, distance: d.group.position.distanceTo(camera.position) });
    }
    return result;
  }
}
