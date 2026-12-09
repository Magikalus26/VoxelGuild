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
 * GPU-friendly dynamic InstancedMesh batch manager.
 * Groups repeated modular blocks (bricks, foundations, slabs, pillars, roofs, roads, sidewalks)
 * by (blockId, materialVariant) so players can build entire cities at 60 FPS on iPhone 16e.
 */
class InstancedBatchManager {
  constructor(parentGroup) {
    this.parentGroup = parentGroup;
    this.batches = new Map(); // key -> { key, id, variant, geo, mat, capacity, count, mainMesh, outlineMesh, freeSlots, records }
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
    const isGlass =
      (id.startsWith('brick_') || id === 'foundation_2x2' || id === 'pillar_05x2') &&
      getStructureMaterial(variant).isGlass;

    const mainMesh = new THREE.InstancedMesh(geo, mat, initialCapacity);
    mainMesh.castShadow = !isGlass && !id.startsWith('road_') && id !== 'carwash_drain';
    mainMesh.receiveShadow = true;
    mainMesh.frustumCulled = false;

    let outlineMesh = null;
    if (!isGlass) {
      outlineMesh = new THREE.InstancedMesh(geo, getInkBacksideMaterial(), initialCapacity);
      outlineMesh.castShadow = false;
      outlineMesh.receiveShadow = false;
      outlineMesh.frustumCulled = false;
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
      capacity: initialCapacity,
      nextSlot: 0,
      freeSlots: [],
      mainMesh,
      outlineMesh,
      records: new Map()
    };
    this.batches.set(key, batch);
    return batch;
  }

