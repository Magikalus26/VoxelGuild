import * as THREE from 'three';

/**
 * Procedural cel-shading textures, materials, inked outline utilities,
 * and lightweight iOS-safe Web Audio sound effects for VoxelGuild.
 */

export const RESOURCE_META = {
  wood: {
    id: 'wood',
    name: 'Bois',
    tier: 1,
    color: 0xa46b39,
    hex: '#a46b39',
    accent: '#d69c63',
    icon: '🪵'
  },
  stone: {
    id: 'stone',
    name: 'Pierre',
    tier: 1,
    color: 0x8e939c,
    hex: '#8e939c',
    accent: '#c2c7d0',
    icon: '🪨'
  },
  iron: {
    id: 'iron',
    name: 'Fer',
    tier: 2,
    color: 0xc27b4b,
    hex: '#c27b4b',
    accent: '#e2a472',
    icon: '⛓️'
  },
  crystal: {
    id: 'crystal',
    name: 'Cristal',
    tier: 3,
    color: 0x38bdf8,
    hex: '#38bdf8',
    accent: '#93e5ff',
    icon: '💎'
  }
};

export const RESOURCE_KEYS = ['wood', 'stone', 'iron', 'crystal'];

// Deterministic PRNG (Mulberry32) for procedural textures
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let _toonGradientMap = null;
let _inkLineMaterial = null;
let _inkBacksideMaterial = null;
const _textureCache = new Map();

/**
 * 4-step warm cel-shading gradient map (RGBA for maximum WebGL/iOS Safari compatibility).
 */
