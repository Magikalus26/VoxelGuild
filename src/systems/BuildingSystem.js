import * as THREE from 'three';
import {
  createToonMaterial,
  outlineGroup
} from '../utils/ProceduralAssets.js';
import { getTerrainHeight, isInQuarryPit } from '../world/ChunkManager.js';

export const BUILDING_CATALOG = [
  {
    id: 'forge',
    name: 'Atelier / Forge',
    category: 'batiment',
    icon: '⚒️',
    desc: 'Débloque les Pioches Fer & Tech et le Fourgon 4x4.',
    radius: 2.8,
    sizeX: 4.8,
    sizeZ: 3.8,
    cost: { wood: 6, stone: 8 }
  },
  {
    id: 'house',
    name: 'Maison Médiévale',
    category: 'batiment',
    icon: '🏠',
    desc: 'Maison cosy à colombages et toit de tuiles.',
    radius: 3.0,
    sizeX: 5.0,
    sizeZ: 4.6,
    cost: { wood: 10, stone: 8 }
  },
  {
    id: 'workbench',
    name: 'Établi en bois',
    category: 'mobilier',
    icon: '🪚',
    desc: 'Station de craft rapide pour outils et meubles.',
    radius: 1.15,
    sizeX: 2.0,
    sizeZ: 1.2,
    cost: { wood: 4 }
  },
  {
    id: 'anvil',
    name: 'Enclume',
    category: 'mobilier',
    icon: '🔨',
    desc: 'Enclume de forgeron sur billot de chêne.',
    radius: 0.9,
    sizeX: 1.2,
    sizeZ: 1.2,
    cost: { wood: 2, iron: 4 }
  },
  {
    id: 'chest',
    name: 'Coffre de stockage',
    category: 'mobilier',
    icon: '🧰',
    desc: 'Augmente la capacité du sac (+25 blocs par coffre).',
    radius: 1.0,
    sizeX: 1.5,
    sizeZ: 1.0,
    cost: { wood: 5, stone: 2 }
  },
  {
    id: 'bench',
    name: 'Banc en bois',
    category: 'mobilier',
    icon: '🪑',
    desc: 'Banc médiéval cosy pour aménager ton camp.',
    radius: 1.1,
    sizeX: 2.2,
    sizeZ: 1.0,
    cost: { wood: 3 }
  },
  {
    id: 'lamp',
    name: 'Lampadaire',
    category: 'mobilier',
    icon: '🏮',
    desc: 'Lanterne steampunk en laiton éclairant la nuit.',
    radius: 0.65,
    sizeX: 0.9,
    sizeZ: 0.9,
    cost: { wood: 2, stone: 3 }
  }
];

export function getBuildingDef(id) {
  return BUILDING_CATALOG.find((b) => b.id === id) || null;
}

/**
 * Constructs a detailed cel-shaded procedural 3D model for any building or medieval furniture item.
 */
