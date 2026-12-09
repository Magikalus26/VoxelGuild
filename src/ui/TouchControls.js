/**
 * Multi-touch iOS Safari & Desktop input controller for VoxelGuild.
 * Handles left virtual joystick, right-screen 3rd-person orbit camera drag,
 * and simultaneous right-thumb holdable action buttons without touch conflicts.
 */

export class TouchControls {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    this.moveVector = { x: 0, y: 0 };
    this.cameraDelta = { x: 0, y: 0 };
    this.actionHeld = false;

    // Independent touch identifiers for conflict-free iOS multitouch
    this.joystickTouchId = null;
    this.joystickOrigin = { x: 0, y: 0 };
    this.joystickMaxRadius = 46;

    this.cameraTouchId = null;
    this.cameraLast = { x: 0, y: 0 };

    // Desktop mouse drag & keyboard state
    this.mouseDragging = false;
    this.mouseLast = { x: 0, y: 0 };
    this.mouseDownPos = { x: 0, y: 0 };
    this.mouseActionCandidate = false;
    this.keys = new Set();

    // DOM elements
    this.cameraZone = document.getElementById('camera-touch-zone');
    this.joystickZone = document.getElementById('joystick-zone');
    this.joystickBase = document.getElementById('joystick-base');
    this.joystickKnob = document.getElementById('joystick-knob');
    this.actionBtn = document.getElementById('btn-action');

