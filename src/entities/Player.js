import * as THREE from 'three';
import {
  RESOURCE_META,
  RESOURCE_KEYS,
  createToonMaterial,
  addInkOutline,
  outlineGroup
} from '../utils/ProceduralAssets.js';
import { getTerrainHeight } from '../world/ChunkManager.js';

export const PICKAXE_TIERS = {
  1: {
    tier: 1,
    name: 'Pioche en Bois',
    shortName: 'Bois',
    damage: 20,
    cooldown: 0.46,
    maxResourceTier: 1
  },
  2: {
    tier: 2,
    name: 'Pioche en Fer Forgé',
    shortName: 'Fer',
    damage: 38,
    cooldown: 0.34,
    maxResourceTier: 2
  },
  3: {
    tier: 3,
    name: 'Pioche Tech Futuriste',
    shortName: 'Tech',
    damage: 65,
    cooldown: 0.24,
    maxResourceTier: 3
  }
};

export class Player {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'PlayerPioneer';
    this.scene.add(this.group);

    this.position = new THREE.Vector3(0, 0, 2.5);
    this.rotationY = Math.PI * 0.5; // Facing East toward Quarry
    this.velocity = new THREE.Vector3();
    this.speed = 7.4;
    this.radius = 0.52;

    // Gameplay progression state
    this.activeTool = 'pickaxe'; // 'pickaxe' | 'vacuum' | 'hammer'
    this.pickaxeTier = 1;
    this.vacuumLevel = 1;
    this.inventoryCapacity = 80;
    this.vacuumCapacity = 40;

    this.inventory = { wood: 0, stone: 0, iron: 0, crystal: 0 };
    this.vacuumTank = { wood: 0, stone: 0, iron: 0, crystal: 0 };

    // Animation state
    this.walkPhase = 0;
    this.swingTimer = 0;
    this.swingDuration = 0.32;
    this.swingCooldown = 0;
    this.swingHitFired = false;
    this.isVacuuming = false;
    this.mountedVehicle = null;
    this.isFirstPerson = false;
    this.fpsRig = null;
    this.fpsHandGroup = null;
    this.fpsPickaxes = null;
    this.fpsVacuum = null;
    this.fpsHammer = null;
    this.fpsVortexGroup = null;
    this.fpsVortexCone = null;
    this.fpsVortexRings = [];
    this.fpsNozzleTip = null;

    this._forward = new THREE.Vector3();
    this._nozzleWorldPos = new THREE.Vector3();