function createBuildingMesh(typeId) {
  const group = new THREE.Group();
  const woodMat = createToonMaterial({ textureType: 'wood', color: 0xb67a44 });
  const darkWoodMat = createToonMaterial({ textureType: 'darkWood', color: 0x623c20 });
  const stoneMat = createToonMaterial({ textureType: 'stone', color: 0xa4aab3 });
  const plasterMat = createToonMaterial({ textureType: 'plasterTimber', color: 0xf7efe0 });
  const roofMat = createToonMaterial({ textureType: 'roofTile', color: 0xc25b40 });
  const slateMat = createToonMaterial({ textureType: 'stone', color: 0x4b5563 });
  const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });
  const ironMat = createToonMaterial({ color: 0x3b4048 });
  const warmGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd570 });
  const fireGlowMat = new THREE.MeshBasicMaterial({ color: 0xff7b29 });

  switch (typeId) {
    case 'forge': {
      // Stone workshop foundation
      const base = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.5, 3.8), stoneMat);
      base.position.y = 0.25;
      base.receiveShadow = true;
      base.castShadow = true;
      group.add(base);

      // Left enclosed workshop wing (timber-plaster)
      const walls = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.35, 3.2), plasterMat);
      walls.position.set(-0.95, 1.65, 0);
      walls.castShadow = true;
      walls.receiveShadow = true;
      group.add(walls);

      // Right open blacksmith canopy pillars
      for (const pz of [-1.45, 1.45]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.35, 0.24), darkWoodMat);
        post.position.set(2.0, 1.65, pz);
        post.castShadow = true;
        group.add(post);
      }

      // Stone forge hearth + glowing furnace mouth
      const furnace = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.65, 1.45), stoneMat);
      furnace.position.set(1.0, 1.32, -0.85);
      furnace.castShadow = true;
      group.add(furnace);

      const fireBox = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.62, 0.2), fireGlowMat);
      fireBox.position.set(1.0, 1.25, -0.08);
      fireBox.userData.noOutline = true;
      group.add(fireBox);

      // Tall stone & brass chimney
      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.82, 2.8, 0.82), stoneMat);
      chimney.position.set(1.0, 3.4, -0.95);
      chimney.castShadow = true;
      group.add(chimney);

      const brassCap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.45, 0.28, 6), brassMat);
      brassCap.position.set(1.0, 4.92, -0.95);
      group.add(brassCap);

      // Steep pitched slate roof covering both workshop & forge bay
      const roofGeo = new THREE.ConeGeometry(3.85, 1.9, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, slateMat);
      roof.scale.set(1.08, 1.0, 0.88);
      roof.position.set(0.05, 3.7, 0);
      roof.castShadow = true;
      group.add(roof);

      // Built-in side anvil under canopy
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.62, 7), darkWoodMat);
      stump.position.set(1.35, 0.8, 0.85);
      const anvilTop = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.28, 0.32), ironMat);
      anvilTop.position.set(1.35, 1.22, 0.85);
      group.add(stump, anvilTop);

      // Warm workshop window
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.72, 0.1), warmGlowMat);
      win.position.set(-0.95, 1.85, 1.62);
      group.add(win);

      // Subtle warm forge light
      const light = new THREE.PointLight(0xff8a3d, 2.2, 12, 1.6);
      light.position.set(1.1, 1.6, 0.4);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    case 'house': {
      // Stone foundation
      const base = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.55, 4.4), stoneMat);
      base.position.y = 0.275;
      base.castShadow = true;
      base.receiveShadow = true;
      group.add(base);

      // Main timber-frame medieval cottage body (colombages)
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.65, 4.0), plasterMat);
      body.position.y = 1.88;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      // Slightly overhanging upper timber beam trim
      const beamTrim = new THREE.Mesh(new THREE.BoxGeometry(4.78, 0.22, 4.28), darkWoodMat);
      beamTrim.position.y = 3.22;
      group.add(beamTrim);

      // Pitched terracotta tiled gable roof
      const roofShape = new THREE.Shape();
      roofShape.moveTo(-2.75, 0);
      roofShape.lineTo(0, 2.15);
      roofShape.lineTo(2.75, 0);
      roofShape.closePath();
      const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 4.6, bevelEnabled: false });
      roofGeo.translate(0, 0, -2.3);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 3.25;
      roof.castShadow = true;
      group.add(roof);

      // Chimney
      const chim = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.75, 0.7), stoneMat);
      chim.position.set(1.25, 4.65, -0.75);
      chim.castShadow = true;
      group.add(chim);

      // Cozy Oak Front Door + Brass Handle + Step
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.96, 1.72, 0.14), darkWoodMat);
      door.position.set(0, 1.4, 2.04);
      const handle = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), brassMat);
      handle.position.set(0.32, 1.38, 2.14);
      const step = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.26, 0.65), stoneMat);
      step.position.set(0, 0.13, 2.35);
      group.add(door, handle, step);

      // Warm lit mullioned windows (front + sides)
      const winPositions = [
        [-1.35, 1.92, 2.04, 0],
        [1.35, 1.92, 2.04, 0],
        [-2.28, 1.92, 0, Math.PI / 2],
        [2.28, 1.92, 0, Math.PI / 2]
      ];
      for (const [wx, wy, wz, ry] of winPositions) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.84, 0.12), darkWoodMat);
        frame.position.set(wx, wy, wz);
        frame.rotation.y = ry;
        const glass = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.66, 0.15), warmGlowMat);
        glass.position.set(wx, wy, wz);
        glass.rotation.y = ry;
        glass.userData.noOutline = true;
        group.add(frame, glass);
      }

      const houseLight = new THREE.PointLight(0xffd27d, 1.4, 11, 1.6);
      houseLight.position.set(0, 2.1, 2.9);
      group.add(houseLight);
      group.userData.dynamicLight = houseLight;
      break;
    }

    case 'workbench': {
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.18, 1.05), woodMat);
      top.position.y = 0.96;
      top.castShadow = true;
      top.receiveShadow = true;
      group.add(top);

      const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.1, 0.82), darkWoodMat);
      shelf.position.y = 0.34;
      group.add(shelf);

      for (const lx of [-0.82, 0.82]) {
        for (const lz of [-0.4, 0.4]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.92, 0.14), darkWoodMat);
          leg.position.set(lx, 0.46, lz);
          leg.castShadow = true;
          group.add(leg);
        }
      }
      // Brass vise & mallet on top
      const vise = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.24), brassMat);
      vise.position.set(-0.75, 0.92, 0.56);
      const toolBox = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.32), brassMat);
      toolBox.position.set(0.45, 1.14, -0.18);
      group.add(vise, toolBox);
      break;
    }

    case 'anvil': {
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.68, 8), darkWoodMat);
      stump.position.y = 0.34;
      stump.castShadow = true;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.1, 8), ironMat);
      band.position.y = 0.54;
      const baseFoot = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.18, 0.42), ironMat);
      baseFoot.position.y = 0.77;
      const waist = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.28), ironMat);
      waist.position.y = 0.96;
      const face = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.38), ironMat);
      face.position.y = 1.16;
      face.castShadow = true;
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.45, 6), ironMat);
      horn.rotation.z = -Math.PI / 2;
      horn.position.set(0.65, 1.18, 0);
      group.add(stump, band, baseFoot, waist, face, horn);
      break;
    }

    case 'chest': {
      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.68, 0.92), woodMat);
      lower.position.y = 0.34;
      lower.castShadow = true;
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.42, 8, 1, false, 0, Math.PI), darkWoodMat);
      lid.rotation.z = Math.PI / 2;
      lid.rotation.x = Math.PI / 2;
      lid.position.y = 0.68;
      lid.castShadow = true;
      const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 0.98), brassMat);
      strapL.position.set(-0.46, 0.5, 0);
      const strapR = strapL.clone();
      strapR.position.x = 0.46;
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.12), brassMat);
      lock.position.set(0, 0.64, 0.48);
      group.add(lower, lid, strapL, strapR, lock);
      break;
    }

    case 'bench': {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 0.56), woodMat);
      seat.position.y = 0.52;
      seat.castShadow = true;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.46, 0.12), woodMat);
      back.position.set(0, 0.92, -0.25);
      back.rotation.x = -0.14;
      back.castShadow = true;
      group.add(seat, back);

      for (const sx of [-0.82, 0.82]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.52), ironMat);
        leg.position.set(sx, 0.26, 0);
        leg.castShadow = true;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.65, 0.1), ironMat);
        post.position.set(sx, 0.82, -0.24);
        group.add(leg, post);
      }
      break;
    }

    case 'lamp': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.4, 8), ironMat);
      base.position.y = 0.2;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 3.1, 7), ironMat);
      pole.position.y = 1.9;
      pole.castShadow = true;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.1, 0.1), brassMat);
      arm.position.set(0.32, 3.38, 0);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.24, 6), brassMat);
      cap.position.set(0.64, 3.3, 0);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.46, 0.34), warmGlowMat);
      glass.position.set(0.64, 2.98, 0);
      glass.userData.noOutline = true;
      group.add(base, pole, arm, cap, glass);

      const lampLight = new THREE.PointLight(0xffd782, 3.0, 15, 1.5);
      lampLight.position.set(0.64, 2.85, 0);
      group.add(lampLight);
      group.userData.dynamicLight = lampLight;
      break;
    }

    default: {
      const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), woodMat);
      box.position.y = 0.5;
      group.add(box);
    }
  }

  outlineGroup(group, 24);
  return group;
}

