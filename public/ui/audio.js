(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RoC = root.RoC || {};
    root.RoC.AUDIO = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STORAGE_KEY = 'roc_audio_prefs_v1';

  const TRACKS = {
    menu: 'assets/audio/swan-lake-act1.mp3',
    gameplay: [
      'assets/audio/dance-of-the-knights.mp3',
      'assets/audio/mozart-symphony-25-mvt1.mp3',
    ],
  };

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          musicEnabled: p.musicEnabled !== false,
          sfxEnabled: p.sfxEnabled !== false,
          volume: typeof p.volume === 'number' && Number.isFinite(p.volume)
            ? Math.max(0, Math.min(1, p.volume))
            : 0.18,
        };
      }
    } catch {}
    // Default music volume is intentionally quite low for atmospheric background listening
    return { musicEnabled: true, sfxEnabled: true, volume: 0.18 };
  }

  function savePrefs(prefs) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {}
  }

  class AudioManager {
    constructor() {
      const prefs = loadPrefs();
      this.musicEnabled = prefs.musicEnabled;
      this.sfxEnabled = prefs.sfxEnabled;
      this.volume = prefs.volume; // 0..1 slider value (default 0.18)

      this.mode = null; // 'menu' | 'gameplay'
      this.gameplayIndex = 0; // alternates 0 (Prokofiev) <-> 1 (Mozart)
      this.activeAudio = null;
      this.fadeTimer = null;
      this.unlocked = false;
      this.pendingMode = null;
      this.sfxCtx = null;
      this.listeners = new Set();

      this._bindUnlock();
    }

    _bindUnlock() {
      if (typeof window === 'undefined') return;
      const unlock = () => {
        this.unlocked = true;
        if (this.sfxCtx && this.sfxCtx.state === 'suspended') {
          this.sfxCtx.resume().catch(() => {});
        }
        if (this.musicEnabled) {
          if (this.activeAudio && this.activeAudio.paused) {
            this._tryPlay(this.activeAudio);
          } else if (this.pendingMode) {
            const m = this.pendingMode;
            this.pendingMode = null;
            this.setMode(m);
          }
        }
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }

    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    _emit() {
      for (const fn of this.listeners) {
        try { fn(this.getState()); } catch {}
      }
    }

    getState() {
      return {
        musicEnabled: this.musicEnabled,
        sfxEnabled: this.sfxEnabled,
        volume: this.volume,
        mode: this.mode,
      };
    }

    _targetGain(mode) {
      if (!this.musicEnabled || this.volume <= 0.001) return 0;
      // Keep main gameplay music extra gentle in the background
      const modeScale = mode === 'gameplay' ? 0.68 : 1.0;
      return Math.max(0, Math.min(1, this.volume * modeScale));
    }

    _createAudioEl(src, loop) {
      if (typeof Audio === 'undefined') return null;
      const el = new Audio(src);
      el.preload = 'auto';
      el.loop = Boolean(loop);
      el.volume = 0;
      return el;
    }

    _fadeOutAndStop(el, durationMs) {
      if (!el) return;
      const startVol = el.volume;
      const startTime = performance.now();
      const step = () => {
        const t = Math.min(1, (performance.now() - startTime) / Math.max(1, durationMs));
        el.volume = Math.max(0, startVol * (1 - t));
        if (t < 1 && !el.paused) {
          requestAnimationFrame(step);
        } else {
          try { el.pause(); } catch {}
          el.onended = null;
        }
      };
      requestAnimationFrame(step);
    }

    _fadeTo(el, targetVol, durationMs) {
      if (!el) return;
      if (this.fadeTimer) cancelAnimationFrame(this.fadeTimer);
      const startVol = el.volume;
      const startTime = performance.now();
      const step = () => {
        if (el !== this.activeAudio) return;
        const t = Math.min(1, (performance.now() - startTime) / Math.max(1, durationMs));
        el.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * t));
        if (t < 1) {
          this.fadeTimer = requestAnimationFrame(step);
        } else {
          this.fadeTimer = null;
        }
      };
      this.fadeTimer = requestAnimationFrame(step);
    }

    _tryPlay(el) {
      if (!el || !this.musicEnabled) return;
      const target = this._targetGain(this.mode);
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          this.unlocked = true;
          this._fadeTo(el, target, 750);
        }).catch(() => {
          // Autoplay blocked until first user interaction; unlock handler will resume
        });
      } else {
        this._fadeTo(el, target, 750);
      }
    }

    _startGameplayTrack(index) {
      const tracks = TRACKS.gameplay;
      this.gameplayIndex = ((index % tracks.length) + tracks.length) % tracks.length;
      const src = tracks[this.gameplayIndex];
      const prev = this.activeAudio;
      const next = this._createAudioEl(src, false);
      if (!next) return;

      next.onended = () => {
        if (this.mode === 'gameplay' && this.musicEnabled && this.activeAudio === next) {
          this._startGameplayTrack((this.gameplayIndex + 1) % tracks.length);
        }
      };

      this.activeAudio = next;
      if (prev) this._fadeOutAndStop(prev, 650);
      if (this.musicEnabled) this._tryPlay(next);
    }

    setMode(mode) {
      if (mode !== 'menu' && mode !== 'gameplay') return;
      if (this.mode === mode && this.activeAudio) {
        if (this.musicEnabled && this.activeAudio.paused) {
          this._tryPlay(this.activeAudio);
        }
        return;
      }

      this.mode = mode;
      this.pendingMode = mode;

      if (!this.musicEnabled) {
        if (this.activeAudio) {
          this._fadeOutAndStop(this.activeAudio, 300);
          this.activeAudio = null;
        }
        this._emit();
        return;
      }

      if (mode === 'menu') {
        const prev = this.activeAudio;
        const next = this._createAudioEl(TRACKS.menu, true);
        if (!next) return;
        this.activeAudio = next;
        if (prev) this._fadeOutAndStop(prev, 700);
        this._tryPlay(next);
      } else {
        // Start gameplay loop alternating Dance of the Knights <-> Mozart Symphony No. 25 Mvt. I
        this._startGameplayTrack(this.gameplayIndex);
      }
      this._emit();
    }

    setMusicEnabled(enabled) {
      this.musicEnabled = Boolean(enabled);
      savePrefs({ musicEnabled: this.musicEnabled, sfxEnabled: this.sfxEnabled, volume: this.volume });
      if (!this.musicEnabled) {
        if (this.activeAudio) {
          this._fadeOutAndStop(this.activeAudio, 320);
          this.activeAudio = null;
        }
      } else {
        const m = this.mode || this.pendingMode || 'menu';
        this.mode = null;
        this.setMode(m);
      }
      this._emit();
    }

    toggleMusic() {
      this.setMusicEnabled(!this.musicEnabled);
    }

    setVolume(val) {
      const v = Math.max(0, Math.min(1, Number(val) || 0));
      this.volume = v;
      savePrefs({ musicEnabled: this.musicEnabled, sfxEnabled: this.sfxEnabled, volume: this.volume });
      if (this.activeAudio && this.musicEnabled) {
        const target = this._targetGain(this.mode);
        this.activeAudio.volume = target;
        if (this.activeAudio.paused && v > 0) {
          this._tryPlay(this.activeAudio);
        }
      }
      this._emit();
    }

    setSfxEnabled(enabled) {
      this.sfxEnabled = Boolean(enabled);
      savePrefs({ musicEnabled: this.musicEnabled, sfxEnabled: this.sfxEnabled, volume: this.volume });
      this._emit();
    }

    toggleSfx() {
      this.setSfxEnabled(!this.sfxEnabled);
      if (this.sfxEnabled) this.playSfx('select');
    }

    _ensureSfxCtx() {
      if (typeof window === 'undefined') return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!this.sfxCtx) this.sfxCtx = new AC();
      if (this.sfxCtx.state === 'suspended') {
        this.sfxCtx.resume().catch(() => {});
      }
      return this.sfxCtx;
    }

    _getNoiseBuffer(ctx) {
      if (this._noiseBuf && this._noiseBuf.sampleRate === ctx.sampleRate) return this._noiseBuf;
      const len = Math.floor(ctx.sampleRate * 0.6);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this._noiseBuf = buf;
      return buf;
    }

    playSfx(kind) {
      if (!this.sfxEnabled) return;
      const ctx = this._ensureSfxCtx();
      if (!ctx) return;

      const now = ctx.currentTime;
      const tone = (freq, start, dur, type, peak, endFreq) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type || 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, dur * 0.25));
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      };

      const noise = (start, dur, filterType, freq, q, peak, endFreq) => {
        const src = ctx.createBufferSource();
        src.buffer = this._getNoiseBuffer(ctx);
        const filter = ctx.createBiquadFilter();
        filter.type = filterType || 'bandpass';
        filter.frequency.setValueAtTime(freq, start);
        if (endFreq) filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), start + dur);
        filter.Q.setValueAtTime(q || 1.2, start);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.01, dur * 0.2));
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start(start);
        src.stop(start + dur + 0.02);
      };

      switch (kind) {
        case 'tile':
          // Very subtle warm wood/parchment tap when inspecting any tile
          tone(410, now, 0.028, 'sine', 0.024, 310);
          noise(now, 0.02, 'bandpass', 1400, 2.2, 0.015);
          break;
        case 'select':
          // Crisp unit/UI click
          tone(540, now, 0.045, 'triangle', 0.055, 700);
          tone(810, now + 0.018, 0.035, 'sine', 0.028, 860);
          break;
        case 'place_capital':
          // Weighty stone citadel drop + regal stone-chime fifth
          tone(115, now, 0.16, 'sine', 0.14, 58);
          noise(now, 0.09, 'lowpass', 480, 1.0, 0.09, 140);
          tone(392.0, now + 0.04, 0.18, 'triangle', 0.065);
          tone(587.33, now + 0.10, 0.24, 'triangle', 0.075);
          break;
        case 'undo':
          // Soft reverse pop
          tone(480, now, 0.07, 'triangle', 0.05, 290);
          tone(310, now + 0.045, 0.07, 'sine', 0.04, 210);
          break;
        case 'reroll':
          // Crisp 3-tap map/dice shuffle
          noise(now, 0.03, 'bandpass', 1900, 2.5, 0.055);
          tone(520, now, 0.025, 'triangle', 0.035);
          noise(now + 0.055, 0.03, 'bandpass', 2200, 2.5, 0.055);
          tone(640, now + 0.055, 0.025, 'triangle', 0.035);
          noise(now + 0.11, 0.04, 'bandpass', 1700, 2.0, 0.06);
          tone(760, now + 0.11, 0.045, 'triangle', 0.045);
          break;
        case 'move':
          // Grounded double marching footstep
          tone(145, now, 0.07, 'sine', 0.085, 82);
          noise(now, 0.045, 'lowpass', 520, 1.0, 0.045);
          tone(165, now + 0.085, 0.065, 'sine', 0.065, 92);
          noise(now + 0.085, 0.04, 'lowpass', 560, 1.0, 0.035);
          break;
        case 'ship':
          // Wooden ship splash & water wake
          noise(now, 0.22, 'bandpass', 650, 1.1, 0.075, 280);
          tone(190, now, 0.11, 'sine', 0.05, 130);
          break;
        case 'attack':
          // Metallic sword clash + solid melee hit
          noise(now, 0.09, 'highpass', 2200, 1.4, 0.09);
          tone(1380, now, 0.11, 'triangle', 0.06, 720);
          tone(1940, now + 0.015, 0.12, 'sine', 0.045, 980);
          tone(140, now + 0.02, 0.12, 'sawtooth', 0.075, 58);
          break;
        case 'arrow':
          // Bowstring twang + whistling arrow flight + soft thud
          tone(290, now, 0.075, 'triangle', 0.065, 165);
          noise(now + 0.02, 0.12, 'bandpass', 2600, 3.0, 0.055, 1100);
          tone(140, now + 0.11, 0.06, 'sine', 0.06, 75);
          break;
        case 'siege':
          // Heavy catapult creak-launch + deep boulder thoom
          noise(now, 0.09, 'bandpass', 720, 1.4, 0.06, 320);
          tone(95, now + 0.08, 0.26, 'sine', 0.15, 38);
          noise(now + 0.08, 0.24, 'lowpass', 420, 0.9, 0.11, 110);
          break;
        case 'god_power':
          // Dramatic lightning crackle + arcane resonance
          noise(now, 0.22, 'bandpass', 1800, 0.9, 0.10, 420);
          tone(880, now, 0.18, 'sawtooth', 0.05, 220);
          tone(110, now + 0.03, 0.30, 'sine', 0.12, 46);
          tone(1318.5, now + 0.06, 0.26, 'triangle', 0.045, 659.25);
          break;
        case 'death':
          // Heavy battle fall / defeated platoon cadence
          tone(115, now, 0.22, 'sine', 0.11, 52);
          tone(293.66, now + 0.05, 0.20, 'triangle', 0.055, 261.63);
          tone(220.0, now + 0.18, 0.32, 'triangle', 0.05, 196.0);
          break;
        case 'gold':
          // Bright metallic gold coins clinking
          tone(1174.66, now, 0.08, 'sine', 0.065);
          tone(1567.98, now + 0.065, 0.15, 'sine', 0.065);
          tone(2349.32, now + 0.065, 0.11, 'sine', 0.025);
          break;
        case 'gold_bonus':
          // Sparkling cascading coin shower ("Gold prices are up!")
          tone(1046.5, now, 0.09, 'sine', 0.065);
          tone(1318.5, now + 0.06, 0.10, 'sine', 0.065);
          tone(1567.98, now + 0.12, 0.11, 'sine', 0.07);
          tone(2093.0, now + 0.18, 0.24, 'sine', 0.075);
          break;
        case 'cave_enter':
          // Crisp pickaxe clink on rock + cavern echo
          tone(1480, now, 0.07, 'square', 0.03, 980);
          noise(now, 0.05, 'highpass', 2400, 1.8, 0.05);
          tone(1180, now + 0.11, 0.10, 'triangle', 0.04, 820);
          break;
        case 'dice':
          // Tactile wooden dice rattle
          for (let i = 0; i < 4; i++) {
            const t = now + i * 0.055;
            noise(t, 0.026, 'bandpass', 1500 + i * 220, 2.8, 0.055);
            tone(420 + (i % 3) * 140, t, 0.024, 'triangle', 0.032);
          }
          break;
        case 'enlist':
          // Crisp armor latch + marching snare tap
          noise(now, 0.05, 'bandpass', 1800, 1.5, 0.06);
          tone(330, now, 0.08, 'triangle', 0.06);
          tone(440, now + 0.065, 0.12, 'triangle', 0.07);
          break;
        case 'capture':
          // Triumphant 3-note brass/chime fanfare
          tone(523.25, now, 0.13, 'triangle', 0.075);
          tone(659.25, now + 0.095, 0.14, 'triangle', 0.08);
          tone(783.99, now + 0.19, 0.28, 'triangle', 0.09);
          tone(1046.5, now + 0.22, 0.26, 'sine', 0.045);
          break;
        case 'horn':
          // Majestic war horn for General / Giant / Start Battle
          tone(196.0, now, 0.42, 'sawtooth', 0.045, 293.66);
          tone(293.66, now + 0.06, 0.44, 'triangle', 0.07, 392.0);
          tone(587.33, now + 0.12, 0.36, 'sine', 0.04);
          break;
        case 'heal':
          // Warm gentle ascending chime
          tone(523.25, now, 0.12, 'sine', 0.055);
          tone(659.25, now + 0.07, 0.14, 'sine', 0.055);
          tone(783.99, now + 0.14, 0.20, 'sine', 0.05);
          break;
        case 'spy':
          // Stealthy soft shimmer ping
          noise(now, 0.12, 'highpass', 3000, 2.0, 0.035, 1600);
          tone(660, now + 0.02, 0.14, 'sine', 0.045, 880);
          break;
        case 'volcano':
          // Deep seismic magma rumble
          tone(72, now, 0.42, 'sawtooth', 0.09, 36);
          noise(now, 0.45, 'lowpass', 340, 0.9, 0.12, 95);
          break;
        case 'turn':
          // Clean resonant turn chime
          tone(392.0, now, 0.11, 'triangle', 0.05);
          tone(523.25, now + 0.085, 0.18, 'triangle', 0.055);
          break;
        case 'victory':
          // Grand major triumph fanfare
          tone(392.0, now, 0.14, 'triangle', 0.075);
          tone(523.25, now + 0.11, 0.15, 'triangle', 0.08);
          tone(659.25, now + 0.22, 0.16, 'triangle', 0.085);
          tone(783.99, now + 0.33, 0.46, 'triangle', 0.095);
          tone(523.25, now + 0.33, 0.46, 'sine', 0.055);
          break;
        case 'defeat':
          // Somber falling minor cadence
          tone(392.0, now, 0.22, 'triangle', 0.065);
          tone(349.23, now + 0.18, 0.24, 'triangle', 0.06);
          tone(311.13, now + 0.36, 0.42, 'triangle', 0.06);
          tone(196.0, now + 0.36, 0.42, 'sine', 0.05);
          break;
        case 'error':
          tone(185, now, 0.08, 'triangle', 0.05, 145);
          tone(145, now + 0.07, 0.09, 'triangle', 0.045, 115);
          break;
        default:
          tone(460, now, 0.05, 'triangle', 0.04);
          break;
      }
    }
  }

  return {
    AudioManager,
    TRACKS,
    instance: new AudioManager(),
  };
});
