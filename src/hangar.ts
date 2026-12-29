import * as THREE from 'three';
import { noRaycast } from './effects';

export function createHangar(): THREE.Group {
  const g = new THREE.Group();
  const floorY = -4.15;

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(180, 96),
    new THREE.MeshStandardMaterial({ color: 0x0d1216, metalness: 0.1, roughness: 0.9 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = floorY - 0.12;
  floor.receiveShadow = true;
  g.add(floor);

  const deck = new THREE.Mesh(
    new THREE.CylinderGeometry(8.6, 8.9, 0.22, 96),
    new THREE.MeshStandardMaterial({ color: 0x171e24, metalness: 0.25, roughness: 0.78 }),
  );
  deck.position.y = floorY;
  deck.receiveShadow = true;
  g.add(deck);

  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(7.7, 7.7, 0.025, 96),
    new THREE.MeshStandardMaterial({ color: 0x11181e, metalness: 0.2, roughness: 0.8 }),
  );
  inner.position.y = floorY + 0.12;
  inner.receiveShadow = true;
  g.add(inner);

  const ring = (radius: number, width: number, color: number, opacity: number) => {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(radius - width / 2, radius + width / 2, 128),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = floorY + 0.14;
    g.add(m);
  };
  ring(8.25, 0.035, 0x8bb9c8, 0.55);
  ring(7.55, 0.018, 0x6b8490, 0.45);
  ring(5.2, 0.018, 0x6b8490, 0.3);
  ring(2.2, 0.025, 0x6b8490, 0.35);

  const tickGeo = new THREE.PlaneGeometry(0.035, 0.28);
  tickGeo.rotateX(-Math.PI / 2);
  const tickMat = new THREE.MeshBasicMaterial({ color: 0x8ba5b0, transparent: true, opacity: 0.45, side: THREE.DoubleSide });
  const ticks = new THREE.InstancedMesh(tickGeo, tickMat, 72);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 72; i++) {
    const a = i / 72 * Math.PI * 2;
    dummy.position.set(Math.cos(a) * 7.9, floorY + 0.145, Math.sin(a) * 7.9);
    dummy.rotation.set(0, -a + Math.PI / 2, 0);
    dummy.scale.set(1, 1, i % 6 === 0 ? 1.6 : 0.7);
    dummy.updateMatrix();
    ticks.setMatrixAt(i, dummy.matrix);
  }
  g.add(ticks);

  // Floor panel seams.
  const points: THREE.Vector3[] = [];
  for (let i = -12; i <= 12; i++) {
    const p = i * 4;
    points.push(new THREE.Vector3(p, floorY - 0.105, -48), new THREE.Vector3(p, floorY - 0.105, 48));
    points.push(new THREE.Vector3(-48, floorY - 0.105, p), new THREE.Vector3(48, floorY - 0.105, p));
  }
  g.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color: 0x34414a, transparent: true, opacity: 0.22 }),
  ));

  // Distant structural bays fade into the fog.
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x1a232b, metalness: 0.6, roughness: 0.55 });
  const lightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.65, 0.85, 1.0) });
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2;
    const bay = new THREE.Group();
    bay.position.set(Math.sin(a) * 30, floorY, Math.cos(a) * 30);
    bay.rotation.y = a;
    bay.userData.hangarBay = true;
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 17, 1.8), wallMat);
    pillar.position.y = 8.5;
    bay.add(pillar);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(11.8, 15, 0.5), wallMat);
    wall.position.set(0, 7.5, 0.8);
    bay.add(wall);
    for (let j = 0; j < 3; j++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.09, 0.08), lightMat);
      strip.position.set(0, 3 + j * 3.6, 0.48);
      bay.add(strip);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(12, 0.6, 1.2), wallMat);
    beam.position.set(0, 12, 0);
    bay.add(beam);
    g.add(bay);
  }

  // Small illuminated deck markers.
  const markerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.75, 0.3) });
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2 + Math.PI / 8;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.035, 0.09), markerMat);
    m.position.set(Math.cos(a) * 8.45, floorY + 0.13, Math.sin(a) * 8.45);
    m.rotation.y = -a + Math.PI / 2;
    g.add(m);
  }
  // Soft grounded contact shadow beneath the TIE/ln Fighter (cockpit pod + dual solar wing footprint)
  const csCanvas = document.createElement('canvas');
  csCanvas.width = 512;
  csCanvas.height = 512;
  const ctx = csCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);
  const drawBlob = (x: number, y: number, rx: number, ry: number, alpha: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const grd = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
    grd.addColorStop(0, `rgba(0,0,0,${alpha})`);
    grd.addColorStop(0.55, `rgba(0,0,0,${alpha * 0.48})`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawBlob(256, 256, 128, 128, 0.52); // central cockpit pod shadow
  drawBlob(118, 256, 46, 185, 0.62);  // port solar wing contact shadow
  drawBlob(394, 256, 46, 185, 0.62);  // starboard solar wing contact shadow
  const csTex = new THREE.CanvasTexture(csCanvas);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(11.5, 11.5),
    new THREE.MeshBasicMaterial({ map: csTex, transparent: true, depthWrite: false, opacity: 0.92 }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = floorY + 0.138;
  g.add(contactShadow);

  // Volumetric Studio Light Shafts (soft Fresnel + animated noise haze cones from overhead bay lights)
  const volGroup = new THREE.Group();
  const shaftUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
  };
  const makeShaftMat = (colorHex: number, opacity: number) => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shaftUniforms.uTime,
      uIntensity: shaftUniforms.uIntensity,
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        // Soft edge falloff so cone edges are never sharp
        float fresnel = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.75);
        // Smooth vertical fade at top fixture and floor
        float vFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
        // Drifting volumetric haze streaks
        float n1 = noise(vec2(vUv.x * 6.0 + uTime * 0.04, vUv.y * 3.0 - uTime * 0.06));
        float n2 = noise(vec2(vUv.x * 13.0 - uTime * 0.03, vUv.y * 6.5 + uTime * 0.04));
        float haze = 0.62 + 0.38 * (n1 * 0.65 + n2 * 0.35);
        float alpha = fresnel * vFade * haze * uOpacity * uIntensity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const addShaft = (pos: [number, number, number], target: [number, number, number], rTop: number, rBot: number, len: number, color: number, opacity: number) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, len, 32, 1, true);
    const mesh = new THREE.Mesh(geo, makeShaftMat(color, opacity));
    const p = new THREE.Vector3(...pos);
    const t = new THREE.Vector3(...target);
    const dir = t.clone().sub(p).normalize();
    mesh.position.copy(p).addScaledVector(dir, len * 0.48);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    volGroup.add(mesh);
  };

  // Primary warm studio key light shaft slanting down across the TIE Fighter
  addShaft([7.8, 12.2, 8.8], [-0.4, -3.8, -0.5], 1.1, 6.2, 20.5, 0xffe8cc, 0.062);
  // Secondary cool-blue overhead rim shaft tracing the silhouette
  addShaft([-8.2, 11.4, -8.5], [0.2, -3.8, 0.4], 0.9, 5.4, 20.0, 0x7cbaff, 0.052);
  // Subtle overhead hangar spotlight cone
  addShaft([0.0, 13.5, 1.2], [0.0, -4.0, 0.0], 1.5, 5.8, 18.0, 0xc8dff5, 0.036);
  g.add(volGroup);

  // Subtle atmospheric dust motes drifting through the volumetric studio shafts
  const moteCount = 360;
  const motePos = new Float32Array(moteCount * 3);
  const motePhase = new Float32Array(moteCount);
  const moteSize = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    const r = 1.8 + Math.random() * 14.5;
    const th = Math.random() * Math.PI * 2;
    motePos[i * 3] = Math.cos(th) * r;
    motePos[i * 3 + 1] = floorY + 0.6 + Math.random() * 12.5;
    motePos[i * 3 + 2] = Math.sin(th) * r;
    motePhase[i] = Math.random() * Math.PI * 2;
    moteSize[i] = 1.2 + Math.random() * 2.4;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhase, 1));
  moteGeo.setAttribute('aSize', new THREE.BufferAttribute(moteSize, 1));
  const moteUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.34 },
  };
  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: moteUniforms,
    vertexShader: `
      attribute float aPhase;
      attribute float aSize;
      uniform float uTime;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.18 + aPhase) * 0.32;
        p.y += cos(uTime * 0.13 + aPhase * 1.7) * 0.24;
        p.z += sin(uTime * 0.15 + aPhase * 0.9) * 0.32;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * (28.0 / max(1.0, -mv.z));
        vAlpha = 0.45 + 0.55 * sin(uTime * 0.65 + aPhase * 3.1);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float soft = smoothstep(0.5, 0.08, d);
        gl_FragColor = vec4(0.84, 0.91, 1.0, soft * vAlpha * uOpacity);
      }
    `,
  });
  const dustMotes = new THREE.Points(moteGeo, moteMat);
  g.add(dustMotes);

  g.userData.updateAtmosphere = (time: number, highQuality: boolean) => {
    shaftUniforms.uTime.value = time;
    shaftUniforms.uIntensity.value = highQuality ? 1.0 : 0.45;
    moteUniforms.uTime.value = time;
    moteUniforms.uOpacity.value = highQuality ? 0.36 : 0.0;
    dustMotes.visible = highQuality;
  };

  noRaycast(g);
  return g;
}
