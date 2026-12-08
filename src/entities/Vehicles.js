import * as THREE from 'three';
import {
  RESOURCE_META,
  RESOURCE_KEYS,
  createToonMaterial,
  outlineGroup
} from '../utils/ProceduralAssets.js';
import { getTerrainHeight, getTerrainNormal } from '../world/ChunkManager.js';

class BaseVehicle {
  constructor(scene, config) {
    this.scene = scene;
    this.id = config.id;
    this.name = config.name;
    this.capacity = config.capacity;
    this.maxSpeed = config.maxSpeed;
    this.turnRate = config.turnRate;
    this.collisionRadius = config.collisionRadius;
    this.unlocked = config.unlocked;

    this.group = new THREE.Group();
    this.group.name = `Vehicle_${this.id}`;
    this.scene.add(this.group);

    this.modelRoot = new THREE.Group();
    this.group.add(this.modelRoot);

    this.position = new THREE.Vector3(config.startX, getTerrainHeight(config.startX, config.startZ), config.startZ);
    this.rotationY = config.startRotY || 0;
    this.currentSpeed = 0;
    this.steerAngle = 0;

    this.cargo = { wood: 0, stone: 0, iron: 0, crystal: 0 };
    this.cargoMeshes = [];
    this.wheels = [];
    this.frontWheelPivots = [];
    this.seatOffset = new THREE.Vector3(0, 1.0, 0);
    this.headlightsOn = true;
    this.hasHeadlights = false;

    this._normal = new THREE.Vector3();
    this._seatWorld = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._quat = new THREE.Quaternion();
    this._yawQuat = new THREE.Quaternion();
    this._tiltQuat = new THREE.Quaternion();
  }

  getCargoTotal() {
    return RESOURCE_KEYS.reduce((s, k) => s + (this.cargo[k] || 0), 0);
  }

  getFreeSpace() {
    return Math.max(0, this.capacity - this.getCargoTotal());
  }

  addCargo(type, amount) {
    const add = Math.min(this.getFreeSpace(), amount);
    if (add <= 0) return 0;
    this.cargo[type] = (this.cargo[type] || 0) + add;
    this.refreshCargoVisuals();
    return add;
  }

  refreshCargoVisuals() {
    if (!this.cargoMeshes.length) return;
    const total = this.getCargoTotal();
    const fillRatio = Math.min(1, total / Math.max(1, this.capacity));
    const visibleCount = Math.min(this.cargoMeshes.length, Math.ceil(fillRatio * this.cargoMeshes.length));

    const colors = [];
    if (total > 0 && visibleCount > 0) {
      for (const k of RESOURCE_KEYS) {
        const c = this.cargo[k] || 0;
        if (c <= 0) continue;
        const share = Math.max(1, Math.round((c / total) * visibleCount));
        for (let i = 0; i < share; i++) {
          colors.push(RESOURCE_META[k].color);
        }
      }
    }

    for (let i = 0; i < this.cargoMeshes.length; i++) {
      const mesh = this.cargoMeshes[i];
      if (i < visibleCount) {
        mesh.visible = true;
        mesh.material.color.setHex(colors[i % Math.max(1, colors.length)] ?? 0xa46b39);
      } else {
        mesh.visible = false;
      }
    }
  }

  getDriverSeatWorldPos() {
    this.group.updateMatrixWorld(true);
    this._seatWorld.copy(this.seatOffset);
    this.modelRoot.localToWorld(this._seatWorld);
    return this._seatWorld;
  }

  getDismountPosition() {
    // Place pioneer cleanly on the left side of the vehicle
    const sideX = Math.cos(this.rotationY) * (this.collisionRadius + 1.15);
    const sideZ = -Math.sin(this.rotationY) * (this.collisionRadius + 1.15);
    const x = this.position.x + sideX;
    const z = this.position.z + sideZ;
    return new THREE.Vector3(x, getTerrainHeight(x, z), z);
  }

  setHeadlights(on) {
    this.headlightsOn = on;
  }