export class BuildingSystem {
  constructor(scene) {
    this.scene = scene;
    this.placedGroup = new THREE.Group();
    this.placedGroup.name = 'PlacedBuildings';
    this.scene.add(this.placedGroup);

    this.placed = []; // { uid, id, x, y, z, rotY, radius, mesh, starter }
    this.nextUid = 1;

    // Placement Mode State
    this.active = false;
    this.demolishMode = false;
    this.selectedId = 'forge';
    this.gridSnap = true;
    this.rotationY = 0;

    this.previewGroup = new THREE.Group();
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    this.previewMesh = null;
    this.previewValid = false;
    this.previewReason = '';
    this.previewPos = new THREE.Vector3();
    this.demolishTarget = null;

    this._buildHologramGrid();
    this._buildDemolishIndicator();
    this._setPreviewModel(this.selectedId);
    this.spawnStarterCampFurniture();
  }

  /**
   * Spawns a cozy starter Workbench & Lampadaire at Base Camp so players can craft right away.
   */
  spawnStarterCampFurniture() {
    if (this.placed.length > 0) return;
    this._instantiateBuilding('workbench', 4.5, -5.0, -Math.PI * 0.25, true);
    this._instantiateBuilding('lamp', -3.5, -5.2, Math.PI * 0.2, true);
  }

