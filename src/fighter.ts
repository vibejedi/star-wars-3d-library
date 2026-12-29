import * as THREE from 'three';
import { PARTS, PART_MAP, type PartId } from './data';
import { clamp, damp, makeGlow, makePlume, noRaycast, type Plume } from './effects';
import type { SoundEngine } from './audio';

type Side = 'port' | 'starboard';
const SIDES: Side[] = ['port', 'starboard'];

interface PartUniforms {
  uTime: THREE.IUniform<number>;
  uDim: THREE.IUniform<number>;
  uSelect: THREE.IUniform<number>;
  uEffect: THREE.IUniform<number>;
  uSolar: THREE.IUniform<number>;
  uPower: THREE.IUniform<number>;
}

export interface PartState {
  id: PartId;
  obj: THREE.Object3D;
  base: THREE.Vector3;
  baseQ: THREE.Quaternion;
  center: THREE.Vector3;
  radius: number;
  size: THREE.Vector3;
  meshes: THREE.Mesh[];
  uniforms: PartUniforms;
  sep: number;
  vel: number;
  target: number;
  unlock: number;
  returning: boolean;
  test: number;
}

interface Emissive {
  mat: THREE.MeshStandardMaterial;
  base: number;
  color: THREE.Color;
}

export interface Bolt {
  mesh: THREE.Group;
  velocity: THREE.Vector3;
  prev: THREE.Vector3;
  life: number;
  alive: boolean;
}

export interface DriveState {
  throttle: number;
  boost: number;
  yaw: number;
  pitch: number;
  roll: number;
  space: boolean;
}

const EMISSIVE_NAMES = [
  'emissive_reactor_core', 'emissive_ion_exhaust', 'emissive_maneuvering_thrusters',
  'emissive_cannon_tips', 'emissive_cockpit_screens', 'emissive_fuel_gauge',
] as const;

export class Fighter {
  readonly root: THREE.Group;
  readonly parts = new Map<PartId, PartState>();
  readonly nodes = new Map<string, THREE.Object3D>();
  readonly emissives = new Map<string, Emissive>();
  readonly bolts: Bolt[] = [];
  explode = 0;
  selected: PartId | null = null;
  isolated: PartId | null = null;
  power = 1;
  heat = 0;
  surge = 0;
  fuel = 100;
  synchronized = false;
  shots = 0;
  onPowerChange?: (online: boolean) => void;

