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
  noRaycast(g);
  return g;
}