  _buildHologramGrid() {
    this.holoGridGroup = new THREE.Group();
    this.holoGridGroup.visible = false;

    const gridSize = 14;
    const divisions = 14;
    const grid = new THREE.GridHelper(gridSize, divisions, 0x38bdf8, 0x0284c7);
    grid.material.transparent = true;
    grid.material.opacity = 0.65;
    grid.position.y = 0.08;
    this.holoGridGroup.add(grid);

    // Glowing translucent holographic disc/plane underneath
    const planeGeo = new THREE.PlaneGeometry(gridSize, gridSize);
    planeGeo.rotateX(-Math.PI / 2);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const plane = new THREE.Mesh(planeGeo, planeMat);
    plane.position.y = 0.05;
    this.holoGridGroup.add(plane);

    this.scene.add(this.holoGridGroup);
  }

  _buildDemolishIndicator() {
    const ringGeo = new THREE.RingGeometry(1.1, 1.45, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide
    });
    this.demolishRing = new THREE.Mesh(ringGeo, ringMat);
    this.demolishRing.visible = false;
    this.scene.add(this.demolishRing);
  }

  _setPreviewModel(typeId) {
    if (this.previewMesh) {
      this.previewGroup.remove(this.previewMesh);
    }
    const model = createBuildingMesh(typeId);
    // Replace all child materials with translucent glowing hologram material (blue/red updated per frame)
    this.holoFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.36,
      depthWrite: false
    });
    this.holoEdgeMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.95
    });

    model.traverse((child) => {
      if (child.isLight) {
        child.visible = false;
      } else if (child.isMesh) {
        child.material = this.holoFillMat;
        child.castShadow = false;
        child.receiveShadow = false;
      } else if (child.isLineSegments) {
        child.material = this.holoEdgeMat;
      }
    });

    this.previewMesh = model;
    this.previewGroup.add(model);
  }

  setActive(active) {
    this.active = active;
    this.previewGroup.visible = active && !this.demolishMode;
    this.holoGridGroup.visible = active && !this.demolishMode;
    if (!active) {
      this.demolishMode = false;
      this.demolishRing.visible = false;
    }
  }

  setDemolishMode(enabled) {
    this.demolishMode = enabled;
    this.previewGroup.visible = this.active && !enabled;
    this.holoGridGroup.visible = this.active && !enabled;
    if (!enabled) this.demolishRing.visible = false;
  }

  selectBuilding(id) {
    if (!getBuildingDef(id)) return;
    this.selectedId = id;
    this.demolishMode = false;
    this._setPreviewModel(id);
    if (this.active) {
      this.previewGroup.visible = true;
      this.holoGridGroup.visible = true;
      this.demolishRing.visible = false;
    }
  }

  toggleGridSnap() {
    this.gridSnap = !this.gridSnap;
    return this.gridSnap;
  }

  rotatePreview() {
    this.rotationY = (this.rotationY + Math.PI / 4) % (Math.PI * 2);
  }

  /**
   * Updates hologram position, slope/collision check, and valid (blue) vs invalid (red) tint.
   */
  update(player, chunkManager, vehicleManager, elapsed, nightFactor) {
    // Update night intensity of lamps & forge lights
    for (const item of this.placed) {
      const light = item.mesh.userData.dynamicLight;
      if (light) {
        const baseIntensity = item.id === 'lamp' ? 1.4 + nightFactor * 3.8 : 1.5 + nightFactor * 1.8;
        light.intensity = baseIntensity + Math.sin(elapsed * 6 + item.uid) * 0.18;
      }
    }

    if (!this.active || player.mountedVehicle) {
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
      this.demolishRing.visible = false;
      return;
    }

    const fwd = player.getForwardVector();

    if (this.demolishMode) {
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
      // Find nearest non-starter building in front of player
      const targetX = player.position.x + fwd.x * 3.2;
      const targetZ = player.position.z + fwd.z * 3.2;
      let nearest = null;
      let bestD = 5.2;
      for (const b of this.placed) {
        if (b.starter) continue;
        const d = Math.hypot(b.x - targetX, b.z - targetZ);
        if (d < bestD) {
          bestD = d;
          nearest = b;
        }
      }
      this.demolishTarget = nearest;
      if (nearest) {
        this.demolishRing.visible = true;
        this.demolishRing.position.set(nearest.x, nearest.y + 0.14, nearest.z);
        this.demolishRing.scale.setScalar(Math.max(1, nearest.radius * 0.9));
      } else {
        this.demolishRing.visible = false;
      }
      return;
    }

    const def = getBuildingDef(this.selectedId);
    const placeDist = def.category === 'batiment' ? 5.6 : 3.4;
    let tx = player.position.x + fwd.x * placeDist;
    let tz = player.position.z + fwd.z * placeDist;

    if (this.gridSnap) {
      tx = Math.round(tx);
      tz = Math.round(tz);
    }

    const ty = getTerrainHeight(tx, tz);
    this.previewPos.set(tx, ty, tz);

    this.previewGroup.visible = true;
    this.previewGroup.position.set(tx, ty + Math.sin(elapsed * 4) * 0.03, tz);
    this.previewGroup.rotation.y = this.rotationY;

    this.holoGridGroup.visible = true;
    this.holoGridGroup.position.set(Math.round(tx), ty, Math.round(tz));

    // Validate placement: flat ground, outside quarry pit, no collisions, sufficient resources
    const validation = this._validatePlacement(def, tx, ty, tz, player, chunkManager, vehicleManager);
    this.previewValid = validation.valid;
    this.previewReason = validation.reason;

    if (validation.valid) {
      this.holoFillMat.color.setHex(0x38bdf8);
      this.holoEdgeMat.color.setHex(0x93e5ff);
    } else {
      this.holoFillMat.color.setHex(0xef4444);
      this.holoEdgeMat.color.setHex(0xfca5a5);
    }
  }

  _validatePlacement(def, x, y, z, player, chunkManager, vehicleManager) {
    // 1. Disallow building inside the deep open-pit quarry crater
    if (isInQuarryPit(x, z)) {
      return { valid: false, reason: 'Impossible dans la carrière' };
    }

    // 2. Check terrain flatness across footprint corners
    const halfX = def.sizeX * 0.5;
    const halfZ = def.sizeZ * 0.5;
    const samples = [
      getTerrainHeight(x - halfX, z - halfZ),
      getTerrainHeight(x + halfX, z - halfZ),
      getTerrainHeight(x - halfX, z + halfZ),
      getTerrainHeight(x + halfX, z + halfZ)
    ];
    let minH = y;
    let maxH = y;
    for (const sh of samples) {
      if (sh < minH) minH = sh;
      if (sh > maxH) maxH = sh;
    }
    if (maxH - minH > 0.85) {
      return { valid: false, reason: 'Terrain trop pentu' };
    }

    // 3. Check overlap with player
    if (Math.hypot(x - player.position.x, z - player.position.z) < def.radius + player.radius * 0.9) {
      return { valid: false, reason: 'Trop proche du joueur' };
    }

    // 4. Check overlap with vehicles
    if (vehicleManager.hasVehicleAt(x, z, def.radius)) {
      return { valid: false, reason: 'Collision avec un véhicule' };
    }

    // 5. Check overlap with existing placed buildings
    for (const b of this.placed) {
      if (Math.hypot(x - b.x, z - b.z) < def.radius + b.radius - 0.15) {
        return { valid: false, reason: 'Collision avec un bâtiment' };
      }
    }

    // 6. Check overlap with trees / ore blocks
    if (chunkManager.hasObstacleAt(x, z, def.radius)) {
      return { valid: false, reason: 'Obstacle naturel sur la zone' };
    }

    // 7. Check resources
    const nearbyVeh = vehicleManager.getNearestVehicle(player.position, 14, false);
    if (!player.hasResources(def.cost, nearbyVeh)) {
      return { valid: false, reason: 'Ressources insuffisantes' };
    }

    return { valid: true, reason: 'Placement valide' };
  }

  /**
   * Attempts to place the currently previewed building/furniture (or demolish target).
   */
  confirmAction(player, vehicleManager) {
    if (!this.active) return { ok: false };

    if (this.demolishMode) {
      if (!this.demolishTarget) return { ok: false, message: 'Vise un bâtiment à retirer' };
      const target = this.demolishTarget;
      const def = getBuildingDef(target.id);
      this.placedGroup.remove(target.mesh);
      this.placed = this.placed.filter((b) => b.uid !== target.uid);
      if (def) {
        player.refundResources(def.cost);
        if (target.id === 'chest') {
          this.syncChestCapacityBonus(player);
        }
      }
      this.demolishTarget = null;
      return { ok: true, action: 'demolish', name: def ? def.name : 'Structure' };
    }

    if (!this.previewValid) {
      return { ok: false, message: this.previewReason || 'Placement invalide' };
    }

    const def = getBuildingDef(this.selectedId);
    const nearbyVeh = vehicleManager.getNearestVehicle(player.position, 14, false);
    if (!player.consumeResources(def.cost, nearbyVeh)) {
      return { ok: false, message: 'Ressources insuffisantes' };
    }

    const placedItem = this._instantiateBuilding(
      def.id,
      this.previewPos.x,
      this.previewPos.z,
      this.rotationY,
      false
    );
    if (def.id === 'chest') {
      this.syncChestCapacityBonus(player);
    }
    return { ok: true, action: 'place', item: placedItem, def };
  }

  _instantiateBuilding(id, x, z, rotY, starter = false) {
    const def = getBuildingDef(id);
    if (!def) return null;
    const y = getTerrainHeight(x, z);
    const mesh = createBuildingMesh(id);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    this.placedGroup.add(mesh);

    const record = {
      uid: this.nextUid++,
      id,
      x,
      y,
      z,
      rotY,
      radius: def.radius,
      mesh,
      starter
    };
    this.placed.push(record);
    return record;
  }

  syncChestCapacityBonus(player) {
    const chests = this.placed.filter((b) => b.id === 'chest').length;
    player.inventoryCapacity = 80 + chests * 25;
  }

  hasForgeBuilt() {
    return this.placed.some((b) => b.id === 'forge' || b.id === 'anvil');
  }

  /**
   * Checks if player is standing near a Workbench, Anvil, or Atelier / Forge.
   */
  getNearbyStation(pos) {
    const hasForgeWorld = this.hasForgeBuilt();
    let closest = null;
    let bestD = 7.2;
    for (const b of this.placed) {
      if (b.id !== 'forge' && b.id !== 'workbench' && b.id !== 'anvil') continue;
      const d = Math.hypot(b.x - pos.x, b.z - pos.z);
      if (d < bestD) {
        bestD = d;
        closest = b;
      }
    }
    if (!closest) {
      return { near: false, hasForgeAccess: hasForgeWorld, stationName: null };
    }
    const def = getBuildingDef(closest.id);
    return {
      near: true,
      hasForgeAccess: hasForgeWorld || closest.id === 'forge' || closest.id === 'anvil',
      stationName: def ? def.name : 'Atelier'
    };
  }

  resolveCollisions(pos, entityRadius) {
    for (const b of this.placed) {
      const dx = pos.x - b.x;
      const dz = pos.z - b.z;
      const minD = entityRadius + b.radius * 0.85;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 0.0001) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      }
    }
  }

  serialize() {
    return this.placed.map((b) => ({
      id: b.id,
      x: b.x,
      z: b.z,
      rotY: b.rotY,
      starter: Boolean(b.starter)
    }));
  }

  deserialize(list, player) {
    for (const b of this.placed) {
      this.placedGroup.remove(b.mesh);
    }
    this.placed = [];
    this.nextUid = 1;

    if (Array.isArray(list) && list.length > 0) {
      for (const item of list) {
        this._instantiateBuilding(item.id, item.x, item.z, item.rotY || 0, Boolean(item.starter));
      }
    } else {
      this.spawnStarterCampFurniture();
    }
    if (player) this.syncChestCapacityBonus(player);
  }
}