export function getToonGradientMap() {
  if (_toonGradientMap) return _toonGradientMap;
  const bands = [92, 148, 206, 255];
  const data = new Uint8Array(bands.length * 4);
  for (let i = 0; i < bands.length; i++) {
    const v = bands[i];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, bands.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _toonGradientMap = tex;
  return tex;
}

export function getInkLineMaterial() {
  if (!_inkLineMaterial) {
    _inkLineMaterial = new THREE.LineBasicMaterial({
      color: 0x1c1512,
      transparent: true,
      opacity: 0.88
    });
  }
  return _inkLineMaterial;
}

export function getInkBacksideMaterial() {
  if (!_inkBacksideMaterial) {
    _inkBacksideMaterial = new THREE.MeshBasicMaterial({
      color: 0x1a1411,
      side: THREE.BackSide
    });
  }
  return _inkBacksideMaterial;
}

function makeCanvasTexture(key, size, drawFn, repeatX = 1, repeatY = 1) {
  if (_textureCache.has(key)) return _textureCache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  _textureCache.set(key, tex);
  return tex;
}

/**
 * Generates crisp stylized procedural textures (wood, carved stone, iron ore,
 * ether crystal, steampunk brass, weathered sheet metal, timber plaster, roof, terrain).
 */
export function getProceduralTexture(type) {
  switch (type) {
    case 'wood':
      return makeCanvasTexture('wood', 128, (ctx, s) => {
        const rand = mulberry32(101);
        ctx.fillStyle = '#9c6638';
        ctx.fillRect(0, 0, s, s);
        const planks = 4;
        const ph = s / planks;
        for (let p = 0; p < planks; p++) {
          const y = p * ph;
          const shade = Math.floor((rand() - 0.5) * 20);
          ctx.fillStyle = `rgb(${156 + shade}, ${102 + shade}, ${56 + Math.floor(shade * 0.6)})`;
          ctx.fillRect(0, y, s, ph);
          // Wood grain streaks
          for (let g = 0; g < 16; g++) {
            ctx.fillStyle = rand() > 0.5 ? 'rgba(65,36,16,0.22)' : 'rgba(220,168,108,0.16)';
            const gy = y + rand() * (ph - 3);
            ctx.fillRect(0, gy, s, 1 + rand() * 2);
          }
          // Plank seam (inked line)
          ctx.fillStyle = '#2d1a0d';
          ctx.fillRect(0, y, s, 2.5);
          // Vertical joint + brass nails
          const jx = Math.floor(((p * 47 + 22) % (s - 20)) + 10);
          ctx.fillRect(jx, y, 2, ph);
          ctx.fillStyle = '#3c2d23';
          ctx.beginPath();
          ctx.arc(jx - 5, y + 6, 2, 0, Math.PI * 2);
          ctx.arc(jx - 5, y + ph - 6, 2, 0, Math.PI * 2);
          ctx.arc(jx + 7, y + 6, 2, 0, Math.PI * 2);
          ctx.arc(jx + 7, y + ph - 6, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      });

    case 'darkWood':
      return makeCanvasTexture('darkWood', 128, (ctx, s) => {
        const rand = mulberry32(109);
        ctx.fillStyle = '#5c3b22';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 40; i++) {
          ctx.fillStyle = rand() > 0.5 ? 'rgba(32,18,8,0.28)' : 'rgba(130,86,48,0.2)';
          ctx.fillRect(0, rand() * s, s, 2 + rand() * 3);
        }
        ctx.strokeStyle = '#24140a';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, s - 2, s - 2);
      });

    case 'stone':
      return makeCanvasTexture('stone', 128, (ctx, s) => {
        const rand = mulberry32(202);
        ctx.fillStyle = '#7f8690';
        ctx.fillRect(0, 0, s, s);
        // Ashlar carved blocks
        const rows = 4;
        const rh = s / rows;
        for (let r = 0; r < rows; r++) {
          const offset = (r % 2) * 32;
          for (let c = -1; c < 3; c++) {
            const bx = c * 64 + offset;
            const by = r * rh;
            const tone = 118 + Math.floor(rand() * 28);
            ctx.fillStyle = `rgb(${tone}, ${tone + 4}, ${tone + 10})`;
            ctx.fillRect(bx + 2, by + 2, 60, rh - 4);
            // Highlight top edge
            ctx.fillStyle = 'rgba(255,255,255,0.18)';
            ctx.fillRect(bx + 3, by + 3, 58, 4);
            // Shadow bottom edge
            ctx.fillStyle = 'rgba(25,30,38,0.25)';
            ctx.fillRect(bx + 3, by + rh - 6, 58, 4);
          }
          // Mortar line
          ctx.fillStyle = '#333840';
          ctx.fillRect(0, r * rh, s, 2.5);
        }
        // Subtle stylized stone speckles & cracks
        for (let i = 0; i < 35; i++) {
          ctx.fillStyle = rand() > 0.5 ? 'rgba(30,35,42,0.22)' : 'rgba(230,235,245,0.18)';
          ctx.fillRect(rand() * s, rand() * s, 3 + rand() * 4, 2 + rand() * 3);
        }
      });

    case 'iron':
      return makeCanvasTexture('iron', 128, (ctx, s) => {
        const rand = mulberry32(303);
        ctx.fillStyle = '#5c616b';
        ctx.fillRect(0, 0, s, s);
        // Angular rock facets
        for (let i = 0; i < 20; i++) {
          const v = 74 + Math.floor(rand() * 30);
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 7})`;
          ctx.fillRect(rand() * s, rand() * s, 14 + rand() * 26, 12 + rand() * 22);
        }
        // Metallic copper-iron ore veins
        for (let v = 0; v < 14; v++) {
          const vx = 10 + rand() * (s - 20);
          const vy = 10 + rand() * (s - 20);
          const vw = 10 + rand() * 16;
          const vh = 8 + rand() * 12;
          ctx.fillStyle = '#2d1c12';
          ctx.fillRect(vx - 2, vy - 2, vw + 4, vh + 4);
          ctx.fillStyle = rand() > 0.35 ? '#c97b45' : '#e09a64';
          ctx.fillRect(vx, vy, vw, vh);
          ctx.fillStyle = '#ffd5a8';
          ctx.fillRect(vx + 2, vy + 2, vw * 0.45, 3);
        }
      });

    case 'crystal':
      return makeCanvasTexture('crystal', 128, (ctx, s) => {
        const rand = mulberry32(404);
        const grad = ctx.createLinearGradient(0, 0, s, s);
        grad.addColorStop(0, '#0284c7');
        grad.addColorStop(0.5, '#38bdf8');
        grad.addColorStop(1, '#7dd3fc');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, s, s);
        // Faceted crystalline shards
        for (let i = 0; i < 16; i++) {
          ctx.beginPath();
          const x = rand() * s;
          const y = rand() * s;
          ctx.moveTo(x, y);
          ctx.lineTo(x + (rand() - 0.5) * 48, y + (rand() - 0.5) * 48);
          ctx.lineTo(x + (rand() - 0.5) * 48, y + (rand() - 0.5) * 48);
          ctx.closePath();
          ctx.fillStyle = rand() > 0.45 ? 'rgba(224,248,255,0.34)' : 'rgba(8,66,120,0.32)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      });

    case 'brass':
      return makeCanvasTexture('brass', 128, (ctx, s) => {
        const rand = mulberry32(505);
        const grad = ctx.createLinearGradient(0, 0, s, s);
        grad.addColorStop(0, '#c99238');
        grad.addColorStop(0.45, '#e8be63');
        grad.addColorStop(1, '#9f6b24');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, s, s);
        // Brushed lines
        for (let i = 0; i < 45; i++) {
          ctx.fillStyle = rand() > 0.5 ? 'rgba(255,244,200,0.16)' : 'rgba(80,45,10,0.14)';
          ctx.fillRect(0, rand() * s, s, 1.5);
        }
        // Rivet border
        ctx.strokeStyle = '#5c3c12';
        ctx.lineWidth = 3;
        ctx.strokeRect(4, 4, s - 8, s - 8);
        for (let x = 14; x < s; x += 24) {
          for (const y of [12, s - 12]) {
            ctx.fillStyle = '#5c3c12';
            ctx.beginPath();
            ctx.arc(x, y, 3.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ffe59e';
            ctx.beginPath();
            ctx.arc(x - 1, y - 1, 1.6, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });

    case 'rustedMetal':
      return makeCanvasTexture('rustedMetal', 128, (ctx, s) => {
        const rand = mulberry32(606);
        // Retro utility teal-olive painted sheet metal with weathered rust patches
        ctx.fillStyle = '#48757a';
        ctx.fillRect(0, 0, s, s);
        // Panel seams
        ctx.strokeStyle = '#253d40';
        ctx.lineWidth = 3;
        ctx.strokeRect(2, 2, s - 4, s - 4);
        ctx.beginPath();
        ctx.moveTo(0, s * 0.5);
        ctx.lineTo(s, s * 0.5);
        ctx.stroke();
        // Weathering & rust edges
        for (let i = 0; i < 24; i++) {
          ctx.fillStyle = rand() > 0.4 ? 'rgba(154,78,38,0.42)' : 'rgba(196,112,56,0.32)';
          const rx = rand() * s;
          const ry = rand() > 0.5 ? rand() * 18 : s - rand() * 20;
          ctx.fillRect(rx, ry, 6 + rand() * 14, 4 + rand() * 10);
        }
        // Subtle scratch highlights
        for (let i = 0; i < 12; i++) {
          ctx.fillStyle = 'rgba(218,240,242,0.25)';
          ctx.fillRect(rand() * s, rand() * s, 8 + rand() * 14, 1.5);
        }
      });

    case 'plasterTimber':
      return makeCanvasTexture('plasterTimber', 128, (ctx, s) => {
        const rand = mulberry32(707);
        // Warm medieval cream plaster
        ctx.fillStyle = '#eee3cd';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 45; i++) {
          ctx.fillStyle = rand() > 0.5 ? 'rgba(190,170,138,0.22)' : 'rgba(255,250,238,0.3)';
          ctx.fillRect(rand() * s, rand() * s, 6 + rand() * 14, 4 + rand() * 10);
        }
        // Dark oak colombages (half-timber frame)
        ctx.fillStyle = '#4c301c';
        ctx.fillRect(0, 0, s, 12);
        ctx.fillRect(0, s - 12, s, 12);
        ctx.fillRect(0, 0, 12, s);
        ctx.fillRect(s - 12, 0, 12, s);
        ctx.fillRect(s * 0.5 - 5, 0, 10, s);
        // Diagonal brace
        ctx.strokeStyle = '#4c301c';
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.moveTo(8, s - 8);
        ctx.lineTo(s * 0.5, 10);
        ctx.moveTo(s - 8, s - 8);
        ctx.lineTo(s * 0.5, 10);
        ctx.stroke();
        // Ink edge
        ctx.strokeStyle = '#24140a';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, s - 2, s - 2);
      });

    case 'roofTile':
      return makeCanvasTexture('roofTile', 128, (ctx, s) => {
        const rand = mulberry32(808);
        ctx.fillStyle = '#a44b35';
        ctx.fillRect(0, 0, s, s);
        const rows = 6;
        const rh = s / rows;
        for (let r = 0; r < rows; r++) {
          const offset = (r % 2) * 16;
          for (let c = -1; c < 5; c++) {
            const x = c * 32 + offset;
            const y = r * rh;
            const shift = Math.floor((rand() - 0.5) * 22);
            ctx.fillStyle = `rgb(${168 + shift}, ${76 + Math.floor(shift * 0.5)}, ${52 + Math.floor(shift * 0.4)})`;
            ctx.fillRect(x + 1, y + 1, 30, rh - 2);
            ctx.fillStyle = 'rgba(255,210,175,0.18)';
            ctx.fillRect(x + 2, y + 2, 28, 3);
            ctx.fillStyle = '#3b1911';
            ctx.fillRect(x, y + rh - 2.5, 32, 2.5);
          }
        }
      });

    case 'terrain':
      return makeCanvasTexture('terrain', 128, (ctx, s) => {
        const rand = mulberry32(909);
        // Neutral light stylized brushwork so vertexColors tint it cleanly
        ctx.fillStyle = '#ecebe4';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 90; i++) {
          const bright = rand() > 0.5;
          ctx.fillStyle = bright ? 'rgba(255,255,255,0.22)' : 'rgba(95,95,88,0.14)';
          ctx.fillRect(rand() * s, rand() * s, 4 + rand() * 12, 3 + rand() * 8);
        }
      }, 4, 4);

    default:
      return null;
  }
}

/**
 * Helper to create a crisp cel-shaded MeshToonMaterial with optional procedural texture.
 */
export function createToonMaterial(options = {}) {
  const { textureType, color = 0xffffff, ...rest } = options;
  const matOptions = {
    color,
    gradientMap: getToonGradientMap(),
    ...rest
  };
  if (textureType) {
    matOptions.map = getProceduralTexture(textureType);
  }
  return new THREE.MeshToonMaterial(matOptions);
}

/**
 * Adds sharp comic/cel-shaded inked edges via EdgesGeometry.
 */
export function addInkOutline(mesh, thresholdAngle = 22) {
  if (!mesh || !mesh.geometry) return null;
  const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
  const line = new THREE.LineSegments(edges, getInkLineMaterial());
  line.raycast = () => {};
  mesh.add(line);
  return line;
}

/**
 * Adds inked outlines to every Mesh child inside a Group.
 */
export function outlineGroup(group, thresholdAngle = 24) {
  group.traverse((child) => {
    if (child.isMesh && !child.userData.noOutline) {
      addInkOutline(child, thresholdAngle);
    }
  });
  return group;
}

/**
 * Lightweight procedural Web Audio synthesizer (iOS Safari compatible).
 */
export class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.vacuumOsc = null;
    this.vacuumGain = null;
    this.vacuumActive = false;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted) this.setVacuumSound(false);
  }

  playHit(resourceType = 'stone', blocked = false) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.ctx.destination);

    if (blocked) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.12);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
      return;
    }

    const baseFreq = {
      wood: 155,
      stone: 210,
      iron: 340,
      crystal: 640
    }[resourceType] || 200;

    osc.type = resourceType === 'crystal' ? 'sine' : resourceType === 'iron' ? 'triangle' : 'square';
    osc.frequency.setValueAtTime(baseFreq * (0.92 + Math.random() * 0.16), now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.11);

    gain.gain.setValueAtTime(resourceType === 'crystal' ? 0.14 : 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playBreak(resourceType = 'stone') {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const freqs = resourceType === 'crystal' ? [587, 880, 1174] : [180, 260, 120];
    freqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = resourceType === 'crystal' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.03);
      osc.frequency.exponentialRampToValueAtTime(f * 0.6, now + idx * 0.03 + 0.14);
      gain.gain.setValueAtTime(0.11, now + idx * 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.03 + 0.15);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.03);
      osc.stop(now + idx * 0.03 + 0.16);
    });
  }

  playVacuumPop(fillRatio = 0.5) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const startF = 360 + fillRatio * 340;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(startF * 1.45, now + 0.08);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  setVacuumSound(active) {
    if (this.muted || !this.ctx) active = false;
    if (active === this.vacuumActive) return;
    this.vacuumActive = active;
    const now = this.ctx ? this.ctx.currentTime : 0;

    if (active) {
      try {
        this.vacuumOsc = this.ctx.createOscillator();
        this.vacuumGain = this.ctx.createGain();
        this.vacuumOsc.type = 'sawtooth';
        this.vacuumOsc.frequency.setValueAtTime(92, now);
        // Soft lowpass filter for cozy brass vacuum hum
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(280, now);
        this.vacuumGain.gain.setValueAtTime(0.001, now);
        this.vacuumGain.gain.linearRampToValueAtTime(0.055, now + 0.12);
        this.vacuumOsc.connect(filter);
        filter.connect(this.vacuumGain);
        this.vacuumGain.connect(this.ctx.destination);
        this.vacuumOsc.start(now);
      } catch {
        this.vacuumActive = false;
      }
    } else if (this.vacuumOsc && this.vacuumGain) {
      try {
        this.vacuumGain.gain.cancelScheduledValues(now);
        this.vacuumGain.gain.setTargetAtTime(0.0001, now, 0.04);
        const oscRef = this.vacuumOsc;
        setTimeout(() => {
          try {
            oscRef.stop();
            oscRef.disconnect();
          } catch {}
        }, 140);
      } catch {}
      this.vacuumOsc = null;
      this.vacuumGain = null;
    }
  }

  playBuild() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [220, 330, 440].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.055);
      gain.gain.setValueAtTime(0.12, now + idx * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.18);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.19);
    });
  }

  playCraft() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [392, 523.25, 659.25, 783.99].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.065);
      gain.gain.setValueAtTime(0.12, now + idx * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.25);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.26);
    });
  }

  playUI() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.045);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}
