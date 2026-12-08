import { RESOURCE_META, RESOURCE_KEYS } from '../utils/ProceduralAssets.js';
import { PICKAXE_TIERS } from '../entities/Player.js';
import { BUILDING_CATALOG, getBuildingDef } from '../systems/BuildingSystem.js';
import { CRAFT_RECIPES } from '../systems/CraftingSystem.js';

/**
 * Minimalist, touch-first mobile HUD and interactive modals for VoxelGuild.
 * Diffs displayed values to prevent unnecessary DOM writes at 60 FPS on iOS Safari.
 */
export class HUD {
  constructor(handlers) {
    this.handlers = handlers;
    this.activeModal = null; // null | 'craft' | 'transfer' | 'pause'
    this.craftTab = 'tools'; // 'tools' | 'buildings'
    this.transferVehicle = null;
    this._cache = {};
    this._toastTimer = null;

    this._queryElements();
    this._bindUIEvents();
    this._renderBuildDrawerItems();
  }

  _queryElements() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      titleOverlay: $('title-overlay'),
      btnPlay: $('btn-play'),
      btnContinue: $('btn-continue'),
      hudRoot: $('hud-root'),
      fpsCrosshair: $('fps-crosshair'),

      // Top Resources & Gauges
      resWood: $('res-wood'),
      resStone: $('res-stone'),
      resIron: $('res-iron'),
      resCrystal: $('res-crystal'),
      bagCounter: $('bag-counter'),
      vacFillBar: $('vac-fill-bar'),
      vacCounter: $('vac-counter'),
      btnEmptyVac: $('btn-empty-vac'),
      btnTimeCycle: $('btn-time-cycle'),
      timeIcon: $('time-icon'),
      btnPause: $('btn-pause'),
      chunkBadge: $('chunk-badge'),

      // Objective & Mining Target
      objectiveBanner: $('objective-banner'),
      targetCard: $('target-card'),
      targetName: $('target-name'),
      targetTier: $('target-tier'),
      targetHpFill: $('target-hp-fill'),

      // Quick Tool Bar
      toolPickaxe: $('tool-pickaxe'),
      toolPickaxeBadge: $('tool-pickaxe-badge'),
      toolVacuum: $('tool-vacuum'),
      toolVacuumMiniBar: $('tool-vacuum-minibar'),
      toolHammer: $('tool-hammer'),

      // Right-Thumb Contextual Actions
      btnAction: $('btn-action'),
      btnActionIcon: $('btn-action-icon'),
      btnActionLabel: $('btn-action-label'),
      btnMount: $('btn-mount'),
      btnMountLabel: $('btn-mount-label'),
      btnTrunk: $('btn-trunk'),
      btnCraft: $('btn-craft'),
      btnBuild: $('btn-build'),
      btnHeadlights: $('btn-headlights'),

      // Construction Drawer
      buildDrawer: $('build-drawer'),
      buildItemsList: $('build-items-list'),
      btnBuildSnap: $('btn-build-snap'),
      btnBuildRotate: $('btn-build-rotate'),
      btnBuildDemolish: $('btn-build-demolish'),
      buildStatusChip: $('build-status-chip'),

      // Modals
      craftModal: $('craft-modal'),
      craftStationTitle: $('craft-station-title'),
      craftForgeStatus: $('craft-forge-status'),
      craftList: $('craft-list'),
      tabCraftTools: $('tab-craft-tools'),
      tabCraftBuildings: $('tab-craft-buildings'),

      transferModal: $('transfer-modal'),
      transferTitle: $('transfer-title'),
      transferSummary: $('transfer-summary'),
      transferBreakdown: $('transfer-breakdown'),
      btnTxVacToVeh: $('btn-tx-vac-veh'),
      btnTxBagToVeh: $('btn-tx-bag-veh'),
      btnTxAllToVeh: $('btn-tx-all-veh'),
      btnTxVehToBag: $('btn-tx-veh-bag'),
      btnTxVacToBag: $('btn-tx-vac-bag'),

