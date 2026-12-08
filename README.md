# VoxelGuild — Vertical Slice 3D (Three.js / WebGL / Mobile iOS)

**VoxelGuild** est un prototype jouable complet et autonome (*Vertical Slice*) d'un jeu d'aventure, de récolte, de logistique et de construction libre en 3D **cel-shading** hybride **médiéval cosy & rétro-futuriste steampunk-moderne**, optimisé pour **iPhone 16e / Safari iOS à 60 FPS stables** et conçu sans étape de build obligatoire (ES Modules natifs, prêt pour GitHub Pages).

---

## ✨ Fonctionnalités du Vertical Slice

### 1. Direction Artistique & Performance Mobile
- **Cel-Shading stylisé détaillé :** `MeshToonMaterial` avec carte de gradient 4 paliers, contours encrés nets (`EdgesGeometry` sur le pionnier, les véhicules et les bâtiments + silhouettes `BackSide` instanciées sur la carrière et les arbres), et textures procédurales sur Canvas (bois usé, pierre taillée, filons de fer, cristaux d'Éther, laiton riveté, tôle rouillée, colombages médiévaux et tuiles).
- **Optimisation iPhone 16e (60 FPS) :**
  - `devicePixelRatio` plafonné à `Math.min(window.devicePixelRatio, 2)`.
  - Utilisation systématique de `THREE.InstancedMesh` pour les blocs de la carrière, arbres, rochers, nuages, ressources tombées au sol et particules de débris.
  - **Chunk Streaming (`32 × 32` unités) :** génération procédurale déterministe (seed fixe) qui charge les `5 × 5` parcelles autour du joueur et libère automatiquement la mémoire GPU/RAM des chunks éloignés.
  - Protection Safari iOS (`viewport-fit=cover`, `touch-action: none`, `user-select: none`, marges `env(safe-area-inset-*)`).

### 2. Boucle de Gameplay Complète
- **Carrière à ciel ouvert en 3 paliers (à l'Est du camp de base, reliée par une rampe carrossable) :**
  - **Palier 1 :** **Pierre** (et **Bois** dans les forêts alentour).
  - **Palier 2 :** **Minerai de Fer** (requiert la *Pioche en Fer Forgé*).
  - **Palier 3 :** **Cristaux Bleus / Éther** (requiert la *Pioche Tech Futuriste*).
- **Outils équipables (barre rapide) :**
  - **Pioche (3 paliers) :** *Bois* → *Fer Forgé* → *Tech Futuriste* (vitesse accrue + déblocage des minerais supérieurs).
  - **Aspirateur à Blocs (Signature Tool) :** sac dorsal en laiton avec réservoir en verre transparent qui se remplit visuellement de petits cubes colorés. Maintenir **ASPIRER** génère un vortex lumineux attirant à distance tous les blocs au sol dans un cône frontal.
  - **Marteau de Construction :** active la grille bleue holographique.
- **Véhicules & Logistique :**
  - **Charrette en bois (départ) :** coffre de **20 blocs**, vitesse modérée, chargement visible dans la benne.
  - **Fourgon utilitaire 4x4 (craftable à l'Atelier / Forge) :** coffre de **100 blocs**, plus rapide, phares fonctionnels (`SpotLight` + faisceaux) et benne arrière affichant dynamiquement les caisses/blocs chargés.
  - **Transfert rapide en 1 clic** entre le réservoir de l'aspirateur, le sac du joueur et le coffre du véhicule.
- **Construction Libre & Mobilier Médiéval :**
  - Grille bleue holographique avec **Aimantation Grille ON / Placement Libre OFF**, rotation par pas de `45°` et aperçu temps réel (**bleu = valide**, **rouge = collision / pente / ressources**).
  - Bâtiments & meubles : *Atelier / Forge*, *Maison Médiévale à colombages*, *Établi en bois*, *Enclume*, *Coffre de stockage* (+25 capacité sac), *Banc en bois*, *Lampadaire* (éclairage nocturne).
- **Sauvegarde Locale & Archivage Google Drive :**
  - Sauvegarde automatique dans `localStorage`.
  - Boutons **Exporter Sauvegarde (.json)** et **Importer Sauvegarde (.json)** dans le menu Pause pour archiver et transférer la progression via **Google Drive**.

---

## 🗂️ Architecture du Projet

```text
VoxelGuild/
├── index.html                    # Point d'entrée mobile-first, meta Safari iOS, importmap & structure UI
├── README.md                     # Documentation technique, contrôles et feuille de route
├── vendor/
│   └── three.module.min.js       # Three.js r170 ES Module autonome (MIT, zéro build, fonctionne hors-ligne)
└── src/
    ├── main.js                   # Initialisation WebGL/Three.js, boucle 60 FPS, cycle jour/nuit, gouttes & particules
    ├── styles/
    │   └── ui.css                # Interface tactile cel-shaded responsive (safe-areas iPhone 16e)
    ├── utils/
    │   └── ProceduralAssets.js   # Gradient cel-shading, textures procédurales Canvas, contours encrés & SFX Web Audio
    ├── world/
    │   └── ChunkManager.js       # Terrain déterministe, carrière 3 paliers + rampe, InstancedMesh & Chunk Streaming
    ├── entities/
    │   ├── Player.js             # Pionnier 3D cel-shaded, sac aspirateur vitré, pioches T1/T2/T3 & animations
    │   └── Vehicles.js           # Charrette (20) & Fourgon 4x4 (100), physique arcade & transferts 1 clic
    ├── systems/
    │   ├── BuildingSystem.js     # Grille holographique bleue, placement libre/aimanté, 7 modèles & démolition
    │   ├── CraftingSystem.js     # Recettes (Pioches Bois/Fer/Tech, 4x4, Aspirateur Turbo Éther, Meubles)
    │   └── SaveManager.js        # Auto-save localStorage + Export/Import JSON compatible Google Drive
    └── ui/
        ├── TouchControls.js      # Gestion multitouch iOS (joystick + caméra + action simultanés) & clavier/souris
        └── HUD.js                # HUD minimaliste, jauge aspirateur, tiroir de construction et modales
```

---

## 🎮 Contrôles

### 📱 Mobile / iPhone (Tactile Multitouch)
| Action | Commande |
| :--- | :--- |
| **Déplacement / Conduite** | Joystick virtuel en bas à gauche |
| **Caméra 3ème personne** | Glisser le doigt sur la zone droite / libre de l'écran |
| **Miner / Aspirer (maintenir) / Placer** | Gros bouton circulaire en bas à droite (**ACTION**) |
| **Changer d'outil** | Barre rapide en bas (*Pioche*, *Aspirateur*, *Construire*) |
| **Véhicules** | Boutons contextuels **MONTER / DESCENDRE**, **COFFRE** et **PHARES** |
| **Atelier & Construction** | Boutons **Atelier** et **Bâtir** (Grille ON/Libre, Pivoter 45°, Retirer) |

### 💻 Ordinateur (Clavier & Souris — AZERTY & QWERTY)
| Action | Touche |
| :--- | :--- |
| **Déplacement / Conduite** | `Z Q S D` / `W A S D` ou Flèches directionnelles (accélération/freinage/braquage réaliste sans drift) |
| **Caméra (TPS / FPS)** | Cliquer-glisser sur l'écran • `V` ou sélecteur **TPS / FPS** dans le menu principal / pause |
| **Miner / Aspirer (maintenir) / Placer** | `Espace` ou clic gauche |
| **Outils (Pioche / Aspirateur / Construire)** | `1`, `2`, `3` |
| **Monter / Descendre du véhicule** | `E` |
| **Ouvrir le Coffre / Transfert rapide** | `F` |
| **Mode Construction** | `B` (`R` pour pivoter, `G` pour Grille ON/OFF) |
| **Ouvrir l'Atelier / Craft** | `C` |
| **Phares 4x4** | `L` |
| **Pause & Sauvegarde (.json)** | `Échap` |

---

## 🚀 Lancer le Projet Localement ou sur GitHub Pages

Le projet utilise les **ES Modules natifs** et embarque `vendor/three.module.min.js` : **aucune installation npm ni compilation n'est nécessaire**.

### En local
```bash
# Avec Python 3
python3 -m http.server 8080

# Ou avec Node.js
npx serve .
```
Puis ouvrez `http://localhost:8080` dans votre navigateur (ou sur votre iPhone via l'IP locale du réseau).

### Déploiement GitHub Pages
1. Poussez la branche `main` sur GitHub.
2. Dans **Settings → Pages**, sélectionnez **Deploy from a branch** (`main`, dossier `/ (root)`).
3. Ouvrez l'URL GitHub Pages sur Safari iOS et utilisez **Partager → Sur l'écran d'accueil** pour jouer en plein écran façon application native.

---

## 🗺️ Feuille de Route (Mises à Jour Futures)

- **Phase 2 — Automatisation & Guilde :** PNJ artisans (mineur/bûcheron) assignables à l'Atelier, tapis roulants steampunk et silo de stockage connecté.
- **Phase 3 — Biomes & Monde Étendu :** Forêt de séquoias géants, canyons de cuivre, ruines d'Éther et points de téléportation de guilde sur la carte continentale.
- **Phase 4 — Logistique Avancée :** Remorque attelable au 4x4, grue de carrière mobile et personnalisation de peinture/phares.
- **Phase 5 — Multijoueur Coop Cosy (WebRTC / WebSockets) :** Visite de camps entre amis et chantiers coopératifs.