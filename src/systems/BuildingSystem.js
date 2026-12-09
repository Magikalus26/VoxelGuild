import * as THREE from 'three';
import { getInkBacksideMaterial } from '../utils/ProceduralAssets.js';
import { getTerrainHeight, isInQuarryPit } from '../world/ChunkManager.js';
import {
  BUILD_TABS,
  BUILDING_CATALOG,
  getBuildingDef,
  getBuildingsByTab,
  getVariantOptions,
  getStructureMaterial
} from './BuildCatalog.js';
import {
  getInstancedGeometry,
  getInstancedMaterial,
  createBuildingMesh
} from './BuildModels.js';

export { BUILD_TABS, BUILDING_CATALOG, getBuildingDef, getBuildingsByTab, getVariantOptions };

/**
 * Checks whether an axis span is a modular grid dimension (multiple of 0.5, e.g. 0.5, 1.0, 2.0, 4.0)
 * vs. a thin non-grid thickness (e.g. door 0.35 or window 0.28).
 */
function isModularSpan(span) {
  return span >= 0.48 && Math.abs(span * 2 - Math.round(span * 2)) < 0.03;
}

/**
 * Aligns an object's center along one axis so its minimum edge sits on an exact
 * multiple of `step` from `anchorEdge` (eliminates half-unit parity offsets between
 * 1x1 bricks, 2x1 bricks, 2x2 foundations, 2x2 roads, and 1x2 sidewalks).
 * Thin non-modular dimensions (doors, windows) center cleanly on the anchor centerline.
 */
function snapAxisRelative(rawCenter, span, anchorCenter, anchorSpan, step) {
  if (step <= 0.25) {
    return anchorCenter + Math.round((rawCenter - anchorCenter) / step) * step;
  }
  if (!isModularSpan(span)) {
    return anchorCenter + Math.round((rawCenter - anchorCenter) / step) * step;
  }
  const anchorEdge = anchorCenter - anchorSpan * 0.5;
  const rawEdge = rawCenter - span * 0.5;
  const snappedEdge = anchorEdge + Math.round((rawEdge - anchorEdge) / step) * step;
  return snappedEdge + span * 0.5;
}

/**
 * Global parity-aligned lattice where 1x1 blocks center on integers (edges at k ± 0.5)
 * and 2-wide blocks (2x1, 2x2, roads) center on half-integers (edges at k ± 0.5).
 */
function snapAxisGlobal(rawCenter, span, step) {
  if (step <= 0.25) {
    return Math.round(rawCenter / step) * step;
  }
  if (!isModularSpan(span)) {
    return Math.round(rawCenter / step) * step;
  }
  const rawEdge = rawCenter - span * 0.5;
  const snappedEdge = -0.5 + Math.round((rawEdge + 0.5) / step) * step;
  return snappedEdge + span * 0.5;
}

function roundCoord(v) {
  return Math.round(v * 1000) / 1000;
}

const _WORLD_BOUNDS_SPHERE = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);

/**
 * GPU-friendly dynamic InstancedMesh batch manager.
 * Groups repeated modular blocks (bricks, foundations, slabs, pillars, roofs, roads,
 * sidewalks, and automatic slope-bridging skirts) by (blockId, materialVariant)
 * so players can build entire cities at 60 FPS on iPhone 16e.
 */