  update(dt, isDriven, moveInput, cameraYaw, chunkManager, resolveExtraCollisions) {
    if (!this.unlocked) {
      this.group.position.copy(this.position);
      this.group.rotation.set(0, this.rotationY, 0);
      return;
    }

    if (isDriven) {
      const inputLen = Math.hypot(moveInput.x, moveInput.y);
      if (inputLen > 0.08) {
        const clamped = Math.min(1, inputLen);
        const nx = moveInput.x / inputLen;
        const ny = moveInput.y / inputLen;

        // Intuitive camera-relative arcade steering for touchscreens & keyboard
        const sinY = Math.sin(cameraYaw);
        const cosY = Math.cos(cameraYaw);
        const desiredX = nx * cosY - ny * sinY;
        const desiredZ = -nx * sinY - ny * cosY;
        const targetAngle = Math.atan2(desiredX, desiredZ);

        let diff = targetAngle - this.rotationY;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        // Allow reversing if pulling almost directly opposite while nearly stopped
        const absDiff = Math.abs(diff);
        if (absDiff > Math.PI * 0.78 && this.currentSpeed < 2.2) {
          const revDiff = diff > 0 ? diff - Math.PI : diff + Math.PI;
          this.rotationY += revDiff * Math.min(1, dt * this.turnRate * 0.7);
          this.steerAngle = Math.max(-0.45, Math.min(0.45, revDiff * 1.1));
          const targetSpd = -this.maxSpeed * 0.45 * clamped;
          this.currentSpeed += (targetSpd - this.currentSpeed) * Math.min(1, dt * 6);
        } else {
          const turnFactor = Math.min(1, dt * this.turnRate);
          this.rotationY += diff * turnFactor;
          this.steerAngle = Math.max(-0.48, Math.min(0.48, diff * 1.15));
          const targetSpd = this.maxSpeed * clamped * Math.max(0.35, Math.cos(diff * 0.55));
          this.currentSpeed += (targetSpd - this.currentSpeed) * Math.min(1, dt * 5.2);
        }
      } else {
        this.currentSpeed *= Math.max(0, 1 - dt * 5.5);
        this.steerAngle *= Math.max(0, 1 - dt * 8);
      }
    } else {
      this.currentSpeed *= Math.max(0, 1 - dt * 6.5);
      this.steerAngle *= Math.max(0, 1 - dt * 6);
    }

    if (Math.abs(this.currentSpeed) > 0.03) {
      this.position.x += Math.sin(this.rotationY) * this.currentSpeed * dt;
      this.position.z += Math.cos(this.rotationY) * this.currentSpeed * dt;

      chunkManager.resolveCollisions(this.position, this.collisionRadius);
      if (resolveExtraCollisions) {
        resolveExtraCollisions(this.position, this.collisionRadius, this);
      }
    }

    // Terrain height & smooth slope alignment (feels awesome climbing quarry ramp!)
    const groundY = getTerrainHeight(this.position.x, this.position.z);
    this.position.y += (groundY - this.position.y) * Math.min(1, dt * 16);
    getTerrainNormal(this.position.x, this.position.z, this._normal);

    this.group.position.copy(this.position);

    this._yawQuat.setFromAxisAngle(this._up, this.rotationY);
    this._tiltQuat.setFromUnitVectors(this._up, this._normal);
    this._quat.multiplyQuaternions(this._tiltQuat, this._yawQuat);
    this.modelRoot.quaternion.slerp(this._quat, Math.min(1, dt * 10));

    // Spin wheels & pivot front wheels
    const wheelSpin = (this.currentSpeed * dt) / 0.52;
    for (const w of this.wheels) {
      w.rotation.x += wheelSpin;
    }
    for (const p of this.frontWheelPivots) {
      p.rotation.y = this.steerAngle;
    }
  }
}

/**
 * Starter Vehicle: Stylized Medieval Wooden Cart (Charrette en bois)
 * Capacity: 20 blocks | Moderate speed | Visible piled blocks inside cart bed.
 */
export class WoodenCart extends BaseVehicle {
  constructor(scene) {
    super(scene, {
      id: 'cart',
      name: 'Charrette en bois',
      capacity: 20,
      maxSpeed: 10.6,
      turnRate: 5.2,
      collisionRadius: 1.55,
      unlocked: true,
      startX: -6.5,
      startZ: 5.5,
      startRotY: Math.PI * 0.48
    });
    this.seatOffset.set(0, 0.52, 0.92);
    this._buildModel();
    this.refreshCargoVisuals();
  }

