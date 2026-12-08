import * as THREE from 'three';
import {
  RESOURCE_META,
  createToonMaterial,
  getInkBacksideMaterial,
  addInkOutline
} from '../utils/ProceduralAssets.js';

export const CHUNK_SIZE = 32;
const SEGMENTS = 16; // 2.0 world units per terrain quad -> low poly, crisp quarry terraces, 60 FPS on iPhone
const VIEW_RADIUS = 2; // 5x5 = 25 active chunks (~160x160m around player)
const UNLOAD_RADIUS = 3;

export const QUARRY_CENTER = { x: 42, z: 0 };
export const QUARRY_RADIUS = 24;

// Deterministic 2D hash & smooth value noise (fixed seed for identical world across runs)
const WORLD_SEED = 26082026;

function hash2D(ix, iz, salt = 0) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(WORLD_SEED + salt, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function createChunkRng(cx, cz) {
  let a = (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663) ^ WORLD_SEED) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x, z, salt = 0) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, salt);
  const b = hash2D(ix + 1, iz, salt);
  const c = hash2D(ix, iz + 1, salt);
  const d = hash2D(ix + 1, iz + 1, salt);

  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm2D(x, z) {
  let sum = 0;
  let amp = 1;
  let freq = 0.018;
  let norm = 0;
  for (let i = 0; i < 3; i++) {
    sum += (valueNoise2D(x * freq, z * freq, i * 17) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}

/**
 * Deterministic terrain height function shared by terrain meshes, player, vehicles,
 * building placement validation, and loose block physics.
 */
export function getTerrainHeight(x, z) {
  // Base rolling countryside height
  const baseNoise = fbm2D(x, z);
  const plateau = fbm2D(x * 0.4 + 120, z * 0.4 - 80);
  let h = baseNoise * 4.2 + Math.max(0, plateau - 0.15) * 4.5;

  // 1. Flatten Base Camp clearing around (0, 0) for cozy building & parking
  const distCamp = Math.hypot(x, z);
  if (distCamp < 26) {
    const campFlat = 1 - smoothstep(16, 26, distCamp);
    h = h * (1 - campFlat);
  }

  // 2. Flatten Road connecting Camp (12, 0) to Quarry entrance (24, 0)
  if (x > 8 && x < 26 && Math.abs(z) < 8) {
    const roadBlend = (1 - smoothstep(3.5, 8, Math.abs(z))) * (1 - smoothstep(22, 26, x));
    h = h * (1 - roadBlend);
  }

  // 3. Open-Pit Terraced Quarry centered at (42, 0)
  const qdx = x - QUARRY_CENTER.x;
  const qdz = z - QUARRY_CENTER.z;
  const distQuarry = Math.hypot(qdx, qdz);

  if (distQuarry < QUARRY_RADIUS + 6) {
    // Three stepped terraces descending into the quarry
    let quarryH = 0;
    if (distQuarry < 8.5) {
      // Tier 3 floor (Ether Crystals)
      quarryH = -6.4;
    } else if (distQuarry < 14.5) {
      // Tier 2 terrace (Iron Ore)
      const t = smoothstep(8.5, 10.2, distQuarry);
      quarryH = -6.4 * (1 - t) + -4.0 * t;
    } else if (distQuarry < 20.5) {
      // Tier 1 terrace (Stone)
      const t = smoothstep(14.5, 16.2, distQuarry);
      quarryH = -4.0 * (1 - t) + -1.8 * t;
    } else {
      const t = smoothstep(20.5, 24.0, distQuarry);
      quarryH = -1.8 * (1 - t) + 0 * t;
    }

    // Carve a wide driveable ramp on the west side facing Camp (x from 18 -> 35, |z| < 5.5)
    if (qdx < -2 && Math.abs(qdz) < 6.5) {
      const rampProgress = smoothstep(-23.5, -5.5, qdx); // 0 at rim (x=18.5), 1 at pit floor (x=36.5)
      const rampTargetH = -6.4 * rampProgress;
      const rampLateral = 1 - smoothstep(3.4, 6.5, Math.abs(qdz));
      quarryH = quarryH * (1 - rampLateral) + rampTargetH * rampLateral;
    }

    const qBlend = 1 - smoothstep(QUARRY_RADIUS - 1, QUARRY_RADIUS + 6, distQuarry);
    h = h * (1 - qBlend) + quarryH * qBlend;
  }

  return h;
}

/**
 * Computes approximate terrain surface normal via finite differences.
 */
export function getTerrainNormal(x, z, out = new THREE.Vector3()) {
  const eps = 0.6;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  out.set(hL - hR, 2 * eps, hD - hU).normalize();
  return out;
}

/**
 * Checks whether (x, z) is inside the main open-pit quarry crater.
 */
export function isInQuarryPit(x, z) {
  return Math.hypot(x - QUARRY_CENTER.x, z - QUARRY_CENTER.z) < QUARRY_RADIUS - 1.5;
}

export class ChunkManager {
  constructor(scene) {
    this.scene = scene;
    this.worldGroup = new THREE.Group();
    this.worldGroup.name = 'ChunkWorld';
    this.scene.add(this.worldGroup);

    this.chunks = new Map(); // key -> ChunkData
    this.minedNodes = new Set(); // persistent mined node IDs
    this.pulsingNodes = []; // nodes currently animating hit bounce
    this.lastCenterChunk = { cx: null, cz: null };

    this._dummy = new THREE.Object3D();
    this._zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

    this._initSharedAssets();
    this._buildBaseCampLandmarks();
  }

  _initSharedAssets() {
    // Shared materials (minimizes WebGL shader programs on mobile)
    this.materials = {
      terrain: createToonMaterial({
        textureType: 'terrain',
        color: 0xffffff,
        vertexColors: true
      }),
      stone: createToonMaterial({
        textureType: 'stone',
        color: 0xd9dde3
      }),
      iron: createToonMaterial({
        textureType: 'iron',
        color: 0xe6ddd5
      }),
      crystal: createToonMaterial({
        textureType: 'crystal',
        color: 0x7dd3fc,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.45
      }),
      treeTrunk: createToonMaterial({
        textureType: 'darkWood',
        color: 0x9c6a43
      }),
      treeCrown: createToonMaterial({
        color: 0x4f9d53
      }),
      rock: createToonMaterial({
        textureType: 'stone',
        color: 0x9ca3af
      }),
      outline: getInkBacksideMaterial()
    };

    // Shared geometries for InstancedMeshes
    this.geometries = {
      stoneBlock: new THREE.BoxGeometry(1.55, 1.35, 1.55),
      ironBlock: new THREE.DodecahedronGeometry(0.95, 0),
      crystalShard: new THREE.OctahedronGeometry(0.92, 0),
      treeTrunk: new THREE.CylinderGeometry(0.28, 0.42, 2.5, 6),
      treeCrown: new THREE.DodecahedronGeometry(1.65, 0),
      rock: new THREE.DodecahedronGeometry(0.62, 0)
    };
    // Shift geometries so local y=0 rests cleanly on the ground
    this.geometries.stoneBlock.translate(0, 0.62, 0);
    this.geometries.ironBlock.translate(0, 0.72, 0);
    this.geometries.crystalShard.scale(0.85, 1.45, 0.85);
    this.geometries.crystalShard.translate(0, 1.05, 0);
    this.geometries.treeTrunk.translate(0, 1.25, 0);
    this.geometries.treeCrown.scale(1.0, 1.15, 1.0);
    this.geometries.treeCrown.translate(0, 3.25, 0);
    this.geometries.rock.scale(1.2, 0.65, 1.0);
    this.geometries.rock.translate(0, 0.28, 0);
  }

  /**
   * Adds charming static base-camp landmarks (signpost to Quarry, cozy campfire stone ring,
   * parking pads for Cart & 4x4 Van) right at spawn.
   */
  _buildBaseCampLandmarks() {
    const camp = new THREE.Group();
    camp.name = 'BaseCampLandmarks';

    // 1. Direction signpost pointing East toward the Quarry
    const postMat = createToonMaterial({ textureType: 'wood', color: 0xb87d4b });
    const brassMat = createToonMaterial({ textureType: 'brass', color: 0xe6b85c });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 2.5, 6), postMat);
    post.position.set(11.5, 1.25, -4.5);
    post.castShadow = true;
    addInkOutline(post);
    camp.add(post);

    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.48, 0.12), postMat);
    signBoard.position.set(12.0, 2.15, -4.5);
    signBoard.castShadow = true;
    addInkOutline(signBoard);
    camp.add(signBoard);

    // Arrow tip pointing +X (Quarry)
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.55, 4), brassMat);
    arrow.rotation.z = -Math.PI / 2;
    arrow.position.set(13.1, 2.15, -4.5);
    addInkOutline(arrow);
    camp.add(arrow);

    // 2. Cozy guild campfire / stone hearth at camp center-north (0, 0, -7.5)
    const stoneMat = createToonMaterial({ textureType: 'stone', color: 0x9aa0a8 });
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), stoneMat);
      s.position.set(Math.cos(ang) * 0.95, 0.2, -7.5 + Math.sin(ang) * 0.95);
      s.scale.set(1.1, 0.7, 1.0);
      addInkOutline(s);
      camp.add(s);
    }
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa62b });
    this.campFlame = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), flameMat);
    this.campFlame.scale.set(0.8, 1.4, 0.8);
    this.campFlame.position.set(0, 0.55, -7.5);
    camp.add(this.campFlame);

    this.campFireLight = new THREE.PointLight(0xff9b3d, 2.5, 14, 1.6);
    this.campFireLight.position.set(0, 1.3, -7.5);
    camp.add(this.campFireLight);

    // 3. Marked wooden timber curb for the 4x4 Parking Pad at (-13, 0, 5)
    const padFrame = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.08, 6.6),
      createToonMaterial({ textureType: 'stone', color: 0x7c838f })
    );
    padFrame.position.set(-13.5, 0.04, 5.5);
    padFrame.receiveShadow = true;
    addInkOutline(padFrame);
    camp.add(padFrame);

    // Quarry entrance wooden archposts at (20, 0, ±5.2)
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.8, 0.55), postMat);
      const pz = side * 5.2;
      const py = getTerrainHeight(20, pz);
      pillar.position.set(20, py + 1.9, pz);
      pillar.castShadow = true;
      addInkOutline(pillar);
      camp.add(pillar);

      const lantern = new THREE.Mesh(
        new THREE.BoxGeometry(0.38, 0.45, 0.38),
        new THREE.MeshBasicMaterial({ color: 0xffe08a })
      );
      lantern.position.set(20, py + 3.45, pz - side * 0.42);
      addInkOutline(lantern);
      camp.add(lantern);
    }

    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 11.2), postMat);
    crossBeam.position.set(20, getTerrainHeight(20, 0) + 3.7, 0);
    crossBeam.castShadow = true;
    addInkOutline(crossBeam);
    camp.add(crossBeam);

    this.scene.add(camp);
  }

  getChunkKey(cx, cz) {
    return `${cx},${cz}`;
  }

  /**
   * Streams chunks dynamically around playerPosition (x, z).
   * Unloads and disposes distant chunks to keep mobile RAM stable.
   */
  update(playerPosition, dt, elapsed) {
    const cx = Math.floor(playerPosition.x / CHUNK_SIZE);
    const cz = Math.floor(playerPosition.z / CHUNK_SIZE);

    if (cx !== this.lastCenterChunk.cx || cz !== this.lastCenterChunk.cz) {
      this.lastCenterChunk.cx = cx;
      this.lastCenterChunk.cz = cz;

      // Load needed chunks in VIEW_RADIUS
      for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
        for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
          const ncx = cx + dx;
          const ncz = cz + dz;
          const key = this.getChunkKey(ncx, ncz);
          if (!this.chunks.has(key)) {
            this._loadChunk(ncx, ncz);
          }
        }
      }

      // Unload distant chunks beyond UNLOAD_RADIUS
      for (const [key, chunk] of this.chunks.entries()) {
        if (Math.abs(chunk.cx - cx) > UNLOAD_RADIUS || Math.abs(chunk.cz - cz) > UNLOAD_RADIUS) {
          this._unloadChunk(key, chunk);
        }
      }
    }

    // Animate cozy camp fire flicker
    if (this.campFlame) {
      const flicker = 1 + Math.sin(elapsed * 11) * 0.12 + Math.cos(elapsed * 7.3) * 0.08;
      this.campFlame.scale.set(0.8 * flicker, 1.35 * flicker, 0.8 * flicker);
      this.campFlame.rotation.y = elapsed * 1.5;
      this.campFireLight.intensity = 2.2 + Math.sin(elapsed * 9) * 0.45;
    }

    // Animate hit-pulse shudder on recently struck resource nodes
    for (let i = this.pulsingNodes.length - 1; i >= 0; i--) {
      const node = this.pulsingNodes[i];
      node.hitFlash -= dt;
      if (node.broken || !this.chunks.has(node.chunkKey)) {
        this.pulsingNodes.splice(i, 1);
        continue;
      }
      const chunk = this.chunks.get(node.chunkKey);
      const t = Math.max(0, node.hitFlash / 0.16);
      const s = 1 + Math.sin(t * Math.PI) * 0.16;
      this._applyNodeScale(chunk, node, s);
      if (node.hitFlash <= 0) {
        this._applyNodeScale(chunk, node, 1.0);
        this.pulsingNodes.splice(i, 1);
      }
    }
  }

  _applyNodeScale(chunk, node, mult) {
    this._dummy.position.set(node.x, node.y, node.z);
    this._dummy.rotation.set(0, node.rotY, 0);
    this._dummy.scale.setScalar(node.scale * mult);
    this._dummy.updateMatrix();
    const mat = this._dummy.matrix;

    if (node.type === 'wood') {
      chunk.meshes.treeTrunk.setMatrixAt(node.instanceIndex, mat);
      chunk.meshes.treeCrown.setMatrixAt(node.instanceIndex, mat);
      chunk.meshes.treeTrunk.instanceMatrix.needsUpdate = true;
      chunk.meshes.treeCrown.instanceMatrix.needsUpdate = true;

      this._dummy.scale.setScalar(node.scale * mult * 1.06);
      this._dummy.updateMatrix();
      chunk.meshes.treeTrunkOutline.setMatrixAt(node.instanceIndex, this._dummy.matrix);
      chunk.meshes.treeCrownOutline.setMatrixAt(node.instanceIndex, this._dummy.matrix);
      chunk.meshes.treeTrunkOutline.instanceMatrix.needsUpdate = true;
      chunk.meshes.treeCrownOutline.instanceMatrix.needsUpdate = true;
    } else {
      const mainMesh = chunk.meshes[node.type];
      const outMesh = chunk.meshes[`${node.type}Outline`];
      mainMesh.setMatrixAt(node.instanceIndex, mat);
      mainMesh.instanceMatrix.needsUpdate = true;

      this._dummy.scale.setScalar(node.scale * mult * 1.065);
      this._dummy.updateMatrix();
      outMesh.setMatrixAt(node.instanceIndex, this._dummy.matrix);
      outMesh.instanceMatrix.needsUpdate = true;
    }
  }

  _loadChunk(cx, cz) {
    const key = this.getChunkKey(cx, cz);
    const group = new THREE.Group();
    const originX = cx * CHUNK_SIZE;
    const originZ = cz * CHUNK_SIZE;
    const rand = createChunkRng(cx, cz);

    // 1. Build Chunk Terrain Mesh with stylized vertex-colored biomes
    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, SEGMENTS, SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    const col = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i) + CHUNK_SIZE * 0.5;
      const lz = posAttr.getZ(i) + CHUNK_SIZE * 0.5;
      const wx = originX + lx;
      const wz = originZ + lz;
      const wy = getTerrainHeight(wx, wz);

      posAttr.setXYZ(i, wx, wy, wz);

      // Compute stylized biome tint
      const distCamp = Math.hypot(wx, wz);
      const distQuarry = Math.hypot(wx - QUARRY_CENTER.x, wz - QUARRY_CENTER.z);
      const onRoad = wx > 6 && wx < 36 && Math.abs(wz) < 4.8;

      if (distQuarry < 9.5) {
        // Deep Ether Crystal Quarry Floor
        col.setHex(0x465e73);
      } else if (distQuarry < 15.5 && !onRoad) {
        // Mid Quarry Iron Terrace
        col.setHex(0x736c67);
      } else if (distQuarry < 22.5 && !onRoad) {
        // Upper Quarry Stone Terrace
        col.setHex(0x8c8a84);
      } else if (onRoad || (distCamp < 10.5 && distCamp > 3)) {
        // Warm ochre dirt / camp plaza path
        col.setHex(distCamp < 10.5 ? 0xbeb096 : 0xc29e6e);
      } else if (distCamp <= 3) {
        col.setHex(0xcabca0);
      } else {
        // Warm vibrant cel-shaded meadow green with gentle variation
        const grassVar = valueNoise2D(wx * 0.08, wz * 0.08, 42);
        col.setRGB(
          0.42 + grassVar * 0.14,
          0.66 + grassVar * 0.14,
          0.27 + grassVar * 0.08
        );
      }

      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMesh = new THREE.Mesh(geo, this.materials.terrain);
    terrainMesh.receiveShadow = true;
    group.add(terrainMesh);

    // 2. Deterministically populate harvestable resources & decorative rocks via InstancedMesh
    const nodes = [];
    const buckets = {
      stone: [],
      iron: [],
      crystal: [],
      wood: [],
      rock: []
    };

    const pushNode = (type, wx, wz, scale, rotY) => {
      const idx = buckets[type].length;
      const id = `${key}:${type}:${idx}`;
      const broken = this.minedNodes.has(id);
      const wy = getTerrainHeight(wx, wz);

      const meta = RESOURCE_META[type];
      const maxHp = type === 'wood' ? 30 : type === 'stone' ? 40 : type === 'iron' ? 75 : 105;
      const radius = type === 'wood' ? 0.72 : type === 'stone' ? 0.95 : 0.9;

      const node = {
        id,
        type,
        tier: meta.tier,
        x: wx,
        y: wy,
        z: wz,
        scale,
        rotY,
        radius,
        hp: maxHp,
        maxHp,
        chunkKey: key,
        instanceIndex: idx,
        broken,
        hitFlash: 0
      };
      buckets[type].push(node);
      nodes.push(node);
    };

    // Determine if this chunk overlaps the main open-pit quarry
    const chunkCenterX = originX + CHUNK_SIZE * 0.5;
    const chunkCenterZ = originZ + CHUNK_SIZE * 0.5;
    const nearMainQuarry =
      Math.hypot(chunkCenterX - QUARRY_CENTER.x, chunkCenterZ - QUARRY_CENTER.z) < CHUNK_SIZE + QUARRY_RADIUS;

    if (nearMainQuarry) {
      // Structured terraced ore rings inside the open-pit quarry (excluding the western access ramp!)
      const addQuarryRing = (type, rMin, rMax, count, scaleMin, scaleMax, seedOffset) => {
        for (let i = 0; i < count; i++) {
          const baseAng = (i / count) * Math.PI * 2 + seedOffset;
          const jitterA = (hash2D(i, seedOffset * 10, 77) - 0.5) * 0.28;
          const ang = baseAng + jitterA;
          const rad = rMin + hash2D(i + 5, seedOffset * 13, 88) * (rMax - rMin);
          const wx = QUARRY_CENTER.x + Math.cos(ang) * rad;
          const wz = QUARRY_CENTER.z + Math.sin(ang) * rad;

          // Keep only points inside this chunk
          if (wx < originX || wx >= originX + CHUNK_SIZE || wz < originZ || wz >= originZ + CHUNK_SIZE) continue;
          // Keep the western driveable quarry ramp completely clear!
          if (wx < QUARRY_CENTER.x - 1.5 && Math.abs(wz - QUARRY_CENTER.z) < 5.6) continue;

          const scale = scaleMin + hash2D(i + 19, seedOffset * 7, 99) * (scaleMax - scaleMin);
          pushNode(type, wx, wz, scale, ang * 1.7);
        }
      };

      // Palier 1: Pierre (Tier 1) around upper rim/terrace
      addQuarryRing('stone', 15.6, 20.0, 26, 0.9, 1.3, 1);
      // Palier 2: Minerai de Fer (Tier 2) on middle terrace
      addQuarryRing('iron', 10.2, 13.8, 18, 0.95, 1.25, 2);
      // Palier 3: Cristaux Bleus / Éther (Tier 3) in the glowing pit floor
      addQuarryRing('crystal', 2.4, 7.6, 14, 0.95, 1.38, 3);
    }

    // Populate natural trees, scattered stones, distant iron/crystal deposits & decorative pebbles
    const isSecondaryVeinChunk =
      (Math.abs(cx) > 1 || Math.abs(cz) > 1) && hash2D(cx, cz, 555) > 0.62;
    const secondaryType = hash2D(cx, cz, 777) > 0.72 ? 'crystal' : hash2D(cx, cz, 778) > 0.42 ? 'iron' : 'stone';

    // Trees (Wood - Tier 1)
    const treeCount = 8 + Math.floor(rand() * 7);
    for (let i = 0; i < treeCount; i++) {
      const wx = originX + 2 + rand() * (CHUNK_SIZE - 4);
      const wz = originZ + 2 + rand() * (CHUNK_SIZE - 4);
      const distCamp = Math.hypot(wx, wz);
      const distQuarry = Math.hypot(wx - QUARRY_CENTER.x, wz - QUARRY_CENTER.z);
      // Keep base camp clearing, road, and quarry pit clear of trees
      if (distCamp < 15.5) continue;
      if (distQuarry < QUARRY_RADIUS + 2.5) continue;
      if (wx > 5 && wx < 28 && Math.abs(wz) < 7.2) continue;

      const scale = 0.85 + rand() * 0.48;
      pushNode('wood', wx, wz, scale, rand() * Math.PI * 2);
    }

    // Starter-accessible scattered Stone boulders just outside camp & across countryside
    const stoneCount = isSecondaryVeinChunk && secondaryType === 'stone' ? 10 : 4;
    for (let i = 0; i < stoneCount; i++) {
      const wx = originX + 2 + rand() * (CHUNK_SIZE - 4);
      const wz = originZ + 2 + rand() * (CHUNK_SIZE - 4);
      if (Math.hypot(wx, wz) < 16.5) continue;
      if (Math.hypot(wx - QUARRY_CENTER.x, wz - QUARRY_CENTER.z) < QUARRY_RADIUS + 2) continue;
      if (wx > 6 && wx < 26 && Math.abs(wz) < 6.5) continue;
      pushNode('stone', wx, wz, 0.8 + rand() * 0.4, rand() * Math.PI * 2);
    }

    // Secondary distant Iron / Crystal clusters across the vast country map
    if (isSecondaryVeinChunk && secondaryType !== 'stone') {
      const clusterX = originX + 8 + rand() * (CHUNK_SIZE - 16);
      const clusterZ = originZ + 8 + rand() * (CHUNK_SIZE - 16);
      const nCount = secondaryType === 'crystal' ? 5 : 7;
      for (let i = 0; i < nCount; i++) {
        const ang = (i / nCount) * Math.PI * 2 + rand() * 0.4;
        const rad = 1.8 + rand() * 4.2;
        const wx = clusterX + Math.cos(ang) * rad;
        const wz = clusterZ + Math.sin(ang) * rad;
        pushNode(secondaryType, wx, wz, 0.9 + rand() * 0.35, rand() * Math.PI * 2);
      }
    }

    // Decorative small rocks / pebbles (InstancedMesh)
    const pebbleCount = 10;
    for (let i = 0; i < pebbleCount; i++) {
      const wx = originX + 1.5 + rand() * (CHUNK_SIZE - 3);
      const wz = originZ + 1.5 + rand() * (CHUNK_SIZE - 3);
      if (Math.hypot(wx, wz) < 11) continue;
      if (wx > 8 && wx < 32 && Math.abs(wz) < 4.5) continue;
      buckets.rock.push({
        x: wx,
        y: getTerrainHeight(wx, wz),
        z: wz,
        scale: 0.45 + rand() * 0.55,
        rotY: rand() * Math.PI * 2
      });
    }

    // Helper to build an InstancedMesh + paired BackSide cel-shaded Ink Outline InstancedMesh
    const buildInstancedPair = (list, geometry, material, outlineScale = 1.065, castShadow = true) => {
      if (list.length === 0) return [null, null];
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      const outline = new THREE.InstancedMesh(geometry, this.materials.outline, list.length);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      outline.castShadow = false;
      outline.receiveShadow = false;

      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item.broken) {
          mesh.setMatrixAt(i, this._zeroMat);
          outline.setMatrixAt(i, this._zeroMat);
        } else {
          this._dummy.position.set(item.x, item.y, item.z);
          this._dummy.rotation.set(0, item.rotY, 0);
          this._dummy.scale.setScalar(item.scale);
          this._dummy.updateMatrix();
          mesh.setMatrixAt(i, this._dummy.matrix);

          this._dummy.scale.setScalar(item.scale * outlineScale);
          this._dummy.updateMatrix();
          outline.setMatrixAt(i, this._dummy.matrix);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      outline.instanceMatrix.needsUpdate = true;
      group.add(mesh);
      group.add(outline);
      return [mesh, outline];
    };

    const meshes = {};
    [meshes.stone, meshes.stoneOutline] = buildInstancedPair(
      buckets.stone,
      this.geometries.stoneBlock,
      this.materials.stone
    );
    [meshes.iron, meshes.ironOutline] = buildInstancedPair(
      buckets.iron,
      this.geometries.ironBlock,
      this.materials.iron
    );
    [meshes.crystal, meshes.crystalOutline] = buildInstancedPair(
      buckets.crystal,
      this.geometries.crystalShard,
      this.materials.crystal
    );
    [meshes.treeTrunk, meshes.treeTrunkOutline] = buildInstancedPair(
      buckets.wood,
      this.geometries.treeTrunk,
      this.materials.treeTrunk,
      1.07
    );
    [meshes.treeCrown, meshes.treeCrownOutline] = buildInstancedPair(
      buckets.wood,
      this.geometries.treeCrown,
      this.materials.treeCrown,
      1.05
    );
    [meshes.rock, meshes.rockOutline] = buildInstancedPair(
      buckets.rock,
      this.geometries.rock,
      this.materials.rock,
      1.08,
      false
    );

    this.worldGroup.add(group);
    this.chunks.set(key, {
      cx,
      cz,
      key,
      group,
      terrainGeo: geo,
      nodes,
      meshes
    });
  }

  _unloadChunk(key, chunk) {
    this.worldGroup.remove(chunk.group);
    chunk.terrainGeo.dispose();
    // Dispose InstancedMesh instance buffers while keeping shared geometries/materials alive
    for (const m of Object.values(chunk.meshes)) {
      if (m && typeof m.dispose === 'function') {
        m.dispose();
      }
    }
    this.chunks.delete(key);
  }

  /**
   * Finds the best harvestable node in front of (or very close to) the player.
   */
  findTargetNode(position, forwardVec, maxDist = 4.0) {
    const cx = Math.floor(position.x / CHUNK_SIZE);
    const cz = Math.floor(position.z / CHUNK_SIZE);
    let best = null;
    let bestScore = Infinity;

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.chunks.get(this.getChunkKey(cx + dx, cz + dz));
        if (!chunk) continue;
        for (const node of chunk.nodes) {
          if (node.broken) continue;
          const rx = node.x - position.x;
          const rz = node.z - position.z;
          const dist = Math.hypot(rx, rz);
          if (dist > maxDist) continue;
          const dy = Math.abs(node.y - position.y);
          if (dy > 3.2) continue;

          const inv = dist > 0.001 ? 1 / dist : 0;
          const dot = rx * inv * forwardVec.x + rz * inv * forwardVec.z;
          // Allow generous cone in front OR immediate close proximity
          if (dot < 0.15 && dist > 2.1) continue;

          const score = dist - dot * 1.25;
          if (score < bestScore) {
            bestScore = score;
            best = node;
          }
        }
      }
    }
    return best;
  }

  /**
   * Damages a harvestable node. Returns { broken, type, count, position, hpRatio }.
   */
  damageNode(node, damage) {
    if (!node || node.broken) return null;
    node.hp -= damage;
    node.hitFlash = 0.16;
    if (!this.pulsingNodes.includes(node)) {
      this.pulsingNodes.push(node);
    }

    if (node.hp <= 0) {
      node.broken = true;
      this.minedNodes.add(node.id);
      const chunk = this.chunks.get(node.chunkKey);
      if (chunk) {
        if (node.type === 'wood') {
          chunk.meshes.treeTrunk.setMatrixAt(node.instanceIndex, this._zeroMat);
          chunk.meshes.treeTrunkOutline.setMatrixAt(node.instanceIndex, this._zeroMat);
          chunk.meshes.treeCrown.setMatrixAt(node.instanceIndex, this._zeroMat);
          chunk.meshes.treeCrownOutline.setMatrixAt(node.instanceIndex, this._zeroMat);
          chunk.meshes.treeTrunk.instanceMatrix.needsUpdate = true;
          chunk.meshes.treeTrunkOutline.instanceMatrix.needsUpdate = true;
          chunk.meshes.treeCrown.instanceMatrix.needsUpdate = true;
          chunk.meshes.treeCrownOutline.instanceMatrix.needsUpdate = true;
        } else {
          chunk.meshes[node.type].setMatrixAt(node.instanceIndex, this._zeroMat);
          chunk.meshes[`${node.type}Outline`].setMatrixAt(node.instanceIndex, this._zeroMat);
          chunk.meshes[node.type].instanceMatrix.needsUpdate = true;
          chunk.meshes[`${node.type}Outline`].instanceMatrix.needsUpdate = true;
        }
      }

      const dropCount = node.type === 'wood' ? 4 : node.type === 'stone' ? 4 : node.type === 'iron' ? 4 : 3;
      return {
        broken: true,
        type: node.type,
        count: dropCount,
        position: new THREE.Vector3(node.x, node.y + 0.85, node.z),
        hpRatio: 0
      };
    }

    return {
      broken: false,
      type: node.type,
      count: 0,
      position: new THREE.Vector3(node.x, node.y + 0.85, node.z),
      hpRatio: Math.max(0, node.hp / node.maxHp)
    };
  }

  /**
   * Smoothly pushes a moving circle (player or vehicle) out of solid resource nodes & trees.
   */
  resolveCollisions(pos, entityRadius) {
    const cx = Math.floor(pos.x / CHUNK_SIZE);
    const cz = Math.floor(pos.z / CHUNK_SIZE);

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.chunks.get(this.getChunkKey(cx + dx, cz + dz));
        if (!chunk) continue;
        for (const node of chunk.nodes) {
          if (node.broken) continue;
          const dxn = pos.x - node.x;
          const dzn = pos.z - node.z;
          const minD = entityRadius + node.radius * node.scale * 0.82;
          const dSq = dxn * dxn + dzn * dzn;
          if (dSq < minD * minD && dSq > 0.00001) {
            const d = Math.sqrt(dSq);
            const push = minD - d;
            pos.x += (dxn / d) * push;
            pos.z += (dzn / d) * push;
          }
        }
      }
    }
  }

  /**
   * Checks if a circular footprint overlaps any unbroken tree or ore block (used by BuildingSystem).
   */
  hasObstacleAt(x, z, radius) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.chunks.get(this.getChunkKey(cx + dx, cz + dz));
        if (!chunk) continue;
        for (const node of chunk.nodes) {
          if (node.broken) continue;
          const dist = Math.hypot(x - node.x, z - node.z);
          if (dist < radius + node.radius * node.scale) return true;
        }
      }
    }
    return false;
  }

  /**
   * Restores mined nodes from a saved game and refreshes active chunks.
   */
  loadMinedNodes(idsArray) {
    this.minedNodes = new Set(Array.isArray(idsArray) ? idsArray : []);
    // Force full chunk refresh so previously loaded chunks reflect saved state
    for (const [key, chunk] of this.chunks.entries()) {
      this._unloadChunk(key, chunk);
    }
    this.lastCenterChunk = { cx: null, cz: null };
  }

  getActiveChunkCount() {
    return this.chunks.size;
  }
}
