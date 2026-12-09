import * as THREE from 'three';
import {
  RESOURCE_META,
  createToonMaterial,
  getInkBacksideMaterial,
  SoundFX
} from './utils/ProceduralAssets.js';
import { ChunkManager, getTerrainHeight } from './world/ChunkManager.js';
import { Player } from './entities/Player.js';
import { VehicleManager } from './entities/Vehicles.js';
import { BuildingSystem } from './systems/BuildingSystem.js';
import { CraftingSystem } from './systems/CraftingSystem.js';
import { SaveManager } from './systems/SaveManager.js';
import { TouchControls } from './ui/TouchControls.js';
import { HUD } from './ui/HUD.js';

const MAX_DROPS = 140;
const MAX_PARTICLES = 120;

class VoxelGuildGame {
  constructor() {
    this.started = false;
    this.paused = false;
    this.elapsed = 0;
    this.dayTime = 0.27; // Warm golden sunlit morning
    this.autoSaveTimer = 0;
    this.vacuumFullToastCooldown = 0;

    // Camera state (TPS 3rd-person orbit & FPS 1st-person subjective/cockpit)
    this.cameraMode = 'tps'; // restored from SaveManager below
    this.cameraYaw = Math.PI * 1.48; // Looking across camp toward the open-pit quarry
    this.cameraPitch = 0.44;
    this.fpsPitch = 0.06;
    this.vehicleLookYaw = 0;
    this.vehicleLookPitch = 0.04;
    this.cameraDistance = 10.5;
    this.cameraShake = 0;
    this._camTarget = new THREE.Vector3();
    this._camDesired = new THREE.Vector3();
    this._fpsCamPos = new THREE.Vector3();
    this._fpsCamQuat = new THREE.Quaternion();
    this._flipYQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    this._lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._lookQuat = new THREE.Quaternion();
    this._nozzlePos = new THREE.Vector3();
    this._dummy = new THREE.Object3D();
    this._zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    this._tmpColor = new THREE.Color();

    this.sound = new SoundFX();
    this.saveManager = new SaveManager();
    this.cameraMode = this.saveManager.loadCameraMode();
    const savedFreeBuild = this.saveManager.loadFreeBuildMode();

    this._initRendererAndScene();
    this._initLightingAndSky();
    this._initClouds();
    this._initDropsAndParticles();
    this._initTargetHighlight();

    // Core game systems
    this.chunkManager = new ChunkManager(this.scene);
    this.player = new Player(this.scene);
    this.player.attachCamera(this.camera);
    this.vehicleManager = new VehicleManager(this.scene);
    this.buildingSystem = new BuildingSystem(this.scene);
    this.buildingSystem.setFreeBuildMode(savedFreeBuild);
    this.craftingSystem = new CraftingSystem(this.player, this.vehicleManager, this.buildingSystem);

    // Pre-stream initial chunks around base camp for live title screen backdrop
    this.chunkManager.update(this.player.position, 0.016, 0);

    this._initControlsAndHUD();
    this.hud.updateCameraModeUI(this.cameraMode);
    this.hud.updateFreeBuildButton(savedFreeBuild);

    // Responsive resize handling (iPhone rotation & Safari dynamic toolbar)
    window.addEventListener('resize', () => this._onResize());
    this._onResize();

    this.lastTime = performance.now();
    requestAnimationFrame((t) => this._loop(t));
  }