    this._bindTouchEvents();
    this._bindActionEvents();
    this._bindDesktopEvents();
  }

  _bindTouchEvents() {
    // Prevent iOS Safari pinch-zoom and gesture zoom globally
    document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
    document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });

    // 1. Left Virtual Joystick
    if (this.joystickZone) {
      this.joystickZone.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (this.joystickTouchId !== null) return;
          const touch = e.changedTouches[0];
          if (!touch) return;
          this.joystickTouchId = touch.identifier;

          const rect = this.joystickBase.getBoundingClientRect();
          this.joystickOrigin.x = rect.left + rect.width * 0.5;
          this.joystickOrigin.y = rect.top + rect.height * 0.5;
          this.joystickBase.classList.add('active');
          this._updateJoystickFromPoint(touch.clientX, touch.clientY);
        },
        { passive: false }
      );

      this.joystickZone.addEventListener(
        'touchmove',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          for (const touch of e.changedTouches) {
            if (touch.identifier === this.joystickTouchId) {
              this._updateJoystickFromPoint(touch.clientX, touch.clientY);
              break;
            }
          }
        },
        { passive: false }
      );

      const endJoystick = (e) => {
        for (const touch of e.changedTouches) {
          if (touch.identifier === this.joystickTouchId) {
            this.joystickTouchId = null;
            this.moveVector.x = 0;
            this.moveVector.y = 0;
            this.joystickKnob.style.transform = 'translate(-50%, -50%)';
            this.joystickBase.classList.remove('active');
            break;
          }
        }
      };
      this.joystickZone.addEventListener('touchend', endJoystick, { passive: false });
      this.joystickZone.addEventListener('touchcancel', endJoystick, { passive: false });
    }

    // 2. Right / Open Screen Camera Drag Zone
    if (this.cameraZone) {
      this.cameraZone.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          if (this.cameraTouchId !== null) return;
          const touch = e.changedTouches[0];
          if (!touch) return;
          this.cameraTouchId = touch.identifier;
          this.cameraLast.x = touch.clientX;
          this.cameraLast.y = touch.clientY;
        },
        { passive: false }
      );

      this.cameraZone.addEventListener(
        'touchmove',
        (e) => {
          e.preventDefault();
          for (const touch of e.changedTouches) {
            if (touch.identifier === this.cameraTouchId) {
              const dx = touch.clientX - this.cameraLast.x;
              const dy = touch.clientY - this.cameraLast.y;
              this.cameraLast.x = touch.clientX;
              this.cameraLast.y = touch.clientY;
              this.cameraDelta.x += dx;
              this.cameraDelta.y += dy;
              break;
            }
          }
        },
        { passive: false }
      );

      const endCamera = (e) => {
        for (const touch of e.changedTouches) {
          if (touch.identifier === this.cameraTouchId) {
            this.cameraTouchId = null;
            break;
          }
        }
      };
      this.cameraZone.addEventListener('touchend', endCamera, { passive: false });
      this.cameraZone.addEventListener('touchcancel', endCamera, { passive: false });
    }
  }

  _updateJoystickFromPoint(px, py) {
    const dx = px - this.joystickOrigin.x;
    const dy = py - this.joystickOrigin.y;
    const dist = Math.hypot(dx, dy);
    const maxR = this.joystickMaxRadius;

    const clamped = Math.min(dist, maxR);
    const angle = Math.atan2(dy, dx);
    const ox = Math.cos(angle) * clamped;
    const oy = Math.sin(angle) * clamped;

    this.joystickKnob.style.transform = `translate(calc(-50% + ${ox.toFixed(1)}px), calc(-50% + ${oy.toFixed(1)}px))`;

    const norm = clamped / maxR;
    if (norm < 0.08) {
      this.moveVector.x = 0;
      this.moveVector.y = 0;
    } else {
      // Invert Y so pushing stick UP means forward (+1)
      this.moveVector.x = (ox / maxR);
      this.moveVector.y = -(oy / maxR);
    }
  }

  _bindActionEvents() {
    if (!this.actionBtn) return;

    const startAction = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.actionHeld = true;
      this.actionBtn.classList.add('pressed');
      if (this.callbacks.onActionPress) this.callbacks.onActionPress();
    };

    const stopAction = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.actionHeld = false;
      this.actionBtn.classList.remove('pressed');
      if (this.callbacks.onActionRelease) this.callbacks.onActionRelease();
    };

    this.actionBtn.addEventListener('touchstart', startAction, { passive: false });
    this.actionBtn.addEventListener('touchend', stopAction, { passive: false });
    this.actionBtn.addEventListener('touchcancel', stopAction, { passive: false });

    this.actionBtn.addEventListener('mousedown', startAction);
    window.addEventListener('mouseup', () => {
      if (this.actionHeld) {
        this.actionHeld = false;
        this.actionBtn.classList.remove('pressed');
        if (this.callbacks.onActionRelease) this.callbacks.onActionRelease();
      }
    });
  }

  _bindDesktopEvents() {
    // Mouse orbit camera drag on viewport
    if (this.cameraZone) {
      this.cameraZone.addEventListener('mousedown', (e) => {
        if (e.button === 0 || e.button === 2) {
          this.mouseDragging = true;
          this.mouseLast.x = e.clientX;
          this.mouseLast.y = e.clientY;
          this.mouseDownPos.x = e.clientX;
          this.mouseDownPos.y = e.clientY;
          this.mouseActionCandidate = e.button === 0;
        }
      });

      this.cameraZone.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    window.addEventListener('mousemove', (e) => {
      if (!this.mouseDragging) return;
      const dx = e.clientX - this.mouseLast.x;
      const dy = e.clientY - this.mouseLast.y;
      this.mouseLast.x = e.clientX;
      this.mouseLast.y = e.clientY;
      this.cameraDelta.x += dx;
      this.cameraDelta.y += dy;

      if (Math.hypot(e.clientX - this.mouseDownPos.x, e.clientY - this.mouseDownPos.y) > 8) {
        this.mouseActionCandidate = false;
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.mouseDragging && this.mouseActionCandidate) {
        if (this.callbacks.onCanvasTap) this.callbacks.onCanvasTap();
      }
      this.mouseDragging = false;
      this.mouseActionCandidate = false;
    });

    // Layout-independent keyboard controls (works on both AZERTY ZQSD and QWERTY WASD!)
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      this.keys.add(e.code);

      if (e.repeat) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.actionHeld = true;
        if (this.callbacks.onActionPress) this.callbacks.onActionPress();
      } else if (e.code === 'Digit1') {
        this.callbacks.onSelectTool?.('pickaxe');
      } else if (e.code === 'Digit2') {
        this.callbacks.onSelectTool?.('vacuum');
      } else if (e.code === 'Digit3') {
        this.callbacks.onSelectTool?.('hammer');
      } else if (e.code === 'KeyE') {
        this.callbacks.onMountToggle?.();
      } else if (e.code === 'KeyB') {
        this.callbacks.onBuildToggle?.();
      } else if (e.code === 'KeyC') {
        this.callbacks.onCraftToggle?.();
      } else if (e.code === 'KeyF') {
        this.callbacks.onTrunkToggle?.();
      } else if (e.code === 'KeyR') {
        this.callbacks.onRotateBuild?.();
      } else if (e.code === 'KeyG') {
        this.callbacks.onSnapToggle?.();
      } else if (e.code === 'KeyP') {
        this.callbacks.onPipetteToggle?.();
      } else if (e.code === 'KeyX') {
        this.callbacks.onDemolishToggle?.();
      } else if (e.code === 'PageUp' || e.code === 'BracketRight') {
        this.callbacks.onHeightUp?.();
      } else if (e.code === 'PageDown' || e.code === 'BracketLeft') {
        this.callbacks.onHeightDown?.();
      } else if (e.code === 'KeyL') {
        this.callbacks.onHeadlightsToggle?.();
      } else if (e.code === 'KeyV') {
        this.callbacks.onCameraModeToggle?.();
      } else if (e.code === 'Escape') {
        this.callbacks.onPauseToggle?.();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') {
        this.actionHeld = false;
        if (this.callbacks.onActionRelease) this.callbacks.onActionRelease();
      }
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.actionHeld = false;
      this.moveVector.x = 0;
      this.moveVector.y = 0;
    });
  }

  /**
   * Returns combined movement vector (joystick has priority; otherwise keyboard).
   */
  getMoveVector() {
    if (this.joystickTouchId !== null) {
      return { x: this.moveVector.x, y: this.moveVector.y };
    }
    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    const len = Math.hypot(kx, ky);
    if (len > 1) {
      kx /= len;
      ky /= len;
    }
    return { x: kx, y: ky };
  }

  /**
   * Consumes accumulated camera drag delta since the previous frame.
   */
  consumeCameraDelta() {
    const out = { x: this.cameraDelta.x, y: this.cameraDelta.y };
    this.cameraDelta.x = 0;
    this.cameraDelta.y = 0;
    return out;
  }

  resetAll() {
    this.joystickTouchId = null;
    this.cameraTouchId = null;
    this.actionHeld = false;
    this.moveVector.x = 0;
    this.moveVector.y = 0;
    this.cameraDelta.x = 0;
    this.cameraDelta.y = 0;
    if (this.joystickKnob) this.joystickKnob.style.transform = 'translate(-50%, -50%)';
    if (this.joystickBase) this.joystickBase.classList.remove('active');
    if (this.actionBtn) this.actionBtn.classList.remove('pressed');
  }
}