  _growBatch(batch) {
    const newCap = batch.capacity * 2;
    const newMain = new THREE.InstancedMesh(batch.geo, batch.mat, newCap);
    newMain.castShadow = batch.mainMesh.castShadow;
    newMain.receiveShadow = true;
    newMain.frustumCulled = false;

    let newOut = null;
    if (batch.outlineMesh) {
      newOut = new THREE.InstancedMesh(batch.geo, getInkBacksideMaterial(), newCap);
      newOut.frustumCulled = false;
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

  add(record) {
    const key = this._getBatchKey(record.id, record.material);
    let batch = this.batches.get(key);
    if (!batch) {
      batch = this._createBatch(record.id, record.material, 64);
    }

    let slot;
    if (batch.freeSlots.length > 0) {
      slot = batch.freeSlots.pop();
    } else {
      if (batch.nextSlot >= batch.capacity) {
        this._growBatch(batch);
      }
      slot = batch.nextSlot++;
    }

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
      this._dummy.scale.set(isFlat ? 1.012 : 1.032, isFlat ? 1.08 : 1.032, isFlat ? 1.012 : 1.032);
      this._dummy.updateMatrix();
      batch.outlineMesh.setMatrixAt(slot, this._dummy.matrix);
      batch.outlineMesh.instanceMatrix.needsUpdate = true;
    }
  }

  remove(record) {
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

    this.placed = []; // { uid, id, tab, material, x, y, z, rotY, sx, sy, sz, radius, mesh, batchKey, instanceSlot, starter, def }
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
    this.freeBuildMode = false; // Creative / Cost 0 toggle in Settings

    this.previewGroup = new THREE.Group();
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    this.previewMesh = null;
    this.previewValid = false;
    this.previewReason = '';
    this.previewPos = new THREE.Vector3();
    this.aimedTarget = null;
    this._carWashCooldown = new Map();

    this._buildHologramGridAndArrow();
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
    this.gridCoarse.material.opacity = 0.62;
    this.gridCoarse.position.y = 0.06;
    this.holoGridGroup.add(this.gridCoarse);

    // 0.5-step fine grid (furniture, pillars, doors, details)
    this.gridFine = new THREE.GridHelper(12, 24, 0x67e8f9, 0x0369a1);
    this.gridFine.material.transparent = true;
    this.gridFine.material.opacity = 0.55;
    this.gridFine.position.y = 0.06;
    this.gridFine.visible = false;
    this.holoGridGroup.add(this.gridFine);

    const planeGeo = new THREE.PlaneGeometry(12, 12);
    planeGeo.rotateX(-Math.PI / 2);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const plane = new THREE.Mesh(planeGeo, planeMat);
    plane.position.y = 0.04;
    this.holoGridGroup.add(plane);
    this.scene.add(this.holoGridGroup);

    // Crisp 3D Directional Arrow attached to previewGroup indicating front facing (+Z)
    this.dirArrowGroup = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    this.dirArrowMat = arrowMat;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.45), arrowMat);
    shaft.position.set(0, 0.12, 0.25);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.42, 4), arrowMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(0, 0.12, 0.64);
    this.dirArrowGroup.add(shaft, tip);
    this.previewGroup.add(this.dirArrowGroup);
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

    // Place directional arrow cleanly in front of object footprint
    const def = getBuildingDef(typeId);
    if (def && this.dirArrowGroup) {
      this.dirArrowGroup.position.set(0, 0.06, def.size[2] * 0.5 + 0.12);
    }
  }

  setActive(active) {
    this.active = active;
    if (!active) {
      this.subMode = 'place';
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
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
   * Computes smart snapping support elevation when stacking blocks, floors, roofs, or furniture.
   */
  _getPlacementElevation(def, x, z, playerY) {
    const groundY = getTerrainHeight(x, z);

    // Flush road / sidewalk / drain tiles align cleanly with adjacent road neighbors
    if (def.groundFlush) {
      for (const b of this.placed) {
        if (!b.def.groundFlush) continue;
        const d = Math.hypot(b.x - x, b.z - z);
        if (d > 0.2 && d <= 2.6 && Math.abs(b.y - groundY) < 0.4) {
          return b.y;
        }
      }
      return groundY;
    }

    let bestY = groundY;
    const { hx, hz } = this._getRotatedHalfExtents(def.size[0], def.size[2], this.rotationY);
    const probeMargin = 0.08;

    for (const b of this.placed) {
      if (!b.def.stackable && !b.def.walkable) continue;
      const bExt = this._getRotatedHalfExtents(b.sx, b.sz, b.rotY);
      const overlapX = Math.abs(x - b.x) < hx + bExt.hx - probeMargin;
      const overlapZ = Math.abs(z - b.z) < hz + bExt.hz - probeMargin;
      if (!overlapX || !overlapZ) continue;

      const topY = b.y + b.sy;
      // Allow stacking up to +3.6m above current player elevation (easy multi-story + roof building!)
      if (topY > bestY && topY <= playerY + 3.6) {
        bestY = topY;
      }
    }

    if (def.wallOffsetY) {
      return bestY + def.wallOffsetY;
    }
    return bestY;
  }

  /**
   * Finds the nearest placed block in front of the player for Demolish or Pipette.
   */
  _findAimedObject(player, allowStarter = false) {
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
   * Updates hologram preview, directional arrow, traffic lights, doors, car-wash rollers,
   * fireplaces, flags, and streetlamp night lighting.
   */
  update(player, chunkManager, vehicleManager, elapsed, nightFactor, dt = 0.016, onCarWashClean = null) {
    // 1. Live world animations on placed structures
    const trafficPhase = elapsed % 14; // 0..6 Green, 6..8 Orange, 8..14 Red
    const isGreen = trafficPhase < 6;
    const isYellow = trafficPhase >= 6 && trafficPhase < 8;
    const isRed = trafficPhase >= 8;

    for (const item of this.placed) {
      const m = item.mesh;
      if (!m) continue;

      // Night lamps & warm lights
      const light = m.userData.dynamicLight;
      if (light) {
        if (item.def.isLamp) {
          light.intensity = 0.35 + nightFactor * 4.0;
        } else {
          light.intensity = 1.6 + nightFactor * 1.6 + Math.sin(elapsed * 7 + item.uid) * 0.2;
        }
      }

      // Animated fireplace / bread oven / stove / forge flame flicker
      if (m.userData.flameMesh) {
        const fl = 1 + Math.sin(elapsed * 11 + item.uid) * 0.14;
        m.userData.flameMesh.scale.y = (item.id === 'fireplace' ? 1.35 : 1.0) * fl;
      }

      // Functional Traffic Light cycle (Green -> Orange -> Red)
      if (item.def.trafficLight && m.userData.redLens) {
        m.userData.greenLens.material.color.setHex(isGreen ? 0x22c55e : 0x10331d);
        m.userData.yellowLens.material.color.setHex(isYellow ? 0xf59e0b : 0x452d07);
        m.userData.redLens.material.color.setHex(isRed ? 0xef4444 : 0x421010);
      }

      // Smoothly swinging interactive Door
      if (m.userData.doorPivot) {
        const targetAng = m.userData.doorOpen ? Math.PI * 0.48 : 0;
        m.userData.doorAngle += (targetAng - m.userData.doorAngle) * Math.min(1, dt * 10);
        m.userData.doorPivot.rotation.y = m.userData.doorAngle;
      }

      // Gentle Town Hall Flag wind wave
      if (m.userData.flagPivot) {
        m.userData.flagPivot.rotation.y = Math.sin(elapsed * 3.2 + item.uid) * 0.22;
      }

      // Automatic Car Wash rotating blue brush rollers + cleaning vehicles passing underneath!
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
      this.highlightBox.visible = false;
      return;
    }

    if (this.subMode === 'demolish' || this.subMode === 'pipette') {
      this.previewGroup.visible = false;
      this.holoGridGroup.visible = false;
      const target = this._findAimedObject(player, this.subMode === 'pipette');
      this.aimedTarget = target;
      if (target) {
        this.highlightBox.visible = true;
        this.highlightBox.position.set(target.x, target.y + target.sy * 0.5, target.z);
        this.highlightBox.rotation.set(0, target.rotY, 0);
        this.highlightBox.scale.set(target.sx + 0.14, target.sy + 0.14, target.sz + 0.14);
        this.highlightEdgeMat.color.setHex(this.subMode === 'pipette' ? 0x38bdf8 : 0xef4444);
      } else {
        this.highlightBox.visible = false;
      }
      return;
    }

    this.highlightBox.visible = false;
    const def = getBuildingDef(this.selectedId);
    const fwd = player.getForwardVector();
    const maxSpan = Math.max(def.size[0], def.size[2]);
    const placeDist = Math.max(3.0, Math.min(6.2, maxSpan * 0.9 + 2.1));

    let tx = player.position.x + fwd.x * placeDist;
    let tz = player.position.z + fwd.z * placeDist;

    if (this.gridSnap) {
      const step = def.snapStep || 1.0;
      tx = Math.round(tx / step) * step;
      tz = Math.round(tz / step) * step;
    }

    const ty = this._getPlacementElevation(def, tx, tz, player.position.y);
    this.previewPos.set(tx, ty, tz);

    this.previewGroup.visible = true;
    this.previewGroup.position.set(tx, ty + Math.sin(elapsed * 4.5) * 0.015, tz);
    this.previewGroup.rotation.y = this.rotationY;

    this.holoGridGroup.visible = true;
    this.holoGridGroup.position.set(Math.round(tx), ty, Math.round(tz));
    const useFine = this.gridSnap && (def.snapStep || 1.0) <= 0.5;
    this.gridCoarse.visible = !useFine;
    this.gridFine.visible = useFine;

    const validation = this._validatePlacement(def, tx, ty, tz, player, chunkManager, vehicleManager);
    this.previewValid = validation.valid;
    this.previewReason = validation.reason;

    if (validation.valid) {
      this.holoFillMat.color.setHex(0x38bdf8);
      this.holoEdgeMat.color.setHex(0x93e5ff);
      this.dirArrowMat.color.setHex(0xfde047);
    } else {
      this.holoFillMat.color.setHex(0xef4444);
      this.holoEdgeMat.color.setHex(0xfca5a5);
      this.dirArrowMat.color.setHex(0xfca5a5);
    }
  }

  _validatePlacement(def, x, y, z, player, chunkManager, vehicleManager) {
    if (isInQuarryPit(x, z)) {
      return { valid: false, reason: 'Impossible dans la carrière' };
    }

    const { hx, hz } = this._getRotatedHalfExtents(def.size[0], def.size[2], this.rotationY);
    const sy = def.size[1];

    // Slope check when placing directly on natural ground (relaxed for heavy Foundations!)
    const groundY = getTerrainHeight(x, z);
    const onNaturalGround = Math.abs(y - groundY) < 0.35;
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
      const maxAllowedSlope = def.allowSlope ? 2.4 : def.groundFlush ? 1.05 : 0.95;
      if (maxH - minH > maxAllowedSlope) {
        return { valid: false, reason: 'Terrain trop pentu (utilise une Fondation)' };
      }
    }

    // Prevent spawning solid blocks directly on top of the player's body
    if (!def.noSolidBlock && !def.walkable) {
      const overlapPX = Math.abs(x - player.position.x) < hx + player.radius * 0.7;
      const overlapPZ = Math.abs(z - player.position.z) < hz + player.radius * 0.7;
      const overlapPY = y < player.position.y + 1.6 && y + sy > player.position.y + 0.1;
      if (overlapPX && overlapPZ && overlapPY) {
        return { valid: false, reason: 'Trop proche du joueur' };
      }
    }

    // Vehicles overlap check (allow ground roads & drive-through canopies/car washes!)
    if (!def.noSolidBlock && vehicleManager.hasVehicleAt(x, z, Math.max(hx, hz) * 0.85)) {
      return { valid: false, reason: 'Collision avec un véhicule' };
    }

    // 3D AABB overlap check against existing placed structures (allowing flush side-by-side & vertical stacking!)
    const eps = 0.08;
    for (const b of this.placed) {
      // Allow placing furniture/props inside drive-through canopy / drain spaces
      if (def.groundFlush && !b.def.groundFlush) continue;
      if (b.def.groundFlush && !def.groundFlush) continue;
      if (b.id === 'gas_canopy' || def.id === 'gas_canopy') continue;

      const bExt = this._getRotatedHalfExtents(b.sx, b.sz, b.rotY);
      const ovX = Math.abs(x - b.x) < hx + bExt.hx - eps;
      const ovZ = Math.abs(z - b.z) < hz + bExt.hz - eps;
      const ovY = y < b.y + b.sy - eps && y + sy > b.y + eps;
      if (ovX && ovZ && ovY) {
        return { valid: false, reason: 'Collision avec un élément existant' };
      }
    }

    // Natural trees / quarry blocks obstacle check
    if (onNaturalGround && chunkManager.hasObstacleAt(x, z, Math.max(hx, hz) * 0.85)) {
      return { valid: false, reason: 'Obstacle naturel sur la zone' };
    }

    // Resource check (bypassed cleanly in Free Build Mode: Coût 0!)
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
      } else if (target.mesh) {
        this.placedGroup.remove(target.mesh);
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
      starter,
      def
    };

    if (def.instanced) {
      this.instancedPool.add(record);
    } else {
      const mesh = createBuildingMesh(id, resolvedMat);
      mesh.position.set(record.x, record.y, record.z);
      mesh.rotation.y = record.rotY;
      this.placedGroup.add(mesh);
      record.mesh = mesh;
    }

    this.placed.push(record);
    return record;
  }

  // --- Walkable Surfaces, Stairs, Climbable Ladders & Collisions ---

  /**
   * Returns the highest walkable floor height at (x, z) reachable from currentY
   * (supports Foundations, Bricks, Slabs, Roads, Sidewalks, and smooth Stairs!).
   */
  getWalkableFloorHeight(x, z, currentY) {
    let bestY = getTerrainHeight(x, z);

    for (const b of this.placed) {
      if (!b.def.walkable) continue;
      // Transform (x, z) into block's local space to check exact rotated footprint
      const dx = x - b.x;
      const dz = z - b.z;
      const cosR = Math.cos(-b.rotY);
      const sinR = Math.sin(-b.rotY);
      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;

      if (Math.abs(lx) > b.sx * 0.5 + 0.12 || Math.abs(lz) > b.sz * 0.5 + 0.12) continue;

      let surfaceY = b.y + b.sy;
      if (b.def.isStairs) {
        // Ascends smoothly from front (+sz/2 -> 0) to back (-sz/2 -> sy)
        const progress = Math.max(0, Math.min(1, (b.sz * 0.5 - lz) / b.sz));
        surfaceY = b.y + progress * b.sy;
      }

      if (surfaceY <= currentY + 0.65 && surfaceY > bestY) {
        bestY = surfaceY;
      }
    }
    return bestY;
  }

  /**
   * Automatically climbs vertical wall ladders when the pioneer presses forward into one.
   */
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

  /**
   * Precise oriented-box collision resolution for Player and Vehicles.
   * Allows driving/walking smoothly over roads, foundations, stairs, and through open doors & car washes.
   */
  resolveCollisions(pos, entityRadius, entityY = pos.y) {
    for (const b of this.placed) {
      if (b.def.noSolidBlock) continue;
      // Open interactive doors allow walking straight through!
      if (b.mesh?.userData?.doorOpen) continue;
      // Allow walking on top of foundations/bricks/slabs/stairs without horizontal pushback
      if (b.def.walkable && entityY >= b.y + b.sy - 0.52) continue;
      if (b.def.isStairs && entityY >= b.y - 0.25) continue;
      // Vertical bounds check (skip blocks completely above head or below feet)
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
          // Inside box: push out along shallowest axis
          const penX = hx - Math.abs(lx) + entityRadius;
          const penZ = hz - Math.abs(lz) + entityRadius;
          if (penX < penZ) pushLx = lx >= 0 ? penX : -penX;
          else pushLz = lz >= 0 ? penZ : -penZ;
        }
        // Rotate push vector back to world space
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

  // --- Guild Progression Helpers (100% backward compatible!) ---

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

  // --- Complete SaveManager Persistence (x, y, z, rotY, category, material) ---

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