    this._buildCharacterModel();
    this.setTool('pickaxe');
    this.refreshVacuumVisuals();
  }

  _buildCharacterModel() {
    this.bodyRoot = new THREE.Group();
    this.group.add(this.bodyRoot);

    const tunicMat = createToonMaterial({ color: 0x3b6e5c }); // Cosy guild emerald tunic
    const apronMat = createToonMaterial({ textureType: 'wood', color: 0x8f5832 }); // Leather artisan apron
    const pantsMat = createToonMaterial({ color: 0x4b443e });
    const bootMat = createToonMaterial({ color: 0x332419 });
    const skinMat = createToonMaterial({ color: 0xf4c7a1 });
    const hairMat = createToonMaterial({ color: 0x5c361e });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });
    const glassLensMat = createToonMaterial({ color: 0x67e8f9, emissive: 0x0ea5e9, emissiveIntensity: 0.3 });

    // Legs
    const legGeo = new THREE.BoxGeometry(0.24, 0.52, 0.24);
    const bootGeo = new THREE.BoxGeometry(0.27, 0.22, 0.34);

    this.leftLeg = new THREE.Group();
    this.leftLeg.position.set(-0.16, 0.56, 0);
    const llMesh = new THREE.Mesh(legGeo, pantsMat);
    llMesh.position.y = -0.22;
    llMesh.castShadow = true;
    const lbMesh = new THREE.Mesh(bootGeo, bootMat);
    lbMesh.position.set(0, -0.45, 0.04);
    lbMesh.castShadow = true;
    this.leftLeg.add(llMesh, lbMesh);
    this.bodyRoot.add(this.leftLeg);

    this.rightLeg = new THREE.Group();
    this.rightLeg.position.set(0.16, 0.56, 0);
    const rlMesh = new THREE.Mesh(legGeo, pantsMat);
    rlMesh.position.y = -0.22;
    rlMesh.castShadow = true;
    const rbMesh = new THREE.Mesh(bootGeo, bootMat);
    rbMesh.position.set(0, -0.45, 0.04);
    rbMesh.castShadow = true;
    this.rightLeg.add(rlMesh, rbMesh);
    this.bodyRoot.add(this.rightLeg);

    // Torso + Leather Apron + Belt
    this.torso = new THREE.Group();
    this.torso.position.set(0, 0.94, 0);
    const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.38), tunicMat);
    torsoMesh.castShadow = true;
    this.torso.add(torsoMesh);

    const apronMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.41), apronMat);
    apronMesh.position.set(0, -0.07, 0.01);
    this.torso.add(apronMesh);

    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.44), brassMat);
    buckle.position.set(0, -0.14, 0.01);
    this.torso.add(buckle);
    this.bodyRoot.add(this.torso);

    // Head + Pioneer Cap + Brass Steampunk Goggles
    this.head = new THREE.Group();
    this.head.position.set(0, 0.58, 0);
    const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.46, 0.46), skinMat);
    headMesh.castShadow = true;
    this.head.add(headMesh);

    // Eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1b1410 });
    const leftEye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.04), eyeMat);
    leftEye.position.set(-0.11, 0.02, 0.23);
    leftEye.userData.noOutline = true;
    const rightEye = leftEye.clone();
    rightEye.position.x = 0.11;
    this.head.add(leftEye, rightEye);

    // Hair / Cap
    const capMesh = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.18, 0.52), hairMat);
    capMesh.position.set(0, 0.22, -0.01);
    capMesh.castShadow = true;
    this.head.add(capMesh);

    // Brass goggles perched on forehead
    const goggleStrap = new THREE.Mesh(new THREE.BoxGeometry(0.53, 0.09, 0.5), bootMat);
    goggleStrap.position.set(0, 0.16, 0);
    this.head.add(goggleStrap);

    for (const gx of [-0.12, 0.12]) {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 8), brassMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(gx, 0.16, 0.24);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8), glassLensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(gx, 0.16, 0.245);
      lens.userData.noOutline = true;
      this.head.add(rim, lens);
    }
    this.torso.add(this.head);

    // Left Arm
    this.leftArm = new THREE.Group();
    this.leftArm.position.set(-0.42, 0.24, 0);
    const laMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.22), tunicMat);
    laMesh.position.y = -0.22;
    laMesh.castShadow = true;
    const lHand = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), skinMat);
    lHand.position.y = -0.52;
    this.leftArm.add(laMesh, lHand);
    this.torso.add(this.leftArm);

    // Right Arm (holds tools)
    this.rightArm = new THREE.Group();
    this.rightArm.position.set(0.42, 0.24, 0);
    const raMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.22), tunicMat);
    raMesh.position.y = -0.22;
    raMesh.castShadow = true;
    const rHand = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), skinMat);
    rHand.position.y = -0.52;
    this.rightArm.add(raMesh, rHand);

    this.toolAnchor = new THREE.Group();
    this.toolAnchor.position.set(0, -0.5, 0.16);
    this.rightArm.add(this.toolAnchor);
    this.torso.add(this.rightArm);

    // Signature Brass Vacuum Backpack with transparent glass tank + dynamic interior resource cubes
    this._buildVacuumBackpack(brassMat);

    // Hand-held tools (Pickaxes T1/T2/T3, Vacuum Cannon Nozzle, Build Hammer)
    this._buildToolMeshes(brassMat);

    // Add inked cel-shaded outlines to character & tools
    outlineGroup(this.bodyRoot, 24);
  }

  _buildVacuumBackpack(brassMat) {
    const pack = new THREE.Group();
    pack.position.set(0, 0.05, -0.34);

    // Brass top and bottom end-caps
    const capGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.12, 10);
    const topCap = new THREE.Mesh(capGeo, brassMat);
    topCap.position.y = 0.34;
    topCap.castShadow = true;
    const botCap = new THREE.Mesh(capGeo, brassMat);
    botCap.position.y = -0.34;
    botCap.castShadow = true;
    pack.add(topCap, botCap);

    // Copper side support rods
    const rodGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.68, 6);
    const copperMat = createToonMaterial({ color: 0xb96838 });
    for (const rx of [-0.23, 0.23]) {
      const rod = new THREE.Mesh(rodGeo, copperMat);
      rod.position.set(rx, 0, 0);
      pack.add(rod);
    }

    // Transparent glass cylinder tank
    const glassMat = new THREE.MeshPhongMaterial({
      color: 0xdff6ff,
      transparent: true,
      opacity: 0.34,
      shininess: 95,
      depthWrite: false
    });
    const glassCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.58, 12), glassMat);
    glassCyl.userData.noOutline = true;
    pack.add(glassCyl);

    // Tank interior cubes container (32 miniature cubes showing actual collected colors!)
    this.tankCubesGroup = new THREE.Group();
    this.tankCubesGroup.position.set(0, -0.24, 0);
    pack.add(this.tankCubesGroup);

    const miniGeo = new THREE.BoxGeometry(0.085, 0.085, 0.085);
    this.tankCubes = [];
    for (let i = 0; i < 32; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const cube = new THREE.Mesh(miniGeo, mat);
      cube.userData.noOutline = true;
      const layer = Math.floor(i / 6);
      const slot = i % 6;
      const ang = (slot / 6) * Math.PI * 2 + layer * 0.55;
      const rad = slot === 0 && layer % 2 === 0 ? 0.02 : 0.095;
      cube.position.set(Math.cos(ang) * rad, layer * 0.088 + 0.04, Math.sin(ang) * rad);
      cube.rotation.set(i * 0.4, i * 0.7, i * 0.2);
      cube.visible = false;
      this.tankCubesGroup.add(cube);
      this.tankCubes.push(cube);
    }

    // Top pressure dome + gauge dial
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), brassMat);
    dome.position.set(0, 0.43, 0);
    pack.add(dome);

    this.torso.add(pack);
    this.vacuumPack = pack;
  }

  _buildToolMeshes(brassMat) {
    const woodMat = createToonMaterial({ textureType: 'wood', color: 0xa46c3b });
    const darkWoodMat = createToonMaterial({ textureType: 'darkWood', color: 0x6b4426 });
    const ironMat = createToonMaterial({ color: 0x5c6470 });
    const techGlowMat = createToonMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.85
    });

    // Helper to build each Pickaxe tier
    const makePickaxe = (tier) => {
      const g = new THREE.Group();
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.05, 6), tier === 1 ? woodMat : darkWoodMat);
      handle.rotation.x = Math.PI * 0.42;
      handle.position.set(0, 0.04, 0.36);
      handle.castShadow = true;
      g.add(handle);

      const headGroup = new THREE.Group();
      headGroup.position.set(0, 0.17, 0.78);
      headGroup.rotation.x = Math.PI * 0.42;

      const headMat = tier === 1 ? darkWoodMat : tier === 2 ? ironMat : brassMat;
      const center = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.16), tier >= 2 ? brassMat : woodMat);
      headGroup.add(center);

      const bladeL = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.12, tier === 3 ? 0.42 : 0.36),
        tier === 3 ? techGlowMat : headMat
      );
      bladeL.position.set(0, -0.04, 0.22);
      bladeL.rotation.x = 0.22;
      headGroup.add(bladeL);

      const bladeR = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.12, tier === 3 ? 0.36 : 0.3),
        tier === 3 ? techGlowMat : headMat
      );
      bladeR.position.set(0, -0.04, -0.2);
      bladeR.rotation.x = -0.22;
      headGroup.add(bladeR);

      if (tier === 3) {
        // Futuristic glowing Ether core cell on the pickaxe
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), techGlowMat);
        core.position.set(0, 0.12, 0);
        headGroup.add(core);
      }

      g.add(headGroup);
      return g;
    };

    this.pickaxeModels = {
      1: makePickaxe(1),
      2: makePickaxe(2),
      3: makePickaxe(3)
    };
    Object.values(this.pickaxeModels).forEach((m) => this.toolAnchor.add(m));

    // Signature Tool: Brass Vacuum Cannon Nozzle + Luminous Suction Vortex Cone
    this.vacuumCannon = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.68, 8), brassMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0, 0.3);
    barrel.castShadow = true;
    this.vacuumCannon.add(barrel);

    const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.09, 0.28, 10), brassMat);
    funnel.rotation.x = Math.PI / 2;
    funnel.position.set(0, 0, 0.72);
    funnel.castShadow = true;
    this.vacuumCannon.add(funnel);

    const glowRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.18, 0.03, 6, 12),
      new THREE.MeshBasicMaterial({ color: 0x67e8f9 })
    );
    glowRing.position.set(0, 0, 0.85);
    glowRing.userData.noOutline = true;
    this.vacuumCannon.add(glowRing);

    // Luminous vortex cone (active when holding ACTION with vacuum equipped)
    this.vortexGroup = new THREE.Group();
    this.vortexGroup.position.set(0, 0, 0.9);
    this.vortexGroup.visible = false;

    const coneGeo = new THREE.ConeGeometry(2.2, 6.2, 16, 1, true);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, 3.1);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.vortexCone = new THREE.Mesh(coneGeo, coneMat);
    this.vortexCone.userData.noOutline = true;
    this.vortexGroup.add(this.vortexCone);

    this.vortexRings = [];
    for (let i = 0; i < 4; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x7dd3fc : 0xfde047,
        transparent: true,
        opacity: 0.55,
        depthWrite: false
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.035, 6, 16), rMat);
      ring.userData.noOutline = true;
      ring.userData.phase = i / 4;
      this.vortexGroup.add(ring);
      this.vortexRings.push(ring);
    }

    this.vacuumCannon.add(this.vortexGroup);
    this.toolAnchor.add(this.vacuumCannon);

    // Construction Hammer
    this.buildHammer = new THREE.Group();
    const hHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.72, 6), woodMat);
    hHandle.rotation.x = Math.PI * 0.45;
    hHandle.position.set(0, 0.02, 0.28);
    const hHead = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.36), brassMat);
    hHead.position.set(0, 0.08, 0.62);
    this.buildHammer.add(hHandle, hHead);
    this.toolAnchor.add(this.buildHammer);
  }

  /**
   * Builds and attaches the subjective First-Person held tool rig to the camera
   * (bottom-right Pickaxe T1/T2/T3, Brass Vacuum Nozzle + Luminous Vortex, Build Hammer).
   */
  attachCamera(camera) {
    if (this.fpsRig) return;

    this.fpsRig = new THREE.Group();
    this.fpsRig.name = 'FirstPersonToolRig';
    this.fpsRig.visible = false;

    this.fpsHandGroup = new THREE.Group();
    this.fpsHandGroup.position.set(0.37, -0.34, -0.62);
    this.fpsRig.add(this.fpsHandGroup);

    const tunicMat = createToonMaterial({ color: 0x3b6e5c });
    const skinMat = createToonMaterial({ color: 0xf4c7a1 });
    const woodMat = createToonMaterial({ textureType: 'wood', color: 0xa46c3b });
    const darkWoodMat = createToonMaterial({ textureType: 'darkWood', color: 0x6b4426 });
    const ironMat = createToonMaterial({ color: 0x5c6470 });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });
    const techGlowMat = createToonMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.85
    });

    // Stylized pioneer forearm & hand in bottom-right corner
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.34), tunicMat);
    sleeve.position.set(0.06, -0.1, 0.22);
    sleeve.rotation.set(0.18, -0.18, 0);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), skinMat);
    hand.position.set(0.01, -0.04, 0.03);
    this.fpsHandGroup.add(sleeve, hand);

    // 1. First-Person 3-Tier Pickaxes (facing forward into -Z)
    const makeFpsPickaxe = (tier) => {
      const g = new THREE.Group();
      g.position.set(-0.02, 0.05, -0.05);
      g.rotation.set(0.28, -0.22, 0.14);

      const handle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.03, 0.72, 6),
        tier === 1 ? woodMat : darkWoodMat
      );
      handle.position.set(0, 0.16, -0.04);
      g.add(handle);

      const head = new THREE.Group();
      head.position.set(0, 0.48, -0.04);

      const headMat = tier === 1 ? darkWoodMat : tier === 2 ? ironMat : brassMat;
      const center = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.11), tier >= 2 ? brassMat : woodMat);
      head.add(center);

      const bladeFront = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.09, tier === 3 ? 0.32 : 0.26),
        tier === 3 ? techGlowMat : headMat
      );
      bladeFront.position.set(0, -0.03, -0.17);
      bladeFront.rotation.x = -0.24;
      head.add(bladeFront);

      const bladeBack = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.09, tier === 3 ? 0.26 : 0.22),
        tier === 3 ? techGlowMat : headMat
      );
      bladeBack.position.set(0, -0.03, 0.15);
      bladeBack.rotation.x = 0.24;
      head.add(bladeBack);

      if (tier === 3) {
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), techGlowMat);
        core.position.set(0, 0.09, 0);
        head.add(core);
      }

      g.add(head);
      return g;
    };

    this.fpsPickaxes = {
      1: makeFpsPickaxe(1),
      2: makeFpsPickaxe(2),
      3: makeFpsPickaxe(3)
    };
    Object.values(this.fpsPickaxes).forEach((m) => this.fpsHandGroup.add(m));

    // 2. First-Person Brass Vacuum Cannon Nozzle + Luminous Vortex Cone (pointing toward -Z)
    this.fpsVacuum = new THREE.Group();
    this.fpsVacuum.position.set(-0.04, 0.03, -0.08);
    this.fpsVacuum.rotation.set(0.04, 0.12, 0);

    const vBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.072, 0.48, 8), brassMat);
    vBarrel.rotation.x = Math.PI / 2;
    vBarrel.position.set(0, 0, -0.14);
    this.fpsVacuum.add(vBarrel);

    const vFunnel = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.145, 0.22, 10), brassMat);
    vFunnel.rotation.x = Math.PI / 2;
    vFunnel.position.set(0, 0, -0.44);
    this.fpsVacuum.add(vFunnel);

    const vDial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.042, 0.03, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe49e })
    );
    vDial.position.set(0, 0.075, -0.14);
    vDial.userData.noOutline = true;
    this.fpsVacuum.add(vDial);

    const vGlowRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.022, 6, 14),
      new THREE.MeshBasicMaterial({ color: 0x67e8f9 })
    );
    vGlowRing.position.set(0, 0, -0.55);
    vGlowRing.userData.noOutline = true;
    this.fpsVacuum.add(vGlowRing);

    // Tip anchor so vacuumed cubes spiral right into the subjective FPS nozzle!
    this.fpsNozzleTip = new THREE.Object3D();
    this.fpsNozzleTip.position.set(0, 0, -0.58);
    this.fpsVacuum.add(this.fpsNozzleTip);

    // Subjective FPS luminous suction vortex extending ahead along -Z
    this.fpsVortexGroup = new THREE.Group();
    this.fpsVortexGroup.position.set(0, 0, -0.56);
    this.fpsVortexGroup.visible = false;

    const fConeGeo = new THREE.ConeGeometry(1.65, 5.2, 16, 1, true);
    fConeGeo.rotateX(Math.PI / 2);
    fConeGeo.translate(0, 0, -2.6);
    const fConeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.fpsVortexCone = new THREE.Mesh(fConeGeo, fConeMat);
    this.fpsVortexCone.userData.noOutline = true;
    this.fpsVortexGroup.add(this.fpsVortexCone);

    this.fpsVortexRings = [];
    for (let i = 0; i < 4; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x7dd3fc : 0xfde047,
        transparent: true,
        opacity: 0.52,
        depthWrite: false
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.025, 6, 16), rMat);
      ring.userData.noOutline = true;
      ring.userData.phase = i / 4;
      this.fpsVortexGroup.add(ring);
      this.fpsVortexRings.push(ring);
    }
    this.fpsVacuum.add(this.fpsVortexGroup);
    this.fpsHandGroup.add(this.fpsVacuum);

    // 3. First-Person Construction Hammer
    this.fpsHammer = new THREE.Group();
    this.fpsHammer.position.set(-0.02, 0.05, -0.05);
    this.fpsHammer.rotation.set(0.24, -0.2, 0.12);
    const fhHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.56, 6), woodMat);
    fhHandle.position.set(0, 0.14, 0);
    const fhHead = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.26), brassMat);
    fhHead.position.set(0, 0.39, -0.02);
    this.fpsHammer.add(fhHandle, fhHead);
    this.fpsHandGroup.add(this.fpsHammer);

    outlineGroup(this.fpsHandGroup, 24);
    camera.add(this.fpsRig);
    this.refreshToolMeshes();
    this.syncCameraViewVisibility();
  }

  setFirstPersonMode(isFps) {
    this.isFirstPerson = Boolean(isFps);
    this.syncCameraViewVisibility();
  }

  /**
   * Ensures zero head/body clipping in FPS mode while showing the subjective held tool on foot
   * and hiding the driver's body inside the vehicle cockpit.
   */
  syncCameraViewVisibility() {
    if (this.isFirstPerson) {
      if (this.mountedVehicle) {
        this.group.visible = false;
        if (this.fpsRig) this.fpsRig.visible = false;
      } else {
        this.group.visible = true;
        this.head.visible = false;
        this.torso.visible = false;
        if (this.fpsRig) this.fpsRig.visible = true;
      }
    } else {
      this.group.visible = true;
      this.head.visible = true;
      this.torso.visible = true;
      if (this.fpsRig) this.fpsRig.visible = false;
    }
  }

  setTool(tool) {
    this.activeTool = tool;
    this.refreshToolMeshes();
  }

  setPickaxeTier(tier) {
    this.pickaxeTier = Math.max(1, Math.min(3, tier));
    this.refreshToolMeshes();
  }

  setVacuumLevel(level) {
    this.vacuumLevel = Math.max(1, Math.min(2, level));
    this.vacuumCapacity = this.vacuumLevel === 2 ? 80 : 40;
    this.refreshVacuumVisuals();
  }

  getVacuumRange() {
    return this.vacuumLevel === 2 ? 17.5 : 12.5;
  }

  refreshToolMeshes() {
    Object.entries(this.pickaxeModels).forEach(([t, mesh]) => {
      mesh.visible = this.activeTool === 'pickaxe' && Number(t) === this.pickaxeTier;
    });
    this.vacuumCannon.visible = this.activeTool === 'vacuum';
    this.buildHammer.visible = this.activeTool === 'hammer';

    if (this.fpsPickaxes) {
      Object.entries(this.fpsPickaxes).forEach(([t, mesh]) => {
        mesh.visible = this.activeTool === 'pickaxe' && Number(t) === this.pickaxeTier;
      });
    }
    if (this.fpsVacuum) this.fpsVacuum.visible = this.activeTool === 'vacuum';
    if (this.fpsHammer) this.fpsHammer.visible = this.activeTool === 'hammer';

    if (this.activeTool !== 'vacuum') {
      this.vortexGroup.visible = false;
      if (this.fpsVortexGroup) this.fpsVortexGroup.visible = false;
      this.isVacuuming = false;
    }
  }

  /**
   * Updates the miniature 3D colored cubes visibly stacked inside the glass backpack tank.
   */
  refreshVacuumVisuals() {
    const total = this.getTotalVacuum();
    const fillRatio = Math.min(1, total / Math.max(1, this.vacuumCapacity));
    const visibleCount = Math.min(this.tankCubes.length, Math.ceil(fillRatio * this.tankCubes.length));

    // Build proportional color pool reflecting actual resources inside the tank
    const colors = [];
    if (total > 0 && visibleCount > 0) {
      for (const key of RESOURCE_KEYS) {
        const count = this.vacuumTank[key];
        if (count <= 0) continue;
        const share = Math.max(1, Math.round((count / total) * visibleCount));
        for (let i = 0; i < share; i++) {
          colors.push(RESOURCE_META[key].color);
        }
      }
    }

    for (let i = 0; i < this.tankCubes.length; i++) {
      const cube = this.tankCubes[i];
      if (i < visibleCount) {
        cube.visible = true;
        const col = colors[i % Math.max(1, colors.length)] ?? 0x8e939c;
        cube.material.color.setHex(col);
      } else {
        cube.visible = false;
      }
    }
  }

  // --- Resource & Storage Helpers ---

  getTotalInventory() {
    return RESOURCE_KEYS.reduce((acc, k) => acc + (this.inventory[k] || 0), 0);
  }

  getTotalVacuum() {
    return RESOURCE_KEYS.reduce((acc, k) => acc + (this.vacuumTank[k] || 0), 0);
  }

  getCombinedResource(type) {
    return (this.inventory[type] || 0) + (this.vacuumTank[type] || 0);
  }

  addToVacuum(type, amount = 1) {
    const space = this.vacuumCapacity - this.getTotalVacuum();
    if (space <= 0) return 0;
    const added = Math.min(space, amount);
    this.vacuumTank[type] = (this.vacuumTank[type] || 0) + added;
    this.refreshVacuumVisuals();
    return added;
  }

  addToInventory(type, amount = 1) {
    const space = this.inventoryCapacity - this.getTotalInventory();
    if (space <= 0) return 0;
    const added = Math.min(space, amount);
    this.inventory[type] = (this.inventory[type] || 0) + added;
    return added;
  }

  /**
   * 1-click transfer from Vacuum Tank -> Player Inventory.
   */
  emptyVacuumToInventory() {
    let moved = 0;
    for (const key of RESOURCE_KEYS) {
      const amt = this.vacuumTank[key] || 0;
      if (amt <= 0) continue;
      const added = this.addToInventory(key, amt);
      this.vacuumTank[key] -= added;
      moved += added;
    }
    this.refreshVacuumVisuals();
    return moved;
  }

  hasResources(cost, nearbyVehicle = null) {
    for (const [key, req] of Object.entries(cost)) {
      const vehAmt = nearbyVehicle ? nearbyVehicle.cargo[key] || 0 : 0;
      if (this.getCombinedResource(key) + vehAmt < req) return false;
    }
    return true;
  }

  consumeResources(cost, nearbyVehicle = null) {
    if (!this.hasResources(cost, nearbyVehicle)) return false;
    for (const [key, req] of Object.entries(cost)) {
      let rem = req;
      const fromInv = Math.min(rem, this.inventory[key] || 0);
      this.inventory[key] -= fromInv;
      rem -= fromInv;

      if (rem > 0) {
        const fromVac = Math.min(rem, this.vacuumTank[key] || 0);
        this.vacuumTank[key] -= fromVac;
        rem -= fromVac;
      }

      if (rem > 0 && nearbyVehicle) {
        const fromVeh = Math.min(rem, nearbyVehicle.cargo[key] || 0);
        nearbyVehicle.cargo[key] -= fromVeh;
        rem -= fromVeh;
        nearbyVehicle.refreshCargoVisuals();
      }
    }
    this.refreshVacuumVisuals();
    return true;
  }

  refundResources(cost) {
    for (const [key, amt] of Object.entries(cost)) {
      const added = this.addToInventory(key, amt);
      const overflow = amt - added;
      if (overflow > 0) {
        this.addToVacuum(key, overflow);
      }
    }
  }

  // --- Combat / Mining / Vacuum Trigger ---

  getPickaxeStats() {
    return PICKAXE_TIERS[this.pickaxeTier];
  }

  tryStartSwing() {
    if (this.swingCooldown > 0 || this.mountedVehicle) return false;
    const stats = this.getPickaxeStats();
    this.swingDuration = Math.min(0.32, stats.cooldown * 0.82);
    this.swingTimer = this.swingDuration;
    this.swingCooldown = stats.cooldown;
    this.swingHitFired = false;
    return true;
  }

  getForwardVector(out = this._forward) {
    out.set(Math.sin(this.rotationY), 0, Math.cos(this.rotationY)).normalize();
    return out;
  }

  getNozzleWorldPosition(out = this._nozzleWorldPos) {
    if (this.isFirstPerson && !this.mountedVehicle && this.fpsNozzleTip) {
      this.fpsRig.updateMatrixWorld(true);
      this.fpsNozzleTip.getWorldPosition(out);
      return out;
    }
    this.group.updateMatrixWorld(true);
    this.vortexGroup.getWorldPosition(out);
    return out;
  }

  setMounted(vehicle) {
    this.mountedVehicle = vehicle;
    if (vehicle) {
      this.isVacuuming = false;
      this.vortexGroup.visible = false;
      if (this.fpsVortexGroup) this.fpsVortexGroup.visible = false;
      this.leftLeg.rotation.x = -Math.PI * 0.42;
      this.rightLeg.rotation.x = -Math.PI * 0.42;
      this.leftArm.rotation.x = -0.65;
      this.rightArm.rotation.x = -0.65;
      this.toolAnchor.visible = false;
    } else {
      this.toolAnchor.visible = true;
      this.leftLeg.rotation.x = 0;
      this.rightLeg.rotation.x = 0;
    }
    this.syncCameraViewVisibility();
  }

  /**
   * Updates movement, collisions, and procedural cel-shaded character & FPS viewmodel animations.
   */
  update(dt, elapsed, moveInput, cameraYaw, chunkManager, resolveExtraCollisions, onSwingImpact, buildingSystem = null) {
    if (this.swingCooldown > 0) this.swingCooldown = Math.max(0, this.swingCooldown - dt);

    // If driving a vehicle, seat the pioneer inside the driver's seat
    if (this.mountedVehicle) {
      const seatPos = this.mountedVehicle.getDriverSeatWorldPos();
      this.position.copy(seatPos);
      this.rotationY = this.mountedVehicle.rotationY;
      this.group.position.copy(seatPos);
      this.group.rotation.set(0, this.rotationY, 0);
      this.bodyRoot.position.y = 0;
      this.tankCubesGroup.rotation.y += dt * 0.4;
      this.syncCameraViewVisibility();
      return;
    }

    // Camera-relative movement direction (works identically for TPS orbit and FPS strafe/forward!)
    const inputLen = Math.hypot(moveInput.x, moveInput.y);
    let moving = false;

    if (this.isFirstPerson) {
      // In FPS mode on foot, character always faces the camera's forward look direction
      this.rotationY = cameraYaw + Math.PI;
    }

    if (inputLen > 0.08) {
      moving = true;
      const clampedLen = Math.min(1, inputLen);
      const nx = moveInput.x / inputLen;
      const ny = moveInput.y / inputLen;

      // Forward relative to camera yaw (-sin(yaw), -cos(yaw)) & right (+cos(yaw), -sin(yaw))
      const sinY = Math.sin(cameraYaw);
      const cosY = Math.cos(cameraYaw);
      const worldDirX = nx * cosY - ny * sinY;
      const worldDirZ = -nx * sinY - ny * cosY;

      const moveSpeed = this.speed * clampedLen * (this.isVacuuming ? 0.78 : 1.0);
      this.position.x += worldDirX * moveSpeed * dt;
      this.position.z += worldDirZ * moveSpeed * dt;

      // In TPS mode, smoothly rotate pioneer toward movement direction
      if (!this.isFirstPerson) {
        const targetAngle = Math.atan2(worldDirX, worldDirZ);
        let diff = targetAngle - this.rotationY;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.rotationY += diff * Math.min(1, dt * 13);
      }

      this.walkPhase += dt * (8.5 + clampedLen * 3.5);
    }

    // Resolve world & building collisions
    chunkManager.resolveCollisions(this.position, this.radius);
    if (resolveExtraCollisions) {
      resolveExtraCollisions(this.position, this.radius);
    }

    // Climbable wall ladders & walkable modular floors / stairs / foundations
    const climbing = buildingSystem ? buildingSystem.tryClimbLadder(this, moveInput, dt) : false;
    if (!climbing) {
      const floorY = buildingSystem
        ? buildingSystem.getWalkableFloorHeight(this.position.x, this.position.z, this.position.y)
        : getTerrainHeight(this.position.x, this.position.z);
      this.position.y += (floorY - this.position.y) * Math.min(1, dt * 22);
    }

    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.rotationY, 0);

    // Procedural Walk / Idle Animation (3rd-person body)
    if (moving) {
      const s = Math.sin(this.walkPhase);
      this.leftLeg.rotation.x = s * 0.65;
      this.rightLeg.rotation.x = -s * 0.65;
      this.leftArm.rotation.x = -s * 0.5;
      this.bodyRoot.position.y = Math.abs(Math.cos(this.walkPhase)) * 0.09;
      this.torso.rotation.z = s * 0.05;
    } else {
      this.leftLeg.rotation.x *= Math.max(0, 1 - dt * 12);
      this.rightLeg.rotation.x *= Math.max(0, 1 - dt * 12);
      this.leftArm.rotation.x *= Math.max(0, 1 - dt * 12);
      this.bodyRoot.position.y = Math.sin(elapsed * 2.8) * 0.025;
      this.torso.rotation.z *= Math.max(0, 1 - dt * 10);
    }

    // Right arm animation & Pickaxe Swing Impact trigger
    let swingProgress = -1;
    if (this.swingTimer > 0) {
      this.swingTimer = Math.max(0, this.swingTimer - dt);
      const p = 1 - this.swingTimer / this.swingDuration; // 0 -> 1
      swingProgress = p;
      if (p < 0.35) {
        const t = p / 0.35;
        this.rightArm.rotation.x = -0.3 - t * 1.95;
      } else {
        const t = (p - 0.35) / 0.65;
        this.rightArm.rotation.x = -2.25 + Math.sin(t * Math.PI * 0.85) * 2.55;
        if (!this.swingHitFired && p >= 0.5) {
          this.swingHitFired = true;
          if (onSwingImpact) onSwingImpact();
        }
      }
    } else if (this.activeTool === 'vacuum') {
      const jitter = this.isVacuuming ? Math.sin(elapsed * 42) * 0.045 : 0;
      this.rightArm.rotation.x = -1.25 + jitter;
      this.leftArm.rotation.x = -0.55;
    } else if (moving) {
      this.rightArm.rotation.x = Math.sin(this.walkPhase) * 0.5;
    } else {
      this.rightArm.rotation.x = -0.18 + Math.sin(elapsed * 2.5) * 0.05;
    }

    // Subjective First-Person Held Tool Animation (walk bob, pickaxe chop, vacuum recoil + vortex)
    if (this.fpsHandGroup && this.isFirstPerson) {
      const bobX = moving ? Math.cos(this.walkPhase) * 0.022 : Math.sin(elapsed * 1.8) * 0.005;
      const bobY = moving ? Math.abs(Math.sin(this.walkPhase)) * 0.028 : Math.sin(elapsed * 2.6) * 0.007;

      let posX = 0.37 + bobX;
      let posY = -0.34 - bobY;
      let posZ = -0.62;
      let rotX = 0;
      let rotY = 0;
      let rotZ = 0;

      if (swingProgress >= 0) {
        if (swingProgress < 0.34) {
          // Wind-up pull back
          const t = swingProgress / 0.34;
          rotX = t * 0.48;
          rotZ = -t * 0.25;
          posY += t * 0.09;
          posZ += t * 0.06;
        } else {
          // Energetic diagonal forward strike toward target
          const t = (swingProgress - 0.34) / 0.66;
          const strike = Math.sin(t * Math.PI);
          rotX = 0.48 * (1 - t) - strike * 1.18;
          rotY = strike * 0.32;
          rotZ = strike * 0.42;
          posX -= strike * 0.14;
          posY -= strike * 0.12;
          posZ -= strike * 0.18;
        }
      } else if (this.activeTool === 'vacuum' && this.isVacuuming) {
        // Energetic suction recoil vibration
        posX += Math.sin(elapsed * 48) * 0.009;
        posY += Math.cos(elapsed * 54) * 0.009;
        posZ += 0.03 + Math.sin(elapsed * 32) * 0.008;
        rotZ = Math.sin(elapsed * 38) * 0.03;
      }

      this.fpsHandGroup.position.set(posX, posY, posZ);
      this.fpsHandGroup.rotation.set(rotX, rotY, rotZ);
    }

    // Animate Vacuum Luminous Vortex Cone (3rd-person OR 1st-person) & backpack cubes
    const showTpsVortex = !this.isFirstPerson && this.activeTool === 'vacuum' && this.isVacuuming;
    const showFpsVortex = this.isFirstPerson && this.activeTool === 'vacuum' && this.isVacuuming;

    this.vortexGroup.visible = showTpsVortex;
    if (this.fpsVortexGroup) this.fpsVortexGroup.visible = showFpsVortex;

    if (showTpsVortex) {
      this.vortexCone.rotation.z += dt * 7.5;
      this.vortexCone.material.opacity = 0.2 + Math.sin(elapsed * 18) * 0.05;
      for (const ring of this.vortexRings) {
        ring.userData.phase = (ring.userData.phase - dt * 1.65 + 1) % 1;
        const t = ring.userData.phase;
        ring.position.z = 0.25 + t * 5.6;
        const sc = 0.35 + t * 3.4;
        ring.scale.setScalar(sc);
        ring.material.opacity = Math.sin(t * Math.PI) * 0.72;
      }
      this.tankCubesGroup.rotation.y += dt * 4.2;
    } else if (showFpsVortex && this.fpsVortexCone) {
      this.fpsVortexCone.rotation.z += dt * 8.0;
      this.fpsVortexCone.material.opacity = 0.17 + Math.sin(elapsed * 18) * 0.045;
      for (const ring of this.fpsVortexRings) {
        ring.userData.phase = (ring.userData.phase - dt * 1.75 + 1) % 1;
        const t = ring.userData.phase;
        ring.position.z = -(0.2 + t * 4.8);
        const sc = 0.32 + t * 3.1;
        ring.scale.setScalar(sc);
        ring.material.opacity = Math.sin(t * Math.PI) * 0.72;
      }
      this.tankCubesGroup.rotation.y += dt * 4.2;
    } else {
      this.tankCubesGroup.rotation.y += dt * 0.45;
    }

    this.syncCameraViewVisibility();
  }

  serialize() {
    return {
      position: { x: this.position.x, y: this.position.y, z: this.position.z },
      rotationY: this.rotationY,
      pickaxeTier: this.pickaxeTier,
      vacuumLevel: this.vacuumLevel,
      activeTool: this.activeTool,
      inventory: { ...this.inventory },
      vacuumTank: { ...this.vacuumTank }
    };
  }

  deserialize(data) {
    if (!data) return;
    if (data.position) {
      this.position.set(data.position.x, data.position.y, data.position.z);
    }
    if (typeof data.rotationY === 'number') this.rotationY = data.rotationY;
    this.setPickaxeTier(data.pickaxeTier || 1);
    this.setVacuumLevel(data.vacuumLevel || 1);
    if (data.inventory) {
      for (const k of RESOURCE_KEYS) this.inventory[k] = Number(data.inventory[k]) || 0;
    }
    if (data.vacuumTank) {
      for (const k of RESOURCE_KEYS) this.vacuumTank[k] = Number(data.vacuumTank[k]) || 0;
    }
    this.setTool(data.activeTool || 'pickaxe');
    this.refreshVacuumVisuals();
    this.group.position.copy(this.position);
  }
}
