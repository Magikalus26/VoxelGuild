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
    this.maxReverseSpeed = config.maxReverseSpeed || config.maxSpeed * 0.42;
    this.acceleration = config.acceleration || 12.0;
    this.brakeDecel = config.brakeDecel || 22.0;
    this.longitudinalDrag = config.longitudinalDrag || 2.3;
    this.lateralGrip = config.lateralGrip || 0.8; // High grip per 60Hz frame (no ice drift)
    this.maxSteerAngle = config.maxSteerAngle || 0.52;
    this.maxTurnSpeed = config.maxTurnSpeed || 2.2;
    this.wheelRadius = config.wheelRadius || 0.52;
    this.collisionRadius = config.collisionRadius;
    this.unlocked = config.unlocked;

    this.group = new THREE.Group();
    this.group.name = `Vehicle_${this.id}`;
    this.scene.add(this.group);

    // modelRoot follows terrain slope & heading; chassisBody handles suspension roll/pitch
    this.modelRoot = new THREE.Group();
    this.group.add(this.modelRoot);

    this.chassisBody = new THREE.Group();
    this.modelRoot.add(this.chassisBody);

    this.position = new THREE.Vector3(config.startX, getTerrainHeight(config.startX, config.startZ), config.startZ);
    this.rotationY = config.startRotY || 0;

    // Velocity vector & kinematic driving state
    this.velocity = new THREE.Vector3();
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.currentSpeed = 0;
    this.steerAngle = 0;
    this.bodyRoll = 0;
    this.bodyPitch = 0;

    this.cargo = { wood: 0, stone: 0, iron: 0, crystal: 0 };
    this.cargoMeshes = [];
    this.wheels = [];
    this.frontWheelPivots = [];
    this.steeringWheel = null;
    this.seatOffset = new THREE.Vector3(0, 1.0, 0);
    this.fpsCameraOffset = new THREE.Vector3(0, 1.9, 0.3);
    this.headlightsOn = true;
    this.hasHeadlights = false;
    this.fuelBoostTimer = 0;
    this.cleanShineTimer = 0;
    this.primaryPaintMat = null;
    this._basePaintHex = null;
    this._cleanPaintHex = null;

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
    this.chassisBody.localToWorld(this._seatWorld);
    return this._seatWorld;
  }

  /**
   * Computes world-space eye position and chassis orientation for FPS cockpit camera.
   */
  getFpsCameraTransform(outPos, outQuat) {
    this.group.updateMatrixWorld(true);
    outPos.copy(this.fpsCameraOffset);
    this.chassisBody.localToWorld(outPos);
    this.chassisBody.getWorldQuaternion(outQuat);
  }

  getDismountPosition() {
    const sideX = Math.cos(this.rotationY) * (this.collisionRadius + 1.15);
    const sideZ = -Math.sin(this.rotationY) * (this.collisionRadius + 1.15);
    const x = this.position.x + sideX;
    const z = this.position.z + sideZ;
    return new THREE.Vector3(x, getTerrainHeight(x, z), z);
  }

  setHeadlights(on) {
    this.headlightsOn = on;
  }

  applyFuelBoost(seconds = 45) {
    this.fuelBoostTimer = Math.max(this.fuelBoostTimer, seconds);
  }

  applyCarWashClean() {
    this.cleanShineTimer = 120;
    if (this.primaryPaintMat && this._cleanPaintHex != null) {
      this.primaryPaintMat.color.setHex(this._cleanPaintHex);
      if (this.primaryPaintMat.emissive) {
        this.primaryPaintMat.emissive.setHex(0x164e63);
        this.primaryPaintMat.emissiveIntensity = 0.22;
      }
    }
  }

  /**
   * Stable high-grip arcade vehicle physics:
   * - Forward vs lateral velocity decomposition with strong lateral friction (no ice drift)
   * - Speed-proportional steering (no spinning in place, natural reverse inversion)
   * - Smooth steering return-to-center lerp
   * - Progressive acceleration, active braking, longitudinal drag, and subtle body roll/pitch
   */
  update(dt, isDriven, moveInput, _cameraYaw, chunkManager, resolveExtraCollisions) {
    if (!this.unlocked) {
      this.velocity.set(0, 0, 0);
      this.forwardSpeed = 0;
      this.lateralSpeed = 0;
      this.currentSpeed = 0;
      this.group.position.copy(this.position);
      this.group.rotation.set(0, this.rotationY, 0);
      return;
    }

    const safeDt = Math.max(0.001, dt);
    if (this.fuelBoostTimer > 0) {
      this.fuelBoostTimer = Math.max(0, this.fuelBoostTimer - safeDt);
    }
    if (this.cleanShineTimer > 0) {
      this.cleanShineTimer = Math.max(0, this.cleanShineTimer - safeDt);
      if (this.cleanShineTimer === 0 && this.primaryPaintMat && this._basePaintHex != null) {
        this.primaryPaintMat.color.setHex(this._basePaintHex);
        if (this.primaryPaintMat.emissive) this.primaryPaintMat.emissiveIntensity = 0;
      }
    }

    const boostMult = this.fuelBoostTimer > 0 ? 1.28 : 1.0;
    const effectiveMaxSpeed = this.maxSpeed * boostMult;
    const effectiveAccel = this.acceleration * boostMult;

    // 1. Decompose world velocity along current vehicle forward and right axes
    const fwdX = Math.sin(this.rotationY);
    const fwdZ = Math.cos(this.rotationY);
    const rightX = -Math.cos(this.rotationY);
    const rightZ = Math.sin(this.rotationY);

    let forwardVel = this.velocity.x * fwdX + this.velocity.z * fwdZ;
    let lateralVel = this.velocity.x * rightX + this.velocity.z * rightZ;
    const prevForwardVel = forwardVel;

    // 2. Parse throttle & steering inputs cleanly (touch joystick or ZQSD/WASD)
    let throttleInput = 0;
    let steerInput = 0;
    if (isDriven) {
      if (Math.abs(moveInput.y) > 0.06) {
        // Slight boost on diagonal thumb pushes so turning corners on mobile stays lively
        throttleInput = Math.sign(moveInput.y) * Math.min(1, Math.abs(moveInput.y) * 1.18);
      }
      if (Math.abs(moveInput.x) > 0.05) {
        // Right (+x) -> negative steer angle (CW right turn); Left (-x) -> positive steer angle (CCW left turn)
        steerInput = Math.max(-1, Math.min(1, -moveInput.x));
      }
    }

    // 3. Progressive steering angle with smooth return-to-center lerp
    const targetSteer = steerInput * this.maxSteerAngle;
    const steerLerp = Math.abs(steerInput) > 0.05 ? 7.8 : 11.0;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, safeDt * steerLerp);
    if (Math.abs(this.steerAngle) < 0.003 && Math.abs(steerInput) < 0.05) {
      this.steerAngle = 0;
    }

    // 4. Longitudinal acceleration, active braking & natural rolling drag
    if (throttleInput > 0.06) {
      if (forwardVel < -0.22) {
        // Active braking while reversing
        forwardVel = Math.min(0, forwardVel + this.brakeDecel * throttleInput * safeDt);
      } else {
        // Progressive acceleration curving smoothly toward maxSpeed
        const topEndTaper = 1 - Math.max(0, forwardVel / effectiveMaxSpeed) * 0.42;
        forwardVel = Math.min(
          effectiveMaxSpeed,
          forwardVel + effectiveAccel * topEndTaper * throttleInput * safeDt
        );
      }
    } else if (throttleInput < -0.06) {
      const mag = -throttleInput;
      if (forwardVel > 0.22) {
        // Active braking while moving forward
        forwardVel = Math.max(0, forwardVel - this.brakeDecel * mag * safeDt);
      } else {
        // Smooth reverse gear
        forwardVel = Math.max(
          -this.maxReverseSpeed,
          forwardVel - effectiveAccel * 0.62 * mag * safeDt
        );
      }
    } else {
      // Natural longitudinal drag & rolling resistance when releasing joystick
      forwardVel *= Math.pow(0.955, safeDt * 60);
      const dragStep = this.longitudinalDrag * safeDt;
      if (Math.abs(forwardVel) <= dragStep) {
        forwardVel = 0;
      } else {
        forwardVel -= Math.sign(forwardVel) * dragStep;
      }
    }

    const longitudinalAccel = (forwardVel - prevForwardVel) / safeDt;

    // 5. Speed-proportional steering (zero rotation when stopped, natural reverse inversion)
    const speedMag = Math.abs(forwardVel);
    let yawRate = 0;
    if (speedMag > 0.14) {
      const dirSign = forwardVel >= 0 ? 1 : -1;
      const lowSpeedRamp = Math.min(1, speedMag / 2.6);
      const highSpeedStability = 1 - Math.min(0.28, (speedMag / this.maxSpeed) * 0.28);
      yawRate =
        (this.steerAngle / this.maxSteerAngle) *
        this.maxTurnSpeed *
        lowSpeedRamp *
        highSpeedStability *
        dirSign;
      this.rotationY += yawRate * safeDt;
    }

    // 6. Strong lateral tire friction (grip) kills side-slip so tires truly bite the road
    const gripDecay = Math.pow(this.lateralGrip, safeDt * 60);
    // Tiny subtle lateral load during hard turns, immediately damped by strong tire grip
    lateralVel = (lateralVel + yawRate * forwardVel * 0.028 * safeDt) * gripDecay;
    if (Math.abs(lateralVel) < 0.035) lateralVel = 0;

    // Reconstruct world velocity cleanly along the updated heading
    const newFwdX = Math.sin(this.rotationY);
    const newFwdZ = Math.cos(this.rotationY);
    const newRightX = -Math.cos(this.rotationY);
    const newRightZ = Math.sin(this.rotationY);

    this.velocity.x = newFwdX * forwardVel + newRightX * lateralVel;
    this.velocity.z = newFwdZ * forwardVel + newRightZ * lateralVel;
    this.forwardSpeed = forwardVel;
    this.lateralSpeed = lateralVel;
    this.currentSpeed = forwardVel;

    // 7. Integrate world position & damp velocity cleanly on obstacle collisions
    if (Math.abs(this.velocity.x) > 0.015 || Math.abs(this.velocity.z) > 0.015) {
      const prevX = this.position.x;
      const prevZ = this.position.z;
      this.position.x += this.velocity.x * safeDt;
      this.position.z += this.velocity.z * safeDt;

      chunkManager.resolveCollisions(this.position, this.collisionRadius);
      if (resolveExtraCollisions) {
        resolveExtraCollisions(this.position, this.collisionRadius, this);
      }

      // Sync velocity to actual post-collision displacement so obstacles stop momentum naturally
      const actualVx = (this.position.x - prevX) / safeDt;
      const actualVz = (this.position.z - prevZ) / safeDt;
      const moveDiffSq =
        (actualVx - this.velocity.x) * (actualVx - this.velocity.x) +
        (actualVz - this.velocity.z) * (actualVz - this.velocity.z);
      if (moveDiffSq > 0.4) {
        this.velocity.x = actualVx * 0.65;
        this.velocity.z = actualVz * 0.65;
        this.forwardSpeed = this.velocity.x * newFwdX + this.velocity.z * newFwdZ;
        this.currentSpeed = this.forwardSpeed;
      }
    }

    // 8. Terrain height & slope alignment
    const groundY = getTerrainHeight(this.position.x, this.position.z);
    this.position.y += (groundY - this.position.y) * Math.min(1, safeDt * 18);
    getTerrainNormal(this.position.x, this.position.z, this._normal);

    this.group.position.copy(this.position);

    this._yawQuat.setFromAxisAngle(this._up, this.rotationY);
    this._tiltQuat.setFromUnitVectors(this._up, this._normal);
    this._quat.multiplyQuaternions(this._tiltQuat, this._yawQuat);
    this.modelRoot.quaternion.slerp(this._quat, Math.min(1, safeDt * 11));

    // 9. Subtle chassis suspension body roll (turns) & pitch (acceleration squat / brake dive)
    const dirSign = forwardVel >= 0 ? 1 : -1;
    const rollStrength = (this.steerAngle / this.maxSteerAngle) * Math.min(1, speedMag / 8.0) * dirSign;
    const targetRoll = rollStrength * 0.085;
    const targetPitch = -Math.max(-1, Math.min(1, longitudinalAccel / 19)) * 0.052;
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, safeDt * 8.5);
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, safeDt * 9.5);
    this.chassisBody.rotation.set(this.bodyPitch, 0, this.bodyRoll);

    // 10. Spin wheels, pivot front wheels, and turn interior steering wheel
    const wheelSpin = (this.forwardSpeed * safeDt) / this.wheelRadius;
    for (const w of this.wheels) {
      w.rotation.x += wheelSpin;
    }
    for (const p of this.frontWheelPivots) {
      p.rotation.y = this.steerAngle;
    }
    if (this.steeringWheel) {
      this.steeringWheel.rotation.z = -this.steerAngle * 3.1;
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
      maxReverseSpeed: 4.5,
      acceleration: 10.2,
      brakeDecel: 20.0,
      longitudinalDrag: 2.3,
      lateralGrip: 0.78,
      maxSteerAngle: 0.54,
      maxTurnSpeed: 2.35,
      wheelRadius: 0.48,
      collisionRadius: 1.55,
      unlocked: true,
      startX: -6.5,
      startZ: 5.5,
      startRotY: Math.PI * 0.48
    });
    this.seatOffset.set(0, 0.52, 0.92);
    this.fpsCameraOffset.set(0, 1.84, 0.86);
    this._buildModel();
    this.refreshCargoVisuals();
  }

  _buildModel() {
    const woodMat = createToonMaterial({ textureType: 'wood', color: 0xb67b47 });
    this.primaryPaintMat = woodMat;
    this._basePaintHex = 0xb67b47;
    this._cleanPaintHex = 0xf2ba72;
    const darkWoodMat = createToonMaterial({ textureType: 'darkWood', color: 0x6b4324 });
    const ironMat = createToonMaterial({ color: 0x3b4048 });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });

    // Wooden bed floor
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 2.75), woodMat);
    bed.position.set(0, 0.62, -0.15);
    bed.castShadow = true;
    bed.receiveShadow = true;
    this.chassisBody.add(bed);

    // Slatted wooden side rails
    for (const sx of [-0.82, 0.82]) {
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.52, 2.2), woodMat);
      railTop.position.set(sx, 0.95, -0.4);
      railTop.castShadow = true;
      this.chassisBody.add(railTop);
    }
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.52, 0.1), woodMat);
    backWall.position.set(0, 0.95, -1.48);
    backWall.castShadow = true;
    this.chassisBody.add(backWall);

    // Front driver bench & cozy steampunk brass motor tiller
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.18, 0.56), darkWoodMat);
    bench.position.set(0, 0.88, 0.96);
    bench.castShadow = true;
    this.chassisBody.add(bench);

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.58, 8), brassMat);
    motor.rotation.x = Math.PI / 2;
    motor.position.set(0, 0.72, 1.48);
    motor.castShadow = true;
    this.chassisBody.add(motor);

    // Steering column + wooden/brass wheel visible in FPS view
    const steeringCol = new THREE.Group();
    steeringCol.position.set(0, 1.24, 1.32);
    steeringCol.rotation.x = -0.52;

    const steeringPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.64, 6), ironMat);
    steeringPost.position.y = -0.14;
    steeringCol.add(steeringPost);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(0, 0.18, 0);
    wheelGroup.rotation.x = Math.PI / 2;
    const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.032, 6, 14), darkWoodMat);
    const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.03), brassMat);
    const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.03), brassMat);
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8), brassMat);
    hubCap.rotation.x = Math.PI / 2;
    wheelGroup.add(wheelRim, spokeH, spokeV, hubCap);
    steeringCol.add(wheelGroup);
    this.steeringWheel = wheelGroup;
    this.chassisBody.add(steeringCol);

    // Front cozy lantern
    const lantern = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.28, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xffe494 })
    );
    lantern.position.set(0, 1.16, 1.72);
    this.chassisBody.add(lantern);

    // 4 spoked medieval wooden wheels with iron rims (planted on modelRoot so chassis rolls above them)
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
      this.chassisBody.add(cube);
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
      maxSpeed: 18.5,
      maxReverseSpeed: 7.2,
      acceleration: 16.5,
      brakeDecel: 28.0,
      longitudinalDrag: 2.5,
      lateralGrip: 0.8,
      maxSteerAngle: 0.5,
      maxTurnSpeed: 2.15,
      wheelRadius: 0.56,
      collisionRadius: 2.15,
      unlocked: false,
      startX: -13.5,
      startZ: 5.5,
      startRotY: Math.PI * 0.48
    });
    this.hasHeadlights = true;
    this.seatOffset.set(0, 0.54, 0.25);
    // Inside cab, behind dashboard & steering wheel, looking out through the transparent windshield
    this.fpsCameraOffset.set(0, 2.04, 0.05);
    this._buildModels();
    this.setUnlocked(false);
  }

  _buildModels() {
    // 1. Solid craftable 4x4 body (mounted on chassisBody for smooth suspension roll/pitch)
    this.solidRoot = new THREE.Group();
    this.chassisBody.add(this.solidRoot);

    this.solidWheelsRoot = new THREE.Group();
    this.modelRoot.add(this.solidWheelsRoot);

    const bodyMat = createToonMaterial({ textureType: 'rustedMetal', color: 0x8fc3ca });
    this.primaryPaintMat = bodyMat;
    this._basePaintHex = 0x8fc3ca;
    this._cleanPaintHex = 0x57e0f2;
    const chassisMat = createToonMaterial({ color: 0x2f353b });
    const dashMat = createToonMaterial({ textureType: 'darkWood', color: 0x43352b });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });
    const tireMat = createToonMaterial({ color: 0x232529 });
    const wheelRimMat = createToonMaterial({ textureType: 'brass', color: 0xd9a84e });

    // Transparent cel-tinted windshield glass so FPS cockpit view sees cleanly ahead!
    const windshieldGlassMat = new THREE.MeshPhongMaterial({
      color: 0xa6e4f5,
      transparent: true,
      opacity: 0.2,
      shininess: 90,
      depthWrite: false
    });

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

    // Interior Dashboard + Brass Gauges + Live Steering Wheel (for FPS cockpit view!)
    const dashboard = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.3, 0.42), dashMat);
    dashboard.position.set(0, 1.62, 0.78);
    this.solidRoot.add(dashboard);

    const dialMat = new THREE.MeshBasicMaterial({ color: 0xffe49e });
    for (const dx of [-0.26, 0.26]) {
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.05, 8), brassMat);
      bezel.rotation.x = Math.PI / 2;
      bezel.position.set(dx, 1.74, 0.6);
      const face = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 8), dialMat);
      face.rotation.x = Math.PI / 2;
      face.position.set(dx, 1.74, 0.595);
      face.userData.noOutline = true;
      this.solidRoot.add(bezel, face);
    }

    const steeringPivot = new THREE.Group();
    steeringPivot.position.set(0, 1.75, 0.55);
    steeringPivot.rotation.x = -0.32;
    const swRim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.032, 6, 14), chassisMat);
    const swSpoke1 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 0.03), brassMat);
    const swSpoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.03), brassMat);
    swSpoke2.position.y = -0.1;
    const swHub = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.05, 8), brassMat);
    swHub.rotation.x = Math.PI / 2;
    steeringPivot.add(swRim, swSpoke1, swSpoke2, swHub);
    this.solidRoot.add(steeringPivot);
    this.steeringWheel = steeringPivot;

    // Roof + Pillars (tall enough so the pioneer sits comfortably inside the cab!)
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 1.54), bodyMat);
    roof.position.set(0, 2.54, 0.22);
    roof.castShadow = true;
    this.solidRoot.add(roof);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.84, 0.06), windshieldGlassMat);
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

    // 4 Chunky Off-Road 4x4 Wheels (mounted on solidWheelsRoot under modelRoot)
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
      this.solidWheelsRoot.add(pivot);
      this.wheels.push(wheel);
      if (wc.front) this.frontWheelPivots.push(pivot);
    }

    // 40 visual cargo crates/blocks neatly stacked in the rear flatbed (representing 0..100 cargo!)
    const crateGeo = new THREE.BoxGeometry(0.38, 0.36, 0.38);
    for (let i = 0; i < 40; i++) {
      const layer = Math.floor(i / 16);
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
    outlineGroup(this.solidWheelsRoot, 24);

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
    this.solidWheelsRoot.visible = unlocked;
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
      v.velocity.set(0, 0, 0);
      v.forwardSpeed = 0;
      v.lateralSpeed = 0;
      v.currentSpeed = 0;
      v.steerAngle = 0;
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
