/**
 * SaveManager: Automatic localStorage persistence + .json Export / Import
 * designed for effortless backup and sync via Google Drive on iPhone & Desktop.
 */

const STORAGE_KEY = 'voxelguild_save_v1';
const PREFS_KEY = 'voxelguild_prefs_v1';
const SAVE_VERSION = 1;

export class SaveManager {
  constructor() {
    this.lastSaveTimestamp = 0;
  }

  _readPrefs() {
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      return raw ? JSON.parse(raw) || {} : {};
    } catch {
      return {};
    }
  }

  _writePrefs(patch) {
    try {
      const cur = this._readPrefs();
      window.localStorage.setItem(PREFS_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch {}
  }

  loadCameraMode() {
    const prefs = this._readPrefs();
    if (prefs.cameraMode === 'fps' || prefs.cameraMode === 'tps') return prefs.cameraMode;
    const save = this.loadLocal();
    if (save?.cameraMode === 'fps' || save?.cameraMode === 'tps') return save.cameraMode;
    return 'tps';
  }

  saveCameraMode(mode) {
    const valid = mode === 'fps' ? 'fps' : 'tps';
    this._writePrefs({ cameraMode: valid });
    return valid;
  }

  loadFreeBuildMode() {
    const prefs = this._readPrefs();
    if (typeof prefs.freeBuildMode === 'boolean') return prefs.freeBuildMode;
    const save = this.loadLocal();
    if (typeof save?.freeBuildMode === 'boolean') return save.freeBuildMode;
    return false;
  }

  saveFreeBuildMode(enabled) {
    const val = Boolean(enabled);
    this._writePrefs({ freeBuildMode: val });
    return val;
  }

  hasLocalSave() {
    try {
      return Boolean(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      return false;
    }
  }

  buildSnapshot({ player, vehicleManager, buildingSystem, chunkManager, dayTime, cameraMode, freeBuildMode }) {
    return {
      app: 'VoxelGuild',
      version: SAVE_VERSION,
      savedAt: new Date().toISOString(),
      dayTime: typeof dayTime === 'number' ? dayTime : 0.28,
      cameraMode: cameraMode === 'fps' ? 'fps' : 'tps',
      freeBuildMode: Boolean(freeBuildMode),
      player: player.serialize(),
      vehicles: vehicleManager.serialize(),
      buildings: buildingSystem.serialize(),
      minedNodes: Array.from(chunkManager.minedNodes)
    };
  }

  saveLocal(context) {
    try {
      const snapshot = this.buildSnapshot(context);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      if (context.cameraMode) this.saveCameraMode(context.cameraMode);
      if (typeof context.freeBuildMode === 'boolean') this.saveFreeBuildMode(context.freeBuildMode);
      this.lastSaveTimestamp = Date.now();
      return { ok: true, snapshot };
    } catch (err) {
      return { ok: false, error: err?.message || 'Erreur localStorage' };
    }
  }

  loadLocal() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return this.validateSave(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  clearLocal() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  validateSave(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.app !== 'VoxelGuild') return false;
    if (!data.player || typeof data.player !== 'object') return false;
    return true;
  }

  applySnapshot(snapshot, { player, vehicleManager, buildingSystem, chunkManager, setDayTime, setCameraMode, setFreeBuildMode }) {
    if (!this.validateSave(snapshot)) return false;

    if (player.mountedVehicle) {
      player.setMounted(null);
    }
    chunkManager.loadMinedNodes(snapshot.minedNodes || []);
    player.deserialize(snapshot.player);
    vehicleManager.deserialize(snapshot.vehicles || []);
    buildingSystem.deserialize(snapshot.buildings || [], player);
    if (typeof snapshot.dayTime === 'number' && typeof setDayTime === 'function') {
      setDayTime(snapshot.dayTime);
    }
    if ((snapshot.cameraMode === 'fps' || snapshot.cameraMode === 'tps') && typeof setCameraMode === 'function') {
      setCameraMode(snapshot.cameraMode, false);
    }
    if (typeof snapshot.freeBuildMode === 'boolean' && typeof setFreeBuildMode === 'function') {
      setFreeBuildMode(snapshot.freeBuildMode, false);
    }
    return true;
  }

  /**
   * Exports current progress as a downloadable .json file ready for Google Drive archival.
   */
  exportToJsonFile(context) {
    const snapshot = this.buildSnapshot(context);
    const jsonStr = JSON.stringify(snapshot, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
    const filename = `voxelguild-save-${stamp}.json`;

    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    return { ok: true, filename };
  }

  /**
   * Reads and validates an imported .json file (e.g. downloaded from Google Drive).
   */
  importFromJsonFile(file) {
    return new Promise((resolve) => {
      if (!file) {
        resolve({ ok: false, error: 'Aucun fichier sélectionné' });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ''));
          if (!this.validateSave(parsed)) {
            resolve({ ok: false, error: 'Fichier de sauvegarde VoxelGuild invalide.' });
            return;
          }
          try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          } catch {}
          resolve({ ok: true, snapshot: parsed });
        } catch {
          resolve({ ok: false, error: 'Impossible de lire le JSON.' });
        }
      };
      reader.onerror = () => resolve({ ok: false, error: 'Erreur de lecture du fichier.' });
      reader.readAsText(file);
    });
  }
}
