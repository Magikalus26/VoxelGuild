import { BUILDING_CATALOG } from './BuildingSystem.js';

/**
 * Crafting & Upgrade recipes for Tools (Wood/Iron/Tech Pickaxes, Ether Vacuum),
 * 4x4 Utility Van, and quick-launch links to Medieval Buildings & Furniture.
 */

export const CRAFT_RECIPES = [
  {
    id: 'pickaxe_wood',
    name: 'Pioche en Bois (Tier 1)',
    category: 'outil',
    icon: '⛏️',
    desc: 'Outil de départ. Récolte le Bois et la Pierre (Palier 1).',
    requiresForge: false,
    cost: { wood: 2 },
    isOwned: (player) => player.pickaxeTier >= 1,
    canCraftExtra: () => true,
    apply: (player) => {
      player.setPickaxeTier(1);
    }
  },
  {
    id: 'pickaxe_iron',
    name: 'Pioche en Fer Forgé (Tier 2)',
    category: 'outil',
    icon: '⚒️',
    desc: 'Minage plus rapide et débloque le Minerai de Fer (Palier 2).',
    requiresForge: true,
    cost: { wood: 4, stone: 10 },
    isOwned: (player) => player.pickaxeTier >= 2,
    canCraftExtra: () => true,
    apply: (player) => {
      player.setPickaxeTier(2);
      player.setTool('pickaxe');
    }
  },
  {
    id: 'van_4x4',
    name: 'Fourgon Utilitaire 4x4',
    category: 'vehicule',
    icon: '🚙',
    desc: 'Coffre 100 blocs, phares fonctionnels, benne visuelle et vitesse élevée.',
    requiresForge: true,
    cost: { wood: 10, stone: 10, iron: 8 },
    isOwned: (_player, vehicleManager) => vehicleManager.van.unlocked,
    canCraftExtra: () => true,
    apply: (_player, vehicleManager) => {
      vehicleManager.unlockVan();
    }
  },
  {
    id: 'pickaxe_tech',
    name: 'Pioche Tech Futuriste (Tier 3)',
    category: 'outil',
    icon: '⚡',
    desc: 'Lame Éther ultra-rapide. Débloque les Cristaux Bleus / Éther (Palier 3).',
    requiresForge: true,
    cost: { wood: 6, stone: 8, iron: 12 },
    isOwned: (player) => player.pickaxeTier >= 3,
    canCraftExtra: (player) => player.pickaxeTier >= 2,
    requirementHint: 'Nécessite d\'abord la Pioche en Fer Forgé',
    apply: (player) => {
      player.setPickaxeTier(3);
      player.setTool('pickaxe');
    }
  },
  {
    id: 'vacuum_turbo',
    name: 'Aspirateur Turbo Éther (Niv. 2)',
    category: 'outil',
    icon: '🌀',
    desc: 'Double le réservoir vitré (40 → 80 blocs) et agrandit le vortex lumineux.',
    requiresForge: true,
    cost: { iron: 8, crystal: 6 },
    isOwned: (player) => player.vacuumLevel >= 2,
    canCraftExtra: () => true,
    apply: (player) => {
      player.setVacuumLevel(2);
      player.setTool('vacuum');
    }
  }
];

export class CraftingSystem {
  constructor(player, vehicleManager, buildingSystem) {
    this.player = player;
    this.vehicleManager = vehicleManager;
    this.buildingSystem = buildingSystem;
  }

  getNearbyVehicleForCrafting() {
    return this.vehicleManager.getNearestVehicle(this.player.position, 14, false);
  }

  getRecipeStatus(recipe) {
    const owned = recipe.isOwned(this.player, this.vehicleManager);
    const hasForge = this.buildingSystem.hasForgeBuilt();
    const nearbyVeh = this.getNearbyVehicleForCrafting();
    const hasRes = this.player.hasResources(recipe.cost, nearbyVeh);
    const extraOk = recipe.canCraftExtra(this.player, this.vehicleManager);

    let lockedReason = null;
    if (owned) {
      lockedReason = 'Déjà débloqué';
    } else if (recipe.requiresForge && !hasForge) {
      lockedReason = 'Construis d\'abord un Atelier / Forge';
    } else if (!extraOk) {
      lockedReason = recipe.requirementHint || 'Prérequis manquant';
    } else if (!hasRes) {
      lockedReason = 'Ressources insuffisantes';
    }

    return {
      owned,
      canCraft: !owned && (!recipe.requiresForge || hasForge) && extraOk && hasRes,
      lockedReason,
      hasForge
    };
  }

  craft(recipeId) {
    const recipe = CRAFT_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return { ok: false, message: 'Recette inconnue' };

    const status = this.getRecipeStatus(recipe);
    if (!status.canCraft) {
      return { ok: false, message: status.lockedReason || 'Impossible de fabriquer' };
    }

    const nearbyVeh = this.getNearbyVehicleForCrafting();
    if (!this.player.consumeResources(recipe.cost, nearbyVeh)) {
      return { ok: false, message: 'Ressources insuffisantes' };
    }

    recipe.apply(this.player, this.vehicleManager, this.buildingSystem);
    return { ok: true, recipe };
  }

  getFurnitureAndBuildingRecipes() {
    const nearbyVeh = this.getNearbyVehicleForCrafting();
    const featuredIds = new Set([
      'forge', 'house', 'workbench', 'anvil', 'chest', 'bench',
      'brick_1x1', 'foundation_2x2', 'road_straight', 'bed_double',
      'fireplace', 'bakery_oven', 'gas_pump', 'carwash_arch'
    ]);
    return BUILDING_CATALOG.filter((b) => featuredIds.has(b.id)).map((b) => ({
      ...b,
      canAfford: this.buildingSystem.freeBuildMode || this.player.hasResources(b.cost, nearbyVeh)
    }));
  }
}
