import { RESOURCE_META, RESOURCE_KEYS } from '../utils/ProceduralAssets.js';
import { PICKAXE_TIERS } from '../entities/Player.js';
import {
  BUILD_TABS,
  getBuildingDef,
  getBuildingsByTab,
  getVariantOptions
} from '../systems/BuildingSystem.js';
import { CRAFT_RECIPES } from '../systems/CraftingSystem.js';

/**
 * Minimalist, touch-first mobile HUD, 5-tab Modular Build Drawer,
 * and interactive modals for VoxelGuild (diffed for stable 60 FPS on iPhone Safari).
 */
export class HUD {
  constructor(handlers) {
    this.handlers = handlers;
    this.activeModal = null; // null | 'craft' | 'transfer' | 'pause'
    this.craftTab = 'tools'; // 'tools' | 'buildings'
    this.transferVehicle = null;
    this._cache = {};
    this._toastTimer = null;
    this._renderedBuildTab = null;
    this._renderedFreeBuild = null;
    this._renderedVariantMode = null;

    this._queryElements();
    this._bindUIEvents();
    this._renderBuildTabs();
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
      toolBar: $('tool-bar'),
      toolPickaxe: $('tool-pickaxe'),
      toolPickaxeBadge: $('tool-pickaxe-badge'),
      toolVacuum: $('tool-vacuum'),
      toolVacuumMiniBar: $('tool-vacuum-minibar'),
      toolHammer: $('tool-hammer'),

      // Right-Thumb Contextual & Build Actions
      playContextualRow: $('play-contextual-row'),
      buildRightActions: $('build-right-actions'),
      btnAction: $('btn-action'),
      btnActionIcon: $('btn-action-icon'),
      btnActionLabel: $('btn-action-label'),
      btnInteract: $('btn-interact'),
      btnInteractIcon: $('btn-interact-icon'),
      btnInteractLabel: $('btn-interact-label'),
      btnMount: $('btn-mount'),
      btnMountLabel: $('btn-mount-label'),
      btnTrunk: $('btn-trunk'),
      btnCraft: $('btn-craft'),
      btnBuild: $('btn-build'),
      btnHeadlights: $('btn-headlights'),

      // Modular 5-Tab Construction Drawer
      buildDrawer: $('build-drawer'),
      buildSelectedLabel: $('build-selected-label'),
      buildHeightPill: $('build-height-pill'),
      buildFreePill: $('build-free-pill'),
      buildStatusChip: $('build-status-chip'),
      buildVariantsRow: $('build-variants-row'),
      buildItemsList: $('build-items-list'),
      buildTabs: $('build-tabs'),
      btnBuildHeightUp: $('btn-build-height-up'),
      btnBuildHeightDown: $('btn-build-height-down'),
      btnBuildSnap: $('btn-build-snap'),
      btnBuildRotate: $('btn-build-rotate'),
      btnBuildPipette: $('btn-build-pipette'),
      btnBuildDemolish: $('btn-build-demolish'),
      btnBuildExit: $('btn-build-exit'),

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
      btnFreeBuild: $('btn-free-build'),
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
    onTap(this.el.btnInteract, () => this.handlers.onInteract?.());
    onTap(this.el.btnMount, () => this.handlers.onMountToggle());
    onTap(this.el.btnTrunk, () => this.handlers.onOpenTransfer());
    onTap(this.el.btnCraft, () => this.handlers.onOpenCraft());
    onTap(this.el.btnBuild, () => this.handlers.onBuildToggle());
    onTap(this.el.btnHeadlights, () => this.handlers.onHeadlightsToggle());

    // Modular Build Mode right-side action buttons
    onTap(this.el.btnBuildHeightUp, () => this.handlers.onHeightUp?.());
    onTap(this.el.btnBuildHeightDown, () => this.handlers.onHeightDown?.());
    onTap(this.el.buildHeightPill, () => this.handlers.onHeightReset?.());
    onTap(this.el.btnBuildSnap, () => this.handlers.onSnapToggle());
    onTap(this.el.btnBuildRotate, () => this.handlers.onRotateBuild());
    onTap(this.el.btnBuildPipette, () => this.handlers.onPipetteToggle?.());
    onTap(this.el.btnBuildDemolish, () => this.handlers.onDemolishToggle());
    onTap(this.el.btnBuildExit, () => this.handlers.onBuildExit?.());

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

    // Pause / Free Build / Save / Google Drive JSON Export-Import
    onTap(this.el.btnResume, () => this.closeModals());
    onTap(this.el.btnFreeBuild, () => this.handlers.onToggleFreeBuild?.());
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
    }, 2600);
  }

  _setTextCached(key, el, val) {
    if (!el || this._cache[key] === val) return;
    this._cache[key] = val;
    el.textContent = val;
  }

  _formatCostChips(cost, isFree = false) {
    if (isFree) {
      return '<span class="cost-chip free">Gratuit</span>';
    }
    return Object.entries(cost)
      .map(([k, v]) => `<span class="cost-chip">${RESOURCE_META[k].icon} ${v}</span>`)
      .join('');
  }

  _renderBuildTabs() {
    if (!this.el.buildTabs) return;
    this.el.buildTabs.innerHTML = BUILD_TABS.map(
      (t) => `
      <button class="build-tab-btn" data-build-tab="${t.id}" type="button" role="tab">
        <span class="build-tab-icon">${t.icon}</span>
        <span>${t.label}</span>
      </button>
    `
    ).join('');

    this.el.buildTabs.querySelectorAll('[data-build-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onSelectBuildTab?.(btn.dataset.buildTab);
      });
    });
  }

  _renderBuildTabItems(tabId, freeBuildMode) {
    if (!this.el.buildItemsList) return;
    this._renderedBuildTab = tabId;
    this._renderedFreeBuild = freeBuildMode;

    const items = getBuildingsByTab(tabId);
    this.el.buildItemsList.innerHTML = items
      .map(
        (b) => `
      <button class="build-card" data-build-id="${b.id}" type="button" title="${b.desc}">
        ${b.group ? `<span class="build-card-group">${b.group}</span>` : ''}
        <span class="build-card-icon">${b.icon}</span>
        <span class="build-card-name">${b.name}</span>
        <span class="build-card-cost">${this._formatCostChips(b.cost, freeBuildMode)}</span>
      </button>
    `
      )
      .join('');

    this.el.buildItemsList.querySelectorAll('[data-build-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onSelectBuilding(btn.dataset.buildId);
      });
    });
  }

  _renderVariantSwatches(materialMode, currentVariant) {
    const row = this.el.buildVariantsRow;
    if (!row) return;

    const options = getVariantOptions(materialMode);
    if (!options || options.length === 0) {
      row.classList.add('hidden');
      this._renderedVariantMode = null;
      return;
    }

    row.classList.remove('hidden');
    if (this._renderedVariantMode !== materialMode) {
      this._renderedVariantMode = materialMode;
      row.innerHTML = options
        .map(
          (opt) => `
        <button class="mat-swatch" data-variant-id="${opt.id}" type="button">
          <span class="mat-dot" style="background:${opt.swatch}"></span>
          <span>${opt.name}</span>
        </button>
      `
        )
        .join('');

      row.querySelectorAll('[data-variant-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onSelectVariant?.(btn.dataset.variantId);
        });
      });
    }

    row.querySelectorAll('[data-variant-id]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.variantId === currentVariant);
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
      nearbyInteractive,
      targetNode,
      dayTime,
      activeChunks,
      vehicleManager
    } = state;

    // 1. Resource Counters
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

    // 3. Time of day icon & chunk/build stats counter
    const isNight = dayTime > 0.72 || dayTime < 0.14;
    const isSunset = dayTime > 0.58 && dayTime <= 0.72;
    const icon = isNight ? '🌙' : isSunset ? '🌇' : '☀️';
    this._setTextCached('timeIcon', this.el.timeIcon, icon);
    const bStats = buildingSystem.getStats();
    this._setTextCached('chunks', this.el.chunkBadge, `${activeChunks} chunks • ${bStats.total} blocs`);

    // 4. Objective Guide (hidden while Build Mode drawer is open to maximize 3D visibility)
    const driving = player.mountedVehicle;
    const inBuild = buildingSystem.active && !driving;

    this.el.hudRoot?.classList.toggle('build-mode', inBuild);
    this.el.objectiveBanner?.classList.toggle('hidden', inBuild);

    if (!inBuild) {
      let hint = '';
      if (!buildingSystem.hasForgeBuilt()) {
        hint = '🎯 Récolte 6 Bois & 8 Pierre, ou active Mode Build Libre (⚙️) pour bâtir ta ville !';
      } else if (player.pickaxeTier < 2) {
        hint = '⚒️ Fabrique la Pioche en Fer Forgé à l\'Atelier pour miner le Fer !';
      } else if (!vehicleManager.van.unlocked) {
        hint = '🚙 Descends au Palier 2 de la Carrière (Est) pour miner du Fer et crafter le 4x4 !';
      } else if (player.pickaxeTier < 3) {
        hint = '⚡ Fabrique la Pioche Tech Futuriste pour récolter les Cristaux Bleus / Éther !';
      } else if (player.vacuumLevel < 2) {
        hint = '💎 Mine les Cristaux Bleus au fond de la Carrière pour l\'Aspirateur Turbo Éther !';
      } else {
        hint = '✨ Maître Pionnier ! Bâtis ta ville modulaire, routes, maisons et commerces.';
      }
      this._setTextCached('hint', this.el.objectiveBanner, hint);
    }

    // 5. Mining Target HP Card
    if (targetNode && !driving && !inBuild && player.activeTool === 'pickaxe') {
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

    // 6. Quick Tool Bar (replaced by Modular Build Drawer when in Build Mode)
    this.el.toolBar?.classList.toggle('hidden', inBuild);
    const tool = player.activeTool;
    const pStats = PICKAXE_TIERS[player.pickaxeTier];
    this._setTextCached('pickBadge', this.el.toolPickaxeBadge, `T${pStats.tier} ${pStats.shortName}`);
    this.el.toolPickaxe?.classList.toggle('active', tool === 'pickaxe' && !inBuild);
    this.el.toolVacuum?.classList.toggle('active', tool === 'vacuum' && !inBuild);
    this.el.toolHammer?.classList.toggle('active', inBuild);

    // 7. Right-side Contextual vs Build Action Buttons
    this.el.playContextualRow?.classList.toggle('hidden', inBuild);
    this.el.buildRightActions?.classList.toggle('hidden', !inBuild);

    if (driving) {
      this.el.btnAction?.classList.add('hidden');
    } else {
      this.el.btnAction?.classList.remove('hidden');
      let mode = 'mine';
      let aIcon = '⛏️';
      let aLabel = 'MINER';
      if (inBuild) {
        if (buildingSystem.demolishMode) {
          mode = 'demolish';
          aIcon = '🗑️';
          aLabel = 'SUPPRIMER';
        } else if (buildingSystem.pipetteMode) {
          mode = 'pipette';
          aIcon = '🧪';
          aLabel = 'COPIER';
        } else {
          mode = 'build';
          aIcon = '✅';
          aLabel = 'POSER';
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

    // 8. Normal Play Contextual Buttons (Interact, Mount, Trunk, Headlights, Craft, Build)
    if (!inBuild) {
      if (nearbyInteractive) {
        this.el.btnInteract?.classList.remove('hidden');
        this._setTextCached('intIcon', this.el.btnInteractIcon, nearbyInteractive.icon);
        this._setTextCached('intLbl', this.el.btnInteractLabel, nearbyInteractive.label);
      } else {
        this.el.btnInteract?.classList.add('hidden');
      }

      if (driving) {
        this.el.btnMount?.classList.remove('hidden');
        this._setTextCached('mountLbl', this.el.btnMountLabel, 'DESCENDRE');
        this.el.btnTrunk?.classList.remove('hidden');
        this.el.btnHeadlights?.classList.toggle('hidden', !driving.hasHeadlights);
        this.el.btnHeadlights?.classList.toggle('active', driving.headlightsOn);
      } else if (nearestVehicle && nearestVehicle.unlocked) {
        this.el.btnHeadlights?.classList.add('hidden');
        this.el.btnMount?.classList.remove('hidden');
        this._setTextCached('mountLbl', this.el.btnMountLabel, 'MONTER');
        this.el.btnTrunk?.classList.remove('hidden');
      } else {
        this.el.btnMount?.classList.add('hidden');
        this.el.btnTrunk?.classList.add('hidden');
        this.el.btnHeadlights?.classList.add('hidden');
      }

      this.el.btnCraft?.classList.toggle('highlight', Boolean(stationInfo.near));
      this.el.btnBuild?.classList.toggle('active', false);
    }

    // 9. Modular 5-Tab Construction Drawer Sync
    this.el.buildDrawer?.classList.toggle('hidden', !inBuild);
    if (inBuild) {
      // Re-render item strip only when tab or Free Build cost mode changes
      if (
        this._renderedBuildTab !== buildingSystem.activeTab ||
        this._renderedFreeBuild !== buildingSystem.freeBuildMode
      ) {
        this._renderBuildTabItems(buildingSystem.activeTab, buildingSystem.freeBuildMode);
      }

      const activeDef = getBuildingDef(buildingSystem.selectedId);
      const activeVariant = buildingSystem.getCurrentVariant();
      const variantOpts = activeDef ? getVariantOptions(activeDef.materialMode) : null;
      const variantName = variantOpts?.find((o) => o.id === activeVariant)?.name;

      this._setTextCached(
        'selLabel',
        this.el.buildSelectedLabel,
        activeDef
          ? `${activeDef.icon} ${activeDef.name}${variantName ? ` • ${variantName}` : ''}`
          : 'Construction'
      );
      const hOff = buildingSystem.manualHeightOffset || 0;
      if (this.el.buildHeightPill) {
        const hasH = Math.abs(hOff) >= 0.01;
        this.el.buildHeightPill.classList.toggle('hidden', !hasH);
        if (hasH) {
          const sign = hOff > 0 ? '+' : '';
          this._setTextCached('hPill', this.el.buildHeightPill, `H ${sign}${hOff.toFixed(1)}`);
        }
      }
      this.el.buildFreePill?.classList.toggle('hidden', !buildingSystem.freeBuildMode);

      // Update variant swatches row
      this._renderVariantSwatches(activeDef?.materialMode || 'none', activeVariant);

      // Right-side build toggle states
      this._setTextCached(
        'snapBtn',
        this.el.btnBuildSnap,
        buildingSystem.gridSnap ? '🧲 Aimant : ON' : '🔓 Aimant : OFF'
      );
      this.el.btnBuildSnap?.classList.toggle('active-snap', buildingSystem.gridSnap);
      this.el.btnBuildPipette?.classList.toggle('active-pipette', buildingSystem.pipetteMode);
      this.el.btnBuildDemolish?.classList.toggle('active-demolish', buildingSystem.demolishMode);

      // Status chip (Cyan-green snapped / Blue valid / Red invalid)
      let statusText = buildingSystem.previewReason;
      let isOk = buildingSystem.previewValid;
      let isSnapped = isOk && buildingSystem.subMode === 'place' && Boolean(buildingSystem.snapContact);
      if (buildingSystem.demolishMode) {
        isOk = Boolean(buildingSystem.aimedTarget);
        isSnapped = false;
        statusText = buildingSystem.aimedTarget
          ? `Supprimer : ${buildingSystem.aimedTarget.def.name} (remboursé)`
          : 'Vise un bloc à supprimer';
      } else if (buildingSystem.pipetteMode) {
        isOk = Boolean(buildingSystem.aimedTarget);
        isSnapped = false;
        statusText = buildingSystem.aimedTarget
          ? `Pipette : ${buildingSystem.aimedTarget.def.name}`
          : 'Vise un élément à copier';
      }
      this._setTextCached('buildStatus', this.el.buildStatusChip, statusText);
      if (this.el.buildStatusChip) {
        this.el.buildStatusChip.classList.toggle('valid', isOk && !isSnapped);
        this.el.buildStatusChip.classList.toggle('snapped', isSnapped);
        this.el.buildStatusChip.classList.toggle('invalid', !isOk);
      }

      // Active tab highlight
      this.el.buildTabs?.querySelectorAll('[data-build-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.buildTab === buildingSystem.activeTab);
      });

      // Selected item & affordability highlight
      const nearbyVeh = vehicleManager.getNearestVehicle(player.position, 14, false);
      this.el.buildItemsList?.querySelectorAll('[data-build-id]').forEach((btn) => {
        const id = btn.dataset.buildId;
        const def = getBuildingDef(id);
        btn.classList.toggle(
          'selected',
          buildingSystem.subMode === 'place' && buildingSystem.selectedId === id
        );
        const canAfford = buildingSystem.freeBuildMode || player.hasResources(def.cost, nearbyVeh);
        btn.classList.toggle('cant-afford', !canAfford);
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
        : 'ℹ️ Construis un Atelier / Forge (onglet Commerces) pour débloquer Fer, Tech & 4x4';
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
                ${this._formatCostChips(recipe.cost, false)}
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
      const free = craftingSystem.buildingSystem.freeBuildMode;
      this.el.craftList.innerHTML = items
        .map(
          (b) => `
          <div class="recipe-row">
            <div class="recipe-icon">${b.icon}</div>
            <div class="recipe-info">
              <div class="recipe-name">${b.name}</div>
              <div class="recipe-desc">${b.desc}</div>
              <div class="recipe-costs">${this._formatCostChips(b.cost, free)}</div>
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

  updateFreeBuildButton(enabled) {
    if (!this.el.btnFreeBuild) return;
    this.el.btnFreeBuild.textContent = enabled
      ? '🧱 Mode Build Libre (Coût 0) : ON ✅'
      : '🧱 Mode Build Libre (Coût 0) : OFF';
    this.el.btnFreeBuild.classList.toggle('creative-on', enabled);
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