  _buildModel() {
    const woodMat = createToonMaterial({ textureType: 'wood', color: 0xb67b47 });
    const darkWoodMat = createToonMaterial({ textureType: 'darkWood', color: 0x6b4324 });
    const ironMat = createToonMaterial({ color: 0x3b4048 });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });

    // Wooden bed floor
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 2.75), woodMat);
    bed.position.set(0, 0.62, -0.15);
    bed.castShadow = true;
    bed.receiveShadow = true;
    this.modelRoot.add(bed);

    // Slatted wooden side rails
    for (const sx of [-0.82, 0.82]) {
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.52, 2.2), woodMat);
      railTop.position.set(sx, 0.95, -0.4);
      railTop.castShadow = true;
      this.modelRoot.add(railTop);
    }
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.52, 0.1), woodMat);
    backWall.position.set(0, 0.95, -1.48);
    backWall.castShadow = true;
    this.modelRoot.add(backWall);

    // Front driver bench & cozy steampunk brass motor tiller
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.18, 0.56), darkWoodMat);
    bench.position.set(0, 0.88, 0.96);
    bench.castShadow = true;
    this.modelRoot.add(bench);

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.58, 8), brassMat);
    motor.rotation.x = Math.PI / 2;
    motor.position.set(0, 0.72, 1.48);
    motor.castShadow = true;
    this.modelRoot.add(motor);

    const steeringPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.62, 6), ironMat);
    steeringPost.position.set(0, 1.15, 1.32);
    steeringPost.rotation.x = -0.35;
    this.modelRoot.add(steeringPost);

    // Front cozy lantern
    const lantern = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.28, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xffe494 })
    );
    lantern.position.set(0, 1.16, 1.72);
    this.modelRoot.add(lantern);

    // 4 spoked medieval wooden wheels with iron rims
    const wheelCoords = [
      { x: -0.98, z: 0.85, front: true },
      { x: 0.98, z: 0.85, front: true },
      { x: -0.98, z: -0.95, front: false },
      { x: 0.98, z: -0.95, front: false }
    ];

    for (const wc of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wc.x, 0.48, wc.z);
      const wheel = new THREE.Group();

      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.14, 10), ironMat);
      rim.rotation.z = Math.PI / 2;
      rim.castShadow = true;
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.16, 8), darkWoodMat);
      hub.rotation.z = Math.PI / 2;
      const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.22, 6), brassMat);
      boss.rotation.z = Math.PI / 2;

      wheel.add(rim, hub, boss);
      pivot.add(wheel);
      this.modelRoot.add(pivot);
      this.wheels.push(wheel);
      if (wc.front) this.frontWheelPivots.push(pivot);
    }

    // 20 visible cargo blocks inside the cart bed (2 layers of 2x5)
    const crateGeo = new THREE.BoxGeometry(0.32, 0.32, 0.32);
    for (let i = 0; i < 20; i++) {
      const layer = Math.floor(i / 10);
      const rem = i % 10;
      const col = rem % 2;
      const row = Math.floor(rem / 2);
      const mat = createToonMaterial({ color: 0xa46b39 });
      const cube = new THREE.Mesh(crateGeo, mat);
      cube.position.set(
        col === 0 ? -0.34 : 0.34,
        0.86 + layer * 0.34,
        0.28 - row * 0.37
      );
      cube.castShadow = true;
      cube.visible = false;
      this.modelRoot.add(cube);
      this.cargoMeshes.push(cube);
    }

    outlineGroup(this.modelRoot, 24);
  }
}

/**
 * Unlockable / Craftable Vehicle: Fourgon Utilitaire 4x4
 * Capacity: 100 blocks | Fast | Working headlights | Rear flatbed displays loaded crates/blocks.
 */
export class UtilityVan4x4 extends BaseVehicle {
  constructor(scene) {
    super(scene, {
      id: 'van',
      name: 'Fourgon 4x4',
      capacity: 100,
      maxSpeed: 18.2,
      turnRate: 4.8,
      collisionRadius: 2.15,
      unlocked: false,
      startX: -13.5,
      startZ: 5.5,
      startRotY: Math.PI * 0.48
    });
    this.hasHeadlights = true;
    this.seatOffset.set(0, 0.54, 0.25);
    this._buildModels();
    this.setUnlocked(false);
  }

