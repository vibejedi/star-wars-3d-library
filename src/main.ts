import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import './style.css';
import { PARTS, PART_MAP, type PartId } from './data';
import { Fighter, type DriveState } from './fighter';
import { SoundEngine } from './audio';
import { SpaceWorld } from './space';
import { createHangar } from './hangar';
import { clamp, damp } from './effects';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('viewport');
const audio = new SoundEngine();
const baseUrl = import.meta.env.BASE_URL;

let toastTimer = 0;
function toast(message: string) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2400);
}

function fail(error: unknown) {
  console.error(error);
  $('loading').classList.remove('done');
  $('loading-text').textContent = error instanceof Error ? error.message : 'Unable to start the simulation.';
  $('retry-load').classList.remove('hidden');
}
$('retry-load').addEventListener('click', () => location.reload());

async function start() {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const hangarColor = new THREE.Color(0x080d13);
  const spaceColor = new THREE.Color(0x010309);
  scene.background = hangarColor.clone();
  scene.fog = new THREE.Fog(0x080d13, 25, 68);

  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 1800);
  camera.position.set(12.5, 5.4, 16.5);

  // Studio HDRI reflections via RGBELoader + PMREM (keeps dark hangar background!)
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  try {
    const hdrTex = await new RGBELoader().loadAsync(baseUrl + 'env/studio_small_09_2k.hdr');
    hdrTex.mapping = THREE.EquirectangularReflectionMapping;
    const envRT = pmrem.fromEquirectangular(hdrTex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.86;
    hdrTex.dispose();
  } catch {
    const room = new RoomEnvironment();
    scene.environment = pmrem.fromScene(room, 0.04).texture;
    scene.environmentIntensity = 0.55;
    room.dispose();
  }
  pmrem.dispose();

  // Studio Three-Point Lighting: warm overhead key (soft shadows), cool fill, crisp silhouette rim
  const hemi = new THREE.HemisphereLight(0xaecce6, 0x10141a, 0.42);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff2e2, 2.55);
  key.position.set(8.5, 13.0, 9.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 4;
  key.shadow.camera.left = -12;
  key.shadow.camera.right = 12;
  key.shadow.camera.top = 12;
  key.shadow.camera.bottom = -12;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 50;
  key.shadow.bias = -0.00035;
  key.shadow.normalBias = 0.025;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x74b8ff, 1.85);
  rim.position.set(-10.5, 9.5, -11.5);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0x9fc0e4, 0.72);
  fill.position.set(-9.5, 1.5, 8.5);
  scene.add(fill);

  const hangar = createHangar();
  scene.add(hangar);
  const space = new SpaceWorld(scene, audio);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.minDistance = 1.5;
  controls.maxDistance = 120;
  controls.maxPolarAngle = Math.PI * 0.94;
  controls.autoRotateSpeed = 0.65;
  controls.target.set(0, -0.15, 0);
  controls.update();

  const target = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
    type: THREE.HalfFloatType, samples: 4,
  });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.30, 1.18);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const smaa = new SMAAPass();
  composer.addPass(smaa);

  const draco = new DRACOLoader();
  draco.setDecoderPath(baseUrl + 'draco/');
  draco.setWorkerLimit(4);
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);

  const gltf = await loader.loadAsync(baseUrl + 'models/tie_fighter_detachable_v6.glb', e => {
    const progress = e.total ? e.loaded / e.total : e.loaded / 18979992;
    const pct = Math.round(clamp(progress) * 100);
    $('loading-bar').style.width = pct + '%';
    $('loading-text').textContent = pct < 100 ? `Loading TIE/ln assemblies… ${pct}%` : 'Decoding starfighter geometry…';
  });
  const fighter = new Fighter(gltf.scene, scene, audio, key);
  draco.dispose();

  let mode: 'hangar' | 'space' = 'hangar';
  let tab = 'specs';
  let labelsVisible = true;
  let highQuality = true;
  let hangarBoost = false;
  let boostEnergy = 1;
  let boostExhausted = false;
  let time = 0;
  let uiTimer = 0;
  const keys = new Set<string>();
  const drive: DriveState = { throttle: 0.25, boost: 0, yaw: 0, pitch: 0, roll: 0, space: false };

  type CameraMove = { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; t: number; duration: number; follow?: PartId };
  let cameraMove: CameraMove | null = null;

  function aspectFactor() {
    const w = window.innerWidth, h = window.innerHeight;
    const aspect = w / h;
    // Account for narrow screens and the space occupied by side panels.
    return aspect < 1 ? Math.max(1.5, 1.05 / aspect) : aspect < 1.4 ? 1.15 : 1;
  }

  function moveCamera(position: THREE.Vector3, look: THREE.Vector3, duration = 1.1, follow?: PartId) {
    cameraMove = {
      from: camera.position.clone(), to: position.clone(),
      targetFrom: controls.target.clone(), targetTo: look.clone(),
      t: 0, duration, follow,
    };
  }

  function overview(direction?: THREE.Vector3, duration = 1.1) {
    const expanded = [...fighter.parts.values()].some(p => p.target > 0.05);
    const dir = (direction ?? new THREE.Vector3(0.62, 0.29, 0.73)).clone().normalize();
    const distance = (expanded ? 28.5 : 22.0) * aspectFactor();
    const look = new THREE.Vector3(0, expanded ? 0.0 : -0.15, 0);
    moveCamera(look.clone().addScaledVector(dir, distance), look, duration);
  }

  function focus(id: PartId) {
    const p = fighter.part(id);
    const center = fighter.partCenter(id);
    const dir = new THREE.Vector3(...PART_MAP[id].view).normalize();
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const distance = Math.max(2.6, p.radius / Math.sin(fov / 2) * 1.05) * aspectFactor();
    moveCamera(center.clone().addScaledVector(dir, distance), center, 1.25, id);
  }

  controls.addEventListener('start', () => { cameraMove = null; });

  // Parts registry and projected labels.
  const rows = new Map<PartId, HTMLDivElement>();
  const labels = new Map<PartId, HTMLButtonElement>();
  let lastGroup = '';
  for (const [i, p] of PARTS.entries()) {
    if (p.group !== lastGroup) {
      const heading = document.createElement('div');
      heading.className = 'part-group';
      heading.textContent = p.group === 'Airframe' ? 'External airframe' : 'Mechanical systems';
      $('parts-list').append(heading);
      lastGroup = p.group;
    }
    const row = document.createElement('div');
    row.className = 'part-row';
    row.dataset.part = p.id;
    row.innerHTML = `<button class="part-select"><span class="part-index">${String(i + 1).padStart(2, '0')}</span><span>${p.short}</span></button>
      <button class="part-detach" title="Detach ${p.name}" aria-label="Detach ${p.name}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5M9 9l6 6M15 9l-6 6"/></svg></button>`;
    row.querySelector('.part-select')!.addEventListener('click', () => select(p.id));
    row.querySelector('.part-detach')!.addEventListener('click', () => togglePart(p.id));
    $('parts-list').append(row);
    rows.set(p.id, row);

    const label = document.createElement('button');
    label.className = 'part-label hidden';
    label.innerHTML = `<span>${p.code} &nbsp; ${p.short.toUpperCase()}</span>`;
    label.addEventListener('click', () => select(p.id));
    $('labels').append(label);
    labels.set(p.id, label);
  }

  function setTab(next: string) {
    tab = next;
    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(b => {
      const active = b.dataset.tab === next;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    for (const name of ['specs', 'history', 'inspector']) {
      $('tab-' + name).classList.toggle('hidden', name !== next);
    }
    document.querySelector('.info-scroll')!.scrollTop = 0;
  }
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.dataset.tab === 'inspector' && !fighter.selected) select('solar_ionization_reactor');
      else setTab(b.dataset.tab!);
    });
  });

  function select(id: PartId) {
    fighter.selected = id;
    const p = PART_MAP[id];
    $('inspect-code').textContent = `${p.code} / ${p.group.toUpperCase()}`;
    $('inspect-title').textContent = p.name;
    $('inspect-summary').textContent = p.summary;
    $('inspect-materials').textContent = p.materials;
    $('inspect-function').textContent = p.function;
    $('inspect-origin').textContent = p.origin;
    $('inspect-test').textContent = p.action;
    $('inspect-feed').classList.toggle('hidden', id !== 'cockpit_interior');
    if (fighter.isolated && fighter.isolated !== id) {
      fighter.isolate(id);
      focus(id);
    }
    setTab('inspector');
    if (window.innerWidth <= 760) {
      document.body.classList.remove('mobile-parts');
      document.body.classList.add('mobile-info');
    }
    syncUI();
  }

  let lastExpanded = false;
  function adjustFraming() {
    const expanded = [...fighter.parts.values()].some(p => p.target > 0.05);
    if (fighter.isolated) {
      focus(fighter.isolated);
    } else if (expanded !== lastExpanded) {
      const dir = camera.position.clone().sub(controls.target).normalize();
      overview(dir);
    }
    lastExpanded = expanded;
  }

  function togglePart(id: PartId) {
    const wasIsolated = fighter.isolated;
    fighter.toggle(id);
    if (!fighter.selected) select(id);
    const separated = fighter.isSeparated(id);
    toast(`${PART_MAP[id].short}: ${separated ? 'magnetic locks released' : 'reattaching'}`);
    if (wasIsolated && !fighter.isolated) lastExpanded = false;
    adjustFraming();
    syncUI();
  }

  function rebuild() {
    fighter.rebuild();
    lastExpanded = false;
    overview(camera.position.clone().sub(controls.target).normalize());
    syncUI();
  }

  function toggleIsolation() {
    const id = fighter.selected;
    if (!id) return;
    if (fighter.isolated) {
      fighter.isolate(null);
      lastExpanded = false;
      const expanded = [...fighter.parts.values()].some(p => p.target > 0.05);
      lastExpanded = expanded;
      overview(camera.position.clone().sub(controls.target).normalize());
    } else {
      fighter.isolate(id);
      controls.autoRotate = false;
      focus(id);
    }
    syncUI();
  }

  function syncRange(id: string, value: number) {
    const input = $<HTMLInputElement>(id);
    input.value = String(Math.round(value));
    input.style.setProperty('--fill', value + '%');
    $(id + '-value').textContent = Math.round(value) + '%';
  }

  function syncUI() {
    syncRange('explode', fighter.explode * 100);
    let attached = 0;
    for (const p of PARTS) {
      const separated = fighter.isSeparated(p.id);
      if (!separated) attached++;
      const row = rows.get(p.id)!;
      row.classList.toggle('selected', fighter.selected === p.id);
      row.classList.toggle('detached', separated);
      const b = row.querySelector<HTMLButtonElement>('.part-detach')!;
      const action = `${separated ? 'Reattach' : 'Detach'} ${p.name}`;
      b.title = action;
      b.setAttribute('aria-label', action);
    }
    $('attached-count').textContent = `${String(attached).padStart(2, '0')} / 09`;
    if (fighter.selected) {
      const separated = fighter.isSeparated(fighter.selected);
      $('inspect-detach').textContent = separated ? 'Reattach' : 'Detach';
      $('inspect-status').textContent = separated ? 'DETACHED' : 'ATTACHED';
      $('inspect-status').classList.toggle('detached', separated);
      $('inspect-isolate').textContent = fighter.isolated ? 'Exit Isolation' : 'Isolate & Inspect';
    }
    $('view-label').textContent = fighter.isolated ? 'ISOLATED COMPONENT INSPECTION' : attached < 9 ? 'MAINTENANCE BAY 07 // DISASSEMBLY' : 'MAINTENANCE BAY 07';
    $('caption-title').innerHTML = fighter.isolated
      ? `${PART_MAP[fighter.isolated].short} <span>Isolated</span>`
      : 'TIE/ln <span>Line starfighter</span>';
    $('fire-mode').textContent = fighter.synchronized ? 'Synchronized' : 'Alternating';
    $('space-sync').textContent = fighter.synchronized ? 'Synchronized' : 'Alternating';
    $('auto-rotate').classList.toggle('active', controls.autoRotate);
    $('auto-rotate').setAttribute('aria-pressed', String(controls.autoRotate));
    $('toggle-labels').classList.toggle('active', labelsVisible);
    $('toggle-labels').setAttribute('aria-pressed', String(labelsVisible));
    $('hangar-boost').classList.toggle('active', hangarBoost);
    $('hangar-boost').setAttribute('aria-pressed', String(hangarBoost));
  }

  $<HTMLInputElement>('explode').addEventListener('input', e => {
    const value = Number((e.target as HTMLInputElement).value) / 100;
    if (fighter.isolated) fighter.isolated = null;
    fighter.setExplode(value);
    adjustFraming();
    syncUI();
  });
  $<HTMLInputElement>('throttle').addEventListener('input', e => {
    syncRange('throttle', Number((e.target as HTMLInputElement).value));
  });
  $('rebuild').addEventListener('click', rebuild);
  $('inspect-detach').addEventListener('click', () => { if (fighter.selected) togglePart(fighter.selected); });
  $('inspect-isolate').addEventListener('click', toggleIsolation);
  $('inspect-test').addEventListener('click', () => {
    if (!fighter.selected) return;
    const id = fighter.selected;
    if (!fighter.test(id)) {
      if (fighter.power < 0.35) toast('Power offline — reattach the reactor and fuel cells.');
    } else {
      toast(`${PART_MAP[id].action} — diagnostic running`);
    }
  });

  function fire(notify = true) {
    if (mode === 'space' && space.over) return;
    const aim = mode === 'space' ? space.getAim(fighter) : undefined;
    const fired = fighter.fire(aim);
    if (!fired && notify && fighter.power < 0.35) toast('Weapons offline — restore reactor and fuel connections.');
  }
  $('test-fire').addEventListener('click', () => fire());
  $('space-fire').addEventListener('click', () => fire());
  for (const id of ['fire-mode', 'space-sync']) {
    $(id).addEventListener('click', () => { fighter.synchronized = !fighter.synchronized; syncUI(); });
  }
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(b => {
    b.addEventListener('click', () => {
      const views: Record<string, THREE.Vector3> = {
        front: new THREE.Vector3(0, 0.08, 1),
        rear: new THREE.Vector3(0, 0.12, -1),
        side: new THREE.Vector3(1, 0.08, 0),
        top: new THREE.Vector3(0, 1, 0.001),
      };
      const dir = views[b.dataset.view!];
      if (fighter.isolated) {
        const id = fighter.isolated;
        const center = fighter.partCenter(id);
        const distance = camera.position.distanceTo(controls.target);
        moveCamera(center.clone().addScaledVector(dir, distance), center, 1.1, id);
      } else overview(dir);
    });
  });
  $('reset-camera').addEventListener('click', () => {
    if (fighter.isolated) focus(fighter.isolated);
    else overview();
  });
  $('auto-rotate').addEventListener('click', () => { controls.autoRotate = !controls.autoRotate; syncUI(); });
  $('toggle-labels').addEventListener('click', () => { labelsVisible = !labelsVisible; syncUI(); });
  $('quality').addEventListener('click', () => {
    highQuality = !highQuality;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, highQuality ? 2 : 1.25));
    smaa.enabled = highQuality;
    bloom.enabled = true;
    const smSize = highQuality ? 2048 : 1024;
    if (key.shadow.mapSize.x !== smSize) {
      key.shadow.mapSize.set(smSize, smSize);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    }
    const qBtn = $('quality');
    qBtn.setAttribute('aria-pressed', String(highQuality));
    qBtn.querySelector('span')!.textContent = highQuality ? 'Quality: High' : 'Quality: Perf';
    resize();
    toast(highQuality ? 'High quality (HDRI + SMAA + Volumetrics)' : 'Performance mode (60 fps laptop preset)');
  });
  $('hangar-boost').addEventListener('click', () => { hangarBoost = !hangarBoost; syncUI(); });

  const direct = $<HTMLInputElement>('direct-detach');
  direct.addEventListener('change', () => {
    $('selection-hint').textContent = direct.checked
      ? 'Click any component in the 3D view to detach or reattach it.'
      : 'Click a component to inspect it. Double-click to detach or reattach.';
  });

  fighter.onPowerChange = online => {
    $('power-status').textContent = online ? 'POWER RESTORED // SYSTEMS ONLINE' : 'POWER LOSS // DEPENDENT SYSTEMS OFFLINE';
    $('power-status').classList.toggle('offline', !online);
  };

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    camera.aspect = w / h;
    if (mode === 'hangar' && w > 1000) {
      const left = w >= 1500 ? 298 : w > 1250 ? 268 : 222;
      const right = w >= 1500 ? 372 : w > 1250 ? 340 : 290;
      camera.setViewOffset(w, h, (right - left) / 2, 12, w, h);
    } else if (mode === 'hangar' && w > 760) {
      camera.setViewOffset(w, h, 25, 20, w, h);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  function setMode(next: 'hangar' | 'space') {
    if (mode === next) return;
    mode = next;
    keys.clear();
    fighter.clearBolts();
    $('tooltip').classList.add('hidden');
    document.body.classList.remove('mobile-parts', 'mobile-info');
    document.body.classList.toggle('space', mode === 'space');
    $('mode-hangar').classList.toggle('active', mode === 'hangar');
    $('mode-space').classList.toggle('active', mode === 'space');
    $('mode-hangar').setAttribute('aria-pressed', String(mode === 'hangar'));
    $('mode-space').setAttribute('aria-pressed', String(mode === 'space'));
    $('flight-hud').classList.toggle('hidden', mode !== 'space');
    $('game-over').classList.add('hidden');
    controls.autoRotate = false;
    hangarBoost = false;
    cameraMove = null;

    if (mode === 'space') {
      fighter.rebuild(true);
      fighter.selected = null;
      space.reset();
      fighter.fuel = 100;
      boostEnergy = 1;
      boostExhausted = false;
      hangar.visible = false;
      space.group.visible = true;
      scene.background = spaceColor;
      scene.fog = null;
      scene.environmentIntensity = 0.48;
      key.intensity = 2.7;
      hemi.intensity = 0.4;
      controls.enabled = false;
      drive.space = true;
      drive.throttle = 0.55;
      drive.boost = 0;
      camera.fov = 55;
      camera.position.set(0, 6.2, -20);
      camera.lookAt(0, 1.0, 18);
      audio.deploy();
      toast('Deployed — destroy the target drones.');
    } else {
      fighter.root.position.set(0, 0, 0);
      fighter.root.rotation.set(0, 0, 0);
      fighter.rebuild(true);
      hangar.visible = true;
      space.group.visible = false;
      scene.background = hangarColor;
      scene.fog = new THREE.Fog(0x0b1117, 25, 68);
      scene.environmentIntensity = 0.48;
      key.intensity = 2.25;
      hemi.intensity = 0.65;
      drive.space = false;
      drive.boost = 0;
      drive.yaw = drive.pitch = drive.roll = 0;
      controls.enabled = true;
      camera.fov = 38;
      camera.up.set(0, 1, 0);
      controls.target.set(0, -0.15, 0);
      camera.position.set(12.5, 5.4, 16.5);
      controls.update();
      lastExpanded = false;
      overview(undefined, 0.01);
    }
    resize();
    syncUI();
    canvas.focus({ preventScroll: true });
  }
  $('mode-hangar').addEventListener('click', () => setMode('hangar'));
  $('mode-space').addEventListener('click', () => setMode('space'));

  function restart() {
    space.reset();
    fighter.clearBolts();
    fighter.fuel = 100;
    boostEnergy = 1;
    boostExhausted = false;
    keys.clear();
    $('game-over').classList.add('hidden');
  }
  $('space-restart').addEventListener('click', restart);
  $('retry').addEventListener('click', restart);
  $('gameover-hangar').addEventListener('click', () => setMode('hangar'));

  // Audio is created only after a user gesture.
  const unlockAudio = () => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio, { capture: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });
  function toggleAudio() {
    audio.setEnabled(!audio.enabled);
    $('audio').classList.toggle('off', !audio.enabled);
    $('audio').setAttribute('aria-pressed', String(audio.enabled));
    $('audio').querySelector('span')!.textContent = audio.enabled ? 'Audio on' : 'Audio off';
  }
  $('audio').addEventListener('click', toggleAudio);

  const help = $<HTMLDialogElement>('help-dialog');
  $('help').addEventListener('click', () => { keys.clear(); help.showModal(); });
  help.addEventListener('close', () => keys.clear());

  $('mobile-parts').addEventListener('click', () => {
    document.body.classList.toggle('mobile-parts');
    document.body.classList.remove('mobile-info');
  });
  $('mobile-info').addEventListener('click', () => {
    document.body.classList.toggle('mobile-info');
    document.body.classList.remove('mobile-parts');
  });

  // Picking distinguishes clicks from orbit drags.
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0, downY = 0, downTime = 0;
  let hoverPending = false;
  let hoverX = 0, hoverY = 0;
  let hoverTimer = 0;

  function pick(x: number, y: number): PartId | null {
    const rect = canvas.getBoundingClientRect();
    pointer.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const meshes: THREE.Mesh[] = [];
    for (const p of fighter.parts.values()) {
      if (fighter.isolated && fighter.isolated !== p.id) continue;
      meshes.push(...p.meshes);
    }
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0].object.userData.partId as PartId : null;
  }
  canvas.addEventListener('pointerdown', e => {
    downX = e.clientX; downY = e.clientY; downTime = performance.now();
  });
  canvas.addEventListener('pointerup', e => {
    if (mode !== 'hangar' || e.button !== 0) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6 || performance.now() - downTime > 800) return;
    const id = pick(e.clientX, e.clientY);
    if (id) {
      select(id);
      if (direct.checked) togglePart(id);
    }
  });
  canvas.addEventListener('dblclick', e => {
    if (mode !== 'hangar' || direct.checked) return;
    const id = pick(e.clientX, e.clientY);
    if (id) togglePart(id);
  });
  canvas.addEventListener('pointermove', e => {
    hoverX = e.clientX; hoverY = e.clientY;
    hoverPending = e.buttons === 0 && mode === 'hangar';
    if (!hoverPending) $('tooltip').classList.add('hidden');
  });
  canvas.addEventListener('pointerleave', () => {
    hoverPending = false;
    $('tooltip').classList.add('hidden');
  });

  window.addEventListener('keydown', e => {
    if (help.open) return;
    const el = e.target as HTMLElement;
    if (el instanceof HTMLInputElement && el.type !== 'range' && el.type !== 'checkbox') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) fire();
      keys.add(e.code);
      return;
    }
    if (e.code.startsWith('Arrow') && mode === 'space') e.preventDefault();
    keys.add(e.code);
    if (e.repeat) return;
    if (e.code === 'KeyM') toggleAudio();
    if (mode === 'hangar') {
      if (e.code === 'KeyR') rebuild();
      if (e.code === 'KeyI') toggleIsolation();
      if (e.code === 'Escape') {
        if (fighter.isolated) toggleIsolation();
        fighter.selected = null;
        setTab('specs');
        syncUI();
      }
    }
  });
  window.addEventListener('keyup', e => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  document.addEventListener('visibilitychange', () => { if (document.hidden) keys.clear(); });

  document.querySelectorAll<HTMLButtonElement>('[data-key]').forEach(b => {
    const code = b.dataset.key!;
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      keys.add(code);
      if (code === 'Space') fire();
    });
    const release = () => keys.delete(code);
    b.addEventListener('pointerup', release);
    b.addEventListener('pointercancel', release);
    b.addEventListener('lostpointercapture', release);
  });

  const markerEls: HTMLDivElement[] = [];
  for (let i = 0; i < 9; i++) {
    const el = document.createElement('div');
    el.className = 'target-marker hidden';
    el.innerHTML = '<span></span>';
    $('markers').append(el);
    markerEls.push(el);
  }

  const pressed = (...codes: string[]) => codes.some(c => keys.has(c));
  const tmp = new THREE.Vector3();
  const chaseLook = new THREE.Vector3();
  let last = performance.now();

  function updateUI(dt: number) {
    uiTimer -= dt;
    const w = window.innerWidth, h = window.innerHeight;
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const p of PARTS) {
      const label = labels.get(p.id)!;
      const state = fighter.part(p.id);
      const show = mode === 'hangar' && labelsVisible && (state.sep > 0.25 || fighter.isolated === p.id);
      if (!show) { label.classList.add('hidden'); continue; }
      fighter.partCenter(p.id, tmp);
      tmp.y += Math.min(state.size.y * 0.5, 1.8) + 0.15;
      tmp.project(camera);
      if (tmp.z > 1 || tmp.z < -1) { label.classList.add('hidden'); continue; }
      label.classList.remove('hidden');
      const x = (tmp.x * 0.5 + 0.5) * w;
      let y = (-tmp.y * 0.5 + 0.5) * h;
      const lw = label.offsetWidth + 6;
      const lh = 27;
      for (let attempt = 0; attempt < 12; attempt++) {
        const overlap = placed.some(r => Math.abs(r.x - x) < (r.w + lw) / 2 && Math.abs(r.y - y) < lh);
        if (!overlap) break;
        y -= lh;
      }
      placed.push({ x, y, w: lw, h: lh });
      label.style.left = x + 'px';
      label.style.top = y + 'px';
      label.classList.toggle('selected', fighter.selected === p.id);
      label.classList.toggle('dimmed', !!fighter.isolated && fighter.isolated !== p.id);
    }

    if (mode === 'space') {
      const markers = space.markers(camera, w, h);
      markerEls.forEach((el, i) => {
        const m = markers[i];
        el.classList.toggle('hidden', !m);
        if (m) {
          el.style.left = m.x + 'px';
          el.style.top = m.y + 'px';
          el.firstElementChild!.textContent = Math.round(m.distance * 3) + ' m';
        }
      });
      const aim = new THREE.Vector3(fighter.root.position.x, fighter.root.position.y + 0.6, fighter.root.position.z + 100).project(camera);
      $('crosshair').style.left = ((aim.x * 0.5 + 0.5) * w) + 'px';
      $('crosshair').style.top = ((-aim.y * 0.5 + 0.5) * h) + 'px';
      $('crosshair').classList.toggle('hit', space.hitFlash > 0);
      $('damage').style.opacity = String(space.damageFlash);
    } else {
      markerEls.forEach(el => el.classList.add('hidden'));
      $('damage').style.opacity = '0';
    }

    if (uiTimer > 0) return;
    uiTimer = 0.1;
    if (mode === 'space') {
      const speed = space.over ? 0 : (35 + drive.throttle * 40 + drive.boost * 25);
      $('score').textContent = String(space.score).padStart(4, '0');
      $('kills').textContent = String(space.kills);
      $('wave').textContent = String(space.wave).padStart(2, '0');
      $('speed').textContent = String(Math.round(speed));
      $('flight-reactor').textContent = String(Math.round(fighter.power * 100));
      $('flight-hull').textContent = String(Math.round(space.hull));
      $('speed-bar').style.width = speed + '%';
      $('reactor-bar').style.width = fighter.power * 100 + '%';
      $('hull-bar').style.width = space.hull + '%';
      $('boost-bar').style.width = boostEnergy * 100 + '%';
      $('boost-label').textContent = drive.boost > 0.1 ? 'ENGAGED' : boostExhausted ? 'RECHARGING' : 'READY';
      $('game-over').classList.toggle('hidden', !space.over);
      if (space.over) $('final-score').textContent = `Final score: ${space.score} · Drones destroyed: ${space.kills}`;
    } else {
      if (fighter.power > 0.99 && fighter.surge < 0.05) {
        $('power-status').textContent = 'ALL SYSTEMS NOMINAL';
      }
      const mirror = tab === 'specs' ? $<HTMLCanvasElement>('screen-mirror')
        : tab === 'inspector' && fighter.selected === 'cockpit_interior' ? $<HTMLCanvasElement>('screen-mirror-2') : null;
      if (mirror) mirror.getContext('2d')!.drawImage(fighter.screenCanvas, 0, 0);
      $('feed-status').textContent = fighter.power > 0.5 ? 'ONLINE' : 'OFFLINE';
    }
  }

  function frame(now: number) {
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.25);
    last = now;
    time += dt;
    const paused = help.open;

    if (mode === 'space') {
      const input = {
        yaw: paused ? 0 : Number(pressed('KeyA', 'ArrowLeft')) - Number(pressed('KeyD', 'ArrowRight')),
        pitch: paused ? 0 : Number(pressed('KeyW', 'ArrowUp')) - Number(pressed('KeyS', 'ArrowDown')),
        roll: paused ? 0 : Number(pressed('KeyE')) - Number(pressed('KeyQ')),
      };
      const wantsBoost = !paused && !space.over && pressed('ShiftLeft', 'ShiftRight');
      if (boostEnergy <= 0.01) boostExhausted = true;
      if (boostExhausted && boostEnergy > 0.25) boostExhausted = false;
      const boosting = wantsBoost && !boostExhausted;
      boostEnergy = clamp(boostEnergy + (boosting ? -0.22 : 0.12) * dt);
      drive.throttle = damp(drive.throttle, 0.55, 3, dt);
      drive.boost = damp(drive.boost, boosting ? 1 : 0, boosting ? 4 : 2.5, dt);
      drive.yaw = input.yaw;
      drive.pitch = input.pitch;
      drive.roll = input.roll;
      if (!paused) {
        fighter.updateBolts(dt);
        space.update(dt, fighter, input, drive.throttle, drive.boost);
        if (keys.has('Space')) fire(false);
      }
      const desired = new THREE.Vector3(
        fighter.root.position.x * 0.88 - space.attitude.yaw * 0.6,
        fighter.root.position.y + 5.8 - space.attitude.pitch * 0.5,
        -20 - drive.boost * 2.0,
      );
      camera.position.x = damp(camera.position.x, desired.x, 5, dt);
      camera.position.y = damp(camera.position.y, desired.y, 5, dt);
      camera.position.z = damp(camera.position.z, desired.z, 5, dt);
      chaseLook.set(fighter.root.position.x * 0.94, fighter.root.position.y + 0.8, 18);
      camera.lookAt(chaseLook);
      const fov = 55 + drive.boost * 9;
      if (Math.abs(camera.fov - fov) > 0.001) {
        camera.fov = damp(camera.fov, fov, 4, dt);
        camera.updateProjectionMatrix();
      }
    } else {
      const throttle = Number($<HTMLInputElement>('throttle').value) / 100;
      drive.throttle = damp(drive.throttle, throttle, 5, dt);
      drive.boost = damp(drive.boost, hangarBoost ? 1 : 0, 3, dt);
      fighter.updateBolts(dt);
      // Very subtle suspension motion keeps the suspended fighter alive.
      fighter.root.position.y = Math.sin(time * 0.85) * 0.035;
      hangar.userData.updateAtmosphere?.(time, highQuality);
    }

    if (!paused || mode === 'hangar') fighter.update(dt, drive);

    if (mode === 'hangar') {
      if (cameraMove) {
        const m = cameraMove;
        m.t = Math.min(1, m.t + dt / m.duration);
        const e = m.t * m.t * (3 - 2 * m.t);
        if (m.follow) {
          const center = fighter.partCenter(m.follow);
          const offset = m.to.clone().sub(m.targetTo);
          m.targetTo.copy(center);
          m.to.copy(center).add(offset);
        }
        camera.position.lerpVectors(m.from, m.to, e);
        controls.target.lerpVectors(m.targetFrom, m.targetTo, e);
        if (m.t >= 1) cameraMove = null;
      }
      controls.update(dt);
      // Hide hangar walls between the camera and the fighter on narrow screens.
      const cameraRadius = Math.hypot(camera.position.x, camera.position.z);
      for (const bay of hangar.children) {
        if (!bay.userData.hangarBay) continue;
        const facing = (bay.position.x * camera.position.x + bay.position.z * camera.position.z) /
          Math.max(1, cameraRadius * 30);
        bay.visible = cameraRadius < 27 || facing < 0.15;
      }
      if (scene.fog instanceof THREE.Fog) {
        const distance = camera.position.distanceTo(controls.target);
        scene.fog.near = Math.max(25, distance + 5);
        scene.fog.far = Math.max(68, distance + 48);
      }
    }

    hoverTimer -= dt;
    if (hoverPending && hoverTimer <= 0 && mode === 'hangar') {
      hoverPending = false;
      hoverTimer = 0.12;
      const id = pick(hoverX, hoverY);
      const tip = $('tooltip');
      tip.classList.toggle('hidden', !id);
      canvas.style.cursor = id ? 'pointer' : 'grab';
      if (id) {
        tip.textContent = PART_MAP[id].name;
        tip.style.left = (hoverX + 14) + 'px';
        tip.style.top = (hoverY + 14) + 'px';
      }
    }

    const engineTest = fighter.part('twin_ion_engines').test;
    audio.update(fighter.power, 1, Math.max(drive.throttle, engineTest), drive.boost, mode === 'space');
    updateUI(dt);
    composer.render(dt);
  }

  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    toast('Graphics context lost. Waiting for recovery…');
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  resize();
  syncRange('throttle', 25);
  syncUI();
  overview(undefined, 0.001);
  // Apply the initial framing before the first rendered frame.
  if (cameraMove) {
    const initial = cameraMove as CameraMove;
    camera.position.copy(initial.to);
    controls.target.copy(initial.targetTo);
    cameraMove = null;
    controls.update();
  }

  renderer.compile(scene, camera);
  last = performance.now();
  renderer.setAnimationLoop(frame);
  $('loading-bar').style.width = '100%';
  $('loading').classList.add('done');

  // Read-only diagnostics for browser verification.
  Object.defineProperty(window, '__tie', {
    value: {
      snapshot: () => ({
        mode, power: fighter.power, surge: fighter.surge, heat: fighter.heat,
        selected: fighter.selected, isolated: fighter.isolated,
        shots: fighter.shots, score: space.score, kills: space.kills, hull: space.hull,
        boost: drive.boost, throttle: drive.throttle,
        position: fighter.root.position.toArray(),
        parts: Object.fromEntries([...fighter.parts].map(([id, p]) => [id, { separation: p.sep, target: p.target }])),
        audio: { ready: audio.ready, enabled: audio.enabled },
        render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
      }),
      project: (id: PartId) => {
        const p = fighter.partCenter(id).project(camera);
        return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
      },
    },
  });
}

start().catch(fail);
