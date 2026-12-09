import * as THREE from 'three';
import {
  getSharedToonMaterial,
  outlineGroup
} from '../utils/ProceduralAssets.js';
import {
  getStructureMaterial,
  getRoofMaterial
} from './BuildCatalog.js';

const _instancedGeoCache = new Map();

/**
 * Helper to create a clean 45-degree sloped roof prism (1x1x1, base at y=0, high edge at z=-0.5).
 */
function makeRoofSlopeGeo() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.5, 1.0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
  geo.translate(0, 0, -0.5);
  geo.rotateY(-Math.PI / 2); // High ridge at -Z, slopes down toward +Z (front)
  geo.computeVertexNormals();
  return geo;
}

/**
 * Outer hip-roof 45° corner (high peak at (-0.5, 1, -0.5) sloping smoothly to +X and +Z).
 */
function makeRoofCornerOutGeo() {
  const geo = new THREE.BufferGeometry();
  const p = {
    a: [-0.5, 0, -0.5],
    b: [0.5, 0, -0.5],
    c: [0.5, 0, 0.5],
    d: [-0.5, 0, 0.5],
    t: [-0.5, 1.0, -0.5]
  };
  const verts = [
    // Bottom
    ...p.a, ...p.b, ...p.c,
    ...p.a, ...p.c, ...p.d,
    // Back (-Z)
    ...p.a, ...p.t, ...p.b,
    // Left (-X)
    ...p.a, ...p.d, ...p.t,
    // Sloped face facing +X
    ...p.b, ...p.t, ...p.c,
    // Sloped face facing +Z
    ...p.c, ...p.t, ...p.d
  ];
  const uvs = [];
  for (let i = 0; i < verts.length; i += 3) {
    uvs.push(verts[i] + 0.5, verts[i + 2] + 0.5);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Inner valley-roof 45° corner (high along -X and -Z back walls, sloping down to (+0.5, 0, +0.5)).
 */
function makeRoofCornerInGeo() {
  const geo = new THREE.BufferGeometry();
  const a = [-0.5, 0, -0.5];
  const b = [0.5, 0, -0.5];
  const c = [0.5, 0, 0.5];
  const d = [-0.5, 0, 0.5];
  const ta = [-0.5, 1.0, -0.5];
  const tb = [0.5, 1.0, -0.5];
  const td = [-0.5, 1.0, 0.5];

  const verts = [
    // Bottom
    ...a, ...b, ...c,
    ...a, ...c, ...d,
    // Back (-Z) wall
    ...a, ...ta, ...tb,
    ...a, ...tb, ...b,
    // Left (-X) wall
    ...a, ...d, ...td,
    ...a, ...td, ...ta,
    // Right (+X) triangle
    ...b, ...tb, ...c,
    // Front (+Z) triangle
    ...d, ...c, ...td,
    // Inner valley sloped faces
    ...ta, ...td, ...c,
    ...ta, ...c, ...tb
  ];
  const uvs = [];
  for (let i = 0; i < verts.length; i += 3) {
    uvs.push(verts[i] + 0.5, verts[i + 2] + 0.5);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Roof ridge peak cap (symmetrical gable top, 1x0.65x1).
 */
function makeRoofRidgeGeo() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0, 0.65);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
  geo.translate(0, 0, -0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Returns cached shared BufferGeometry for InstancedMesh modular blocks.
 * Every geometry has its origin centered in X/Z and strictly at Y = 0 at the bottom.
 */
export function getInstancedGeometry(id) {
  if (_instancedGeoCache.has(id)) return _instancedGeoCache.get(id);
  let geo;
  switch (id) {
    case 'brick_1x1':
      geo = new THREE.BoxGeometry(1.0, 1.0, 1.0);
      geo.translate(0, 0.5, 0);
      break;
    case 'brick_2x1': {
      geo = new THREE.BoxGeometry(2.0, 1.0, 1.0);
      // Keep brick/stone textures unstretched along the 2-unit X faces
      const uv = geo.attributes.uv;
      const norm = geo.attributes.normal;
      for (let i = 0; i < uv.count; i++) {
        if (Math.abs(norm.getX(i)) < 0.5) {
          uv.setX(i, uv.getX(i) * 2.0);
        }
      }
      uv.needsUpdate = true;
      geo.translate(0, 0.5, 0);
      break;
    }
    case 'brick_slab':
      geo = new THREE.BoxGeometry(1.0, 0.5, 1.0);
      geo.translate(0, 0.25, 0);
      break;
    case 'foundation_2x2': {
      // Exact 2.0 x 1.0 x 2.0 foundation with pivot strictly at y = 0 (slope skirts added automatically underneath)
      geo = new THREE.BoxGeometry(2.0, 1.0, 2.0);
      const uv = geo.attributes.uv;
      const norm = geo.attributes.normal;
      for (let i = 0; i < uv.count; i++) {
        if (Math.abs(norm.getY(i)) > 0.5) {
          uv.setXY(i, uv.getX(i) * 2.0, uv.getY(i) * 2.0);
        } else {
          uv.setX(i, uv.getX(i) * 2.0);
        }
      }
      uv.needsUpdate = true;
      geo.translate(0, 0.5, 0);
      break;
    }
    case 'pillar_05x2':
      geo = new THREE.BoxGeometry(0.5, 2.0, 0.5);
      geo.translate(0, 1.0, 0);
      break;
    case 'roof_slope':
      geo = makeRoofSlopeGeo();
      break;
    case 'roof_corner_out':
      geo = makeRoofCornerOutGeo();
      break;
    case 'roof_corner_in':
      geo = makeRoofCornerInGeo();
      break;
    case 'roof_ridge':
      geo = makeRoofRidgeGeo();
      break;
    case 'road_straight':
    case 'road_turn':
    case 'road_t':
    case 'road_cross':
    case 'road_crosswalk':
    case 'road_parking':
    case 'carwash_drain':
      // Standardized road slab: strictly 2.0 x 0.15 x 2.0, base at y = 0
      geo = new THREE.BoxGeometry(2.0, 0.15, 2.0);
      geo.translate(0, 0.075, 0);
      break;
    case 'sidewalk_straight': {
      // Standardized straight sidewalk: strictly 1.0 wide x 0.25 tall x 2.0 long, base at y = 0
      geo = new THREE.BoxGeometry(1.0, 0.25, 2.0);
      const uv = geo.attributes.uv;
      const norm = geo.attributes.normal;
      for (let i = 0; i < uv.count; i++) {
        if (Math.abs(norm.getY(i)) > 0.5) {
          uv.setY(i, uv.getY(i) * 2.0);
        } else if (Math.abs(norm.getX(i)) > 0.5) {
          uv.setX(i, uv.getX(i) * 2.0);
        }
      }
      uv.needsUpdate = true;
      geo.translate(0, 0.125, 0);
      break;
    }
    case 'sidewalk_corner':
      // Standardized corner sidewalk: strictly 1.0 x 0.25 x 1.0, base at y = 0
      geo = new THREE.BoxGeometry(1.0, 0.25, 1.0);
      geo.translate(0, 0.125, 0);
      break;
    case 'support_skirt':
      // Downward-extruding unit support plinth (y in [-1, 0]) bridging sloped terrain beneath elevated foundations/roads
      geo = new THREE.BoxGeometry(1.0, 1.0, 1.0);
      geo.translate(0, -0.5, 0);
      break;
    default:
      geo = new THREE.BoxGeometry(1.0, 1.0, 1.0);
      geo.translate(0, 0.5, 0);
  }
  geo.computeBoundingBox();
  _instancedGeoCache.set(id, geo);
  return geo;
}

/**
 * Returns shared material for an InstancedMesh modular block batch.
 */
export function getInstancedMaterial(id, variant = 'default') {
  if (id === 'support_skirt') {
    if (variant && variant !== 'default' && variant !== 'road') {
      const matDef = getStructureMaterial(variant);
      if (!matDef.isGlass) {
        return getSharedToonMaterial(`skirt_${matDef.id}`, {
          textureType: matDef.textureType,
          color: matDef.color
        });
      }
    }
    return getSharedToonMaterial('skirt_concrete', {
      textureType: 'concrete',
      color: 0x9aa3ad
    });
  }
  if (id.startsWith('brick_') || id === 'foundation_2x2' || id === 'pillar_05x2') {
    const matDef = getStructureMaterial(variant);
    return getSharedToonMaterial(`struct_${matDef.id}`, {
      textureType: matDef.textureType,
      color: matDef.color,
      isGlass: Boolean(matDef.isGlass),
      opacity: matDef.opacity
    });
  }
  if (id.startsWith('roof_')) {
    const roofDef = getRoofMaterial(variant);
    return getSharedToonMaterial(`roof_${roofDef.id}`, {
      textureType: roofDef.textureType,
      color: roofDef.color
    });
  }
  if (id === 'road_straight' || id === 'road_turn' || id === 'road_t' || id === 'road_cross' || id === 'road_crosswalk' || id === 'road_parking') {
    return getSharedToonMaterial(`road_${id}`, {
      textureType: id,
      color: 0xffffff
    });
  }
  if (id === 'sidewalk_straight' || id === 'sidewalk_corner') {
    return getSharedToonMaterial('road_sidewalk', {
      textureType: 'sidewalk',
      color: 0xe6e8eb
    });
  }
  if (id === 'carwash_drain') {
    return getSharedToonMaterial('carwash_drain', {
      textureType: 'steel',
      color: 0x7b8896
    });
  }
  return getSharedToonMaterial('default_stone', { textureType: 'stone', color: 0xbac0c8 });
}

// Shared helper materials for handcrafted 3D models
function mats() {
  return {
    wood: getSharedToonMaterial('m_wood', { textureType: 'wood', color: 0xc2864f }),
    darkWood: getSharedToonMaterial('m_darkWood', { textureType: 'darkWood', color: 0x674124 }),
    oak: getSharedToonMaterial('m_oak', { textureType: 'wood', color: 0x9e6939 }),
    stone: getSharedToonMaterial('m_stone', { textureType: 'stone', color: 0xa4aab3 }),
    brick: getSharedToonMaterial('m_brick', { textureType: 'brick', color: 0xe3b4a8 }),
    plaster: getSharedToonMaterial('m_plaster', { textureType: 'plasterTimber', color: 0xf7efe0 }),
    roof: getSharedToonMaterial('m_roof', { textureType: 'roofTile', color: 0xc25b40 }),
    slate: getSharedToonMaterial('m_slate', { textureType: 'slate', color: 0x526072 }),
    brass: getSharedToonMaterial('m_brass', { textureType: 'brass', color: 0xe6b85c }),
    steel: getSharedToonMaterial('m_steel', { textureType: 'steel', color: 0xadb9c7 }),
    iron: getSharedToonMaterial('m_iron', { color: 0x3b4048 }),
    porcelain: getSharedToonMaterial('m_porcelain', { color: 0xf4f6f8 }),
    cream: getSharedToonMaterial('m_cream', { color: 0xf2e8d5 }),
    redFabric: getSharedToonMaterial('m_redFab', { color: 0xc84b44 }),
    blueFabric: getSharedToonMaterial('m_blueFab', { color: 0x3b78a8 }),
    greenFabric: getSharedToonMaterial('m_greenFab', { color: 0x3f8463 }),
    leather: getSharedToonMaterial('m_leather', { color: 0x7c3e26 }),
    gold: getSharedToonMaterial('m_gold', { color: 0xf5c84c }),
    glass: getSharedToonMaterial('m_glass', { textureType: 'glass', color: 0xa5e9fb, isGlass: true, opacity: 0.45 }),
    water: getSharedToonMaterial('m_water', { color: 0x38bdf8, isGlass: true, opacity: 0.65 }),
    brushBlue: getSharedToonMaterial('m_brushBlue', { color: 0x2596e8 }),
    bread: getSharedToonMaterial('m_bread', { color: 0xdca048 }),
    meat: getSharedToonMaterial('m_meat', { color: 0xd95757 }),
    warmGlow: new THREE.MeshBasicMaterial({ color: 0xffdf80 }),
    fireGlow: new THREE.MeshBasicMaterial({ color: 0xff7b29 })
  };
}

function addBox(parent, w, h, d, x, y, z, mat, cast = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addCyl(parent, rt, rb, h, seg, x, y, z, mat, cast = true) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/**
 * Builds a complete, recognizable cel-shaded 3D model for any catalog item
 * (used for non-instanced objects AND for holographic previews of all items!).
 */
export function createBuildingMesh(typeId, variant = 'default') {
  const group = new THREE.Group();
  const M = mats();

  // Instanced primitive preview builder
  if (
    typeId.startsWith('brick_') ||
    typeId === 'foundation_2x2' ||
    typeId === 'pillar_05x2' ||
    typeId.startsWith('roof_') ||
    typeId.startsWith('road_') ||
    typeId.startsWith('sidewalk_') ||
    typeId === 'carwash_drain'
  ) {
    const mesh = new THREE.Mesh(getInstancedGeometry(typeId), getInstancedMaterial(typeId, variant));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    outlineGroup(group, 22);
    return group;
  }

  switch (typeId) {
    // =====================================================
    // TOITURES, ACCÈS & OUVERTURES (NON-INSTANCED)
    // =====================================================
    case 'stairs_1x1': {
      // 4 crisp steps ascending from front (+Z) toward back (-Z), strictly 1.0 x 1.0 x 1.0
      for (let i = 0; i < 4; i++) {
        const sh = (i + 1) * 0.25;
        const sz = 0.375 - i * 0.25;
        addBox(group, 1.0, sh, 0.25, 0, sh * 0.5, sz, M.wood);
      }
      // Subtle oak side stringers flush inside 1.0 x 1.0 footprint
      addBox(group, 0.06, 0.12, 1.0, -0.47, 0.16, 0, M.darkWood);
      addBox(group, 0.06, 0.12, 1.0, 0.47, 0.16, 0, M.darkWood);
      break;
    }

    case 'ladder': {
      addBox(group, 0.09, 2.2, 0.09, -0.32, 1.1, 0, M.darkWood);
      addBox(group, 0.09, 2.2, 0.09, 0.32, 1.1, 0, M.darkWood);
      for (let i = 0; i < 6; i++) {
        addBox(group, 0.62, 0.07, 0.07, 0, 0.25 + i * 0.34, 0, M.wood);
      }
      break;
    }

    case 'door_1x2': {
      const frameMat = variant === 'armored' ? M.steel : M.darkWood;
      // Outer door frame
      addBox(group, 0.12, 2.0, 0.24, -0.44, 1.0, 0, frameMat);
      addBox(group, 0.12, 2.0, 0.24, 0.44, 1.0, 0, frameMat);
      addBox(group, 1.0, 0.14, 0.24, 0, 1.93, 0, frameMat);

      // Pivoting door leaf (hinged on left x = -0.38)
      const pivot = new THREE.Group();
      pivot.position.set(-0.38, 0, 0);
      group.add(pivot);
      group.userData.doorPivot = pivot;
      group.userData.doorOpen = false;
      group.userData.doorAngle = 0;

      if (variant === 'glass') {
        addBox(pivot, 0.76, 0.26, 0.08, 0.38, 0.13, 0, M.steel);
        addBox(pivot, 0.76, 0.14, 0.08, 0.38, 1.8, 0, M.steel);
        addBox(pivot, 0.09, 1.86, 0.08, 0.045, 0.93, 0, M.steel);
        addBox(pivot, 0.09, 1.86, 0.08, 0.715, 0.93, 0, M.steel);
        const pane = addBox(pivot, 0.58, 1.46, 0.04, 0.38, 0.98, 0, M.glass, false);
        pane.userData.noOutline = true;
        addBox(pivot, 0.05, 0.28, 0.14, 0.66, 0.95, 0, M.brass);
      } else if (variant === 'armored') {
        addBox(pivot, 0.76, 1.86, 0.11, 0.38, 0.93, 0, M.steel);
        addBox(pivot, 0.62, 0.12, 0.13, 0.38, 0.42, 0, M.iron);
        addBox(pivot, 0.62, 0.12, 0.13, 0.38, 1.48, 0, M.iron);
        addCyl(pivot, 0.08, 0.08, 0.14, 8, 0.62, 0.96, 0, M.brass).rotation.x = Math.PI / 2;
      } else {
        // Medieval oak plank door with brass handle & iron bands
        addBox(pivot, 0.76, 1.86, 0.1, 0.38, 0.93, 0, M.wood);
        addBox(pivot, 0.72, 0.09, 0.12, 0.38, 0.45, 0, M.iron);
        addBox(pivot, 0.72, 0.09, 0.12, 0.38, 1.45, 0, M.iron);
        addBox(pivot, 0.08, 0.14, 0.18, 0.65, 0.92, 0, M.brass);
      }
      break;
    }

    case 'window_1x1':
    case 'window_2x1': {
      const w = typeId === 'window_2x1' ? 2.0 : 1.0;
      const frameMat = variant === 'metal' ? M.steel : M.darkWood;
      addBox(group, w, 0.12, 0.24, 0, 0.06, 0, frameMat); // Sill
      addBox(group, w, 0.1, 0.2, 0, 0.95, 0, frameMat);
      addBox(group, 0.1, 1.0, 0.2, -w * 0.5 + 0.05, 0.5, 0, frameMat);
      addBox(group, 0.1, 1.0, 0.2, w * 0.5 - 0.05, 0.5, 0, frameMat);
      // Mullion crossbars
      addBox(group, 0.06, 0.85, 0.08, 0, 0.5, 0, frameMat);
      addBox(group, w - 0.16, 0.06, 0.08, 0, 0.5, 0, frameMat);
      const glass = addBox(group, w - 0.18, 0.8, 0.04, 0, 0.5, 0, M.glass, false);
      glass.userData.noOutline = true;
      break;
    }

    // =====================================================
    // VOIRIE : FEU TRICOLORE, PANNEAUX & LAMPADAIRE
    // =====================================================
    case 'traffic_light': {
      addCyl(group, 0.16, 0.22, 0.24, 8, 0, 0.12, 0, M.stone);
      addCyl(group, 0.08, 0.09, 3.1, 7, 0, 1.72, 0, M.iron);
      addBox(group, 0.42, 1.12, 0.36, 0, 3.05, 0.12, M.iron);
      // 3 Visors & Emissive Lenses (animated in BuildingSystem)
      const makeLens = (y, col) => {
        const mat = new THREE.MeshBasicMaterial({ color: col });
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), mat);
        lens.rotation.x = Math.PI / 2;
        lens.position.set(0, y, 0.31);
        lens.userData.noOutline = true;
        group.add(lens);
        addBox(group, 0.28, 0.05, 0.16, 0, y + 0.12, 0.35, M.iron, false);
        return lens;
      };
      group.userData.redLens = makeLens(3.38, 0x451212);
      group.userData.yellowLens = makeLens(3.05, 0x4a3408);
      group.userData.greenLens = makeLens(2.72, 0x22c55e);
      break;
    }

    case 'sign_stop':
    case 'sign_speed':
    case 'sign_crosswalk':
    case 'sign_parking': {
      addCyl(group, 0.14, 0.18, 0.18, 8, 0, 0.09, 0, M.stone);
      addCyl(group, 0.055, 0.06, 2.0, 6, 0, 1.15, 0, M.steel);
      const signMat = getSharedToonMaterial(`m_${typeId}`, { textureType: typeId, color: 0xffffff });
      if (typeId === 'sign_stop') {
        const plate = addCyl(group, 0.44, 0.44, 0.06, 8, 0, 2.08, 0.05, signMat);
        plate.rotation.x = Math.PI / 2;
      } else if (typeId === 'sign_speed') {
        const plate = addCyl(group, 0.42, 0.42, 0.06, 16, 0, 2.08, 0.05, signMat);
        plate.rotation.x = Math.PI / 2;
      } else {
        addBox(group, 0.72, 0.72, 0.06, 0, 2.08, 0.05, signMat);
      }
      break;
    }

    case 'lamp': {
      addCyl(group, 0.22, 0.32, 0.38, 8, 0, 0.19, 0, M.iron);
      addCyl(group, 0.075, 0.1, 3.05, 7, 0, 1.85, 0, M.iron);
      addBox(group, 0.72, 0.09, 0.09, 0.3, 3.34, 0, M.brass);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.22, 6), M.brass);
      cap.position.set(0.62, 3.26, 0);
      group.add(cap);
      const glass = addBox(group, 0.32, 0.44, 0.32, 0.62, 2.94, 0, M.warmGlow, false);
      glass.userData.noOutline = true;
      const light = new THREE.PointLight(0xffd782, 0.8, 15, 1.5);
      light.position.set(0.62, 2.82, 0);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    // =====================================================
    // ONGLET 4 : 20 MEUBLES DE MAISON
    // =====================================================
    case 'bed_single': {
      addBox(group, 0.98, 0.34, 1.96, 0, 0.22, 0, M.wood);
      addBox(group, 0.98, 0.82, 0.12, 0, 0.41, -0.92, M.darkWood); // Headboard
      addBox(group, 0.98, 0.52, 0.1, 0, 0.26, 0.93, M.darkWood); // Footboard
      addBox(group, 0.88, 0.22, 1.74, 0, 0.48, 0, M.cream); // Mattress
      addBox(group, 0.9, 0.24, 1.24, 0, 0.5, 0.22, M.blueFabric); // Blanket
      addBox(group, 0.66, 0.14, 0.38, 0, 0.62, -0.62, M.porcelain); // Pillow
      break;
    }

    case 'bed_double': {
      addBox(group, 1.76, 0.36, 2.06, 0, 0.23, 0, M.wood);
      addBox(group, 1.82, 0.96, 0.14, 0, 0.48, -0.96, M.darkWood);
      addBox(group, 1.8, 0.54, 0.12, 0, 0.27, 0.97, M.darkWood);
      addBox(group, 1.66, 0.24, 1.84, 0, 0.5, 0, M.cream);
      addBox(group, 1.68, 0.26, 1.3, 0, 0.52, 0.24, M.redFabric);
      addBox(group, 0.66, 0.15, 0.38, -0.4, 0.66, -0.64, M.porcelain);
      addBox(group, 0.66, 0.15, 0.38, 0.4, 0.66, -0.64, M.porcelain);
      break;
    }

    case 'dining_table': {
      addBox(group, 1.96, 0.12, 1.06, 0, 0.78, 0, M.wood);
      for (const lx of [-0.84, 0.84]) {
        for (const lz of [-0.42, 0.42]) {
          addBox(group, 0.12, 0.74, 0.12, lx, 0.37, lz, M.darkWood);
        }
      }
      break;
    }

    case 'wood_chair': {
      addBox(group, 0.54, 0.08, 0.54, 0, 0.48, 0, M.wood);
      addBox(group, 0.54, 0.52, 0.08, 0, 0.76, -0.23, M.darkWood);
      for (const lx of [-0.21, 0.21]) {
        for (const lz of [-0.21, 0.21]) {
          addBox(group, 0.08, 0.48, 0.08, lx, 0.24, lz, M.darkWood);
        }
      }
      break;
    }

    case 'armchair': {
      addBox(group, 0.88, 0.34, 0.86, 0, 0.26, 0, M.greenFabric);
      addBox(group, 0.88, 0.56, 0.2, 0, 0.68, -0.33, M.greenFabric);
      addBox(group, 0.18, 0.36, 0.84, -0.38, 0.52, 0, M.greenFabric);
      addBox(group, 0.18, 0.36, 0.84, 0.38, 0.52, 0, M.greenFabric);
      for (const lx of [-0.36, 0.36]) {
        for (const lz of [-0.34, 0.34]) {
          addBox(group, 0.1, 0.12, 0.1, lx, 0.06, lz, M.darkWood);
        }
      }
      break;
    }

    case 'sofa_2': {
      addBox(group, 1.84, 0.34, 0.88, 0, 0.26, 0, M.blueFabric);
      addBox(group, 1.84, 0.58, 0.22, 0, 0.68, -0.33, M.blueFabric);
      addBox(group, 0.2, 0.4, 0.86, -0.84, 0.52, 0, M.blueFabric);
      addBox(group, 0.2, 0.4, 0.86, 0.84, 0.52, 0, M.blueFabric);
      for (const lx of [-0.82, 0.82]) {
        for (const lz of [-0.34, 0.34]) {
          addBox(group, 0.1, 0.1, 0.1, lx, 0.05, lz, M.darkWood);
        }
      }
      // 2 seat cushions
      addBox(group, 0.7, 0.14, 0.66, -0.38, 0.46, 0.08, M.cream);
      addBox(group, 0.7, 0.14, 0.66, 0.38, 0.46, 0.08, M.cream);
      break;
    }

    case 'coffee_table': {
      addBox(group, 1.18, 0.09, 0.72, 0, 0.455, 0, M.wood);
      addBox(group, 1.0, 0.06, 0.56, 0, 0.18, 0, M.darkWood);
      for (const lx of [-0.5, 0.5]) {
        for (const lz of [-0.28, 0.28]) {
          addBox(group, 0.09, 0.42, 0.09, lx, 0.21, lz, M.darkWood);
        }
      }
      break;
    }

    case 'wardrobe': {
      addBox(group, 1.36, 2.02, 0.66, 0, 1.01, 0, M.darkWood);
      addBox(group, 1.44, 0.12, 0.74, 0, 2.06, 0, M.wood);
      addBox(group, 0.6, 1.74, 0.06, -0.33, 1.0, 0.34, M.wood);
      addBox(group, 0.6, 1.74, 0.06, 0.33, 1.0, 0.34, M.wood);
      addBox(group, 0.05, 0.2, 0.08, -0.09, 1.06, 0.38, M.brass);
      addBox(group, 0.05, 0.2, 0.08, 0.09, 1.06, 0.38, M.brass);
      break;
    }

    case 'dresser': {
      addBox(group, 1.08, 0.9, 0.56, 0, 0.45, 0, M.wood);
      addBox(group, 1.14, 0.08, 0.62, 0, 0.92, 0, M.darkWood);
      for (let i = 0; i < 3; i++) {
        const y = 0.2 + i * 0.26;
        addBox(group, 0.94, 0.21, 0.06, 0, y, 0.29, M.darkWood);
        addBox(group, 0.16, 0.05, 0.08, 0, y, 0.33, M.brass);
      }
      break;
    }

    case 'bookshelf': {
      addBox(group, 1.28, 1.96, 0.48, 0, 0.98, 0, M.darkWood);
      const bookCols = [M.redFabric, M.blueFabric, M.greenFabric, M.gold, M.leather];
      for (let row = 0; row < 4; row++) {
        const sy = 0.26 + row * 0.44;
        addBox(group, 1.14, 0.06, 0.44, 0, sy - 0.08, 0.03, M.wood);
        for (let b = 0; b < 6; b++) {
          const bh = 0.26 + ((row + b) % 3) * 0.04;
          addBox(group, 0.14, bh, 0.32, -0.45 + b * 0.18, sy + bh * 0.5 - 0.05, 0.08, bookCols[(row * 2 + b) % bookCols.length]);
        }
      }
      break;
    }

    case 'study_desk': {
      addBox(group, 1.38, 0.1, 0.72, 0, 0.79, 0, M.wood);
      addBox(group, 0.42, 0.74, 0.66, 0.44, 0.37, 0, M.darkWood);
      addBox(group, 0.1, 0.74, 0.66, -0.6, 0.37, 0, M.darkWood);
      // Open notebook + brass study lamp
      addBox(group, 0.38, 0.04, 0.28, -0.1, 0.86, 0.06, M.porcelain);
      addCyl(group, 0.09, 0.12, 0.06, 8, -0.48, 0.87, -0.18, M.brass);
      addCyl(group, 0.03, 0.03, 0.34, 6, -0.48, 1.05, -0.18, M.brass);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.18, 8), M.warmGlow);
      shade.position.set(-0.44, 1.21, -0.14);
      shade.userData.noOutline = true;
      group.add(shade);
      const light = new THREE.PointLight(0xffe096, 1.1, 8, 1.6);
      light.position.set(-0.44, 1.13, -0.1);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    case 'wall_shelf': {
      addBox(group, 1.18, 0.09, 0.34, 0, 0.12, 0, M.wood);
      addBox(group, 0.08, 0.22, 0.28, -0.46, 0, -0.02, M.iron);
      addBox(group, 0.08, 0.22, 0.28, 0.46, 0, -0.02, M.iron);
      // Decorative books & ether potion bottle
      addBox(group, 0.12, 0.26, 0.22, -0.32, 0.29, 0, M.redFabric);
      addBox(group, 0.12, 0.22, 0.22, -0.18, 0.27, 0, M.blueFabric);
      addCyl(group, 0.07, 0.09, 0.24, 8, 0.28, 0.28, 0, M.water);
      break;
    }

    case 'stove': {
      addBox(group, 0.96, 0.88, 0.82, 0, 0.44, 0, M.iron);
      addBox(group, 1.0, 0.08, 0.86, 0, 0.91, 0, M.steel);
      // Oven door + glowing hearth window
      addBox(group, 0.72, 0.46, 0.06, 0, 0.36, 0.42, M.steel);
      const ember = addBox(group, 0.5, 0.24, 0.08, 0, 0.36, 0.43, M.fireGlow, false);
      ember.userData.noOutline = true;
      group.userData.flameMesh = ember;
      // 4 stove burners
      for (const bx of [-0.24, 0.24]) {
        for (const bz of [-0.18, 0.18]) {
          addCyl(group, 0.14, 0.14, 0.04, 10, bx, 0.96, bz, M.iron);
        }
      }
      addCyl(group, 0.09, 0.09, 0.6, 8, 0.32, 1.24, -0.26, M.iron);
      break;
    }

    case 'kitchen_sink': {
      addBox(group, 1.06, 0.86, 0.72, 0, 0.43, 0, M.wood);
      addBox(group, 1.1, 0.08, 0.76, 0, 0.88, 0, M.porcelain);
      addBox(group, 0.68, 0.12, 0.48, 0, 0.87, 0.04, M.steel);
      // Faucet spout
      addCyl(group, 0.035, 0.04, 0.32, 6, 0, 1.06, -0.24, M.brass);
      addBox(group, 0.06, 0.06, 0.22, 0, 1.2, -0.14, M.brass);
      break;
    }

    case 'fridge': {
      addBox(group, 0.9, 1.9, 0.8, 0, 0.95, 0, M.porcelain);
      addBox(group, 0.84, 0.54, 0.06, 0, 1.56, 0.41, M.cream);
      addBox(group, 0.84, 1.18, 0.06, 0, 0.64, 0.41, M.cream);
      addBox(group, 0.06, 0.34, 0.1, -0.32, 1.54, 0.46, M.steel);
      addBox(group, 0.06, 0.42, 0.1, -0.32, 0.92, 0.46, M.steel);
      break;
    }

    case 'kitchen_island': {
      addBox(group, 1.74, 0.86, 0.94, 0, 0.43, 0, M.darkWood);
      addBox(group, 1.84, 0.1, 1.02, 0, 0.91, 0, M.stone);
      // Cutting board & bread loaf
      addBox(group, 0.52, 0.05, 0.36, -0.35, 0.98, 0.05, M.wood);
      addBox(group, 0.3, 0.14, 0.18, 0.35, 1.03, -0.08, M.bread);
      break;
    }

    case 'bathtub': {
      addBox(group, 1.74, 0.66, 0.9, 0, 0.38, 0, M.porcelain);
      const water = addBox(group, 1.52, 0.1, 0.68, 0, 0.64, 0, M.water, false);
      water.userData.noOutline = true;
      // Brass claw feet & faucet
      for (const lx of [-0.72, 0.72]) {
        for (const lz of [-0.34, 0.34]) {
          addCyl(group, 0.07, 0.09, 0.12, 6, lx, 0.06, lz, M.brass);
        }
      }
      addCyl(group, 0.04, 0.045, 0.32, 6, -0.82, 0.82, 0, M.brass);
      addBox(group, 0.22, 0.06, 0.08, -0.72, 0.95, 0, M.brass);
      break;
    }

    case 'bathroom_sink': {
      addBox(group, 0.9, 0.82, 0.54, 0, 0.41, 0, M.wood);
      addBox(group, 0.94, 0.1, 0.58, 0, 0.86, 0, M.porcelain);
      addCyl(group, 0.03, 0.03, 0.2, 6, 0, 0.98, -0.18, M.steel);
      // Framed mirror mounted above sink
      addBox(group, 0.82, 0.78, 0.08, 0, 1.52, -0.22, M.darkWood);
      const mirror = addBox(group, 0.68, 0.64, 0.09, 0, 1.52, -0.2, M.glass, false);
      mirror.userData.noOutline = true;
      break;
    }

    case 'toilet': {
      addCyl(group, 0.24, 0.18, 0.42, 8, 0, 0.21, 0.08, M.porcelain);
      addBox(group, 0.48, 0.1, 0.52, 0, 0.46, 0.08, M.porcelain);
      addBox(group, 0.48, 0.54, 0.24, 0, 0.68, -0.22, M.porcelain);
      addBox(group, 0.1, 0.04, 0.08, 0.24, 0.88, -0.22, M.steel);
      break;
    }

    case 'fireplace': {
      addBox(group, 1.8, 0.22, 0.96, 0, 0.11, 0, M.stone); // Hearth base
      addBox(group, 0.42, 1.25, 0.82, -0.66, 0.84, -0.05, M.stone);
      addBox(group, 0.42, 1.25, 0.82, 0.66, 0.84, -0.05, M.stone);
      addBox(group, 1.0, 1.25, 0.22, 0, 0.84, -0.35, M.brick);
      addBox(group, 1.9, 0.18, 0.94, 0, 1.54, -0.04, M.darkWood); // Mantlepiece
      addBox(group, 1.1, 1.0, 0.7, 0, 2.1, -0.12, M.stone); // Chimney breast
      // Logs + animated flame + warm light
      addCyl(group, 0.08, 0.08, 0.65, 6, 0, 0.28, 0.02, M.darkWood).rotation.z = Math.PI / 2;
      const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), M.fireGlow);
      flame.scale.set(0.85, 1.35, 0.85);
      flame.position.set(0, 0.56, 0.04);
      flame.userData.noOutline = true;
      group.add(flame);
      group.userData.flameMesh = flame;
      const light = new THREE.PointLight(0xff8a30, 2.4, 13, 1.6);
      light.position.set(0, 0.78, 0.35);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    // =====================================================
    // ONGLET 5 : COMMERCES & SERVICES (RP)
    // =====================================================
    // --- BOUCHER ---
    case 'butcher_counter': {
      addBox(group, 2.16, 0.76, 0.92, 0, 0.38, 0, M.porcelain);
      addBox(group, 2.18, 0.1, 0.94, 0, 0.78, 0, M.redFabric);
      // Chilled glass display showcase
      const showcase = addBox(group, 2.08, 0.44, 0.74, 0, 1.03, 0.04, M.glass, false);
      showcase.userData.noOutline = true;
      addBox(group, 2.12, 0.06, 0.78, 0, 1.25, 0.04, M.steel);
      // Displayed meat cuts & sausages inside vitrine
      addBox(group, 0.44, 0.14, 0.34, -0.62, 0.9, 0.06, M.meat);
      addBox(group, 0.4, 0.16, 0.32, 0, 0.91, 0.06, M.meat);
      addBox(group, 0.44, 0.12, 0.32, 0.62, 0.89, 0.06, M.redFabric);
      addBox(group, 0.18, 0.08, 0.18, 0.18, 0.92, 0.08, M.cream); // Marbling
      break;
    }

    case 'butcher_block': {
      addBox(group, 0.92, 0.36, 0.78, 0, 0.74, 0, M.wood);
      for (const lx of [-0.36, 0.36]) {
        for (const lz of [-0.28, 0.28]) {
          addBox(group, 0.12, 0.6, 0.12, lx, 0.3, lz, M.darkWood);
        }
      }
      // Steel cleaver embedded in block!
      const blade = addBox(group, 0.04, 0.28, 0.36, 0.08, 1.04, 0, M.steel);
      blade.rotation.x = -0.25;
      const grip = addBox(group, 0.06, 0.08, 0.22, 0.08, 1.15, 0.24, M.darkWood);
      grip.rotation.x = -0.25;
      break;
    }

    case 'butcher_rack': {
      addBox(group, 1.46, 0.1, 0.1, 0, 0.34, 0, M.steel);
      for (const hx of [-0.5, 0, 0.5]) {
        addBox(group, 0.05, 0.2, 0.05, hx, 0.2, 0.04, M.iron);
        addCyl(group, 0.12, 0.1, 0.36, 7, hx, -0.08, 0.04, M.meat);
      }
      break;
    }

    // --- BOULANGER ---
    case 'bakery_oven': {
      addBox(group, 2.1, 0.95, 1.7, 0, 0.475, 0, M.stone);
      // Domed brick baking chamber
      addBox(group, 1.85, 0.95, 1.5, 0, 1.4, -0.05, M.brick);
      addCyl(group, 0.26, 0.3, 0.9, 8, 0, 2.25, -0.2, M.brick);
      // Glowing arched hearth mouth
      const fire = addBox(group, 0.9, 0.58, 0.14, 0, 1.25, 0.71, M.fireGlow, false);
      fire.userData.noOutline = true;
      group.userData.flameMesh = fire;
      // Baker's peel & golden loaf resting on stone ledge
      addBox(group, 0.38, 0.16, 0.22, -0.58, 1.04, 0.72, M.bread);
      const light = new THREE.PointLight(0xff842b, 2.2, 11, 1.6);
      light.position.set(0, 1.32, 1.1);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    case 'bakery_display': {
      addBox(group, 1.76, 1.85, 0.64, 0, 0.925, 0, M.wood);
      for (let r = 0; r < 3; r++) {
        const y = 0.45 + r * 0.48;
        addBox(group, 1.58, 0.07, 0.56, 0, y, 0.06, M.darkWood);
        // Golden baguettes & round sourdough loaves
        for (let b = -2; b <= 2; b++) {
          addCyl(group, 0.09, 0.09, 0.42, 7, b * 0.3, y + 0.14, 0.12, M.bread).rotation.x = 0.35;
        }
      }
      break;
    }

    case 'bakery_counter': {
      addBox(group, 1.96, 0.92, 0.86, 0, 0.46, 0, M.wood);
      addBox(group, 2.02, 0.08, 0.92, 0, 0.94, 0, M.cream);
      // Brass cash register + pastry glass dome
      addBox(group, 0.46, 0.32, 0.36, 0.52, 1.14, 0, M.brass);
      addBox(group, 0.96, 0.3, 0.62, -0.35, 1.13, 0.04, M.glass, false).userData.noOutline = true;
      addBox(group, 0.26, 0.12, 0.2, -0.55, 1.05, 0.06, M.bread);
      addBox(group, 0.26, 0.12, 0.2, -0.15, 1.05, 0.06, M.bread);
      break;
    }

    // --- MAIRIE ---
    case 'mayor_desk': {
      // Grand official oak desk + brass trim (centered cleanly in X/Z)
      addBox(group, 2.34, 0.86, 1.04, 0, 0.43, 0.28, M.darkWood);
      addBox(group, 2.44, 0.1, 1.14, 0, 0.9, 0.28, M.wood);
      addBox(group, 0.9, 0.46, 0.06, 0, 0.52, 0.82, M.brass); // Official front crest plate
      // Ledgers & brass inkwell
      addBox(group, 0.42, 0.09, 0.3, -0.55, 0.99, 0.28, M.redFabric);
      addBox(group, 0.38, 0.07, 0.28, -0.5, 1.06, 0.26, M.blueFabric);
      addCyl(group, 0.07, 0.09, 0.14, 8, 0.62, 1.02, 0.24, M.brass);
      // Official leather mayor armchair behind desk with grounded oak base
      addBox(group, 0.76, 0.42, 0.68, 0, 0.34, -0.54, M.leather);
      addBox(group, 0.76, 0.86, 0.18, 0, 0.82, -0.82, M.leather);
      addBox(group, 0.64, 0.14, 0.58, 0, 0.07, -0.54, M.darkWood);
      break;
    }

    case 'mayor_lectern': {
      addBox(group, 0.78, 0.14, 0.68, 0, 0.07, 0, M.darkWood);
      addBox(group, 0.54, 1.08, 0.44, 0, 0.66, 0, M.wood);
      const top = addBox(group, 0.86, 0.1, 0.64, 0, 1.24, 0.04, M.darkWood);
      top.rotation.x = 0.24;
      // Microphone gooseneck
      addCyl(group, 0.02, 0.02, 0.26, 6, 0.22, 1.38, -0.06, M.iron);
      addCyl(group, 0.045, 0.045, 0.09, 6, 0.22, 1.5, -0.08, M.steel);
      addBox(group, 0.28, 0.28, 0.06, 0, 0.92, 0.24, M.gold);
      break;
    }

    case 'mayor_board': {
      addBox(group, 0.14, 2.15, 0.14, -0.9, 1.075, 0, M.darkWood);
      addBox(group, 0.14, 2.15, 0.14, 0.9, 1.075, 0, M.darkWood);
      addBox(group, 1.88, 1.22, 0.12, 0, 1.48, 0, M.wood);
      addBox(group, 2.06, 0.16, 0.42, 0, 2.14, 0, M.roof);
      // Pinned municipal notices / guild quest parchments
      addBox(group, 0.42, 0.48, 0.05, -0.48, 1.55, 0.07, M.cream);
      addBox(group, 0.38, 0.42, 0.05, 0.04, 1.62, 0.07, M.porcelain);
      addBox(group, 0.42, 0.46, 0.05, 0.52, 1.44, 0.07, M.cream);
      addBox(group, 0.36, 0.32, 0.05, -0.05, 1.18, 0.07, M.gold);
      break;
    }

    case 'mayor_flag': {
      addCyl(group, 0.24, 0.32, 0.32, 8, 0, 0.16, 0, M.stone);
      addCyl(group, 0.06, 0.075, 3.9, 7, 0, 2.15, 0, M.steel);
      const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), M.gold);
      finial.position.set(0, 4.18, 0);
      group.add(finial);
      // Animated waving guild flag
      const flagPivot = new THREE.Group();
      flagPivot.position.set(0.05, 3.55, 0);
      addBox(flagPivot, 1.35, 0.82, 0.06, 0.68, 0, 0, M.blueFabric);
      addBox(flagPivot, 0.34, 0.34, 0.08, 0.65, 0, 0, M.gold);
      group.add(flagPivot);
      group.userData.flagPivot = flagPivot;
      break;
    }

    // --- STATION-SERVICE (ESSENCE) ---
    case 'gas_pump': {
      addBox(group, 0.92, 0.16, 0.78, 0, 0.08, 0, M.stone);
      addBox(group, 0.78, 1.72, 0.54, 0, 1.0, 0, M.redFabric);
      addBox(group, 0.84, 0.14, 0.6, 0, 1.9, 0, M.cream);
      // Glowing digital liters screen
      const screen = addBox(group, 0.56, 0.38, 0.06, 0, 1.44, 0.28, M.warmGlow, false);
      screen.userData.noOutline = true;
      // Nozzle & hose on side
      addBox(group, 0.12, 0.44, 0.14, 0.44, 1.24, 0.04, M.iron);
      addCyl(group, 0.04, 0.04, 0.76, 6, 0.46, 0.86, 0.04, M.iron);
      // Glowing retro top globe
      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), M.warmGlow);
      globe.position.set(0, 2.12, 0);
      globe.userData.noOutline = true;
      group.add(globe);
      break;
    }

    case 'gas_canopy': {
      // Heavy support pillars on left/right so vehicles drive freely underneath!
      addBox(group, 0.46, 3.6, 0.46, -1.8, 1.8, 0, M.steel);
      addBox(group, 0.46, 3.6, 0.46, 1.8, 1.8, 0, M.steel);
      addBox(group, 4.2, 0.54, 4.2, 0, 3.85, 0, M.porcelain);
      // Red & luminous glowing station fascia sign
      addBox(group, 4.28, 0.22, 4.28, 0, 3.92, 0, M.redFabric);
      const signStrip = addBox(group, 3.2, 0.22, 0.08, 0, 3.92, 2.15, M.warmGlow, false);
      signStrip.userData.noOutline = true;
      const light = new THREE.PointLight(0xfff1c9, 1.8, 16, 1.5);
      light.position.set(0, 3.45, 0);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    case 'gas_rack': {
      addBox(group, 1.52, 1.42, 0.66, 0, 0.71, 0, M.steel);
      // Oil cans (top shelf) + gas cylinders (bottom)
      for (let i = -1; i <= 1; i++) {
        addBox(group, 0.34, 0.4, 0.32, i * 0.44, 1.12, 0.06, i === 0 ? M.gold : M.redFabric);
        addCyl(group, 0.17, 0.17, 0.66, 8, i * 0.44, 0.4, 0.04, M.blueFabric);
      }
      break;
    }

    // --- STATION DE LAVAGE (CAR WASH) ---
    case 'carwash_arch': {
      // Wide drive-through portal (vehicles pass straight through center!)
      addBox(group, 0.5, 3.6, 1.6, -1.95, 1.8, 0, M.steel);
      addBox(group, 0.5, 3.6, 1.6, 1.95, 1.8, 0, M.steel);
      addBox(group, 4.4, 0.62, 1.8, 0, 3.55, 0, M.blueFabric);
      addBox(group, 3.4, 0.24, 0.08, 0, 3.56, 0.92, M.warmGlow, false).userData.noOutline = true;

      // 3 Rotating Blue Brush Rollers (left, right, overhead)!
      const rollers = [];
      for (const rx of [-1.22, 1.22]) {
        const r = addCyl(group, 0.42, 0.42, 2.55, 10, rx, 1.55, 0, M.brushBlue);
        r.userData.axis = 'y';
        rollers.push(r);
      }
      const topRoller = addCyl(group, 0.38, 0.38, 2.9, 10, 0, 2.86, 0, M.brushBlue);
      topRoller.rotation.z = Math.PI / 2;
      topRoller.userData.axis = 'x';
      rollers.push(topRoller);
      group.userData.rollers = rollers;
      break;
    }

    case 'carwash_station': {
      addBox(group, 0.84, 1.68, 0.64, 0, 0.84, 0, M.blueFabric);
      addBox(group, 0.54, 0.36, 0.06, 0, 1.32, 0.33, M.warmGlow, false).userData.noOutline = true;
      // High-pressure spray lance holstered on side
      addCyl(group, 0.04, 0.04, 1.05, 6, 0.48, 1.15, 0.04, M.steel);
      addBox(group, 0.12, 0.22, 0.14, 0.48, 0.9, 0.08, M.iron);
      break;
    }

    // =====================================================
    // STATIONS GUILDE PRÉSERVÉES (VOXELGUILD CORE)
    // =====================================================
    case 'forge': {
      addBox(group, 4.8, 0.5, 3.8, 0, 0.25, 0, M.stone);
      addBox(group, 2.5, 2.35, 3.2, -0.95, 1.65, 0, M.plaster);
      for (const pz of [-1.45, 1.45]) {
        addBox(group, 0.24, 2.35, 0.24, 2.0, 1.65, pz, M.darkWood);
      }
      addBox(group, 1.35, 1.65, 1.45, 1.0, 1.32, -0.85, M.stone);
      const fireBox = addBox(group, 0.75, 0.62, 0.2, 1.0, 1.25, -0.08, M.fireGlow, false);
      fireBox.userData.noOutline = true;
      group.userData.flameMesh = fireBox;
      addBox(group, 0.82, 2.8, 0.82, 1.0, 3.4, -0.95, M.stone);
      addCyl(group, 0.55, 0.45, 0.28, 6, 1.0, 4.92, -0.95, M.brass);

      const roofGeo = new THREE.ConeGeometry(3.85, 1.9, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, M.slate);
      roof.scale.set(1.08, 1.0, 0.88);
      roof.position.set(0.05, 3.7, 0);
      roof.castShadow = true;
      group.add(roof);

      addCyl(group, 0.28, 0.34, 0.62, 7, 1.35, 0.8, 0.85, M.darkWood);
      addBox(group, 0.65, 0.28, 0.32, 1.35, 1.22, 0.85, M.iron);
      addBox(group, 0.7, 0.72, 0.1, -0.95, 1.85, 1.62, M.warmGlow, false).userData.noOutline = true;
      const light = new THREE.PointLight(0xff8a3d, 2.2, 12, 1.6);
      light.position.set(1.1, 1.6, 0.4);
      group.add(light);
      group.userData.dynamicLight = light;
      break;
    }

    case 'house': {
      addBox(group, 4.9, 0.55, 4.4, 0, 0.275, 0, M.stone);
      addBox(group, 4.5, 2.65, 4.0, 0, 1.88, 0, M.plaster);
      addBox(group, 4.78, 0.22, 4.28, 0, 3.22, 0, M.darkWood);
      const roofShape = new THREE.Shape();
      roofShape.moveTo(-2.75, 0);
      roofShape.lineTo(0, 2.15);
      roofShape.lineTo(2.75, 0);
      roofShape.closePath();
      const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 4.6, bevelEnabled: false });
      roofGeo.translate(0, 0, -2.3);
      const roof = new THREE.Mesh(roofGeo, M.roof);
      roof.position.y = 3.25;
      roof.castShadow = true;
      group.add(roof);
      addBox(group, 0.7, 1.75, 0.7, 1.25, 4.65, -0.75, M.stone);
      addBox(group, 0.96, 1.72, 0.14, 0, 1.4, 2.04, M.darkWood);
      addBox(group, 1.35, 0.26, 0.65, 0, 0.13, 2.35, M.stone);
      for (const [wx, wy, wz, ry] of [
        [-1.35, 1.92, 2.04, 0],
        [1.35, 1.92, 2.04, 0],
        [-2.28, 1.92, 0, Math.PI / 2],
        [2.28, 1.92, 0, Math.PI / 2]
      ]) {
        const frame = addBox(group, 0.84, 0.84, 0.12, wx, wy, wz, M.darkWood);
        frame.rotation.y = ry;
        const glass = addBox(group, 0.66, 0.66, 0.15, wx, wy, wz, M.warmGlow, false);
        glass.rotation.y = ry;
        glass.userData.noOutline = true;
      }
      const houseLight = new THREE.PointLight(0xffd27d, 1.4, 11, 1.6);
      houseLight.position.set(0, 2.1, 2.9);
      group.add(houseLight);
      group.userData.dynamicLight = houseLight;
      break;
    }

    case 'workbench': {
      addBox(group, 1.95, 0.18, 1.05, 0, 0.96, 0, M.wood);
      addBox(group, 1.65, 0.1, 0.82, 0, 0.34, 0, M.darkWood);
      for (const lx of [-0.82, 0.82]) {
        for (const lz of [-0.4, 0.4]) {
          addBox(group, 0.14, 0.92, 0.14, lx, 0.46, lz, M.darkWood);
        }
      }
      addBox(group, 0.32, 0.24, 0.24, -0.75, 0.92, 0.56, M.brass);
      addBox(group, 0.55, 0.18, 0.32, 0.45, 1.14, -0.18, M.brass);
      break;
    }

    case 'anvil': {
      addCyl(group, 0.42, 0.48, 0.68, 8, 0, 0.34, 0, M.darkWood);
      addCyl(group, 0.46, 0.46, 0.1, 8, 0, 0.54, 0, M.iron);
      addBox(group, 0.68, 0.18, 0.42, 0, 0.77, 0, M.iron);
      addBox(group, 0.42, 0.22, 0.28, 0, 0.96, 0, M.iron);
      addBox(group, 0.95, 0.24, 0.38, 0, 1.16, 0, M.iron);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.45, 6), M.iron);
      horn.rotation.z = -Math.PI / 2;
      horn.position.set(0.65, 1.18, 0);
      group.add(horn);
      break;
    }

    case 'chest': {
      addBox(group, 1.42, 0.68, 0.92, 0, 0.34, 0, M.wood);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.42, 8, 1, false, 0, Math.PI), M.darkWood);
      lid.rotation.z = Math.PI / 2;
      lid.rotation.x = Math.PI / 2;
      lid.position.y = 0.68;
      lid.castShadow = true;
      group.add(lid);
      addBox(group, 0.12, 0.96, 0.98, -0.46, 0.5, 0, M.brass);
      addBox(group, 0.12, 0.96, 0.98, 0.46, 0.5, 0, M.brass);
      addBox(group, 0.24, 0.28, 0.12, 0, 0.64, 0.48, M.brass);
      break;
    }

    case 'bench': {
      addBox(group, 2.1, 0.14, 0.56, 0, 0.52, 0, M.wood);
      const back = addBox(group, 2.1, 0.46, 0.12, 0, 0.92, -0.25, M.wood);
      back.rotation.x = -0.14;
      for (const sx of [-0.82, 0.82]) {
        addBox(group, 0.14, 0.52, 0.52, sx, 0.26, 0, M.iron);
        addBox(group, 0.1, 0.65, 0.1, sx, 0.82, -0.24, M.iron);
      }
      break;
    }

    default:
      addBox(group, 1, 1, 1, 0, 0.5, 0, M.wood);
  }

  // Enforce exact Y = 0 bottom pivot on every handcrafted model (zero sinking or floating)
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3();
  const childBox = new THREE.Box3();
  group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    obj.geometry.computeBoundingBox();
    if (!obj.geometry.boundingBox) return;
    childBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
    bounds.union(childBox);
  });
  if (!bounds.isEmpty() && Math.abs(bounds.min.y) > 0.0005) {
    const dy = -bounds.min.y;
    for (const child of group.children) {
      child.position.y += dy;
    }
    group.updateMatrixWorld(true);
  }

  outlineGroup(group, 24);
  return group;
}