  _buildModels() {
    // 1. Solid craftable 4x4 model
    this.solidRoot = new THREE.Group();
    this.modelRoot.add(this.solidRoot);

    const bodyMat = createToonMaterial({ textureType: 'rustedMetal', color: 0x8fc3ca });
    const chassisMat = createToonMaterial({ color: 0x2f353b });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });
    const windowMat = createToonMaterial({ color: 0x8bd3e6, emissive: 0x1e40af, emissiveIntensity: 0.15 });
    const tireMat = createToonMaterial({ color: 0x232529 });
    const wheelRimMat = createToonMaterial({ textureType: 'brass', color: 0xd9a84e });

    // Heavy 4x4 chassis frame
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.35, 4.7), chassisMat);
    chassis.position.set(0, 0.68, 0);
    chassis.castShadow = true;
    this.solidRoot.add(chassis);

    // Front Hood + Rugged Cab
    const hood = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.72, 1.35), bodyMat);
    hood.position.set(0, 1.15, 1.55);
    hood.castShadow = true;
    this.solidRoot.add(hood);

    const cabLower = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.78, 1.48), bodyMat);
    cabLower.position.set(0, 1.22, 0.25);
    cabLower.castShadow = true;
    this.solidRoot.add(cabLower);

    // Roof + Pillars (tall enough so the pioneer sits comfortably inside the cab!)
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 1.54), bodyMat);
    roof.position.set(0, 2.54, 0.22);
    roof.castShadow = true;
    this.solidRoot.add(roof);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.84, 0.1), windowMat);
    windshield.position.set(0, 2.04, 0.94);
    windshield.rotation.x = -0.16;
    this.solidRoot.add(windshield);

    for (const px of [-0.98, 0.98]) {
      for (const pz of [-0.46, 0.88]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.96, 0.14), chassisMat);
        pillar.position.set(px, 2.04, pz);
        this.solidRoot.add(pillar);
      }
    }

    // Brass Steampunk Roof Rack + Exhaust Stack + Front Bullbar
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 1.2), brassMat);
    rack.position.set(0, 2.72, 0.22);
    this.solidRoot.add(rack);

    const bullbar = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.45, 0.2), brassMat);
    bullbar.position.set(0, 0.95, 2.38);
    bullbar.castShadow = true;
    this.solidRoot.add(bullbar);

    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.75, 7), brassMat);
    exhaust.position.set(-1.12, 1.7, -0.45);
    exhaust.castShadow = true;
    this.solidRoot.add(exhaust);

    // Spacious Open Rear Flatbed (Benne arrière)
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.18, 2.05), chassisMat);
    bedFloor.position.set(0, 0.94, -1.42);
    bedFloor.receiveShadow = true;
    this.solidRoot.add(bedFloor);

    for (const sx of [-1.04, 1.04]) {
      const sidePanel = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, 2.05), bodyMat);
      sidePanel.position.set(sx, 1.32, -1.42);
      sidePanel.castShadow = true;
      this.solidRoot.add(sidePanel);
    }
    const tailgate = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.64, 0.14), bodyMat);
    tailgate.position.set(0, 1.3, -2.42);
    tailgate.castShadow = true;
    this.solidRoot.add(tailgate);

    // Working Headlights: glowing lenses + real SpotLight + volumetric beam cones
    this.headlightLenses = [];
    this.headlightBeams = [];
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff5c0 });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe89e,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const beamGeo = new THREE.ConeGeometry(1.35, 7.5, 10, 1, true);
    beamGeo.rotateX(-Math.PI / 2);
    beamGeo.translate(0, 0, 3.8);

    for (const hx of [-0.72, 0.72]) {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.1, 8), lensMat.clone());
      lens.rotation.x = Math.PI / 2;
      lens.position.set(hx, 1.22, 2.26);
      lens.userData.noOutline = true;
      this.solidRoot.add(lens);
      this.headlightLenses.push(lens);

      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.set(hx, 1.18, 2.3);
      beam.rotation.x = 0.14;
      beam.userData.noOutline = true;
      this.solidRoot.add(beam);
      this.headlightBeams.push(beam);
    }

    this.headlightSpot = new THREE.SpotLight(0xffe9a6, 6.5, 32, Math.PI * 0.26, 0.55, 1.2);
    this.headlightSpot.position.set(0, 1.45, 2.25);
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, 0.1, 12.5);
    this.solidRoot.add(this.headlightSpot, this.headlightTarget);
    this.headlightSpot.target = this.headlightTarget;

    // 4 Chunky Off-Road 4x4 Wheels
    const wheelCoords = [
      { x: -1.16, z: 1.45, front: true },
      { x: 1.16, z: 1.45, front: true },
      { x: -1.16, z: -1.42, front: false },
      { x: 1.16, z: -1.42, front: false }
    ];

    for (const wc of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wc.x, 0.56, wc.z);
      const wheel = new THREE.Group();

      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.42, 12), tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.45, 8), wheelRimMat);
      rim.rotation.z = Math.PI / 2;

      wheel.add(tire, rim);
      pivot.add(wheel);
      this.solidRoot.add(pivot);
      this.wheels.push(wheel);
      if (wc.front) this.frontWheelPivots.push(pivot);
    }

    // 40 visual cargo crates/blocks neatly stacked in the rear flatbed (representing 0..100 cargo!)
    const crateGeo = new THREE.BoxGeometry(0.38, 0.36, 0.38);
    for (let i = 0; i < 40; i++) {
      const layer = Math.floor(i / 16); // up to 3 layers
      const rem = i % 16;
      const col = rem % 4;
      const row = Math.floor(rem / 4);
      const mat = createToonMaterial({ color: 0xa46b39 });
      const crate = new THREE.Mesh(crateGeo, mat);
      crate.position.set(
        -0.66 + col * 0.44,
        1.22 + layer * 0.38,
        -0.68 - row * 0.46
      );
      crate.castShadow = true;
      crate.visible = false;
      this.solidRoot.add(crate);
      this.cargoMeshes.push(crate);
    }

    outlineGroup(this.solidRoot, 24);

    // 2. Holographic Blueprint Preview shown on the parking pad until crafted at Atelier/Forge
    this.blueprintRoot = new THREE.Group();
    const holoMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      wireframe: false
    });
    const wireMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.85 });

    const addHoloBox = (w, h, d, x, y, z) => {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(g, holoMat);
      m.position.set(x, y, z);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), wireMat);
      m.add(e);
      this.blueprintRoot.add(m);
    };
    addHoloBox(2.2, 0.75, 4.6, 0, 1.0, 0);
    addHoloBox(2.15, 0.9, 1.5, 0, 1.85, 0.25);
    addHoloBox(2.15, 0.55, 2.0, 0, 1.6, -1.4);
    this.modelRoot.add(this.blueprintRoot);
  }

  setUnlocked(unlocked) {
    this.unlocked = unlocked;
    this.solidRoot.visible = unlocked;
    this.blueprintRoot.visible = !unlocked;
    this.setHeadlights(unlocked && this.headlightsOn);
    if (unlocked) this.refreshCargoVisuals();
  }

  setHeadlights(on) {
    this.headlightsOn = on;
    const active = this.unlocked && this.headlightsOn;
    if (this.headlightSpot) this.headlightSpot.visible = active;
    for (const b of this.headlightBeams) b.visible = active;
    for (const l of this.headlightLenses) {
      l.material.color.setHex(active ? 0xfff5c0 : 0x6b7280);
    }
  }

  update(dt, isDriven, moveInput, cameraYaw, chunkManager, resolveExtraCollisions, elapsed = 0) {
    super.update(dt, isDriven, moveInput, cameraYaw, chunkManager, resolveExtraCollisions);
    if (!this.unlocked && this.blueprintRoot) {
      this.blueprintRoot.position.y = Math.sin(elapsed * 2.5) * 0.08;
    }
  }
}