      pauseModal: $('pause-modal'),
      btnResume: $('btn-resume'),
      btnSaveLocal: $('btn-save-local'),
      btnExportJson: $('btn-export-json'),
      btnImportJson: $('btn-import-json'),
      inputImportJson: $('input-import-json'),
      btnToggleSound: $('btn-toggle-sound'),
      btnAdvanceTime: $('btn-advance-time'),
      btnSandboxUnlock: $('btn-sandbox-unlock'),
      btnResetGame: $('btn-reset-game'),

      toast: $('toast-banner')
    };
  }

  _bindUIEvents() {
    const onTap = (el, fn) => {
      if (!el) return;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        fn(e);
      });
    };

    onTap(this.el.btnPlay, () => this.handlers.onStartGame(false));
    onTap(this.el.btnContinue, () => this.handlers.onStartGame(true));

    // Synchronized TPS / FPS camera selector buttons (Main Menu & Pause Menu)
    document.querySelectorAll('[data-cam-mode]').forEach((btn) => {
      onTap(btn, () => {
        this.handlers.onSetCameraMode?.(btn.dataset.camMode);
      });
    });

    // Top bar
    onTap(this.el.btnEmptyVac, () => this.handlers.onEmptyVacuum());
    onTap(this.el.btnTimeCycle, () => this.handlers.onAdvanceTime());
    onTap(this.el.btnPause, () => this.toggleModal('pause'));

    // Tool bar
    onTap(this.el.toolPickaxe, () => this.handlers.onSelectTool('pickaxe'));
    onTap(this.el.toolVacuum, () => this.handlers.onSelectTool('vacuum'));
    onTap(this.el.toolHammer, () => this.handlers.onSelectTool('hammer'));

    // Right-thumb contextual controls
    onTap(this.el.btnMount, () => this.handlers.onMountToggle());
    onTap(this.el.btnTrunk, () => this.handlers.onOpenTransfer());
    onTap(this.el.btnCraft, () => this.handlers.onOpenCraft());
    onTap(this.el.btnBuild, () => this.handlers.onBuildToggle());
    onTap(this.el.btnHeadlights, () => this.handlers.onHeadlightsToggle());

    // Construction drawer controls
    onTap(this.el.btnBuildSnap, () => this.handlers.onSnapToggle());
    onTap(this.el.btnBuildRotate, () => this.handlers.onRotateBuild());
    onTap(this.el.btnBuildDemolish, () => this.handlers.onDemolishToggle());

    // Close modal buttons
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      onTap(btn, () => this.closeModals());
    });

    // Craft tabs
    onTap(this.el.tabCraftTools, () => {
      this.craftTab = 'tools';
      this.handlers.onRefreshCraftModal();
    });
    onTap(this.el.tabCraftBuildings, () => {
      this.craftTab = 'buildings';
      this.handlers.onRefreshCraftModal();
    });

    // 1-Click Transfer actions
    onTap(this.el.btnTxVacToVeh, () => this.handlers.onTransferAction('vacToVeh', this.transferVehicle));
    onTap(this.el.btnTxBagToVeh, () => this.handlers.onTransferAction('bagToVeh', this.transferVehicle));
    onTap(this.el.btnTxAllToVeh, () => this.handlers.onTransferAction('allToVeh', this.transferVehicle));
    onTap(this.el.btnTxVehToBag, () => this.handlers.onTransferAction('vehToBag', this.transferVehicle));
    onTap(this.el.btnTxVacToBag, () => this.handlers.onTransferAction('vacToBag', this.transferVehicle));

    // Pause / Save / Google Drive JSON Export-Import
    onTap(this.el.btnResume, () => this.closeModals());
    onTap(this.el.btnSaveLocal, () => this.handlers.onSaveLocal());
    onTap(this.el.btnExportJson, () => this.handlers.onExportJson());
    onTap(this.el.btnImportJson, () => this.el.inputImportJson?.click());
    if (this.el.inputImportJson) {
      this.el.inputImportJson.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) {
          this.handlers.onImportJson(file);
        }
        e.target.value = '';
      });
    }
    onTap(this.el.btnToggleSound, () => this.handlers.onToggleSound());
    onTap(this.el.btnAdvanceTime, () => this.handlers.onAdvanceTime());
    onTap(this.el.btnSandboxUnlock, () => this.handlers.onSandboxUnlock());
    onTap(this.el.btnResetGame, () => this.handlers.onResetGame());
  }

  setHasSaveOnTitle(hasSave) {
    if (!this.el.btnContinue) return;
    this.el.btnContinue.classList.toggle('hidden', !hasSave);
    if (this.el.btnPlay) {
      this.el.btnPlay.textContent = hasSave ? 'NOUVELLE PARTIE' : 'JOUER';
    }
  }

  hideTitleScreen() {
    this.el.titleOverlay?.classList.add('fade-out');
    setTimeout(() => {
      this.el.titleOverlay?.classList.add('hidden');
    }, 340);
    this.el.hudRoot?.classList.remove('hidden');
  }

  showToast(message, tone = 'info') {
    if (!this.el.toast) return;
    this.el.toast.textContent = message;
    this.el.toast.className = `toast-banner show tone-${tone}`;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.el.toast.classList.remove('show');
    }, 2400);
  }

  _setTextCached(key, el, val) {
    if (!el || this._cache[key] === val) return;
    this._cache[key] = val;
    el.textContent = val;
  }

  _formatCostChips(cost) {
    return Object.entries(cost)
      .map(([k, v]) => `<span class="cost-chip">${RESOURCE_META[k].icon} ${v}</span>`)
      .join('');
  }

  _renderBuildDrawerItems() {
    if (!this.el.buildItemsList) return;
    this.el.buildItemsList.innerHTML = BUILDING_CATALOG.map(
      (b) => `
      <button class="build-card" data-build-id="${b.id}" type="button">
        <span class="build-card-icon">${b.icon}</span>
        <span class="build-card-name">${b.name}</span>
        <span class="build-card-cost">${this._formatCostChips(b.cost)}</span>
      </button>
    `
    ).join('');

    this.el.buildItemsList.querySelectorAll('[data-build-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onSelectBuilding(btn.dataset.buildId);
      });
    });
  }

  /**
   * High-frequency lightweight HUD sync called from main loop.
   */
  update(state) {
    const {
      player,
      buildingSystem,
      nearestVehicle,
      stationInfo,
      targetNode,
      dayTime,
      activeChunks,
      vehicleManager
    } = state;

    // 1. Resource Counters (combined bag + vacuum tank for crisp readability)
    this._setTextCached('wood', this.el.resWood, String(player.getCombinedResource('wood')));
    this._setTextCached('stone', this.el.resStone, String(player.getCombinedResource('stone')));
    this._setTextCached('iron', this.el.resIron, String(player.getCombinedResource('iron')));
    this._setTextCached('crystal', this.el.resCrystal, String(player.getCombinedResource('crystal')));

    const bagTotal = player.getTotalInventory();
    this._setTextCached('bag', this.el.bagCounter, `Sac ${bagTotal}/${player.inventoryCapacity}`);

    // 2. Vacuum Tank Gauge
    const vacTotal = player.getTotalVacuum();
    const vacPct = Math.min(100, Math.round((vacTotal / Math.max(1, player.vacuumCapacity)) * 100));
    this._setTextCached('vacText', this.el.vacCounter, `${vacTotal}/${player.vacuumCapacity}`);
    if (this._cache.vacPct !== vacPct) {
      this._cache.vacPct = vacPct;
      if (this.el.vacFillBar) this.el.vacFillBar.style.width = `${vacPct}%`;
      if (this.el.toolVacuumMiniBar) this.el.toolVacuumMiniBar.style.width = `${vacPct}%`;
    }
    if (this.el.btnEmptyVac) {
      this.el.btnEmptyVac.classList.toggle('hidden', vacTotal === 0);
    }

    // 3. Time of day icon & chunk counter
    const isNight = dayTime > 0.72 || dayTime < 0.14;
    const isSunset = dayTime > 0.58 && dayTime <= 0.72;
    const icon = isNight ? '🌙' : isSunset ? '🌇' : '☀️';
    this._setTextCached('timeIcon', this.el.timeIcon, icon);
    this._setTextCached('chunks', this.el.chunkBadge, `${activeChunks} chunks`);

    // 4. Objective Guide (gentle progression hint)
    let hint = '';
    if (!buildingSystem.hasForgeBuilt()) {
      hint = '🎯 Récolte 6 Bois & 8 Pierre, puis construis un Atelier / Forge (🔨)';
    } else if (player.pickaxeTier < 2) {
      hint = '⚒️ Fabrique la Pioche en Fer Forgé à l\'Atelier pour miner le Fer !';
    } else if (!vehicleManager.van.unlocked) {
      hint = '🚙 Descends au Palier 2 de la Carrière (Est) pour miner du Fer et crafter le 4x4 !';
    } else if (player.pickaxeTier < 3) {
      hint = '⚡ Fabrique la Pioche Tech Futuriste pour récolter les Cristaux Bleus / Éther !';
    } else if (player.vacuumLevel < 2) {
      hint = '💎 Mine les Cristaux Bleus au fond de la Carrière pour l\'Aspirateur Turbo Éther !';
    } else {
      hint = '✨ Maître Pionnier ! Agrandis ta guilde médiévale et explore le monde infini.';
    }
    this._setTextCached('hint', this.el.objectiveBanner, hint);

    // 5. Mining Target HP Card
    if (targetNode && !player.mountedVehicle && player.activeTool === 'pickaxe') {
      this.el.targetCard?.classList.remove('hidden');
      const meta = RESOURCE_META[targetNode.type];
      const locked = player.pickaxeTier < targetNode.tier;
      this._setTextCached('tName', this.el.targetName, `${meta.icon} ${meta.name}`);
      this._setTextCached(
        'tTier',
        this.el.targetTier,
        locked ? `🔒 Pioche Tier ${targetNode.tier}` : `Palier ${targetNode.tier}`
      );
      if (this.el.targetTier) {
        this.el.targetTier.classList.toggle('locked', locked);
      }
      const hpPct = Math.max(0, Math.round((targetNode.hp / targetNode.maxHp) * 100));
      if (this._cache.hpPct !== hpPct) {
        this._cache.hpPct = hpPct;
        if (this.el.targetHpFill) this.el.targetHpFill.style.width = `${hpPct}%`;
      }
    } else {
      this.el.targetCard?.classList.add('hidden');
    }

    // 6. Quick Tool Bar active states
    const tool = player.activeTool;
    const pStats = PICKAXE_TIERS[player.pickaxeTier];
    this._setTextCached('pickBadge', this.el.toolPickaxeBadge, `T${pStats.tier} ${pStats.shortName}`);
    this.el.toolPickaxe?.classList.toggle('active', tool === 'pickaxe' && !buildingSystem.active);
    this.el.toolVacuum?.classList.toggle('active', tool === 'vacuum' && !buildingSystem.active);
    this.el.toolHammer?.classList.toggle('active', buildingSystem.active);

    // 7. Primary Right-Thumb ACTION button mode
    if (player.mountedVehicle) {
      this.el.btnAction?.classList.add('hidden');
    } else {
      this.el.btnAction?.classList.remove('hidden');
      let mode = 'mine';
      let aIcon = '⛏️';
      let aLabel = 'MINER';
      if (buildingSystem.active) {
        if (buildingSystem.demolishMode) {
          mode = 'demolish';
          aIcon = '🗑️';
          aLabel = 'RETIRER';
        } else {
          mode = 'build';
          aIcon = '✅';
          aLabel = 'PLACER';
        }
      } else if (tool === 'vacuum') {
        mode = 'vacuum';
        aIcon = '🌀';
        aLabel = 'ASPIRER';
      }
      if (this._cache.actionMode !== mode) {
        this._cache.actionMode = mode;
        this.el.btnAction.dataset.mode = mode;
        this.el.btnActionIcon.textContent = aIcon;
        this.el.btnActionLabel.textContent = aLabel;
      }
    }

    // 8. Contextual Vehicle Buttons (MONTER / DESCENDRE / COFFRE / PHARES)
    const driving = player.mountedVehicle;
    if (driving) {
      this.el.btnMount?.classList.remove('hidden');
      this._setTextCached('mountLbl', this.el.btnMountLabel, 'DESCENDRE');
      this.el.btnTrunk?.classList.remove('hidden');
      this.el.btnHeadlights?.classList.toggle('hidden', !driving.hasHeadlights);
      this.el.btnHeadlights?.classList.toggle('active', driving.headlightsOn);
    } else if (nearestVehicle) {
      this.el.btnHeadlights?.classList.add('hidden');
      if (nearestVehicle.unlocked) {
        this.el.btnMount?.classList.remove('hidden');
        this._setTextCached('mountLbl', this.el.btnMountLabel, 'MONTER');
        this.el.btnTrunk?.classList.remove('hidden');
      } else {
        this.el.btnMount?.classList.add('hidden');
        this.el.btnTrunk?.classList.add('hidden');
      }
    } else {
      this.el.btnMount?.classList.add('hidden');
      this.el.btnTrunk?.classList.add('hidden');
      this.el.btnHeadlights?.classList.add('hidden');
    }

    // 9. Craft / Atelier button highlight when near Workbench/Forge
    this.el.btnCraft?.classList.toggle('highlight', Boolean(stationInfo.near));
    this.el.btnBuild?.classList.toggle('active', buildingSystem.active);

    // 10. Construction Drawer state
    const showDrawer = buildingSystem.active && !driving;
    this.el.buildDrawer?.classList.toggle('hidden', !showDrawer);
    if (showDrawer) {
      this._setTextCached(
        'snapBtn',
        this.el.btnBuildSnap,
        buildingSystem.gridSnap ? '🧲 Grille ON' : '🔓 Placement Libre'
      );
      this.el.btnBuildDemolish?.classList.toggle('active', buildingSystem.demolishMode);

      const statusText = buildingSystem.demolishMode
        ? buildingSystem.demolishTarget
          ? `Retirer : ${getBuildingDef(buildingSystem.demolishTarget.id)?.name || 'Structure'} (remboursé)`
          : 'Approche-toi d\'un bâtiment à retirer'
        : buildingSystem.previewReason;
      this._setTextCached('buildStatus', this.el.buildStatusChip, statusText);
      if (this.el.buildStatusChip) {
        const isOk = buildingSystem.demolishMode
          ? Boolean(buildingSystem.demolishTarget)
          : buildingSystem.previewValid;
        this.el.buildStatusChip.classList.toggle('valid', isOk);
        this.el.buildStatusChip.classList.toggle('invalid', !isOk);
      }

      // Highlight selected item & affordability
      const nearbyVeh = vehicleManager.getNearestVehicle(player.position, 14, false);
      this.el.buildItemsList?.querySelectorAll('[data-build-id]').forEach((btn) => {
        const id = btn.dataset.buildId;
        const def = getBuildingDef(id);
        btn.classList.toggle('selected', !buildingSystem.demolishMode && buildingSystem.selectedId === id);
        btn.classList.toggle('cant-afford', !player.hasResources(def.cost, nearbyVeh));
      });
    }
  }

  // --- Modals ---

  toggleModal(name) {
    if (this.activeModal === name) {
      this.closeModals();
    } else {
      this.openModal(name);
    }
  }

  openModal(name) {
    this.closeModals(false);
    this.activeModal = name;
    if (name === 'craft') this.el.craftModal?.classList.remove('hidden');
    if (name === 'transfer') this.el.transferModal?.classList.remove('hidden');
    if (name === 'pause') this.el.pauseModal?.classList.remove('hidden');
  }

  closeModals(notify = true) {
    this.activeModal = null;
    this.el.craftModal?.classList.add('hidden');
    this.el.transferModal?.classList.add('hidden');
    this.el.pauseModal?.classList.add('hidden');
    if (notify && this.handlers.onModalClosed) this.handlers.onModalClosed();
  }

  renderCraftModal(craftingSystem, stationInfo) {
    this.el.tabCraftTools?.classList.toggle('active', this.craftTab === 'tools');
    this.el.tabCraftBuildings?.classList.toggle('active', this.craftTab === 'buildings');

    if (this.el.craftStationTitle) {
      this.el.craftStationTitle.textContent = stationInfo.stationName
        ? `Atelier — ${stationInfo.stationName}`
        : 'Atelier & Recettes de la Guilde';
    }
    if (this.el.craftForgeStatus) {
      const hasForge = craftingSystem.buildingSystem.hasForgeBuilt();
      this.el.craftForgeStatus.textContent = hasForge
        ? '✅ Atelier / Forge actif : recettes Fer, Tech & 4x4 débloquées'
        : 'ℹ️ Construis un Atelier / Forge (mode Construction) pour débloquer Fer, Tech & 4x4';
      this.el.craftForgeStatus.className = `modal-subtitle ${hasForge ? 'ok' : 'warn'}`;
    }

    if (!this.el.craftList) return;

    if (this.craftTab === 'tools') {
      this.el.craftList.innerHTML = CRAFT_RECIPES.map((recipe) => {
        const st = craftingSystem.getRecipeStatus(recipe);
        const btnLabel = st.owned ? 'Débloqué ✓' : st.canCraft ? 'Fabriquer' : 'Verrouillé';
        const btnClass = st.owned ? 'owned' : st.canCraft ? 'ready' : 'locked';
        return `
          <div class="recipe-row">
            <div class="recipe-icon">${recipe.icon}</div>
            <div class="recipe-info">
              <div class="recipe-name">${recipe.name}</div>
              <div class="recipe-desc">${recipe.desc}</div>
              <div class="recipe-costs">
                ${this._formatCostChips(recipe.cost)}
                ${!st.owned && st.lockedReason ? `<span class="recipe-lock-note">${st.lockedReason}</span>` : ''}
              </div>
            </div>
            <button class="recipe-btn ${btnClass}" data-craft-id="${recipe.id}" ${st.canCraft ? '' : 'disabled'}>
              ${btnLabel}
            </button>
          </div>
        `;
      }).join('');

      this.el.craftList.querySelectorAll('[data-craft-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onCraftRecipe(btn.dataset.craftId);
        });
      });
    } else {
      const items = craftingSystem.getFurnitureAndBuildingRecipes();
      this.el.craftList.innerHTML = items
        .map(
          (b) => `
          <div class="recipe-row">
            <div class="recipe-icon">${b.icon}</div>
            <div class="recipe-info">
              <div class="recipe-name">${b.name}</div>
              <div class="recipe-desc">${b.desc}</div>
              <div class="recipe-costs">${this._formatCostChips(b.cost)}</div>
            </div>
            <button class="recipe-btn ${b.canAfford ? 'ready' : 'locked'}" data-place-id="${b.id}">
              Placer
            </button>
          </div>
        `
        )
        .join('');

      this.el.craftList.querySelectorAll('[data-place-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.closeModals();
          this.handlers.onStartBuildWithItem(btn.dataset.placeId);
        });
      });
    }
  }

  renderTransferModal(player, vehicle) {
    this.transferVehicle = vehicle;
    if (!vehicle) return;

    if (this.el.transferTitle) {
      this.el.transferTitle.textContent = `Logistique — ${vehicle.name}`;
    }

    if (this.el.transferSummary) {
      this.el.transferSummary.innerHTML = `
        <div class="storage-pill">
          <span>🌀 Aspirateur</span>
          <strong>${player.getTotalVacuum()} / ${player.vacuumCapacity}</strong>
        </div>
        <div class="storage-pill">
          <span>🎒 Sac</span>
          <strong>${player.getTotalInventory()} / ${player.inventoryCapacity}</strong>
        </div>
        <div class="storage-pill accent">
          <span>📦 ${vehicle.name}</span>
          <strong>${vehicle.getCargoTotal()} / ${vehicle.capacity}</strong>
        </div>
      `;
    }

    if (this.el.transferBreakdown) {
      this.el.transferBreakdown.innerHTML = RESOURCE_KEYS.map((k) => {
        const meta = RESOURCE_META[k];
        return `
          <div class="tx-row">
            <span class="tx-res">${meta.icon} ${meta.name}</span>
            <span class="tx-val">🌀 ${player.vacuumTank[k] || 0}</span>
            <span class="tx-val">🎒 ${player.inventory[k] || 0}</span>
            <span class="tx-val accent">📦 ${vehicle.cargo[k] || 0}</span>
          </div>
        `;
      }).join('');
    }
  }

  updateSoundButton(muted) {
    if (this.el.btnToggleSound) {
      this.el.btnToggleSound.textContent = muted ? '🔇 Son : Désactivé' : '🔊 Son : Activé';
    }
  }

  updateCameraModeUI(mode) {
    document.querySelectorAll('[data-cam-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.camMode === mode);
    });
  }

  setFpsCrosshairVisible(visible) {
    if (this.el.fpsCrosshair) {
      this.el.fpsCrosshair.classList.toggle('hidden', !visible);
    }
  }
}