class InstancedBatchManager {
  constructor(parentGroup) {
    this.parentGroup = parentGroup;
    this.batches = new Map();
    this._dummy = new THREE.Object3D();
    this._zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  _getBatchKey(id, variant) {
    return `${id}:${variant || 'default'}`;
  }

  _createBatch(id, variant, initialCapacity = 64) {
    const key = this._getBatchKey(id, variant);
    const geo = getInstancedGeometry(id);
    const mat = getInstancedMaterial(id, variant);
    const isSkirt = id === 'support_skirt';
    const isGlass =
      !isSkirt &&
      (id.startsWith('brick_') || id === 'foundation_2x2' || id === 'pillar_05x2') &&
      getStructureMaterial(variant).isGlass;

    const mainMesh = new THREE.InstancedMesh(geo, mat, initialCapacity);
    mainMesh.castShadow = !isGlass && !isSkirt && !id.startsWith('road_') && id !== 'carwash_drain';
    mainMesh.receiveShadow = true;
    mainMesh.frustumCulled = false;
    // Wide boundingSphere ensures THREE.Raycaster never culls newly placed instances across streaming chunks
    mainMesh.boundingSphere = _WORLD_BOUNDS_SPHERE;
    if (isSkirt) {
      // Slope-bridging skirts are purely visual sub-bases and should never intercept face-snapping rays
      mainMesh.raycast = () => {};
    }

    let outlineMesh = null;
    if (!isGlass && !isSkirt) {
      outlineMesh = new THREE.InstancedMesh(geo, getInkBacksideMaterial(), initialCapacity);
      outlineMesh.castShadow = false;
      outlineMesh.receiveShadow = false;
      outlineMesh.frustumCulled = false;
      // Never intercept raycasting with inverted BackSide ink shells
      outlineMesh.raycast = () => {};
    }

    for (let i = 0; i < initialCapacity; i++) {
      mainMesh.setMatrixAt(i, this._zeroMat);
      if (outlineMesh) outlineMesh.setMatrixAt(i, this._zeroMat);
    }
    mainMesh.instanceMatrix.needsUpdate = true;
    if (outlineMesh) outlineMesh.instanceMatrix.needsUpdate = true;

    this.parentGroup.add(mainMesh);
    if (outlineMesh) this.parentGroup.add(outlineMesh);

    const batch = {
      key,
      id,
      variant,
      geo,
      mat,
      isGlass,
      isSkirt,
      capacity: initialCapacity,
      nextSlot: 0,
      freeSlots: [],
      mainMesh,
      outlineMesh,
      records: new Map()
    };
    mainMesh.userData.batch = batch;
    this.batches.set(key, batch);
    return batch;
  }

  _growBatch(batch) {
    const newCap = batch.capacity * 2;
    const newMain = new THREE.InstancedMesh(batch.geo, batch.mat, newCap);
    newMain.castShadow = batch.mainMesh.castShadow;
    newMain.receiveShadow = true;
    newMain.frustumCulled = false;
    newMain.boundingSphere = _WORLD_BOUNDS_SPHERE;
    newMain.userData.batch = batch;
    if (batch.isSkirt) {
      newMain.raycast = () => {};
    }

    let newOut = null;
    if (batch.outlineMesh) {
      newOut = new THREE.InstancedMesh(batch.geo, getInkBacksideMaterial(), newCap);
      newOut.frustumCulled = false;
      newOut.raycast = () => {};
    }

    const tmp = new THREE.Matrix4();
    for (let i = 0; i < newCap; i++) {
      if (i < batch.capacity) {
        batch.mainMesh.getMatrixAt(i, tmp);
        newMain.setMatrixAt(i, tmp);
        if (newOut && batch.outlineMesh) {
          batch.outlineMesh.getMatrixAt(i, tmp);
          newOut.setMatrixAt(i, tmp);
        }
      } else {
        newMain.setMatrixAt(i, this._zeroMat);
        if (newOut) newOut.setMatrixAt(i, this._zeroMat);
      }
    }
    newMain.instanceMatrix.needsUpdate = true;
    if (newOut) newOut.instanceMatrix.needsUpdate = true;

    this.parentGroup.remove(batch.mainMesh);
    batch.mainMesh.dispose();
    batch.mainMesh = newMain;
    this.parentGroup.add(newMain);

    if (batch.outlineMesh && newOut) {
      this.parentGroup.remove(batch.outlineMesh);
      batch.outlineMesh.dispose();
      batch.outlineMesh = newOut;
      this.parentGroup.add(newOut);
    }
    batch.capacity = newCap;
  }

  _allocSlot(batch) {
    if (batch.freeSlots.length > 0) {
      return batch.freeSlots.pop();
    }
    if (batch.nextSlot >= batch.capacity) {
      this._growBatch(batch);
    }
    return batch.nextSlot++;
  }

  add(record) {
    const key = this._getBatchKey(record.id, record.material);
    let batch = this.batches.get(key);
    if (!batch) {
      batch = this._createBatch(record.id, record.material, 64);
    }

    const slot = this._allocSlot(batch);
    record.batchKey = key;
    record.instanceSlot = slot;
    batch.records.set(slot, record);
    this._writeSlot(batch, slot, record);
  }

  _writeSlot(batch, slot, record) {
    this._dummy.position.set(record.x, record.y, record.z);
    this._dummy.rotation.set(0, record.rotY, 0);
    this._dummy.scale.set(1, 1, 1);
    this._dummy.updateMatrix();
    batch.mainMesh.setMatrixAt(slot, this._dummy.matrix);
    batch.mainMesh.instanceMatrix.needsUpdate = true;

    if (batch.outlineMesh) {
      const isFlat = record.sy <= 0.3;
      this._dummy.scale.set(isFlat ? 1.008 : 1.028, isFlat ? 1.06 : 1.028, isFlat ? 1.008 : 1.028);
      this._dummy.updateMatrix();
      batch.outlineMesh.setMatrixAt(slot, this._dummy.matrix);
      batch.outlineMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Attaches a downward-extending support skirt beneath an elevated foundation/road/sidewalk
   * so Y-locked tiles bridge sloped terrain seamlessly with zero floating gaps.
   */
  addSkirt(record, skirtHeight) {
    const variant = record.def.isFoundation ? record.material : 'road';
    const key = this._getBatchKey('support_skirt', variant);
    let batch = this.batches.get(key);
    if (!batch) {
      batch = this._createBatch('support_skirt', variant, 32);
    }
    const slot = this._allocSlot(batch);
    record.skirtBatchKey = key;
    record.skirtSlot = slot;

    this._dummy.position.set(record.x, record.y - 0.002, record.z);
    this._dummy.rotation.set(0, record.rotY, 0);
    this._dummy.scale.set(Math.max(0.1, record.sx - 0.02), skirtHeight, Math.max(0.1, record.sz - 0.02));
    this._dummy.updateMatrix();
    batch.mainMesh.setMatrixAt(slot, this._dummy.matrix);
    batch.mainMesh.instanceMatrix.needsUpdate = true;
  }

  removeSkirt(record) {
    if (!record.skirtBatchKey || record.skirtSlot == null) return;
    const batch = this.batches.get(record.skirtBatchKey);
    if (batch) {
      batch.mainMesh.setMatrixAt(record.skirtSlot, this._zeroMat);
      batch.mainMesh.instanceMatrix.needsUpdate = true;
      batch.freeSlots.push(record.skirtSlot);
    }
    record.skirtBatchKey = null;
    record.skirtSlot = null;
  }

  remove(record) {
    this.removeSkirt(record);
    if (!record.batchKey || record.instanceSlot == null) return;
    const batch = this.batches.get(record.batchKey);
    if (!batch) return;
    const slot = record.instanceSlot;
    batch.mainMesh.setMatrixAt(slot, this._zeroMat);
    batch.mainMesh.instanceMatrix.needsUpdate = true;
    if (batch.outlineMesh) {
      batch.outlineMesh.setMatrixAt(slot, this._zeroMat);
      batch.outlineMesh.instanceMatrix.needsUpdate = true;
    }
    batch.records.delete(slot);
    batch.freeSlots.push(slot);
    record.batchKey = null;
    record.instanceSlot = null;
  }

  clearAll() {
    for (const batch of this.batches.values()) {
      this.parentGroup.remove(batch.mainMesh);
      batch.mainMesh.dispose();
      if (batch.outlineMesh) {
        this.parentGroup.remove(batch.outlineMesh);
        batch.outlineMesh.dispose();
      }
    }
    this.batches.clear();
  }
}

export class BuildingSystem {
  constructor(scene) {
    this.scene = scene;
    this.placedGroup = new THREE.Group();
    this.placedGroup.name = 'PlacedBuildings';
    this.scene.add(this.placedGroup);

    this.instancedPool = new InstancedBatchManager(this.placedGroup);

    this.placed = [];
    this.nextUid = 1;

    // Modular Build Mode State
    this.active = false;
    this.subMode = 'place'; // 'place' | 'demolish' | 'pipette'
    this.activeTab = 'structure';
    this.selectedId = 'brick_1x1';
    this.selectedVariants = {
      structure: 'stone',
      roof: 'terracotta',
      door: 'wood',
      window: 'wood'
    };
    this.gridSnap = true;
    this.rotationY = 0;
    this.manualHeightOffset = 0; // Manual ±0.5 height fallback
    this.freeBuildMode = false;

    this.previewGroup = new THREE.Group();
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    this.previewMesh = null;
    this.previewValid = false;
    this.previewReason = '';
    this.previewPos = new THREE.Vector3();
    this.snapContact = null; // { cx, cy, cz, nx, ny, nz, w, h, label }
    this.aimedTarget = null;
    this._carWashCooldown = new Map();

    // Reusable raycast & math scratch objects (zero per-frame allocations)
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2(0, 0);
    this._tmpMat = new THREE.Matrix4();
    this._tmpMat2 = new THREE.Matrix4();
    this._tmpNormalMat = new THREE.Matrix3();
    this._tmpNormal = new THREE.Vector3();
    this._tmpCamFwd = new THREE.Vector3();
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
    this._zAxis = new THREE.Vector3(0, 0, 1);

    this._buildHologramGridAndArrow();
    this._buildSnapContactFrame();
    this._buildTargetHighlightBox();
    this._setPreviewModel(this.selectedId, this.getCurrentVariant());
    this.spawnStarterCampFurniture();
  }

  get demolishMode() {
    return this.subMode === 'demolish';
  }

  get pipetteMode() {
    return this.subMode === 'pipette';
  }

  get demolishTarget() {
    return this.subMode === 'demolish' ? this.aimedTarget : null;
  }

  /**
   * Preserves cozy starter Workbench & Lampadaire at Base Camp so players can craft right away.
   */
  spawnStarterCampFurniture() {
    if (this.placed.length > 0) return;
    this._instantiateBuilding('workbench', 4.5, getTerrainHeight(4.5, -5.0), -5.0, -Math.PI * 0.25, 'default', true);
    this._instantiateBuilding('lamp', -3.5, getTerrainHeight(-3.5, -5.2), -5.2, Math.PI * 0.2, 'default', true);
  }

  _buildHologramGridAndArrow() {
    this.holoGridGroup = new THREE.Group();
    this.holoGridGroup.visible = false;

    // 1.0-step grid (bricks, foundations, roads)
    this.gridCoarse = new THREE.GridHelper(12, 12, 0x38bdf8, 0x0284c7);
    this.gridCoarse.material.transparent = true;
    this.gridCoarse.material.opacity = 0.56;
    this.gridCoarse.material.depthWrite = false;
    this.gridCoarse.position.y = 0.012;
    this.holoGridGroup.add(this.gridCoarse);

    // 0.25/0.5 fine grid (furniture, pillars, doors, accessories)
    this.gridFine = new THREE.GridHelper(6, 24, 0x67e8f9, 0x0369a1);
    this.gridFine.material.transparent = true;
    this.gridFine.material.opacity = 0.52;
    this.gridFine.material.depthWrite = false;
    this.gridFine.position.y = 0.012;
    this.gridFine.visible = false;
    this.holoGridGroup.add(this.gridFine);

    const planeGeo = new THREE.PlaneGeometry(12, 12);
    planeGeo.rotateX(-Math.PI / 2);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const plane = new THREE.Mesh(planeGeo, planeMat);
    plane.position.y = 0.008;
    this.holoGridGroup.add(plane);
    this.scene.add(this.holoGridGroup);

    // Crisp 3D Directional Arrow attached to previewGroup indicating front facing (+Z)
    this.dirArrowGroup = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.94,
      depthWrite: false
    });
    this.dirArrowMat = arrowMat;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.07, 0.44), arrowMat);
    shaft.position.set(0, 0.08, 0.24);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.38, 4), arrowMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(0, 0.08, 0.62);
    this.dirArrowGroup.add(shaft, tip);
    this.previewGroup.add(this.dirArrowGroup);
  }

  /**
   * Builds a luminous cyan/green contact highlight frame rendered flush on the
   * snapped seam/face whenever Smart Snapping locks onto a neighbor block or surface.
   */
  _buildSnapContactFrame() {
    this.snapContactGroup = new THREE.Group();
    this.snapContactGroup.visible = false;
    this.snapContactGroup.renderOrder = 6;

    const fillMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    this._snapFillPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), fillMat);
    this._snapFillPlane.renderOrder = 6;
    this.snapContactGroup.add(this._snapFillPlane);

    const borderMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3
    });
    this._snapBorderMat = borderMat;
    const stripGeo = new THREE.PlaneGeometry(1, 1);
    this._snapEdges = {
      top: new THREE.Mesh(stripGeo, borderMat),
      bottom: new THREE.Mesh(stripGeo, borderMat),
      left: new THREE.Mesh(stripGeo, borderMat),
      right: new THREE.Mesh(stripGeo, borderMat)
    };
    for (const edge of Object.values(this._snapEdges)) {
      edge.renderOrder = 7;
      this.snapContactGroup.add(edge);
    }

    this.scene.add(this.snapContactGroup);
  }

  _updateSnapContactVisual(contact, valid) {
    if (!contact || !valid) {
      this.snapContactGroup.visible = false;
      return;
    }

    const w = Math.max(0.22, contact.w);
    const h = Math.max(0.12, contact.h);
    const thick = Math.min(0.055, Math.min(w, h) * 0.22);

    this.snapContactGroup.visible = true;
    const epsOffset = 0.008;
    this.snapContactGroup.position.set(
      contact.cx + contact.nx * epsOffset,
      contact.cy + contact.ny * epsOffset,
      contact.cz + contact.nz * epsOffset
    );

    if (Math.abs(contact.ny) > 0.5) {
      // Horizontal contact face (+Y top stacking or -Y underside)
      this.snapContactGroup.rotation.set(-Math.PI / 2, 0, 0);
    } else {
      this._tmpNormal.set(contact.nx, 0, contact.nz).normalize();
      this.snapContactGroup.quaternion.setFromUnitVectors(this._zAxis, this._tmpNormal);
    }

    this._snapFillPlane.scale.set(w, h, 1);
    this._snapEdges.top.position.set(0, h * 0.5 - thick * 0.5, 0.001);
    this._snapEdges.top.scale.set(w, thick, 1);
    this._snapEdges.bottom.position.set(0, -h * 0.5 + thick * 0.5, 0.001);
    this._snapEdges.bottom.scale.set(w, thick, 1);
    this._snapEdges.left.position.set(-w * 0.5 + thick * 0.5, 0, 0.001);
    this._snapEdges.left.scale.set(thick, h, 1);
    this._snapEdges.right.position.set(w * 0.5 - thick * 0.5, 0, 0.001);
    this._snapEdges.right.scale.set(thick, h, 1);
  }

  _buildTargetHighlightBox() {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(geo);
    this.highlightEdgeMat = new THREE.LineBasicMaterial({ color: 0xef4444 });
    this.highlightBox = new THREE.LineSegments(edges, this.highlightEdgeMat);
    this.highlightBox.visible = false;
    this.scene.add(this.highlightBox);
  }

  getCurrentVariant(id = this.selectedId) {
    const def = getBuildingDef(id);
    if (!def || def.materialMode === 'none') return 'default';
    return this.selectedVariants[def.materialMode] || def.defaultVariant || 'default';
  }

  _setPreviewModel(typeId, variant) {
    if (this.previewMesh) {
      this.previewGroup.remove(this.previewMesh);
    }
    const model = createBuildingMesh(typeId, variant);
    // polygonOffset eliminates z-fighting against flush neighboring faces!
    this.holoFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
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

    const def = getBuildingDef(typeId);
    if (def && this.dirArrowGroup) {
      this.dirArrowGroup.position.set(0, 0.05, def.size[2] * 0.5 + 0.14);
    }
  }

  setActive(active) {
    this.active = active;
    if (!active) {
      this.subMode = 'place';
      this.manualHeightOffset = 0;
      this.snapContact = null;
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
      this.snapContactGroup.visible = false;
      this.highlightBox.visible = false;
    } else {
      this._setPreviewModel(this.selectedId, this.getCurrentVariant());
    }
  }

  setSubMode(mode) {
    this.subMode = mode;
    const isPlace = this.active && mode === 'place';
    this.previewGroup.visible = isPlace;
    this.holoGridGroup.visible = isPlace;
    if (!isPlace) this.snapContactGroup.visible = false;
    if (isPlace) this.highlightBox.visible = false;
  }

  setDemolishMode(enabled) {
    this.setSubMode(enabled ? 'demolish' : 'place');
  }

  setPipetteMode(enabled) {
    this.setSubMode(enabled ? 'pipette' : 'place');
  }

  setFreeBuildMode(enabled) {
    this.freeBuildMode = Boolean(enabled);
  }

  setActiveTab(tabId) {
    this.activeTab = tabId;
    const items = getBuildingsByTab(tabId);
    if (items.length > 0 && !items.some((b) => b.id === this.selectedId)) {
      this.selectBuilding(items[0].id);
    }
  }

  selectBuilding(id, variantOverride = null) {
    const def = getBuildingDef(id);
    if (!def) return;
    this.selectedId = id;
    this.activeTab = def.tab;
    if (variantOverride && def.materialMode !== 'none') {
      this.selectedVariants[def.materialMode] = variantOverride;
    }
    this.subMode = 'place';
    this._setPreviewModel(id, this.getCurrentVariant(id));
    if (this.active) {
      this.previewGroup.visible = true;
      this.holoGridGroup.visible = true;
      this.highlightBox.visible = false;
    }
  }

  selectVariant(variantId) {
    const def = getBuildingDef(this.selectedId);
    if (!def || def.materialMode === 'none') return;
    this.selectedVariants[def.materialMode] = variantId;
    this._setPreviewModel(this.selectedId, variantId);
  }

  toggleGridSnap() {
    this.gridSnap = !this.gridSnap;
    return this.gridSnap;
  }

  /**
   * Adjusts manual height offset in ±0.5 unit steps as a precision fallback.
   */
  adjustManualHeight(delta = 0.5) {
    const next = Math.round((this.manualHeightOffset + delta) * 2) / 2;
    this.manualHeightOffset = Math.max(-4.0, Math.min(12.0, next));
    return this.manualHeightOffset;
  }

  resetManualHeight() {
    this.manualHeightOffset = 0;
  }

  /**
   * Rotates preview cleanly by 90° (Math.PI / 2) for exact brick/road/roof alignment.
   */
  rotatePreview() {
    const step = Math.PI / 2;
    this.rotationY = Math.round(((this.rotationY + step) % (Math.PI * 2)) / step) * step;
    if (this.rotationY >= Math.PI * 1.99) this.rotationY = 0;
  }

  _getRotatedHalfExtents(sx, sz, rotY) {
    const c = Math.abs(Math.cos(rotY));
    const s = Math.abs(Math.sin(rotY));
    return {
      hx: (sx * c + sz * s) * 0.5,
      hz: (sx * s + sz * c) * 0.5
    };
  }

  /**
   * Resolves a Three.js raycast intersection into a placed VoxelGuild record and world-space face normal.
   */
  _resolveHitRecord(hit) {
    let record = null;
    if (hit.object.isInstancedMesh && hit.object.userData.batch) {
      record = hit.object.userData.batch.records.get(hit.instanceId) || null;
    } else {
      let cur = hit.object;
      while (cur && cur !== this.placedGroup) {
        if (cur.userData && cur.userData.buildRecord) {
          record = cur.userData.buildRecord;
          break;
        }
        cur = cur.parent;
      }
    }
    if (!record) return null;

    // Transform hit face normal to world space accurately (handles InstancedMesh + rotated Groups)
    const worldNormal = new THREE.Vector3(0, 1, 0);
    if (hit.face && hit.face.normal) {
      worldNormal.copy(hit.face.normal);
      if (hit.object.isInstancedMesh) {
        hit.object.getMatrixAt(hit.instanceId, this._tmpMat);
        this._tmpMat2.multiplyMatrices(hit.object.matrixWorld, this._tmpMat);
        this._tmpNormalMat.getNormalMatrix(this._tmpMat2);
      } else {
        this._tmpNormalMat.getNormalMatrix(hit.object.matrixWorld);
      }
      worldNormal.applyMatrix3(this._tmpNormalMat).normalize();
    }

    return { record, point: hit.point, worldNormal, distance: hit.distance };
  }

  /**
   * Raycasts from the active camera reticle against all placed instanced & handcrafted structures.
   */
  _raycastPlaced(camera, player, options = {}) {
    if (!camera || this.placed.length === 0) return null;
    const {
      allowStarter = true,
      skipArchesForId = null,
      maxPlayerReach = 11.5
    } = options;

    this._ndc.set(0, 0);
    this._raycaster.setFromCamera(this._ndc, camera);
    this._raycaster.far = 28;

    const hits = this._raycaster.intersectObjects(this.placedGroup.children, true);
    if (hits.length === 0) return null;

    // Compute camera horizontal forward to reject structures located behind the player in TPS orbit
    camera.getWorldDirection(this._tmpCamFwd);
    const fwdLen = Math.hypot(this._tmpCamFwd.x, this._tmpCamFwd.z) || 1;
    const fwdX = this._tmpCamFwd.x / fwdLen;
    const fwdZ = this._tmpCamFwd.z / fwdLen;

    for (const hit of hits) {
      if (!hit.object.isMesh || hit.distance < 0.3) continue;
      const resolved = this._resolveHitRecord(hit);
      if (!resolved) continue;
      const rec = resolved.record;
      if (!allowStarter && rec.starter) continue;

      // Skip drive-through arches when placing props underneath them (unless placing another arch)
      if (
        skipArchesForId &&
        (rec.id === 'gas_canopy' || rec.id === 'carwash_arch') &&
        skipArchesForId !== rec.id
      ) {
        continue;
      }

      const dxP = hit.point.x - player.position.x;
      const dyP = hit.point.y - (player.position.y + 1.0);
      const dzP = hit.point.z - player.position.z;
      const distPlayer = Math.hypot(dxP, dyP, dzP);
      if (distPlayer > maxPlayerReach) continue;

      // Reject walls behind the player between the TPS chase camera and the character
      const forwardProj = dxP * fwdX + dzP * fwdZ;
      if (forwardProj < -1.35) continue;

      return resolved;
    }
    return null;
  }

  /**
   * Ray-marches the camera sightline onto the procedural heightfield terrain.
   */
  _raycastGround(camera, player, def) {
    const maxSpan = Math.max(def.size[0], def.size[2]);
    const fallbackDist = Math.max(3.0, Math.min(6.2, maxSpan * 0.9 + 2.2));
    const maxReach = Math.min(10.0, Math.max(6.2, maxSpan * 1.15 + 4.4));

    if (!camera) {
      const fwd = player.getForwardVector();
      return {
        x: player.position.x + fwd.x * fallbackDist,
        z: player.position.z + fwd.z * fallbackDist
      };
    }

    this._ndc.set(0, 0);
    this._raycaster.setFromCamera(this._ndc, camera);
    const ray = this._raycaster.ray;
    camera.getWorldDirection(this._tmpCamFwd);
    const fwdLen = Math.hypot(this._tmpCamFwd.x, this._tmpCamFwd.z) || 1;
    const fwdX = this._tmpCamFwd.x / fwdLen;
    const fwdZ = this._tmpCamFwd.z / fwdLen;

    const camToPlayer = camera.position.distanceTo(player.position);
    const startT = Math.max(0.8, camToPlayer - 1.5);
    const endT = camToPlayer + maxReach + 2.0;

    let prevT = startT;
    let prevAbove = true;
    let hitPoint = null;

    for (let t = startT; t <= endT; t += 0.35) {
      ray.at(t, this._tmpVecA);
      const gh = getTerrainHeight(this._tmpVecA.x, this._tmpVecA.z);
      const above = this._tmpVecA.y > gh;
      if (!above && prevAbove && t > startT) {
        // Binary search refinement for millimeter terrain intersection
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) * 0.5;
          ray.at(mid, this._tmpVecB);
          if (this._tmpVecB.y > getTerrainHeight(this._tmpVecB.x, this._tmpVecB.z)) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        ray.at((lo + hi) * 0.5, this._tmpVecA);
        hitPoint = { x: this._tmpVecA.x, z: this._tmpVecA.z };
        break;
      }
      prevT = t;
      prevAbove = above;
    }

    if (!hitPoint) {
      return {
        x: player.position.x + fwdX * fallbackDist,
        z: player.position.z + fwdZ * fallbackDist
      };
    }

    // Clamp comfortably within player build reach
    const dx = hitPoint.x - player.position.x;
    const dz = hitPoint.z - player.position.z;
    const dist = Math.hypot(dx, dz);
    const minDist = Math.max(1.2, maxSpan * 0.45 + 0.55);
    if (dist < minDist) {
      return {
        x: player.position.x + fwdX * minDist,
        z: player.position.z + fwdZ * minDist
      };
    }
    if (dist > maxReach) {
      const s = maxReach / dist;
      return {
        x: player.position.x + dx * s,
        z: player.position.z + dz * s
      };
    }
    return hitPoint;
  }

  /**
   * Computes exact flush edge-to-edge placement along a horizontal cardinal side (±X or ±Z)
   * of `target`, locking Y to `target.y` and generating a clean contact highlight rectangle.
   */
  _snapToSideEdge(def, target, dirX, dirZ, aimPoint, newHx, newHz, tHx, tHz) {
    const step = def.snapStep || 1.0;
    const newSpanX = newHx * 2;
    const newSpanZ = newHz * 2;
    const tSpanX = tHx * 2;
    const tSpanZ = tHz * 2;

    let tx;
    let tz;
    if (dirX !== 0) {
      tx = target.x + dirX * (tHx + newHx);
      // If same span along tangent axis (e.g. 2x2 road beside 2x2 road, or 2m sidewalk along 2m road), align directly!
      if (Math.abs(newSpanZ - tSpanZ) < 0.05 && (def.isRoad || def.isFoundation)) {
        tz = target.z;
      } else {
        tz = snapAxisRelative(aimPoint.z, newSpanZ, target.z, tSpanZ, step);
      }
    } else {
      tz = target.z + dirZ * (tHz + newHz);
      if (Math.abs(newSpanX - tSpanX) < 0.05 && (def.isRoad || def.isFoundation)) {
        tx = target.x;
      } else {
        tx = snapAxisRelative(aimPoint.x, newSpanX, target.x, tSpanX, step);
      }
    }

    // Height lock (Y = target.y), with wall-mounted props or multi-unit vertical step support
    const newSy = def.size[1];
    let ty = target.y;
    if (def.wallOffsetY) {
      const clampedY = Math.max(
        target.y + 0.35,
        Math.min(target.y + Math.max(0.5, target.sy - newSy), aimPoint.y - newSy * 0.5)
      );
      ty = target.y + Math.round((clampedY - target.y) / 0.25) * 0.25;
    } else if (!def.isRoad && !def.isFoundation && target.sy > newSy + 0.25) {
      const relY = aimPoint.y - target.y;
      if (relY >= newSy * 0.85) {
        ty = target.y + Math.floor(relY / newSy) * newSy;
      }
    }

    // Compute exact contact rectangle shared between target and newly snapped block
    const contactX = dirX !== 0 ? target.x + dirX * tHx : (Math.max(tx - newHx, target.x - tHx) + Math.min(tx + newHx, target.x + tHx)) * 0.5;
    const contactZ = dirZ !== 0 ? target.z + dirZ * tHz : (Math.max(tz - newHz, target.z - tHz) + Math.min(tz + newHz, target.z + tHz)) * 0.5;
    const overlapW =
      dirX !== 0
        ? Math.max(0.25, Math.min(tz + newHz, target.z + tHz) - Math.max(tz - newHz, target.z - tHz))
        : Math.max(0.25, Math.min(tx + newHx, target.x + tHx) - Math.max(tx - newHx, target.x - tHx));
    const minY = Math.max(ty, target.y);
    const maxY = Math.min(ty + newSy, target.y + target.sy);
    const overlapH = Math.max(0.14, maxY - minY);
    const contactY = minY + overlapH * 0.5;

    return {
      x: roundCoord(tx),
      y: roundCoord(ty),
      z: roundCoord(tz),
      snappedToNeighbor: true,
      contact: {
        cx: contactX,
        cy: contactY,
        cz: contactZ,
        nx: dirX,
        ny: 0,
        nz: dirZ,
        w: overlapW,
        h: overlapH,
        label: def.isRoad || def.isFoundation ? 'Aimanté (hauteur verrouillée)' : 'Aimanté face à face'
      }
    };
  }

  /**
   * Proximity neighbor magnet when aiming at bare ground right beside an existing road,
   * sidewalk, foundation, or wall block (makes touch road/foundation chaining effortless!).
   */
  _findGroundNeighborSnap(def, rawX, rawZ, newHx, newHz) {
    const groundY = getTerrainHeight(rawX, rawZ);
    const magnetRange = def.isRoad || def.isFoundation ? 1.25 : 0.72;

    let best = null;
    let bestScore = magnetRange;

    for (const b of this.placed) {
      // Match compatible families so furniture doesn't violently snap sideways into roads
      if (def.isRoad && !b.def.isRoad && !b.def.isFoundation) continue;
      if (def.isFoundation && !b.def.isFoundation && !b.def.isRoad) continue;
      if (!def.isRoad && !def.isFoundation) {
        if (def.snapStep <= 0.25) continue; // Furniture snaps cleanly on top of surfaces, not sideways from grass
        if (b.def.isRoad || (!b.def.stackable && !b.def.walkable)) continue;
      }
      if (Math.abs(b.y - groundY) > 1.8) continue;

      const bExt = this._getRotatedHalfExtents(b.sx, b.sz, b.rotY);
      const dx = rawX - b.x;
      const dz = rawZ - b.z;
      const gapX = Math.abs(dx) - (bExt.hx + newHx);
      const gapZ = Math.abs(dz) - (bExt.hz + newHz);

      // Must be near one side face while overlapping along the perpendicular span
      const nearXSide = Math.abs(gapX) < magnetRange && Math.abs(dz) < bExt.hz + newHz - 0.15;
      const nearZSide = Math.abs(gapZ) < magnetRange && Math.abs(dx) < bExt.hx + newHx - 0.15;
      if (!nearXSide && !nearZSide) continue;

      let dirX = 0;
      let dirZ = 0;
      let score = magnetRange;
      if (nearXSide && (!nearZSide || Math.abs(gapX) <= Math.abs(gapZ))) {
        dirX = dx >= 0 ? 1 : -1;
        score = Math.abs(gapX);
      } else {
        dirZ = dz >= 0 ? 1 : -1;
        score = Math.abs(gapZ);
      }

      if (score < bestScore) {
        bestScore = score;
        best = { target: b, dirX, dirZ, tHx: bExt.hx, tHz: bExt.hz };
      }
    }

    if (!best) return null;
    return this._snapToSideEdge(
      def,
      best.target,
      best.dirX,
      best.dirZ,
      { x: rawX, y: best.target.y, z: rawZ },
      newHx,
      newHz,
      best.tHx,
      best.tHz
    );
  }

  /**
   * Computes exact Smart Snapping transform (x, y, z) and magnetic contact highlight
   * via raycast face-snapping, Y-locked road/foundation edge chaining, and surface stacking.
   */
  _computeSnappedPlacement(def, player, camera) {
    const { hx: newHx, hz: newHz } = this._getRotatedHalfExtents(def.size[0], def.size[2], this.rotationY);
    const newSy = def.size[1];
    const step = def.snapStep || 1.0;

    // 1. Raycast against already-placed structures for true Face-to-Face & Top-Stacking Snapping
    const hit = this._raycastPlaced(camera, player, {
      allowStarter: true,
      skipArchesForId: def.id,
      maxPlayerReach: 11.5
    });

    if (hit && this.gridSnap) {
      const target = hit.record;
      const tExt = this._getRotatedHalfExtents(target.sx, target.sz, target.rotY);
      const tHx = tExt.hx;
      const tHz = tExt.hz;
      const n = hit.worldNormal;
      const absX = Math.abs(n.x);
      const absY = Math.abs(n.y);
      const absZ = Math.abs(n.z);

      // CASE A: Road / Sidewalk / Parking / Drain aiming at another Road / Sidewalk / Foundation
      // Always snap laterally edge-to-edge with exact Y-lock (even when aiming at the thin top face!)
      if (def.isRoad && (target.def.isRoad || target.def.isFoundation)) {
        let dirX = 0;
        let dirZ = 0;
        if (absY < 0.55) {
          if (absX >= absZ) dirX = n.x >= 0 ? 1 : -1;
          else dirZ = n.z >= 0 ? 1 : -1;
        } else {
          const u = (hit.point.x - target.x) / Math.max(0.1, tHx);
          const v = (hit.point.z - target.z) / Math.max(0.1, tHz);
          if (Math.abs(u) >= Math.abs(v)) dirX = u >= 0 ? 1 : -1;
          else dirZ = v >= 0 ? 1 : -1;
        }
        return this._snapToSideEdge(def, target, dirX, dirZ, hit.point, newHx, newHz, tHx, tHz);
      }

      // CASE B: Foundation aiming at another Foundation or Road
      // Outer rim (> 52% toward edge) or side face -> lateral edge-to-edge Y-locked expansion;
      // Inner center of top face -> clean vertical stacking on top.
      if (def.isFoundation && (target.def.isFoundation || target.def.isRoad)) {
        const u = (hit.point.x - target.x) / Math.max(0.1, tHx);
        const v = (hit.point.z - target.z) / Math.max(0.1, tHz);
        const onOuterRim = Math.max(Math.abs(u), Math.abs(v)) > 0.52;
        if (absY < 0.55 || target.def.isRoad || onOuterRim) {
          let dirX = 0;
          let dirZ = 0;
          if (absY < 0.55) {
            if (absX >= absZ) dirX = n.x >= 0 ? 1 : -1;
            else dirZ = n.z >= 0 ? 1 : -1;
          } else if (Math.abs(u) >= Math.abs(v)) {
            dirX = u >= 0 ? 1 : -1;
          } else {
            dirZ = v >= 0 ? 1 : -1;
          }
          return this._snapToSideEdge(def, target, dirX, dirZ, hit.point, newHx, newHz, tHx, tHz);
        }
      }

      // CASE C: Side-face snapping (Left / Right / Front / Back of walls, bricks, foundations, stairs)
      if (absY < 0.55 && !def.isRoad) {
        const dirX = absX >= absZ ? (n.x >= 0 ? 1 : -1) : 0;
        const dirZ = absX >= absZ ? 0 : (n.z >= 0 ? 1 : -1);
        return this._snapToSideEdge(def, target, dirX, dirZ, hit.point, newHx, newHz, tHx, tHz);
      }

      // CASE D: Top-face precise stacking (walls, doors, windows, lamps, furniture on foundations/floors/sidewalks/tables)
      if (n.y >= 0.55 && (target.def.stackable || target.def.walkable || target.def.isSurfaceProp)) {
        const tx = snapAxisRelative(hit.point.x, newHx * 2, target.x, tHx * 2, step);
        const tz = snapAxisRelative(hit.point.z, newHz * 2, target.z, tHz * 2, step);
        const ty = target.y + target.sy;

        const minX = Math.max(tx - newHx, target.x - tHx);
        const maxX = Math.min(tx + newHx, target.x + tHx);
        const minZ = Math.max(tz - newHz, target.z - tHz);
        const maxZ = Math.min(tz + newHz, target.z + tHz);
        const ovW = Math.max(0.25, maxX - minX);
        const ovH = Math.max(0.25, maxZ - minZ);

        return {
          x: roundCoord(tx),
          y: roundCoord(ty),
          z: roundCoord(tz),
          snappedToNeighbor: true,
          stackedOnSupport: true,
          contact: {
            cx: (minX + maxX) * 0.5,
            cy: ty,
            cz: (minZ + maxZ) * 0.5,
            nx: 0,
            ny: 1,
            nz: 0,
            w: ovW,
            h: ovH,
            label: target.def.isSurfaceProp ? 'Aimanté sur surface' : 'Empilé avec précision'
          }
        };
      }

      // CASE E: Bottom-face snapping (underside of elevated ceilings/slabs)
      if (n.y <= -0.55 && target.def.stackable) {
        const tx = snapAxisRelative(hit.point.x, newHx * 2, target.x, tHx * 2, step);
        const tz = snapAxisRelative(hit.point.z, newHz * 2, target.z, tHz * 2, step);
        const ty = target.y - newSy;
        return {
          x: roundCoord(tx),
          y: roundCoord(ty),
          z: roundCoord(tz),
          snappedToNeighbor: true,
          contact: {
            cx: tx,
            cy: target.y,
            cz: tz,
            nx: 0,
            ny: -1,
            nz: 0,
            w: Math.min(newHx, tHx) * 2,
            h: Math.min(newHz, tHz) * 2,
            label: 'Aimanté sous face'
          }
        };
      }
    }

    // 2. Raycast onto Natural Terrain (or Free Placement when Aimant is OFF)
    const groundPt = this._raycastGround(camera, player, def);
    let rawX = groundPt.x;
    let rawZ = groundPt.z;

    // If Aimant is OFF but ray hit a stackable surface top, still rest cleanly on top of that surface
    if (!this.gridSnap && hit && hit.worldNormal.y >= 0.55 && (hit.record.def.stackable || hit.record.def.walkable || hit.record.def.isSurfaceProp)) {
      return {
        x: roundCoord(hit.point.x),
        y: roundCoord(hit.record.y + hit.record.sy),
        z: roundCoord(hit.point.z),
        snappedToNeighbor: false,
        stackedOnSupport: true,
        contact: null
      };
    }

    // 3. Proximity Edge-Magnet on ground (makes road/sidewalk/foundation expansion effortless on mobile)
    if (this.gridSnap) {
      const neighborSnap = this._findGroundNeighborSnap(def, rawX, rawZ, newHx, newHz);
      if (neighborSnap) {
        return neighborSnap;
      }
    }

    // 4. Global Parity-Aligned Grid Snap (or smooth free coords when Aimant is OFF)
    let tx = rawX;
    let tz = rawZ;
    if (this.gridSnap) {
      tx = snapAxisGlobal(rawX, newHx * 2, step);
      tz = snapAxisGlobal(rawZ, newHz * 2, step);
    }

    // 5. Check if coordinates land squarely over an existing stackable floor/foundation/table
    let bestSupport = null;
    let bestTopY = -Infinity;
    const probeMargin = 0.06;
    for (const b of this.placed) {
      if (!b.def.stackable && !b.def.walkable && !b.def.isSurfaceProp) continue;
      if (def.isRoad && b.def.isRoad) continue; // Don't stack roads on top of roads!
      const bExt = this._getRotatedHalfExtents(b.sx, b.sz, b.rotY);
      const ovX = Math.abs(tx - b.x) < newHx + bExt.hx - probeMargin;
      const ovZ = Math.abs(tz - b.z) < newHz + bExt.hz - probeMargin;
      if (!ovX || !ovZ) continue;
      const topY = b.y + b.sy;
      if (topY > bestTopY && topY <= player.position.y + 3.6) {
        bestTopY = topY;
        bestSupport = b;
      }
    }

    const groundY = getTerrainHeight(tx, tz);
    if (bestSupport && bestTopY >= groundY - 0.05) {
      return {
        x: roundCoord(tx),
        y: roundCoord(bestTopY),
        z: roundCoord(tz),
        snappedToNeighbor: this.gridSnap,
        stackedOnSupport: true,
        contact: this.gridSnap
          ? {
              cx: tx,
              cy: bestTopY,
              cz: tz,
              nx: 0,
              ny: 1,
              nz: 0,
              w: newHx * 2,
              h: newHz * 2,
              label: 'Aimanté sur support'
            }
          : null
      };
    }

    // Natural terrain ground placement (for foundations/roads on mild slope, lift to highest corner
    // so zero edges sink underground while the automatic skirt fills downhill cleanly!)
    let ty = groundY;
    if (def.supportSkirt) {
      const maxCorner = Math.max(
        groundY,
        getTerrainHeight(tx - newHx, tz - newHz),
        getTerrainHeight(tx + newHx, tz - newHz),
        getTerrainHeight(tx - newHx, tz + newHz),
        getTerrainHeight(tx + newHx, tz + newHz)
      );
      if (maxCorner - groundY > 0.03 && maxCorner - groundY < 1.6) {
        ty = maxCorner;
      }
    }
    if (def.wallOffsetY) {
      ty += def.wallOffsetY;
    }

    return {
      x: roundCoord(tx),
      y: roundCoord(ty),
      z: roundCoord(tz),
      snappedToNeighbor: false,
      stackedOnSupport: false,
      contact: null
    };
  }

  /**
   * Finds the aimed placed block for Demolish or Pipette (exact camera raycast first,
   * with generous forward proximity fallback).
   */
  _findAimedObject(player, camera, allowStarter = false) {
    const rayHit = this._raycastPlaced(camera, player, {
      allowStarter,
      skipArchesForId: null,
      maxPlayerReach: 12.0
    });
    if (rayHit) return rayHit.record;

    const fwd = player.getForwardVector();
    const aimX = player.position.x + fwd.x * 3.2;
    const aimZ = player.position.z + fwd.z * 3.2;
    const aimY = player.position.y + 1.0;

    let best = null;
    let bestScore = 5.4;
    for (const b of this.placed) {
      if (!allowStarter && b.starter) continue;
      const d = Math.hypot(b.x - aimX, b.z - aimZ) + Math.abs(b.y + b.sy * 0.5 - aimY) * 0.35;
      if (d < bestScore) {
        bestScore = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * Updates hologram preview, magnetic contact frame, directional arrow, traffic lights,
   * doors, car-wash rollers, fireplaces, flags, and streetlamp night lighting.
   */
  update(player, chunkManager, vehicleManager, elapsed, nightFactor, dt = 0.016, onCarWashClean = null, camera = null) {
    // 1. Live world animations on placed structures
    const trafficPhase = elapsed % 14;
    const isGreen = trafficPhase < 6;
    const isYellow = trafficPhase >= 6 && trafficPhase < 8;
    const isRed = trafficPhase >= 8;

    for (const item of this.placed) {
      const m = item.mesh;
      if (!m) continue;

      const light = m.userData.dynamicLight;
      if (light) {
        if (item.def.isLamp) {
          light.intensity = 0.35 + nightFactor * 4.0;
        } else {
          light.intensity = 1.6 + nightFactor * 1.6 + Math.sin(elapsed * 7 + item.uid) * 0.2;
        }
      }

      if (m.userData.flameMesh) {
        const fl = 1 + Math.sin(elapsed * 11 + item.uid) * 0.14;
        m.userData.flameMesh.scale.y = (item.id === 'fireplace' ? 1.35 : 1.0) * fl;
      }

      if (item.def.trafficLight && m.userData.redLens) {
        m.userData.greenLens.material.color.setHex(isGreen ? 0x22c55e : 0x10331d);
        m.userData.yellowLens.material.color.setHex(isYellow ? 0xf59e0b : 0x452d07);
        m.userData.redLens.material.color.setHex(isRed ? 0xef4444 : 0x421010);
      }

      if (m.userData.doorPivot) {
        const targetAng = m.userData.doorOpen ? Math.PI * 0.48 : 0;
        m.userData.doorAngle += (targetAng - m.userData.doorAngle) * Math.min(1, dt * 10);
        m.userData.doorPivot.rotation.y = m.userData.doorAngle;
      }

      if (m.userData.flagPivot) {
        m.userData.flagPivot.rotation.y = Math.sin(elapsed * 3.2 + item.uid) * 0.22;
      }

      if (item.def.carWash && m.userData.rollers) {
        for (const r of m.userData.rollers) {
          if (r.userData.axis === 'y') r.rotation.y += dt * 6.5;
          else r.rotation.x += dt * 6.5;
        }
        if (vehicleManager) {
          for (const veh of vehicleManager.vehicles) {
            if (!veh.unlocked) continue;
            const dist = Math.hypot(veh.position.x - item.x, veh.position.z - item.z);
            if (dist < 2.2) {
              const last = this._carWashCooldown.get(veh.id) || 0;
              if (elapsed - last > 3.5) {
                this._carWashCooldown.set(veh.id, elapsed);
                if (typeof veh.applyCarWashClean === 'function') {
                  veh.applyCarWashClean();
                }
                if (onCarWashClean) {
                  onCarWashClean(veh, new THREE.Vector3(item.x, item.y + 1.8, item.z));
                }
              }
            }
          }
        }
      }
    }

    // 2. Active Build Mode Preview / Pipette / Demolish Highlight
    if (!this.active || player.mountedVehicle) {
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
      this.snapContactGroup.visible = false;
      this.highlightBox.visible = false;
      this.snapContact = null;
      return;
    }

    if (this.subMode === 'demolish' || this.subMode === 'pipette') {
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
      this.snapContactGroup.visible = false;
      this.snapContact = null;
      const target = this._findAimedObject(player, camera, this.subMode === 'pipette');
      this.aimedTarget = target;
      if (target) {
        this.highlightBox.visible = true;
        this.highlightBox.position.set(target.x, target.y + target.sy * 0.5, target.z);
        this.highlightBox.rotation.set(0, target.rotY, 0);
        this.highlightBox.scale.set(target.sx + 0.12, target.sy + 0.12, target.sz + 0.12);
        this.highlightEdgeMat.color.setHex(this.subMode === 'pipette' ? 0x38bdf8 : 0xef4444);
      } else {
        this.highlightBox.visible = false;
      }
      return;
    }

    this.highlightBox.visible = false;
    const def = getBuildingDef(this.selectedId);
    const placement = this._computeSnappedPlacement(def, player, camera);

    const tx = placement.x;
    const tz = placement.z;
    const ty = roundCoord(placement.y + this.manualHeightOffset);

    this.previewPos.set(tx, ty, tz);
    // Keep contact highlight only when manual height offset hasn't detached the block from its contact face
    this.snapContact = Math.abs(this.manualHeightOffset) < 0.01 ? placement.contact : null;

    // Rock-steady hologram position (zero sine bobbing, zero jitter)
    this.previewGroup.visible = true;
    this.previewGroup.position.set(tx, ty, tz);
    this.previewGroup.rotation.y = this.rotationY;

    this.holoGridGroup.visible = this.gridSnap;
    if (this.gridSnap) {
      const useFine = (def.snapStep || 1.0) <= 0.5;
      this.holoGridGroup.position.set(
        useFine ? Math.round(tx * 2) / 2 : Math.round(tx - 0.5) + 0.5,
        ty,
        useFine ? Math.round(tz * 2) / 2 : Math.round(tz - 0.5) + 0.5
      );
      this.gridCoarse.visible = !useFine;
      this.gridFine.visible = useFine;
    }

    const validation = this._validatePlacement(def, tx, ty, tz, player, chunkManager, vehicleManager, placement);
    this.previewValid = validation.valid;
    if (validation.valid && this.snapContact) {
      this.previewReason = `🧲 ${this.snapContact.label}`;
    } else {
      this.previewReason = validation.reason;
    }

    this._updateSnapContactVisual(this.snapContact, validation.valid);

    if (validation.valid) {
      // Slightly greener-cyan tint when magnetically locked for clear tactile feedback
      this.holoFillMat.color.setHex(this.snapContact ? 0x2dd4bf : 0x38bdf8);
      this.holoEdgeMat.color.setHex(this.snapContact ? 0x67e8f9 : 0x93e5ff);
      this.dirArrowMat.color.setHex(0xfde047);
    } else {
      this.holoFillMat.color.setHex(0xef4444);
      this.holoEdgeMat.color.setHex(0xfca5a5);
      this.dirArrowMat.color.setHex(0xfca5a5);
    }
  }

  _validatePlacement(def, x, y, z, player, chunkManager, vehicleManager, placement = {}) {
    if (isInQuarryPit(x, z)) {
      return { valid: false, reason: 'Impossible dans la carrière' };
    }

    const { hx, hz } = this._getRotatedHalfExtents(def.size[0], def.size[2], this.rotationY);
    const sy = def.size[1];

    // Slope check only when placing freely on natural ground (Y-locked roads/foundations use automatic skirts)
    const groundY = getTerrainHeight(x, z);
    const onNaturalGround = !placement.stackedOnSupport && Math.abs(this.manualHeightOffset) < 0.01 && Math.abs(y - groundY) < 0.45;
    if (onNaturalGround && !def.wallOffsetY) {
      const samples = [
        getTerrainHeight(x - hx, z - hz),
        getTerrainHeight(x + hx, z - hz),
        getTerrainHeight(x - hx, z + hz),
        getTerrainHeight(x + hx, z + hz)
      ];
      let minH = groundY;
      let maxH = groundY;
      for (const sh of samples) {
        if (sh < minH) minH = sh;
        if (sh > maxH) maxH = sh;
      }
      const maxAllowedSlope =
        def.allowSlope || (def.supportSkirt && placement.snappedToNeighbor)
          ? 2.6
          : def.supportSkirt
            ? 1.55
            : 1.05;
      if (maxH - minH > maxAllowedSlope) {
        return { valid: false, reason: 'Terrain trop pentu (utilise une Fondation)' };
      }
    }

    // Prevent spawning solid blocks directly inside the player's body
    if (!def.noSolidBlock && !def.walkable) {
      const overlapPX = Math.abs(x - player.position.x) < hx + player.radius * 0.65;
      const overlapPZ = Math.abs(z - player.position.z) < hz + player.radius * 0.65;
      const overlapPY = y < player.position.y + 1.55 && y + sy > player.position.y + 0.1;
      if (overlapPX && overlapPZ && overlapPY) {
        return { valid: false, reason: 'Trop proche du joueur' };
      }
    }

    // Vehicles overlap check (allow ground roads & drive-through canopies/car washes)
    if (!def.noSolidBlock && vehicleManager.hasVehicleAt(x, z, Math.max(hx, hz) * 0.85)) {
      return { valid: false, reason: 'Collision avec un véhicule' };
    }

    // Strict 3D AABB anti-collision against ALL placed items:
    // - Prevents overlapping / duplicate blocks at the same spot (including road-on-road & brick-on-brick)
    // - Allows exact flush side-by-side contact (0.000m gap) and clean top stacking (y >= b.y + b.sy - eps)
    const eps = 0.04;
    for (const b of this.placed) {
      // Allow placing props/roads underneath drive-through arches (gas_canopy / carwash_arch),
      // while still blocking duplicating an arch on top of an identical arch!
      const isDriveThroughPair =
        ((b.id === 'gas_canopy' || b.id === 'carwash_arch') && def.id !== b.id) ||
        ((def.id === 'gas_canopy' || def.id === 'carwash_arch') && def.id !== b.id);
      if (isDriveThroughPair) continue;

      const bExt = this._getRotatedHalfExtents(b.sx, b.sz, b.rotY);
      const ovX = Math.abs(x - b.x) < hx + bExt.hx - eps;
      const ovZ = Math.abs(z - b.z) < hz + bExt.hz - eps;
      const ovY = y < b.y + b.sy - eps && y + sy > b.y + eps;
      if (ovX && ovZ && ovY) {
        return { valid: false, reason: 'Emplacement déjà occupé' };
      }
    }

    // Natural trees / quarry rocks obstacle check (only at ground level)
    if (onNaturalGround && chunkManager.hasObstacleAt(x, z, Math.max(hx, hz) * 0.82)) {
      return { valid: false, reason: 'Obstacle naturel sur la zone' };
    }

    // Resource check (bypassed cleanly in Free Build Mode: Coût 0)
    if (!this.freeBuildMode) {
      const nearbyVeh = vehicleManager.getNearestVehicle(player.position, 14, false);
      if (!player.hasResources(def.cost, nearbyVeh)) {
        return { valid: false, reason: 'Ressources insuffisantes (ou active Build Libre)' };
      }
    }

    return { valid: true, reason: 'Placement valide' };
  }

  /**
   * Executes Place, Demolish (100% refund), or Pipette (copy element & material).
   */
  confirmAction(player, vehicleManager) {
    if (!this.active) return { ok: false };

    if (this.subMode === 'pipette') {
      if (!this.aimedTarget) return { ok: false, message: 'Vise un bloc ou meuble à copier' };
      const t = this.aimedTarget;
      this.selectBuilding(t.id, t.material);
      this.rotationY = t.rotY;
      return { ok: true, action: 'pipette', def: t.def, material: t.material };
    }

    if (this.subMode === 'demolish') {
      if (!this.aimedTarget) return { ok: false, message: 'Vise un élément à supprimer' };
      const target = this.aimedTarget;
      const def = target.def;
      if (target.batchKey) {
        this.instancedPool.remove(target);
      } else {
        this.instancedPool.removeSkirt(target);
        if (target.mesh) this.placedGroup.remove(target.mesh);
      }
      this.placed = this.placed.filter((b) => b.uid !== target.uid);

      if (def && !this.freeBuildMode) {
        player.refundResources(def.cost);
      }
      if (target.id === 'chest') {
        this.syncChestCapacityBonus(player);
      }
      this.aimedTarget = null;
      return { ok: true, action: 'demolish', name: def ? def.name : 'Élément' };
    }

    // Place mode
    if (!this.previewValid) {
      return { ok: false, message: this.previewReason || 'Placement invalide' };
    }

    const def = getBuildingDef(this.selectedId);
    const variant = this.getCurrentVariant(def.id);

    if (!this.freeBuildMode) {
      const nearbyVeh = vehicleManager.getNearestVehicle(player.position, 14, false);
      if (!player.consumeResources(def.cost, nearbyVeh)) {
        return { ok: false, message: 'Ressources insuffisantes' };
      }
    }

    const item = this._instantiateBuilding(
      def.id,
      this.previewPos.x,
      this.previewPos.y,
      this.previewPos.z,
      this.rotationY,
      variant,
      false
    );
    if (def.id === 'chest') {
      this.syncChestCapacityBonus(player);
    }
    return { ok: true, action: 'place', item, def };
  }

  _instantiateBuilding(id, x, y, z, rotY, material = 'default', starter = false) {
    const def = getBuildingDef(id);
    if (!def) return null;

    const resolvedMat =
      material && material !== 'default'
        ? material
        : def.defaultVariant || 'default';
    const [sx, sy, sz] = def.size;

    const record = {
      uid: this.nextUid++,
      id,
      tab: def.tab,
      material: resolvedMat,
      x,
      y: typeof y === 'number' ? y : getTerrainHeight(x, z),
      z,
      rotY: rotY || 0,
      sx,
      sy,
      sz,
      radius: Math.max(sx, sz) * 0.5,
      mesh: null,
      batchKey: null,
      instanceSlot: null,
      skirtBatchKey: null,
      skirtSlot: null,
      starter,
      def
    };

    if (def.instanced) {
      this.instancedPool.add(record);
    } else {
      const mesh = createBuildingMesh(id, resolvedMat);
      mesh.position.set(record.x, record.y, record.z);
      mesh.rotation.y = record.rotY;
      mesh.userData.buildRecord = record;
      // Disable raycast on cel-shaded LineSegments outlines so Raycaster hits crisp Mesh faces only
      mesh.traverse((child) => {
        if (child.isLineSegments) {
          child.raycast = () => {};
        }
      });
      this.placedGroup.add(mesh);
      mesh.updateMatrixWorld(true);
      record.mesh = mesh;
    }

    // Automatic slope-bridging support plinth beneath elevated Foundations, Roads & Sidewalks
    if (def.supportSkirt) {
      const { hx, hz } = this._getRotatedHalfExtents(sx, sz, record.rotY);
      const minTerrainY = Math.min(
        getTerrainHeight(x, z),
        getTerrainHeight(x - hx, z - hz),
        getTerrainHeight(x + hx, z - hz),
        getTerrainHeight(x - hx, z + hz),
        getTerrainHeight(x + hx, z + hz)
      );
      const gap = record.y - minTerrainY;
      if (gap > 0.04 && gap < 6.0) {
        this.instancedPool.addSkirt(record, gap + 0.35);
      }
    }

    this.placed.push(record);
    return record;
  }

  // --- Walkable Surfaces, Stairs, Climbable Ladders & Collisions ---

  getWalkableFloorHeight(x, z, currentY) {
    let bestY = getTerrainHeight(x, z);

    for (const b of this.placed) {
      if (!b.def.walkable) continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const cosR = Math.cos(-b.rotY);
      const sinR = Math.sin(-b.rotY);
      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;

      if (Math.abs(lx) > b.sx * 0.5 + 0.12 || Math.abs(lz) > b.sz * 0.5 + 0.12) continue;

      let surfaceY = b.y + b.sy;
      if (b.def.isStairs) {
        const progress = Math.max(0, Math.min(1, (b.sz * 0.5 - lz) / b.sz));
        surfaceY = b.y + progress * b.sy;
      }

      if (surfaceY <= currentY + 0.65 && surfaceY > bestY) {
        bestY = surfaceY;
      }
    }
    return bestY;
  }

  tryClimbLadder(player, moveInput, dt) {
    if (player.mountedVehicle || moveInput.y <= 0.18) return false;
    for (const b of this.placed) {
      if (!b.def.climbable) continue;
      const d = Math.hypot(player.position.x - b.x, player.position.z - b.z);
      if (d < 0.92 && player.position.y >= b.y - 0.5 && player.position.y < b.y + b.sy + 0.1) {
        player.position.y = Math.min(b.y + b.sy + 0.08, player.position.y + 4.2 * dt);
        return true;
      }
    }
    return false;
  }

  resolveCollisions(pos, entityRadius, entityY = pos.y) {
    for (const b of this.placed) {
      if (b.def.noSolidBlock) continue;
      if (b.mesh?.userData?.doorOpen) continue;
      if (b.def.walkable && entityY >= b.y + b.sy - 0.52) continue;
      if (b.def.isStairs && entityY >= b.y - 0.25) continue;
      if (entityY > b.y + b.sy - 0.1 || entityY + 1.65 < b.y + 0.05) continue;

      const dx = pos.x - b.x;
      const dz = pos.z - b.z;
      const cosR = Math.cos(-b.rotY);
      const sinR = Math.sin(-b.rotY);
      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;

      const hx = b.sx * 0.5;
      const hz = b.sz * 0.5;
      const clampedX = Math.max(-hx, Math.min(hx, lx));
      const clampedZ = Math.max(-hz, Math.min(hz, lz));

      const diffX = lx - clampedX;
      const diffZ = lz - clampedZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq < entityRadius * entityRadius) {
        let pushLx = 0;
        let pushLz = 0;
        if (distSq > 0.00001) {
          const dist = Math.sqrt(distSq);
          const overlap = entityRadius - dist;
          pushLx = (diffX / dist) * overlap;
          pushLz = (diffZ / dist) * overlap;
        } else {
          const penX = hx - Math.abs(lx) + entityRadius;
          const penZ = hz - Math.abs(lz) + entityRadius;
          if (penX < penZ) pushLx = lx >= 0 ? penX : -penX;
          else pushLz = lz >= 0 ? penZ : -penZ;
        }
        const cosW = Math.cos(b.rotY);
        const sinW = Math.sin(b.rotY);
        pos.x += pushLx * cosW - pushLz * sinW;
        pos.z += pushLx * sinW + pushLz * cosW;
      }
    }
  }

  // --- Interactive Props (Doors, Double Bed, Gas Pump, Guild Noticeboard) ---

  getNearbyInteractive(pos, isDriving = false) {
    let best = null;
    let bestDist = isDriving ? 5.6 : 3.2;

    for (const b of this.placed) {
      const kind = b.def.interactive;
      if (!kind) continue;
      if (isDriving && kind !== 'gas') continue;

      const d = Math.hypot(b.x - pos.x, b.z - pos.z);
      const dy = Math.abs(b.y - pos.y);
      if (d < bestDist && dy < 2.6) {
        bestDist = d;
        best = b;
      }
    }

    if (!best) return null;
    const kind = best.def.interactive;
    let label = 'Interagir';
    let icon = '✨';
    if (kind === 'door') {
      const isOpen = Boolean(best.mesh?.userData?.doorOpen);
      icon = '🚪';
      label = isOpen ? 'Fermer' : 'Ouvrir';
    } else if (kind === 'bed') {
      icon = '🛏️';
      label = 'Dormir';
    } else if (kind === 'gas') {
      icon = '⛽';
      label = 'Plein Turbo';
    } else if (kind === 'board') {
      icon = '📋';
      label = 'Guilde';
    }
    return { item: best, kind, icon, label };
  }

  triggerInteraction(interactive, { player, vehicleManager, setDayTime }) {
    if (!interactive || !interactive.item) return null;
    const item = interactive.item;

    if (interactive.kind === 'door' && item.mesh) {
      item.mesh.userData.doorOpen = !item.mesh.userData.doorOpen;
      return {
        type: 'door',
        message: item.mesh.userData.doorOpen ? 'Porte ouverte 🚪' : 'Porte fermée 🚪'
      };
    }

    if (interactive.kind === 'bed') {
      if (setDayTime) setDayTime(0.25);
      return {
        type: 'bed',
        message: 'Bonne nuit ! Tu te réveilles au petit matin ☀️'
      };
    }

    if (interactive.kind === 'gas') {
      const veh =
        player.mountedVehicle ||
        vehicleManager.getNearestVehicle(new THREE.Vector3(item.x, item.y, item.z), 8.5, false);
      if (!veh) {
        return {
          type: 'warn',
          message: 'Gare la Charrette ou le 4x4 près de la pompe pour le boost Turbo !'
        };
      }
      if (typeof veh.applyFuelBoost === 'function') {
        veh.applyFuelBoost(45);
      }
      return {
        type: 'gas',
        message: `Plein fait sur ${veh.name} ! Boost Turbo +28% pendant 45s ⛽⚡`
      };
    }

    if (interactive.kind === 'board') {
      const total = this.placed.length;
      const shops = this.placed.filter((b) => b.tab === 'shops').length;
      const furn = this.placed.filter((b) => b.tab === 'furniture').length;
      return {
        type: 'board',
        message: `🏛️ Village VoxelGuild : ${total} blocs posés • ${furn} meubles • ${shops} équipements pro`
      };
    }

    return null;
  }

  // --- Guild Progression Helpers ---

  syncChestCapacityBonus(player) {
    const chests = this.placed.filter((b) => b.id === 'chest').length;
    player.inventoryCapacity = 80 + chests * 25;
  }

  hasForgeBuilt() {
    return this.placed.some((b) => b.id === 'forge' || b.id === 'anvil');
  }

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
    return {
      near: true,
      hasForgeAccess: hasForgeWorld || closest.id === 'forge' || closest.id === 'anvil',
      stationName: closest.def ? closest.def.name : 'Atelier'
    };
  }

  getStats() {
    return {
      total: this.placed.length,
      instancedBatches: this.instancedPool.batches.size
    };
  }

  // --- Complete SaveManager Persistence ---

  serialize() {
    return this.placed.map((b) => ({
      id: b.id,
      tab: b.tab,
      material: b.material,
      x: Number(b.x.toFixed(3)),
      y: Number(b.y.toFixed(3)),
      z: Number(b.z.toFixed(3)),
      rotY: Number(b.rotY.toFixed(4)),
      starter: Boolean(b.starter)
    }));
  }

  deserialize(list, player) {
    this.instancedPool.clearAll();
    for (const b of this.placed) {
      if (b.mesh) this.placedGroup.remove(b.mesh);
    }
    this.placed = [];
    this.nextUid = 1;

    if (Array.isArray(list) && list.length > 0) {
      for (const item of list) {
        const y = typeof item.y === 'number' ? item.y : getTerrainHeight(item.x, item.z);
        this._instantiateBuilding(
          item.id,
          item.x,
          y,
          item.z,
          item.rotY || 0,
          item.material || 'default',
          Boolean(item.starter)
        );
      }
    } else {
      this.spawnStarterCampFurniture();
    }
    if (player) this.syncChestCapacityBonus(player);
  }
}