  _initRendererAndScene() {
    const container = document.getElementById('game-container');
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false
    });
    // Strict iPhone 16e mobile performance cap
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8fd0ee);
    this.scene.fog = new THREE.Fog(0xa4d7ee, 48, 108);

    this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.12, 165);
    this.scene.add(this.camera);
  }

  _initLightingAndSky() {
    this.hemiLight = new THREE.HemisphereLight(0xd9f1ff, 0x806a4d, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d0, 1.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 1024;
    this.sunLight.shadow.mapSize.height = 1024;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const d = 36;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle warm rim fill light for crisp cel-shaded contrast
    this.rimLight = new THREE.DirectionalLight(0xffcf8b, 0.35);
    this.rimLight.position.set(-20, 16, -24);
    this.scene.add(this.rimLight);

    // Stylized Sun Disc floating in sky
    this.sunDisc = new THREE.Mesh(
      new THREE.IcosahedronGeometry(3.4, 1),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false })
    );
    this.scene.add(this.sunDisc);
  }

  /**
   * Instanced stylized cel-shaded voxel clouds drifting lazily overhead.
   */
  _initClouds() {
    const count = 24;
    const cloudGeo = new THREE.BoxGeometry(1, 1, 1);
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88
    });
    this.cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, count);
    this.cloudData = [];
    for (let i = 0; i < count; i++) {
      this.cloudData.push({
        ox: ((i * 37) % 160) - 80,
        oz: ((i * 53) % 160) - 80,
        y: 28 + (i % 4) * 3.5,
        sx: 6 + (i % 5) * 2.8,
        sy: 1.6 + (i % 3) * 0.7,
        sz: 4 + (i % 4) * 2.1,
        speed: 0.55 + (i % 3) * 0.25
      });
    }
    this.scene.add(this.cloudMesh);
  }

  /**
   * InstancedMesh pools for collectible resource blocks and mining debris particles
   * (zero GC pauses and minimal draw calls for 60 FPS on iPhone 16e).
   */
  _initDropsAndParticles() {
    const dropGeo = new THREE.BoxGeometry(0.36, 0.36, 0.36);
    const dropMat = createToonMaterial({ color: 0xffffff });
    this.dropMesh = new THREE.InstancedMesh(dropGeo, dropMat, MAX_DROPS);
    this.dropOutlineMesh = new THREE.InstancedMesh(dropGeo, getInkBacksideMaterial(), MAX_DROPS);
    this.dropMesh.castShadow = true;
    this.dropMesh.frustumCulled = false;
    this.dropOutlineMesh.frustumCulled = false;

    this.drops = [];
    for (let i = 0; i < MAX_DROPS; i++) {
      this.dropMesh.setMatrixAt(i, this._zeroMat);
      this.dropOutlineMesh.setMatrixAt(i, this._zeroMat);
      this.dropMesh.setColorAt(i, this._tmpColor.setHex(0xffffff));
    }
    this.dropMesh.instanceMatrix.needsUpdate = true;
    this.dropOutlineMesh.instanceMatrix.needsUpdate = true;
    if (this.dropMesh.instanceColor) this.dropMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.dropMesh, this.dropOutlineMesh);

    const partGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.particles = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particleMesh.setMatrixAt(i, this._zeroMat);
      this.particleMesh.setColorAt(i, this._tmpColor.setHex(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.particleMesh);
  }

  _initTargetHighlight() {
    const ringGeo = new THREE.RingGeometry(0.92, 1.18, 18);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide
    });
    this.targetRing = new THREE.Mesh(ringGeo, ringMat);
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);
  }

  _initControlsAndHUD() {
    this.hud = new HUD({
      onStartGame: (loadSaved) => this._startGame(loadSaved),
      onSelectTool: (tool) => this._selectTool(tool),
      onMountToggle: () => this._toggleMountVehicle(),
      onOpenTransfer: () => this._openTransferModal(),
      onOpenCraft: () => this._openCraftModal(),
      onRefreshCraftModal: () => this._refreshCraftModal(),
      onCraftRecipe: (id) => this._craftRecipe(id),
      onBuildToggle: () => this._toggleBuildMode(),
      onBuildExit: () => {
        if (!this.buildingSystem.active) return;
        this.sound.playUI();
        this.buildingSystem.setActive(false);
        this.player.setTool('pickaxe');
      },
      onSelectBuildTab: (tabId) => {
        this.sound.playUI();
        this.buildingSystem.setActiveTab(tabId);
      },
      onSelectBuilding: (id) => {
        this.sound.playUI();
        this.buildingSystem.selectBuilding(id);
      },
      onSelectVariant: (variantId) => {
        this.sound.playUI();
        this.buildingSystem.selectVariant(variantId);
      },
      onStartBuildWithItem: (id) => {
        this.sound.playUI();
        this.player.setTool('hammer');
        this.buildingSystem.setActive(true);
        this.buildingSystem.selectBuilding(id);
      },
      onSnapToggle: () => {
        this.sound.playUI();
        const snapped = this.buildingSystem.toggleGridSnap();
        this.hud.showToast(snapped ? 'Aimant : ON (Face-à-face + Grille intelligente)' : 'Aimant : OFF (Placement libre)');
      },
      onRotateBuild: () => {
        this.sound.playUI();
        this.buildingSystem.rotatePreview();
      },
      onHeightUp: () => {
        this.sound.playUI();
        const h = this.buildingSystem.adjustManualHeight(0.5);
        this.hud.showToast(`Hauteur manuelle : ${h >= 0 ? '+' : ''}${h.toFixed(1)} u`);
      },
      onHeightDown: () => {
        this.sound.playUI();
        const h = this.buildingSystem.adjustManualHeight(-0.5);
        this.hud.showToast(`Hauteur manuelle : ${h >= 0 ? '+' : ''}${h.toFixed(1)} u`);
      },
      onHeightReset: () => {
        this.sound.playUI();
        this.buildingSystem.resetManualHeight();
        this.hud.showToast('Hauteur manuelle réinitialisée (0.0)');
      },
      onPipetteToggle: () => {
        this.sound.playUI();
        const next = !this.buildingSystem.pipetteMode;
        this.buildingSystem.setPipetteMode(next);
        if (next) this.hud.showToast('Pipette activée : vise un élément puis appuie sur COPIER');
      },
      onDemolishToggle: () => {
        this.sound.playUI();
        this.buildingSystem.setDemolishMode(!this.buildingSystem.demolishMode);
      },
      onInteract: () => this._triggerNearbyInteraction(),
      onToggleFreeBuild: () => this._setFreeBuildMode(!this.buildingSystem.freeBuildMode, true),
      onHeadlightsToggle: () => this._toggleHeadlights(),
      onEmptyVacuum: () => {
        const moved = this.player.emptyVacuumToInventory();
        if (moved > 0) {
          this.sound.playUI();
          this.hud.showToast(`${moved} blocs transférés dans le Sac !`, 'success');
          this._autoSave();
        } else {
          this.hud.showToast('Sac plein ! Transfère vers la Charrette ou le 4x4.', 'warn');
        }
      },
      onTransferAction: (mode, vehicle) => this._handleTransferAction(mode, vehicle),
      onSaveLocal: () => {
        const res = this.saveManager.saveLocal(this._getSaveContext());
        this.sound.playUI();
        this.hud.showToast(res.ok ? 'Partie sauvegardée localement !' : 'Échec de sauvegarde', res.ok ? 'success' : 'warn');
      },
      onExportJson: () => {
        const res = this.saveManager.exportToJsonFile(this._getSaveContext());
        this.sound.playCraft();
        this.hud.showToast(`Exporté : ${res.filename} (prêt pour Google Drive !)`, 'success');
      },
      onImportJson: async (file) => {
        const res = await this.saveManager.importFromJsonFile(file);
        if (!res.ok) {
          this.hud.showToast(res.error || 'Import échoué', 'warn');
          return;
        }
        this.saveManager.applySnapshot(res.snapshot, this._getRestoreContext());
        this.chunkManager.update(this.player.position, 0.016, this.elapsed);
        this.sound.playCraft();
        this.hud.closeModals();
        this.hud.showToast('Sauvegarde importée avec succès !', 'success');
      },
      onToggleSound: () => {
        this.sound.setMuted(!this.sound.muted);
        this.hud.updateSoundButton(this.sound.muted);
      },
      onAdvanceTime: () => {
        this.sound.playUI();
        this.dayTime = (this.dayTime + 0.22) % 1;
        this.hud.showToast('Cycle lumineux avancé');
      },
      onSandboxUnlock: () => this._activateSandboxPreview(),
      onSetCameraMode: (mode) => this._setCameraMode(mode, true),
      onResetGame: () => this._resetGame(),
      onModalClosed: () => {
        this.paused = false;
      }
    });

    this.hud.setHasSaveOnTitle(this.saveManager.hasLocalSave());

    this.controls = new TouchControls({
      onActionPress: () => this._onPrimaryActionPress(),
      onActionRelease: () => this._onPrimaryActionRelease(),
      onCanvasTap: () => {
        if (!this.started || this.hud.activeModal) return;
        if (this.buildingSystem.active) {
          this._confirmBuildingAction();
        } else if (this.player.activeTool === 'pickaxe') {
          this.player.tryStartSwing();
        }
      },
      onSelectTool: (tool) => this._selectTool(tool),
      onMountToggle: () => {
        // Smart E key: interact with nearby door/bed/gas pump if on foot & not right next to a vehicle, else mount/dismount
        if (!this.player.mountedVehicle && !this.buildingSystem.active) {
          const inter = this.buildingSystem.getNearbyInteractive(this.player.position, false);
          if (inter) {
            this._triggerNearbyInteraction();
            return;
          }
        }
        this._toggleMountVehicle();
      },
      onBuildToggle: () => this._toggleBuildMode(),
      onCraftToggle: () => this._openCraftModal(),
      onTrunkToggle: () => this._openTransferModal(),
      onRotateBuild: () => {
        if (this.buildingSystem.active) {
          this.sound.playUI();
          this.buildingSystem.rotatePreview();
        }
      },
      onSnapToggle: () => {
        if (this.buildingSystem.active) {
          this.sound.playUI();
          this.buildingSystem.toggleGridSnap();
        }
      },
      onPipetteToggle: () => {
        if (this.buildingSystem.active) {
          this.sound.playUI();
          this.buildingSystem.setPipetteMode(!this.buildingSystem.pipetteMode);
        }
      },
      onDemolishToggle: () => {
        if (this.buildingSystem.active) {
          this.sound.playUI();
          this.buildingSystem.setDemolishMode(!this.buildingSystem.demolishMode);
        }
      },
      onHeightUp: () => {
        if (this.buildingSystem.active) {
          this.sound.playUI();
          const h = this.buildingSystem.adjustManualHeight(0.5);
          this.hud.showToast(`Hauteur manuelle : ${h >= 0 ? '+' : ''}${h.toFixed(1)} u`);
        }
      },
      onHeightDown: () => {
        if (this.buildingSystem.active) {
          this.sound.playUI();
          const h = this.buildingSystem.adjustManualHeight(-0.5);
          this.hud.showToast(`Hauteur manuelle : ${h >= 0 ? '+' : ''}${h.toFixed(1)} u`);
        }
      },
      onHeadlightsToggle: () => this._toggleHeadlights(),
      onCameraModeToggle: () => {
        if (!this.started) return;
        this._setCameraMode(this.cameraMode === 'fps' ? 'tps' : 'fps', true);
      },
      onPauseToggle: () => {
        if (!this.started) return;
        if (this.hud.activeModal) {
          this.hud.closeModals();
        } else {
          this.hud.openModal('pause');
        }
      }
    });
  }

  _setCameraMode(mode, notify = true) {
    const next = mode === 'fps' ? 'fps' : 'tps';
    this.cameraMode = next;
    this.saveManager.saveCameraMode(next);
    this.hud.updateCameraModeUI(next);

    // Adjust comfortable FOV (slightly wider in FPS for mobile screens)
    this.camera.fov = next === 'fps' ? 66 : 56;
    this.camera.updateProjectionMatrix();

    this.vehicleLookYaw = 0;
    this.vehicleLookPitch = 0.04;

    if (this.started) {
      if (next === 'fps' && !this.player.mountedVehicle) {
        // Align FPS look direction cleanly to the pioneer's current facing
        this.cameraYaw = this.player.rotationY - Math.PI;
        this.fpsPitch = 0.06;
      } else if (next === 'tps' && this.player.mountedVehicle) {
        this.cameraYaw = this.player.mountedVehicle.rotationY + Math.PI;
        this.cameraPitch = 0.4;
      }
      this.player.setFirstPersonMode(next === 'fps');
      this.hud.setFpsCrosshairVisible(next === 'fps' && !this.player.mountedVehicle);
      this._autoSave();
    }

    if (notify) {
      this.sound.playUI();
      if (this.started) {
        this.hud.showToast(
          next === 'fps' ? 'Caméra : Vue FPS (1re personne)' : 'Caméra : Vue TPS (3e personne)',
          'info'
        );
      }
    }
  }

  _startGame(loadSaved) {
    this.sound.unlock();
    this.sound.playCraft();

    const selectedMenuMode = this.cameraMode;
    if (loadSaved) {
      const saved = this.saveManager.loadLocal();
      if (saved) {
        this.saveManager.applySnapshot(saved, this._getRestoreContext());
        this.chunkManager.update(this.player.position, 0.016, this.elapsed);
      }
    } else {
      this.saveManager.clearLocal();
    }

    // Respect the TPS/FPS choice the player just selected on the Main Menu
    this.started = true;
    this.cameraYaw = Math.PI * 1.48;
    this.cameraPitch = 0.44;
    this.fpsPitch = 0.06;
    this._setCameraMode(selectedMenuMode, false);
    this.hud.hideTitleScreen();
    this.hud.showToast(
      loadSaved ? 'Progression restaurée ! Bienvenue dans VoxelGuild.' : 'Bienvenue ! La Carrière se trouve à l\'Est →',
      'success'
    );
  }

  _selectTool(tool) {
    if (!this.started || this.player.mountedVehicle) return;
    this.sound.playUI();
    if (tool === 'hammer') {
      this.player.setTool('hammer');
      this.buildingSystem.setActive(true);
    } else {
      this.buildingSystem.setActive(false);
      this.player.setTool(tool);
    }
    this.sound.setVacuumSound(false);
  }

  _toggleBuildMode() {
    if (!this.started) return;
    if (this.player.mountedVehicle) {
      this.hud.showToast('Descends du véhicule pour construire !', 'warn');
      return;
    }
    this.sound.playUI();
    const next = !this.buildingSystem.active;
    this.buildingSystem.setActive(next);
    this.player.setTool(next ? 'hammer' : 'pickaxe');
    this.sound.setVacuumSound(false);
  }

  _onPrimaryActionPress() {
    if (!this.started || this.hud.activeModal || this.player.mountedVehicle) return;
    this.sound.unlock();

    if (this.buildingSystem.active) {
      this._confirmBuildingAction();
      return;
    }

    if (this.player.activeTool === 'pickaxe') {
      this.player.tryStartSwing();
    } else if (this.player.activeTool === 'vacuum') {
      this.player.isVacuuming = true;
      this.sound.setVacuumSound(true);
    }
  }

  _onPrimaryActionRelease() {
    this.player.isVacuuming = false;
    this.sound.setVacuumSound(false);
  }

  _setFreeBuildMode(enabled, notify = true) {
    const val = Boolean(enabled);
    this.buildingSystem.setFreeBuildMode(val);
    this.saveManager.saveFreeBuildMode(val);
    this.hud.updateFreeBuildButton(val);
    if (notify) {
      this.sound.playUI();
      this.hud.showToast(
        val ? 'Mode Build Libre activé : Coût 0 sur tout le catalogue !' : 'Mode Build Normal : coûts en ressources actifs.',
        val ? 'success' : 'info'
      );
      this._autoSave();
    }
  }

  _triggerNearbyInteraction() {
    if (!this.started || this.hud.activeModal || this.buildingSystem.active) return;
    const focus = this.player.mountedVehicle ? this.player.mountedVehicle.position : this.player.position;
    const inter = this.buildingSystem.getNearbyInteractive(focus, Boolean(this.player.mountedVehicle));
    if (!inter) return;

    const res = this.buildingSystem.triggerInteraction(inter, {
      player: this.player,
      vehicleManager: this.vehicleManager,
      setDayTime: (t) => {
        this.dayTime = t;
      }
    });
    if (!res) return;

    if (res.type === 'gas' || res.type === 'bed') {
      this.sound.playCraft();
      this._spawnParticles(
        new THREE.Vector3(inter.item.x, inter.item.y + 1.4, inter.item.z),
        res.type === 'gas' ? 0xfde047 : 0x93e5ff,
        14
      );
      this.hud.showToast(res.message, 'success');
    } else if (res.type === 'warn') {
      this.sound.playHit('stone', true);
      this.hud.showToast(res.message, 'warn');
    } else {
      this.sound.playUI();
      this.hud.showToast(res.message, 'info');
    }
  }

  _confirmBuildingAction() {
    const res = this.buildingSystem.confirmAction(this.player, this.vehicleManager);
    if (!res.ok) {
      if (res.message) this.hud.showToast(res.message, 'warn');
      this.sound.playHit('stone', true);
      return;
    }

    if (res.action === 'place') {
      this.sound.playBuild();
      this._spawnParticles(
        new THREE.Vector3(res.item.x, res.item.y + 0.8, res.item.z),
        0x38bdf8,
        12
      );
      this.hud.showToast(`${res.def.name} posé !`, 'success');
      this._autoSave();
    } else if (res.action === 'pipette') {
      this.sound.playUI();
      this.hud.showToast(`Pipette : ${res.def.name} copié !`, 'info');
    } else if (res.action === 'demolish') {
      this.sound.playUI();
      this.hud.showToast(
        this.buildingSystem.freeBuildMode
          ? `${res.name} supprimé`
          : `${res.name} supprimé (100% remboursé)`,
        'info'
      );
      this._autoSave();
    }
  }

  _toggleMountVehicle() {
    if (!this.started || this.hud.activeModal) return;
    this.sound.unlock();

    if (this.player.mountedVehicle) {
      const veh = this.player.mountedVehicle;
      const dismountPos = veh.getDismountPosition();
      this.player.setMounted(null);
      this.player.position.copy(dismountPos);
      this.vehicleLookYaw = 0;
      this.vehicleLookPitch = 0.04;
      if (this.cameraMode === 'fps') {
        this.cameraYaw = this.player.rotationY - Math.PI;
        this.fpsPitch = 0.06;
      }
      this.hud.setFpsCrosshairVisible(this.cameraMode === 'fps');
      this.sound.playUI();
      this.hud.showToast(`Descendu : ${veh.name}`);
      this._autoSave();
      return;
    }

    const near = this.vehicleManager.getNearestVehicle(this.player.position, 5.2, true);
    if (!near) return;
    if (!near.unlocked) {
      this.hud.showToast('Crafte le Fourgon 4x4 à l\'Atelier / Forge !', 'warn');
      return;
    }

    this.buildingSystem.setActive(false);
    this.player.isVacuuming = false;
    this.sound.setVacuumSound(false);
    this.player.setMounted(near);
    this.vehicleLookYaw = 0;
    this.vehicleLookPitch = 0.04;
    if (this.cameraMode === 'tps') {
      this.cameraYaw = near.rotationY + Math.PI;
    }
    this.hud.setFpsCrosshairVisible(false);
    this.sound.playUI();
    this.hud.showToast(`Conduite : ${near.name} (Coffre ${near.getCargoTotal()}/${near.capacity})`, 'success');
  }

  _toggleHeadlights() {
    const veh = this.player.mountedVehicle;
    if (!veh || !veh.hasHeadlights) return;
    veh.setHeadlights(!veh.headlightsOn);
    this.sound.playUI();
    this.hud.showToast(veh.headlightsOn ? 'Phares 4x4 allumés 🔦' : 'Phares 4x4 éteints');
  }

  _openTransferModal() {
    if (!this.started) return;
    const veh = this.player.mountedVehicle || this.vehicleManager.getNearestVehicle(this.player.position, 6.2, false);
    if (!veh) {
      this.hud.showToast('Approche-toi d\'un véhicule pour ouvrir le coffre.', 'warn');
      return;
    }
    this.sound.playUI();
    this.controls.resetAll();
    this.player.isVacuuming = false;
    this.sound.setVacuumSound(false);
    this.hud.renderTransferModal(this.player, veh);
    this.hud.openModal('transfer');
  }

  _handleTransferAction(mode, vehicle) {
    if (!vehicle) return;
    let moved = 0;
    if (mode === 'vacToVeh') {
      moved = this.vehicleManager.transferVacuumToVehicle(this.player, vehicle);
    } else if (mode === 'bagToVeh') {
      moved = this.vehicleManager.transferInventoryToVehicle(this.player, vehicle);
    } else if (mode === 'allToVeh') {
      moved = this.vehicleManager.transferAllToVehicle(this.player, vehicle);
    } else if (mode === 'vehToBag') {
      moved = this.vehicleManager.transferVehicleToInventory(this.player, vehicle);
    } else if (mode === 'vacToBag') {
      moved = this.player.emptyVacuumToInventory();
    }

    this.sound.playUI();
    this.hud.renderTransferModal(this.player, vehicle);
    if (moved > 0) {
      this.hud.showToast(`${moved} blocs transférés !`, 'success');
      this._autoSave();
    } else {
      this.hud.showToast('Rien à transférer ou destination pleine.', 'warn');
    }
  }

  _openCraftModal() {
    if (!this.started) return;
    this.sound.playUI();
    this.controls.resetAll();
    this.player.isVacuuming = false;
    this.sound.setVacuumSound(false);
    this._refreshCraftModal();
    this.hud.openModal('craft');
  }

  _refreshCraftModal() {
    const stationInfo = this.buildingSystem.getNearbyStation(this.player.position);
    this.hud.renderCraftModal(this.craftingSystem, stationInfo);
  }

  _craftRecipe(recipeId) {
    const res = this.craftingSystem.craft(recipeId);
    if (!res.ok) {
      this.sound.playHit('stone', true);
      this.hud.showToast(res.message, 'warn');
      return;
    }
    this.sound.playCraft();
    this._spawnParticles(
      new THREE.Vector3(this.player.position.x, this.player.position.y + 1.4, this.player.position.z),
      0xfde047,
      18
    );
    if (recipeId === 'van_4x4') {
      this._spawnParticles(
        new THREE.Vector3(this.vehicleManager.van.position.x, this.vehicleManager.van.position.y + 1.5, this.vehicleManager.van.position.z),
        0x38bdf8,
        24
      );
    }
    this.hud.showToast(`Fabriqué : ${res.recipe.name} !`, 'success');
    this._refreshCraftModal();
    this._autoSave();
  }

  _activateSandboxPreview() {
    this.player.setPickaxeTier(3);
    this.player.setVacuumLevel(2);
    this.vehicleManager.unlockVan();
    const grant = { wood: 20, stone: 20, iron: 18, crystal: 14 };
    for (const [key, amount] of Object.entries(grant)) {
      const addedBag = this.player.addToInventory(key, amount);
      const rem = amount - addedBag;
      if (rem > 0) this.player.addToVacuum(key, rem);
    }
    this.sound.playCraft();
    this.hud.closeModals();
    this.hud.showToast('Mode Bac à Sable : 4x4, Pioche Tech & Ressources débloqués !', 'success');
    this._autoSave();
  }

  _resetGame() {
    this.saveManager.clearLocal();
    window.location.reload();
  }

  // --- Mining, Drops & Vacuum Suction ---

  _onPickaxeImpact() {
    const fwd = this.player.getForwardVector();
    const target = this.chunkManager.findTargetNode(this.player.position, fwd, 4.1);
    if (!target) return;

    const stats = this.player.getPickaxeStats();
    if (stats.maxResourceTier < target.tier) {
      this.sound.playHit(target.type, true);
      this._spawnParticles(new THREE.Vector3(target.x, target.y + 0.9, target.z), 0xfde047, 7);
      const reqName = target.tier === 2 ? 'Pioche en Fer Forgé (Tier 2)' : 'Pioche Tech Futuriste (Tier 3)';
      this.hud.showToast(`Minerai trop dur ! Requiert : ${reqName}`, 'warn');
      return;
    }

    const result = this.chunkManager.damageNode(target, stats.damage);
    if (!result) return;

    const meta = RESOURCE_META[target.type];
    this.cameraShake = Math.max(this.cameraShake, result.broken ? 0.24 : 0.11);
    this._spawnParticles(result.position, meta.color, result.broken ? 14 : 6);

    if (result.broken) {
      this.sound.playBreak(target.type);
      this._spawnResourceDrops(result.type, result.count, result.position);
      this._autoSave();
    } else {
      this.sound.playHit(target.type, false);
    }
  }

  _spawnResourceDrops(type, count, originPos) {
    const color = RESOURCE_META[type].color;
    for (let i = 0; i < count; i++) {
      if (this.drops.length >= MAX_DROPS) {
        // Recycle oldest drop cleanly
        this.drops.shift();
      }
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.9;
      const spd = 2.6 + Math.random() * 2.4;
      this.drops.push({
        type,
        color,
        pos: originPos.clone().add(new THREE.Vector3(0, 0.35, 0)),
        vel: new THREE.Vector3(Math.cos(ang) * spd, 4.4 + Math.random() * 2.2, Math.sin(ang) * spd),
        rot: Math.random() * Math.PI * 2,
        sucked: false
      });
    }
  }

  _spawnParticles(origin, colorHex, count = 8) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 4.2;
      this.particles.push({
        color: colorHex,
        pos: origin.clone(),
        vel: new THREE.Vector3(Math.cos(ang) * spd, 2.8 + Math.random() * 3.8, Math.sin(ang) * spd),
        life: 0.42 + Math.random() * 0.28,
        maxLife: 0.7
      });
    }
  }

  _updateDropsAndVacuum(dt) {
    if (this.vacuumFullToastCooldown > 0) this.vacuumFullToastCooldown -= dt;

    const vacuumActive = this.player.activeTool === 'vacuum' && this.player.isVacuuming && !this.player.mountedVehicle;
    const vacRange = this.player.getVacuumRange();
    const fwd = this.player.getForwardVector();
    if (vacuumActive) {
      this.player.getNozzleWorldPosition(this._nozzlePos);
    }

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.rot += dt * 3.4;

      let beingSucked = false;
      if (vacuumActive) {
        const dx = d.pos.x - this.player.position.x;
        const dz = d.pos.z - this.player.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < vacRange) {
          const inv = dist > 0.001 ? 1 / dist : 0;
          const dot = dx * inv * fwd.x + dz * inv * fwd.z;
          // Wide forward luminous vortex cone OR immediate close radius
          if (dot > 0.42 || dist < 3.0) {
            beingSucked = true;
            const toNozzleX = this._nozzlePos.x - d.pos.x;
            const toNozzleY = this._nozzlePos.y - d.pos.y;
            const toNozzleZ = this._nozzlePos.z - d.pos.z;
            const nDist = Math.hypot(toNozzleX, toNozzleY, toNozzleZ);

            if (nDist < 0.85) {
              const added = this.player.addToVacuum(d.type, 1);
              if (added > 0) {
                const fillRatio = this.player.getTotalVacuum() / Math.max(1, this.player.vacuumCapacity);
                this.sound.playVacuumPop(fillRatio);
                this.drops.splice(i, 1);
                continue;
              } else if (this.vacuumFullToastCooldown <= 0) {
                this.vacuumFullToastCooldown = 2.8;
                this.hud.showToast('Réservoir Aspirateur plein ! Vide-le dans ton Sac ou Véhicule.', 'warn');
              }
            } else {
              // Swirling spiral acceleration toward nozzle!
              const pullSpeed = 14.5 + (1 - Math.min(1, nDist / vacRange)) * 12;
              const invN = 1 / nDist;
              const swirl = 4.2 * Math.min(1, nDist / 3.5);
              // Perpendicular tangential vector around suction axis
              const perpX = -toNozzleZ * invN;
              const perpZ = toNozzleX * invN;
              d.vel.set(
                toNozzleX * invN * pullSpeed + perpX * swirl,
                toNozzleY * invN * pullSpeed + Math.sin(this.elapsed * 14 + i) * 1.4,
                toNozzleZ * invN * pullSpeed + perpZ * swirl
              );
              d.pos.addScaledVector(d.vel, dt);
            }
          }
        }
      }

      if (!beingSucked) {
        // Gravity + terrain bounce
        d.vel.y -= 15.5 * dt;
        d.pos.addScaledVector(d.vel, dt);

        const groundY = getTerrainHeight(d.pos.x, d.pos.z) + 0.22;
        if (d.pos.y < groundY) {
          d.pos.y = groundY;
          if (Math.abs(d.vel.y) > 1.2) {
            d.vel.y = -d.vel.y * 0.35;
          } else {
            d.vel.y = 0;
          }
          d.vel.x *= 0.8;
          d.vel.z *= 0.8;
        }

        // Gentle close-proximity hand pickup when walking directly over a block
        if (!this.player.mountedVehicle) {
          const pDist = Math.hypot(d.pos.x - this.player.position.x, d.pos.z - this.player.position.z);
          if (pDist < 1.05 && Math.abs(d.pos.y - this.player.position.y) < 1.6) {
            const added = this.player.addToInventory(d.type, 1);
            if (added > 0) {
              this.sound.playVacuumPop(0.35);
              this.drops.splice(i, 1);
              continue;
            }
          }
        }
      }
    }

    // Sync active drops to InstancedMesh + BackSide Ink Outline InstancedMesh
    for (let i = 0; i < MAX_DROPS; i++) {
      if (i < this.drops.length) {
        const d = this.drops[i];
        const bob = d.vel.y === 0 ? Math.sin(this.elapsed * 3.8 + i) * 0.06 : 0;
        this._dummy.position.set(d.pos.x, d.pos.y + bob, d.pos.z);
        this._dummy.rotation.set(d.rot * 0.6, d.rot, 0);
        this._dummy.scale.setScalar(1.0);
        this._dummy.updateMatrix();
        this.dropMesh.setMatrixAt(i, this._dummy.matrix);
        this.dropMesh.setColorAt(i, this._tmpColor.setHex(d.color));

        this._dummy.scale.setScalar(1.13);
        this._dummy.updateMatrix();
        this.dropOutlineMesh.setMatrixAt(i, this._dummy.matrix);
      } else {
        this.dropMesh.setMatrixAt(i, this._zeroMat);
        this.dropOutlineMesh.setMatrixAt(i, this._zeroMat);
      }
    }
    this.dropMesh.instanceMatrix.needsUpdate = true;
    this.dropOutlineMesh.instanceMatrix.needsUpdate = true;
    if (this.dropMesh.instanceColor) this.dropMesh.instanceColor.needsUpdate = true;

    // Update mining / build debris particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= 14.5 * dt;
      p.pos.addScaledVector(p.vel, dt);
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (i < this.particles.length) {
        const p = this.particles[i];
        const s = Math.max(0.05, p.life / p.maxLife);
        this._dummy.position.copy(p.pos);
        this._dummy.rotation.set(p.life * 8, p.life * 11, 0);
        this._dummy.scale.setScalar(s);
        this._dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this._dummy.matrix);
        this.particleMesh.setColorAt(i, this._tmpColor.setHex(p.color));
      } else {
        this.particleMesh.setMatrixAt(i, this._zeroMat);
      }
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Warm atmospheric day/light cycle with player-following sun shadows and sky fog.
   */
  _updateDayCycleAndAtmosphere(dt, focusPos) {
    // Gentle ~10 minute full cycle (user can also tap Sun button anytime)
    this.dayTime = (this.dayTime + dt * 0.0016) % 1;
    const sunAngle = this.dayTime * Math.PI * 2 - Math.PI * 0.25;
    const sunHeight = Math.sin(sunAngle); // -1..1
    const sunX = Math.cos(sunAngle) * 58;
    const sunY = Math.max(8, sunHeight * 58);
    const sunZ = Math.sin(sunAngle * 0.5) * 32 + 18;

    this.sunLight.position.set(focusPos.x + sunX, focusPos.y + sunY, focusPos.z + sunZ);
    this.sunLight.target.position.set(focusPos.x, focusPos.y, focusPos.z);
    this.sunLight.target.updateMatrixWorld();

    this.sunDisc.position.set(focusPos.x + sunX * 1.9, focusPos.y + Math.max(-10, sunHeight * 95), focusPos.z + sunZ * 1.9);

    const nightFactor = Math.max(0, Math.min(1, (-sunHeight + 0.15) * 1.45));
    const sunsetFactor = Math.max(0, 1 - Math.abs(sunHeight - 0.14) * 3.8);

    // Warm cel-shaded sky palette: daylight sky -> amber sunset -> cosy deep indigo night
    const daySky = new THREE.Color(0x88ccf0);
    const sunsetSky = new THREE.Color(0xf49d6e);
    const nightSky = new THREE.Color(0x1e2c4a);

    const skyCol = daySky.clone().lerp(sunsetSky, sunsetFactor * 0.78).lerp(nightSky, nightFactor);
    this.scene.background.copy(skyCol);
    this.scene.fog.color.copy(skyCol);

    const daySun = new THREE.Color(0xfff1d2);
    const setSun = new THREE.Color(0xff9c52);
    const moonSun = new THREE.Color(0x8bb6ff);
    this.sunLight.color.copy(daySun).lerp(setSun, sunsetFactor).lerp(moonSun, nightFactor);
    this.sunLight.intensity = 1.55 * (1 - nightFactor * 0.65);
    this.hemiLight.intensity = 0.88 * (1 - nightFactor * 0.45);

    // Drift instanced cel-shaded clouds lazily around focusPos
    for (let i = 0; i < this.cloudData.length; i++) {
      const c = this.cloudData[i];
      const wx = focusPos.x + (((c.ox + this.elapsed * c.speed + 80) % 160 + 160) % 160 - 80);
      const wz = focusPos.z + c.oz;
      this._dummy.position.set(wx, c.y, wz);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(c.sx, c.sy, c.sz);
      this._dummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;

    return nightFactor;
  }

  _updateCamera(dt, focusPos, isDriving) {
    if (!this.started) {
      // Live scenic orbit showcasing Base Camp, Wooden Cart & Terraced Quarry on Title Screen
      const orbitA = this.elapsed * 0.16 + 0.6;
      const cx = 6 + Math.cos(orbitA) * 23;
      const cz = 2 + Math.sin(orbitA) * 21;
      this.camera.position.set(cx, 12.5 + Math.sin(this.elapsed * 0.4) * 1.2, cz);
      this.camera.lookAt(8, 0.5, 0);
      return;
    }

    const camDelta = this.controls.consumeCameraDelta();
    const allowLook = !this.hud.activeModal;

    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 1.6);
    }

    // --- MODE FPS (1re personne) ---
    if (this.cameraMode === 'fps') {
      if (isDriving && this.player.mountedVehicle) {
        // Vehicle Cockpit View: seated behind steering wheel looking through windshield,
        // with smooth touch/mouse left-right glance
        const veh = this.player.mountedVehicle;
        if (allowLook) {
          this.vehicleLookYaw = Math.max(-1.25, Math.min(1.25, this.vehicleLookYaw - camDelta.x * 0.0055));
          this.vehicleLookPitch = Math.max(-0.32, Math.min(0.42, this.vehicleLookPitch + camDelta.y * 0.0042));
        }

        veh.getFpsCameraTransform(this._fpsCamPos, this._fpsCamQuat);
        this._lookEuler.set(-this.vehicleLookPitch, this.vehicleLookYaw, 0, 'YXZ');
        this._lookQuat.setFromEuler(this._lookEuler);
        this._fpsCamQuat.multiply(this._flipYQuat).multiply(this._lookQuat);

        this.camera.position.copy(this._fpsCamPos);
        this.camera.quaternion.copy(this._fpsCamQuat);
        return;
      }

      // On-Foot FPS View: eye-height camera with subjective held tool bottom-right
      if (allowLook) {
        this.cameraYaw -= camDelta.x * 0.0062;
        this.fpsPitch = Math.max(-0.92, Math.min(1.05, this.fpsPitch + camDelta.y * 0.0052));
      }

      const eyeBob = this.player.bodyRoot ? this.player.bodyRoot.position.y * 0.55 : 0;
      let ex = this.player.position.x;
      let ey = this.player.position.y + 1.56 + eyeBob;
      let ez = this.player.position.z;

      if (this.cameraShake > 0) {
        ex += (Math.random() - 0.5) * this.cameraShake * 0.35;
        ey += (Math.random() - 0.5) * this.cameraShake * 0.35;
      }

      this.camera.position.set(ex, ey, ez);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(-this.fpsPitch, this.cameraYaw, 0);
      return;
    }

    // --- MODE TPS (3e personne) ---
    if (allowLook) {
      this.cameraYaw -= camDelta.x * 0.0062;
      this.cameraPitch = Math.max(0.16, Math.min(1.12, this.cameraPitch + camDelta.y * 0.0052));
    }

    // Gentle chase-camera alignment behind vehicle while driving forward (still allows free 360° touch drag)
    if (isDriving && this.player.mountedVehicle && Math.abs(camDelta.x) < 0.01) {
      const veh = this.player.mountedVehicle;
      if (veh.forwardSpeed > 1.2) {
        const behindYaw = veh.rotationY + Math.PI;
        let diff = behindYaw - this.cameraYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.cameraYaw += diff * Math.min(1, dt * 2.4);
      }
    }

    const desiredDist = isDriving ? 13.5 : this.buildingSystem.active ? 12.2 : 9.8;
    this.cameraDistance += (desiredDist - this.cameraDistance) * Math.min(1, dt * 6);

    const lookHeight = isDriving ? 1.85 : 1.55;
    this._camTarget.set(focusPos.x, focusPos.y + lookHeight, focusPos.z);

    const horiz = Math.cos(this.cameraPitch) * this.cameraDistance;
    const vert = Math.sin(this.cameraPitch) * this.cameraDistance;

    let camX = this._camTarget.x + Math.sin(this.cameraYaw) * horiz;
    let camZ = this._camTarget.z + Math.cos(this.cameraYaw) * horiz;
    let camY = this._camTarget.y + vert;

    // Prevent camera from dipping below quarry rim or hillsides
    const groundAtCam = getTerrainHeight(camX, camZ) + 1.25;
    if (camY < groundAtCam) camY = groundAtCam;

    if (this.cameraShake > 0) {
      camX += (Math.random() - 0.5) * this.cameraShake;
      camY += (Math.random() - 0.5) * this.cameraShake;
    }

    this._camDesired.set(camX, camY, camZ);
    this.camera.position.lerp(this._camDesired, Math.min(1, dt * 14));
    this.camera.lookAt(this._camTarget);
  }

  _getSaveContext() {
    return {
      player: this.player,
      vehicleManager: this.vehicleManager,
      buildingSystem: this.buildingSystem,
      chunkManager: this.chunkManager,
      dayTime: this.dayTime,
      cameraMode: this.cameraMode,
      freeBuildMode: this.buildingSystem.freeBuildMode
    };
  }

  _getRestoreContext() {
    return {
      player: this.player,
      vehicleManager: this.vehicleManager,
      buildingSystem: this.buildingSystem,
      chunkManager: this.chunkManager,
      setDayTime: (t) => {
        this.dayTime = t;
      },
      setCameraMode: (mode, notify) => {
        this._setCameraMode(mode, notify);
      },
      setFreeBuildMode: (enabled, notify) => {
        this._setFreeBuildMode(enabled, notify);
      }
    };
  }

  _autoSave() {
    if (!this.started) return;
    this.saveManager.saveLocal(this._getSaveContext());
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsed += dt;

    const modalOpen = Boolean(this.hud.activeModal);
    const moveInput = this.started && !modalOpen ? this.controls.getMoveVector() : { x: 0, y: 0 };

    // Continuous pickaxe swing or vacuum suction while right-thumb ACTION button is held
    if (this.started && !modalOpen && !this.player.mountedVehicle && !this.buildingSystem.active) {
      if (this.controls.actionHeld) {
        if (this.player.activeTool === 'pickaxe') {
          this.player.tryStartSwing();
        } else if (this.player.activeTool === 'vacuum') {
          this.player.isVacuuming = true;
          this.sound.setVacuumSound(true);
        }
      } else if (this.player.isVacuuming) {
        this.player.isVacuuming = false;
        this.sound.setVacuumSound(false);
      }
    }

    // Combined obstacle collision resolver for Player & Vehicles (passes elevation for walkable floors!)
    const resolveExtraForPlayer = (pos, rad) => {
      this.buildingSystem.resolveCollisions(pos, rad, pos.y);
      this.vehicleManager.resolveCollisions(pos, rad, null);
    };
    const resolveExtraForVehicle = (pos, rad, selfVeh) => {
      this.buildingSystem.resolveCollisions(pos, rad, pos.y);
      this.vehicleManager.resolveCollisions(pos, rad, selfVeh);
    };

    // Update Vehicles first so seated Player snaps accurately to driver seat
    this.vehicleManager.update(
      dt,
      this.elapsed,
      this.player.mountedVehicle,
      moveInput,
      this.cameraYaw,
      this.chunkManager,
      resolveExtraForVehicle
    );

    // Update Player pioneer (with walkable foundations/stairs & climbable ladders!)
    this.player.update(
      dt,
      this.elapsed,
      moveInput,
      this.cameraYaw,
      this.chunkManager,
      resolveExtraForPlayer,
      () => this._onPickaxeImpact(),
      this.buildingSystem
    );

    const focusPos = this.player.mountedVehicle ? this.player.mountedVehicle.position : this.player.position;

    // Stream chunks dynamically around player/vehicle
    this.chunkManager.update(focusPos, dt, this.elapsed);

    // Day/light cycle & shadows
    const nightFactor = this._updateDayCycleAndAtmosphere(dt, focusPos);

    // Update TPS / FPS camera first so raycast Smart Snapping & FPS vacuum nozzle world coords have zero frame lag
    this._updateCamera(dt, focusPos, Boolean(this.player.mountedVehicle));
    this.camera.updateMatrixWorld();

    // Update Modular Building raycast Smart Snapping, Contact Frame, Traffic Lights, Doors, Flags & Car Wash Rollers
    this.buildingSystem.update(
      this.player,
      this.chunkManager,
      this.vehicleManager,
      this.elapsed,
      nightFactor,
      dt,
      (veh, washPos) => {
        this.sound.playCraft();
        this._spawnParticles(washPos, 0x7dd3fc, 22);
        this.hud.showToast(`🚿 ${veh.name} lavé et brillant ! ✨`, 'success');
      },
      this.camera
    );

    // Update collectible drops, vacuum vortex physics & particles
    this._updateDropsAndVacuum(dt);

    // Highlight targeted ore block / tree when holding pickaxe
    let targetNode = null;
    if (this.started && !this.player.mountedVehicle && this.player.activeTool === 'pickaxe' && !this.buildingSystem.active) {
      targetNode = this.chunkManager.findTargetNode(this.player.position, this.player.getForwardVector(), 4.1);
    }
    if (targetNode) {
      this.targetRing.visible = true;
      this.targetRing.position.set(targetNode.x, targetNode.y + 0.12, targetNode.z);
      const pulse = 1 + Math.sin(this.elapsed * 7) * 0.08;
      this.targetRing.scale.setScalar(targetNode.scale * pulse);
      const locked = this.player.pickaxeTier < targetNode.tier;
      this.targetRing.material.color.setHex(locked ? 0xef4444 : 0xfde047);
    } else {
      this.targetRing.visible = false;
    }

    // Sync minimalist HUD
    if (this.started) {
      const nearestVehicle = this.vehicleManager.getNearestVehicle(this.player.position, 5.2, true);
      const stationInfo = this.buildingSystem.getNearbyStation(this.player.position);
      const nearbyInteractive = this.buildingSystem.getNearbyInteractive(
        focusPos,
        Boolean(this.player.mountedVehicle)
      );
      this.hud.update({
        player: this.player,
        buildingSystem: this.buildingSystem,
        vehicleManager: this.vehicleManager,
        nearestVehicle,
        stationInfo,
        nearbyInteractive,
        targetNode,
        dayTime: this.dayTime,
        activeChunks: this.chunkManager.getActiveChunkCount()
      });

      // Periodic auto-save every 20 seconds
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= 20) {
        this.autoSaveTimer = 0;
        this._autoSave();
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__VOXELGUILD__ = new VoxelGuildGame();
});