export class VehicleManager {
  constructor(scene) {
    this.scene = scene;
    this.cart = new WoodenCart(scene);
    this.van = new UtilityVan4x4(scene);
    this.vehicles = [this.cart, this.van];
  }

  unlockVan() {
    this.van.setUnlocked(true);
  }

  getById(id) {
    return this.vehicles.find((v) => v.id === id) || null;
  }

  getNearestVehicle(pos, maxDist = 5.2, includeLocked = true) {
    let best = null;
    let bestDist = maxDist;
    for (const v of this.vehicles) {
      if (!includeLocked && !v.unlocked) continue;
      const d = Math.hypot(v.position.x - pos.x, v.position.z - pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    return best;
  }

  /**
   * Resolves circle collisions against vehicles (excluding the one being driven).
   */
  resolveCollisions(pos, radius, ignoreVehicle = null) {
    for (const v of this.vehicles) {
      if (!v.unlocked || v === ignoreVehicle) continue;
      const dx = pos.x - v.position.x;
      const dz = pos.z - v.position.z;
      const minD = radius + v.collisionRadius * 0.85;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 0.0001) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      }
    }
  }

  /**
   * Checks whether a circular footprint overlaps any vehicle (for BuildingSystem).
   */
  hasVehicleAt(x, z, radius) {
    for (const v of this.vehicles) {
      const dist = Math.hypot(x - v.position.x, z - v.position.z);
      if (dist < radius + v.collisionRadius + 0.5) return true;
    }
    return false;
  }

