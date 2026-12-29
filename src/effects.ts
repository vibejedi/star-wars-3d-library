import * as THREE from 'three';

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const damp = (a: number, b: number, rate: number, dt: number) => a + (b - a) * (1 - Math.exp(-rate * dt));

let glowTex: THREE.CanvasTexture | null = null;
export function glowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.12, 'rgba(255,255,255,.75)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export function noRaycast(o: THREE.Object3D) {
  o.traverse(c => { c.raycast = () => {}; });
}

export function makeGlow(color: THREE.ColorRepresentation, size: number, opacity = 1): THREE.Sprite {
  const m = new THREE.SpriteMaterial({
    map: glowTexture(), color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(size);
  s.raycast = () => {};
  s.userData.effect = true;
  return s;
}

export interface Plume {
  group: THREE.Group;
  set(intensity: number, length: number, time: number): void;
}

export function makePlume(color: THREE.ColorRepresentation, radius: number, direction: THREE.Vector3): Plume {
  const group = new THREE.Group();
  group.userData.effect = true;
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), direction.clone().normalize());
  const layers: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  const base = new THREE.Color(color);

  for (let i = 0; i < 2; i++) {
    const geo = new THREE.CylinderGeometry(1, 0.12, 1, 32, 16, true);
    // Cylinder top (+Y) becomes the nozzle; extend toward -Z.
    geo.translate(0, -0.5, 0);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 1 },
        uColor: { value: i === 0 ? base.clone() : base.clone().lerp(new THREE.Color(1, 1, 1), 0.72) },
        uInner: { value: i },
      },
      vertexShader: `
        uniform float uTime;
        varying float vT;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vT = -position.z;
          vec3 p = position;
          float wave = sin(vT * 19.0 - uTime * 38.0) * 0.055 + sin(vT * 31.0 - uTime * 53.0 + atan(p.y, p.x) * 3.0) * 0.035;
          p.xy *= 1.0 + wave * vT;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uColor;
        uniform float uInner;
        varying float vT;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          float facing = abs(dot(normalize(vN), normalize(vV)));
          float body = pow(facing, 1.65);
          float fade = pow(clamp(1.0 - vT, 0.0, 1.0), 1.45);
          float start = smoothstep(0.0, 0.035, vT);
          float bands = 0.82 + 0.18 * sin(vT * 32.0 - uTime * 45.0);
          float a = body * fade * start * bands * uIntensity * (uInner > 0.5 ? 0.85 : 0.48);
          gl_FragColor = vec4(uColor * (1.4 + uInner * 1.3) * a, a);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    group.add(mesh);
    layers.push({ mesh, mat });
  }
  const glow = makeGlow(color, radius * 3.4, 0.65);
  group.add(glow);
  noRaycast(group);

  return {
    group,
    set(intensity, length, time) {
      group.visible = intensity > 0.008;
      layers.forEach(({ mesh, mat }, i) => {
        const r = radius * (i === 0 ? 1 : 0.48) * (0.72 + 0.28 * Math.min(intensity, 1.6));
        mesh.scale.set(r, r, Math.max(0.001, length * (i === 0 ? 1 : 0.68)));
        mat.uniforms.uTime.value = time;
        mat.uniforms.uIntensity.value = intensity;
      });
      glow.material.opacity = clamp(intensity * 0.55, 0, 0.9);
      glow.scale.setScalar(radius * (2.4 + Math.min(intensity, 2) * 1.5));
    },
  };
}

export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