  private manual = new Map<PartId, boolean>();
  private online = true;
  private time = 0;
  private coreAngle = 0;
  private coreBase = new THREE.Quaternion();
  private barrels = new Map<Side, { obj: THREE.Object3D; base: THREE.Vector3; axis: THREE.Vector3; x: number; v: number; flash: number }>();
  private plumes: Plume[] = [];
  private maneuver: { side: Side; plume: Plume; level: number; puff: number }[] = [];
  private reactorLight = new THREE.PointLight(0x20c8ff, 3, 7, 2);
  private cockpitLight = new THREE.PointLight(0x40ff80, 0.5, 2.8, 2);
  private cockpitRed = new THREE.PointLight(0xff3020, 0.25, 2.2, 2);
  private muzzleLights: THREE.PointLight[] = [];
  private muzzleGlows: THREE.Sprite[] = [];
  private engineLight = new THREE.PointLight(0x168cff, 1, 5, 2);
  private canvas = document.createElement('canvas');
  private screenTex: THREE.CanvasTexture;
  private screenTimer = 0;
  private displays: THREE.Mesh[] = [];
  private conduits = new THREE.Group();
  private conduitCurves: THREE.CatmullRomCurve3[] = [];
  private conduitParticles: THREE.Sprite[] = [];
  private conduitRings: THREE.Mesh[] = [];
  private conduitLines: THREE.Line[] = [];
  private conduitLevel = 1;
  private cooldown = 0;
  private nextSide: Side = 'port';
  private lastLockSound = -1;
  private lastDetachSound = -1;
  private boltGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.5, 8);
  private boltOuterGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.9, 8);
  private keyLight: THREE.DirectionalLight;

  constructor(gltfScene: THREE.Object3D, private scene: THREE.Scene, private audio: SoundEngine, keyLight: THREE.DirectionalLight) {
    this.keyLight = keyLight;
    const found = gltfScene.getObjectByName('TIE_ln_Fighter');
    if (!found) throw new Error('The model is missing TIE_ln_Fighter.');
    this.root = new THREE.Group();
    this.root.name = 'FighterController';
    this.root.add(gltfScene);
    scene.add(this.root);
    this.root.updateMatrixWorld(true);

    this.canvas.width = 1024;
    this.canvas.height = 512;
    this.screenTex = new THREE.CanvasTexture(this.canvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenTex.anisotropy = 4;

    const required = [
      ...PARTS.map(p => p.id),
      'cockpit_interior_displays', 'solar_ionization_reactor_core',
      'twin_ion_engines_exhaust_port', 'twin_ion_engines_exhaust_starboard',
      'twin_ion_engines_maneuver_port', 'twin_ion_engines_maneuver_starboard',
      'laser_cannons_barrel_port', 'laser_cannons_barrel_starboard',
      'laser_cannons_tip_port', 'laser_cannons_tip_starboard',
      'fuel_and_power_cells_gauges',
    ];
    for (const name of required) {
      const n = found.getObjectByName(name);
      if (!n) throw new Error(`The model is missing required node: ${name}`);
      this.nodes.set(name, n);
    }
    const sourceMaterials = new Map<string, THREE.MeshStandardMaterial>();
    found.traverse(o => {
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          sourceMaterials.set(m.name, m as THREE.MeshStandardMaterial);
        }
      }
    });
    for (const name of EMISSIVE_NAMES) {
      if (!sourceMaterials.has(name)) throw new Error(`The model is missing required material: ${name}`);
    }

    for (const info of PARTS) {
      const obj = this.node(info.id);
      const uniforms: PartUniforms = {
        uTime: { value: 0 }, uDim: { value: 0 }, uSelect: { value: 0 },
        uEffect: { value: 0 }, uSolar: { value: 0 }, uPower: { value: 1 },
      };
      const meshes: THREE.Mesh[] = [];
      const clones = new Map<string, THREE.MeshStandardMaterial>();
      obj.traverse(o => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        meshes.push(mesh);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.partId = info.id;

        const geometry = mesh.geometry;
        const pos = geometry.getAttribute('position');
        const rest = new Float32Array(pos.count * 3);
        const matrix = new THREE.Matrix4().copy(this.root.matrixWorld).invert().multiply(mesh.matrixWorld);
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
          rest[i * 3] = v.x; rest[i * 3 + 1] = v.y; rest[i * 3 + 2] = v.z;
        }
        geometry.setAttribute('tieRest', new THREE.BufferAttribute(rest, 3));

        const convert = (original: THREE.Material) => {
          const src = original as THREE.MeshStandardMaterial;
          let owner = mesh as THREE.Object3D;
          let key = src.uuid;
          // Paired emissive nodes animate independently.
          while (owner !== obj.parent && owner) {
            if (owner.userData.clone_material_for_independent_animation) {
              key += ':' + owner.uuid;
              break;
            }
            if (!owner.parent) break;
            owner = owner.parent;
          }
          let m = clones.get(key);
          if (!m) {
            m = src.clone();
            m.name = src.name;
            // Preserve baked 2K Ambient Occlusion and tune studio HDRI reflection response for clearcoat & bare metal
            if (m.aoMap) m.aoMapIntensity = 1.0;
            for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap]) {
              if (tex) { tex.anisotropy = 8; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; }
            }
            if (!(EMISSIVE_NAMES as readonly string[]).includes(src.name)) {
              m.envMapIntensity = 1.08;
            }
            clones.set(key, m);
            this.patchMaterial(m, info.id, uniforms);
            if ((EMISSIVE_NAMES as readonly string[]).includes(src.name)) {
              const e = { mat: m, base: m.emissiveIntensity, color: m.emissive.clone() };
              this.emissives.set(owner.userData.clone_material_for_independent_animation ? owner.name : src.name, e);
              if (!this.emissives.has(src.name)) this.emissives.set(src.name, e);
            }
          }
          return m;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
      });

      const box = new THREE.Box3().setFromObject(obj);
      const center = this.root.worldToLocal(box.getCenter(new THREE.Vector3()));
      const size = box.getSize(new THREE.Vector3());
      this.parts.set(info.id, {
        id: info.id, obj, base: obj.position.clone(), baseQ: obj.quaternion.clone(),
        center, radius: size.length() * 0.5, size, meshes, uniforms,
        sep: 0, vel: 0, target: 0, unlock: 0, returning: false, test: 0,
      });
    }

    this.coreBase.copy(this.node('solar_ionization_reactor_core').quaternion);
    this.setupEffects();
    this.drawScreens();
  }

  get screenCanvas(): HTMLCanvasElement { return this.canvas; }

  node(name: string): THREE.Object3D {
    const n = this.nodes.get(name);
    if (!n) throw new Error(`Unknown node ${name}`);
    return n;
  }

  part(id: PartId): PartState {
    return this.parts.get(id)!;
  }

  private patchMaterial(m: THREE.MeshStandardMaterial, id: PartId, u: PartUniforms) {
    const wing = id === 'solar_wing_port' || id === 'solar_wing_starboard';
    const pylon = id === 'wing_strut_pylons';
    const screen = m.name === 'emissive_cockpit_screens';
    const fuel = m.name === 'emissive_fuel_gauge';
    const reactor = m.name === 'emissive_reactor_core';

    m.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, u);
      shader.uniforms.uScreen = { value: this.screenTex };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 tieRest;\nvarying vec3 vTieRest;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTieRest = tieRest;');

      let extra = '';
      if (wing) extra += `
        float solarWave = pow(0.5 + 0.5 * sin(vTieRest.y * 1.65 + abs(vTieRest.z) * 0.85 - uTime * 2.1), 10.0);
        vec2 cell = vec2(vTieRest.z, vTieRest.y) * vec2(2.1, 2.1);
        vec2 grid = abs(fract(cell) - 0.5);
        float lines = smoothstep(0.465, 0.5, max(grid.x, grid.y));
        float radial = length(vTieRest.yz);
        float inward = pow(0.5 + 0.5 * sin(radial * 3.0 + uTime * 3.2), 14.0);
        totalEmissiveRadiance += vec3(0.025, 0.32, 0.65) * (solarWave * 0.055 + lines * solarWave * 0.12 + inward * 0.018 + uEffect * (0.12 + solarWave * 0.4)) * uSolar * uPower;
      `;
      if (pylon) extra += `
        float flow = pow(0.5 + 0.5 * sin(abs(vTieRest.x) * 4.2 + uTime * 5.0), 18.0);
        float channel = exp(-pow((vTieRest.y + 0.02) * 3.0, 2.0));
        totalEmissiveRadiance += vec3(0.02, 0.40, 0.75) * flow * (0.10 + channel * 0.30 + uEffect * 0.8) * uPower;
      `;
      if (screen) extra += `
        vec2 screenUV = vec2((0.973 - vTieRest.z) / 0.701, (vTieRest.y - 0.618) / 0.488);
        vec3 liveScreen = texture2D(uScreen, clamp(screenUV, 0.0, 1.0)).rgb;
        totalEmissiveRadiance = mix(totalEmissiveRadiance, liveScreen * emissive * 1.8 * length(totalEmissiveRadiance + vec3(0.001)) / max(length(emissive), 0.001), 0.65);
      `;
      if (fuel) extra += `
        float pressure = 0.72 + 0.28 * sin(vTieRest.y * 18.0 - uTime * 5.0 + vTieRest.z * 4.0);
        totalEmissiveRadiance *= pressure;
      `;
      if (reactor) extra += `
        float plasma = 0.86 + 0.14 * sin(vTieRest.x * 24.0 + uTime * 8.0) * sin(vTieRest.y * 21.0 - uTime * 6.3);
        totalEmissiveRadiance *= plasma;
      `;

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vTieRest;
          uniform float uTime;
          uniform float uDim;
          uniform float uSelect;
          uniform float uEffect;
          uniform float uSolar;
          uniform float uPower;
          uniform sampler2D uScreen;`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + extra)
        .replace('#include <opaque_fragment>', `
          float tieFresnel = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 3.0);
          outgoingLight += vec3(0.05, 0.42, 0.65) * tieFresnel * uSelect * 0.32;
          float tieLum = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
          outgoingLight = mix(outgoingLight, vec3(tieLum) * 0.12, uDim * 0.88);
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => `tie-${wing ? 'wing' : pylon ? 'pylon' : screen ? 'screen' : fuel ? 'fuel' : reactor ? 'reactor' : 'base'}`;
  }

  private anchor(name: string, child: THREE.Object3D) {
    this.node(name).add(child);
    return child;
  }

  private setupEffects() {
    const core = this.node('solar_ionization_reactor_core');
    // Keep lights outside rotating geometry so their positions remain stable.
    const reactor = this.node('solar_ionization_reactor');
    this.root.updateMatrixWorld(true);
    const coreWorld = core.getWorldPosition(new THREE.Vector3());
    reactor.add(this.reactorLight);
    this.reactorLight.position.copy(reactor.worldToLocal(coreWorld.clone()));

    const cockpit = this.node('cockpit_interior');
    cockpit.add(this.cockpitLight, this.cockpitRed);
    this.cockpitLight.position.copy(cockpit.worldToLocal(this.root.localToWorld(new THREE.Vector3(0, 0.85, 0.75))));
    this.cockpitRed.position.copy(cockpit.worldToLocal(this.root.localToWorld(new THREE.Vector3(0.35, 0.35, 0.65))));

    // A readable live instrument panel supplements the irregular original display surfaces.
    const panelMat = new THREE.MeshBasicMaterial({ map: this.screenTex, color: new THREE.Color(1.25, 1.25, 1.25), toneMapped: true });
    const housing = new THREE.MeshStandardMaterial({ color: 0x171c20, metalness: 0.75, roughness: 0.38 });
    for (let i = 0; i < 2; i++) {
      const holder = new THREE.Group();
      holder.userData.effect = true;
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.26, 0.035), housing);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.225), panelMat);
      panel.position.z = 0.019;
      holder.add(back, panel);
      // One display faces the pilot; the other is visible from the front when the cockpit is removed.
      const p = i === 0 ? new THREE.Vector3(0.30, 0.86, 0.62) : new THREE.Vector3(0.26, 0.86, 0.62);
      holder.position.copy(cockpit.worldToLocal(this.root.localToWorld(p)));
      holder.rotation.y = i === 0 ? Math.PI / 2 : -Math.PI / 2;
      cockpit.add(holder);
      noRaycast(holder);
      this.displays.push(panel);
    }

    for (const side of SIDES) {
      const plume = makePlume(0x168cff, 0.16, new THREE.Vector3(0, 0, -1));
      this.anchor('twin_ion_engines_exhaust_' + side, plume.group);
      this.plumes.push(plume);

      const mp = makePlume(0x42bfff, 0.075, new THREE.Vector3(side === 'port' ? 1 : -1, 0, 0));
      this.anchor('twin_ion_engines_maneuver_' + side, mp.group);
      this.maneuver.push({ side, plume: mp, level: 0, puff: 0 });

      const barrel = this.node('laser_cannons_barrel_' + side);
      const axisData = barrel.userData.animation_axis_gltf as number[] | undefined;
      const axis = axisData ? new THREE.Vector3().fromArray(axisData).normalize() : new THREE.Vector3(0, 0, -1);
      this.barrels.set(side, { obj: barrel, base: barrel.position.clone(), axis, x: 0, v: 0, flash: 0 });

      const light = new THREE.PointLight(0x35ff55, 0, 4.5, 2);
      this.anchor('laser_cannons_tip_' + side, light);
      this.muzzleLights.push(light);
      const glow = makeGlow(0x45ff60, 0.65, 0);
      this.anchor('laser_cannons_tip_' + side, glow);
      this.muzzleGlows.push(glow);
    }
    const engines = this.node('twin_ion_engines');
    engines.add(this.engineLight);
    this.engineLight.position.copy(engines.worldToLocal(this.root.localToWorld(new THREE.Vector3(0, 0, -2.35))));

    this.root.add(this.conduits);
    const ringGeo = new THREE.TorusGeometry(0.105, 0.018, 8, 32);
    for (const sign of [1, -1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sign * 3.18, 0.25, 0.30),
        new THREE.Vector3(sign * 2.65, 0.57, 0.43),
        new THREE.Vector3(sign * 1.95, 0.60, 0.40),
        new THREE.Vector3(sign * 1.40, 0.35, 0.20),
        new THREE.Vector3(sign * 0.85, 0.12, -0.05),
        new THREE.Vector3(sign * 0.15, 0.05, -0.30),
      ]);
      this.conduitCurves.push(curve);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(48)),
        new THREE.LineBasicMaterial({ color: 0x159bd0, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      this.conduits.add(line);
      this.conduitLines.push(line);
      for (let i = 0; i < 12; i++) {
        const p = makeGlow(0x45cfff, 0.16, 0.8);
        this.conduits.add(p);
        this.conduitParticles.push(p);
      }
      for (let i = 0; i < 3; i++) {
        const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
          color: new THREE.Color(0.1, 0.9, 1.6), transparent: true, opacity: 0.65,
          blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        }));
        this.conduits.add(ring);
        this.conduitRings.push(ring);
      }
    }
    noRaycast(this.conduits);

    this.boltGeo.rotateX(Math.PI / 2);
    this.boltOuterGeo.rotateX(Math.PI / 2);
    const inner = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 5.0, 2.4), toneMapped: false });
    const outer = new THREE.MeshBasicMaterial({
      color: 0x20ff45, transparent: true, opacity: 0.38,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    for (let i = 0; i < 64; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(this.boltGeo, inner), new THREE.Mesh(this.boltOuterGeo, outer));
      const glow = makeGlow(0x25ff50, 0.65, 0.65);
      g.add(glow);
      g.visible = false;
      noRaycast(g);
      this.scene.add(g);
      this.bolts.push({ mesh: g, velocity: new THREE.Vector3(), prev: new THREE.Vector3(), life: 0, alive: false });
    }
  }

  isSeparated(id: PartId): boolean {
    return this.part(id).target > 0.05;
  }

  private computeTarget(id: PartId): number {
    if (this.isolated) {
      if (id !== this.isolated) return Math.max(this.explode, 0.9);
      if (this.manual.has(id)) return this.manual.get(id) ? 1 : 0;
      return this.explode;
    }
    if (this.manual.has(id)) return this.manual.get(id) ? 1 : 0;
    return this.explode;
  }

  private refreshTargets(sound = true) {
    let detachedAny = false;
    let attachedAny = false;
    for (const p of this.parts.values()) {
      const next = this.computeTarget(p.id);
      const was = p.target > 0.015;
      const now = next > 0.015;
      if (!was && now) {
        p.unlock = 0.24;
        p.vel = 0;
        p.returning = false;
        detachedAny = true;
      } else if (was && !now) {
        p.unlock = 0;
        p.returning = true;
        attachedAny = true;
      }
      p.target = next;
    }
    if (sound && detachedAny && this.time - this.lastDetachSound > 0.12) {
      this.audio.detach();
      this.lastDetachSound = this.time;
    }
    if (sound && attachedAny) this.audio.attach();
  }

  setExplode(value: number) {
    this.explode = clamp(value);
    this.manual.clear();
    this.refreshTargets();
  }

  toggle(id: PartId) {
    const separate = this.isSeparated(id);
    if (this.isolated && this.isolated !== id) {
      // Preserve the visible arrangement when manipulating another part in isolation.
      const previous = new Map<PartId, number>();
      for (const p of this.parts.values()) previous.set(p.id, p.target);
      this.isolated = null;
      for (const [key, value] of previous) {
        if (value >= 0.5) this.manual.set(key, true);
        else if (this.explode > 0) this.manual.set(key, false);
      }
    }
    this.manual.set(id, !separate);
    this.refreshTargets();
  }

  isolate(id: PartId | null) {
    this.isolated = id;
    this.refreshTargets();
  }

  rebuild(instant = false) {
    this.explode = 0;
    this.isolated = null;
    this.manual.clear();
    this.refreshTargets(!instant);
    if (instant) {
      for (const p of this.parts.values()) {
        p.sep = p.vel = p.unlock = 0;
        p.returning = false;
        p.obj.position.copy(p.base);
        p.obj.quaternion.copy(p.baseQ);
        p.uniforms.uDim.value = 0;
      }
      this.root.updateMatrixWorld(true);
    }
  }

  get assembled(): boolean {
    for (const p of this.parts.values()) if (p.sep > 0.025 || p.target > 0.025) return false;
    return true;
  }

  partCenter(id: PartId, out = new THREE.Vector3()): THREE.Vector3 {
    const p = this.part(id);
    // Convert the original root-space center through the part's current transform.
    const local = p.obj.parent ? p.center.clone() : p.center.clone();
    const restMatrix = new THREE.Matrix4().compose(p.base, p.baseQ, p.obj.scale);
    local.applyMatrix4(restMatrix.invert());
    p.obj.updateWorldMatrix(true, false);
    return out.copy(local).applyMatrix4(p.obj.matrixWorld);
  }

  test(id: PartId): boolean {
    const p = this.part(id);
    if (id === 'laser_cannons') {
      const ok = this.fire(undefined, true);
      if (ok) p.test = 1;
      return ok;
    }
    if (id !== 'solar_ionization_reactor' && id !== 'fuel_and_power_cells' && id !== 'cockpit_pod' && this.power < 0.35) {
      return false;
    }
    if (id === 'fuel_and_power_cells' && this.isSeparated(id)) {
      p.test = 1;
      this.audio.pulse();
      return true;
    }
    p.test = 1;
    this.audio.pulse();
    return true;
  }

  fire(aim?: THREE.Vector3, forcePair = false): boolean {
    if (this.cooldown > 0 || this.power < 0.35) return false;
    this.cooldown = 0.13;
    this.root.updateMatrixWorld(true);
    const pair = this.synchronized || forcePair;
    const sides: Side[] = pair ? ['port', 'starboard'] : [this.nextSide];
    this.nextSide = this.nextSide === 'port' ? 'starboard' : 'port';
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion())).normalize();

    for (const side of sides) {
      const b = this.barrels.get(side)!;
      b.x = 0.20;
      b.v = 0;
      b.flash = 1;
      const tip = this.node('laser_cannons_tip_' + side);
      const start = tip.getWorldPosition(new THREE.Vector3());
      start.addScaledVector(forward, 0.12);
      const bolt = this.bolts.find(x => !x.alive);
      if (!bolt) continue;
      const dir = aim ? aim.clone().sub(start).normalize() : forward.clone();
      bolt.mesh.position.copy(start);
      bolt.prev.copy(start);
      bolt.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      bolt.velocity.copy(dir).multiplyScalar(this.spaceMode ? 75 : 24);
      bolt.life = this.spaceMode ? 2.8 : 0.85;
      bolt.alive = true;
      bolt.mesh.visible = true;
      bolt.mesh.scale.set(1.25, 1.25, 1.8);
      if (!this.spaceMode) bolt.mesh.scale.setScalar(0.65);
      this.shots++;
    }
    this.audio.laser();
    return true;
  }

  spaceMode = false;

  clearBolts() {
    for (const b of this.bolts) {
      b.alive = false;
      b.mesh.visible = false;
    }
  }

  updateBolts(dt: number) {
    for (const b of this.bolts) {
      if (!b.alive) continue;
      b.prev.copy(b.mesh.position);
      b.mesh.position.addScaledVector(b.velocity, dt);
      b.life -= dt;
      if (b.life <= 0) {
        b.alive = false;
        b.mesh.visible = false;
      }
    }
  }

  private setE(key: string, intensity: number) {
    const e = this.emissives.get(key);
    if (e) e.mat.emissiveIntensity = Math.max(0, intensity);
  }

  update(dt: number, drive: DriveState) {
    this.time += dt;
    const t = this.time;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.spaceMode = drive.space;

    const reactor = this.part('solar_ionization_reactor');
    const fuel = this.part('fuel_and_power_cells');
    // Individual removal disconnects the power bus. The global exploded view
    // and isolation retain a maintenance feed so internal systems remain observable.
    const connected = this.manual.get('solar_ionization_reactor') !== true &&
      this.manual.get('fuel_and_power_cells') !== true;
    if (connected !== this.online) {
      this.online = connected;
      if (connected) {
        this.surge = 1;
        this.audio.powerUp();
      } else {
        this.audio.powerDown();
      }
      this.onPowerChange?.(connected);
    }
    this.power = damp(this.power, connected ? 1 : 0, connected ? 2.8 : 2.2, dt);
    if (connected && this.power > 0.995) this.power = 1;
    this.surge = damp(this.surge, 0, 1.65, dt);
    const power = this.power;
    const surge = connected ? this.surge : 0;

    const engineTest = this.part('twin_ion_engines').test;
    const throttle = clamp(Math.max(drive.throttle, engineTest));
    const boost = clamp(drive.boost);
    this.heat = damp(this.heat, power * clamp(throttle * 0.65 + boost * 0.65 + fuel.test * 0.6), 1.8, dt);
    if (drive.space) {
      this.fuel = Math.max(0, this.fuel - dt * (0.025 + boost * 0.09));
    } else {
      this.fuel = damp(this.fuel, 100, 0.08, dt);
    }

    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    let index = 0;
    for (const p of this.parts.values()) {
      p.test = Math.max(0, p.test - dt * 0.48);
      const dir = new THREE.Vector3(...PART_MAP[p.id].explode);
      for (let s = 0; s < steps; s++) {
        if (p.unlock > 0) {
          p.unlock = Math.max(0, p.unlock - h);
          continue;
        }
        const stiffness = 48;
        const damping = 11.2;
        const acc = (p.target - p.sep) * stiffness - p.vel * damping;
        p.vel += acc * h;
        p.sep += p.vel * h;
      }
      if (Math.abs(p.target - p.sep) < 0.0008 && Math.abs(p.vel) < 0.008 && p.unlock <= 0) {
        p.sep = p.target;
        p.vel = 0;
      }
      if (p.returning && p.sep < 0.035) {
        p.returning = false;
        if (t - this.lastLockSound > 0.09) {
          this.audio.lock();
          this.lastLockSound = t;
        }
      }

      p.obj.position.copy(p.base).addScaledVector(dir, p.sep);
      p.obj.quaternion.copy(p.baseQ);
      if (p.unlock > 0) {
        const phase = 1 - p.unlock / 0.24;
        const kick = Math.sin(phase * Math.PI * 2) * (1 - phase) * 0.065;
        const n = dir.lengthSq() > 0 ? dir.clone().normalize() : new THREE.Vector3(0, 1, 0);
        p.obj.position.addScaledVector(n, -kick);
      }
      const tilt = Math.sin(clamp(p.sep) * Math.PI) * 0.055;
      if (tilt !== 0) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt * (index % 2 ? -1 : 1), 0, tilt * 0.5));
        p.obj.quaternion.multiply(q);
      }

      const dimTarget = this.isolated && this.isolated !== p.id ? 1 : 0;
      p.uniforms.uDim.value = damp(p.uniforms.uDim.value, dimTarget, 7, dt);
      const dim = p.uniforms.uDim.value;
      const ghost = dim > 0.015;
      for (const mesh of p.meshes) {
        mesh.castShadow = !ghost;
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (material.transparent !== ghost) {
            material.transparent = ghost;
            material.needsUpdate = true;
          }
          material.opacity = 1 - 0.86 * dim;
          material.depthWrite = !ghost;
        }
      }
      p.uniforms.uSelect.value = damp(p.uniforms.uSelect.value, this.selected === p.id && !drive.space ? 1 : 0, 8, dt);
      p.uniforms.uTime.value = t;
      p.uniforms.uEffect.value = p.test;
      p.uniforms.uPower.value = power;
      index++;
    }

    // Reactor: the detached core retains its own contained plasma.
    const reactorTest = reactor.test;
    this.coreAngle += dt * (1.15 + throttle * 1.1 + reactorTest * 5.0 + surge * 2.0);
    const core = this.node('solar_ionization_reactor_core');
    core.quaternion.copy(this.coreBase).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.coreAngle));
    const pulse = 0.82 + 0.12 * Math.sin(t * 3.1) + 0.06 * Math.sin(t * 7.3 + 0.8);
    const reactorDim = 1 - reactor.uniforms.uDim.value * 0.85;
    this.setE('solar_ionization_reactor_core', 2.25 * pulse + reactorTest * 3.2 + surge * 1.5);
    const exposure = clamp(Math.max(reactor.sep, this.part('cockpit_pod').sep, this.part('twin_ion_engines').sep, this.part('cockpit_interior').sep));
    this.reactorLight.intensity = (1.4 + exposure * 7.5) * pulse * reactorDim + reactorTest * 8 * reactorDim + surge * 3;

    // Engines.
    const flicker = 0.86 + 0.08 * Math.sin(t * 61.0) + 0.06 * Math.sin(t * 97.0 + 1.7) + 0.04 * Math.sin(t * 143.0);
    const enginePower = power * (1 + surge * 0.65);
    const thrust = enginePower * (0.30 + throttle * 0.70 + boost * 0.65);
    SIDES.forEach((side, i) => {
      const f = flicker + Math.sin(t * 83 + i * 2.4) * 0.035;
      this.setE('twin_ion_engines_exhaust_' + side, (1.1 + thrust * 2.5) * f * Math.min(1, power * 3));
      const dim = 1 - this.part('twin_ion_engines').uniforms.uDim.value * 0.9;
      this.plumes[i].set(thrust * f * 0.95 * dim, (0.45 + throttle * 1.15 + boost * 2.25) * (0.94 + 0.06 * f) * (0.35 + 0.65 * power), t + i);
    });
    const engines = this.part('twin_ion_engines');
    const vib = (0.0015 + throttle * 0.004 + boost * 0.009) * power;
    engines.obj.position.x += Math.sin(t * 117) * vib;
    engines.obj.position.y += Math.sin(t * 139 + 1.2) * vib;
    this.engineLight.intensity = thrust * 2.2 * flicker * (1 - engines.uniforms.uDim.value);

    for (const m of this.maneuver) {
      const sign = m.side === 'port' ? 1 : -1;
      const control = drive.space ? Math.max(0, (drive.yaw + drive.roll * 0.8) * sign) + Math.abs(drive.pitch) * 0.45 : 0;
      const target = clamp(control + engineTest * (0.55 + 0.45 * Math.sin(t * 12 + sign))) * power;
      m.level = damp(m.level, target, 12, dt);
      const puff = 0.78 + 0.22 * Math.sin(t * 47 + sign * 3);
      m.plume.set(m.level * puff * 1.2, 0.25 + m.level * 0.75, t);
      this.setE('twin_ion_engines_maneuver_' + m.side, power * (0.35 + m.level * 4.0 * puff));
    }

    // Solar collection depends on the angle between each wing and the key light.
    this.root.updateMatrixWorld(true);
    const lightDir = this.keyLight.position.clone().sub(this.keyLight.target.position).normalize();
    for (const id of ['solar_wing_port', 'solar_wing_starboard'] as const) {
      const p = this.part(id);
      const normal = new THREE.Vector3(1, 0, 0).applyQuaternion(p.obj.getWorldQuaternion(new THREE.Quaternion()));
      const incidence = Math.abs(normal.dot(lightDir));
      p.uniforms.uSolar.value = 0.45 + incidence * 1.25 + p.test;
      for (const mesh of p.meshes) {
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          (mat as THREE.MeshStandardMaterial).envMapIntensity = 0.9 + incidence * 0.25 + Math.sin(t * 1.4) * 0.06;
        }
      }
    }

    // Cannons recover on a stiff spring.
    SIDES.forEach((side, i) => {
      const b = this.barrels.get(side)!;
      for (let s = 0; s < steps; s++) {
        const a = -210 * b.x - 19 * b.v;
        b.v += a * h;
        b.x += b.v * h;
      }
      if (Math.abs(b.x) < 0.0001 && Math.abs(b.v) < 0.001) { b.x = 0; b.v = 0; }
      b.obj.position.copy(b.base).addScaledVector(b.axis, b.x);
      b.flash = Math.max(0, b.flash - dt * 8.5);
      const charge = power * (1.35 + 0.35 * Math.sin(t * 4.0 + i)) + surge * 1.8;
      this.setE('laser_cannons_tip_' + side, charge + b.flash * 9);
      const dim = 1 - this.part('laser_cannons').uniforms.uDim.value * 0.9;
      this.muzzleLights[i].intensity = b.flash * 12 * dim;
      this.muzzleGlows[i].material.opacity = b.flash * dim;
      this.muzzleGlows[i].visible = b.flash > 0.01;
    });

    // Cockpit flicker during a power transition.
    const transition = power > 0.015 && power < 0.97;
    const screenFlicker = transition ? (Math.sin(t * 71) * Math.sin(t * 39) > -0.15 ? 1 : 0.18) : 0.97 + 0.03 * Math.sin(t * 17);
    const cockpitTest = this.part('cockpit_interior').test;
    const screenLevel = power * screenFlicker * (1 + surge * 0.8) + cockpitTest * 0.5 * power;
    this.setE('cockpit_interior_displays', 1.65 * screenLevel);
    const cockpitDim = 1 - this.part('cockpit_interior').uniforms.uDim.value * 0.88;
    for (const d of this.displays) {
      (d.material as THREE.MeshBasicMaterial).color.setScalar((0.04 + 1.15 * screenLevel) * cockpitDim);
    }
    this.cockpitLight.intensity = 0.65 * screenLevel * cockpitDim;
    this.cockpitRed.intensity = (0.20 + 0.12 * Math.sin(t * 2.2) + (connected ? 0 : 0.25)) * cockpitDim * Math.max(power, 0.25);

    // Fuel gauges warm from amber toward orange-red as heat builds.
    const fuelE = this.emissives.get('fuel_and_power_cells_gauges');
    if (fuelE) {
      const ownPower = fuel.target > 0.08 ? 0.35 : 1;
      fuelE.mat.emissive.copy(fuelE.color);
      fuelE.mat.emissive.lerp(new THREE.Color(1.0, 0.32, 0.08), this.heat * 0.75);
      fuelE.mat.emissiveIntensity = ownPower * (1.25 + 0.30 * Math.sin(t * (2.4 + this.heat * 5)) + this.heat * 2.1 + fuel.test * 1.5);
    }

    // Energy travels from both wings through the pylons into the reactor.
    const wingSep = Math.max(
      this.part('solar_wing_port').sep, this.part('solar_wing_starboard').sep,
      this.part('wing_strut_pylons').sep, reactor.sep,
    );
    const conduitTarget = connected ? (1 - clamp(wingSep / 0.12)) * power : 0;
    this.conduitLevel = damp(this.conduitLevel, conduitTarget, 8, dt);
    this.conduits.visible = this.conduitLevel > 0.015;
    if (this.conduits.visible) {
      const boostFlow = this.part('wing_strut_pylons').test;
      const dim = this.isolated && this.isolated !== 'wing_strut_pylons' ? 0.12 : 1;
      const level = this.conduitLevel * dim;
      this.conduitCurves.forEach((curve, side) => {
        for (let i = 0; i < 12; i++) {
          const u = (t * (0.32 + throttle * 0.25 + boostFlow * 0.4) + i / 12 + side * 0.037) % 1;
          const p = this.conduitParticles[side * 12 + i];
          curve.getPointAt(u, p.position);
          p.material.opacity = level * Math.sin(u * Math.PI) * (0.65 + boostFlow * 0.35);
        }
        for (let i = 0; i < 3; i++) {
          const u = (t * (0.38 + throttle * 0.2) + i / 3 + side * 0.16) % 1;
          const ring = this.conduitRings[side * 3 + i];
          curve.getPointAt(u, ring.position);
          ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), curve.getTangentAt(u).normalize());
          (ring.material as THREE.MeshBasicMaterial).opacity = level * Math.sin(u * Math.PI) * 0.55;
        }
        (this.conduitLines[side].material as THREE.LineBasicMaterial).opacity = level * 0.16;
      });
    }

    const hull = this.part('cockpit_pod');
    if (hull.test > 0) hull.uniforms.uSelect.value = Math.max(hull.uniforms.uSelect.value, Math.sin(hull.test * Math.PI * 3) * 0.8 + 0.8);

    this.screenTimer -= dt;
    if (this.screenTimer <= 0) {
      this.screenTimer = 1 / 15;
      this.drawScreens(drive);
    }
  }

  private drawScreens(drive?: DriveState) {
    const c = this.canvas.getContext('2d')!;
    const t = this.time;
    c.fillStyle = '#021008';
    c.fillRect(0, 0, 1024, 512);
    c.strokeStyle = 'rgba(65,255,125,.12)';
    c.lineWidth = 1;
    for (let x = 0; x < 1024; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 512); c.stroke(); }
    for (let y = 0; y < 512; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(1024, y); c.stroke(); }

    const green = '#65ff91';
    c.fillStyle = green;
    c.strokeStyle = green;
    c.font = 'bold 25px monospace';
    c.fillText('T-S8  TARGETING', 28, 40);
    c.fillText('N-S6  NAVCON', 548, 40);
    c.strokeRect(12, 12, 500, 488);
    c.strokeRect(528, 12, 484, 488);

    const cx = 260, cy = 270;
    for (const r of [55, 112, 170]) {
      c.globalAlpha = 0.55;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke();
    }
    c.globalAlpha = 1;
    c.beginPath();
    c.moveTo(cx - 205, cy); c.lineTo(cx - 20, cy);
    c.moveTo(cx + 20, cy); c.lineTo(cx + 205, cy);
    c.moveTo(cx, cy - 200); c.lineTo(cx, cy - 20);
    c.moveTo(cx, cy + 20); c.lineTo(cx, cy + 200);
    c.stroke();

    const a = t * 1.8;
    const grad = c.createConicGradient(a, cx, cy);
    grad.addColorStop(0, 'rgba(80,255,130,.48)');
    grad.addColorStop(0.18, 'rgba(80,255,130,0)');
    grad.addColorStop(1, 'rgba(80,255,130,0)');
    c.fillStyle = grad;
    c.beginPath(); c.arc(cx, cy, 170, 0, Math.PI * 2); c.fill();
    c.strokeStyle = green;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * 170, cy + Math.sin(a) * 170); c.stroke();
    c.fillStyle = green;
    for (let i = 0; i < 4; i++) {
      const bx = cx + Math.cos(t * 0.45 + i * 1.8) * (45 + i * 27);
      const by = cy + Math.sin(t * 0.6 + i * 2.1) * (40 + i * 25);
      c.fillRect(bx - 4, by - 4, 8, 8);
      c.strokeRect(bx - 11, by - 11, 22, 22);
    }
    c.font = '20px monospace';
    c.fillText(this.power > 0.35 ? 'TRACKING  /  L-S1 READY' : 'TARGETING OFFLINE', 30, 480);

    const throttle = drive?.throttle ?? 0;
    const bars: [string, number][] = [
      ['REACTOR', this.power],
      ['FUEL', this.fuel / 100],
      ['THRUST', throttle * this.power],
      ['THERMAL', this.heat],
    ];
    bars.forEach(([label, value], i) => {
      const y = 88 + i * 65;
      c.fillStyle = green;
      c.font = '21px monospace';
      c.fillText(label, 550, y);
      c.fillText(String(Math.round(value * 100)).padStart(3, '0') + '%', 930, y);
      for (let j = 0; j < 24; j++) {
        c.fillStyle = j / 24 < value ? (i === 3 && this.heat > 0.6 ? '#ff9b45' : green) : 'rgba(80,255,130,.13)';
        c.fillRect(550 + j * 18, y + 12, 13, 19);
      }
    });
    c.strokeStyle = green;
    c.beginPath();
    for (let x = 0; x <= 440; x++) {
      const y = 390 + Math.sin(x * 0.035 + t * 3) * 22 * this.power + Math.sin(x * 0.091 - t * 2) * 10;
      if (x === 0) c.moveTo(550 + x, y); else c.lineTo(550 + x, y);
    }
    c.stroke();
    c.fillStyle = this.online ? green : '#ff654d';
    c.font = 'bold 21px monospace';
    c.fillText(this.online ? 'NAV SOLUTION  /  NOMINAL' : 'WARNING  /  POWER LOSS', 550, 480);
    c.fillStyle = 'rgba(0,0,0,.18)';
    for (let y = (Math.floor(t * 30) % 4); y < 512; y += 4) c.fillRect(0, y, 1024, 1);
    this.screenTex.needsUpdate = true;
  }
}