  // --- 1-Click Resource Transfer Utilities ---

  transferVacuumToVehicle(player, vehicle) {
    let moved = 0;
    for (const k of RESOURCE_KEYS) {
      const amt = player.vacuumTank[k] || 0;
      if (amt <= 0) continue;
      const added = vehicle.addCargo(k, amt);
      player.vacuumTank[k] -= added;
      moved += added;
    }
    player.refreshVacuumVisuals();
    vehicle.refreshCargoVisuals();
    return moved;
  }

  transferInventoryToVehicle(player, vehicle) {
    let moved = 0;
    for (const k of RESOURCE_KEYS) {
      const amt = player.inventory[k] || 0;
      if (amt <= 0) continue;
      const added = vehicle.addCargo(k, amt);
      player.inventory[k] -= added;
      moved += added;
    }
    vehicle.refreshCargoVisuals();
    return moved;
  }

  transferAllToVehicle(player, vehicle) {
    return this.transferVacuumToVehicle(player, vehicle) + this.transferInventoryToVehicle(player, vehicle);
  }

  transferVehicleToInventory(player, vehicle) {
    let moved = 0;
    for (const k of RESOURCE_KEYS) {
      const amt = vehicle.cargo[k] || 0;
      if (amt <= 0) continue;
      const added = player.addToInventory(k, amt);
      vehicle.cargo[k] -= added;
      moved += added;
    }
    vehicle.refreshCargoVisuals();
    return moved;
  }

  update(dt, elapsed, activeVehicle, moveInput, cameraYaw, chunkManager, resolveExtraCollisions) {
    for (const v of this.vehicles) {
      const isDriven = activeVehicle === v;
      v.update(dt, isDriven, moveInput, cameraYaw, chunkManager, resolveExtraCollisions, elapsed);
    }
  }

  serialize() {
    return this.vehicles.map((v) => ({
      id: v.id,
      unlocked: v.unlocked,
      headlightsOn: v.headlightsOn,
      position: { x: v.position.x, y: v.position.y, z: v.position.z },
      rotationY: v.rotationY,
      cargo: { ...v.cargo }
    }));
  }

  deserialize(list) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const v = this.getById(item.id);
      if (!v) continue;
      if (item.position) {
        v.position.set(item.position.x, item.position.y, item.position.z);
      }
      if (typeof item.rotationY === 'number') v.rotationY = item.rotationY;
      if (item.cargo) {
        for (const k of RESOURCE_KEYS) v.cargo[k] = Number(item.cargo[k]) || 0;
      }
      if (v.id === 'van') {
        v.setUnlocked(Boolean(item.unlocked));
        v.setHeadlights(item.headlightsOn !== false);
      }
      v.refreshCargoVisuals();
      v.group.position.copy(v.position);
      v.group.rotation.set(0, v.rotationY, 0);
    }
  }
}
