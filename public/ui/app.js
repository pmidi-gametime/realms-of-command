(function (root) {
  const { DATA, MAP, ENGINE, AI, AUDIO, RENDERER, NETWORK } = root.RoC;
  const { tileKey } = MAP;

  const App = {
    getPlayerFaction(player) {
      if (!player) return DATA.FACTIONS.denmark;
      if (ENGINE.getPlayerFactionTheme && this.state) {
        return ENGINE.getPlayerFactionTheme(this.state, player);
      }
      return DATA.FACTIONS[player.factionId] || DATA.FACTIONS.denmark;
    },
    state: null,
    renderer: null,
    audio: AUDIO ? AUDIO.instance : null,
    network: new NETWORK.OnlineClient(),
    serverOnline: false,
    onlineMyPlayerId: null,
    isOnlineMatch: false,
    skirmish: null,
    generalDeathActive: false,
    seenGeneralDeathIds: new Set(),
    playerName: '',
    setupPlayers: [
      { name: 'Commander', factionId: 'denmark', isBot: false, botDifficulty: 'medium', teamId: null },
      { name: 'Bot Aurelius', factionId: 'romans', isBot: true, botDifficulty: 'medium', teamId: null },
      { name: 'Bot Athena', factionId: 'greeks', isBot: true, botDifficulty: 'medium', teamId: null },
    ],
    splashState: {
      active: false,
      introDone: false,
      namePromptOpen: false,
      rafId: null,
      timerId: null,
      progressId: null,
      particles: [],
    },
    sidebarCollapsed: false,
    ui: {
      viewerPlayerId: 'p1',
      selectedUnitId: null,
      selectedTile: null,
      hoverTile: null,
      reachableTiles: null,
      attackableUnitIds: [],
      actionMode: null, // null | 'embark' | 'sabotage' | 'heal' | 'god_power' | 'trial_power'
      embarkTiles: [],
      specialTargets: [],
      activeWorldId: 'overworld',
      sidebarTab: 'inspector', // 'inspector' | 'log' | 'scores'
      passCurtainFor: null,
      visualOverrides: {},
      activeTrail: null,
      isRecapPlaying: false,
      spectatorMode: false,
      setupActivePlayerId: null,
      setupNoFog: false,
    },
    bossTrialState: null,
    caveDungeonState: null,
    boulderDodgeState: null,
    setupPlacementHistory: [],
    lastBattleSetupConfig: null,
    recap: {
      active: false,
      events: [],
      idx: 0,
      elapsed: 0,
      duration: 0.75,
      vfxFired: false,
      onDone: null,
    },
    lastRecapSeqByPlayer: {},
    lastReplayEventsByPlayer: {},
    ownAnims: [],
    drag: { active: false, moved: false, startX: 0, startY: 0, camStartX: 0, camStartY: 0 },
    botTimer: null,
    lastFrame: performance.now(),

    async init() {
      this.canvas = document.getElementById('game-canvas');
      this.renderer = new RENDERER.BoardRenderer(this.canvas);
      this.bindCanvasEvents();
      this.bindUIEvents();
      this.bindAudioUI();

      if (typeof ResizeObserver !== 'undefined') {
        const boardWrap = document.querySelector('.board-wrap');
        if (boardWrap) {
          this._boardResizeObserver = new ResizeObserver(() => {
            if (this.renderer) {
              this.renderer.resize();
              if (this.state) this.renderer.render(this.state, this.ui, 0);
            }
          });
          this._boardResizeObserver.observe(boardWrap);
        }
      }

      this.serverOnline = await this.network.checkServer();
      this.updateOnlineAvailabilityUI();

      // Check if opened via shareable online Room URL (?room=XXXXXX)
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room');
      if (roomParam && this.serverOnline) {
        this.hideSplashImmediate();
        try {
          await this.joinOnlineRoom(roomParam);
        } catch (err) {
          this.showToast(`Could not join room ${roomParam}: ${err.message}`, 'error');
          this.openSetupModal();
        }
      } else {
        this.playSplashIntro(false);
      }

      // Listen for live theme changes in embedded/artifact views
      window.addEventListener('themechange', () => {
        if (this.state) this.renderer.render(this.state, this.ui, 0);
      });

      this.loop(performance.now());
    },

    // ======================== CINEMATIC AUDIO & COMPACT SPEAKER POPOVER ========================
    playSfx(kind) {
      if (this.audio) this.audio.playSfx(kind);
    },

    syncAudioContext(mode) {
      const floatBtn = document.getElementById('btn-audio-float');
      const splashEl = document.getElementById('splash-screen');
      const setupEl = document.getElementById('setup-modal');
      const onOverlayMenu = Boolean(
        (splashEl && !splashEl.classList.contains('hidden')) ||
        (setupEl && !setupEl.classList.contains('hidden'))
      );
      if (floatBtn) {
        floatBtn.classList.toggle('hidden', !onOverlayMenu);
      }
      if (this.audio) {
        this.audio.setMode(mode);
      }
      this.updateAudioUI();
    },

    updateAudioUI() {
      if (!this.audio) return;
      const st = this.audio.getState();
      const pct = Math.round(st.volume * 100);
      const icon = !st.musicEnabled || pct === 0 ? '🔇' : pct <= 35 ? '🔉' : '🔊';

      for (const id of ['btn-audio-hud', 'btn-audio-float']) {
        const btn = document.getElementById(id);
        if (btn) btn.textContent = icon;
      }

      const musicBtn = document.getElementById('btn-audio-music-toggle');
      if (musicBtn) {
        musicBtn.textContent = st.musicEnabled ? 'ON' : 'OFF';
        musicBtn.classList.toggle('is-on', st.musicEnabled);
      }

      const sfxBtn = document.getElementById('btn-audio-sfx-toggle');
      if (sfxBtn) {
        sfxBtn.textContent = st.sfxEnabled ? 'ON' : 'OFF';
        sfxBtn.classList.toggle('is-on', st.sfxEnabled);
      }

      const slider = document.getElementById('audio-vol-slider');
      if (slider && Number(slider.value) !== pct) slider.value = String(pct);
      const valEl = document.getElementById('audio-vol-val');
      if (valEl) valEl.textContent = `${pct}%`;
    },

    closeAudioPopover() {
      const pop = document.getElementById('audio-popover');
      if (pop) pop.classList.add('hidden');
      for (const id of ['btn-audio-hud', 'btn-audio-float']) {
        const b = document.getElementById(id);
        if (b) b.setAttribute('aria-expanded', 'false');
      }
    },

    toggleAudioPopover(anchorBtn) {
      const pop = document.getElementById('audio-popover');
      if (!pop) return;
      const isHidden = pop.classList.contains('hidden');
      if (!isHidden) {
        this.closeAudioPopover();
        return;
      }
      this.updateAudioUI();
      if (anchorBtn) {
        const rect = anchorBtn.getBoundingClientRect();
        pop.style.top = `${Math.round(rect.bottom + 8)}px`;
        pop.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;
        anchorBtn.setAttribute('aria-expanded', 'true');
      }
      pop.classList.remove('hidden');
    },

    bindAudioUI() {
      if (!this.audio) return;
      this.audio.onChange(() => this.updateAudioUI());

      for (const id of ['btn-audio-hud', 'btn-audio-float']) {
        const btn = document.getElementById(id);
        if (btn) {
          btn.onclick = (e) => {
            e.stopPropagation();
            this.toggleAudioPopover(btn);
          };
        }
      }

      const pop = document.getElementById('audio-popover');
      if (pop) {
        pop.onclick = (e) => e.stopPropagation();
      }

      const musicBtn = document.getElementById('btn-audio-music-toggle');
      if (musicBtn) {
        musicBtn.onclick = () => {
          this.audio.toggleMusic();
          this.playSfx('select');
        };
      }

      const sfxBtn = document.getElementById('btn-audio-sfx-toggle');
      if (sfxBtn) {
        sfxBtn.onclick = () => {
          this.audio.toggleSfx();
        };
      }

      const slider = document.getElementById('audio-vol-slider');
      if (slider) {
        slider.oninput = (e) => {
          const v = Number(e.target.value) / 100;
          if (!this.audio.musicEnabled && v > 0) {
            this.audio.setMusicEnabled(true);
          }
          this.audio.setVolume(v);
        };
      }

      document.addEventListener('pointerdown', (e) => {
        if (!pop || pop.classList.contains('hidden')) return;
        if (pop.contains(e.target)) return;
        const hudBtn = document.getElementById('btn-audio-hud');
        const fltBtn = document.getElementById('btn-audio-float');
        if ((hudBtn && hudBtn.contains(e.target)) || (fltBtn && fltBtn.contains(e.target))) return;
        this.closeAudioPopover();
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.closeAudioPopover();
      });

      this.updateAudioUI();
    },

    loop(now) {
      const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      if (this.timelapse && this.timelapse.active) {
        this.tickTimelapse(dt);
        this.renderer.render(this.timelapse.replayState, this.timelapse.uiState, dt);
        const uma = document.getElementById('unit-map-actions');
        if (uma && !uma.classList.contains('hidden')) uma.classList.add('hidden');
      } else if (this.state && !this.ui.passCurtainFor) {
        this.tickSkirmish(dt);
        this.tickRecap(dt);
        this.tickOwnAnims(dt);
        this.renderer.render(this.state, this.ui, dt);
        this.positionUnitMapActions();
      } else {
        const uma = document.getElementById('unit-map-actions');
        if (uma && !uma.classList.contains('hidden')) uma.classList.add('hidden');
      }
      requestAnimationFrame((t) => this.loop(t));
    },

    // ======================== SPLASH PAGE & 4.2s AI ANIMATED INTRO ========================
    hideSplashImmediate() {
      this.stopSplashFx();
      const splash = document.getElementById('splash-screen');
      if (splash) splash.classList.add('hidden');
      this.splashState.active = false;
    },

    stopSplashFx() {
      if (this.splashState.rafId) cancelAnimationFrame(this.splashState.rafId);
      clearTimeout(this.splashState.timerId);
      clearInterval(this.splashState.progressId);
      this.splashState.rafId = null;
      this.splashState.timerId = null;
      this.splashState.progressId = null;
    },

    startSplashCanvasFx() {
      const canvas = document.getElementById('splash-fx-canvas');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const resize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = canvas.clientWidth || window.innerWidth || 1280;
        const h = canvas.clientHeight || window.innerHeight || 720;
        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.floor(w * dpr);
          canvas.height = Math.floor(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { w, h };
      };

      const { w: initW, h: initH } = resize();
      const embers = [];
      for (let i = 0; i < 48; i++) {
        embers.push({
          x: Math.random() * initW,
          y: Math.random() * initH,
          r: 1.1 + Math.random() * 2.4,
          vy: 14 + Math.random() * 28,
          vx: (Math.random() - 0.35) * 16,
          phase: Math.random() * Math.PI * 2,
          warm: Math.random() > 0.3,
        });
      }
      this.splashState.particles = embers;

      let prev = performance.now();
      const startTime = prev;
      const tick = (now) => {
        if (!this.splashState.active) return;
        const dt = Math.min(0.05, (now - prev) / 1000);
        prev = now;
        const elapsed = (now - startTime) / 1000;
        const { w, h } = resize();

        ctx.clearRect(0, 0, w, h);

        // Sweeping volumetric golden sunbeams from the upper-right sky
        ctx.save();
        const beamOriginX = w * 0.66;
        const beamOriginY = h * 0.24;
        for (let i = 0; i < 4; i++) {
          const sway = Math.sin(elapsed * 0.45 + i * 1.4) * 0.05;
          const angle = 2.05 + i * 0.16 + sway;
          const len = Math.max(w, h) * 1.1;
          const spread = 0.055 + (i % 2) * 0.025;
          const grad = ctx.createRadialGradient(beamOriginX, beamOriginY, 10, beamOriginX, beamOriginY, len * 0.78);
          const alpha = 0.065 + Math.sin(elapsed * 0.7 + i) * 0.02;
          grad.addColorStop(0, `rgba(254, 226, 138, ${alpha * 1.7})`);
          grad.addColorStop(0.5, `rgba(234, 179, 8, ${alpha * 0.6})`);
          grad.addColorStop(1, 'rgba(234, 179, 8, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(beamOriginX, beamOriginY);
          ctx.lineTo(beamOriginX + Math.cos(angle - spread) * len, beamOriginY + Math.sin(angle - spread) * len);
          ctx.lineTo(beamOriginX + Math.cos(angle + spread) * len, beamOriginY + Math.sin(angle + spread) * len);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Drifting golden torch embers rising over the citadel
        for (const p of embers) {
          p.y -= p.vy * dt;
          p.x += (p.vx + Math.sin(elapsed * 1.7 + p.phase) * 10) * dt;
          if (p.y < -12) {
            p.y = h + 10;
            p.x = Math.random() * w;
          }
          if (p.x < -12) p.x = w + 10;
          if (p.x > w + 12) p.x = -10;

          const flicker = 0.45 + 0.55 * Math.sin(elapsed * 5.2 + p.phase);
          ctx.fillStyle = p.warm
            ? `rgba(253, 210, 92, ${0.72 * flicker})`
            : `rgba(249, 132, 62, ${0.62 * flicker})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }

        this.splashState.rafId = requestAnimationFrame(tick);
      };
      this.splashState.rafId = requestAnimationFrame(tick);
    },

    playSplashIntro(skipToTitle) {
      this.stopSplashFx();
      const splash = document.getElementById('splash-screen');
      if (!splash) {
        this.openSetupModal();
        return;
      }

      this.closeSetupModal();
      this.closeSplashNamePrompt();
      splash.classList.remove('hidden', 'fading-out', 'intro-done');
      this.splashState.active = true;
      this.splashState.introDone = false;
      this.syncAudioContext('menu');

      // Restart CSS keyframe animations cleanly
      const animNodes = splash.querySelectorAll('.splash-video-bg, .splash-crest-wrap, .splash-eyebrow, .splash-title, .splash-filigree, .splash-tagline');
      animNodes.forEach((el) => {
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = '';
      });

      this.startSplashCanvasFx();

      if (skipToTitle) {
        this.finishSplashIntro();
        return;
      }

      const introMs = 4200;
      this.splashState.timerId = setTimeout(() => this.finishSplashIntro(), introMs);
    },

    finishSplashIntro() {
      if (!this.splashState.active || this.splashState.introDone) return;
      clearTimeout(this.splashState.timerId);
      clearInterval(this.splashState.progressId);
      this.splashState.introDone = true;
      const splash = document.getElementById('splash-screen');
      if (splash) splash.classList.add('intro-done');
    },

    openSplashNamePrompt() {
      if (!this.splashState.active) return;
      if (!this.splashState.introDone) this.finishSplashIntro();
      const overlay = document.getElementById('splash-name-overlay');
      const input = document.getElementById('splash-name-input');
      if (!overlay || !input) {
        this.enterWarCouncilFromSplash();
        return;
      }
      if (!this.playerName) {
        try {
          const saved = localStorage.getItem('roc_player_name');
          if (saved && saved.trim()) this.playerName = saved.trim();
        } catch (e) {}
      }
      input.value = this.playerName || '';
      overlay.classList.remove('hidden');
      this.splashState.namePromptOpen = true;
      setTimeout(() => {
        input.focus();
        input.select();
      }, 40);
    },

    closeSplashNamePrompt() {
      const overlay = document.getElementById('splash-name-overlay');
      if (overlay) overlay.classList.add('hidden');
      this.splashState.namePromptOpen = false;
    },

    submitSplashName() {
      const input = document.getElementById('splash-name-input');
      const typed = input ? input.value.trim() : '';
      this.playerName = typed || 'Commander';
      try {
        if (typed) localStorage.setItem('roc_player_name', typed);
      } catch (e) {}
      this.playSfx('select');
      this.closeSplashNamePrompt();
      this.enterWarCouncilFromSplash();
    },

    enterWarCouncilFromSplash() {
      if (!this.splashState.active) return;
      this.splashState.active = false;
      this.splashState.namePromptOpen = false;
      this.closeSplashNamePrompt();
      this.stopSplashFx();
      const splash = document.getElementById('splash-screen');
      if (splash) {
        splash.classList.add('fading-out');
        setTimeout(() => {
          splash.classList.add('hidden');
          splash.classList.remove('fading-out');
        }, 420);
      }
      this.openSetupModal();
    },

    // ======================== COLLAPSIBLE RIGHT SIDEBAR ========================
    toggleSidebar(forceCollapsed) {
      const next = typeof forceCollapsed === 'boolean' ? forceCollapsed : !this.sidebarCollapsed;
      this.sidebarCollapsed = next;
      const aside = document.getElementById('sidebar-panel');
      const btn = document.getElementById('btn-toggle-sidebar');
      if (aside) aside.classList.toggle('collapsed', next);
      if (btn) {
        btn.classList.toggle('is-collapsed', next);
        btn.setAttribute('aria-expanded', String(!next));
        btn.title = next ? 'Expand Inspector & Log' : 'Collapse Panel';
        const arrow = btn.querySelector('.stt-arrow');
        if (arrow) arrow.textContent = next ? '◀' : '▶';
      }
      if (this.renderer) {
        this.renderer.resize();
        if (this.state) this.renderer.render(this.state, this.ui, 0);
        setTimeout(() => {
          if (this.renderer) {
            this.renderer.resize();
            if (this.state) this.renderer.render(this.state, this.ui, 0);
          }
        }, 260);
      }
    },

    updateOnlineAvailabilityUI() {
      const joinBox = document.getElementById('online-join-box');
      const note = document.getElementById('online-mode-note');
      if (this.serverOnline) {
        if (joinBox) joinBox.classList.remove('hidden');
        if (note) note.textContent = 'Online Room Server Connected — Every launched campaign creates a shareable Room Code!';
      } else {
        if (joinBox) joinBox.classList.add('hidden');
        if (note) note.textContent = 'Offline Local Mode (Solo vs Bots & Pass-and-Play).';
      }
    },

    showToast(msg, kind) {
      const el = document.getElementById('toast-banner');
      if (!el) return;
      el.textContent = msg;
      el.className = `toast-banner show ${kind || 'info'}`;
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => {
        el.classList.remove('show');
      }, 3600);
    },

    // ======================== SETUP WIZARD (HYPER-REALISTIC WAR COUNCIL) ========================
    getFactionArtPath(factionId) {
      const map = {
        denmark: 'assets/factions/denmark.jpg',
        romans: 'assets/factions/romans.jpg',
        greeks: 'assets/factions/greeks.jpg',
        saxons: 'assets/factions/saxons.jpg',
        druids: 'assets/factions/druids.jpg',
        puebloans: 'assets/factions/puebloans.jpg',
      };
      return map[factionId] || map.denmark;
    },

    getFactionHeroMeta(factionId) {
      const META = {
        denmark: {
          realmTag: 'Norse Maritime Kingdom · Fjord & Frost',
          mythTag: 'Guardian Giant: Frost Jotunn',
          tagline: 'Dragon-Prow Raiders of the Frozen Seas',
          lore: 'Forged along glacial fjords, Danish warbands strike from dragon-prow longships with bearded battleaxes, painted round shields, and wolf-fur cloaks—backed by colossal Frost Jotunns awakened from the northern ice.',
          giant: '❄️ Frost Jotunn',
          supreme: 'Ragnarok Horn — Rally Viking raiders with ferocious offensive momentum.',
          kit: ['🪓 Bearded Battleaxe', '🛡️ Round Viking Shield', '⛵ Dragon Longship', '🏰 Timber Mead-Hall'],
        },
        romans: {
          realmTag: 'Imperial Legion · Marble & Iron',
          mythTag: 'Guardian Giant: Arena Behemoth',
          tagline: 'Unbreakable Disciplined Legions of the Eagle',
          lore: 'Beneath the golden Aquila standard, Roman centurions lock rectangular scutum shields into an iron wall, advancing with gladius, torsion ballistae, and towering marble-pillar Arena Behemoths.',
          giant: '🏛️ Arena Behemoth',
          supreme: 'Imperial Aquila — Discipline the legion with fortified armor and relentless march.',
          kit: ['🗡️ Gladius & Pilum', '🛡️ Rectangular Scutum', '🏹 Torsion Ballista', '🏛️ Marble Colonnade'],
        },
        greeks: {
          realmTag: 'Aegean City-States · Bronze & Thunder',
          mythTag: 'Guardian Giant: Olympus Cyclops',
          tagline: 'Phalanx Champions Blessed by Olympus',
          lore: 'Crowned in gilded Corinthian helms and cobalt plumes, Greek hoplites hold the pass with bronze lightning-emblazoned hoplon shields, towering sarissa pikes, Greek-fire engines, and one-eyed Cyclops titans.',
          giant: '👁️ Olympus Cyclops',
          supreme: 'Wrath of Olympus — Call down supreme divine thunder upon the battlefield.',
          kit: ['🔱 Hoplite Dory & Sarissa', '⚡ Bronze Hoplon', '🔥 Greek-Fire Engine', '🏛️ Parthenon Acropolis'],
        },
        saxons: {
          realmTag: 'Highland & Forest Keep · Steel & Yew',
          mythTag: 'Guardian Giant: Mossy Hill Giant',
          tagline: 'Masters of the Tall Yew Longbow & Stone Keep',
          lore: 'From brooding charcoal-stone fortresses and mist-veiled woodlands, Saxon rangers loose volleys from towering yew longbows behind teardrop kite shields—guarded by ancient mossy Hill Giants.',
          giant: '🪨 Hill Giant',
          supreme: 'Arrowstorm Volley — Rain devastating longbow barrages over entrenched foes.',
          kit: ['🏹 Tall Yew Longbow', '🛡️ Teardrop Kite Shield', '⚔️ Iron Broadsword', '🏰 Dark-Stone Keep'],
        },
        druids: {
          realmTag: 'Ancient Emerald Sanctum · Oak & Rune',
          mythTag: 'Guardian Giant: Ancient Treant',
          tagline: 'Mystic Wardens of the Living Great Tree',
          lore: 'Clad in antlered emerald hoods and living leaf-cloaks, Celtic Druids channel forest runes through oak staves and spirit bows—defending Great Tree sanctuaries alongside towering Ancient Treants.',
          giant: '🌳 Ancient Treant',
          supreme: 'Overgrowth Surge — Awaken the living wilds to mend allies and ensnare rivals.',
          kit: ['🌿 Runic Oak Glaive', '🛡️ Living-Oak Shield', '✨ Emerald Spirit Bow', '🌳 Great Tree Citadel'],
        },
        puebloans: {
          realmTag: 'Sun-Baked Mesa & Canyon · Adobe & Turquoise',
          mythTag: 'Guardian Giant: Redrock Canyon Giant',
          tagline: 'Sky-Watchers of the Terracotta Cliff Palaces',
          lore: 'Guarding stepped terracotta adobe palaces carved above redrock canyons, Puebloan warriors wield obsidian-edged macuahuitl and sunburst-feathered shields beneath turquoise war banners and colossal Redrock Giants.',
          giant: '⛰️ Redrock Giant',
          supreme: 'Sun-Mesa Ascendancy — Dominate high ground with swift obsidian strikes.',
          kit: ['🗡️ Obsidian Macuahuitl', '☀️ Sunburst Shield', '🦅 Canyon Mustang', '🏜️ Stepped Adobe Palace'],
        },
      };
      return META[factionId] || META.denmark;
    },

    initSetupVisualShowcase() {
      if (this._setupVisualInit) return;
      this._setupVisualInit = true;
      this.setupFocusIdx = 0;
      this.heroPureArt = false;
      this.showArmyStrip = true;

      // 1. Mount all 6 full-bleed paintings for smooth crossfade
      const heroWrap = document.getElementById('wr-hero-images');
      if (heroWrap) {
        heroWrap.innerHTML = '';
        DATA.FACTION_LIST.forEach((f) => {
          const img = document.createElement('img');
          img.src = this.getFactionArtPath(f.id);
          img.alt = f.name;
          img.className = 'wr-hero-img';
          img.dataset.fid = f.id;
          heroWrap.appendChild(img);
        });
      }

      // 2. Build 6-Faction Portrait Filmstrip (with Guardian Giant subtitle!)
      const strip = document.getElementById('wr-faction-filmstrip');
      if (strip) {
        strip.innerHTML = '';
        DATA.FACTION_LIST.forEach((f) => {
          const meta = this.getFactionHeroMeta(f.id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'wr-film-card';
          btn.dataset.fid = f.id;
          btn.style.setProperty('--fac-col', f.colorLight || f.color);
          btn.innerHTML = `
            <img src="${this.getFactionArtPath(f.id)}" alt="${this.escapeHtml(f.name)}" />
            <div class="wr-film-meta">
              <div class="wr-film-label">
                <span>${f.emblem} ${this.escapeHtml(f.name)}</span>
                <span class="wr-film-dot" style="background:${f.color};"></span>
              </div>
              <div class="wr-film-giant">${meta.giant}</div>
            </div>
          `;
          btn.onclick = () => {
            if (!this.setupPlayers.length) return;
            const idx = Math.max(0, Math.min(this.setupFocusIdx || 0, this.setupPlayers.length - 1));
            this.setupPlayers[idx].factionId = f.id;
            this.playSfx('tile');
            this.renderSetupPlayers();
          };
          strip.appendChild(btn);
        });
      }

      // 3. Wire Pure Art View Toggle
      const togglePure = (val) => {
        this.heroPureArt = Boolean(val);
        const stage = document.getElementById('wr-hero-stage');
        const exitBtn = document.getElementById('btn-exit-hero-pure');
        const headerBtn = document.getElementById('btn-hero-pure-art');
        if (stage) stage.classList.toggle('is-pure-art', this.heroPureArt);
        if (exitBtn) exitBtn.classList.toggle('hidden', !this.heroPureArt);
        if (headerBtn) {
          headerBtn.classList.toggle('active', this.heroPureArt);
          headerBtn.textContent = this.heroPureArt ? '✕ Exit Art' : '🖼️ Pure Art View';
        }
      };
      const pureBtn = document.getElementById('btn-hero-pure-art');
      const exitPure = document.getElementById('btn-exit-hero-pure');
      if (pureBtn) pureBtn.onclick = () => togglePure(!this.heroPureArt);
      if (exitPure) exitPure.onclick = () => togglePure(false);

      // 4. Wire Live In-Game Faction Visual Kit Toggle & Dedicated Preview Renderer
      const toggleArmyBtn = document.getElementById('btn-toggle-army-strip');
      if (toggleArmyBtn) {
        toggleArmyBtn.onclick = () => {
          this.showArmyStrip = !this.showArmyStrip;
          const wrap = document.getElementById('wr-army-strip-wrap');
          if (wrap) wrap.classList.toggle('hidden', !this.showArmyStrip);
          toggleArmyBtn.textContent = this.showArmyStrip ? 'Hide Unit Strip' : 'Show Unit Strip';
        };
      }
      const armyCanvas = document.getElementById('wr-army-preview-canvas');
      if (armyCanvas && !this._armyPreviewRenderer && RENDERER && RENDERER.BoardRenderer) {
        this._armyPreviewCanvas = armyCanvas;
        this._armyPreviewCtx = armyCanvas.getContext('2d');
        this._armyPreviewRenderer = new RENDERER.BoardRenderer(armyCanvas);
      }

      // 5. Upgrade Terrain Realm Cards with 68x46 isometric miniature biome canvases
      const palettes = {
        balanced: ['#5ea84f', '#3b82f6', '#2d6a3e', '#94a3b8'],
        plains: ['#74b856', '#85c762', '#3f7d44', '#5c7c54'],
        wilds: ['#1f5c34', '#2e7d47', '#3b82f6', '#4d8f4a'],
        peaks: ['#94a3b8', '#64748b', '#6cb252', '#ea580c'],
        archipelago: ['#1d4ed8', '#38bdf8', '#6cb252', '#eab308'],
        darklands: ['#3b2749', '#58376b', '#475569', '#dc2626'],
      };
      document.querySelectorAll('#setup-terrain-cards .wr-plaque').forEach((btn) => {
        const tid = btn.dataset.terrain;
        const iconSpan = btn.querySelector('.wr-plaque-icon');
        if (!iconSpan || !palettes[tid]) return;
        const c = document.createElement('canvas');
        c.width = 48;
        c.height = 32;
        c.className = 'wr-terrain-mini';
        const ctx = c.getContext('2d');
        const cols = palettes[tid];
        const tiles = [
          [0, 0, cols[0]], [1, 0, cols[1]], [0, 1, cols[2]], [1, 1, cols[3]],
          [2, 0, cols[0]], [0, 2, cols[1]], [2, 1, cols[2]], [1, 2, cols[0]], [2, 2, cols[3]],
        ];
        const tw = 16, th = 8, ox = 24, oy = 10;
        for (const [gx, gy, col] of tiles) {
          const sx = ox + (gx - gy) * (tw / 2);
          const sy = oy + (gx + gy) * (th / 2);
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(sx, sy - th / 2);
          ctx.lineTo(sx + tw / 2, sy);
          ctx.lineTo(sx, sy + th / 2);
          ctx.lineTo(sx - tw / 2, sy);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.30)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
          if (tid === 'peaks' && col === '#94a3b8') {
            ctx.fillStyle = '#e2e8f0';
            ctx.beginPath(); ctx.moveTo(sx, sy - 6.5); ctx.lineTo(sx + 4.5, sy + 1); ctx.lineTo(sx - 4.5, sy + 1); ctx.closePath(); ctx.fill();
          } else if (tid === 'peaks' && col === '#ea580c') {
            ctx.fillStyle = '#475569';
            ctx.beginPath(); ctx.moveTo(sx, sy - 6); ctx.lineTo(sx + 4.5, sy + 1); ctx.lineTo(sx - 4.5, sy + 1); ctx.closePath(); ctx.fill();
            ctx.fillStyle = '#fb923c';
            ctx.beginPath(); ctx.arc(sx, sy - 5, 1.8, 0, Math.PI * 2); ctx.fill();
          } else if ((tid === 'wilds' || tid === 'balanced') && (col === '#1f5c34' || col === '#2d6a3e')) {
            ctx.fillStyle = '#14532d';
            ctx.beginPath(); ctx.arc(sx, sy - 3, 3.0, 0, Math.PI * 2); ctx.fill();
          }
        }
        iconSpan.replaceWith(c);
      });
    },

    startArmyPreviewLoop() {
      if (this._armyPreviewRaf) return;
      const SLOTS = [
        { kind: 'capital', label: 'Capital' },
        { kind: 'ship', label: 'Warship' },
        { kind: 'unit', cid: 'vanguard', label: 'Vanguard' },
        { kind: 'unit', cid: 'elite_vanguard', label: 'Elite' },
        { kind: 'unit', cid: 'shieldwall', label: 'Shieldwall' },
        { kind: 'unit', cid: 'marksmen', label: 'Marksmen' },
        { kind: 'unit', cid: 'outriders', label: 'Outriders' },
        { kind: 'unit', cid: 'shadow_corps', label: 'Shadow' },
        { kind: 'unit', cid: 'siege', label: 'Siege' },
        { kind: 'unit', cid: 'general', label: 'General' },
        { kind: 'unit', cid: 'king', label: 'King' },
        { kind: 'unit', cid: 'giant', label: 'Giant' },
      ];

      const frame = (ts) => {
        const modal = document.getElementById('setup-modal');
        if (!modal || modal.classList.contains('hidden')) {
          this._armyPreviewRaf = null;
          return;
        }
        if (this.showArmyStrip && this._armyPreviewRenderer && this._armyPreviewCtx && this.setupPlayers.length) {
          const idx = Math.max(0, Math.min(this.setupFocusIdx || 0, this.setupPlayers.length - 1));
          const fid = this.setupPlayers[idx].factionId || 'denmark';
          const faction = DATA.FACTIONS[fid] || DATA.FACTIONS.denmark;
          const ctx = this._armyPreviewCtx;
          const r = this._armyPreviewRenderer;
          const w = this._armyPreviewCanvas.width;
          const h = this._armyPreviewCanvas.height;
          const t = ts * 0.001;
          r.time = t;
          ctx.clearRect(0, 0, w, h);

          const fakeState = { players: [{ id: 'p1', factionId: fid }], units: [], map: { width: 20, height: 20, tiles: [] } };
          // Option A: True 1:1 in-game scale (1.32) for the Giant with weighted slot width so clubs & mauls never clip
          const weights = SLOTS.map((s) => (s.cid === 'giant' ? 1.32 : 1));
          const totalWeight = weights.reduce((a, b) => a + b, 0);

          let xCursor = 0;
          for (let i = 0; i < SLOTS.length; i++) {
            const slot = SLOTS[i];
            const slotW = (weights[i] / totalWeight) * w;
            const cx = xCursor + slotW * 0.5;
            xCursor += slotW;

            const isGiant = slot.cid === 'giant';
            const cy = slot.kind === 'capital' ? 142 : (isGiant ? 152 : 138);
            const rx = isGiant ? 39 : 34;
            const ry = isGiant ? 19 : 16;

            ctx.fillStyle = slot.kind === 'ship'
              ? 'rgba(56, 189, 248, 0.22)'
              : (isGiant ? 'rgba(234, 179, 8, 0.16)' : 'rgba(148, 163, 184, 0.14)');
            ctx.beginPath();
            ctx.moveTo(cx, cy - ry + 4);
            ctx.lineTo(cx + rx, cy + 4);
            ctx.lineTo(cx, cy + ry + 4);
            ctx.lineTo(cx - rx, cy + 4);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = isGiant ? 'rgba(250, 204, 21, 0.28)' : 'rgba(255,255,255,0.12)';
            ctx.lineWidth = 1;
            ctx.stroke();

            if (slot.kind === 'capital') {
              r.zoom = 0.92;
              r.drawObjective3D(ctx, fakeState, { x: 4, y: 4, objective: 'capital', ownerId: 'p1' }, cx, cy - 2, 42, 21, false);
            } else if (slot.kind === 'ship') {
              r.zoom = 1.15;
              r.drawShip3D(ctx, cx, cy - 4, 1.15, faction);
            } else {
              const s = 1.32;
              r.zoom = s;
              const bob = isGiant ? Math.sin(t * 1.9 + i) * 1.1 : Math.sin(t * 3.0 + i) * 1.4;
              const py = cy + 2 + bob;
              if (slot.cid === 'vanguard') r.drawVanguard3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'elite_vanguard') r.drawEliteVanguard3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'shieldwall') r.drawShieldwall3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'marksmen') r.drawMarksmen3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'outriders') r.drawOutrider3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'shadow_corps') r.drawShadowCorps3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'siege') r.drawSiege3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'general') r.drawGeneral3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'king') r.drawKing3D(ctx, cx, py, s, faction);
              else if (slot.cid === 'giant') r.drawGiant3D(ctx, cx, py, s, faction);
            }

            ctx.font = '700 12px Inter, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = isGiant ? '#fde68a' : '#e2e8f0';
            ctx.fillText(slot.label, cx, h - 12);
          }
        }
        this._armyPreviewRaf = requestAnimationFrame(frame);
      };
      this._armyPreviewRaf = requestAnimationFrame(frame);
    },

    stopArmyPreviewLoop() {
      if (this._armyPreviewRaf) {
        cancelAnimationFrame(this._armyPreviewRaf);
        this._armyPreviewRaf = null;
      }
    },

    updateSetupHero() {
      if (!this.setupPlayers.length) return;
      const idx = Math.max(0, Math.min(this.setupFocusIdx || 0, this.setupPlayers.length - 1));
      this.setupFocusIdx = idx;
      const focused = this.setupPlayers[idx];
      const f = DATA.FACTIONS[focused.factionId] || DATA.FACTIONS.denmark;
      const meta = this.getFactionHeroMeta(f.id);

      document.querySelectorAll('#wr-hero-images .wr-hero-img').forEach((img) => {
        img.classList.toggle('active', img.dataset.fid === f.id);
      });
      document.querySelectorAll('#wr-faction-filmstrip .wr-film-card').forEach((card) => {
        card.classList.toggle('active', card.dataset.fid === f.id);
      });

      const setTxt = (id, txt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
      };
      setTxt('wr-hero-realm-tag', meta.realmTag);
      setTxt('wr-hero-myth-tag', meta.mythTag);
      setTxt('wr-hero-editing-tag', `Selecting for: ${focused.name || `Commander ${idx + 1}`}`);
      setTxt('wr-hero-emblem', f.emblem);
      setTxt('wr-hero-name', f.name);
      setTxt('wr-hero-tagline', `${meta.tagline} · ${f.subtitle}`);
      setTxt('wr-hero-lore', meta.lore);
      setTxt('wr-hero-giant', meta.giant);
      setTxt('wr-hero-supreme', meta.supreme);
      setTxt('wr-hero-strength', `▲ ${f.strengths.join(' · ')}`);
      setTxt('wr-hero-weakness', `▼ ${f.weaknesses.join(' · ')}`);

      const kitEl = document.getElementById('wr-hero-kit');
      if (kitEl) {
        kitEl.innerHTML = meta.kit.map((k) => `<span class="wr-hero-kit-chip">${k}</span>`).join('');
      }

      const armyPill = document.getElementById('wr-army-faction-pill');
      if (armyPill) {
        armyPill.textContent = `${f.emblem} ${f.name}`;
        armyPill.style.background = f.color;
      }
    },

    randomizeDefaultSetupRoster() {
      const ids = DATA.FACTION_LIST.map((f) => f.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      const BOT_NAMES = {
        denmark: 'Bot Ragnar',
        romans: 'Bot Aurelius',
        greeks: 'Bot Athena',
        saxons: 'Bot Aelfred',
        druids: 'Bot Morrigan',
        puebloans: 'Bot Tawa',
      };
      let resolvedName = (this.playerName || '').trim();
      if (!resolvedName) {
        try {
          const saved = localStorage.getItem('roc_player_name');
          if (saved && saved.trim()) resolvedName = saved.trim();
        } catch (e) {}
      }
      resolvedName = resolvedName || 'Commander';
      this.setupPlayers = [
        { name: resolvedName, factionId: ids[0], isBot: false, botDifficulty: 'medium' },
        { name: BOT_NAMES[ids[1]] || `Bot ${DATA.FACTIONS[ids[1]].name}`, factionId: ids[1], isBot: true, botDifficulty: 'medium' },
        { name: BOT_NAMES[ids[2]] || `Bot ${DATA.FACTIONS[ids[2]].name}`, factionId: ids[2], isBot: true, botDifficulty: 'medium' },
      ];
      this.setupFocusIdx = 0;
    },

    clearRoomUrl() {
      try {
        if (window.history && window.history.replaceState) {
          const url = new URL(window.location.href);
          if (url.searchParams.has('room')) {
            url.searchParams.delete('room');
            const clean = url.pathname + (url.search ? url.search : '') + (url.hash || '');
            window.history.replaceState({}, '', clean);
          }
        }
      } catch {}
    },

    openSetupModal() {
      this._lastOutcomeCutsceneKey = null;
      this._lastAutoGeneralKey = null;
      this.closeOutcomeCutscene(true);
      this.isOnlineMatch = false;
      this.onlineMyPlayerId = null;
      this.isRoomHost = false;
      this.onlineRoomMeta = null;
      if (this.network) this.network.disconnect();
      this.clearRoomUrl();
      document.getElementById('setup-modal').classList.remove('hidden');
      this.randomizeDefaultSetupRoster();
      this.initSetupVisualShowcase();
      this.renderSetupPlayers();
      this.startArmyPreviewLoop();
      this.syncAudioContext('menu');
    },

    closeSetupModal() {
      this.stopArmyPreviewLoop();
      document.getElementById('setup-modal').classList.add('hidden');
      if (!this.splashState.active && this.state) {
        this.syncAudioContext('gameplay');
      }
    },

    updateSetupSummary() {
      const modeVal = (document.getElementById('setup-game-mode') || {}).value || 'standard';
      const isBS = modeVal === 'battle_setup';
      const activeWin = document.querySelector('#setup-win-cards .wr-plaque.active');
      const activeMap = document.querySelector('#setup-map-cards .wr-plaque.active');
      const activeTerrain = document.querySelector('#setup-terrain-cards .wr-plaque.active');

      const winLabel = activeWin ? (activeWin.dataset.label || activeWin.querySelector('strong')?.textContent || 'Regicide') : 'Regicide';
      const mapLabel = activeMap ? (activeMap.dataset.label || activeMap.querySelector('strong')?.textContent || 'Expanding') : 'Expanding';
      const terrainLabel = activeTerrain ? (activeTerrain.dataset.label || activeTerrain.querySelector('strong')?.textContent || 'Balanced') : 'Balanced';

      const winBadge = document.getElementById('hr-win-active-label');
      if (winBadge) winBadge.textContent = winLabel;
      const mapBadge = document.getElementById('hr-map-active-label');
      if (mapBadge) mapBadge.textContent = mapLabel;
      const terrainBadge = document.getElementById('hr-terrain-active-label');
      if (terrainBadge) {
        terrainBadge.textContent = isBS ? 'In Battle Setup' : terrainLabel;
        terrainBadge.classList.toggle('is-muted', isBS);
      }

      const summary = document.getElementById('hr-launch-summary');
      if (summary) {
        const count = this.setupPlayers ? this.setupPlayers.length : 0;
        summary.innerHTML = `
          <span class="hr-summary-chip">${isBS ? '🗺️ Battle Setup' : '⚔️ Standard Match'}</span>
          <span class="hr-summary-chip">👥 ${count} Commander${count === 1 ? '' : 's'}</span>
          <span class="hr-summary-chip">👑 ${this.escapeHtml(winLabel)}</span>
          <span class="hr-summary-chip">📐 ${this.escapeHtml(mapLabel)}</span>
          <span class="hr-summary-chip">🌍 ${isBS ? 'Set on Live Map' : this.escapeHtml(terrainLabel)}</span>
        `;
      }
    },

    renderSetupPlayers() {
      const list = document.getElementById('setup-players-list');
      list.innerHTML = '';
      if (this.setupFocusIdx >= this.setupPlayers.length) {
        this.setupFocusIdx = Math.max(0, this.setupPlayers.length - 1);
      }

      const countBadge = document.getElementById('hr-roster-count-badge');
      if (countBadge) countBadge.textContent = `${this.setupPlayers.length} / 6`;

      this.setupPlayers.forEach((p, idx) => {
        const faction = DATA.FACTIONS[p.factionId];
        const card = document.createElement('div');
        card.className = `wr-commander-card hr-cmd-tile${idx === this.setupFocusIdx ? ' is-editing' : ''}`;
        card.style.setProperty('--faction-color', faction.color);

        const roleVal = !p.isBot
          ? 'human'
          : p.botDifficulty === 'easy'
          ? 'bot_easy'
          : p.botDifficulty === 'hard'
          ? 'bot_hard'
          : p.botDifficulty === 'super'
          ? 'bot_super'
          : 'bot_medium';

        const teamInfo = p.teamId && DATA.TEAMS ? DATA.TEAMS[String(p.teamId)] : null;
        card.innerHTML = `
          <div class="hr-cmd-art">
            <img src="${this.getFactionArtPath(p.factionId)}" alt="${this.escapeHtml(faction.name)}" />
            <div class="hr-cmd-art-scrim"></div>
            <span class="hr-cmd-editing-badge">Editing</span>
            ${teamInfo ? `<span class="hr-cmd-team-pill" style="background:${teamInfo.bg}">${teamInfo.short}</span>` : ''}
            <span class="hr-cmd-fac-pill">${faction.emblem} ${this.escapeHtml(faction.name)}</span>
            ${this.setupPlayers.length > 1 ? `<button class="hr-cmd-remove sp-remove" data-idx="${idx}" title="Remove commander" type="button">✕</button>` : ''}
          </div>
          <div class="hr-cmd-fields">
            <input type="text" class="sp-name" value="${this.escapeHtml(p.name)}" placeholder="Name" data-idx="${idx}" />
            <select class="sp-type" data-idx="${idx}">
              <option value="human" ${roleVal === 'human' ? 'selected' : ''}>👤 Human</option>
              <option value="bot_easy" ${roleVal === 'bot_easy' ? 'selected' : ''}>🤖 Bot Easy</option>
              <option value="bot_medium" ${roleVal === 'bot_medium' ? 'selected' : ''}>⚔️ Bot Med</option>
              <option value="bot_hard" ${roleVal === 'bot_hard' ? 'selected' : ''}>🧠 Bot Hard</option>
              <option value="bot_super" ${roleVal === 'bot_super' ? 'selected' : ''}>🔥 SUPER BOT</option>
            </select>
            <select class="sp-team" data-idx="${idx}" title="Assign Team">
              <option value="" ${!p.teamId ? 'selected' : ''}>⚔️ Solo (FFA)</option>
              <option value="1" ${String(p.teamId) === '1' ? 'selected' : ''}>🔵 Team 1</option>
              <option value="2" ${String(p.teamId) === '2' ? 'selected' : ''}>🔴 Team 2</option>
              <option value="3" ${String(p.teamId) === '3' ? 'selected' : ''}>🟡 Team 3</option>
            </select>
          </div>
        `;
        card.addEventListener('click', (e) => {
          if (e.target.closest('.sp-remove')) return;
          if (this.setupFocusIdx !== idx) {
            this.setupFocusIdx = idx;
            this.renderSetupPlayers();
          }
        });
        list.appendChild(card);
      });

      // Inline "+ Add Player" slot directly alongside the commanders
      if (this.setupPlayers.length < 6) {
        const rem = 6 - this.setupPlayers.length;
        const addSlot = document.createElement('button');
        addSlot.id = 'btn-add-player';
        addSlot.type = 'button';
        addSlot.className = 'hr-add-player-slot';
        addSlot.innerHTML = `
          <span class="hr-add-player-plus">+</span>
          <strong>Add Player</strong>
          <small>${rem} slot${rem === 1 ? '' : 's'} remaining</small>
        `;
        addSlot.onclick = () => {
          this.playSfx('tile');
          this.addSetupPlayer();
        };
        list.appendChild(addSlot);
      }

      list.querySelectorAll('.sp-name').forEach((el) => {
        el.oninput = (e) => {
          const i = +e.target.dataset.idx;
          this.setupPlayers[i].name = e.target.value;
          if (i === 0 && !this.setupPlayers[i].isBot) {
            this.playerName = e.target.value.trim();
            try {
              if (this.playerName) localStorage.setItem('roc_player_name', this.playerName);
            } catch (err) {}
          }
          if (i === this.setupFocusIdx) this.updateSetupHero();
        };
      });
      list.querySelectorAll('.sp-type').forEach((el) => {
        el.onchange = (e) => {
          const i = +e.target.dataset.idx;
          const v = e.target.value;
          this.setupPlayers[i].isBot = v !== 'human';
          this.setupPlayers[i].botDifficulty =
            v === 'bot_easy' ? 'easy' : v === 'bot_hard' ? 'hard' : v === 'bot_super' ? 'super' : 'medium';
        };
      });
      list.querySelectorAll('.sp-team').forEach((el) => {
        el.onchange = (e) => {
          const i = +e.target.dataset.idx;
          this.setupPlayers[i].teamId = e.target.value || null;
          this.renderSetupPlayers();
        };
      });
      list.querySelectorAll('.sp-remove').forEach((el) => {
        el.onclick = (e) => {
          e.stopPropagation();
          this.setupPlayers.splice(+e.target.dataset.idx, 1);
          this.renderSetupPlayers();
        };
      });

      this.updateSetupHero();
      this.updateSetupSummary();
    },

    addSetupPlayer() {
      if (this.setupPlayers.length >= 6) return;
      const used = new Set(this.setupPlayers.map((p) => p.factionId));
      const nextFac = DATA.FACTION_LIST.find((f) => !used.has(f.id)) || DATA.FACTION_LIST[this.setupPlayers.length % 6];
      this.setupPlayers.push({
        name: `Bot ${nextFac.name}`,
        factionId: nextFac.id,
        isBot: true,
        botDifficulty: 'medium',
        teamId: null,
      });
      this.setupFocusIdx = this.setupPlayers.length - 1;
      this.renderSetupPlayers();
    },

    async startMatch(hostOnline) {
      const gameModeEl = document.getElementById('setup-game-mode');
      const noFogEl = document.getElementById('setup-no-fog');
      const isBattleSetup = gameModeEl && gameModeEl.value === 'battle_setup';
      const noFog = isBattleSetup && noFogEl && noFogEl.value === 'true';
      let mapMode = document.getElementById('setup-map-mode').value;
      if (isBattleSetup && mapMode === 'expanding') mapMode = 'medium';
      const terrainPref = isBattleSetup ? 'balanced' : document.getElementById('setup-terrain-pref').value;
      const winCondition = document.getElementById('setup-win-cond').value;

      const config = {
        mapMode,
        terrainPref,
        winCondition,
        customBattleSetup: isBattleSetup,
        noFog,
        players: this.setupPlayers.map((p) => ({ ...p })),
      };
      this.lastBattleSetupConfig = isBattleSetup ? config : null;

      const gameState = ENGINE.createGame(config);

      this.isOnlineMatch = false;
      this.onlineMyPlayerId = null;
      this.isRoomHost = false;
      this.onlineRoomMeta = null;
      this.network.disconnect();
      this.clearRoomUrl();

      if (this.serverOnline) {
        try {
          const firstHuman = gameState.players.find((p) => !p.isBot) || gameState.players[0];
          const room = await this.network.createRoom(gameState, firstHuman ? firstHuman.id : null);
          this.isOnlineMatch = true;
          this.isRoomHost = true;
          this.onlineMyPlayerId = firstHuman ? firstHuman.id : null;
          this.onlineRoomMeta = { seats: room.seats || {}, presence: room.presence || null };
          this.attachNetworkHandlers();
          try {
            const shareUrl = this.network.getShareUrl();
            if (shareUrl && window.history && window.history.replaceState) {
              window.history.replaceState({}, '', shareUrl);
            }
          } catch {}
          this.showToast(`Room ${room.code} ready! Copy the link in the top bar anytime for friends to join.`, 'success');
        } catch (err) {
          this.showToast(`Online room unavailable (${err.message}). Playing locally.`, 'info');
        }
      }

      this.loadState(gameState, true);
      this.closeSetupModal();
    },

    async joinOnlineRoom(code) {
      const data = await this.network.fetchRoom(code.trim().toUpperCase());
      this.isOnlineMatch = true;
      this.isRoomHost = false;
      this.onlineRoomMeta = { seats: data.seats || {}, presence: data.presence || null };
      this.attachNetworkHandlers();
      try {
        const shareUrl = this.network.getShareUrl();
        if (shareUrl && window.history && window.history.replaceState) {
          window.history.replaceState({}, '', shareUrl);
        }
      } catch {}
      this.loadState(data.state, true);
      this.closeSetupModal();
      await this.openOnlineSeatPicker(data);
    },

    isSeatClaimedByOther(playerId) {
      if (!this.isOnlineMatch || !this.onlineRoomMeta || !this.onlineRoomMeta.seats) return false;
      const seat = this.onlineRoomMeta.seats[playerId];
      return Boolean(seat && seat.clientId && seat.clientId !== this.network.clientId);
    },

    attachNetworkHandlers() {
      this.network.onStateUpdate = (newState, payload) => {
        if (payload && (payload.seats || payload.presence)) {
          this.onlineRoomMeta = {
            seats: payload.seats || (this.onlineRoomMeta && this.onlineRoomMeta.seats) || {},
            presence: payload.presence || (this.onlineRoomMeta && this.onlineRoomMeta.presence) || null,
          };
        }
        if (!newState || (payload && payload.type === 'presence')) {
          this.updateAllHUD();
          return;
        }
        if (payload && payload.senderClientId && payload.senderClientId === this.network.clientId) {
          if (typeof payload.version === 'number') {
            this.network.lastVersion = Math.max(this.network.lastVersion || 0, payload.version);
          }
          this.updateAllHUD();
          return;
        }
        if (payload && typeof payload.version === 'number' && payload.version > 0 && payload.version <= (this.network.lastVersion || 0)) {
          return;
        }
        if (payload && typeof payload.version === 'number') {
          this.network.lastVersion = Math.max(this.network.lastVersion || 0, payload.version);
        }
        const localHumanMask = (this.state && this.state.players ? this.state.players : []).map((p) => (p.isBot ? 'B' : 'H')).join('');
        const remoteHumanMask = (newState.players || []).map((p) => (p.isBot ? 'B' : 'H')).join('');
        // Always mirror any bot->human seat takeover immediately even if mid-turn or in a modal
        if (this.state && Array.isArray(this.state.players) && Array.isArray(newState.players)) {
          for (const rp of newState.players) {
            const lp = this.state.players.find((p) => p.id === rp.id);
            if (lp && lp.isBot && !rp.isBot) lp.isBot = false;
          }
          if (newState.humanCaveMazeDone) this.state.humanCaveMazeDone = true;
        }
        const sameTurnAndSeq =
          this.state &&
          localHumanMask === remoteHumanMask &&
          this.state.turn === newState.turn &&
          this.state.historySeq === newState.historySeq &&
          this.state.currentPlayerIndex === newState.currentPlayerIndex &&
          this.state.logs &&
          newState.logs &&
          this.state.logs.length === newState.logs.length &&
          (this.state.truceProposals || []).length === (newState.truceProposals || []).length &&
          (this.state.truces || []).length === (newState.truces || []).length;
        if (sameTurnAndSeq) {
          if (!this.isMyTurnToControl()) {
            this.state = newState;
          }
          this.updateAllHUD();
          return;
        }
        if (this.botTimer) {
          clearTimeout(this.botTimer);
          this.botTimer = null;
        }
        if (this.hordeModalActive && this._hordeDef && !this._hordeDef.finished) {
          this._deferredOnlineState = newState;
          return;
        }
        if (this.hordeModalActive) {
          this.state = newState;
          if (this._refreshHordeCasualties) this._refreshHordeCasualties();
          this.updateAllHUD();
          return;
        }
        this._deferredOnlineState = null;
        this.state = newState;
        this.clearSelection();
        this.syncViewerPlayer();
        this.updateAllHUD();
        const afterOnlineSync = () => {
          if (!this.state || this.state.winnerId) return;
          const played = this.startTurnRecap(this.ui.viewerPlayerId, () => {
            this.checkPendingEncounters();
            this.maybeRunBotTurn();
          });
          if (!played) {
            this.focusOnFactionStart(this.ui.viewerPlayerId, true);
            if (!this.checkPendingEncounters()) {
              this.showToast(`Synced Turn ${newState.turn} (${ENGINE.getCurrentPlayer(newState).name}'s turn)`, 'info');
            }
            this.maybeRunBotTurn();
          }
        };
        if (!this.ui.spectatorMode && !this.state.winnerId && Array.isArray(this.state.pendingHordeRaids) && this.state.pendingHordeRaids.length > 0) {
          this._afterHordeRaidContinue = afterOnlineSync;
          if (this.checkPendingHordeRaids()) return;
          this._afterHordeRaidContinue = null;
        }
        afterOnlineSync();
      };
    },

    async openOnlineSeatPicker(roomData) {
      const meta = roomData || this.onlineRoomMeta || {};
      const seats = meta.seats || {};
      const presence = meta.presence || {};
      const seatStatus = presence.seatStatus || {};
      const myCid = this.network.clientId;

      const applySeatResult = (res, player) => {
        if (res && (res.seats || res.presence)) {
          this.onlineRoomMeta = { seats: res.seats || seats, presence: res.presence || presence };
        }
        if (res && res.state) {
          this.state = res.state;
        }
        this.onlineMyPlayerId = player.id;
        this.ui.spectatorMode = false;
        this.syncViewerPlayer();
        this.centerOnPlayerCapital(player.id);
        this.updateAllHUD();
      };

      // 1. If this tab already holds an active/reclaimable seat (e.g. page refresh), reclaim it automatically!
      const alreadyMine = this.state.players.find(
        (p) => !p.eliminated && seats[p.id] && seats[p.id].clientId === myCid
      );
      if (alreadyMine) {
        try {
          const res = await this.network.claimSeat(alreadyMine.id, false);
          applySeatResult(res, alreadyMine);
          this.showToast(`Reconnected as ${alreadyMine.name}!`, 'success');
          this.startTurnRecap(alreadyMine.id);
          return;
        } catch {}
      }

      const aliveHumans = this.state.players.filter((p) => !p.isBot && !p.eliminated);
      const isActiveOther = (pid) => {
        const s = seats[pid];
        const st = seatStatus[pid];
        return Boolean(s && s.clientId !== myCid && st && st.active);
      };
      const openHumans = aliveHumans.filter((p) => !seats[p.id] && !isActiveOther(p.id));

      // 2. Streamline: if there is exactly 1 open unclaimed human seat, auto-claim it immediately!
      if (openHumans.length === 1) {
        try {
          const target = openHumans[0];
          const res = await this.network.claimSeat(target.id, false);
          applySeatResult(res, target);
          this.showToast(`Joined as ${target.name}!`, 'success');
          this.startTurnRecap(target.id);
          return;
        } catch {}
      }

      const modal = document.getElementById('seat-modal');
      const box = document.getElementById('seat-options');
      box.innerHTML = '';

      const renderSeatBtn = (p, isBotTakeover) => {
        const fac = this.getPlayerFaction(p);
        const s = seats[p.id];
        const st = seatStatus[p.id];
        const lockedByActive = Boolean(s && s.clientId !== myCid && st && st.active);
        const offlineOther = Boolean(s && s.clientId !== myCid && (!st || !st.active));

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn btn-secondary seat-btn${lockedByActive ? ' is-locked' : ''}`;
        btn.disabled = lockedByActive;

        let pillHtml = '<span class="seat-status-pill is-open">✨ Open Seat</span>';
        if (lockedByActive) {
          pillHtml = '<span class="seat-status-pill is-active">🟢 Active (Locked)</span>';
        } else if (offlineOther) {
          pillHtml = '<span class="seat-status-pill is-offline">⚪ Offline · Claim</span>';
        } else if (isBotTakeover) {
          pillHtml = '<span class="seat-status-pill is-bot">🤖 Take Over Bot</span>';
        }

        btn.innerHTML = `
          <span class="seat-btn-main"><span class="sp-swatch" style="background:${fac.color}"></span> ${fac.emblem} <strong>${this.escapeHtml(p.name)}</strong> (${fac.name})</span>
          ${pillHtml}
        `;
        btn.onclick = async () => {
          try {
            const res = await this.network.claimSeat(p.id, isBotTakeover);
            modal.classList.add('hidden');
            applySeatResult(res, p);
            this.showToast(`Playing online as ${p.name}!`, 'success');
            this.startTurnRecap(p.id);
          } catch (err) {
            this.showToast(err.message, 'error');
            const fresh = await this.network.fetchRoom(this.network.roomCode).catch(() => null);
            if (fresh) this.openOnlineSeatPicker(fresh);
          }
        };
        box.appendChild(btn);
      };

      aliveHumans.forEach((p) => renderSeatBtn(p, false));
      const aliveBots = this.state.players.filter((p) => p.isBot && !p.eliminated);
      aliveBots.forEach((p) => renderSeatBtn(p, true));

      const specBtn = document.createElement('button');
      specBtn.type = 'button';
      specBtn.className = 'btn btn-secondary seat-btn';
      specBtn.innerHTML = `
        <span class="seat-btn-main">👁️ <strong>Join as Spectator</strong> (Watch Live)</span>
        <span class="seat-status-pill is-offline">Observer</span>
      `;
      specBtn.onclick = () => {
        this.onlineMyPlayerId = 'spectator';
        this.ui.spectatorMode = true;
        modal.classList.add('hidden');
        this.syncViewerPlayer();
        this.updateAllHUD();
        this.showToast('Watching match as Spectator.', 'info');
      };
      box.appendChild(specBtn);

      modal.classList.remove('hidden');
    },

    loadState(state, centerCamera) {
      clearTimeout(this.botTimer);
      this.stopRecap(true);
      this.closeBattleCutscene();
      this.closeCapitalCutscene();
      this.closeKingCutscene();
      this.closeSupernaturalModal();
      if (this.bossTrialState && this.bossTrialState.rafId) cancelAnimationFrame(this.bossTrialState.rafId);
      this.bossTrialState = null;
      if (this.caveDungeonState && this.caveDungeonState.rafId) cancelAnimationFrame(this.caveDungeonState.rafId);
      this.caveDungeonState = null;
      document.getElementById('cave-dungeon-modal')?.classList.add('hidden');
      const btModal = document.getElementById('boss-trial-modal');
      if (btModal) btModal.classList.add('hidden');
      this.ui.activeWorldId = 'overworld';
      if (this.generalDeathActive) {
        this.generalDeathActive = false;
        this.cutsceneActive = false;
        this._gdOnDone = null;
        this._gdEvent = null;
        clearInterval(this._gdInterval);
        document.getElementById('general-death-modal').classList.add('hidden');
      }
      this.seenGeneralDeathIds = new Set();
      this._lastPromoteGeneralNoticeKey = null;
      this.ownAnims = [];
      this.ui.spectatorMode = Boolean(state && state.spectatorMode);
      this.state = state;
      this.lastRecapSeqByPlayer = {};
      this.lastReplayEventsByPlayer = {};
      for (const p of state.players) {
        this.lastRecapSeqByPlayer[p.id] = state.historySeq || 0;
      }
      this.clearSelection();
      this.syncViewerPlayer();

      if (state.setupPhase === 'placing_capitals') {
        const firstUnplaced = state.players.find((p) => !p.capitalPos) || state.players[0];
        this.ui.setupActivePlayerId = firstUnplaced ? firstUnplaced.id : null;
        this.ui.setupNoFog = Boolean(state.noFog);
        this.setupPlacementHistory = [];
        if (centerCamera) {
          this.renderer.zoom = state.mapMode === 'small' ? 0.82 : state.mapMode === 'medium' ? 0.66 : 0.54;
          this.renderer.centerOnTile(0, 0, false);
        }
        this.syncAudioContext('menu');
      } else {
        this.ui.setupActivePlayerId = null;
        if (centerCamera) {
          this.centerOnPlayerCapital(this.ui.viewerPlayerId);
        }
        this.syncAudioContext('gameplay');
      }

      this.updateAllHUD();
      this.maybeRunBotTurn();
    },

    // ======================== TURN RECAP & LIVE MOTION DIRECTOR ========================
    animateOwnMove(unitId, fromX, fromY, toX, toY) {
      this.ownAnims = this.ownAnims.filter((a) => a.unitId !== unitId);
      this.ownAnims.push({ unitId, fromX, fromY, toX, toY, elapsed: 0, duration: 0.28 });
    },

    tickOwnAnims(dt) {
      if (this.recap.active || this.ownAnims.length === 0) return;
      const remaining = [];
      const nextOv = {};
      for (const a of this.ownAnims) {
        a.elapsed += dt;
        const t = Math.min(1, a.elapsed / a.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        if (t < 1) {
          nextOv[a.unitId] = {
            x: a.fromX + (a.toX - a.fromX) * ease,
            y: a.fromY + (a.toY - a.fromY) * ease,
            hop: Math.sin(t * Math.PI) * 0.65,
          };
          remaining.push(a);
        }
      }
      this.ownAnims = remaining;
      this.ui.visualOverrides = nextOv;
    },

    formatRecapCaption(ev) {
      if (ev.type === 'volcano') {
        const hits = ev.victims ? ev.victims.length : 0;
        const kills = ev.victims ? ev.victims.filter((v) => v.killed).length : 0;
        return `🌋 Volcano ERUPTED violently! ${hits > 0 ? `${hits} platoon${hits > 1 ? 's' : ''} scorched${kills > 0 ? ` (${kills} incinerated!)` : '!'}` : 'Molten lava rained down!'}`;
      }
      if (ev.type === 'horde_raid') {
        const hits = ev.victims ? ev.victims.length : 0;
        const kills = ev.victims ? ev.victims.filter((v) => v.killed).length : 0;
        return `${ev.icon || '🐎'} ${ev.tribeName || 'Nomad Horde'} RAID! ${ev.riderCount || 6} swift warbands thundered across the realm — ${hits > 0 ? `${hits} platoon${hits > 1 ? 's' : ''} struck${kills > 0 ? ` (${kills} wiped out!)` : '!'}` : 'they vanished across the horizon!'}`;
      }
      if (ev.type === 'king_jailed') {
        return `⛓️ ${ev.jailerName} captured ${ev.kingOwnerName}'s King (${ev.kingName}) and locked him in ${ev.jailCapitalName} Jail!`;
      }
      if (ev.type === 'king_transferred') {
        return `⛓️ ${ev.kingOwnerName}'s King (${ev.kingName}) was transferred to ${ev.jailerName}'s ${ev.jailCapitalName} Jail!`;
      }
      if (ev.type === 'king_rescued') {
        return `👑 ${ev.kingOwnerName} rescued ${ev.kingName} from ${ev.jailCapitalName} Jail!`;
      }
      const fac = DATA.FACTIONS[ev.factionId];
      const prefix = `${fac ? fac.emblem : '⚔️'} ${ev.actorName}: ${ev.displayUnitName || ev.unitName}`;
      if (ev.type === 'move') return `${prefix} ${ev.disembarked ? 'landed ashore' : ev.inShip ? 'sailed' : 'marched'}`;
      if (ev.type === 'embark') return `${prefix} embarked on a transport Ship`;
      if (ev.type === 'attack') {
        const tag = ev.ambush ? ' [AMBUSH!]' : ev.siegeBonus ? ' [SIEGE!]' : '';
        return `${prefix} attacked ${ev.defenderName} (-${ev.damage} dmg${ev.killsDefender ? ', DESTROYED!' : ''})${tag}`;
      }
      if (ev.type === 'god_power') {
        return ev.power === 'thunderbolt'
          ? `⚡ ${ev.actorName} cast Zeus's Thunderbolt on ${ev.defenderName} (-${ev.damage} dmg!)`
          : `☀️ ${ev.actorName} cast Apollo's Solar Flare!`;
      }
      if (ev.type === 'sabotage') return `💣 ${prefix} sabotaged ${ev.targetName}!`;
      if (ev.type === 'heal') return `➕ ${prefix} healed ${ev.targetName} (+${ev.healed} HP)`;
      if (ev.type === 'capture') return `🚩 ${ev.actorName} captured a ${DATA.OBJECTIVES[ev.objective] ? DATA.OBJECTIVES[ev.objective].name : 'site'}!`;
      if (ev.type === 'general') return `👑 ${ev.actorName} deployed Supreme General ${ev.displayUnitName}!`;
      if (ev.type === 'enlist') return `🛡️ ${ev.actorName} enlisted a new platoon`;
      return `${prefix} acted`;
    },

    startTurnRecap(viewerId, onDone) {
      if (!this.state) return false;
      const lastSeq = this.lastRecapSeqByPlayer[viewerId] || 0;
      const events = ENGINE.getVisibleRecapEvents(this.state, viewerId, lastSeq);
      this.lastRecapSeqByPlayer[viewerId] = this.state.historySeq || 0;
      if (events.length === 0) {
        if (onDone) onDone();
        return false;
      }
      this.lastReplayEventsByPlayer[viewerId] = events;
      this.playRecapEvents(events, onDone);
      return true;
    },

    replayLastRecap() {
      const events = this.lastReplayEventsByPlayer[this.ui.viewerPlayerId] || [];
      if (events.length === 0) {
        this.showToast('No visible enemy actions from last turn to replay.', 'info');
        return;
      }
      this.playRecapEvents(events);
    },

    playRecapEvents(events, onDone) {
      this.stopRecap(true);
      this.ownAnims = [];

      // Rewind visual positions & HP by walking the replay events backwards!
      const ov = {};
      const ensureOv = (uid) => {
        if (!ov[uid]) {
          const u = this.state.units.find((x) => x.id === uid);
          if (u) ov[uid] = { x: u.x, y: u.y, hp: u.hp, hidden: false, forceVisible: false };
        }
        return ov[uid];
      };

      for (let i = events.length - 1; i >= 0; i--) {
        const ev = events[i];
        if ((ev.type === 'move' || ev.type === 'embark') && ev.unitId) {
          const o = ensureOv(ev.unitId);
          if (o) { o.x = ev.fromX; o.y = ev.fromY; }
        } else if (ev.type === 'attack') {
          const ao = ensureOv(ev.unitId);
          if (ao) { ao.x = ev.fromX; ao.y = ev.fromY; ao.hp = ev.attackerBeforeHp; }
          const do_ = ensureOv(ev.defenderId);
          if (do_) { do_.x = ev.toX; do_.y = ev.toY; do_.hp = ev.defenderBeforeHp; }
        } else if (ev.type === 'god_power' && ev.power === 'thunderbolt' && ev.defenderId) {
          const do_ = ensureOv(ev.defenderId);
          if (do_) do_.hp = ev.defenderBeforeHp;
        } else if (ev.type === 'heal' && ev.targetId) {
          const to = ensureOv(ev.targetId);
          if (to) to.hp = ev.beforeHp;
        } else if ((ev.type === 'volcano' || ev.type === 'horde_raid') && ev.victims) {
          for (const v of ev.victims) {
            const vo = ensureOv(v.unitId);
            if (vo) vo.hp = v.beforeHp;
          }
        } else if ((ev.type === 'enlist' || ev.type === 'general') && ev.unitId) {
          const o = ensureOv(ev.unitId);
          if (o) o.hidden = true;
        }
      }

      this.ui.visualOverrides = ov;
      this.ui.isRecapPlaying = true;
      this.recap = {
        active: true,
        events,
        idx: 0,
        elapsed: 0,
        duration: 0.75,
        vfxFired: false,
        onDone: onDone || null,
      };
      this.beginRecapStep(0);
      this.updateAllHUD();
    },

    beginRecapStep(idx) {
      const ev = this.recap.events[idx];
      if (!ev) {
        this.stopRecap(false);
        return;
      }
      this.recap.idx = idx;
      this.recap.elapsed = 0;
      this.recap.vfxFired = false;
      this.recap.duration = ev.type === 'horde_raid'
        ? 4.8
        : (ev.type === 'attack' || ev.type === 'volcano' || ev.type === 'god_power') ? 0.98 : 0.68;

      // Focus camera smoothly on action!
      const fx = ev.toX !== undefined ? (ev.fromX !== undefined ? (ev.fromX + ev.toX) * 0.5 : ev.toX) : ev.x;
      const fy = ev.toY !== undefined ? (ev.fromY !== undefined ? (ev.fromY + ev.toY) * 0.5 : ev.toY) : ev.y;
      if (fx !== undefined && fy !== undefined) {
        this.renderer.centerOnTile(fx, fy, true);
      }

      // Set movement / attack trail arrow
      if (ev.fromX !== undefined && ev.toX !== undefined && (ev.fromX !== ev.toX || ev.fromY !== ev.toY)) {
        const fac = DATA.FACTIONS[ev.factionId];
        this.ui.activeTrail = {
          fromX: ev.fromX,
          fromY: ev.fromY,
          toX: ev.toX,
          toY: ev.toY,
          color: ev.type === 'attack' ? '#ef4444' : (fac ? fac.colorLight : '#facc15'),
        };
      } else {
        this.ui.activeTrail = null;
      }

      // Update recap banner UI
      const banner = document.getElementById('recap-banner');
      document.getElementById('recap-step').textContent = `Recap ${idx + 1} / ${this.recap.events.length}`;
      document.getElementById('recap-text').textContent = this.formatRecapCaption(ev);
      banner.classList.remove('hidden');

      // If an enemy is attacking one of our platoons, play the full Battle Cutscene!
      if (ev.type === 'attack' && (ev.defenderOwnerId === this.ui.viewerPlayerId || ev.actorPlayerId === this.ui.viewerPlayerId)) {
        const ov = this.ui.visualOverrides;
        this.playBattleCutscene(ev, () => {
          if (ov[ev.defenderId]) ov[ev.defenderId].hp = ev.defenderAfterHp;
          if (ov[ev.unitId]) {
            ov[ev.unitId].hp = ev.attackerAfterHp;
            if (ev.advanced) { ov[ev.unitId].x = ev.toX; ov[ev.unitId].y = ev.toY; }
          }
          if (this.recap.active) {
            this.beginRecapStep(this.recap.idx + 1);
          }
        });
      } else if (ev.type === 'capture' && ev.objective === 'capital') {
        this.playCapitalCaptureCutscene(ev, () => {
          if (this.recap.active) {
            this.beginRecapStep(this.recap.idx + 1);
          }
        });
      } else if (ev.type === 'king_jailed' || ev.type === 'king_rescued' || ev.type === 'king_transferred') {
        const mappedType = ev.type === 'king_jailed' ? 'jailed' : ev.type === 'king_rescued' ? 'rescued' : 'transferred';
        this.playKingCutscene([Object.assign({}, ev, { type: mappedType })], () => {
          if (this.recap.active) {
            this.beginRecapStep(this.recap.idx + 1);
          }
        });
      }
    },

    tickRecap(dt) {
      if (!this.recap.active || this.cutsceneActive) return;
      const ev = this.recap.events[this.recap.idx];
      if (!ev) {
        this.stopRecap(false);
        return;
      }
      this.recap.elapsed += dt;
      const t = Math.min(1, this.recap.elapsed / this.recap.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const ov = this.ui.visualOverrides;

      if ((ev.type === 'move' || ev.type === 'embark') && ev.unitId && ov[ev.unitId]) {
        ov[ev.unitId].x = ev.fromX + (ev.toX - ev.fromX) * ease;
        ov[ev.unitId].y = ev.fromY + (ev.toY - ev.fromY) * ease;
        ov[ev.unitId].hop = Math.sin(t * Math.PI) * 0.8;
        ov[ev.unitId].forceVisible = true;
      } else if (ev.type === 'attack') {
        const ao = ov[ev.unitId];
        const do_ = ov[ev.defenderId];
        if (ao) {
          ao.forceVisible = true;
          const dx = ev.toX - ev.fromX;
          const dy = ev.toY - ev.fromY;
          const lunge = t < 0.45 ? Math.sin((t / 0.45) * Math.PI) : 0;
          ao.lungeX = Math.sign(dx) * lunge * 0.6;
          ao.lungeY = Math.sign(dy) * lunge * 0.6;
          if (ev.advanced && t > 0.55) {
            const at = (t - 0.55) / 0.45;
            ao.x = ev.fromX + (ev.toX - ev.fromX) * at;
            ao.y = ev.fromY + (ev.toY - ev.fromY) * at;
            ao.hop = Math.sin(at * Math.PI) * 0.5;
          }
        }
        if (!this.recap.vfxFired && t >= 0.35) {
          this.recap.vfxFired = true;
          this.renderer.spawnAnimation({
            type: 'attack',
            fromX: ev.fromX,
            fromY: ev.fromY,
            toX: ev.toX,
            toY: ev.toY,
            damage: ev.damage,
            text: ev.ambush ? `-${ev.damage} AMBUSH!` : `-${ev.damage}`,
          }, 0.85);
        }
        if (t >= 0.45) {
          if (do_) do_.hp = ev.defenderAfterHp;
          if (ao && ev.counterDamage > 0) ao.hp = ev.attackerAfterHp;
        }
      } else if (ev.type === 'god_power' && !this.recap.vfxFired && t >= 0.15) {
        this.recap.vfxFired = true;
        if (ev.power === 'thunderbolt') {
          this.renderer.spawnAnimation({ type: 'lightning', x: ev.toX, y: ev.toY, damage: ev.damage, text: `⚡ -${ev.damage}` }, 0.95);
          if (ov[ev.defenderId]) ov[ev.defenderId].hp = ev.defenderAfterHp;
        } else {
          this.renderer.spawnAnimation({ type: 'flare', x: ev.toX, y: ev.toY, text: '☀️ SOLAR FLARE' }, 0.95);
        }
      } else if (ev.type === 'volcano' && !this.recap.vfxFired && t >= 0.15) {
        this.recap.vfxFired = true;
        this.renderer.spawnAnimation({ type: 'volcano', x: ev.x, y: ev.y, text: '🌋 ERUPTION!' }, 1.4);
        if (ev.victims) {
          for (const v of ev.victims) {
            if (ov[v.unitId]) ov[v.unitId].hp = v.afterHp;
            this.renderer.spawnAnimation({
              type: 'lava_hit',
              x: v.x,
              y: v.y,
              damage: v.damage,
              text: v.killed ? `💀 -${v.damage} LAVA!` : `🔥 -${v.damage} LAVA`,
            }, 1.05);
          }
        }
      } else if (ev.type === 'horde_raid' && !this.recap.vfxFired && t >= 0.08) {
        this.recap.vfxFired = true;
        this.playSfx('horn');
        this.renderer.spawnAnimation({
          type: 'horde_raid',
          x: ev.x,
          y: ev.y,
          tribeId: ev.tribeId,
          tribeName: ev.tribeName,
          icon: ev.icon,
          color: ev.color,
          accent: ev.accent,
          riders: ev.riders,
          text: `${ev.icon || '🐎'} ${(ev.shortName || 'HORDE').toUpperCase()}!`,
        }, 5.4);
        if (ev.victims) {
          for (const v of ev.victims) {
            if (ov[v.unitId]) ov[v.unitId].hp = v.afterHp;
            this.renderer.spawnAnimation({
              type: 'horde_hit',
              x: v.x,
              y: v.y,
              damage: v.damage,
              text: v.killed ? `💀 -${v.damage} ${ev.icon || '🐎'}` : `${ev.icon || '🐎'} -${v.damage} RAID`,
            }, 1.25);
          }
        }
      } else if (ev.type === 'sabotage' && !this.recap.vfxFired && t >= 0.2) {
        this.recap.vfxFired = true;
        this.renderer.spawnAnimation({ type: 'sabotage', x: ev.toX, y: ev.toY, text: '💣 SABOTAGED!' }, 0.85);
      } else if (ev.type === 'heal' && !this.recap.vfxFired && t >= 0.2) {
        this.recap.vfxFired = true;
        this.renderer.spawnAnimation({ type: 'heal', x: ev.toX, y: ev.toY, text: `+${ev.healed} HP` }, 0.85);
        if (ov[ev.targetId]) ov[ev.targetId].hp = ev.afterHp;
      } else if (ev.type === 'capture' && !this.recap.vfxFired && t >= 0.2) {
        this.recap.vfxFired = true;
        this.renderer.spawnAnimation({ type: 'capture', x: ev.x, y: ev.y, text: ev.objective === 'capital' ? '🏰 CAPITAL!' : '🚩 CAPTURED!' }, 0.85);
      } else if ((ev.type === 'enlist' || ev.type === 'general') && !this.recap.vfxFired && t >= 0.2) {
        this.recap.vfxFired = true;
        if (ov[ev.unitId]) ov[ev.unitId].hidden = false;
        this.renderer.spawnAnimation({ type: ev.type, x: ev.x, y: ev.y, text: ev.isGeneral ? '👑 GENERAL!' : '🛡️ ENLISTED!' }, 0.85);
      }

      if (t >= 1) {
        // Snap end-of-step visual state cleanly before next event
        if ((ev.type === 'move' || ev.type === 'embark') && ov[ev.unitId]) {
          ov[ev.unitId].x = ev.toX;
          ov[ev.unitId].y = ev.toY;
          ov[ev.unitId].hop = 0;
          ov[ev.unitId].forceVisible = false;
        } else if (ev.type === 'attack' && ov[ev.unitId]) {
          ov[ev.unitId].lungeX = 0;
          ov[ev.unitId].lungeY = 0;
          ov[ev.unitId].hop = 0;
          ov[ev.unitId].forceVisible = false;
          if (ev.advanced) { ov[ev.unitId].x = ev.toX; ov[ev.unitId].y = ev.toY; }
        }
        this.beginRecapStep(this.recap.idx + 1);
      }
    },

    stopRecap(silent) {
      const doneCb = this.recap.onDone;
      this.recap.active = false;
      this.recap.events = [];
      this.recap.onDone = null;
      this.ui.isRecapPlaying = false;
      this.ui.visualOverrides = {};
      this.ui.activeTrail = null;
      const banner = document.getElementById('recap-banner');
      if (banner) banner.classList.add('hidden');
      if (!silent) {
        this.updateAllHUD();
        if (doneCb) {
          doneCb();
        } else {
          // Focus camera on this faction's Capital, King, or General as their turn begins!
          this.focusOnFactionStart(this.ui.viewerPlayerId, true);
          this.checkPendingEncounters();
        }
      }
    },

    // ======================== D20 NEUTRAL MINI-BATTLE ENCOUNTERS ========================
    renderMonsterSvg(enemyId) {
      if (enemyId === 'shadow_cloak') {
        return `
          <svg viewBox="0 0 140 120" width="136" height="116">
            <defs>
              <radialGradient id="scGlow" cx="50%" cy="45%" r="55%">
                <stop offset="0%" stop-color="#c084fc" stop-opacity="0.55"/>
                <stop offset="100%" stop-color="#1e1b4b" stop-opacity="0"/>
              </radialGradient>
            </defs>
            <circle cx="70" cy="58" r="52" fill="url(#scGlow)"/>
            <path d="M70 10 C42 20 30 56 22 104 L46 92 L58 108 L70 94 L82 108 L94 92 L118 104 C110 56 98 20 70 10 Z" fill="#18122b" stroke="#a855f7" stroke-width="2.5"/>
            <path d="M70 16 C52 24 44 50 40 84 C54 74 86 74 100 84 C96 50 88 24 70 16 Z" fill="#2e1a52"/>
            <ellipse cx="70" cy="44" rx="18" ry="15" fill="#090714"/>
            <polygon points="58,42 66,45 59,48" fill="#e879f9"/>
            <polygon points="82,42 74,45 81,48" fill="#e879f9"/>
            <path d="M24 68 Q10 58 18 44 M116 68 Q130 58 122 44" stroke="#c084fc" stroke-width="3" fill="none" stroke-linecap="round"/>
          </svg>
        `;
      }
      if (enemyId === 'evil_sprite') {
        return `
          <svg viewBox="0 0 140 120" width="136" height="116">
            <ellipse cx="38" cy="52" rx="28" ry="14" transform="rotate(-24 38 52)" fill="rgba(74,222,128,0.45)" stroke="#86efac" stroke-width="2"/>
            <ellipse cx="102" cy="52" rx="28" ry="14" transform="rotate(24 102 52)" fill="rgba(74,222,128,0.45)" stroke="#86efac" stroke-width="2"/>
            <ellipse cx="44" cy="72" rx="18" ry="9" transform="rotate(18 44 72)" fill="rgba(163,230,53,0.38)" stroke="#bef264" stroke-width="1.5"/>
            <ellipse cx="96" cy="72" rx="18" ry="9" transform="rotate(-18 96 72)" fill="rgba(163,230,53,0.38)" stroke="#bef264" stroke-width="1.5"/>
            <path d="M70 28 C54 32 48 56 54 84 L70 96 L86 84 C92 56 86 32 70 28 Z" fill="#166534" stroke="#4ade80" stroke-width="2.5"/>
            <circle cx="70" cy="46" r="16" fill="#22c55e" stroke="#bbf7d0" stroke-width="2"/>
            <polygon points="56,34 46,16 64,30" fill="#15803d"/>
            <polygon points="84,34 94,16 76,30" fill="#15803d"/>
            <polygon points="60,44 68,47 61,50" fill="#fef08a"/>
            <polygon points="80,44 72,47 79,50" fill="#fef08a"/>
            <path d="M62 55 Q70 62 78 55" stroke="#052e16" stroke-width="2.5" fill="none" stroke-linecap="round"/>
            <circle cx="28" cy="30" r="4" fill="#fde047"/>
            <circle cx="114" cy="34" r="3.5" fill="#4ade80"/>
          </svg>
        `;
      }
      // Demon Eagle (Mountain)
      return `
        <svg viewBox="0 0 140 120" width="136" height="116">
          <path d="M70 46 L12 18 L24 44 L8 56 L36 62 L24 76 L58 68 Z" fill="#991b1b" stroke="#fb923c" stroke-width="2"/>
          <path d="M70 46 L128 18 L116 44 L132 56 L104 62 L116 76 L82 68 Z" fill="#7f1d1d" stroke="#fb923c" stroke-width="2"/>
          <ellipse cx="70" cy="64" rx="18" ry="26" fill="#450a0a" stroke="#f97316" stroke-width="2.2"/>
          <circle cx="70" cy="34" r="15" fill="#7f1d1d" stroke="#fdba74" stroke-width="2"/>
          <polygon points="60,22 52,10 65,20" fill="#fb923c"/>
          <polygon points="80,22 88,10 75,20" fill="#fb923c"/>
          <polygon points="61,32 67,35 61,37" fill="#fef08a"/>
          <polygon points="79,32 73,35 79,37" fill="#fef08a"/>
          <polygon points="64,39 76,39 70,51" fill="#facc15"/>
          <path d="M60 88 L52 104 M64 90 L60 106 M80 88 L88 104 M76 90 L80 106" stroke="#facc15" stroke-width="3" stroke-linecap="round"/>
        </svg>
      `;
    },

    // ======================== SUPERNATURAL EVENT CUTSCENES ========================
    renderSupernaturalSvg(eventId) {
      if (eventId === 'excalibur') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <g class="cc-rays">
            <polygon points="120,74 36,6 70,2" fill="#fde047" fill-opacity="0.28"/>
            <polygon points="120,74 204,6 170,2" fill="#fde047" fill-opacity="0.28"/>
            <polygon points="120,74 14,56 26,30" fill="#fef08a" fill-opacity="0.22"/>
            <polygon points="120,74 226,56 214,30" fill="#fef08a" fill-opacity="0.22"/>
          </g>
          <!-- Ancient Rune Stone Anvil -->
          <polygon points="64,150 80,104 160,104 176,150" fill="#475569" stroke="#94a3b8" stroke-width="2.5"/>
          <polygon points="80,104 120,94 160,104 120,114" fill="#64748b"/>
          <path d="M92 128 L98 118 L104 128 M136 128 L142 118 L148 128" stroke="#38bdf8" stroke-width="2" fill="none" opacity="0.8"/>
          <!-- Gleaming Excalibur Rising from Stone -->
          <g class="sup-float">
            <polygon points="120,10 128,28 125,112 115,112 112,28" fill="#f8fafc" stroke="#eab308" stroke-width="2"/>
            <line x1="120" y1="16" x2="120" y2="108" stroke="#fde047" stroke-width="2.5"/>
            <rect x="92" y="42" width="56" height="9" rx="4" fill="#facc15" stroke="#92400e" stroke-width="2"/>
            <rect x="115" y="18" width="10" height="24" rx="3" fill="#1d4ed8" stroke="#facc15" stroke-width="1.5"/>
            <circle cx="120" cy="14" r="6" fill="#facc15" stroke="#92400e" stroke-width="1.5"/>
            <circle cx="120" cy="46.5" r="3.5" fill="#38bdf8"/>
            <circle cx="88" cy="30" r="3" fill="#fef08a"/>
            <circle cx="156" cy="24" r="3.5" fill="#fde047"/>
            <circle cx="148" cy="64" r="2.5" fill="#ffffff"/>
          </g>
          <ellipse cx="120" cy="152" rx="84" ry="8" fill="rgba(0,0,0,0.4)"/>
        </svg>`;
      }
      if (eventId === 'alien_tech') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <!-- Emerald Tractor Beam -->
          <polygon class="sup-beam" points="96,68 144,68 184,154 56,154" fill="rgba(16,185,129,0.28)" stroke="rgba(52,211,153,0.55)" stroke-width="1.5"/>
          <ellipse class="sup-beam" cx="120" cy="152" rx="64" ry="9" fill="rgba(52,211,153,0.42)"/>
          <!-- Floating Future-Tech Energy Core in Beam -->
          <g class="sup-float">
            <polygon points="120,104 134,118 120,132 106,118" fill="#38bdf8" stroke="#e0f2fe" stroke-width="2"/>
            <circle cx="120" cy="118" r="5" fill="#fef08a"/>
          </g>
          <!-- Hovering Silver Alien Saucer -->
          <g class="sup-float">
            <ellipse cx="120" cy="54" rx="64" ry="18" fill="#94a3b8" stroke="#e2e8f0" stroke-width="2.5"/>
            <ellipse cx="120" cy="59" rx="52" ry="11" fill="#475569"/>
            <path d="M84 48 A36 28 0 0 1 156 48 Z" fill="rgba(56,189,248,0.68)" stroke="#bae6fd" stroke-width="2"/>
            <!-- Friendly Alien Silhouette inside Dome -->
            <ellipse cx="120" cy="38" rx="9" ry="10" fill="#4ade80"/>
            <ellipse cx="116" cy="37" rx="2.6" ry="3.6" fill="#0f172a"/>
            <ellipse cx="124" cy="37" rx="2.6" ry="3.6" fill="#0f172a"/>
            <!-- Rim Lights -->
            <circle cx="76" cy="54" r="4" fill="#34d399"/>
            <circle cx="98" cy="60" r="4" fill="#fde047"/>
            <circle cx="120" cy="62" r="4.5" fill="#38bdf8"/>
            <circle cx="142" cy="60" r="4" fill="#fde047"/>
            <circle cx="164" cy="54" r="4" fill="#34d399"/>
          </g>
          <circle cx="38" cy="26" r="2.5" fill="#e0f2fe"/>
          <circle cx="204" cy="30" r="3" fill="#6ee7b7"/>
          <circle cx="192" cy="76" r="2" fill="#fef08a"/>
        </svg>`;
      }
      if (eventId === 'phoenix_feather') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <g class="sup-float">
            <path d="M120 74 C76 20 34 26 18 58 C46 58 62 72 48 92 C78 86 98 92 110 108 Z" fill="#ea580c" stroke="#fde047" stroke-width="2"/>
            <path d="M120 74 C164 20 206 26 222 58 C194 58 178 72 192 92 C162 86 142 92 130 108 Z" fill="#dc2626" stroke="#fde047" stroke-width="2"/>
            <path d="M120 28 C104 54 102 88 120 132 C138 88 136 54 120 28 Z" fill="#f97316" stroke="#fef08a" stroke-width="2.5"/>
            <path d="M120 44 C112 64 112 88 120 116 C128 88 128 64 120 44 Z" fill="#fde047"/>
            <circle cx="120" cy="34" r="10" fill="#facc15" stroke="#fff" stroke-width="1.5"/>
            <polygon points="116,33 120,38 124,33" fill="#b91c1c"/>
            <path d="M108 128 L120 152 L132 128" fill="#fb923c" stroke="#fef08a" stroke-width="2"/>
          </g>
        </svg>`;
      }
      if (eventId === 'aegis_meteor') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <path d="M210 14 L132 76 L154 96 L224 28 Z" fill="rgba(129,140,248,0.45)"/>
          <path d="M196 10 L118 72 L134 86 L208 20 Z" fill="rgba(56,189,248,0.65)"/>
          <g class="sup-float">
            <polygon points="120,42 154,58 150,104 120,136 90,104 86,58" fill="#312e81" stroke="#a5b4fc" stroke-width="3.5"/>
            <polygon points="120,54 142,66 139,98 120,120 101,98 98,66" fill="#4f46e5" stroke="#38bdf8" stroke-width="2"/>
            <polygon points="120,66 125,82 140,86 125,90 120,106 115,90 100,86 115,82" fill="#fef08a"/>
          </g>
          <circle cx="52" cy="46" r="3" fill="#c7d2fe"/>
          <circle cx="68" cy="116" r="3.5" fill="#38bdf8"/>
          <circle cx="184" cy="118" r="3" fill="#fde047"/>
        </svg>`;
      }
      if (eventId === 'time_rift') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <g class="sup-float">
            <ellipse cx="120" cy="82" rx="64" ry="56" fill="rgba(56,189,248,0.18)" stroke="#38bdf8" stroke-width="3" stroke-dasharray="10 6"/>
            <ellipse cx="120" cy="82" rx="46" ry="40" fill="rgba(99,102,241,0.28)" stroke="#a855f7" stroke-width="3"/>
            <ellipse cx="120" cy="82" rx="28" ry="24" fill="#0f172a" stroke="#fef08a" stroke-width="2.5"/>
            <line x1="120" y1="82" x2="120" y2="64" stroke="#fef08a" stroke-width="3.5" stroke-linecap="round"/>
            <line x1="120" y1="82" x2="134" y2="88" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
            <circle cx="120" cy="82" r="4" fill="#fff"/>
          </g>
          <circle cx="48" cy="42" r="3.5" fill="#38bdf8"/>
          <circle cx="194" cy="116" r="3.5" fill="#c084fc"/>
        </svg>`;
      }
      if (eventId === 'pooped_pants') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <!-- Cozy Village Cottage on the right -->
          <g transform="translate(154,68)">
            <polygon points="32,8 4,34 60,34" fill="#b91c1c" stroke="#fef08a" stroke-width="2"/>
            <rect x="10" y="34" width="44" height="36" rx="3" fill="#fef3c7" stroke="#92400e" stroke-width="2"/>
            <rect x="25" y="48" width="14" height="22" rx="2" fill="#78350f"/>
            <!-- Glowing Fresh Underwear floating above Village! -->
            <g class="sup-float">
              <ellipse cx="32" cy="-16" rx="26" ry="18" fill="rgba(254,240,138,0.28)"/>
              <path d="M14,-24 L50,-24 L47,-8 L37,-8 L32,-14 L27,-8 L17,-8 Z" fill="#ffffff" stroke="#38bdf8" stroke-width="2.2"/>
              <line x1="14" y1="-20" x2="50" y2="-20" stroke="#ef4444" stroke-width="2.5"/>
              <circle cx="24" cy="-14" r="2.2" fill="#ef4444"/>
              <circle cx="40" cy="-14" r="2.2" fill="#ef4444"/>
            </g>
          </g>
          <!-- Dashed arrow pointing soldier toward fresh undies -->
          <path d="M112 96 Q134 86 150 94" fill="none" stroke="#fde047" stroke-width="2.5" stroke-dasharray="5 4"/>
          <polygon points="154,95 146,89 147,99" fill="#fde047"/>
          <!-- Embarrassed Blushing Soldier + Stink Clouds -->
          <g transform="translate(30,28)">
            <!-- Rising Green Stink Waves -->
            <path class="sup-float" d="M22,52 Q14,38 22,26 Q30,14 22,4" fill="none" stroke="#84cc16" stroke-width="3" stroke-linecap="round"/>
            <path class="sup-float" d="M40,46 Q32,32 40,20 Q48,8 40,0" fill="none" stroke="#a3e635" stroke-width="2.6" stroke-linecap="round"/>
            <!-- Little Cartoon Poop Cloud Behind -->
            <g transform="translate(8,82)">
              <ellipse cx="18" cy="24" rx="18" ry="9" fill="#713f12" stroke="#422006" stroke-width="1.8"/>
              <ellipse cx="18" cy="15" rx="13" ry="8" fill="#854d0e" stroke="#422006" stroke-width="1.8"/>
              <path d="M11,10 Q18,-2 25,10 Z" fill="#a16207" stroke="#422006" stroke-width="1.6"/>
            </g>
            <!-- Soldier Head & Blushing Cheeks -->
            <circle cx="52" cy="48" r="18" fill="#fde68a" stroke="#78350f" stroke-width="2"/>
            <path d="M34,44 Q52,24 70,44 Z" fill="#64748b" stroke="#cbd5e1" stroke-width="2"/>
            <circle cx="46" cy="48" r="2.6" fill="#0f172a"/>
            <circle cx="58" cy="48" r="2.6" fill="#0f172a"/>
            <ellipse cx="41" cy="53" rx="4.5" ry="2.6" fill="#f87171"/>
            <ellipse cx="63" cy="53" rx="4.5" ry="2.6" fill="#f87171"/>
            <path d="M46,58 Q52,53 58,58" fill="none" stroke="#7f1d1d" stroke-width="2.2" stroke-linecap="round"/>
            <!-- Sweat Drop -->
            <path d="M72,38 Q77,46 72,50 Q67,46 72,38 Z" fill="#38bdf8"/>
            <!-- Awkward Waddling Armor Body -->
            <rect x="38" y="67" width="28" height="32" rx="7" fill="#475569" stroke="#cbd5e1" stroke-width="2"/>
            <line x1="45" y1="99" x2="41" y2="116" stroke="#1e293b" stroke-width="6" stroke-linecap="round"/>
            <line x1="59" y1="99" x2="63" y2="116" stroke="#1e293b" stroke-width="6" stroke-linecap="round"/>
          </g>
        </svg>`;
      }
      if (eventId === 'famine') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <!-- Blazing Dry Sun -->
          <circle class="sup-beam" cx="186" cy="36" r="24" fill="#f97316" opacity="0.35"/>
          <circle cx="186" cy="36" r="16" fill="#facc15" stroke="#ea580c" stroke-width="2.5"/>
          <!-- Parched Cracked Earth -->
          <path d="M10 124 Q120 112 230 124 L230 160 L10 160 Z" fill="#78350f"/>
          <path d="M40 132 L68 144 L56 156 M140 128 L162 142 L188 138 M96 140 L118 152" stroke="#451a03" stroke-width="2.2" fill="none"/>
          <!-- Wilted Drooping Wheat Stalks -->
          <g class="sup-sway">
            <path d="M58 124 Q52 84 82 70" fill="none" stroke="#d97706" stroke-width="3.5" stroke-linecap="round"/>
            <ellipse cx="86" cy="72" rx="7" ry="3.5" transform="rotate(24 86 72)" fill="#b45309"/>
            <ellipse cx="78" cy="78" rx="6" ry="3" transform="rotate(35 78 78)" fill="#92400e"/>
          </g>
          <g class="sup-sway">
            <path d="M182 124 Q188 86 158 76" fill="none" stroke="#d97706" stroke-width="3.2" stroke-linecap="round"/>
            <ellipse cx="154" cy="79" rx="6.5" ry="3.2" transform="rotate(-25 154 79)" fill="#b45309"/>
          </g>
          <!-- Empty Wooden Ration Bowl -->
          <g class="sup-float" transform="translate(84,82)">
            <path d="M8 28 Q36 56 64 28 Z" fill="#92400e" stroke="#f59e0b" stroke-width="2.5"/>
            <ellipse cx="36" cy="28" rx="28" ry="8" fill="#451a03" stroke="#f59e0b" stroke-width="2"/>
            <text x="36" y="14" text-anchor="middle" font-size="13" font-weight="900" fill="#fde68a">EMPTY!</text>
          </g>
        </svg>`;
      }
      if (eventId === 'unit_rebellion') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <!-- Bright Tropical Sun -->
          <circle class="sup-beam" cx="44" cy="34" r="24" fill="#fef08a" opacity="0.45"/>
          <circle cx="44" cy="34" r="15" fill="#fde047" stroke="#f59e0b" stroke-width="2"/>
          <!-- Sparkling Turquoise Ocean -->
          <rect x="0" y="84" width="240" height="36" fill="#0ea5e9"/>
          <path d="M8 94 Q28 88 48 94 T88 94 T128 94 T168 94 T208 94" fill="none" stroke="#bae6fd" stroke-width="2.5"/>
          <path d="M22 106 Q42 100 62 106 T102 106 T142 106 T182 106 T222 106" fill="none" stroke="#e0f2fe" stroke-width="2"/>
          <!-- Golden Hawaii Sandy Beach -->
          <path d="M0 114 Q120 102 240 116 L240 165 L0 165 Z" fill="#fde68a"/>
          <!-- Swaying Palm Tree (Left) -->
          <g class="sup-sway">
            <path d="M36 134 Q24 94 42 54" fill="none" stroke="#92400e" stroke-width="8" stroke-linecap="round"/>
            <path d="M42 54 Q14 40 6 58 Q24 54 42 54 Z" fill="#16a34a"/>
            <path d="M42 54 Q26 24 44 16 Q46 36 42 54 Z" fill="#22c55e"/>
            <path d="M42 54 Q66 32 82 46 Q62 50 42 54 Z" fill="#15803d"/>
            <path d="M42 54 Q66 54 78 68 Q58 62 42 54 Z" fill="#22c55e"/>
            <circle cx="38" cy="58" r="4" fill="#78350f"/>
            <circle cx="46" cy="59" r="4" fill="#78350f"/>
          </g>
          <!-- Relaxing Soldier in Beach Lounge Chair with Sunglasses & Coconut Drink! -->
          <g class="sup-float" transform="translate(80,82)">
            <!-- Beach Chair -->
            <line x1="6" y1="36" x2="66" y2="52" stroke="#dc2626" stroke-width="6" stroke-linecap="round"/>
            <line x1="16" y1="42" x2="10" y2="58" stroke="#78350f" stroke-width="3"/>
            <line x1="54" y1="50" x2="58" y2="58" stroke="#78350f" stroke-width="3"/>
            <!-- Lounging Soldier -->
            <circle cx="20" cy="24" r="11" fill="#fed7aa" stroke="#9a3412" stroke-width="1.6"/>
            <!-- Cool Sunglasses -->
            <rect x="12" y="20" width="7" height="4.5" rx="1.5" fill="#0f172a"/>
            <rect x="21" y="20" width="7" height="4.5" rx="1.5" fill="#0f172a"/>
            <line x1="19" y1="22" x2="21" y2="22" stroke="#0f172a" stroke-width="1.5"/>
            <path d="M16 29 Q20 33 24 29" fill="none" stroke="#7c2d12" stroke-width="1.6" stroke-linecap="round"/>
            <!-- Hawaiian Flower Shirt -->
            <path d="M26 32 L54 42 L48 50 L20 40 Z" fill="#ec4899" stroke="#fbcfe8" stroke-width="1.4"/>
            <circle cx="34" cy="39" r="2.2" fill="#fde047"/>
            <circle cx="44" cy="43" r="2.2" fill="#38bdf8"/>
            <!-- Coconut Umbrella Drink -->
            <circle cx="44" cy="26" r="6" fill="#78350f"/>
            <line x1="46" y1="21" x2="50" y2="11" stroke="#fef08a" stroke-width="1.8"/>
            <path d="M43 13 Q50 5 57 13 Z" fill="#f43f5e"/>
          </g>
          <!-- Tossed Helmet in Sand -->
          <path d="M60 148 Q70 134 80 148 Z" fill="#64748b" stroke="#cbd5e1" stroke-width="1.8"/>
          <!-- Wooden "HAWAII" Beach Signpost (Right) -->
          <g transform="translate(174,76)">
            <rect x="22" y="16" width="6" height="58" fill="#78350f"/>
            <rect x="0" y="18" width="54" height="22" rx="4" fill="#b45309" stroke="#fde68a" stroke-width="2"/>
            <text x="27" y="33" text-anchor="middle" font-size="11" font-weight="900" fill="#fef9c3">HAWAII</text>
            <!-- Pink Hibiscus Flower -->
            <circle cx="50" cy="18" r="6" fill="#f43f5e"/>
            <circle cx="50" cy="18" r="2.2" fill="#fde047"/>
          </g>
        </svg>`;
      }
      if (eventId === 'plague') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <!-- Swirling Green Miasma Clouds -->
          <g class="sup-beam">
            <ellipse cx="78" cy="116" rx="46" ry="22" fill="rgba(132,204,22,0.28)"/>
            <ellipse cx="164" cy="112" rx="48" ry="24" fill="rgba(74,222,128,0.24)"/>
            <ellipse cx="120" cy="96" rx="64" ry="30" fill="rgba(101,163,13,0.30)"/>
          </g>
          <!-- Spooky Plague Doctor Mask / Bio Flask -->
          <g class="sup-float">
            <!-- Wide Brim Hat -->
            <ellipse cx="120" cy="48" rx="46" ry="10" fill="#1e293b" stroke="#84cc16" stroke-width="2"/>
            <path d="M94 46 L102 22 L138 22 L146 46 Z" fill="#0f172a" stroke="#65a30d" stroke-width="2"/>
            <!-- Mask & Long Beak -->
            <path d="M98 52 Q120 46 142 52 L138 96 Q120 112 102 96 Z" fill="#334155" stroke="#a3e635" stroke-width="2"/>
            <path d="M114 74 L120 118 L128 74 Z" fill="#e2e8f0" stroke="#65a30d" stroke-width="2"/>
            <!-- Glowing Toxic Goggles -->
            <circle cx="109" cy="68" r="7.5" fill="#0f172a" stroke="#a3e635" stroke-width="2.2"/>
            <circle cx="109" cy="68" r="4" fill="#bef264"/>
            <circle cx="131" cy="68" r="7.5" fill="#0f172a" stroke="#a3e635" stroke-width="2.2"/>
            <circle cx="131" cy="68" r="4" fill="#bef264"/>
          </g>
          <!-- Floating Toxic Spores -->
          <circle cx="48" cy="62" r="5" fill="#84cc16"/>
          <circle cx="192" cy="54" r="6" fill="#a3e635"/>
          <circle cx="62" cy="134" r="4" fill="#bef264"/>
          <circle cx="180" cy="130" r="4.5" fill="#84cc16"/>
          <text x="120" y="148" text-anchor="middle" font-size="14" font-weight="900" fill="#bef264">-10 HP PESTILENCE!</text>
        </svg>`;
      }
      if (eventId === 'got_drunk') {
        return `<svg viewBox="0 0 240 165" width="236" height="162">
          <!-- Spinning Cartoon Dizzy Stars -->
          <g class="sup-float">
            <ellipse cx="120" cy="36" rx="58" ry="14" fill="none" stroke="#fde047" stroke-width="2" stroke-dasharray="6 5"/>
            <text x="64" y="42" font-size="16" fill="#fde047">★</text>
            <text x="166" y="42" font-size="16" fill="#fb923c">★</text>
            <text x="116" y="25" font-size="14" fill="#38bdf8">✦</text>
          </g>
          <!-- Clinking Foaming Mead Mugs -->
          <g class="sup-sway" transform="translate(54,54)">
            <!-- Left Mug -->
            <g transform="rotate(-14 34 46)">
              <rect x="14" y="22" width="38" height="48" rx="6" fill="#d97706" stroke="#fef08a" stroke-width="2.5"/>
              <path d="M14 32 Q0 32 0 46 Q0 60 14 60" fill="none" stroke="#b45309" stroke-width="5"/>
              <circle cx="22" cy="18" r="10" fill="#fffbeb"/>
              <circle cx="34" cy="14" r="11" fill="#ffffff"/>
              <circle cx="46" cy="19" r="9" fill="#fffbeb"/>
            </g>
            <!-- Right Mug -->
            <g transform="translate(66,0) rotate(14 34 46)">
              <rect x="14" y="22" width="38" height="48" rx="6" fill="#f59e0b" stroke="#fef08a" stroke-width="2.5"/>
              <path d="M52 32 Q66 32 66 46 Q66 60 52 60" fill="none" stroke="#b45309" stroke-width="5"/>
              <circle cx="20" cy="19" r="9" fill="#fffbeb"/>
              <circle cx="32" cy="14" r="11" fill="#ffffff"/>
              <circle cx="44" cy="18" r="10" fill="#fffbeb"/>
            </g>
          </g>
          <!-- Floating Hiccup Bubbles -->
          <circle cx="42" cy="84" r="5" fill="rgba(254,240,138,0.6)"/>
          <circle cx="198" cy="78" r="6" fill="rgba(254,240,138,0.6)"/>
          <text x="120" y="150" text-anchor="middle" font-size="14" font-weight="900" fill="#fde68a">*HIC!* TURN LOST!</text>
        </svg>`;
      }
      // Fae Rainbow Charm
      return `<svg viewBox="0 0 240 165" width="236" height="162">
        <path d="M36 132 A84 84 0 0 1 204 132" fill="none" stroke="#ef4444" stroke-width="8"/>
        <path d="M44 132 A76 76 0 0 1 196 132" fill="none" stroke="#f59e0b" stroke-width="8"/>
        <path d="M52 132 A68 68 0 0 1 188 132" fill="none" stroke="#facc15" stroke-width="8"/>
        <path d="M60 132 A60 60 0 0 1 180 132" fill="none" stroke="#22c55e" stroke-width="8"/>
        <path d="M68 132 A52 52 0 0 1 172 132" fill="none" stroke="#38bdf8" stroke-width="8"/>
        <path d="M76 132 A44 44 0 0 1 164 132" fill="none" stroke="#a855f7" stroke-width="8"/>
        <g class="sup-float">
          <ellipse cx="120" cy="134" rx="28" ry="18" fill="#1e293b" stroke="#facc15" stroke-width="2.5"/>
          <circle cx="110" cy="118" r="7" fill="#facc15" stroke="#b45309" stroke-width="1.5"/>
          <circle cx="122" cy="115" r="7.5" fill="#fde047" stroke="#b45309" stroke-width="1.5"/>
          <circle cx="132" cy="119" r="6.5" fill="#facc15" stroke="#b45309" stroke-width="1.5"/>
        </g>
        <circle cx="120" cy="40" r="4" fill="#fef08a"/>
        <circle cx="88" cy="52" r="3" fill="#f472b6"/>
        <circle cx="154" cy="52" r="3" fill="#38bdf8"/>
      </svg>`;
    },

    checkPendingSupernatural() {
      if (!this.state || this.state.winnerId || this.recap.active || this.ui.passCurtainFor || this.supernaturalActive) return false;
      if (!this.state.pendingSupernatural || this.state.pendingSupernatural.length === 0) return false;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!curr || curr.isBot) return false;
      if (this.isOnlineMatch && this.onlineMyPlayerId && curr.id !== this.onlineMyPlayerId) return false;

      const ev = this.state.pendingSupernatural.find((e) => e.playerId === curr.id);
      if (!ev) return false;
      this.openSupernaturalModal(ev);
      return true;
    },

    closeSupernaturalModal() {
      if (!this.supernaturalActive) return;
      this.supernaturalActive = false;
      document.getElementById('supernatural-modal').classList.add('hidden');
      const ev = this._activeSupernatural;
      this._activeSupernatural = null;
      if (ev && this.state) {
        ENGINE.consumeSupernaturalEvent(this.state, ev.id);
        const affectedUnit = ENGINE.getUnit(this.state, ev.unitId);
        if (affectedUnit && affectedUnit.hp > 0) {
          this.renderer.centerOnTile(affectedUnit.x, affectedUnit.y, true);
          this.selectUnit(affectedUnit);
        } else {
          this.clearSelection();
          this.renderer.centerOnTile(ev.x, ev.y, true);
        }
        this.afterPlayerAction();
        if (!this.state.winnerId) {
          this.checkPendingEncounters();
        }
      }
    },

    renderSupernaturalArt(ev, fac) {
      const fid = (ev && ev.factionId) || 'denmark';
      const eid = (ev && ev.eventId) || 'excalibur';
      const facObj = fac || DATA.FACTIONS[fid] || DATA.FACTIONS.denmark;

      // Bespoke faction × event hyper-realistic paintings in public/assets/events/
      const BESPOKE_EVENT_ART = {
        excalibur_denmark: 'assets/events/excalibur_denmark.jpg',
        excalibur_romans: 'assets/events/excalibur_romans.jpg',
        excalibur_greeks: 'assets/events/excalibur_greeks.jpg',
        excalibur_saxons: 'assets/events/excalibur_saxons.jpg',
        excalibur_druids: 'assets/events/excalibur_druids.jpg',
        excalibur_puebloans: 'assets/events/excalibur_puebloans.jpg',
        pooped_pants_denmark: 'assets/events/pooped_denmark.jpg',
        pooped_pants_romans: 'assets/events/pooped_romans.jpg',
        pooped_pants_greeks: 'assets/events/pooped_greeks.jpg',
        pooped_pants_saxons: 'assets/events/pooped_saxons.jpg',
        pooped_pants_druids: 'assets/events/pooped_druids.jpg',
        pooped_pants_puebloans: 'assets/events/pooped_puebloans.jpg',
        unit_rebellion_denmark: 'assets/events/rebellion_denmark.jpg',
        unit_rebellion_romans: 'assets/events/rebellion_romans.jpg',
        unit_rebellion_greeks: 'assets/events/rebellion_greeks.jpg',
        unit_rebellion_saxons: 'assets/events/rebellion_saxons.jpg',
        unit_rebellion_druids: 'assets/events/rebellion_druids.jpg',
        unit_rebellion_puebloans: 'assets/events/rebellion_puebloans.jpg',
        got_drunk_denmark: 'assets/events/drunk_denmark.jpg',
        got_drunk_romans: 'assets/events/drunk_romans.jpg',
        got_drunk_greeks: 'assets/events/drunk_greeks.jpg',
        got_drunk_saxons: 'assets/events/drunk_saxons.jpg',
        got_drunk_druids: 'assets/events/drunk_druids.jpg',
        got_drunk_puebloans: 'assets/events/drunk_puebloans.jpg',
      };

      // Universal hyper-realistic event paintings (not tied to a specific faction)
      const UNIVERSAL_EVENT_ART = {
        alien_tech: 'assets/events/alien_tech.jpg',
        phoenix_feather: 'assets/events/phoenix_feather.jpg',
        fae_relic: 'assets/events/fae_relic.jpg',
        aegis_meteor: 'assets/events/starfall_meteor.jpg',
        time_rift: 'assets/events/chrono_portal.jpg',
        famine: 'assets/events/famine.jpg',
        plague: 'assets/events/plague.jpg',
      };

      const bespokeKey = `${eid}_${fid}`;
      const directSrc = BESPOKE_EVENT_ART[bespokeKey] || UNIVERSAL_EVENT_ART[eid];
      const imgSrc = directSrc || this.getFactionArtPath(fid);
      const isComposite = !directSrc;

      return `
        <div class="popup-art-frame sup-art-frame${isComposite ? ` sup-composite ev-${eid}` : ''}">
          <img class="popup-hero-img" src="${imgSrc}" alt="${this.escapeHtml(ev.name || 'Event')} — ${this.escapeHtml(facObj.name)}" />
          ${isComposite ? '<div class="sup-art-overlay"></div>' : ''}
          <div class="popup-art-vignette"></div>
          <span class="sup-art-faction-ribbon">${facObj.emblem} ${this.escapeHtml(facObj.name)}</span>
          <span class="sup-art-badge-pill">${ev.icon || '✨'} ${this.escapeHtml(ev.shortName || ev.name || 'Event')}</span>
        </div>
      `;
    },

    openSupernaturalModal(ev) {
      this.supernaturalActive = true;
      this._activeSupernatural = ev;
      const modal = document.getElementById('supernatural-modal');
      const stage = document.getElementById('sup-stage');
      const badge = document.getElementById('sup-badge');
      const scene = document.getElementById('sup-scene');
      const title = document.getElementById('sup-title');
      const flavor = document.getElementById('sup-flavor');
      const recipient = document.getElementById('sup-recipient');
      const buffPill = document.getElementById('sup-buff-pill');
      const contBtn = document.getElementById('btn-sup-continue');

      const fac = DATA.FACTIONS[ev.factionId] || DATA.FACTIONS.denmark;
      const cls = DATA.CLASSES[ev.classId] || DATA.CLASSES.vanguard;
      const isNeg = Boolean(ev.isNegative);
      this.renderer.centerOnTile(ev.x, ev.y, true);

      stage.className = `sup-stage ${ev.theme || 'theme-excalibur'}`;
      badge.textContent = `${isNeg ? '⚠️' : '✨'} ${ev.badge || 'SUPERNATURAL EVENT'}`;
      scene.innerHTML = this.renderSupernaturalArt(ev, fac);
      title.textContent = `${ev.icon} ${ev.name}`;
      flavor.textContent = ev.flavor;
      const roleLabel = ev.eventId === 'unit_rebellion'
        ? 'AWOL Platoon'
        : isNeg
        ? 'Afflicted Platoon'
        : 'Blessed Platoon';
      recipient.innerHTML = `${roleLabel}: ${fac.emblem} <strong>${this.escapeHtml(ev.unitName)}</strong> (${cls.name})`;
      buffPill.className = `sup-buff-pill${isNeg ? ' is-negative' : ''}`;
      buffPill.textContent = `${isNeg ? '⚠️' : '✨'} ${ev.shortName}: ${ev.buffSummary}`;
      contBtn.textContent = ev.eventId === 'unit_rebellion'
        ? '🌺 Aloha, Traitors! Continue'
        : isNeg
        ? '😬 Oh No! Continue'
        : '✨ Claim Blessing!';

      contBtn.onclick = () => this.closeSupernaturalModal();
      const openedAt = performance.now();
      modal.onclick = (e) => {
        if (e.target === modal && performance.now() - openedAt > 250) this.closeSupernaturalModal();
      };
      modal.classList.remove('hidden');
    },

    // ======================== MOUNTAIN GOLD CAVE MODALS (OVERVIEW, ENTRY & D6 ROLL) ========================
    renderCaveMinersHtml(x, y) {
      const miners = ENGINE.getUnitsInCave ? ENGINE.getUnitsInCave(this.state, x, y) : [];
      if (miners.length === 0) return '';
      const viewerId = this.ui.viewerPlayerId;
      const items = miners.map((u) => {
        const owner = ENGINE.getPlayer(this.state, u.ownerId);
        const fac = owner ? DATA.FACTIONS[owner.factionId] : null;
        const left = u.caveMining ? u.caveMining.turnsLeft : 0;
        const label = u.ownerId === viewerId
          ? `${fac ? fac.emblem : '⛏️'} <strong>${this.escapeHtml(u.name)}</strong> (${left} turn${left === 1 ? '' : 's'} left)`
          : `${fac ? fac.emblem : '⛏️'} ${this.escapeHtml(owner ? owner.name : 'Rival')} miner (${left}t left)`;
        return `<div>• ${label}</div>`;
      }).join('');
      return `<strong>⛏️ Currently Mining Inside (${miners.length}):</strong>${items}`;
    },

    openCaveOverviewModal(tx, ty) {
      const modal = document.getElementById('cave-modal');
      if (!modal) return;
      const badge = document.getElementById('cave-badge');
      const title = document.getElementById('cave-title');
      const sub = document.getElementById('cave-sub');
      const overviewBox = document.getElementById('cave-overview-box');
      const minersBox = document.getElementById('cave-miners-box');
      const entryZone = document.getElementById('cave-entry-zone');
      const rollZone = document.getElementById('cave-roll-zone');
      const resultBox = document.getElementById('cave-result');
      const cancelBtn = document.getElementById('btn-cave-cancel');
      const startBtn = document.getElementById('btn-cave-start');
      const contBtn = document.getElementById('btn-cave-continue');

      this.renderer.centerOnTile(tx, ty, true);
      badge.textContent = '⛏️ MOUNTAIN GOLD CAVE';
      title.textContent = 'Gold Cave Overview';
      sub.textContent = 'March any platoon onto this cave entrance to mine for Gold!';
      overviewBox.classList.remove('hidden');

      const minersHtml = this.renderCaveMinersHtml(tx, ty);
      if (minersHtml) {
        minersBox.innerHTML = minersHtml;
        minersBox.classList.remove('hidden');
      } else {
        minersBox.classList.add('hidden');
      }

      entryZone.classList.add('hidden');
      rollZone.classList.add('hidden');
      resultBox.classList.add('hidden');
      cancelBtn.classList.add('hidden');
      startBtn.classList.add('hidden');
      contBtn.textContent = 'Got It';
      contBtn.classList.remove('hidden');
      contBtn.onclick = () => modal.classList.add('hidden');
      modal.classList.remove('hidden');
    },

    openCaveEntryModal(unit, onDone) {
      const modal = document.getElementById('cave-modal');
      if (!modal || !unit || !ENGINE.canEnterCave(this.state, unit)) {
        if (onDone) onDone();
        return;
      }
      const badge = document.getElementById('cave-badge');
      const title = document.getElementById('cave-title');
      const sub = document.getElementById('cave-sub');
      const overviewBox = document.getElementById('cave-overview-box');
      const minersBox = document.getElementById('cave-miners-box');
      const entryZone = document.getElementById('cave-entry-zone');
      const unitBanner = document.getElementById('cave-unit-banner');
      const turnsGrid = document.getElementById('cave-turns-grid');
      const rollZone = document.getElementById('cave-roll-zone');
      const resultBox = document.getElementById('cave-result');
      const cancelBtn = document.getElementById('btn-cave-cancel');
      const startBtn = document.getElementById('btn-cave-start');
      const contBtn = document.getElementById('btn-cave-continue');

      const owner = ENGINE.getPlayer(this.state, unit.ownerId);
      const fac = DATA.FACTIONS[owner.factionId];
      const cls = DATA.CLASSES[unit.classId];

      this.renderer.centerOnTile(unit.x, unit.y, true);
      badge.textContent = '⛏️ MOUNTAIN GOLD CAVE';
      title.textContent = 'Enter the Gold Cave?';
      sub.textContent = 'Rich gold veins glint inside the mountain tunnel!';
      overviewBox.classList.remove('hidden');

      const minersHtml = this.renderCaveMinersHtml(unit.x, unit.y);
      if (minersHtml) {
        minersBox.innerHTML = minersHtml;
        minersBox.classList.remove('hidden');
      } else {
        minersBox.classList.add('hidden');
      }

      unitBanner.innerHTML = `${fac.emblem} <strong>${this.escapeHtml(unit.name)}</strong> (${cls.name}) at Cave Entrance`;

      let selectedTurns = 3;
      const renderTurnPills = () => {
        turnsGrid.innerHTML = [1, 2, 3, 4, 5, 6].map((n) => `
          <button type="button" class="cave-turn-pill ${n === selectedTurns ? 'selected' : ''}" data-turns="${n}">
            <strong>${n} Turn${n === 1 ? '' : 's'}</strong>
            <small>${n === 1 ? '1 D6 roll' : `${n} D6 · 15% +5g`}</small>
          </button>
        `).join('');
        turnsGrid.querySelectorAll('.cave-turn-pill').forEach((btn) => {
          btn.onclick = () => {
            selectedTurns = +btn.dataset.turns;
            renderTurnPills();
            startBtn.textContent = `⛏️ Mine for ${selectedTurns} Turn${selectedTurns === 1 ? '' : 's'}`;
          };
        });
      };
      renderTurnPills();

      entryZone.classList.remove('hidden');
      rollZone.classList.add('hidden');
      resultBox.classList.add('hidden');
      contBtn.classList.add('hidden');
      cancelBtn.textContent = 'Stay Outside';
      cancelBtn.classList.remove('hidden');
      startBtn.textContent = `⛏️ Mine for ${selectedTurns} Turns`;
      startBtn.classList.remove('hidden');

      cancelBtn.onclick = () => {
        modal.classList.add('hidden');
        if (onDone) onDone();
      };

      startBtn.onclick = async () => {
        const res = ENGINE.enterCave(this.state, unit.id, selectedTurns);
        if (!res.ok) {
          this.playSfx('error');
          this.showToast(res.error, 'error');
          return;
        }
        this.playSfx('cave_enter');
        this.clearSelection();
        this.updateAllHUD();
        if (res.rollJob) {
          this.openCaveRollModal(res.rollJob, onDone);
        } else {
          modal.classList.add('hidden');
          if (onDone) onDone();
        }
      };

      modal.classList.remove('hidden');
    },

    checkPendingCaveRolls() {
      if (!this.state || this.state.winnerId || this.recap.active || this.ui.passCurtainFor) return false;
      if (!this.state.pendingCaveRolls || this.state.pendingCaveRolls.length === 0) return false;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!curr || curr.isBot) return false;
      if (this.isOnlineMatch && this.onlineMyPlayerId && curr.id !== this.onlineMyPlayerId) return false;

      const job = this.state.pendingCaveRolls.find((r) => r.playerId === curr.id);
      if (!job) return false;
      this.openCaveRollModal(job, () => {
        if (this.state && !this.state.winnerId) {
          this.checkPendingEncounters();
        }
      });
      return true;
    },

    openCaveRollModal(job, onDone) {
      const modal = document.getElementById('cave-modal');
      if (!modal || !job) {
        if (onDone) onDone();
        return;
      }
      const badge = document.getElementById('cave-badge');
      const title = document.getElementById('cave-title');
      const sub = document.getElementById('cave-sub');
      const overviewBox = document.getElementById('cave-overview-box');
      const minersBox = document.getElementById('cave-miners-box');
      const entryZone = document.getElementById('cave-entry-zone');
      const rollZone = document.getElementById('cave-roll-zone');
      const rollUnit = document.getElementById('cave-roll-unit');
      const rollBtn = document.getElementById('btn-roll-d6');
      const d6Num = document.getElementById('d6-number');
      const prompt = document.getElementById('cave-roll-prompt');
      const resultBox = document.getElementById('cave-result');
      const cancelBtn = document.getElementById('btn-cave-cancel');
      const startBtn = document.getElementById('btn-cave-start');
      const contBtn = document.getElementById('btn-cave-continue');

      const fac = DATA.FACTIONS[job.factionId] || DATA.FACTIONS.denmark;
      const cls = DATA.CLASSES[job.classId] || DATA.CLASSES.vanguard;

      this.renderer.centerOnTile(job.x, job.y, true);
      badge.textContent = job.isFinalTurn
        ? `⛏️ FINAL MINING SHIFT (${job.turnNumber}/${job.totalTurns})`
        : `🔒 LOCKED IN GOLD CAVE · TURN ${job.turnNumber} OF ${job.totalTurns}`;
      title.textContent = 'Roll D6 for Gold!';
      sub.textContent = job.isFinalTurn
        ? (job.totalTurns >= 2
          ? 'Final turn in the mine — emerging after this roll (15% chance for +5g "Gold prices are up!" bonus)!'
          : 'Mining shift complete after this roll!')
        : `Locked underground for ${job.totalTurns - job.turnNumber} more turn${job.totalTurns - job.turnNumber === 1 ? '' : 's'} after this roll.`;

      overviewBox.classList.add('hidden');
      minersBox.classList.add('hidden');
      entryZone.classList.add('hidden');
      rollZone.classList.remove('hidden');
      resultBox.className = 'encounter-result hidden';
      cancelBtn.classList.add('hidden');
      startBtn.classList.add('hidden');
      contBtn.classList.add('hidden');

      rollUnit.innerHTML = `${fac.emblem} <strong>${this.escapeHtml(job.unitName)}</strong> (${cls.name}) · Shift ${job.turnNumber}/${job.totalTurns}`;
      rollBtn.disabled = false;
      rollBtn.classList.remove('rolling');
      d6Num.textContent = 'D6';
      prompt.textContent = 'Click the D6 die to roll for mined Gold (1–6g)!';

      rollBtn.onclick = () => {
        rollBtn.disabled = true;
        rollBtn.classList.add('rolling');
        prompt.textContent = 'Swinging pickaxes...';
        this.playSfx('dice');

        const res = ENGINE.resolveCaveRoll(this.state, job.id);
        let ticks = 0;
        const ticker = setInterval(() => {
          ticks++;
          d6Num.textContent = String(Math.floor(Math.random() * 6) + 1);
          if (ticks >= 12) {
            clearInterval(ticker);
            rollBtn.classList.remove('rolling');
            d6Num.textContent = String(res.roll);

            if (res.priceBonus > 0) {
              this.playSfx('gold_bonus');
              resultBox.className = 'encounter-result crit';
              resultBox.innerHTML = `📈 <strong>GOLD PRICES ARE UP! (+${res.priceBonus} BONUS GOLD!)</strong><br/>Mined <strong>+${res.roll}g</strong> (D6) + <strong>+${res.priceBonus}g</strong> market surge = <strong>+${res.totalGoldThisRoll} Gold</strong>! ${this.escapeHtml(job.unitName)} emerged from the cave (${res.totalGoldEarned}g earned in total)!`;
            } else if (res.exited) {
              this.playSfx('gold');
              resultBox.className = 'encounter-result win';
              resultBox.innerHTML = `⛏️ <strong>MINED +${res.roll} GOLD!</strong><br/>${this.escapeHtml(job.unitName)} finished all ${res.totalTurns} turn${res.totalTurns === 1 ? '' : 's'} (${res.totalGoldEarned}g total) and exited the Gold Cave!`;
            } else {
              this.playSfx('gold');
              resultBox.className = 'encounter-result win';
              resultBox.innerHTML = `⛏️ <strong>MINED +${res.roll} GOLD!</strong><br/>${this.escapeHtml(job.unitName)} stays locked underground for <strong>${res.totalTurns - res.turnsCompleted}</strong> more turn${res.totalTurns - res.turnsCompleted === 1 ? '' : 's'} (${res.totalGoldEarned}g so far).`;
            }
            prompt.textContent = res.exited ? 'Ready to march on your next turn!' : 'Your miners continue digging deeper...';
            contBtn.textContent = 'Continue ▶';
            contBtn.classList.remove('hidden');
            this.afterPlayerAction();
          }
        }, 55);
      };

      contBtn.onclick = () => {
        modal.classList.add('hidden');
        this.updateAllHUD();
        if (onDone) onDone();
      };

      modal.classList.remove('hidden');
    },

    hasActiveOverworldHordeAnim() {
      if (!this.renderer || !Array.isArray(this.renderer.animations)) return false;
      const now = this.renderer.time || 0;
      return this.renderer.animations.some(
        (a) => a && a.evt && a.evt.type === 'horde_raid' && (now - a.start) < (a.duration || 5.4)
      );
    },

    checkPendingHordeRaids() {
      if (!this.state || this.state.winnerId || this.recap.active || this.ui.passCurtainFor || this.hordeModalActive || this.supernaturalActive) return false;
      if (!this.state.pendingHordeRaids || this.state.pendingHordeRaids.length === 0) return false;

      if (this.renderer) {
        this.renderer.ingestEvents(this.state, false);
      }

      let targetPlayer = null;
      if (this.isOnlineMatch && this.onlineMyPlayerId) {
        targetPlayer = ENGINE.getPlayer(this.state, this.onlineMyPlayerId);
      } else {
        targetPlayer = ENGINE.getCurrentPlayer(this.state);
        if (!targetPlayer || targetPlayer.isBot || targetPlayer.eliminated) {
          targetPlayer = this.state.players.find(
            (p) => !p.isBot && !p.eliminated && this.state.pendingHordeRaids.some((r) => !(r.seenByPlayer && r.seenByPlayer[p.id]))
          ) || null;
        }
      }
      if (!targetPlayer || targetPlayer.isBot || targetPlayer.eliminated) return false;

      const raid = this.state.pendingHordeRaids.find((r) => !(r.seenByPlayer && r.seenByPlayer[targetPlayer.id]));
      if (!raid) return false;

      // Wait until the overworld horse-stampede animation finishes + 0.5s beat before opening the minigame!
      if (this.hasActiveOverworldHordeAnim() || this._hordePostAnimDelayPending) {
        if (!this._hordeAnimWaitTimer && !this._hordePostAnimDelayPending) {
          this._hordeAnimWaitTimer = setInterval(() => {
            if (!this.hasActiveOverworldHordeAnim()) {
              clearInterval(this._hordeAnimWaitTimer);
              this._hordeAnimWaitTimer = null;
              this._hordePostAnimDelayPending = true;
              setTimeout(() => {
                this._hordePostAnimDelayPending = false;
                if (this.state && !this.state.winnerId && !this.hordeModalActive) {
                  this.checkPendingHordeRaids();
                }
              }, 500);
            }
          }, 120);
        }
        return true;
      }

      this.openHordeRaidModal(raid, targetPlayer.id);
      return true;
    },

    openHordeRaidModal(raid, viewerId) {
      this.hordeModalActive = true;
      this.cleanupHordeDefense();
      this._activeHordeRaid = { raid, viewerId };
      const modal = document.getElementById('horde-raid-modal');
      if (!modal) return;
      const badge = document.getElementById('horde-badge');
      const scene = document.getElementById('horde-scene');
      const title = document.getElementById('horde-title');
      const flavor = document.getElementById('horde-flavor');
      const casualties = document.getElementById('horde-casualties');
      const defPanel = document.getElementById('horde-defense-panel');
      const defResult = document.getElementById('horde-defense-result');
      const contBtn = document.getElementById('btn-horde-continue');

      badge.textContent = `${raid.icon || '🐎'} NOMAD BLITZ RAID · TURN ${raid.turn || this.state.turn}`;
      title.textContent = `${raid.icon || '🐎'} ${raid.tribeName || 'Nomad Horde'}!`;
      flavor.textContent = `${raid.flavor || 'Fast mounted raiders swept across the battlefield!'} (${raid.riderCount || 6} swift mounted warbands charged across the map!)`;

      const artSrc = 'assets/events/horde_raid.jpg';
      scene.innerHTML = `
        <div class="popup-art-frame sup-art-frame" style="border-color: rgba(239,68,68,0.65);">
          <img class="popup-hero-img" src="${artSrc}" alt="${this.escapeHtml(raid.tribeName || 'Nomad Horde Raid')}" />
          <div class="popup-art-vignette"></div>
          <span class="sup-art-faction-ribbon" style="background:rgba(153,27,27,0.9); border-color:rgba(250,204,21,0.7);">${raid.icon || '🐎'} ${raid.riderCount || 6} Warbands</span>
          <span class="sup-art-badge-pill">⚡ 1-Turn Blitz Raid</span>
        </div>
      `;

      const renderCasualties = () => {
        const liveRaid = (this.state && Array.isArray(this.state.pendingHordeRaids) && this.state.pendingHordeRaids.find((r) => r.id === raid.id)) || raid;
        const victims = Array.isArray(liveRaid.victims) ? liveRaid.victims : [];
        if (victims.length === 0) {
          casualties.innerHTML = `<div class="horde-empty-note">🛡️ Every army escaped the horde's path unscathed this time!</div>`;
          return;
        }
        casualties.innerHTML = victims.map((v) => {
          const owner = ENGINE.getPlayer(this.state, v.ownerId);
          const fac = owner ? DATA.FACTIONS[owner.factionId] : null;
          const isMine = v.ownerId === viewerId;
          let statusHtml = '';
          if (v.pendingDefense) {
            statusHtml = `<span class="horde-victim-dmg">⚠️ INCOMING -${v.baseDamage || v.damage} HP!</span>`;
          } else if (v.killed) {
            statusHtml = `<span class="horde-victim-dmg killed">💀 -${v.damage} WIPED OUT</span>`;
          } else if (v.damage === 0 && (v.blockedDamage || 0) > 0) {
            statusHtml = `<span class="horde-victim-blocked">🛡️ FULLY BLOCKED! (${v.afterHp} HP)</span>`;
          } else {
            const blkTag = (v.blockedDamage || 0) > 0 ? `<span class="horde-victim-blocked">🛡️ -${v.blockedDamage} blk</span>` : '';
            statusHtml = `<span class="horde-victim-dmg">-${v.damage} HP (${v.afterHp} left)${blkTag}</span>`;
          }
          return `
            <div class="horde-victim-row${isMine ? ' is-mine' : ''}">
              <span>${fac ? fac.emblem : '⚔️'} <strong>${this.escapeHtml(v.name)}</strong> <small style="opacity:0.78">(${owner ? this.escapeHtml(owner.name) : 'Empire'}${isMine ? ' · YOUR UNIT' : ''})</small></span>
              ${statusHtml}
            </div>
          `;
        }).join('');
      };

      const myPending = (raid.victims || []).filter((v) => v.ownerId === viewerId && v.pendingDefense);
      defResult.classList.add('hidden');
      this._refreshHordeCasualties = renderCasualties;
      renderCasualties();

      if (myPending.length > 0 && defPanel) {
        // Extended Horde Charge Parry Minigame!
        defPanel.classList.remove('hidden');
        if (contBtn) contBtn.classList.add('hidden');
        // Hide static artwork banner while live charge arena is active
        scene.classList.add('hidden');

        const rankEl = document.getElementById('horde-rank-label');
        const tempoEl = document.getElementById('horde-tempo-label');
        const shieldPctEl = document.getElementById('horde-shield-pct');
        const shieldFill = document.getElementById('horde-shield-fill');
        const mashBtn = document.getElementById('btn-horde-mash');
        const mashCountEl = document.getElementById('horde-mash-count');
        const canvas = document.getElementById('horde-parry-canvas');

        const PARRY_X = 165;
        const PARRY_HALF_W = 64;
        const SPAWN_X = 1090;
        const BASE_SPEED = 320;
        const tribeCol = raid.color || '#b91c1c';
        const accentCol = raid.accent || '#facc15';
        const isBarbarian = raid.tribeId === 'barbarians';
        const viewerPlayer = ENGINE.getPlayer(this.state, viewerId);
        const viewerFac = viewerPlayer ? (DATA.FACTIONS[viewerPlayer.factionId] || DATA.FACTIONS.denmark) : DATA.FACTIONS.denmark;

        const makeSpec = (speed, isBossFinal = false) => {
          if (isBossFinal) return { speed, scale: 2.65, coat: '#24150e', dmg: 12, trail: '#f43f5e' };
          if (speed >= 700) return { speed, scale: 1.98, coat: '#784c2c', dmg: 8, trail: '#38bdf8' };
          if (speed >= 480) return { speed, scale: 2.18, coat: '#5a3622', dmg: 7, trail: '#fbbf24' };
          return { speed, scale: 2.25, coat: '#4e2c18', dmg: 7, trail: null };
        };

        const schedule = [
          { delay: 0.15, speed: 320, lane: 1 },
          { delay: 2.75, speed: 365, lane: 0 },
          { delay: 5.05, speed: 415, lane: 2 },
          { delay: 7.05, speed: 470, lane: 1 },
          { delay: 8.85, speed: 525, lane: 0 },
          { delay: 9.52, speed: 540, lane: 2 },
          { delay: 11.15, speed: 605, lane: 1 },
          { delay: 12.60, speed: 675, lane: 2 },
          { delay: 13.90, speed: 750, lane: 0 },
          { delay: 15.05, speed: 810, lane: 0 },
          { delay: 15.65, speed: 840, lane: 2 },
          { delay: 16.70, speed: 910, lane: 1 },
          { delay: 17.65, speed: 985, lane: 0 },
          { delay: 18.55, speed: 1060, lane: 1, boss: true },
        ];

        const riders = schedule.map((item, idx) => ({
          id: idx + 1,
          delay: item.delay,
          lane: item.lane,
          spec: makeSpec(item.speed, item.boss),
          x: SPAWN_X,
          y: 196 + item.lane * 22,
          active: false,
          resolved: false,
          knockVx: 0,
          knockVy: 0,
          knockRot: 0,
          angle: 0,
          alpha: 1,
        }));

        const hd = {
          started: false,
          finished: false,
          elapsed: 0,
          lastTick: performance.now(),
          wallHp: 100,
          combo: 0,
          maxCombo: 0,
          parriedCount: 0,
          breachedCount: 0,
          currentSpeed: BASE_SPEED,
          shieldSwing: 0,
          whiffCooldown: 0,
          shakeTimer: 0,
          flashColor: null,
          flashTimer: 0,
          callout: '🛡️ PRESS SPACEBAR TO HOLD THE LINE!',
          riders,
          particles: [],
          rafId: null,
          keyHandler: null,
        };
        this._hordeDef = hd;

        const spawnSparks = (x, y, color, count) => {
          for (let i = 0; i < count; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 110 + Math.random() * 260;
            hd.particles.push({
              x, y,
              vx: Math.cos(a) * sp,
              vy: Math.sin(a) * sp - 120,
              color,
              size: 2.5 + Math.random() * 4,
              life: 0.45 + Math.random() * 0.35,
            });
          }
        };

        const updateHUD = () => {
          const total = hd.riders.length;
          const pct = Math.round((hd.parriedCount / total) * 85);
          if (rankEl) rankEl.textContent = hd.callout;
          if (shieldPctEl) shieldPctEl.textContent = `${pct}% BLOCKED · WALL ${Math.max(0, hd.wallHp)} HP`;
          if (shieldFill) shieldFill.style.width = `${Math.min(100, Math.round((hd.parriedCount / total) * 100))}%`;
          if (mashCountEl) mashCountEl.textContent = `${hd.parriedCount} / ${total} Parried (×${hd.combo})`;

          const activeUnresolved = hd.riders.filter((r) => r.active && !r.resolved);
          const leadSpeed = activeUnresolved.length > 0
            ? Math.max(...activeUnresolved.map((r) => r.spec.speed))
            : hd.currentSpeed;
          hd.currentSpeed = leadSpeed;
          const mult = (leadSpeed / BASE_SPEED).toFixed(1);
          if (tempoEl) tempoEl.textContent = `${mult}× SPEED`;

          if (mashBtn) {
            if (!hd.started) mashBtn.textContent = '⚡ START HORDE CHARGE! [SPACEBAR]';
            else if (hd.whiffCooldown > 0) mashBtn.textContent = '⏳ RECOVERING GUARD...';
            else mashBtn.textContent = '🛡️ SHIELD PARRY! [SPACEBAR]';
          }
        };
        updateHUD();

        const finishDefense = async () => {
          if (hd.finished) return;
          hd.finished = true;
          this.cleanupHordeDefense();

          const total = hd.riders.length;
          const mappedScore = hd.parriedCount >= total
            ? 27
            : Math.round((hd.parriedCount / total) * 27);

          const res = ENGINE.resolveHordeDefense
            ? ENGINE.resolveHordeDefense(this.state, raid.id, viewerId, mappedScore)
            : { ok: true, taps: mappedScore, reductionPct: 0, rank: '🛡️ DEFENDED', totalBlocked: 0, totalDamage: 0 };

          scene.classList.remove('hidden');
          defPanel.classList.add('hidden');
          defResult.classList.remove('hidden');
          defResult.innerHTML = `
            <div>${res.rank}</div>
            <div style="font-size:12px; font-weight:600; color:#fde68a; margin-top:3px;">
              ${hd.parriedCount} / ${total} Riders Parried (Max Streak ×${hd.maxCombo}) · <strong>-${res.reductionPct}% Raid Damage</strong> · Blocked <strong>${res.totalBlocked} HP</strong> (took ${res.totalDamage} HP across ${myPending.length} platoon${myPending.length === 1 ? '' : 's'})
            </div>
          `;
          renderCasualties();
          if (contBtn) contBtn.classList.remove('hidden');
          this.playSfx(res.reductionPct >= 50 ? 'victory' : 'hit');
          this.updateAllHUD();

          if (this.isOnlineMatch) {
            try {
              if (this.network.submitHordeDefense) {
                const netRes = await this.network.submitHordeDefense(raid.id, viewerId, mappedScore, false);
                if (netRes && netRes.state) {
                  this.state = netRes.state;
                  this._deferredOnlineState = null;
                  renderCasualties();
                  this.updateAllHUD();
                }
              } else {
                await this.network.pushState(this.state);
              }
            } catch {}
          }
        };

        const drawRider = (ctx, r, t) => {
          const s = r.spec.scale;
          const coat = r.spec.coat;
          const darkCoat = '#140c08';
          const laneY = 196 + r.lane * 22;
          const stride = t * (r.spec.speed * 0.055) + r.id * 1.7;
          const gallopBob = r.resolved ? 0 : Math.abs(Math.sin(stride)) * 4.5 * (s * 0.55);

          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, r.alpha));

          if (r.spec.trail && !r.resolved) {
            ctx.strokeStyle = r.spec.trail;
            ctx.globalAlpha = 0.45 * r.alpha;
            ctx.lineWidth = 2.4;
            for (let w = 0; w < 3; w++) {
              const wy = laneY - 18 - w * 14;
              ctx.beginPath();
              ctx.moveTo(r.x + 28, wy);
              ctx.lineTo(r.x + 92 + w * 22, wy);
              ctx.stroke();
            }
            ctx.globalAlpha = Math.max(0, Math.min(1, r.alpha));
          }

          if (!r.resolved) {
            for (let k = 1; k <= 3; k++) {
              const puffX = r.x + (15 * k) * s + Math.sin(stride + k) * 3;
              const puffY = laneY + 3 + Math.cos(stride + k) * 2;
              ctx.fillStyle = `rgba(214, 188, 148, ${(0.34 - k * 0.08) * r.alpha})`;
              ctx.beginPath();
              ctx.arc(puffX, puffY, (5.2 + k * 2.5) * s * 0.75, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
            ctx.beginPath();
            ctx.ellipse(r.x, laneY + 4, 15 * s, 5.2 * s, 0, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.translate(r.x, (r.y !== undefined ? r.y : laneY) - gallopBob);
          if (r.resolved === 'parried') ctx.rotate(r.angle || 0);
          ctx.scale(-1, 1);

          const fSwing = Math.sin(stride) * 7.5 * s;
          const bSwing = Math.sin(stride + Math.PI * 0.85) * 7.5 * s;

          // Far legs
          ctx.strokeStyle = darkCoat;
          ctx.lineWidth = Math.max(2.2, 2.6 * s);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-7.5 * s, -6 * s);
          ctx.lineTo(-10 * s - bSwing * 0.6, -1 * s);
          ctx.lineTo(-9 * s - bSwing, 3 * s);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(7 * s, -6 * s);
          ctx.lineTo(9.5 * s + fSwing * 0.6, -1 * s);
          ctx.lineTo(10.5 * s + fSwing, 3 * s);
          ctx.stroke();

          // Tail
          ctx.strokeStyle = '#18100a';
          ctx.lineWidth = Math.max(2.2, 2.7 * s);
          ctx.beginPath();
          ctx.moveTo(-11.5 * s, -10.5 * s);
          ctx.quadraticCurveTo(-18 * s, -10 * s + Math.sin(stride) * 2.5 * s, -21 * s, -5.5 * s);
          ctx.stroke();

          // Horse body
          const inkCol = '#0f172a';
          ctx.fillStyle = coat;
          ctx.strokeStyle = inkCol;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.ellipse(0, -10.4 * s, 12.2 * s, 5.8 * s, -0.08, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // High-Arched Chess-Knight Neck + Head + Ears + Eye Glint
          const hx = 12.2 * s;
          const hy = -25.8 * s;
          ctx.fillStyle = coat;
          ctx.strokeStyle = inkCol;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(4.2 * s, -14.5 * s);
          ctx.quadraticCurveTo(5.2 * s, -26.5 * s, hx - 1.0 * s, hy - 2.2 * s);
          ctx.lineTo(hx + 3.0 * s, hy - 1.8 * s);
          ctx.lineTo(hx + 10.6 * s, hy + 4.0 * s);
          ctx.quadraticCurveTo(hx + 10.8 * s, hy + 6.8 * s, hx + 7.8 * s, hy + 7.2 * s);
          ctx.lineTo(hx + 2.4 * s, hy + 4.8 * s);
          ctx.quadraticCurveTo(12.2 * s, -15.5 * s, 11.0 * s, -10.5 * s);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.strokeStyle = '#18100a';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(hx - 1.0 * s, hy - 2.0 * s);
          ctx.quadraticCurveTo(4.8 * s, -25.8 * s, 3.6 * s, -15.2 * s);
          ctx.stroke();

          ctx.fillStyle = coat;
          ctx.strokeStyle = inkCol;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(hx - 1.0 * s, hy - 2.2 * s); ctx.lineTo(hx - 0.4 * s, hy - 7.8 * s); ctx.lineTo(hx + 2.0 * s, hy - 2.4 * s);
          ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(hx + 1.0 * s, hy - 2.0 * s); ctx.lineTo(hx + 2.6 * s, hy - 8.0 * s); ctx.lineTo(hx + 4.0 * s, hy - 1.8 * s);
          ctx.closePath(); ctx.fill(); ctx.stroke();

          ctx.fillStyle = '#0f172a';
          ctx.beginPath(); ctx.arc(hx + 2.8 * s, hy + 1.0 * s, 1.35 * s, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(hx + 3.2 * s, hy + 0.6 * s, 0.48 * s, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath(); ctx.arc(hx + 9.0 * s, hy + 4.8 * s, 0.8 * s, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = accentCol;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(hx + 6.8 * s, hy + 2.0 * s);
          ctx.lineTo(hx + 5.2 * s, hy + 5.8 * s);
          ctx.stroke();

          // Near legs
          ctx.strokeStyle = coat;
          ctx.lineWidth = Math.max(2.4, 2.9 * s);
          ctx.beginPath();
          ctx.moveTo(-8.5 * s, -6.5 * s);
          ctx.lineTo(-10.5 * s + bSwing * 0.55, -0.5 * s);
          ctx.lineTo(-8.5 * s + bSwing, 3.2 * s);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(7.5 * s, -6.5 * s);
          ctx.lineTo(10 * s - fSwing * 0.55, -0.5 * s);
          ctx.lineTo(11.5 * s - fSwing, 3.2 * s);
          ctx.stroke();

          // Saddle blanket & rider
          ctx.fillStyle = tribeCol;
          ctx.beginPath();
          ctx.roundRect(-6.5 * s, -15.2 * s, 11.5 * s, 6.2 * s, 2 * s);
          ctx.fill();
          ctx.strokeStyle = accentCol;
          ctx.lineWidth = 1.3;
          ctx.stroke();

          ctx.fillStyle = '#291c14';
          ctx.fillRect(-2.5 * s, -14.5 * s, 3.6 * s, 7.5 * s);
          ctx.fillStyle = tribeCol;
          ctx.beginPath();
          ctx.roundRect(-5.2 * s, -25.5 * s, 9.2 * s, 11.5 * s, 3 * s);
          ctx.fill();
          ctx.strokeStyle = '#111827';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.fillStyle = '#78350f';
          ctx.beginPath();
          ctx.ellipse(-0.6 * s, -24.5 * s, 5.8 * s, 2.4 * s, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#d6a57c';
          ctx.beginPath();
          ctx.arc(0, -28.5 * s, 3.6 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.moveTo(-4.4 * s, -29.2 * s);
          ctx.quadraticCurveTo(0, -35.8 * s, 4.4 * s, -29.2 * s);
          ctx.closePath();
          ctx.fill();
          if (isBarbarian) {
            ctx.strokeStyle = '#f5f5f4';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(-3.5 * s, -30.5 * s);
            ctx.quadraticCurveTo(-6.5 * s, -33.5 * s, -5 * s, -36 * s);
            ctx.moveTo(3.5 * s, -30.5 * s);
            ctx.quadraticCurveTo(6.5 * s, -33.5 * s, 5 * s, -36 * s);
            ctx.stroke();
          } else {
            ctx.fillStyle = accentCol;
            ctx.beginPath();
            ctx.arc(0, -34.2 * s, 1.8 * s, 0, Math.PI * 2);
            ctx.fill();
          }

          if (isBarbarian) {
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(3 * s, -21 * s);
            ctx.lineTo(10.5 * s, -32 * s);
            ctx.stroke();
            ctx.fillStyle = '#cbd5e1';
            ctx.beginPath();
            ctx.moveTo(9 * s, -31 * s);
            ctx.lineTo(14.5 * s, -34 * s);
            ctx.lineTo(13.5 * s, -27.5 * s);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.strokeStyle = '#92400e';
            ctx.lineWidth = 2.1;
            ctx.beginPath();
            ctx.moveTo(-6 * s, -19 * s);
            ctx.lineTo(22 * s, -22 * s);
            ctx.stroke();
            ctx.fillStyle = '#e2e8f0';
            ctx.beginPath();
            ctx.moveTo(22 * s, -23.6 * s);
            ctx.lineTo(27.5 * s, -22 * s);
            ctx.lineTo(22 * s, -20.4 * s);
            ctx.closePath();
            ctx.fill();
          }

          ctx.restore();

          if (!r.resolved && Math.abs(r.x - PARRY_X) <= PARRY_HALF_W) {
            ctx.save();
            ctx.font = '900 11px -apple-system, sans-serif';
            ctx.textAlign = 'center';
            const pillY = laneY - 38 * s;
            ctx.fillStyle = '#facc15';
            ctx.beginPath();
            ctx.roundRect(r.x - 28, pillY - 9, 56, 16, 8);
            ctx.fill();
            ctx.fillStyle = '#0f172a';
            ctx.fillText('PARRY!', r.x, pillY + 2.5);
            ctx.restore();
          }
        };

        const drawArena = (now) => {
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          const w = canvas.width;
          const h = canvas.height;
          const t = now * 0.001;

          ctx.save();
          if (hd.shakeTimer > 0) {
            const mag = hd.shakeTimer * 26;
            ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
          }

          // Dusk sky
          const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
          sky.addColorStop(0, '#090d1a');
          sky.addColorStop(0.55, '#1e1b38');
          sky.addColorStop(1, '#451a1a');
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);

          // Steppe mountains
          ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.beginPath();
          ctx.moveTo(0, 168);
          ctx.lineTo(140, 118);
          ctx.lineTo(310, 152);
          ctx.lineTo(520, 106);
          ctx.lineTo(740, 146);
          ctx.lineTo(910, 112);
          ctx.lineTo(w, 148);
          ctx.lineTo(w, 180);
          ctx.lineTo(0, 180);
          ctx.closePath();
          ctx.fill();

          // Long steppe charge road
          const road = ctx.createLinearGradient(0, 168, 0, h);
          road.addColorStop(0, '#292118');
          road.addColorStop(1, '#18130e');
          ctx.fillStyle = road;
          ctx.fillRect(0, 168, w, h - 168);

          // Ground speed lines
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.14)';
          ctx.lineWidth = 2;
          const scroll = hd.started && !hd.finished ? (t * hd.currentSpeed * 0.75) % 120 : 0;
          for (let gx = 240 - scroll; gx < w; gx += 120) {
            ctx.beginPath();
            ctx.moveTo(gx, 174);
            ctx.lineTo(gx - 28, h - 8);
            ctx.stroke();
          }

          // Golden Shield Wall Parry Zone
          const anyInZone = hd.riders.some((r) => r.active && !r.resolved && Math.abs(r.x - PARRY_X) <= PARRY_HALF_W);
          const zoneGrad = ctx.createLinearGradient(PARRY_X - PARRY_HALF_W, 0, PARRY_X + PARRY_HALF_W, 0);
          zoneGrad.addColorStop(0, 'rgba(250, 204, 21, 0.05)');
          zoneGrad.addColorStop(0.5, anyInZone ? 'rgba(250, 204, 21, 0.36)' : 'rgba(250, 204, 21, 0.16)');
          zoneGrad.addColorStop(1, 'rgba(250, 204, 21, 0.05)');
          ctx.fillStyle = zoneGrad;
          ctx.fillRect(PARRY_X - PARRY_HALF_W, 168, PARRY_HALF_W * 2, h - 168);

          ctx.strokeStyle = anyInZone ? '#fde047' : 'rgba(250, 204, 21, 0.55)';
          ctx.lineWidth = anyInZone ? 3 : 2;
          ctx.setLineDash([6, 5]);
          ctx.strokeRect(PARRY_X - PARRY_HALF_W, 169, PARRY_HALF_W * 2, h - 171);
          ctx.setLineDash([]);

          // Royal War Banner Standard planted behind Shield Wall
          const bannerX = 36;
          const bannerTopY = 122;
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(bannerX, 258);
          ctx.lineTo(bannerX, bannerTopY);
          ctx.stroke();
          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.moveTo(bannerX, bannerTopY - 10);
          ctx.lineTo(bannerX + 5, bannerTopY + 2);
          ctx.lineTo(bannerX - 5, bannerTopY + 2);
          ctx.closePath();
          ctx.fill();
          const wave = Math.sin(t * 6.5) * 4;
          ctx.fillStyle = viewerFac.color || '#1d4ed8';
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(bannerX + 2, bannerTopY + 4);
          ctx.quadraticCurveTo(bannerX + 22, bannerTopY + 8 + wave, bannerX + 42, bannerTopY + 14 - wave * 0.5);
          ctx.lineTo(bannerX + 34, bannerTopY + 24);
          ctx.lineTo(bannerX + 42, bannerTopY + 34 + wave * 0.5);
          ctx.quadraticCurveTo(bannerX + 22, bannerTopY + 32 - wave, bannerX + 2, bannerTopY + 34);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.moveTo(bannerX + 12, bannerTopY + 24);
          ctx.lineTo(bannerX + 12, bannerTopY + 16);
          ctx.lineTo(bannerX + 16, bannerTopY + 20);
          ctx.lineTo(bannerX + 20, bannerTopY + 14);
          ctx.lineTo(bannerX + 24, bannerTopY + 20);
          ctx.lineTo(bannerX + 28, bannerTopY + 16);
          ctx.lineTo(bannerX + 28, bannerTopY + 24);
          ctx.closePath();
          ctx.fill();

          // Heroic Armored Commander
          const bash = hd.shieldSwing > 0 ? 22 : 0;
          const cx = 62 + bash * 0.65;
          const cy = 236;
          const capeBillow = Math.sin(t * 7.5) * 5;
          ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
          ctx.beginPath();
          ctx.ellipse(cx, cy + 4, 22, 6, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#991b1b';
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(cx - 8, cy - 54);
          ctx.quadraticCurveTo(cx - 28, cy - 30 + capeBillow, cx - 34, cy - 4 - capeBillow);
          ctx.lineTo(cx - 10, cy - 6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#334155';
          ctx.fillRect(cx - 11, cy - 22, 8, 22);
          ctx.fillRect(cx + 2, cy - 22, 8, 22);
          ctx.fillStyle = '#475569';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.roundRect(cx - 14, cy - 56, 28, 36, 7);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = viewerFac.color || '#1e40af';
          ctx.fillRect(cx - 10, cy - 52, 20, 24);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(cx - 14, cy - 27, 28, 5);
          ctx.fillStyle = '#94a3b8';
          ctx.beginPath();
          ctx.arc(cx - 13, cy - 52, 8, Math.PI, 0);
          ctx.arc(cx + 13, cy - 52, 8, Math.PI, 0);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.arc(cx, cy - 68, 12, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(cx + 1, cy - 71, 10, 4);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(cx + 3, cy - 70, 6, 2);
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.moveTo(cx - 4, cy - 79);
          ctx.quadraticCurveTo(cx - 16, cy - 88 + capeBillow * 0.5, cx - 22, cy - 72);
          ctx.quadraticCurveTo(cx - 10, cy - 73, cx - 2, cy - 77);
          ctx.closePath();
          ctx.fill();
          ctx.save();
          ctx.translate(cx + 12, cy - 42);
          ctx.rotate(hd.shieldSwing > 0 ? 0.52 : -0.68);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(-4, -9, 7, 18);
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(3, -3.5);
          ctx.lineTo(48, -2);
          ctx.lineTo(54, 0);
          ctx.lineTo(48, 2);
          ctx.lineTo(3, 3.5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();

          // 3-Man Royal Phalanx Shield Wall + Braced Spears
          const wallX = 96 + bash;
          for (let sh = 0; sh < 3; sh++) {
            const sy = 196 + sh * 22;
            ctx.fillStyle = '#94a3b8';
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(wallX - 6, sy - 25, 7.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            const thrust = hd.shieldSwing > 0 ? 18 : 0;
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(wallX - 14, sy - 12);
            ctx.lineTo(wallX + 34 + thrust, sy - 13);
            ctx.stroke();
            ctx.fillStyle = '#e2e8f0';
            ctx.beginPath();
            ctx.moveTo(wallX + 34 + thrust, sy - 16);
            ctx.lineTo(wallX + 44 + thrust, sy - 13);
            ctx.lineTo(wallX + 34 + thrust, sy - 10);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = viewerFac.color || '#1e3a8a';
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(wallX - 8, sy - 22);
            ctx.lineTo(wallX + 11, sy - 22);
            ctx.lineTo(wallX + 11, sy + 2);
            ctx.quadraticCurveTo(wallX + 1.5, sy + 15, wallX - 8, sy + 2);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#fde047';
            ctx.beginPath();
            ctx.arc(wallX + 2, sy - 9, 3.2, 0, Math.PI * 2);
            ctx.fill();
          }

          if (hd.shieldSwing > 0) {
            ctx.strokeStyle = '#fef08a';
            ctx.lineWidth = 7;
            ctx.beginPath();
            ctx.arc(PARRY_X - 24, 218, 72, -0.82, 0.82);
            ctx.stroke();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(PARRY_X - 16, 218, 80, -0.72, 0.72);
            ctx.stroke();
          }

          const visible = hd.riders.filter((r) => r.active && r.alpha > 0.02).sort((a, b) => a.lane - b.lane);
          for (const r of visible) drawRider(ctx, r, t);

          for (const p of hd.particles) {
            ctx.fillStyle = p.color;
            ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;

          if (hd.flashTimer > 0 && hd.flashColor) {
            ctx.fillStyle = hd.flashColor;
            ctx.fillRect(0, 0, w, h);
          }

          if (!hd.started && !hd.finished) {
            const pulse = 0.95 + Math.sin(t * 7) * 0.05;
            ctx.save();
            ctx.fillStyle = 'rgba(9, 13, 22, 0.56)';
            ctx.fillRect(0, 0, w, h);
            ctx.translate(w * 0.5, h * 0.48);
            ctx.scale(pulse, pulse);
            ctx.font = '900 34px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineWidth = 6;
            ctx.strokeStyle = '#090d16';
            ctx.strokeText('🛡️ PRESS SPACEBAR TO HOLD THE LINE! 🛡️', 0, -8);
            ctx.fillStyle = '#fde047';
            ctx.fillText('🛡️ PRESS SPACEBAR TO HOLD THE LINE! 🛡️', 0, -8);
            ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            ctx.fillStyle = '#f8fafc';
            ctx.fillText('14 RIDERS · ESCALATING CHARGE · PARRY INSIDE THE GOLDEN ZONE', 0, 24);
            ctx.restore();
          }

          ctx.restore();
        };

        const registerStrike = () => {
          if (hd.finished) return;
          if (!hd.started) {
            hd.started = true;
            hd.callout = '🐎 HORDE CHARGING! PARRY IN THE GOLDEN ZONE!';
            this.playSfx('select');
            updateHUD();
            return;
          }
          if (hd.whiffCooldown > 0) return;

          hd.shieldSwing = 0.20;
          let target = null;
          let frontX = Infinity;
          for (const r of hd.riders) {
            if (!r.active || r.resolved) continue;
            if (Math.abs(r.x - PARRY_X) <= PARRY_HALF_W && r.x < frontX) {
              frontX = r.x;
              target = r;
            }
          }

          if (target) {
            const dist = Math.abs(target.x - PARRY_X);
            const perfect = dist <= 24;
            target.resolved = 'parried';
            target.knockVx = 380 + Math.random() * 140;
            target.knockVy = -350 - Math.random() * 110;
            target.knockRot = 5.8;
            hd.combo += 1;
            hd.maxCombo = Math.max(hd.maxCombo, hd.combo);
            hd.parriedCount += 1;
            spawnSparks(target.x, 196 + target.lane * 22, perfect ? '#fde047' : '#38bdf8', perfect ? 22 : 14);
            hd.shakeTimer = perfect ? 0.22 : 0.14;
            hd.flashColor = perfect ? 'rgba(254, 240, 138, 0.24)' : 'rgba(125, 211, 252, 0.18)';
            hd.flashTimer = 0.16;
            hd.callout = perfect
              ? `💥 PERFECT PARRY! (STREAK ×${hd.combo})`
              : `🛡️ PARRIED! (STREAK ×${hd.combo})`;
            this.playSfx(perfect ? 'god_power' : 'hit');
          } else {
            hd.whiffCooldown = 0.14;
            hd.combo = 0;
            hd.callout = '⚠️ SWUNG TOO EARLY! WAIT FOR RIDER TO ENTER PARRY ZONE!';
            this.playSfx('error');
          }

          if (mashBtn) {
            mashBtn.classList.add('is-pulsing');
            setTimeout(() => mashBtn && mashBtn.classList.remove('is-pulsing'), 65);
          }
          updateHUD();
          if (hd.riders.every((r) => r.resolved !== false)) {
            finishDefense();
          }
        };

        const tick = (now) => {
          if (hd.finished) return;
          const dt = Math.min(0.05, Math.max(0.001, (now - hd.lastTick) / 1000));
          hd.lastTick = now;

          if (hd.shieldSwing > 0) hd.shieldSwing = Math.max(0, hd.shieldSwing - dt);
          if (hd.whiffCooldown > 0) hd.whiffCooldown = Math.max(0, hd.whiffCooldown - dt);
          if (hd.shakeTimer > 0) hd.shakeTimer = Math.max(0, hd.shakeTimer - dt);
          if (hd.flashTimer > 0) hd.flashTimer = Math.max(0, hd.flashTimer - dt);

          for (let i = hd.particles.length - 1; i >= 0; i--) {
            const p = hd.particles[i];
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vy += 480 * dt;
            p.life -= dt;
            if (p.life <= 0) hd.particles.splice(i, 1);
          }

          if (hd.started) {
            hd.elapsed += dt;
            for (const r of hd.riders) {
              if (!r.active && hd.elapsed >= r.delay) {
                r.active = true;
                r.y = 196 + r.lane * 22;
              }
              if (!r.active) continue;

              if (!r.resolved) {
                r.x -= r.spec.speed * dt;
                if (r.x < PARRY_X - PARRY_HALF_W - 14) {
                  r.resolved = 'breached';
                  hd.breachedCount += 1;
                  hd.combo = 0;
                  hd.wallHp = Math.max(0, hd.wallHp - r.spec.dmg);
                  hd.shakeTimer = 0.25;
                  hd.flashColor = 'rgba(239, 68, 68, 0.28)';
                  hd.flashTimer = 0.22;
                  hd.callout = `💥 RIDER #${r.id} BREACHED THE LINE!`;
                  spawnSparks(95, r.y, '#f87171', 18);
                  this.playSfx('error');
                }
              } else if (r.resolved === 'parried') {
                r.x += r.knockVx * dt;
                r.y += r.knockVy * dt;
                r.knockVy += 720 * dt;
                r.angle += r.knockRot * dt;
                r.alpha = Math.max(0, r.alpha - dt * 1.4);
              } else if (r.resolved === 'breached') {
                r.x -= r.spec.speed * dt;
                r.alpha = Math.max(0, r.alpha - dt * 2.5);
              }
            }
            updateHUD();
            if (hd.wallHp <= 0 || hd.riders.every((r) => r.resolved !== false)) {
              finishDefense();
              return;
            }
          }

          drawArena(now);
          hd.rafId = requestAnimationFrame(tick);
        };
        hd.rafId = requestAnimationFrame(tick);

        if (mashBtn) {
          mashBtn.onclick = (e) => {
            e.preventDefault();
            registerStrike();
          };
        }
        if (canvas) {
          canvas.onmousedown = (e) => {
            e.preventDefault();
            registerStrike();
          };
        }
        hd.keyHandler = (e) => {
          if (!this.hordeModalActive || hd.finished) return;
          if (e.code === 'Space' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) registerStrike();
          }
        };
        window.addEventListener('keydown', hd.keyHandler);
      } else {
        scene.classList.remove('hidden');
        if (defPanel) defPanel.classList.add('hidden');
        if (contBtn) contBtn.classList.remove('hidden');
      }

      this.playSfx('horn');
      modal.classList.remove('hidden');
    },

    cleanupHordeDefense() {
      const hd = this._hordeDef;
      if (!hd) return;
      if (hd.rafId) cancelAnimationFrame(hd.rafId);
      if (hd.keyHandler) window.removeEventListener('keydown', hd.keyHandler);
      this._hordeDef = null;
    },

    closeHordeRaidModal() {
      if (!this.hordeModalActive) return;
      this.cleanupHordeDefense();
      this._refreshHordeCasualties = null;
      this.hordeModalActive = false;
      const modal = document.getElementById('horde-raid-modal');
      if (modal) modal.classList.add('hidden');
      const info = this._activeHordeRaid;
      this._activeHordeRaid = null;
      if (this._deferredOnlineState) {
        this.state = this._deferredOnlineState;
        this._deferredOnlineState = null;
      }
      if (info && info.raid && this.state && ENGINE.consumeHordeRaid) {
        ENGINE.consumeHordeRaid(this.state, info.raid.id, info.viewerId);
        if (this.isOnlineMatch && this.network.submitHordeDefense) {
          this.network.submitHordeDefense(info.raid.id, info.viewerId, null, true).then((netRes) => {
            if (netRes && netRes.state && !this.hordeModalActive) {
              this.state = netRes.state;
              this.updateAllHUD();
            }
          }).catch(() => {});
        }
        this.updateAllHUD();
        if (this.state.winnerId) {
          this._afterHordeRaidContinue = null;
          this.showVictoryModal();
        } else if (this.checkPendingHordeRaids()) {
          return;
        } else if (this._afterHordeRaidContinue) {
          const cont = this._afterHordeRaidContinue;
          this._afterHordeRaidContinue = null;
          cont();
        } else {
          this.checkPendingEncounters();
        }
      }
    },

    checkPendingDiplomacy() {
      if (!this.state || this.state.winnerId || this.recap.active || this.ui.passCurtainFor || this.diplomacyModalActive) return false;
      const viewerId = this.isOnlineMatch && this.onlineMyPlayerId
        ? this.onlineMyPlayerId
        : (ENGINE.getCurrentPlayer(this.state) || {}).id;
      const viewer = ENGINE.getPlayer(this.state, viewerId);
      if (!viewer || viewer.isBot || viewer.eliminated) return false;

      const proposals = this.state.truceProposals || [];
      const incoming = proposals.find((pr) => pr.toId === viewerId);
      if (incoming) {
        this.openDiplomacyModal({ kind: 'proposal', proposal: incoming, viewerId });
        return true;
      }

      const truces = ENGINE.getPlayerActiveTruces ? ENGINE.getPlayerActiveTruces(this.state, viewerId) : [];
      const expiring = truces.find((t) => t.turnsRemaining === 1 && !t.willExpire && !(t.renewBy && t.renewBy[viewerId]));
      if (expiring) {
        this.openDiplomacyModal({ kind: 'renewal', truce: expiring, viewerId });
        return true;
      }
      return false;
    },

    openDiplomacyModal(ctx) {
      const modal = document.getElementById('diplomacy-modal');
      if (!modal || !this.state) return;
      this.diplomacyModalActive = true;
      const cardEl = document.getElementById('diplomacy-card');
      const peekBtn = document.getElementById('btn-dip-peek');
      const titleEl = document.getElementById('dip-title');
      const pillEl = document.getElementById('dip-faction-pill');
      const descEl = document.getElementById('dip-desc');
      const compEl = document.getElementById('dip-comparison');
      const declineBtn = document.getElementById('btn-dip-decline');
      const acceptBtn = document.getElementById('btn-dip-accept');

      if (cardEl) cardEl.classList.remove('is-peeking');
      if (peekBtn) {
        peekBtn.textContent = '🗺️ Peek Map';
        peekBtn.onclick = () => {
          if (!cardEl) return;
          const peeking = cardEl.classList.toggle('is-peeking');
          peekBtn.textContent = peeking ? '🕊️ Show Details' : '🗺️ Peek Map';
        };
      }

      const isRenewal = ctx.kind === 'renewal';
      const otherId = isRenewal
        ? (ctx.truce.p1 === ctx.viewerId ? ctx.truce.p2 : ctx.truce.p1)
        : ctx.proposal.fromId;
      const viewer = ENGINE.getPlayer(this.state, ctx.viewerId);
      const other = ENGINE.getPlayer(this.state, otherId);
      const otherFac = this.getPlayerFaction(other);

      if (titleEl) titleEl.textContent = isRenewal ? '🔄 Renew Diplomatic Truce?' : '🕊️ Incoming Truce Offer';
      if (pillEl) pillEl.innerHTML = `<span class="sp-swatch" style="background:${otherFac.color}"></span> ${otherFac.emblem} ${this.escapeHtml(other ? other.name : 'Rival')} (${otherFac.name})`;
      if (descEl) {
        descEl.innerHTML = isRenewal
          ? `Your truce with <strong>${this.escapeHtml(other ? other.name : 'Rival')}</strong> expires after this turn. Would you like to renew it for <strong>5 more turns</strong>? (Both factions must agree to renew.)`
          : `<strong>${this.escapeHtml(other ? other.name : 'Rival')}</strong> offers a <strong>5-turn Diplomatic Truce</strong> with your empire.`;
      }

      if (compEl) {
        const getEmpireMetrics = (p) => {
          if (!p) return null;
          const fac = this.getPlayerFaction(p);
          const units = (this.state.units || []).filter((u) => u.hp > 0 && u.ownerId === p.id && !u.jailedByPlayerId);
          const totalHp = units.reduce((s, u) => s + (u.hp || 0), 0);
          const totalMaxHp = units.reduce((s, u) => s + (u.maxHp || u.hp || 0), 0);
          const hpPct = totalMaxHp > 0 ? Math.round((totalHp / totalMaxHp) * 100) : 0;

          const king = (this.state.units || []).find((u) => u.isKing && u.ownerId === p.id);
          let kingStatus = '💀 None';
          if (king && king.jailedByPlayerId) {
            const jailer = ENGINE.getPlayer(this.state, king.jailedByPlayerId);
            kingStatus = `⛓️ Jailed (${jailer ? this.escapeHtml(jailer.name) : 'Enemy'})`;
          } else if (king && king.hp > 0) {
            kingStatus = `👑 ${king.hp}/${king.maxHp} HP`;
          }

          const gen = ENGINE.getPlayerGeneral ? ENGINE.getPlayerGeneral(this.state, p.id) : null;
          const genStatus = gen ? `⚔️ ${gen.hp}/${gen.maxHp} HP` : '— None';

          const owned = ENGINE.getPlayerOwnedObjectives ? ENGINE.getPlayerOwnedObjectives(this.state, p.id) : [];
          const capCount = owned.filter((t) => t.objective === 'capital').length;
          const siteCount = owned.filter((t) => t.objective !== 'capital').length;
          const capStatus = capCount > 0 ? `🏰 ${capCount} Cap${siteCount > 0 ? ` · ${siteCount} Site${siteCount === 1 ? '' : 's'}` : ''}` : `🔥 Lost (${siteCount} Site${siteCount === 1 ? '' : 's'})`;

          const income = ENGINE.computePlayerIncome ? ENGINE.computePlayerIncome(this.state, p.id) : 0;
          const score = ENGINE.computePlayerScore ? ENGINE.computePlayerScore(this.state, p.id) : 0;

          return { p, fac, unitCount: units.length, totalHp, totalMaxHp, hpPct, kingStatus, genStatus, capStatus, income, score };
        };

        const renderCol = (m, roleLabel, cls) => {
          if (!m) return '';
          const hpCol = m.hpPct >= 75 ? '#4ade80' : m.hpPct >= 45 ? '#facc15' : '#f87171';
          return `
            <div class="dip-col ${cls}">
              <div class="dip-col-head">
                <span class="sp-swatch" style="background:${m.fac.color}"></span>
                <span>${m.fac.emblem} ${this.escapeHtml(m.p.name)}</span>
                <span class="dip-col-role">${roleLabel}</span>
              </div>
              <div class="dip-stat-row"><span>Units</span><strong>${m.unitCount}</strong></div>
              <div class="dip-stat-row"><span>Army HP</span><strong>${m.totalHp}/${m.totalMaxHp} (${m.hpPct}%)</strong></div>
              <div class="dip-hp-bar"><div class="dip-hp-fill" style="width:${m.hpPct}%;background:${hpCol};"></div></div>
              <div class="dip-stat-row"><span>King</span><strong>${m.kingStatus}</strong></div>
              <div class="dip-stat-row"><span>General</span><strong>${m.genStatus}</strong></div>
              <div class="dip-stat-row"><span>Capital</span><strong>${m.capStatus}</strong></div>
              <div class="dip-stat-row"><span>Income / Score</span><strong>+${m.income}g/t · ${m.score} pts</strong></div>
            </div>
          `;
        };

        const myMetrics = getEmpireMetrics(viewer);
        const rivalMetrics = getEmpireMetrics(other);
        compEl.innerHTML = renderCol(myMetrics, 'You', 'is-you') + renderCol(rivalMetrics, 'Offer', 'is-rival');
      }

      if (declineBtn) declineBtn.textContent = isRenewal ? '⌛ Let It Expire' : '⚔️ Decline';
      if (acceptBtn) acceptBtn.textContent = isRenewal ? '🔄 Renew (+5 Turns)' : '🤝 Accept Truce';

      const finish = async (agree) => {
        this.diplomacyModalActive = false;
        if (cardEl) cardEl.classList.remove('is-peeking');
        modal.classList.add('hidden');
        if (isRenewal) {
          const res = ENGINE.respondTruceRenewal(this.state, ctx.truce.id, ctx.viewerId, agree);
          if (res.ok) {
            this.playSfx(res.status === 'renewed' ? 'gold' : 'tile');
            this.showToast(
              res.status === 'renewed'
                ? `🕊️ Truce renewed with ${other ? other.name : 'Rival'} for 5 more turns!`
                : res.status === 'waiting'
                ? `🕊️ Renewal vote recorded — waiting on ${other ? other.name : 'Rival'}.`
                : `⌛ Truce will expire at the end of this turn.`,
              res.status === 'renewed' ? 'success' : 'info'
            );
          }
        } else {
          const res = ENGINE.respondTruceProposal(this.state, ctx.proposal.id, ctx.viewerId, agree);
          if (res.ok) {
            this.playSfx(agree ? 'gold' : 'tile');
            this.showToast(
              agree
                ? `🕊️ Truce signed with ${other ? other.name : 'Rival'}! (5 turns · +15% Trade Gold)`
                : `⚔️ Declined truce offer from ${other ? other.name : 'Rival'}.`,
              agree ? 'success' : 'info'
            );
          }
        }
        this.updateAllHUD();
        if (this.isOnlineMatch) {
          try { await this.network.pushState(this.state); } catch {}
        }
        this.checkPendingEncounters();
      };

      if (acceptBtn) acceptBtn.onclick = () => finish(true);
      if (declineBtn) declineBtn.onclick = () => finish(false);
      modal.classList.remove('hidden');
    },

    shouldUseCaveClimbNow() {
      if (!this.state) return false;
      if (ENGINE.shouldUseCaveClimb && ENGINE.shouldUseCaveClimb(this.state)) return true;
      // Online belt-and-suspenders: if 2+ distinct clients hold seats for active players, always use Cave Climb
      if (this.isOnlineMatch && this.onlineRoomMeta && this.onlineRoomMeta.seats) {
        const aliveIds = new Set((this.state.players || []).filter((p) => !p.eliminated).map((p) => p.id));
        const distinctClients = new Set();
        for (const [pid, info] of Object.entries(this.onlineRoomMeta.seats)) {
          if (aliveIds.has(pid) && info && info.clientId) distinctClients.add(info.clientId);
        }
        if (distinctClients.size >= 2) return true;
      }
      return false;
    },

    checkPendingCaveRetries() {
      if (!this.state || this.state.winnerId || this.recap.active || this.ui.passCurtainFor) return false;
      if (this.caveDungeonState && this.caveDungeonState.active) return false;
      if (this.boulderDodgeState && this.boulderDodgeState.active) return false;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!curr || curr.isBot) return false;
      if (this.isOnlineMatch && this.onlineMyPlayerId && curr.id !== this.onlineMyPlayerId) return false;

      const unit = this.state.units.find((u) => u.hp > 0 && u.ownerId === curr.id && u.caveRetryPending);
      if (!unit) return false;
      const retry = unit.caveRetryPending;
      unit.caveRetryPending = null;
      const afterRetry = async () => {
        if (this.isOnlineMatch) {
          try { await this.network.pushState(this.state); } catch {}
        }
        if (this.state && !this.state.winnerId) {
          this.checkPendingEncounters();
        }
      };
      if (this.shouldUseCaveClimbNow()) {
        const uw = this.state.underworlds && this.state.underworlds[retry.rangeId];
        const ent = uw ? (retry.fromSide === 'B' ? uw.entranceB : uw.entranceA) : null;
        this.showToast(`⛰️ ${unit.name} enters ${retry.caveName} — Avalanche Pass!`, 'info');
        this.openBoulderDodge(
          unit.id,
          {
            tunnelRangeId: retry.rangeId,
            fromSide: retry.fromSide,
            entryX: ent ? ent.x : unit.x,
            entryY: ent ? ent.y : unit.y,
          },
          afterRetry
        );
        return true;
      }
      this.showToast(`🕳️ ${unit.name} re-enters ${retry.caveName} for a fresh attempt!`, 'info');
      this.openCaveDungeon(
        unit.id,
        { tunnelRangeId: retry.rangeId, fromSide: retry.fromSide },
        afterRetry
      );
      return true;
    },

    maybeAutoOpenGeneralModal() {
      if (!this.state || this.state.winnerId || this.state.setupPhase) return false;
      if (this.ui.spectatorMode || this.recap.active || this.ui.passCurtainFor) return false;
      if (!this.isMyTurnToControl()) return false;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!curr || curr.isBot) return false;

      // Wait until any pending cave unit replays / active caves / trials / cutscenes are done!
      if (this.state.units.some((u) => u.hp > 0 && u.ownerId === curr.id && u.caveRetryPending)) return false;
      if (this.caveDungeonState && this.caveDungeonState.active) return false;
      if (this.boulderDodgeState && this.boulderDodgeState.active) return false;
      if (this.bossTrialState && this.bossTrialState.active) return false;
      if (
        this.cutsceneActive ||
        this.capitalCutsceneActive ||
        this.kingCutsceneActive ||
        this.supernaturalActive ||
        this.hordeModalActive ||
        this.generalDeathActive
      ) return false;

      // Never pop over another open modal (enlist, cave roll, encounter, diplomacy, setup, victory, etc.)
      const blockingIds = [
        'general-modal',
        'enlist-modal',
        'cave-modal',
        'cave-dungeon-modal',
        'boulder-dodge-modal',
        'boss-trial-modal',
        'encounter-modal',
        'diplomacy-modal',
        'horde-modal',
        'setup-modal',
        'victory-modal',
        'outcome-cutscene-modal',
        'win-conditions-modal',
      ];
      for (const mid of blockingIds) {
        const el = document.getElementById(mid);
        if (el && !el.classList.contains('hidden')) return false;
      }

      if (!ENGINE.canCraftGeneral || !ENGINE.canCraftGeneral(this.state, curr.id)) return false;

      const autoKey = `${this.state.turn}_${curr.id}`;
      if (this._lastAutoGeneralKey === autoKey) return false;
      this._lastAutoGeneralKey = autoKey;
      this.openGeneralModal();
      return true;
    },

    checkPendingEncounters() {
      if (this.checkPendingCaveRetries()) return true;
      if (this.maybeAutoOpenGeneralModal()) return true;
      if (!this.supernaturalActive && !this.hordeModalActive && this.checkPendingGeneralDeaths(() => {
        if (this.state && !this.state.winnerId) this.checkPendingEncounters();
      })) return true;
      if (this.checkPendingHordeRaids()) return true;
      if (this.checkPendingCaveRolls()) return true;
      if (this.checkPendingSupernatural()) return true;
      if (this.checkPendingDiplomacy()) return true;
      if (!this.state || this.state.winnerId || this.recap.active || this.ui.passCurtainFor) return false;
      if (!this.state.pendingEncounters || this.state.pendingEncounters.length === 0) return false;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!curr || curr.isBot) return false;
      if (this.isOnlineMatch && this.onlineMyPlayerId && curr.id !== this.onlineMyPlayerId) return false;

      const enc = this.state.pendingEncounters.find((e) => e.playerId === curr.id);
      if (!enc) return false;
      this.openEncounterModal(enc);
      return true;
    },

    openEncounterModal(enc) {
      const modal = document.getElementById('encounter-modal');
      const stage = document.getElementById('encounter-stage');
      const badge = document.getElementById('encounter-badge');
      const art = document.getElementById('encounter-art');
      const title = document.getElementById('encounter-title');
      const flavor = document.getElementById('encounter-flavor');
      const matchup = document.getElementById('encounter-matchup');
      const rollBtn = document.getElementById('btn-roll-d20');
      const d20Num = document.getElementById('d20-number');
      const prompt = document.getElementById('encounter-prompt');
      const resultBox = document.getElementById('encounter-result');
      const contBtn = document.getElementById('btn-encounter-continue');

      const terrain = DATA.TERRAINS[enc.terrain];
      const fac = DATA.FACTIONS[enc.factionId];
      const cls = DATA.CLASSES[enc.classId];

      this.renderer.centerOnTile(enc.x, enc.y, true);

      stage.className = `encounter-stage terrain-${enc.terrain}`;
      badge.textContent = `${terrain.name.toUpperCase()} WILD ENCOUNTER`;
      const encArtMap = {
        shadow_cloak: 'assets/encounters/shadow_cloak.jpg',
        evil_sprite: 'assets/encounters/evil_sprite.jpg',
        demon_eagle: 'assets/encounters/demon_eagle.jpg',
      };
      const encImg = encArtMap[enc.enemyId];
      art.innerHTML = encImg
        ? `<div class="popup-art-frame"><img class="popup-hero-img" src="${encImg}" alt="${this.escapeHtml(enc.enemyName)}" /><div class="popup-art-vignette"></div></div>`
        : this.renderMonsterSvg(enc.enemyId);
      title.textContent = `${enc.enemyName} Ambush!`;
      flavor.textContent = enc.flavor;
      matchup.innerHTML = `${fac.emblem} <strong>${this.escapeHtml(enc.unitName)}</strong> (${cls.name}) &nbsp;⚔️&nbsp; <strong>${enc.enemyName}</strong>`;

      rollBtn.disabled = false;
      rollBtn.classList.remove('rolling');
      d20Num.textContent = 'D20';
      prompt.innerHTML = `Click the D20! Roll <strong>${enc.rollNeeded} or higher</strong> to defeat the ${enc.enemyName}!`;
      resultBox.className = 'encounter-result hidden';
      contBtn.classList.add('hidden');
      modal.classList.remove('hidden');

      rollBtn.onclick = () => {
        rollBtn.disabled = true;
        rollBtn.classList.add('rolling');
        prompt.textContent = 'Rolling the D20...';
        this.playSfx('dice');

        // Resolve deterministically in engine, then animate exciting suspenseful ticks!
        const res = ENGINE.resolveEncounter(this.state, enc.id);
        let ticks = 0;
        const ticker = setInterval(() => {
          ticks++;
          d20Num.textContent = String(Math.floor(Math.random() * 20) + 1);
          if (ticks >= 14) {
            clearInterval(ticker);
            rollBtn.classList.remove('rolling');
            d20Num.textContent = String(res.roll);

            if (res.critWin) {
              this.playSfx('gold_bonus');
              resultBox.className = 'encounter-result crit';
              resultBox.innerHTML = `🌟 <strong>NATURAL 20 — CRITICAL TRIUMPH!</strong><br/>${this.escapeHtml(enc.unitName)} obliterated the ${enc.enemyName}! Claimed <strong>+${res.rewardGold} Gold</strong>${res.healAmount > 0 ? ` and healed <strong>+${res.healAmount} HP</strong>` : ''}!`;
            } else if (res.won) {
              this.playSfx('gold');
              resultBox.className = 'encounter-result win';
              resultBox.innerHTML = `⚔️ <strong>VICTORY! (Rolled ${res.roll})</strong><br/>${this.escapeHtml(enc.unitName)} slayed the ${enc.enemyName} and looted <strong>+${res.rewardGold} Gold</strong>!`;
            } else {
              this.playSfx(res.unitKilled ? 'death' : 'attack');
              resultBox.className = 'encounter-result loss';
              resultBox.innerHTML = `💥 <strong>${res.critFail ? 'NATURAL 1 — AMBUSHED!' : `DEFEAT! (Rolled ${res.roll})`}</strong><br/>The ${enc.enemyName} struck ${this.escapeHtml(enc.unitName)} for <strong>-${res.damage} HP</strong>${res.unitKilled ? ' — platoon lost to the wilds!' : ''}!`;
            }
            prompt.textContent = res.won ? 'The frontier yields to your courage!' : 'Regroup and watch the wilds!';
            if (res.spawnedGiants && res.spawnedGiants.length > 0) {
              this.playSfx('horn');
              for (const g of res.spawnedGiants) {
                this.showToast(`🗿 COLOSSUS AWAKENS! ${g.name} spawned near ${g.assignedSiteName} to guard your realm!`, 'success');
              }
            }
            contBtn.classList.remove('hidden');
            this.afterPlayerAction();
          }
        }, 60);
      };

      contBtn.onclick = () => {
        modal.classList.add('hidden');
        this.updateAllHUD();
        if (!this.state.winnerId) {
          this.checkPendingEncounters();
        }
      };
    },

    // ======================== BATTLE CLASH CUTSCENE ========================
    renderUnitPortraitSvg(classId, faction) {
      const c = faction ? faction.color : '#64748b';
      const cl = faction ? faction.colorLight : '#94a3b8';
      const cd = faction ? faction.colorDark : '#334155';

      if (classId === 'giant') {
        const fid = faction ? faction.id : 'saxons';
        if (fid === 'greeks') {
          return `<svg viewBox="0 0 90 90" width="78" height="78">
            <circle cx="45" cy="48" r="36" fill="${cd}" fill-opacity="0.32" stroke="#fbbf24" stroke-width="2.4"/>
            <ellipse cx="45" cy="64" rx="26" ry="18" fill="#d59c72" stroke="#5c3317" stroke-width="2"/>
            <polygon points="24,48 45,48 64,74 26,74" fill="${c}" stroke="${cl}" stroke-width="1.5"/>
            <rect x="27" y="16" width="36" height="34" rx="14" fill="#e6b892" stroke="#5c3317" stroke-width="2"/>
            <ellipse cx="45" cy="31" rx="11" ry="8.5" fill="#ffffff" stroke="#5c3317" stroke-width="2"/>
            <circle cx="45" cy="31" r="5.5" fill="#0284c7"/>
            <circle cx="45" cy="31" r="2.8" fill="#0f172a"/>
            <path d="M33 22 Q45 16 57 22" fill="none" stroke="#29170d" stroke-width="4" stroke-linecap="round"/>
            <path d="M35 42 Q45 48 55 42 Z" fill="#451a03"/>
          </svg>`;
        }
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <circle cx="45" cy="48" r="36" fill="${cd}" fill-opacity="0.32" stroke="#fbbf24" stroke-width="2.4"/>
          <ellipse cx="45" cy="64" rx="28" ry="19" fill="${fid === 'denmark' ? '#93c5fd' : fid === 'druids' ? '#6b4423' : fid === 'puebloans' ? '#c4622d' : '#a3b18a'}" stroke="#1e293b" stroke-width="2"/>
          <rect x="27" y="18" width="36" height="32" rx="11" fill="${fid === 'denmark' ? '#bfdbfe' : fid === 'druids' ? '#7c4e29' : fid === 'puebloans' ? '#d97742' : '#b8c49e'}" stroke="#1e293b" stroke-width="2"/>
          <circle cx="37" cy="32" r="4" fill="#fef08a"/>
          <circle cx="53" cy="32" r="4" fill="#fef08a"/>
          <circle cx="37" cy="32" r="1.8" fill="#0f172a"/>
          <circle cx="53" cy="32" r="1.8" fill="#0f172a"/>
          <rect x="35" y="40" width="20" height="5" rx="2" fill="#451a03"/>
        </svg>`;
      }
      const skin = faction && faction.id === 'romans' ? '#a66c46' : faction && faction.id === 'puebloans' ? '#4a2715' : '#f6cfb0';
      if (classId === 'king') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <circle cx="45" cy="48" r="34" fill="#7f1d1d" fill-opacity="0.32" stroke="#facc15" stroke-width="2.6"/>
          <path d="M21 76 L28 38 L62 38 L69 76 Z" fill="#7f1d1d" stroke="#f8fafc" stroke-width="2.4"/>
          <path d="M30 76 L34 40 L56 40 L60 76 Z" fill="${c}"/>
          <ellipse cx="45" cy="40" rx="16" ry="5" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5"/>
          <circle cx="45" cy="29" r="11" fill="${skin}"/>
          <polygon points="31,21 28,8 37,15 45,5 53,15 62,8 59,21" fill="#facc15" stroke="#92400e" stroke-width="1.6"/>
          <circle cx="45" cy="17" r="3" fill="#ef4444"/>
          <line x1="68" y1="74" x2="70" y2="20" stroke="#eab308" stroke-width="4" stroke-linecap="round"/>
          <circle cx="70" cy="17" r="5.5" fill="#fef08a" stroke="#b45309" stroke-width="1.8"/>
        </svg>`;
      }
      if (classId === 'elite_vanguard') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <circle cx="45" cy="48" r="32" fill="${c}" fill-opacity="0.18" stroke="#facc15" stroke-width="1.8"/>
          <path d="M25 76 L31 37 L59 37 L65 76 Z" fill="${c}" stroke="#facc15" stroke-width="1.8"/>
          <circle cx="31" cy="40" r="5.5" fill="#facc15"/>
          <circle cx="59" cy="40" r="5.5" fill="#facc15"/>
          <circle cx="45" cy="27" r="10" fill="${skin}"/>
          <path d="M34 25 A11 11 0 0 1 56 25 Z" fill="#94a3b8"/>
          <path d="M44 15 Q54 4 62 15 Z" fill="#fde047"/>
          <path d="M16 39 L36 42 L34 63 L25 73 L14 60 Z" fill="${cl}" stroke="#facc15" stroke-width="2.6"/>
          <line x1="60" y1="56" x2="78" y2="16" stroke="#f8fafc" stroke-width="4.8" stroke-linecap="round"/>
          <line x1="54" y1="50" x2="68" y2="55" stroke="#facc15" stroke-width="3.6"/>
        </svg>`;
      }
      if (classId === 'general') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <circle cx="45" cy="48" r="34" fill="${c}" fill-opacity="0.22" stroke="#facc15" stroke-width="2.5"/>
          <path d="M25 76 L31 38 L59 38 L65 76 Z" fill="${c}" stroke="#facc15" stroke-width="2"/>
          <circle cx="45" cy="30" r="11" fill="${skin}"/>
          <polygon points="33,22 31,10 39,16 45,7 51,16 59,10 57,22" fill="#facc15" stroke="#92400e" stroke-width="1.5"/>
          <line x1="65" y1="62" x2="78" y2="20" stroke="#fef08a" stroke-width="4.5" stroke-linecap="round"/>
          <line x1="59" y1="54" x2="72" y2="57" stroke="#facc15" stroke-width="3.5" stroke-linecap="round"/>
        </svg>`;
      }
      if (classId === 'outriders') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <ellipse cx="42" cy="60" rx="22" ry="11" fill="#92582e"/>
          <rect x="33" y="49" width="18" height="11" fill="${c}"/>
          <polygon points="55,56 64,36 74,42 68,49 62,62" fill="#92582e"/>
          <rect x="37" y="32" width="12" height="17" fill="${cl}"/>
          <circle cx="43" cy="25" r="7.5" fill="${skin}"/>
          <line x1="36" y1="44" x2="76" y2="12" stroke="#e2e8f0" stroke-width="3.2" stroke-linecap="round"/>
          <polygon points="64,22 80,18 68,29" fill="${cl}"/>
        </svg>`;
      }
      if (classId === 'siege') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <rect x="18" y="54" width="54" height="14" rx="3" fill="#a16207" stroke="#713f12" stroke-width="2"/>
          <circle cx="28" cy="70" r="10" fill="#451a03" stroke="#d97706" stroke-width="2.5"/>
          <circle cx="62" cy="70" r="10" fill="#451a03" stroke="#d97706" stroke-width="2.5"/>
          <line x1="52" y1="56" x2="24" y2="22" stroke="#b45309" stroke-width="5" stroke-linecap="round"/>
          <circle cx="22" cy="19" r="9" fill="#94a3b8" stroke="#475569" stroke-width="2"/>
          <polygon points="64,54 64,26 82,34 64,42" fill="${c}"/>
        </svg>`;
      }
      if (classId === 'marksmen' || classId === 'wayfarers') {
        const bowCol = classId === 'wayfarers' ? '#4ade80' : '#d97706';
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <path d="M26 76 L34 38 L52 38 L58 76 Z" fill="${c}"/>
          <circle cx="43" cy="28" r="10" fill="${skin}"/>
          <path d="M33 26 A10 10 0 0 1 53 26 Z" fill="${cd}"/>
          <path d="M56 18 Q76 45 56 72" fill="none" stroke="${bowCol}" stroke-width="4" stroke-linecap="round"/>
          <polyline points="56,18 48,45 56,72" fill="none" stroke="#f8fafc" stroke-width="1.5"/>
          <line x1="46" y1="45" x2="78" y2="41" stroke="#fde047" stroke-width="3" stroke-linecap="round"/>
        </svg>`;
      }
      if (classId === 'shieldwall') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <line x1="64" y1="78" x2="68" y2="12" stroke="#92400e" stroke-width="3.5"/>
          <polygon points="68,6 62,18 74,18" fill="#e2e8f0"/>
          <circle cx="45" cy="24" r="9.5" fill="${skin}"/>
          <path d="M35 23 A10 10 0 0 1 55 23 Z" fill="#94a3b8"/>
          <rect x="24" y="30" width="34" height="44" rx="5" fill="${c}" stroke="#cbd5e1" stroke-width="3"/>
          <rect x="41" y="30" width="17" height="44" rx="3" fill="${cd}"/>
          <circle cx="41" cy="52" r="6" fill="#facc15"/>
        </svg>`;
      }
      if (classId === 'shadow_corps') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <path d="M45 14 L20 76 L70 76 Z" fill="#18122b" stroke="${cl}" stroke-width="2"/>
          <rect x="30" y="42" width="30" height="7" fill="${c}"/>
          <circle cx="45" cy="30" r="10" fill="#090714"/>
          <rect x="39" y="29" width="4" height="2.5" fill="#38bdf8"/>
          <rect x="47" y="29" width="4" height="2.5" fill="#38bdf8"/>
          <line x1="28" y1="56" x2="10" y2="42" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
          <line x1="62" y1="56" x2="80" y2="42" stroke="#e2e8f0" stroke-width="3.5" stroke-linecap="round"/>
        </svg>`;
      }
      if (classId === 'medics') {
        return `<svg viewBox="0 0 90 90" width="78" height="78">
          <path d="M27 76 L33 38 L57 38 L63 76 Z" fill="${c}"/>
          <rect x="35" y="42" width="20" height="22" rx="3" fill="#f8fafc"/>
          <rect x="43" y="46" width="4" height="14" fill="#16a34a"/>
          <rect x="38" y="51" width="14" height="4" fill="#16a34a"/>
          <circle cx="45" cy="27" r="10" fill="${skin}"/>
          <line x1="68" y1="74" x2="68" y2="24" stroke="#92400e" stroke-width="3"/>
          <circle cx="68" cy="20" r="7" fill="#4ade80"/>
        </svg>`;
      }
      // Vanguard default
      return `<svg viewBox="0 0 90 90" width="78" height="78">
        <path d="M28 76 L33 38 L57 38 L62 76 Z" fill="${c}"/>
        <circle cx="45" cy="27" r="10" fill="${skin}"/>
        <path d="M34 25 A11 11 0 0 1 56 25 Z" fill="#94a3b8"/>
        <path d="M18 40 L36 42 L34 62 L26 71 L16 60 Z" fill="${cl}" stroke="#f8fafc" stroke-width="2"/>
        <line x1="60" y1="56" x2="76" y2="20" stroke="#e2e8f0" stroke-width="4" stroke-linecap="round"/>
        <line x1="54" y1="50" x2="66" y2="54" stroke="#facc15" stroke-width="3"/>
      </svg>`;
    },

    // ======================== ON-MAP SKIRMISH (replaces the full-screen battle popup) ========================
    // Keeps focus on the map: ~1s lunge/strike/counter animation on the board, plus a big 1s
    // "Victory!" / "Defeat!" banner only when a platoon is killed. Callers keep using playBattleCutscene().
    closeBattleCutscene() {
      const sk = this.skirmish;
      if (!sk) return;
      this.skirmish = null;
      this.applySkirmishFinal(sk);
      this.cutsceneActive = false;
      const banner = document.getElementById('battle-banner');
      if (banner) {
        banner.classList.remove('show');
        banner.classList.add('hidden');
      }
      if (sk.onDone) sk.onDone();
    },

    applySkirmishFinal(sk) {
      const ov = this.ui.visualOverrides || {};
      const r = sk.report;
      if (sk.ownOverrides) {
        delete ov[r.unitId];
        delete ov[r.defenderId];
        return;
      }
      const ao = ov[r.unitId];
      const dov = ov[r.defenderId];
      if (dov) Object.assign(dov, { hp: r.defenderAfterHp, lungeX: 0, lungeY: 0, hop: 0, forceVisible: false });
      if (ao) {
        Object.assign(ao, { hp: r.attackerAfterHp, lungeX: 0, lungeY: 0, hop: 0, forceVisible: false });
        if (r.advanced) {
          ao.x = r.toX;
          ao.y = r.toY;
        }
      }
    },

    playBattleCutscene(report, onDone) {
      if (!report || !this.state) {
        if (onDone) onDone();
        return;
      }
      this.closeBattleCutscene();

      // Own actions use a private override set; turn recaps share the recap's rewound overrides
      const ownOverrides = !this.recap.active;
      if (ownOverrides) {
        this.ownAnims = [];
        this.ui.visualOverrides = {};
      } else if (!this.ui.visualOverrides) {
        this.ui.visualOverrides = {};
      }
      const ov = this.ui.visualOverrides;
      const prime = (uid, x, y, hp) => {
        if (!ov[uid]) {
          if (!this.state.units.some((u) => u.id === uid)) return;
          ov[uid] = {};
        }
        Object.assign(ov[uid], { x, y, hp, hidden: false, forceVisible: true, lungeX: 0, lungeY: 0, hop: 0 });
      };
      prime(report.unitId, report.fromX, report.fromY, report.attackerBeforeHp);
      prime(report.defenderId, report.toX, report.toY, report.defenderBeforeHp);

      // Swallow the engine's auto attack/counter VFX so the skirmish director owns the timing
      this.renderer.ingestEvents(this.state, true);
      this.renderer.centerOnTile((report.fromX + report.toX) * 0.5, (report.fromY + report.toY) * 0.5, true);

      const aCls = DATA.CLASSES[report.classId] || {};
      const dCls = DATA.CLASSES[report.defenderClassId] || {};
      const dist = Math.max(Math.abs(report.toX - report.fromX), Math.abs(report.toY - report.fromY));
      const hasCounter = report.counterDamage > 0 && !report.killsDefender;
      const hitT = 0.3;
      const counterHitT = 0.68;
      const killT = report.killsDefender ? hitT + 0.05 : report.killsAttacker && hasCounter ? counterHitT + 0.05 : null;

      this.skirmish = {
        report,
        onDone: onDone || null,
        ownOverrides,
        elapsed: 0,
        hitT,
        counterHitT,
        killT,
        // 1s skirmish when nobody dies; when a platoon falls, the 1s Victory!/Defeat! banner follows the killing blow
        duration: killT !== null ? killT + 1.0 : 1.0,
        rangedStrike: Boolean(aCls.isRanged) || dist > 1,
        rangedCounter: Boolean(dCls.isRanged) || dist > 1,
        hasCounter,
        fired: {},
      };
      this.cutsceneActive = true;
    },

    tickSkirmish(dt) {
      const sk = this.skirmish;
      if (!sk) return;
      sk.elapsed += dt;
      const t = sk.elapsed;
      const r = sk.report;
      const ov = this.ui.visualOverrides || {};
      const ao = ov[r.unitId];
      const dov = ov[r.defenderId];
      const dirX = Math.sign(r.toX - r.fromX);
      const dirY = Math.sign(r.toY - r.fromY);
      const rgb = (facId) => {
        const hex = ((DATA.FACTIONS[facId] || {}).colorLight || '#f87171').replace('#', '');
        const n = parseInt(hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex, 16);
        return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
      };

      // 1) Attacker lunges toward the defender
      if (ao) {
        const span = sk.hitT + 0.14;
        const l = t < span ? Math.sin((t / span) * Math.PI) * (sk.rangedStrike ? 0.22 : 0.7) : 0;
        ao.lungeX = dirX * l;
        ao.lungeY = dirY * l;
      }

      // 2) Strike VFX + weapon-specific combat SFX (catapult boom, bow twang, or steel clash)
      if (!sk.fired.strike && t >= (sk.rangedStrike ? 0.06 : sk.hitT - 0.06)) {
        sk.fired.strike = true;
        const strikeSfx = r.classId === 'siege' ? 'siege' : sk.rangedStrike ? 'arrow' : 'attack';
        this.playSfx(strikeSfx);
        const text = r.ambush ? `-${r.damage} AMBUSH!` : `-${r.damage}`;
        if (sk.rangedStrike) {
          this.renderer.spawnAnimation({ type: 'attack', fromX: r.fromX, fromY: r.fromY, toX: r.toX, toY: r.toY, damage: r.damage, text }, 0.6);
        } else {
          this.renderer.spawnAnimation({ type: 'slash', x: r.toX, y: r.toY, damage: r.damage, text, color: rgb(r.factionId) }, 0.62);
        }
      }

      // 3) Impact: defender HP drops (and shudders); killing blow bursts the platoon
      if (!sk.fired.hit && t >= sk.hitT) {
        sk.fired.hit = true;
        if (dov) dov.hp = r.defenderAfterHp;
        if (r.killsDefender) {
          this.playSfx('death');
          this.renderer.spawnAnimation({ type: 'kill_burst', x: r.toX, y: r.toY }, 0.7);
          this.renderer.shakeTime = Math.max(this.renderer.shakeTime || 0, 0.28);
        }
      }
      if (dov && t > sk.hitT && t < sk.hitT + 0.2 && !r.killsDefender) {
        dov.lungeX = Math.sin(t * 95) * 0.07;
      } else if (dov && !(sk.hasCounter && t >= sk.counterHitT - 0.26 && t < sk.counterHitT + 0.14)) {
        dov.lungeX = 0;
        dov.lungeY = 0;
      }

      // 4) Counter-attack if the defender survived and can strike back
      if (sk.hasCounter) {
        const cStart = sk.counterHitT - 0.26;
        if (dov && t >= cStart && t < sk.counterHitT + 0.14) {
          const ct = (t - cStart) / 0.4;
          const l = Math.sin(Math.min(1, ct) * Math.PI) * (sk.rangedCounter ? 0.22 : 0.6);
          dov.lungeX = -dirX * l;
          dov.lungeY = -dirY * l;
        }
        if (!sk.fired.counter && t >= (sk.rangedCounter ? cStart : sk.counterHitT - 0.06)) {
          sk.fired.counter = true;
          const counterSfx = r.defenderClassId === 'siege' ? 'siege' : sk.rangedCounter ? 'arrow' : 'attack';
          this.playSfx(counterSfx);
          const text = `-${r.counterDamage}`;
          if (sk.rangedCounter) {
            this.renderer.spawnAnimation({ type: 'counter', fromX: r.toX, fromY: r.toY, toX: r.fromX, toY: r.fromY, damage: r.counterDamage, text }, 0.58);
          } else {
            this.renderer.spawnAnimation({ type: 'slash', x: r.fromX, y: r.fromY, damage: r.counterDamage, text, color: rgb(r.defenderFactionId) }, 0.62);
          }
        }
        if (!sk.fired.counterHit && t >= sk.counterHitT) {
          sk.fired.counterHit = true;
          if (ao) ao.hp = r.attackerAfterHp;
          if (r.killsAttacker) {
            this.playSfx('death');
            this.renderer.spawnAnimation({ type: 'kill_burst', x: r.fromX, y: r.fromY }, 0.7);
            this.renderer.shakeTime = Math.max(this.renderer.shakeTime || 0, 0.28);
          }
        }
      }

      // 5) Big Victory!/Defeat! banner for 1 second on a kill
      if (sk.killT !== null && !sk.fired.banner && t >= sk.killT) {
        sk.fired.banner = true;
        this.showBattleBanner(r);
      }

      // 6) Melee victor marches onto the conquered tile
      if (r.advanced && ao && sk.killT !== null && t >= sk.killT + 0.05) {
        const at = Math.min(1, (t - sk.killT - 0.05) / 0.3);
        ao.x = r.fromX + (r.toX - r.fromX) * at;
        ao.y = r.fromY + (r.toY - r.fromY) * at;
        ao.hop = Math.sin(at * Math.PI) * 0.55;
      }

      if (t >= sk.duration) this.closeBattleCutscene();
    },

    showBattleBanner(r) {
      const banner = document.getElementById('battle-banner');
      if (!banner) return;
      const viewerId = this.ui.viewerPlayerId;
      const attackerWon = Boolean(r.killsDefender);
      const winnerOwner = attackerWon ? r.actorPlayerId : r.defenderOwnerId;
      const loserOwner = attackerWon ? r.defenderOwnerId : r.actorPlayerId;
      // Spectators / uninvolved viewers see the victor's triumph
      const win = winnerOwner === viewerId || loserOwner !== viewerId;
      const winnerName = attackerWon ? r.unitName : r.defenderName;
      const loserName = attackerWon ? r.defenderName : r.unitName;
      const loserIsKing = attackerWon ? r.defenderIsKing : r.isKing;
      document.getElementById('battle-banner-word').textContent = win ? 'Victory!' : 'Defeat!';
      document.getElementById('battle-banner-sub').textContent =
        `${winnerName} ${loserIsKing ? 'captured' : attackerWon ? 'destroyed' : 'defeated'} ${loserName}`;
      banner.className = `battle-banner ${win ? 'win' : 'loss'}`;
      void banner.offsetWidth; // restart the pop animation
      banner.classList.add('show');
    },

    // ======================== "THE GENERAL IS DEAD!" CUTSCENE ========================
    markGeneralDeathsSeen() {
      if (!this.state || !this.state.pendingGeneralDeaths) return;
      for (const ev of this.state.pendingGeneralDeaths) this.seenGeneralDeathIds.add(ev.id);
    },

    // Returns true (and later calls onAllDone) if an unseen General death cutscene is played
    checkPendingGeneralDeaths(onAllDone) {
      if (!this.state || this.recap.active || this.ui.passCurtainFor || this.generalDeathActive || this.ui.spectatorMode) return false;
      const list = (this.state.pendingGeneralDeaths || []).filter((e) => !this.seenGeneralDeathIds.has(e.id));
      if (list.length === 0) return false;
      this.playGeneralDeathCutscene(list, onAllDone);
      return true;
    },

    closeGeneralDeathCutscene() {
      if (!this.generalDeathActive) return;
      this.generalDeathActive = false;
      this.cutsceneActive = false;
      clearInterval(this._gdInterval);
      document.getElementById('general-death-modal').classList.add('hidden');
      const ev = this._gdEvent;
      this._gdEvent = null;
      if (ev) {
        this.seenGeneralDeathIds.add(ev.id);
        // Hot-seat / solo share one screen, so the event is fully consumed; online clients just remember it locally
        if (!this.isOnlineMatch && this.state) ENGINE.consumeGeneralDeath(this.state, ev.id);
      }
      this.updateAllHUD();
      const cb = this._gdOnDone;
      this._gdOnDone = null;
      if (cb) cb();
    },

    playGeneralDeathCutscene(deathEvents, onDone) {
      const list = (Array.isArray(deathEvents) ? deathEvents : [deathEvents]).filter(Boolean);
      if (list.length === 0) {
        if (onDone) onDone();
        return;
      }
      const ev = list[0];
      const rest = list.slice(1);

      this.closeBattleCutscene();
      this.generalDeathActive = true;
      this.cutsceneActive = true;
      this._gdEvent = ev;
      this._gdOnDone = () => {
        if (rest.length > 0) this.playGeneralDeathCutscene(rest, onDone);
        else if (onDone) onDone();
      };

      const modal = document.getElementById('general-death-modal');
      const badge = document.getElementById('gd-badge');
      const scene = document.getElementById('gd-scene');
      const title = document.getElementById('gd-title');
      const sub = document.getElementById('gd-sub');
      const ruleBox = document.getElementById('gd-rule-box');
      const timerFill = document.getElementById('gd-timer-fill');
      const contBtn = document.getElementById('btn-gd-continue');

      const fac = DATA.FACTIONS[ev.ownerFactionId] || DATA.FACTIONS.denmark;
      const killerFac = DATA.FACTIONS[ev.killerFactionId] || null;
      const viewerId = this.ui.viewerPlayerId;
      const viewerLost = ev.ownerId === viewerId;
      const viewerKilled = ev.killerPlayerId && ev.killerPlayerId === viewerId;
      if (ev.x !== undefined) this.renderer.centerOnTile(ev.x, ev.y, true);

      badge.textContent = viewerLost ? '💀👑 YOUR SUPREME GENERAL HAS FALLEN' : viewerKilled ? '⚔️👑 ENEMY GENERAL SLAIN!' : '💀👑 SUPREME GENERAL FALLEN';
      title.textContent = 'The General is Dead!';
      sub.innerHTML = `${fac.emblem} <strong>${this.escapeHtml(ev.ownerName)}</strong>'s Supreme General <strong>"${this.escapeHtml(ev.generalName)}"</strong> ${this.escapeHtml(ev.cause || 'fell in battle')}!`;
      ruleBox.innerHTML = viewerLost
        ? '🚩 Your army has lost its Command Aura. Rally your platoons and avenge your General!'
        : viewerKilled
        ? `🏆 A legendary kill! ${this.escapeHtml(ev.ownerName)}'s army has lost its Command Aura.`
        : `⚔️ ${this.escapeHtml(ev.ownerName)}'s army has lost its Command Aura${killerFac ? ` to ${killerFac.emblem} ${this.escapeHtml(ev.killerName)}` : ''}.`;

      scene.innerHTML = `
        <div class="popup-art-frame sup-art-frame">
          <img class="popup-hero-img" src="assets/events/general_dead.jpg" alt="Fallen Supreme General" />
          <div class="popup-art-vignette"></div>
          <span class="sup-art-faction-ribbon">${fac.emblem} ${this.escapeHtml(ev.ownerName || fac.name)}</span>
          <span class="sup-art-badge-pill">💀 General Fallen</span>
        </div>
      `;
      contBtn.onclick = () => this.closeGeneralDeathCutscene();
      const openedAt = performance.now();
      modal.onclick = (e) => {
        if (e.target === modal && performance.now() - openedAt > 250) this.closeGeneralDeathCutscene();
      };
      modal.classList.remove('hidden');
    },

    // ======================== CAPITAL CAPTURE CUTSCENE ========================
    closeCapitalCutscene() {
      if (!this.capitalCutsceneActive) return;
      this.capitalCutsceneActive = false;
      this.cutsceneActive = false;
      clearInterval(this._ccInterval);
      document.getElementById('capital-cutscene-modal').classList.add('hidden');
      const cb = this._ccOnDone;
      this._ccOnDone = null;
      if (cb) cb();
    },

    playCapitalCaptureCutscene(cap, onDone) {
      if (!cap) {
        if (onDone) onDone();
        return;
      }
      this.closeBattleCutscene();
      this.closeCapitalCutscene();
      this.capitalCutsceneActive = true;
      this.cutsceneActive = true;
      this._ccOnDone = onDone || null;

      const modal = document.getElementById('capital-cutscene-modal');
      const stage = document.getElementById('cc-stage');
      const badge = document.getElementById('cc-badge');
      const scene = document.getElementById('cc-scene');
      const title = document.getElementById('cc-title');
      const sub = document.getElementById('cc-sub');
      const timerFill = document.getElementById('cc-timer-fill');
      const contBtn = document.getElementById('btn-cc-continue');

      const newFac = DATA.FACTIONS[cap.factionId] || DATA.FACTIONS.denmark;
      const oldFac = DATA.FACTIONS[cap.prevFactionId] || { color: '#64748b', colorLight: '#94a3b8', name: 'Rival', emblem: '🏰' };
      const viewerId = this.ui.viewerPlayerId;
      const viewerCaptured = cap.actorPlayerId === viewerId;
      const viewerLost = cap.prevOwnerId === viewerId;

      let origOwnerId = cap.originalOwnerId || null;
      if (!origOwnerId && this.state && Array.isArray(this.state.players)) {
        const origPlayer = this.state.players.find((p) => p.capitalPos && p.capitalPos.x === cap.x && p.capitalPos.y === cap.y);
        if (origPlayer) origOwnerId = origPlayer.id;
      }
      const origPlayer = origOwnerId && this.state ? ENGINE.getPlayer(this.state, origOwnerId) : null;
      const origName = cap.originalOwnerName || (origPlayer ? origPlayer.name : null);
      const isReclaimed = Boolean(cap.isReclaimedOwnCapital || (origOwnerId && origOwnerId === cap.actorPlayerId));
      const viewerHomeCapitalLost = Boolean(viewerLost && (!origOwnerId || origOwnerId === viewerId));
      const viewerLostCapturedCapital = Boolean(viewerLost && origOwnerId && origOwnerId !== viewerId);

      stage.className = `cc-stage ${viewerHomeCapitalLost ? 'cc-lost' : ''}`;
      badge.textContent = viewerHomeCapitalLost
        ? '🚨 CITADEL OVERRUN!'
        : isReclaimed
        ? '🏰 CAPITAL RECLAIMED'
        : `🏰 ${newFac.name.toUpperCase()} CONQUEST`;

      title.textContent = viewerHomeCapitalLost
        ? 'YOUR CAPITAL HAS FALLEN!'
        : isReclaimed
        ? (viewerCaptured ? '🏰 YOU RECLAIMED YOUR CAPITAL!' : `🏰 ${cap.actorName} Reclaimed Their Capital!`)
        : viewerLostCapturedCapital
        ? 'CAPTURED CAPITAL LOST!'
        : '🏰 CAPITAL CAPTURED!';

      if (isReclaimed) {
        sub.innerHTML = viewerCaptured
          ? `<strong>${this.escapeHtml(cap.unitName)}</strong> drove <strong>${this.escapeHtml(cap.prevOwnerName || oldFac.name)}</strong> out and reclaimed your home Capital!`
          : `<strong>${this.escapeHtml(cap.actorName)}</strong>'s ${this.escapeHtml(cap.unitName)} reclaimed their home Capital from <strong>${this.escapeHtml(cap.prevOwnerName || oldFac.name)}</strong>!`;
      } else if (origName && origOwnerId !== cap.prevOwnerId) {
        sub.innerHTML = viewerCaptured
          ? `<strong>${this.escapeHtml(cap.unitName)}</strong> seized <strong>${this.escapeHtml(origName)}</strong>'s Capital from <strong>${this.escapeHtml(cap.prevOwnerName || oldFac.name)}</strong> and raised the <strong>${newFac.emblem} ${newFac.name}</strong> banner!`
          : `<strong>${this.escapeHtml(cap.actorName)}</strong>'s ${this.escapeHtml(cap.unitName)} seized <strong>${this.escapeHtml(origName)}</strong>'s Capital from <strong>${this.escapeHtml(cap.prevOwnerName || oldFac.name)}</strong>!`;
      } else {
        sub.innerHTML = viewerCaptured
          ? `<strong>${this.escapeHtml(cap.unitName)}</strong> stormed <strong>${this.escapeHtml(cap.prevOwnerName || oldFac.name)}</strong>'s Citadel and raised the <strong>${newFac.emblem} ${newFac.name}</strong> banner!`
          : `<strong>${this.escapeHtml(cap.actorName)}</strong>'s ${this.escapeHtml(cap.unitName)} seized <strong>${this.escapeHtml(cap.prevOwnerName || oldFac.name)}</strong>'s Capital!`;
      }

      // Hyper-realistic Capital Capture oil painting with victor faction banner pill
      scene.innerHTML = `
        <div class="popup-art-frame sup-art-frame">
          <img class="popup-hero-img" src="assets/events/capital_capture.jpg" alt="Capital Captured" />
          <div class="popup-art-vignette"></div>
          <span class="sup-art-faction-ribbon">${newFac.emblem} ${this.escapeHtml(newFac.name)}</span>
          <span class="sup-art-badge-pill">${viewerHomeCapitalLost ? '🚨 Citadel Fallen' : isReclaimed ? '🏰 Capital Reclaimed' : '🏰 Citadel Conquered'}</span>
        </div>
      `;
      contBtn.onclick = () => this.closeCapitalCutscene();
      const openedAt = performance.now();
      modal.onclick = (e) => {
        if (e.target === modal && performance.now() - openedAt > 250) this.closeCapitalCutscene();
      };
      modal.classList.remove('hidden');
    },

    // ======================== ROYAL KING JAIL / RESCUE / TRANSFER CUTSCENE ========================
    closeKingCutscene() {
      if (!this.kingCutsceneActive) return;
      this.kingCutsceneActive = false;
      this.cutsceneActive = false;
      clearInterval(this._kcInterval);
      document.getElementById('king-cutscene-modal').classList.add('hidden');
      const cb = this._kcOnDone;
      this._kcOnDone = null;
      if (cb) cb();
    },

    playKingCutscene(kingEvents, onDone) {
      const list = Array.isArray(kingEvents) ? kingEvents.filter(Boolean) : kingEvents ? [kingEvents] : [];
      if (list.length === 0) {
        if (onDone) onDone();
        return;
      }
      const ev = list[0];
      const rest = list.slice(1);
      const nextStep = () => {
        if (rest.length > 0) this.playKingCutscene(rest, onDone);
        else if (onDone) onDone();
      };

      this.closeBattleCutscene();
      this.closeCapitalCutscene();
      this.closeKingCutscene();
      this.kingCutsceneActive = true;
      this.cutsceneActive = true;
      this._kcOnDone = nextStep;

      const modal = document.getElementById('king-cutscene-modal');
      const stage = document.getElementById('kc-stage');
      const badge = document.getElementById('kc-badge');
      const scene = document.getElementById('kc-scene');
      const title = document.getElementById('kc-title');
      const sub = document.getElementById('kc-sub');
      const ruleBox = document.getElementById('kc-rule-box');
      const timerFill = document.getElementById('kc-timer-fill');
      const contBtn = document.getElementById('btn-kc-continue');

      const kingFac = DATA.FACTIONS[ev.kingFactionId] || DATA.FACTIONS.denmark;
      const jailerFac = DATA.FACTIONS[ev.jailerFactionId] || { color: '#64748b', colorLight: '#94a3b8', emblem: '🏰', name: 'Enemy' };
      const capName = this.escapeHtml(ev.jailCapitalName || 'the Capital');

      if (ev.type === 'rescued') {
        stage.className = 'kc-stage kc-rescued';
        badge.textContent = '👑 ROYAL RESCUE!';
        title.textContent = `${ev.kingName} IS FREE!`;
        sub.innerHTML = `<strong>${kingFac.emblem} ${this.escapeHtml(ev.kingOwnerName)}</strong> captured <strong>${capName}</strong> and shattered the Royal Jail!`;
        ruleBox.innerHTML = `<strong>King Recovered:</strong> ${this.escapeHtml(ev.kingName)} has returned to the battlefield at full health ready to lead your empire!`;
      } else if (ev.type === 'transferred') {
        stage.className = 'kc-stage kc-transferred';
        badge.textContent = '⛓️ CAPTIVE KING TRANSFERRED';
        title.textContent = `${ev.kingName} MOVED TO NEW JAIL!`;
        sub.innerHTML = `<strong>${jailerFac.emblem} ${this.escapeHtml(ev.jailerName)}</strong> seized the Citadel and moved <strong>${this.escapeHtml(ev.kingOwnerName)}'s King</strong> into <strong>${capName} Jail</strong>!`;
        ruleBox.innerHTML = `<strong>Rescue Rule:</strong> ${this.escapeHtml(ev.kingName)} can only be freed if <strong>${this.escapeHtml(ev.kingOwnerName)}</strong> captures <strong>${capName}</strong>!`;
      } else {
        const bounty = ev.bountyGold || DATA.KING_CAPTURE_GOLD || 20;
        stage.className = 'kc-stage kc-jailed';
        badge.textContent = `⛓️ ROYAL KING CAPTURED · 💰 +${bounty} GOLD!`;
        title.textContent = `${ev.kingName} LOCKED IN JAIL!`;
        sub.innerHTML = `<strong>${jailerFac.emblem} ${this.escapeHtml(ev.jailerName)}</strong> captured <strong>${kingFac.emblem} ${this.escapeHtml(ev.kingOwnerName)}'s King</strong>, earned <strong>💰 +${bounty} Gold</strong>, and imprisoned him inside <strong>${capName}</strong>!`;
        ruleBox.innerHTML = `<strong>Capital Jail Rule:</strong> A captured King can <strong>only</strong> be rescued by capturing <strong>${capName}</strong>. If a third empire captures that Capital first, the King will be transferred to <em>their</em> Capital Jail!`;
      }

      const isRescued = ev.type === 'rescued';
      const kcArt = isRescued
        ? 'assets/events/king_rescued.jpg'
        : ev.type === 'transferred'
        ? 'assets/events/king_transferred.jpg'
        : 'assets/events/king_jailed.jpg';
      const kcAlt = isRescued
        ? 'Royal King Rescued'
        : ev.type === 'transferred'
        ? 'Captive King Transferred'
        : 'Royal King Imprisoned';
      const kcPill = isRescued
        ? `${kingFac.emblem} Rescued`
        : `${jailerFac.emblem} ${ev.type === 'transferred' ? 'Transferred' : 'Imprisoned'}`;
      scene.innerHTML = `
        <div class="popup-art-frame sup-art-frame">
          <img class="popup-hero-img" src="${kcArt}" alt="${kcAlt}" />
          <div class="popup-art-vignette"></div>
          <span class="sup-art-faction-ribbon">${kingFac.emblem} ${this.escapeHtml(ev.kingOwnerName || kingFac.name)}</span>
          <span class="sup-art-badge-pill">${kcPill}</span>
        </div>
      `;
      contBtn.onclick = () => this.closeKingCutscene();
      const openedAt = performance.now();
      modal.onclick = (e) => {
        if (e.target === modal && performance.now() - openedAt > 250) this.closeKingCutscene();
      };
      modal.classList.remove('hidden');
    },

    openVillageNameModal(cap, onDone) {
      if (!cap) {
        if (onDone) onDone();
        return;
      }
      const isCapital = cap.objective === 'capital';
      const modal = document.getElementById('village-name-modal');
      const modalTitle = document.getElementById('village-modal-title');
      const nameLabel = document.getElementById('village-name-label');
      const input = document.getElementById('village-name-input');
      const sub = document.getElementById('village-capture-sub');
      const randBtn = document.getElementById('btn-random-village-name');
      const confirmBtn = document.getElementById('btn-confirm-village-name');

      const fac = DATA.FACTIONS[cap.factionId] || DATA.FACTIONS.denmark;
      const pool = isCapital
        ? [
            `New ${fac.name}`,
            `${fac.name} Citadel`,
            'Valhalla Keep',
            'Ironcrown Citadel',
            'Sunspire Hold',
            'Sovereign Bastion',
            'Stormwatch Keep',
            'Golden Acropolis',
          ]
        : (fac.villageNames || ['Frontier Hold', 'Oakridge', 'Riverwatch', 'Highstead']);
      const usedNames = new Set(
        Object.values(this.state.tiles)
          .filter((t) => t.siteName)
          .map((t) => t.siteName)
      );
      const suggested = isCapital
        ? (pool.find((n) => !usedNames.has(n)) || `New ${fac.name} Keep`)
        : (cap.existingName
          || pool.find((n) => !usedNames.has(n))
          || `${pool[Math.abs(cap.x + cap.y) % pool.length]} ${Math.abs(cap.x) + 1}`);

      const artBox = document.getElementById('village-capture-art');
      if (artBox) {
        const capArt = isCapital ? 'assets/events/capital_capture.jpg' : 'assets/events/village_captured.jpg';
        artBox.innerHTML = `
          <img class="popup-hero-img" src="${capArt}" alt="${isCapital ? 'Capital Conquered' : 'Village Captured'}" />
          <div class="popup-art-vignette"></div>
          <span class="sup-art-faction-ribbon">${fac.emblem} ${this.escapeHtml(fac.name)}</span>
          <span class="sup-art-badge-pill">${isCapital ? '🏰 Citadel Claimed' : '🏘️ Frontier Village'}</span>
        `;
      }
      if (modalTitle) modalTitle.textContent = isCapital ? '🏰 Rename Conquered Capital!' : '🏘️ Village Captured!';
      if (nameLabel) nameLabel.textContent = isCapital ? 'New Capital Name' : 'Village Name';
      confirmBtn.textContent = isCapital ? '🏰 Rename Capital' : '🚩 Claim & Name Village';
      sub.innerHTML = isCapital
        ? `<strong>${this.escapeHtml(cap.unitName)}</strong> conquered <strong>${this.escapeHtml(cap.existingName || 'an enemy Capital')}</strong> (+5 Gold/turn)! Give your new Citadel a name—it will appear on the map and in your deploy dropdown.`
        : `<strong>${this.escapeHtml(cap.unitName)}</strong> captured a Frontier Village (+3 Gold/turn)! Give it a name so you can pick it when deploying new platoons.`;
      input.value = suggested;

      randBtn.onclick = () => {
        const pre = ['North', 'West', 'Sun', 'Iron', 'Oak', 'Stone', 'Storm', 'Silver', 'High', 'Crown'];
        const suf = isCapital
          ? [' Citadel', ' Keep', ' Bastion', ' Stronghold', ' Spire', ' Crown']
          : ['hold', 'haven', 'vale', 'stead', 'watch', 'ford', 'crest', 'glen', 'port', 'spire'];
        input.value = Math.random() < 0.45
          ? pool[Math.floor(Math.random() * pool.length)]
          : `${pre[Math.floor(Math.random() * pre.length)]}${suf[Math.floor(Math.random() * suf.length)]}`;
        input.focus();
      };

      const finish = () => {
        const chosenName = input.value.trim() || suggested;
        ENGINE.nameObjective(this.state, cap.x, cap.y, chosenName);
        modal.classList.add('hidden');
        this.showToast(`${isCapital ? '🏰' : '🏘️'} "${chosenName}" added to your deploy locations!`, 'success');
        if (onDone) onDone();
      };

      confirmBtn.onclick = finish;
      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish();
        }
      };

      modal.classList.remove('hidden');
      setTimeout(() => {
        input.focus();
        input.select();
      }, 30);
    },

    syncViewerPlayer() {
      if (!this.state) return;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (this.isOnlineMatch && this.onlineMyPlayerId) {
        if (this.onlineMyPlayerId === 'spectator') {
          this.ui.viewerPlayerId = (curr && curr.id) || this.state.players[0].id;
          return;
        }
        // Hybrid pass-and-play: host can view/play unclaimed local human seats on their turn
        if (this.isRoomHost && curr && !curr.isBot && !this.isSeatClaimedByOther(curr.id)) {
          this.ui.viewerPlayerId = curr.id;
          return;
        }
        this.ui.viewerPlayerId = this.onlineMyPlayerId;
        return;
      }
      if (curr && !curr.isBot) {
        this.ui.viewerPlayerId = curr.id;
      } else {
        const firstHuman = this.state.players.find((p) => !p.isBot && !p.eliminated) || this.state.players[0];
        this.ui.viewerPlayerId = firstHuman.id;
      }
    },

    centerOnPlayerCapital(playerId, smooth) {
      if (this.ui.activeWorldId !== 'overworld') {
        this.ui.activeWorldId = 'overworld';
        this.updateUnderworldBanner();
      }
      const p = ENGINE.getPlayer(this.state, playerId);
      if (p && p.capitalPos) {
        this.renderer.centerOnTile(p.capitalPos.x, p.capitalPos.y, smooth);
      }
    },

    focusOnFactionStart(playerId, smooth) {
      if (!this.state || !playerId) return;
      const p = ENGINE.getPlayer(this.state, playerId);
      if (!p) return;

      // Focus priority: owned Capital -> living unjailed Royal King -> living Supreme General -> home capitalPos
      const ownedCap = ENGINE.getPrimaryCapitalTile ? ENGINE.getPrimaryCapitalTile(this.state, playerId) : null;
      if (ownedCap) {
        if (this.ui.activeWorldId !== 'overworld') {
          this.ui.activeWorldId = 'overworld';
          this.updateUnderworldBanner();
        }
        this.renderer.centerOnTile(ownedCap.x, ownedCap.y, smooth !== false);
        return;
      }

      const king = this.state.units.find(
        (u) => u.hp > 0 && u.ownerId === playerId && u.isKing && !u.jailedByPlayerId
      );
      if (king) {
        const kw = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(king) : 'overworld';
        if (this.ui.activeWorldId !== kw) {
          this.ui.activeWorldId = kw;
          this.updateUnderworldBanner();
        }
        this.renderer.centerOnTile(king.x, king.y, smooth !== false);
        return;
      }

      const gen = ENGINE.getPlayerGeneral ? ENGINE.getPlayerGeneral(this.state, playerId) : null;
      if (gen) {
        const gw = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(gen) : 'overworld';
        if (this.ui.activeWorldId !== gw) {
          this.ui.activeWorldId = gw;
          this.updateUnderworldBanner();
        }
        this.renderer.centerOnTile(gen.x, gen.y, smooth !== false);
        return;
      }

      if (p.capitalPos) {
        this.centerOnPlayerCapital(playerId, smooth !== false);
      }
    },

    isMyTurnToControl() {
      if (!this.state || this.state.setupPhase || this.state.winnerId || this.recap.active || this.cutsceneActive) return false;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!curr || curr.isBot) return false;
      if (this.isOnlineMatch && this.onlineMyPlayerId) {
        if (this.onlineMyPlayerId === 'spectator') return false;
        if (curr.id === this.onlineMyPlayerId) return true;
        if (this.isRoomHost && !this.isSeatClaimedByOther(curr.id)) return true;
        return false;
      }
      return true;
    },

    // ======================== SELECTION & INTERACTION ========================
    clearSelection() {
      this.ui.selectedUnitId = null;
      this.ui.reachableTiles = null;
      this.ui.attackableUnitIds = [];
      this.ui.actionMode = null;
      this.ui.embarkTiles = [];
      this.ui.specialTargets = [];
      this.renderUnitMapActions();
    },

    selectUnit(unit) {
      const uWorld = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(unit) : (unit.worldId || 'overworld');
      if (this.ui.activeWorldId !== uWorld) {
        this.ui.activeWorldId = uWorld;
        this.renderer.centerOnTile(unit.x, unit.y);
      }
      this.ui.selectedUnitId = unit.id;
      this.ui.selectedTile = { x: unit.x, y: unit.y };
      this.ui.actionMode = null;
      this.ui.embarkTiles = [];
      this.ui.specialTargets = [];

      if (this.isMyTurnToControl() && unit.ownerId === ENGINE.getCurrentPlayer(this.state).id && !unit.autonomous && !unit.isGiant) {
        this.ui.reachableTiles = ENGINE.getReachableTiles(this.state, unit);
        this.ui.embarkTiles = ENGINE.canEmbarkShip(this.state, unit)
          ? ENGINE.getAdjacentOceanTiles(this.state, unit)
          : [];
        this.ui.embarkCost = ENGINE.getShipCostForUnit(this.state, unit);
        this.ui.attackableUnitIds = this.state.units
          .filter((e) => ENGINE.canAttackTarget(this.state, unit, e))
          .map((e) => e.id);
      } else {
        this.ui.reachableTiles = null;
        this.ui.embarkTiles = [];
        this.ui.attackableUnitIds = [];
      }
      this.updateUnderworldBanner();
      this.updateInspector();
    },

    setActionMode(mode) {
      const unit = ENGINE.getUnit(this.state, this.ui.selectedUnitId);
      if (!unit || !this.isMyTurnToControl()) return;

      if (this.ui.actionMode === mode) {
        this.selectUnit(unit);
        return;
      }

      const wid = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(unit) : 'overworld';
      this.ui.actionMode = mode;
      this.ui.reachableTiles = null;
      this.ui.attackableUnitIds = [];
      this.ui.embarkTiles = [];
      this.ui.specialTargets = [];

      if (mode === 'sabotage') {
        this.ui.specialTargets = ENGINE.getSabotageTargets(this.state, unit).map((e) => ({ x: e.x, y: e.y, id: e.id }));
        this.showToast('Click a purple-highlighted enemy to Sabotage (-2 DEF, -1 SPD)!', 'info');
      } else if (mode === 'heal') {
        this.ui.specialTargets = ENGINE.getHealTargets(this.state, unit).map((a) => ({ x: a.x, y: a.y, id: a.id }));
        this.showToast('Click a green-highlighted ally to Heal (+6 HP)!', 'info');
      } else if (mode === 'trial_power') {
        const pwr = ENGINE.getUnitTrialPower ? ENGINE.getUnitTrialPower(unit) : null;
        const vis = ENGINE.getWorldVisible(this.state, unit.ownerId, wid);
        const maxR = (pwr && pwr.range) || 3;
        this.ui.specialTargets = this.state.units
          .filter((e) => e.hp > 0 && e.ownerId !== unit.ownerId && !e.inCave && ENGINE.getUnitWorldId(e) === wid && vis[tileKey(e.x, e.y)] && ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= maxR)
          .map((e) => ({ x: e.x, y: e.y, id: e.id }));
        this.showToast(`${pwr ? pwr.icon : '⚡'} Select an enemy within ${maxR} tiles to strike with ${pwr ? pwr.activeName : 'Olympian Power'}!`, 'info');
      } else if (mode === 'hades_drain') {
        const pwr = unit.hadesPower;
        const maxR = (pwr && pwr.range) || 4;
        const tiles = [];
        for (let dy = -maxR; dy <= maxR; dy++) {
          for (let dx = -maxR; dx <= maxR; dx++) {
            const t = ENGINE.getTile(this.state, unit.x + dx, unit.y + dy, 'overworld');
            if (t) tiles.push({ x: t.x, y: t.y });
          }
        }
        this.ui.specialTargets = tiles;
        this.showToast('💀 Hover to aim the 4×4 Stygian Drain zone over enemies, then click to cast! (Single-use)', 'info');
      } else if (mode === 'god_power') {
        const power = ENGINE.getGeneralPower(unit);
        const label = (power && (power.activeName || power.name)) || 'Supreme Power';
        if (power && power.active === 'thunderbolt') {
          const vis = ENGINE.getWorldVisible(this.state, unit.ownerId, wid);
          this.ui.specialTargets = this.state.units
            .filter((e) => e.hp > 0 && e.ownerId !== unit.ownerId && !e.inShip && !e.inCave && ENGINE.getUnitWorldId(e) === wid && vis[tileKey(e.x, e.y)] && ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 3)
            .map((e) => ({ x: e.x, y: e.y, id: e.id }));
          this.showToast(`${power.icon} Select an enemy within 3 tiles to strike with ${label}!`, 'info');
        } else if (power && power.active === 'solar_flare') {
          const tiles = [];
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const t = ENGINE.getTile(this.state, unit.x + dx, unit.y + dy, wid);
              if (t) tiles.push({ x: t.x, y: t.y });
            }
          }
          this.ui.specialTargets = tiles;
          this.showToast(`${power.icon} Click any tile within 3 tiles to cast ${label}!`, 'info');
        }
      }
      this.updateInspector();
    },

    async handleTileClick(tx, ty) {
      if (!this.state || this.ui.passCurtainFor) return;
      if (this.skirmish) {
        // Tap during the 1s on-map skirmish = skip straight to the result
        this.closeBattleCutscene();
        return;
      }
      if (
        this.cutsceneActive ||
        (this.bossTrialState && this.bossTrialState.active) ||
        (this.caveDungeonState && this.caveDungeonState.active) ||
        (this.boulderDodgeState && this.boulderDodgeState.active)
      ) return;
      const wid = this.ui.activeWorldId || 'overworld';
      const tile = ENGINE.getTile(this.state, tx, ty, wid);
      if (!tile) return;

      if (this.state.setupPhase === 'placing_capitals') {
        await this.handleBattleSetupTileClick(tx, ty);
        return;
      }

      const selectedUnit = this.ui.selectedUnitId ? ENGINE.getUnit(this.state, this.ui.selectedUnitId) : null;

      // Handle special targeting modes first
      if (selectedUnit && this.ui.actionMode && this.isMyTurnToControl()) {
        if (this.ui.actionMode === 'sabotage') {
          const target = this.ui.specialTargets.find((t) => t.x === tx && t.y === ty);
          if (target) {
            const res = ENGINE.sabotageAction(this.state, selectedUnit.id, target.id);
            if (res.ok) {
              this.playSfx('spy');
              this.selectUnit(selectedUnit);
              await this.afterPlayerAction();
              return;
            }
          }
        } else if (this.ui.actionMode === 'heal') {
          const target = this.ui.specialTargets.find((t) => t.x === tx && t.y === ty);
          if (target) {
            const res = ENGINE.healAction(this.state, selectedUnit.id, target.id);
            if (res.ok) {
              this.playSfx('heal');
              this.selectUnit(selectedUnit);
              await this.afterPlayerAction();
              return;
            }
          }
        } else if (this.ui.actionMode === 'hades_drain') {
          const res = ENGINE.useHadesPower(this.state, selectedUnit.id, tx, ty);
          if (res.ok) {
            this.playSfx('god_power');
            this.showToast(
              `💀 Stygian Drain hit ${res.hitCount} foe${res.hitCount === 1 ? '' : 's'} (-${res.totalDrained} HP total${res.healed > 0 ? `, +${res.healed} HP healed` : ''})!`,
              'success'
            );
            if (res.spawnedGiants && res.spawnedGiants.length > 0) {
              this.playSfx('horn');
              for (const g of res.spawnedGiants) {
                this.showToast(`🗿 COLOSSUS AWAKENS! ${g.name} spawned near ${g.assignedSiteName}!`, 'success');
              }
            }
            this.selectUnit(selectedUnit);
            const afterGeneral = () => {
              if (res.kingEvents && res.kingEvents.length > 0) {
                this.playKingCutscene(res.kingEvents, () => this.afterPlayerAction());
              } else {
                this.afterPlayerAction();
              }
            };
            if (!this.checkPendingGeneralDeaths(afterGeneral)) afterGeneral();
            return;
          } else {
            this.playSfx('error');
            this.showToast(res.error, 'error');
          }
        } else if (this.ui.actionMode === 'trial_power') {
          const res = ENGINE.useTrialPower(this.state, selectedUnit.id, tx, ty);
          if (res.ok) {
            this.playSfx('god_power');
            this.showToast(`${res.icon} ${res.powerName} dealt ${res.damage} piercing damage!`, 'success');
            if (res.spawnedGiants && res.spawnedGiants.length > 0) {
              this.playSfx('horn');
              for (const g of res.spawnedGiants) {
                this.showToast(`🗿 COLOSSUS AWAKENS! ${g.name} spawned near ${g.assignedSiteName}!`, 'success');
              }
            }
            this.selectUnit(selectedUnit);
            const afterGeneral = () => {
              if (res.kingEvents && res.kingEvents.length > 0) {
                this.playKingCutscene(res.kingEvents, () => this.afterPlayerAction());
              } else {
                this.afterPlayerAction();
              }
            };
            if (!this.checkPendingGeneralDeaths(afterGeneral)) afterGeneral();
            return;
          } else {
            this.playSfx('error');
            this.showToast(res.error, 'error');
          }
        } else if (this.ui.actionMode === 'god_power') {
          const res = ENGINE.useGodPower(this.state, selectedUnit.id, tx, ty);
          if (res.ok) {
            this.playSfx('god_power');
            if (res.spawnedGiants && res.spawnedGiants.length > 0) {
              this.playSfx('horn');
              for (const g of res.spawnedGiants) {
                this.showToast(`🗿 COLOSSUS AWAKENS! ${g.name} spawned near ${g.assignedSiteName} to guard your realm!`, 'success');
              }
            }
            this.selectUnit(selectedUnit);
            const afterGeneral = () => {
              if (res.kingEvents && res.kingEvents.length > 0) {
                this.playKingCutscene(res.kingEvents, () => this.afterPlayerAction());
              } else {
                this.afterPlayerAction();
              }
            };
            if (!this.checkPendingGeneralDeaths(afterGeneral)) afterGeneral();
            return;
          } else {
            this.playSfx('error');
            this.showToast(res.error, 'error');
          }
        }
        // Cancel mode if clicked elsewhere
        this.playSfx('tile');
        this.selectUnit(selectedUnit);
        return;
      }

      const clickedUnit = ENGINE.getUnitAt(this.state, tx, ty, wid);
      const vis = ENGINE.getWorldVisible ? ENGINE.getWorldVisible(this.state, this.ui.viewerPlayerId, wid) : (this.state.visible[this.ui.viewerPlayerId] || {});
      const unitVisible = clickedUnit && (this.ui.spectatorMode || clickedUnit.ownerId === this.ui.viewerPlayerId || vis[tileKey(tx, ty)]);

      // Attack if clicked an attackable enemy
      if (selectedUnit && unitVisible && this.ui.attackableUnitIds.includes(clickedUnit.id)) {
        const res = ENGINE.attackUnit(this.state, selectedUnit.id, clickedUnit.id);
        if (res.ok) {
          const finishAttack = async () => {
            if (res.spawnedGiants && res.spawnedGiants.length > 0) {
              this.playSfx('horn');
              for (const g of res.spawnedGiants) {
                const gOwner = ENGINE.getPlayer(this.state, g.ownerId);
                this.showToast(`🗿 COLOSSUS AWAKENS! ${gOwner ? gOwner.name + "'s " : ''}${g.name} spawned near ${g.assignedSiteName}!`, 'success');
              }
            } else if (res.nativeRecruit) {
              this.playSfx('capture');
              const nCls = DATA.CLASSES[res.nativeRecruit.classId];
              this.showToast(`⛺ Native Peoples joined your empire as "${res.nativeRecruit.name}" (${nCls.name})!`, 'success');
            } else if (res.goldBounty > 0) {
              this.playSfx('gold');
              this.showToast(`💰 Claimed a Gold Bounty (+${res.goldBounty} Gold)!`, 'success');
            }
            if (selectedUnit.hp > 0) this.selectUnit(selectedUnit);
            else this.clearSelection();
            await this.afterPlayerAction();
          };
          const afterCapitalOrVillage = () => {
            const maybeRenameCapital = () => {
              if (res.capitalCapture && !this.state.winnerId) {
                this.openVillageNameModal(res.capitalCapture, finishAttack);
              } else {
                finishAttack();
              }
            };
            if (res.kingEvents && res.kingEvents.length > 0) {
              this.playKingCutscene(res.kingEvents, maybeRenameCapital);
            } else {
              maybeRenameCapital();
            }
          };
          this.playBattleCutscene(res.battleReport, () => {
            const afterGeneral = () => {
              if (res.capitalCapture) {
                this.playSfx('capture');
                this.playCapitalCaptureCutscene(res.capitalCapture, afterCapitalOrVillage);
              } else if (res.villageCapture) {
                this.playSfx('capture');
                this.openVillageNameModal(res.villageCapture, afterCapitalOrVillage);
              } else {
                afterCapitalOrVillage();
              }
            };
            if (!this.checkPendingGeneralDeaths(afterGeneral)) afterGeneral();
          });
          return;
        }
      }

      // Direct shoreline embark: clicking a highlighted adjacent water tile embarks on a Ship and ends the unit's turn
      if (
        selectedUnit &&
        !this.ui.actionMode &&
        wid === 'overworld' &&
        this.ui.embarkTiles &&
        this.ui.embarkTiles.some((t) => t.x === tx && t.y === ty)
      ) {
        const res = ENGINE.embarkShip(this.state, selectedUnit.id, tx, ty);
        if (res.ok) {
          this.playSfx('ship');
          this.animateOwnMove(selectedUnit.id, res.fromX, res.fromY, res.toX, res.toY);
          this.showToast(
            `⛵ ${selectedUnit.name} embarked on a Ship${res.cost === 0 ? ' (Free!)' : ` (-${res.cost}g)`} — turn ended.`,
            'info'
          );
          this.selectUnit(selectedUnit);
          if (res.bossTrial) {
            this.openBossTrialModal(res.bossTrial, () => this.afterPlayerAction());
          } else {
            await this.afterPlayerAction();
          }
          return;
        }
      }

      // Move if clicked a reachable tile
      if (selectedUnit && this.ui.reachableTiles && this.ui.reachableTiles[tileKey(tx, ty)] !== undefined) {
        const wasInShip = Boolean(selectedUnit.inShip);
        const res = ENGINE.moveUnit(this.state, selectedUnit.id, tx, ty);
        if (res.ok) {
          this.playSfx(
            res.capitalCapture || res.villageCapture
              ? 'capture'
              : res.goldBounty > 0
              ? 'gold'
              : res.enteredUnderworld || res.exitedUnderworld
              ? 'god_power'
              : wasInShip || selectedUnit.inShip
              ? 'ship'
              : 'move'
          );
          if (!res.enteredUnderworld && !res.exitedUnderworld) {
            this.animateOwnMove(selectedUnit.id, res.fromX, res.fromY, res.toX, res.toY);
          }
          if (res.caveBlockedKing) {
            this.showToast('👑 Royal Kings cannot risk entering perilous Mountain Caves!', 'info');
          } else if (res.exitedUnderworld) {
            this.switchWorldView('overworld', res.exitedUnderworld.x, res.exitedUnderworld.y);
            this.showToast(`☀️ Emerged on the Overworld at ${res.exitedUnderworld.siteName}!`, 'success');
          } else if (res.underwearChanged) {
            this.showToast(`🩲 ${selectedUnit.name} changed into fresh underwear and is ready to battle again!`, 'success');
          } else if (res.nativeRecruit) {
            this.playSfx('capture');
            const nCls = DATA.CLASSES[res.nativeRecruit.classId];
            this.showToast(`⛺ Native Peoples joined your empire as "${res.nativeRecruit.name}" (${nCls.name})!`, 'success');
          } else if (res.goldBounty > 0) {
            this.showToast(`💰 Claimed a Gold Bounty (+${res.goldBounty} Gold)!`, 'success');
          } else if (res.expanded && res.expanded.length > 0) {
            this.showToast(`🗺️ Frontier Expanded! +${res.expanded.length} new chunk${res.expanded.length > 1 ? 's' : ''} generated!`, 'success');
          }
          if (!res.enteredUnderworld) {
            this.selectUnit(selectedUnit);
          }
          const afterMoveCap = () => {
            const maybeRenameCapital = () => {
              if (res.capitalCapture && !this.state.winnerId) {
                this.openVillageNameModal(res.capitalCapture, () => this.afterPlayerAction());
              } else {
                this.afterPlayerAction();
              }
            };
            if (res.kingEvents && res.kingEvents.length > 0) {
              this.playKingCutscene(res.kingEvents, maybeRenameCapital);
            } else {
              maybeRenameCapital();
            }
          };
          if (res.enteredUnderworld && (res.enteredUnderworld.boulderDodge || this.shouldUseCaveClimbNow())) {
            this.openBoulderDodge(selectedUnit.id, res.enteredUnderworld, afterMoveCap);
          } else if (res.enteredUnderworld) {
            this.openCaveDungeon(selectedUnit.id, res.enteredUnderworld, afterMoveCap);
          } else if (res.bossTrial) {
            this.openBossTrialModal(res.bossTrial, afterMoveCap);
          } else if (res.capitalCapture) {
            this.playCapitalCaptureCutscene(res.capitalCapture, afterMoveCap);
          } else if (res.villageCapture) {
            this.openVillageNameModal(res.villageCapture, afterMoveCap);
          } else if (res.landedOnCave && ENGINE.canEnterCave(this.state, selectedUnit)) {
            this.openCaveEntryModal(selectedUnit, afterMoveCap);
          } else if (res.landedOnCave && (selectedUnit.isKing || selectedUnit.isGeneral)) {
            this.showToast('👑 Kings and Supreme Generals do not work in the mines!', 'info');
            afterMoveCap();
          } else {
            afterMoveCap();
          }
          return;
        }
      }

      // Clicking an owned Capital or Village opens Enlist defaulted to that location!
      const clickViewer = ENGINE.getPlayer(this.state, this.ui.viewerPlayerId) || ENGINE.getCurrentPlayer(this.state);
      const isOwnSettlement =
        wid === 'overworld' &&
        this.isMyTurnToControl() &&
        clickViewer &&
        tile.ownerId === clickViewer.id &&
        (tile.objective === 'capital' || tile.objective === 'village');
      const enlistCheck = isOwnSettlement ? this.canPlayerEnlistAny(clickViewer) : { ok: false, reason: '' };
      const isMyEnlistBase = isOwnSettlement && enlistCheck.ok;

      const exp = ENGINE.getWorldExplored ? ENGINE.getWorldExplored(this.state, this.ui.viewerPlayerId, wid) : (this.state.explored[this.ui.viewerPlayerId] || {});
      const isExploredCave = wid === 'overworld' && tile.objective === 'cave' && (this.ui.spectatorMode || Boolean(exp[tileKey(tx, ty)]));

      // Otherwise select clicked unit or inspect tile
      if (unitVisible) {
        if (isMyEnlistBase && this.ui.selectedUnitId === clickedUnit.id) {
          this.playSfx('select');
          this.ui.selectedTile = { x: tx, y: ty };
          this.openEnlistModal(tileKey(tx, ty));
          return;
        }
        if (wid === 'overworld' && tile.objective === 'cave' && this.ui.selectedUnitId === clickedUnit.id && ENGINE.canEnterCave(this.state, clickedUnit)) {
          this.playSfx('select');
          this.openCaveEntryModal(clickedUnit, () => this.afterPlayerAction());
          return;
        }
        this.playSfx('select');
        this.selectUnit(clickedUnit);
      } else {
        this.playSfx('tile');
        this.clearSelection();
        this.ui.selectedTile = { x: tx, y: ty };
        this.updateInspector();
        if (isMyEnlistBase) {
          this.openEnlistModal(tileKey(tx, ty));
        } else if (isOwnSettlement && enlistCheck.reason) {
          this.showToast(enlistCheck.reason, 'info');
        } else if (isExploredCave) {
          this.openCaveOverviewModal(tx, ty);
        }
      }
    },

    async afterPlayerAction() {
      this.updateAllHUD();
      if (this.isOnlineMatch) {
        try {
          await this.network.pushState(this.state);
        } catch (err) {
          this.showToast(`Sync error: ${err.message}`, 'error');
        }
      }
      if (this.state.winnerId) {
        this.showVictoryModal();
      }
    },

    async handleEndTurn() {
      if (!this.isMyTurnToControl()) return;
      const prevPlayer = ENGINE.getCurrentPlayer(this.state);
      // Mark current player's own history as already seen before ending turn
      this.lastRecapSeqByPlayer[prevPlayer.id] = this.state.historySeq || 0;

      const res = ENGINE.endTurn(this.state);
      if (!res.ok) return;
      this.playSfx('turn');

      if (res.eruptions && res.eruptions.length > 0) {
        this.playSfx('volcano');
        this.showToast(`🌋 ${res.eruptions.length} Volcano${res.eruptions.length > 1 ? 'es' : ''} erupted!`, 'error');
      }
      if (res.hordeRaid) {
        this.playSfx('horn');
        const hits = res.hordeRaid.victims ? res.hordeRaid.victims.length : 0;
        this.showToast(
          `${res.hordeRaid.icon} ${res.hordeRaid.tribeName} RAID! ${res.hordeRaid.riderCount} warbands swept across the map${hits > 0 ? ` (${hits} struck!)` : '!'}`,
          'error'
        );
      }

      this.clearSelection();
      if (this.isOnlineMatch) {
        try {
          await this.network.pushState(this.state);
        } catch (err) {
          this.showToast(`Sync error: ${err.message}`, 'error');
        }
      }

      if (this.state.winnerId) {
        this.updateAllHUD();
        this.showVictoryModal();
        return;
      }

      const continueAfterHumanEnd = () => {
        if (!this.state || this.state.winnerId) return;
        const next = ENGINE.getCurrentPlayer(this.state);
        const humanCount = this.state.players.filter((p) => !p.isBot && !p.eliminated).length;

        // Local Pass-and-Play privacy curtain so Stratego hidden units stay secret!
        if (!this.isOnlineMatch && humanCount >= 2 && !next.isBot && next.id !== prevPlayer.id) {
          this.showPassCurtain(next);
        } else {
          this.syncViewerPlayer();
          this.updateAllHUD();
          if (next.isBot) {
            this.maybeRunBotTurn();
          } else if (!this.isOnlineMatch || this.isMyTurnToControl()) {
            const played = this.startTurnRecap(this.ui.viewerPlayerId);
            if (!played) {
              this.focusOnFactionStart(next.id, true);
              this.checkPendingEncounters();
            }
          }
        }
      };

      if (res.hordeRaid && !this.ui.spectatorMode && !this.state.winnerId) {
        this.syncViewerPlayer();
        this.updateAllHUD();
        this._afterHordeRaidContinue = continueAfterHumanEnd;
        if (this.checkPendingHordeRaids()) return;
        this._afterHordeRaidContinue = null;
      }

      continueAfterHumanEnd();
    },

    showPassCurtain(nextPlayer) {
      this.ui.passCurtainFor = nextPlayer.id;
      const curtain = document.getElementById('pass-curtain');
      const fac = DATA.FACTIONS[nextPlayer.factionId];
      document.getElementById('pass-player-title').textContent = `${fac.emblem} ${nextPlayer.name}'s Turn`;
      document.getElementById('pass-player-sub').textContent = `${fac.name} (${fac.subtitle}) — Pass the device before revealing fog of war.`;
      curtain.classList.remove('hidden');
    },

    dismissPassCurtain() {
      this.ui.passCurtainFor = null;
      document.getElementById('pass-curtain').classList.add('hidden');
      this.syncViewerPlayer();
      this.updateAllHUD();
      const played = this.startTurnRecap(this.ui.viewerPlayerId);
      if (!played) {
        this.focusOnFactionStart(this.ui.viewerPlayerId, true);
        this.checkPendingEncounters();
      }
    },

    maybeRunBotTurn() {
      if (!this.state || this.state.setupPhase || this.state.winnerId) return;
      if (this.hordeModalActive || this._hordeAnimWaitTimer || this._hordePostAnimDelayPending) return;
      let curr = ENGINE.getCurrentPlayer(this.state);
      // In Spectator Mode, if current player is an eliminated human, advance to next living bot
      if (this.ui.spectatorMode && curr && (!curr.isBot || curr.eliminated)) {
        ENGINE.endTurn(this.state);
        curr = ENGINE.getCurrentPlayer(this.state);
      }
      if (!curr || !curr.isBot) return;

      // In online matches, only the host (first human player) runs bot turns to avoid double execution
      if (this.isOnlineMatch) {
        const hostHuman = this.state.players.find((p) => !p.isBot);
        if (hostHuman && this.onlineMyPlayerId !== hostHuman.id) return;
      }

      if (this.ui.spectatorMode) {
        this.focusOnFactionStart(curr.id, true);
      }

      const stepDelay = this.ui.spectatorMode ? 520 : 260;

      if (this.botTimer) {
        clearTimeout(this.botTimer);
        this.botTimer = null;
      }
      this.botTimer = setTimeout(async () => {
        if (!this.state || this.state.winnerId) return;
        AI.runBotTurn(this.state);
        const botEndRes = ENGINE.endTurn(this.state);
        if (botEndRes && botEndRes.hordeRaid && !this.ui.spectatorMode) {
          this.playSfx('horn');
          const hits = botEndRes.hordeRaid.victims ? botEndRes.hordeRaid.victims.length : 0;
          this.showToast(
            `${botEndRes.hordeRaid.icon} ${botEndRes.hordeRaid.tribeName} RAID! ${botEndRes.hordeRaid.riderCount} warbands swept the realm${hits > 0 ? ` (${hits} struck!)` : '!'}`,
            'error'
          );
        }
        if (this.isOnlineMatch) {
          try { await this.network.pushState(this.state); } catch {}
        }

        if (this.ui.spectatorMode) {
          this.markGeneralDeathsSeen();
          this.updateAllHUD();
          if (this.state.winnerId) {
            this.ui.spectatorMode = false;
            this.state.spectatorMode = false;
            this.updateAllHUD();
            this.showVictoryModal();
            return;
          }
          this.maybeRunBotTurn();
          return;
        }

        const continueAfterBotEnd = () => {
          if (!this.state) return;
          const next = ENGINE.getCurrentPlayer(this.state);
          if (this.state.winnerId) {
            this.syncViewerPlayer();
            this.updateAllHUD();
            const played = this.startTurnRecap(this.ui.viewerPlayerId, () => this.showVictoryModal());
            if (!played) this.showVictoryModal();
            return;
          }

          const humanCount = this.state.players.filter((p) => !p.isBot && !p.eliminated).length;
          if (!this.isOnlineMatch && humanCount >= 2 && !next.isBot) {
            this.showPassCurtain(next);
          } else {
            this.syncViewerPlayer();
            this.updateAllHUD();
            if (next.isBot) {
              this.maybeRunBotTurn();
            } else {
              const played = this.startTurnRecap(this.ui.viewerPlayerId);
              if (!played) {
                this.focusOnFactionStart(next.id, true);
                this.checkPendingEncounters();
              }
            }
          }
        };

        if (botEndRes && botEndRes.hordeRaid && !this.ui.spectatorMode && !this.state.winnerId) {
          this.syncViewerPlayer();
          this.updateAllHUD();
          this._afterHordeRaidContinue = continueAfterBotEnd;
          if (this.checkPendingHordeRaids()) return;
          this._afterHordeRaidContinue = null;
        }

        continueAfterBotEnd();
      }, stepDelay);
    },

    // ======================== ENLIST & GENERAL MODALS ========================
    drawEnlistUnitPreview(canvas, classId, faction, timeSec, scale) {
      if (!canvas || !RENDERER || !RENDERER.BoardRenderer) return;
      const ctx = canvas.getContext('2d');
      const r = canvas._enlistRenderer || (canvas._enlistRenderer = new RENDERER.BoardRenderer(canvas));
      r.time = timeSec;
      r.zoom = scale;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h - 16;

      // Mini isometric plinth
      ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 10);
      ctx.lineTo(cx + 26, cy + 2);
      ctx.lineTo(cx, cy + 14);
      ctx.lineTo(cx - 26, cy + 2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const py = cy + 1 + Math.sin(timeSec * 2.8) * 1.1;
      if (classId === 'vanguard') r.drawVanguard3D(ctx, cx, py, scale, faction);
      else if (classId === 'elite_vanguard') r.drawEliteVanguard3D(ctx, cx, py, scale, faction);
      else if (classId === 'shieldwall') r.drawShieldwall3D(ctx, cx, py, scale, faction);
      else if (classId === 'marksmen') r.drawMarksmen3D(ctx, cx, py, scale, faction);
      else if (classId === 'outriders') r.drawOutrider3D(ctx, cx, py, scale, faction);
      else if (classId === 'shadow_corps') r.drawShadowCorps3D(ctx, cx, py, scale, faction);
      else if (classId === 'siege') r.drawSiege3D(ctx, cx, py, scale, faction);
      else if (classId === 'medics') r.drawMedic3D(ctx, cx, py, scale, faction);
      else if (classId === 'wayfarers') r.drawWayfarer3D(ctx, cx, py, scale, faction);
      else r.drawVanguard3D(ctx, cx, py, scale, faction);
    },

    drawEnlistHeroPreview(canvas, classId, faction, timeSec, accentColor, showEmbers) {
      if (!canvas || !RENDERER || !RENDERER.BoardRenderer) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = 260;
      const ch = 184;
      if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) {
        canvas.width = cw * dpr;
        canvas.height = ch * dpr;
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      const r = canvas._enlistHeroRenderer || (canvas._enlistHeroRenderer = new RENDERER.BoardRenderer(canvas));
      r.time = timeSec;
      const isWide = classId === 'outriders' || classId === 'siege';
      const scale = isWide ? 2.12 : 2.46;
      r.zoom = scale;

      const cx = cw * 0.5;
      const cy = ch - 30;
      const aura = accentColor || '#facc15';

      // Radial aura behind hero unit
      const grad = ctx.createRadialGradient(cx, cy - 48, 8, cx, cy - 48, 82);
      grad.addColorStop(0, `${aura}44`);
      grad.addColorStop(0.6, `${aura}16`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy - 48, 82, 0, Math.PI * 2);
      ctx.fill();

      if (showEmbers) {
        for (let i = 0; i < 10; i++) {
          const baseX = 48 + ((i * 43) % 164);
          const baseY = 24 + ((i * 57) % 130);
          const ey = (((baseY - timeSec * (14 + (i % 4) * 4)) % 135) + 135) % 135 + 16;
          const ex = baseX + Math.sin(timeSec * 2 + baseX) * 4;
          ctx.fillStyle = aura;
          ctx.globalAlpha = 0.5;
          ctx.beginPath();
          ctx.arc(ex, ey, 1.3 + (i % 3) * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // Glowing pedestal
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 7, 50, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = aura;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 4, 44 + Math.sin(timeSec * 3) * 2, 11.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      const py = cy + 3 + Math.sin(timeSec * 2.8) * 1.8;
      if (classId === 'vanguard') r.drawVanguard3D(ctx, cx, py, scale, faction);
      else if (classId === 'elite_vanguard') r.drawEliteVanguard3D(ctx, cx, py, scale, faction);
      else if (classId === 'shieldwall') r.drawShieldwall3D(ctx, cx, py, scale, faction);
      else if (classId === 'marksmen') r.drawMarksmen3D(ctx, cx, py, scale, faction);
      else if (classId === 'outriders') r.drawOutrider3D(ctx, cx, py, scale, faction);
      else if (classId === 'shadow_corps') r.drawShadowCorps3D(ctx, cx, py, scale, faction);
      else if (classId === 'siege') r.drawSiege3D(ctx, cx, py, scale, faction);
      else if (classId === 'medics') r.drawMedic3D(ctx, cx, py, scale, faction);
      else if (classId === 'wayfarers') r.drawWayfarer3D(ctx, cx, py, scale, faction);
      else r.drawVanguard3D(ctx, cx, py, scale, faction);
    },

    openEnlistModal(preferredSiteKey) {
      if (!this.isMyTurnToControl()) return;
      const player = ENGINE.getCurrentPlayer(this.state);
      const faction = this.getPlayerFaction(player);
      let spawns = ENGINE.getEnlistSpawnTiles(this.state, player.id);
      if (spawns.length === 0) {
        this.showToast('Move a unit off your Capital or capture a Village to open a spawn tile!', 'error');
        return;
      }

      if (this._enlistPreviewRaf) {
        cancelAnimationFrame(this._enlistPreviewRaf);
        this._enlistPreviewRaf = null;
      }

      const modal = document.getElementById('enlist-modal');
      const headSub = document.getElementById('enlist-head-sub');
      const classGrid = document.getElementById('enlist-class-grid');
      const officerGrid = document.getElementById('enlist-officer-grid');
      const nameInput = document.getElementById('enlist-name-input');
      const spawnSelect = document.getElementById('enlist-spawn-select');
      const goldPill = document.getElementById('enlist-gold-pill');
      const statusNote = document.getElementById('enlist-status-note');
      const facBadge = document.getElementById('enlist-fac-badge');
      const view1 = document.getElementById('enlist-view-1');
      const view2 = document.getElementById('enlist-view-2');
      const view3 = document.getElementById('enlist-view-3');
      const tab1 = document.getElementById('enlist-tab-1');
      const tab2 = document.getElementById('enlist-tab-2');
      const tab3 = document.getElementById('enlist-tab-3');
      const backBtn = document.getElementById('btn-enlist-back');
      const confirmBtn = document.getElementById('btn-confirm-enlist');
      const footHint = document.getElementById('enlist-foot-hint');
      const step2Canvas = document.getElementById('enlist-step2-canvas');
      const step3Canvas = document.getElementById('enlist-step3-canvas');

      const OFFICER_SHORT = {
        attack: '+2 ATK',
        defense: '+2 DEF',
        speed: '+1 SPD',
        sight: '+2 SIGHT',
        range: '+1 RNG',
        infiltration: '+2 INF',
      };

      const OFFICER_COLORS = {
        attack: '#f87171',
        defense: '#38bdf8',
        speed: '#4ade80',
        sight: '#facc15',
        range: '#c084fc',
        infiltration: '#2dd4bf',
      };

      if (facBadge) {
        facBadge.textContent = `${faction.emblem} ${faction.name}`;
        facBadge.style.background = faction.color;
      }

      const classes = Object.values(DATA.CLASSES).filter(
        (c) => !c.isGeneral && !c.isKing && !c.isGiant && (!c.factionOnly || c.factionOnly === player.factionId)
      );
      const minCost = Math.min(...classes.map((c) => c.cost));

      const pickSpawnIndex = (list, siteKey) => {
        if (siteKey) {
          const i = list.findIndex((s) => s.baseKey === siteKey);
          if (i >= 0) return i;
        }
        if (player.lastDeploySiteKey) {
          const i = list.findIndex((s) => s.baseKey === player.lastDeploySiteKey);
          if (i >= 0) return i;
        }
        return 0;
      };

      const pickFreshName = () => {
        const used = new Set(this.state.units.filter((u) => u.ownerId === player.id).map((u) => u.name));
        for (let step = 0; step < faction.platoonNames.length; step++) {
          const candidate = faction.platoonNames[(player.platoonsBuilt + step) % faction.platoonNames.length];
          if (!used.has(candidate)) return candidate;
        }
        const adj = ['Iron', 'Golden', 'Shadow', 'Storm', 'Crimson', 'Silver', 'Wild', 'Stone'];
        const noun = ['Wolves', 'Guard', 'Spears', 'Hawks', 'Vanguard', 'Blades', 'Shields', 'Stalkers'];
        return `${adj[player.platoonsBuilt % adj.length]} ${noun[(player.platoonsBuilt * 3) % noun.length]}`;
      };

      const initialSpawnIdx = pickSpawnIndex(spawns, preferredSiteKey);

      this._enlistDraft = {
        step: 1,
        classId: null,
        officerBuff: null,
        hoverOfficerBuff: null,
        godId: 'zeus',
        spawnIdx: initialSpawnIdx,
        batchCount: 1,
      };

      nameInput.value = pickFreshName();
      if (statusNote) {
        statusNote.textContent = '';
        statusNote.classList.add('hidden');
      }

      const renderSpawnSelect = (preferKey) => {
        const idx = pickSpawnIndex(spawns, preferKey);
        spawnSelect.innerHTML = spawns
          .map((s, i) => `<option value="${i}">${DATA.OBJECTIVES[s.source].icon} ${this.escapeHtml(s.siteName || DATA.OBJECTIVES[s.source].name)} (${s.x}, ${s.y})</option>`)
          .join('');
        spawnSelect.value = String(idx);
      };
      renderSpawnSelect(preferredSiteKey);

      const updateTreasuryPill = () => {
        if (goldPill) goldPill.textContent = `💰 ${player.gold}g`;
      };
      updateTreasuryPill();

      const renderStatCells = (cls, buffId) => {
        const fm = faction.mods || {};
        const atk = cls.attack + (fm.attack || 0) + (buffId === 'attack' ? 2 : 0);
        const def = cls.defense + (fm.defense || 0) + (buffId === 'defense' ? 2 : 0);
        const spd = cls.speed + (fm.speed || 0) + (buffId === 'speed' ? 1 : 0);
        const rng = cls.range + (fm.range || 0) + (buffId === 'range' ? 1 : 0);
        const inf = cls.infiltration + (fm.infiltration || 0) + (buffId === 'infiltration' ? 2 : 0);
        const sight = (cls.sight || 2) + (fm.sight || 0) + (buffId === 'sight' ? 2 : 0);

        const cell = (lbl, val, delta) => `
          <div class="enlist-stat-cell${delta ? ' is-buffed' : ''}">
            <span>${lbl}</span>
            <span><strong>${val}</strong>${delta ? `<span class="enlist-bp-delta"> (${delta})</span>` : ''}</span>
          </div>
        `;
        return [
          cell('❤️ HP', cls.maxHp, ''),
          cell('⚔️ ATK', atk, buffId === 'attack' ? '+2' : ''),
          cell('🛡️ DEF', def, buffId === 'defense' ? '+2' : ''),
          cell('👟 SPD', spd, buffId === 'speed' ? '+1' : ''),
          cell('👁️ SIGHT', sight, buffId === 'sight' ? '+2' : ''),
          cell('🎯 RNG', rng, buffId === 'range' ? '+1' : ''),
          inf > 0 || buffId === 'infiltration' ? cell('🕵️ INF', inf, buffId === 'infiltration' ? '+2' : '') : '',
        ].join('');
      };

      let classCanvases = [];

      const renderClassCards = () => {
        classGrid.innerHTML = '';
        classGrid.classList.toggle('is-nine', classes.length === 9);
        classCanvases = [];
        classes.forEach((c) => {
          const affordable = player.gold >= c.cost;
          const selected = this._enlistDraft.classId === c.id;
          const card = document.createElement('button');
          card.type = 'button';
          card.className = `enlist-unit-card${selected ? ' selected' : ''}${!affordable ? ' is-locked' : ''}`;
          card.dataset.class = c.id;
          card.innerHTML = `
            <div class="enlist-unit-art">
              <span class="enlist-check-badge">✓</span>
              <span class="enlist-cost-badge">${affordable ? `${c.cost}g` : `🔒 ${c.cost}g`}</span>
              <canvas width="110" height="72"></canvas>
            </div>
            <div class="enlist-unit-body">
              <div class="enlist-unit-name">${this.escapeHtml(c.name)}</div>
              <div class="enlist-unit-stats">
                <span>HP ${c.maxHp}</span>
                <span>ATK ${c.attack}</span>
                <span>DEF ${c.defense}</span>
                <span>SPD ${c.speed}</span>
                ${c.range > 1 ? `<span>RNG ${c.range}</span>` : ''}
                ${c.infiltration > 1 ? `<span>INF ${c.infiltration}</span>` : ''}
              </div>
              <div class="enlist-unit-role">${this.escapeHtml(c.role)}</div>
            </div>
          `;
          const canvas = card.querySelector('canvas');
          this.drawEnlistUnitPreview(canvas, c.id, faction, 0, 1.04);
          classCanvases.push({ canvas, classId: c.id });

          card.onclick = () => {
            if (!affordable) {
              this.playSfx('error');
              this.showToast(`Need ${c.cost}g to enlist ${c.name} (have ${player.gold}g).`, 'error');
              return;
            }
            this.playSfx('select');
            this._enlistDraft.classId = c.id;
            this._enlistDraft.officerBuff = null;
            this._enlistDraft.hoverOfficerBuff = null;
            goToStep(2);
          };
          classGrid.appendChild(card);
        });
      };

      const renderOfficerCards = () => {
        officerGrid.innerHTML = '';
        Object.values(DATA.OFFICER_BUFFS).forEach((b) => {
          const selected = this._enlistDraft.officerBuff === b.id;
          const card = document.createElement('button');
          card.type = 'button';
          card.className = `enlist-officer-card${selected ? ' selected' : ''}`;
          card.dataset.buff = b.id;
          card.innerHTML = `
            <span class="enlist-officer-medallion">${b.icon}</span>
            <span class="enlist-officer-copy">
              <span class="enlist-officer-name-row">
                <strong>${this.escapeHtml(b.name)}</strong>
                <span class="enlist-officer-bump">${OFFICER_SHORT[b.id] || '+1'}</span>
              </span>
              <small>${this.escapeHtml(b.desc)}</small>
            </span>
          `;
          card.onmouseenter = () => {
            this._enlistDraft.hoverOfficerBuff = b.id;
            const cls = DATA.CLASSES[this._enlistDraft.classId];
            const s2Stats = document.getElementById('enlist-s2-stats');
            if (cls && s2Stats) s2Stats.innerHTML = renderStatCells(cls, b.id);
          };
          card.onmouseleave = () => {
            this._enlistDraft.hoverOfficerBuff = null;
            const cls = DATA.CLASSES[this._enlistDraft.classId];
            const s2Stats = document.getElementById('enlist-s2-stats');
            if (cls && s2Stats) s2Stats.innerHTML = renderStatCells(cls, this._enlistDraft.officerBuff);
          };
          card.onclick = () => {
            this.playSfx('select');
            this._enlistDraft.officerBuff = b.id;
            this._enlistDraft.hoverOfficerBuff = null;
            if (!nameInput.value.trim()) nameInput.value = pickFreshName();
            goToStep(3);
          };
          officerGrid.appendChild(card);
        });
      };

      const updateGeneralShortcut = () => {
        const genBtn = document.getElementById('btn-enlist-craft-general');
        if (!genBtn) return;
        const hasAliveGen = Boolean(ENGINE.getPlayerGeneral(this.state, player.id));
        const genCd = player.generalCooldown || 0;
        const unlocked = !hasAliveGen && (player.platoonsBuilt || 0) >= DATA.GENERAL_UNLOCK_PLATOONS;
        genBtn.classList.toggle('hidden', !unlocked);
        if (!unlocked) return;
        const canAffordGen = genCd <= 0 && player.gold >= DATA.GENERAL_COST && spawns.length > 0;
        genBtn.disabled = !canAffordGen;
        genBtn.classList.toggle('glow-gold', canAffordGen);
        genBtn.textContent = genCd > 0
          ? `⏳ New General (${genCd}t)`
          : canAffordGen
            ? `👑 Craft General (${DATA.GENERAL_COST}g)`
            : `👑 General (${DATA.GENERAL_COST}g)`;
        genBtn.onclick = () => {
          const spawn = spawns[+spawnSelect.value] || spawns[0];
          const chosenSiteKey = (spawn && spawn.baseKey) || preferredSiteKey;
          modal.classList.add('hidden');
          this.openGeneralModal(chosenSiteKey);
        };
      };

      const syncStepUI = () => {
        const step = this._enlistDraft.step;
        const cls = this._enlistDraft.classId ? DATA.CLASSES[this._enlistDraft.classId] : null;
        const buff = this._enlistDraft.officerBuff ? DATA.OFFICER_BUFFS[this._enlistDraft.officerBuff] : null;

        view1.classList.toggle('hidden', step !== 1);
        view2.classList.toggle('hidden', step !== 2);
        view3.classList.toggle('hidden', step !== 3);

        // Update Stepper Pills
        tab1.className = `enlist-step-tab ${step === 1 ? 'is-active' : 'is-done'}`;
        tab2.disabled = !cls;
        tab2.className = `enlist-step-tab ${step === 2 ? 'is-active' : step > 2 ? 'is-done' : cls ? '' : 'is-locked'}`;
        tab3.disabled = !(cls && buff);
        tab3.className = `enlist-step-tab ${step === 3 ? 'is-active' : (cls && buff) ? '' : 'is-locked'}`;

        if (headSub) {
          headSub.textContent = step === 1
            ? 'Step 1 of 3 — Choose a Soldier Class to enlist'
            : step === 2
            ? `Step 2 of 3 — Attach a free Special Officer bonus to your ${cls ? cls.name : 'Platoon'}`
            : 'Step 3 of 3 — Review your combined platoon & confirm deployment';
        }

        if (backBtn) {
          backBtn.classList.toggle('hidden', step === 1);
          backBtn.textContent = step === 2 ? '← Back to Units' : '← Change Officer';
        }

        if (step === 1) {
          confirmBtn.classList.add('hidden');
          if (footHint) footHint.textContent = `Treasury: ${player.gold}g · Click any available unit class to continue`;
        } else if (step === 2 && cls) {
          confirmBtn.classList.add('hidden');
          const s2Title = document.getElementById('enlist-s2-title');
          const s2Cost = document.getElementById('enlist-s2-cost');
          const s2Role = document.getElementById('enlist-s2-role');
          const s2Stats = document.getElementById('enlist-s2-stats');
          if (s2Title) s2Title.textContent = cls.name;
          if (s2Cost) s2Cost.textContent = `${cls.cost}g`;
          if (s2Role) s2Role.textContent = cls.role;
          if (s2Stats) s2Stats.innerHTML = renderStatCells(cls, this._enlistDraft.hoverOfficerBuff || this._enlistDraft.officerBuff);
          renderOfficerCards();
          if (step2Canvas) {
            this.drawEnlistHeroPreview(step2Canvas, cls.id, faction, performance.now() * 0.001, '#facc15', false);
          }
          if (footHint) footHint.textContent = `Selected ${cls.name} (${cls.cost}g) · Pick a free Special Officer bonus`;
        } else if (step === 3 && cls && buff) {
          const selSpawn = spawns[+spawnSelect.value] || spawns[0];
          const batchTiles = selSpawn && ENGINE.getBatchSpawnTiles
            ? ENGINE.getBatchSpawnTiles(this.state, player.id, selSpawn.x, selSpawn.y, 3)
            : spawns;
          const maxBatch = Math.max(1, Math.min(3, Math.floor(player.gold / cls.cost), batchTiles.length));
          const qty = Math.min(Math.max(1, this._enlistDraft.batchCount || 1), maxBatch);
          this._enlistDraft.batchCount = qty;
          const totalCost = cls.cost * qty;
          const affordable = player.gold >= totalCost && batchTiles.length >= qty;
          const shortBuff = OFFICER_SHORT[buff.id] || '+1 Bonus';
          const s3Recipe = document.getElementById('enlist-s3-recipe');
          const s3Role = document.getElementById('enlist-s3-role');
          const s3Stats = document.getElementById('enlist-s3-stats');
          const s3CostSummary = document.getElementById('enlist-s3-cost-summary');

          if (s3Recipe) {
            s3Recipe.innerHTML = `
              <span class="enlist-bp-chip"><span class="enlist-bp-step-tag">1</span> ${qty > 1 ? `${qty}× ` : ''}${this.escapeHtml(cls.name)} · ${totalCost}g</span>
              <span class="enlist-bp-plus">+</span>
              <span class="enlist-bp-chip is-officer"><span class="enlist-bp-step-tag">2</span> ${buff.icon} ${this.escapeHtml(buff.name)} (${shortBuff})</span>
            `;
          }
          if (s3Role) s3Role.textContent = cls.role;
          if (s3Stats) s3Stats.innerHTML = renderStatCells(cls, buff.id);
          if (s3CostSummary) {
            const rem = player.gold - totalCost;
            const batchPills = `<div class="enlist-batch-row" role="group" aria-label="Batch Enlist Quantity">
                <span class="enlist-batch-label">Quantity:</span>
                ${[1, 2, 3].map((n) => {
                  const nCost = cls.cost * n;
                  const canAffordN = player.gold >= nCost && batchTiles.length >= n;
                  const reason = player.gold < nCost
                    ? `Need ${nCost}g`
                    : batchTiles.length < n
                    ? `Need ${n} open tiles`
                    : '';
                  return `
                    <button type="button" class="enlist-batch-btn ${qty === n ? 'is-active' : ''}" data-batch-qty="${n}" ${canAffordN ? '' : 'disabled'} title="${reason}">
                      ${n}× (${nCost}g)
                    </button>
                  `;
                }).join('')}
              </div>`;
            s3CostSummary.innerHTML = `
              ${batchPills}
              <div class="enlist-cost-line">
                <span>⚔️ Cost: <strong>${totalCost}g</strong>${qty > 1 ? ` (${qty} × ${cls.cost}g)` : ''}</span>
                <span>💰 Remaining Gold: <strong>${rem}g</strong>${rem >= minCost && batchTiles.length - qty > 0 ? ' (Can enlist another!)' : ' (Last unit this turn)'}</span>
              </div>
            `;
            s3CostSummary.querySelectorAll('.enlist-batch-btn:not([disabled])').forEach((btn) => {
              btn.onclick = () => {
                this.playSfx('click');
                this._enlistDraft.batchCount = Number(btn.dataset.batchQty) || 1;
                syncStepUI();
              };
            });
          }
          if (step3Canvas) {
            this.drawEnlistHeroPreview(step3Canvas, cls.id, faction, performance.now() * 0.001, OFFICER_COLORS[buff.id] || '#34d399', true);
          }

          confirmBtn.classList.remove('hidden');
          confirmBtn.disabled = !affordable;
          const unitLabel = qty > 1 ? `${qty}× ${this.escapeHtml(cls.name)}` : this.escapeHtml(cls.name);
          confirmBtn.innerHTML = affordable
            ? `<span>⚔️</span><span>Confirm &amp; Enlist ${unitLabel} (${totalCost}g)</span>`
            : `<span>🔒</span><span>Need ${totalCost}g (Have ${player.gold}g)</span>`;
          if (footHint) {
            footHint.textContent = qty > 1
              ? `Ready to deploy ${qty} ${cls.name} platoons + ${buff.name} across open settlement tiles`
              : `Ready to deploy ${cls.name} + ${buff.name} (${shortBuff})`;
          }
        }
        updateGeneralShortcut();
      };

      const goToStep = (nextStep) => {
        this._enlistDraft.step = nextStep;
        if (nextStep === 1) renderClassCards();
        syncStepUI();
      };

      tab1.onclick = () => { this.playSfx('click'); goToStep(1); };
      tab2.onclick = () => { if (this._enlistDraft.classId) { this.playSfx('click'); goToStep(2); } };
      tab3.onclick = () => { if (this._enlistDraft.classId && this._enlistDraft.officerBuff) { this.playSfx('click'); goToStep(3); } };
      if (backBtn) {
        backBtn.onclick = () => {
          this.playSfx('click');
          goToStep(this._enlistDraft.step === 3 ? 2 : 1);
        };
      }

      document.getElementById('btn-random-platoon-name').onclick = () => {
        this.playSfx('tile');
        const pool = faction.platoonNames;
        const adj = ['Iron', 'Golden', 'Shadow', 'Storm', 'Crimson', 'Silver', 'Wild', 'Stone'];
        const noun = ['Wolves', 'Guard', 'Spears', 'Hawks', 'Vanguard', 'Blades', 'Shields', 'Stalkers'];
        nameInput.value = Math.random() < 0.45
          ? pool[Math.floor(Math.random() * pool.length)]
          : `${adj[Math.floor(Math.random() * adj.length)]} ${noun[Math.floor(Math.random() * noun.length)]}`;
      };

      confirmBtn.onclick = async () => {
        const requestedQty = Math.max(1, Math.min(3, this._enlistDraft.batchCount || 1));
        const initialSpawn = spawns[+spawnSelect.value] || spawns[0];
        const chosenSiteKey = initialSpawn ? initialSpawn.baseKey : preferredSiteKey;
        const enlistedUnits = [];

        const plannedTiles = initialSpawn && ENGINE.getBatchSpawnTiles
          ? ENGINE.getBatchSpawnTiles(this.state, player.id, initialSpawn.x, initialSpawn.y, requestedQty)
          : spawns.slice(0, requestedQty);
        for (let i = 0; i < requestedQty; i++) {
          const targetSpawn = plannedTiles[i];
          if (!targetSpawn) break;
          const unitName = i === 0 ? nameInput.value : pickFreshName();
          const res = ENGINE.enlistPlatoon(this.state, player.id, {
            classId: this._enlistDraft.classId,
            name: unitName,
            officerBuff: this._enlistDraft.officerBuff,
            godId: this._enlistDraft.godId,
            x: targetSpawn.x,
            y: targetSpawn.y,
          });
          if (!res.ok) {
            if (enlistedUnits.length === 0) {
              this.playSfx('error');
              this.showToast(res.error, 'error');
              return;
            }
            break;
          }
          enlistedUnits.push(res.unit);
        }

        const lastUnit = enlistedUnits[enlistedUnits.length - 1];
        this.playSfx('enlist');
        this.renderer.centerOnTile(lastUnit.x, lastUnit.y, true);
        this.selectUnit(lastUnit);
        await this.afterPlayerAction();

        const summaryName = enlistedUnits.length > 1
          ? `${enlistedUnits.length}× ${DATA.CLASSES[this._enlistDraft.classId].name} platoons`
          : `"${lastUnit.name}"`;

        spawns = ENGINE.getEnlistSpawnTiles(this.state, player.id);
        const canEnlistAnother = player.gold >= minCost && spawns.length > 0;
        if (canEnlistAnother) {
          updateTreasuryPill();
          renderSpawnSelect(chosenSiteKey);
          nameInput.value = pickFreshName();
          this._enlistDraft.classId = null;
          this._enlistDraft.officerBuff = null;
          this._enlistDraft.hoverOfficerBuff = null;
          this._enlistDraft.batchCount = 1;
          if (statusNote) {
            statusNote.textContent = `✅ Enlisted ${summaryName}! ${player.gold}g remaining — choose your next unit or click Done.`;
            statusNote.classList.remove('hidden');
          }
          ['btn-enlist-done', 'btn-enlist-cancel'].forEach((bid) => {
            const b = document.getElementById(bid);
            if (b && !b._pgnHooked) {
              b._pgnHooked = true;
              b.addEventListener('click', () => {
                setTimeout(() => { if (this.state) this.updateAllHUD(); }, 10);
              });
            }
          });
          goToStep(1);
          this.showToast(`Enlisted ${summaryName}! (${player.gold}g remaining)`, 'success');
        } else {
          modal.classList.add('hidden');
          this.updateAllHUD();
          const extraNote = spawns.length === 0 && player.gold >= minCost
            ? ' All spawn tiles are full.'
            : '';
          this.showToast(`Enlisted ${summaryName}! Ready to march next turn.${extraNote}`, 'success');
        }
      };

      goToStep(1);
      modal.classList.remove('hidden');

      const animateEnlist = (ts) => {
        if (modal.classList.contains('hidden')) {
          this._enlistPreviewRaf = null;
          return;
        }
        const t = ts * 0.001;
        const d = this._enlistDraft;
        if (d.step === 2 && d.classId && step2Canvas) {
          const hovId = d.hoverOfficerBuff || d.officerBuff;
          const col = (hovId && OFFICER_COLORS[hovId]) || '#facc15';
          this.drawEnlistHeroPreview(step2Canvas, d.classId, faction, t, col, false);
        } else if (d.step === 3 && d.classId && step3Canvas) {
          const col = (d.officerBuff && OFFICER_COLORS[d.officerBuff]) || '#34d399';
          this.drawEnlistHeroPreview(step3Canvas, d.classId, faction, t, col, true);
        }
        this._enlistPreviewRaf = requestAnimationFrame(animateEnlist);
      };
      this._enlistPreviewRaf = requestAnimationFrame(animateEnlist);
    },

    openGeneralModal(preferredSiteKey) {
      if (!this.isMyTurnToControl()) return;
      const player = ENGINE.getCurrentPlayer(this.state);
      if (!ENGINE.canCraftGeneral(this.state, player.id)) {
        if (ENGINE.getPlayerGeneral(this.state, player.id)) this.showToast('You already have an active Supreme General!', 'info');
        else if ((player.generalCooldown || 0) > 0) {
          this.showToast(`Your General fell — you may commission a new General in ${player.generalCooldown} turn${player.generalCooldown > 1 ? 's' : ''}.`, 'info');
        } else if (player.platoonsBuilt < DATA.GENERAL_UNLOCK_PLATOONS) {
          this.showToast(`Enlist ${DATA.GENERAL_UNLOCK_PLATOONS - player.platoonsBuilt} more platoon(s) to unlock your General!`, 'info');
        } else if (player.gold < DATA.GENERAL_COST) {
          this.showToast(`Need ${DATA.GENERAL_COST} Gold to craft your General (have ${player.gold}g).`, 'error');
        } else {
          this.showToast('Open a space at your Capital or a Village to deploy your General.', 'error');
        }
        return;
      }

      if (this._generalPreviewRaf) {
        cancelAnimationFrame(this._generalPreviewRaf);
        this._generalPreviewRaf = null;
      }

      const faction = this.getPlayerFaction(player);
      const powerList = (DATA.FACTION_GENERAL_POWERS && DATA.FACTION_GENERAL_POWERS[player.factionId]) || Object.values(DATA.GREEK_GODS);
      const spawns = ENGINE.getEnlistSpawnTiles(this.state, player.id);
      const modal = document.getElementById('general-modal');
      const nameInput = document.getElementById('general-name-input');
      const spawnSelect = document.getElementById('general-spawn-select');
      const grid = document.getElementById('general-buff-grid');
      const facBadge = document.getElementById('general-fac-badge');
      const goldPill = document.getElementById('general-gold-pill');
      const hpPill = document.getElementById('general-hp-pill');
      const powerPill = document.getElementById('general-power-pill');
      const powerSub = document.getElementById('general-power-sub');
      const footHint = document.getElementById('general-foot-hint');
      const radarSvg = document.getElementById('general-radar-svg');
      const diceBtn = document.getElementById('btn-random-general-name');

      const preferredIdx = preferredSiteKey
        ? spawns.findIndex((s) => s.baseKey === preferredSiteKey)
        : -1;
      const lastIdx = player.lastDeploySiteKey
        ? spawns.findIndex((s) => s.baseKey === player.lastDeploySiteKey)
        : -1;
      const defaultSpawnIdx = preferredIdx >= 0 ? preferredIdx : lastIdx >= 0 ? lastIdx : 0;

      const genCls = DATA.CLASSES.general;
      const vanCls = DATA.CLASSES.vanguard;
      const fm = faction.mods || {};

      if (facBadge) {
        facBadge.textContent = `${faction.emblem} ${faction.name}`;
        facBadge.style.background = faction.color;
      }
      if (goldPill) {
        goldPill.textContent = `💰 ${player.gold}g (Cost ${DATA.GENERAL_COST}g)`;
      }
      if (hpPill) {
        hpPill.innerHTML = `<span>❤️ ${genCls.maxHp} HP</span><span style="opacity:0.45;">·</span><span style="color:#6ee7b7;">🌐 Army-Wide Aura</span>`;
      }

      const usedNames = new Set(this.state.units.map((u) => u.name));
      const gNames = faction.generalNames || ['Supreme General'];
      let nameIdx = Math.max(0, gNames.findIndex((n) => !usedNames.has(n)));
      nameInput.value = gNames[nameIdx] || gNames[0];
      if (diceBtn) {
        diceBtn.onclick = () => {
          this.playSfx('click');
          nameIdx = (nameIdx + 1) % gNames.length;
          nameInput.value = gNames[nameIdx];
        };
      }

      this._generalDraft = { generalPowerId: powerList[0].id };
      spawnSelect.innerHTML = spawns
        .map((s, i) => `<option value="${i}">${DATA.OBJECTIVES[s.source].icon} ${this.escapeHtml(s.siteName || DATA.OBJECTIVES[s.source].name)} (${s.x}, ${s.y})</option>`)
        .join('');
      spawnSelect.value = String(defaultSpawnIdx);

      const describePower = (p) => {
        const b = p.generalArmyBuff || {};
        const statIcons = {
          attack: ['⚔️', 'ATK'],
          defense: ['🛡️', 'DEF'],
          speed: ['👟', 'SPD'],
          sight: ['👁️', 'SIGHT'],
          range: ['🎯', 'RNG'],
          infiltration: ['🕵️', 'INFIL'],
        };
        const entries = Object.entries(b).filter(([, v]) => v);
        const armyVal = entries.map(([k, v]) => `${statIcons[k][0]} +${v}`).join(' / ') || '⚔️ Aura';
        const armySub = entries.length === 1 ? `ARMY ${statIcons[entries[0][0]][1]}` : 'ARMY-WIDE BUFF';

        let tag = 'POWER';
        let sigVal = '👑 Command';
        let sigSub = 'GENERAL BONUS';
        let aura = '#facc15';
        if (p.active === 'thunderbolt') {
          tag = 'ACTIVE';
          sigVal = `⚡ ${p.activeDamage || 8} DMG`;
          sigSub = `${p.activeName || 'Strike'} · ${p.cooldown || 3}t CD`;
          aura = '#facc15';
        } else if (p.active === 'solar_flare') {
          tag = 'ACTIVE';
          sigVal = '☀️ REVEAL';
          sigSub = `${p.activeName || 'Unmask'} · ${p.cooldown || 3}t CD`;
          aura = '#fbbf24';
        } else if (p.auraDefense) {
          tag = 'AURA';
          sigVal = `💠 +${p.auraDefense} DEF`;
          sigSub = 'ADJ ALLY AURA';
          aura = '#38bdf8';
        } else if (p.chargeBonus) {
          tag = 'CHARGE';
          sigVal = `🔥 +${p.chargeBonus} DMG`;
          sigSub = 'ATTACK CHARGE';
          aura = '#fb923c';
        } else if (p.freeShips) {
          tag = 'NAVAL';
          sigVal = '⛵ FREE SHIPS';
          sigSub = `+${p.navalSpeedBonus || 2} SEA SPD`;
          aura = '#2dd4bf';
        } else if (p.forestStrider) {
          tag = 'SWIFT';
          sigVal = '🌲 GLIDE';
          sigSub = 'FULL FOREST SPD';
          aura = '#4ade80';
        }
        return { armyVal, armySub, sigVal, sigSub, tag, aura, buffs: b };
      };

      const renderRadar = (power) => {
        if (!radarSvg) return;
        const buffs = power.generalArmyBuff || {};
        const cx = 140;
        const cy = 90;
        const rMax = 58;
        const axes = [
          ['ATK', Math.max(1, genCls.attack + (fm.attack || 0)), buffs.attack || 0, Math.max(1, vanCls.attack + (fm.attack || 0)), 13],
          ['DEF', Math.max(1, genCls.defense + (fm.defense || 0)), buffs.defense || 0, Math.max(1, vanCls.defense + (fm.defense || 0)), 11],
          ['SPD', Math.max(1, genCls.speed + (fm.speed || 0)), buffs.speed || 0, Math.max(1, vanCls.speed + (fm.speed || 0)), 6],
          ['SIGHT', Math.max(1, genCls.sight + (fm.sight || 0)), buffs.sight || 0, Math.max(1, vanCls.sight + (fm.sight || 0)), 6],
          ['RNG', Math.max(1, genCls.range + (fm.range || 0)), buffs.range || 0, Math.max(1, vanCls.range + (fm.range || 0)), 3],
          ['INFIL', Math.max(1, genCls.infiltration + (fm.infiltration || 0)), buffs.infiltration || 0, Math.max(1, vanCls.infiltration + (fm.infiltration || 0)), 5],
        ];
        const pt = (idx, frac) => {
          const a = -Math.PI / 2 + (idx * Math.PI * 2) / 6;
          return [cx + Math.cos(a) * rMax * frac, cy + Math.sin(a) * rMax * frac];
        };
        const poly = (fracs) => fracs.map((f, i) => pt(i, Math.max(0.12, Math.min(1, f))).map((n) => n.toFixed(1)).join(',')).join(' ');
        const vanFracs = axes.map(([, , , v, max]) => v / max);
        const genFracs = axes.map(([, g, , , max]) => g / max);
        const auraFracs = axes.map(([, g, add, , max]) => (g + add) / max);

        let svgOut = '';
        for (const ring of [0.33, 0.66, 1.0]) {
          svgOut += `<polygon points="${poly([ring, ring, ring, ring, ring, ring])}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>`;
        }
        axes.forEach(([lbl, , add], i) => {
          const [x, y] = pt(i, 1);
          const [lx, ly] = pt(i, 1.32);
          svgOut += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.24)" stroke-width="1"/>`;
          svgOut += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="800" fill="${add ? '#4ade80' : '#cbd5e1'}">${lbl}${add ? `+${add}` : ''}</text>`;
        });
        svgOut += `<polygon points="${poly(vanFracs)}" fill="rgba(148,163,184,0.12)" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4 3"/>`;
        svgOut += `<polygon points="${poly(auraFracs)}" fill="rgba(74,222,128,0.28)" stroke="#4ade80" stroke-width="2.2"/>`;
        svgOut += `<polygon points="${poly(genFracs)}" fill="rgba(250,204,21,0.24)" stroke="#facc15" stroke-width="2"/>`;
        radarSvg.innerHTML = svgOut;
      };

      const renderCards = () => {
        const selected = powerList.find((p) => p.id === this._generalDraft.generalPowerId) || powerList[0];
        this._generalDraft.generalPowerId = selected.id;
        const selInfo = describePower(selected);

        if (powerPill) powerPill.textContent = `${selected.icon} ${selected.name}`;
        if (powerSub) powerSub.textContent = `· ${selected.title}`;
        if (footHint) {
          const goldLeft = Math.max(0, player.gold - DATA.GENERAL_COST);
          footHint.innerHTML = `<strong style="color:#fde68a;">${selected.icon} ${this.escapeHtml(selected.name)}</strong>: ${this.escapeHtml(selected.generalDesc)} · <span style="color:#94a3b8;">${goldLeft}g left after forge</span>`;
        }
        renderRadar(selected);

        grid.className = powerList.length > 4 ? 'gen-power-grid is-six' : 'gen-power-grid';
        grid.innerHTML = powerList
          .map((p) => {
            const info = describePower(p);
            const isSel = this._generalDraft.generalPowerId === p.id;
            return `
              <button type="button" class="gen-power-card ${isSel ? 'selected' : ''}" data-power="${p.id}">
                <div class="gen-power-head">
                  <div class="gen-power-head-left">
                    <span class="gen-power-icon">${p.icon}</span>
                    <span class="gen-power-name">${this.escapeHtml(p.name)}</span>
                  </div>
                  <span class="gen-power-tag">${info.tag}</span>
                </div>
                <div class="gen-attr-tiles">
                  <div class="gen-attr-tile is-army">
                    <div class="gen-attr-val">${info.armyVal}</div>
                    <div class="gen-attr-sub">${info.armySub}</div>
                  </div>
                  <div class="gen-attr-tile is-sig">
                    <div class="gen-attr-val">${info.sigVal}</div>
                    <div class="gen-attr-sub">${info.sigSub}</div>
                  </div>
                </div>
              </button>
            `;
          })
          .join('');
        grid.querySelectorAll('.gen-power-card').forEach((b) => {
          b.onclick = () => {
            this.playSfx('select');
            this._generalDraft.generalPowerId = b.dataset.power;
            renderCards();
          };
        });
      };

      renderCards();

      const heroCanvas = document.getElementById('general-hero-canvas');
      if (heroCanvas) {
        const heroRenderer = heroCanvas._genRenderer || (heroCanvas._genRenderer = new RENDERER.BoardRenderer(heroCanvas));
        const embers = Array.from({ length: 14 }, (_, i) => ({
          x: 42 + ((i * 41) % 176),
          y: 22 + ((i * 59) % 140),
          sp: 15 + (i % 5) * 4,
          r: 1.4 + (i % 3) * 0.65,
        }));
        const animateGeneral = (ts) => {
          if (modal.classList.contains('hidden')) {
            this._generalPreviewRaf = null;
            return;
          }
          const t = ts * 0.001;
          heroRenderer.time = t;
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const cw = 260;
          const ch = 190;
          if (heroCanvas.width !== cw * dpr || heroCanvas.height !== ch * dpr) {
            heroCanvas.width = cw * dpr;
            heroCanvas.height = ch * dpr;
          }
          const ctx = heroCanvas.getContext('2d');
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, cw, ch);

          const selP = powerList.find((p) => p.id === this._generalDraft.generalPowerId) || powerList[0];
          const auraCol = describePower(selP).aura;
          const cx = 132;
          const cy = 152;

          // Radial power aura glow behind General
          const g = ctx.createRadialGradient(cx, cy - 52, 8, cx, cy - 52, 84);
          g.addColorStop(0, `${auraCol}55`);
          g.addColorStop(0.55, `${auraCol}1c`);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx, cy - 52, 84, 0, Math.PI * 2);
          ctx.fill();

          // Rising aura embers
          for (const e of embers) {
            const ey = (((e.y - t * e.sp) % 145) + 145) % 145 + 16;
            const ex = e.x + Math.sin(t * 2 + e.x) * 4;
            ctx.fillStyle = auraCol;
            ctx.globalAlpha = 0.55;
            ctx.beginPath();
            ctx.arc(ex, ey, e.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;

          // Glowing pedestal ring
          ctx.fillStyle = 'rgba(0,0,0,0.52)';
          ctx.beginPath();
          ctx.ellipse(cx, cy + 5, 48, 14, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = auraCol;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.ellipse(cx, cy + 2, 43 + Math.sin(t * 3) * 2.5, 12, 0, 0, Math.PI * 2);
          ctx.stroke();

          heroRenderer.zoom = 2.55;
          heroRenderer.drawGeneral3D(ctx, cx, cy, 2.55, faction);

          this._generalPreviewRaf = requestAnimationFrame(animateGeneral);
        };
        this._generalPreviewRaf = requestAnimationFrame(animateGeneral);
      }

      document.getElementById('btn-confirm-general').onclick = async () => {
        const spawn = spawns[+spawnSelect.value] || spawns[0];
        const res = ENGINE.craftGeneral(this.state, player.id, {
          name: nameInput.value,
          generalPowerId: this._generalDraft.generalPowerId,
          godId: player.factionId === 'greeks' ? this._generalDraft.generalPowerId : undefined,
          x: spawn.x,
          y: spawn.y,
        });
        if (!res.ok) {
          this.showToast(res.error, 'error');
          return;
        }
        modal.classList.add('hidden');
        this.playSfx('horn');
        this.renderer.centerOnTile(res.unit.x, res.unit.y);
        this.selectUnit(res.unit);
        await this.afterPlayerAction();
        this.showToast(`👑 Supreme General "${res.unit.name}" has taken command!`, 'success');
        if (this.state && !this.state.winnerId) {
          this.checkPendingEncounters();
        }
      };

      modal.classList.remove('hidden');
    },

    // ======================== BATTLE SETUP (CUSTOM CAPITALS) ========================
    async handleBattleSetupTileClick(tx, ty) {
      if (!this.state || this.state.setupPhase !== 'placing_capitals') return;
      const targetPlayerId =
        this.ui.setupActivePlayerId ||
        (this.state.players.find((p) => !p.capitalPos) || this.state.players[0]).id;
      const player = ENGINE.getPlayer(this.state, targetPlayerId);
      if (!player) return;

      const res = ENGINE.placeSetupCapital(this.state, targetPlayerId, tx, ty);
      if (!res.ok) {
        this.playSfx('error');
        this.showToast(res.error, 'error');
        return;
      }
      this.playSfx('place_capital');

      this.setupPlacementHistory = this.setupPlacementHistory.filter((id) => id !== targetPlayerId);
      this.setupPlacementHistory.push(targetPlayerId);

      const fac = DATA.FACTIONS[player.factionId];
      let note = `🏰 Placed ${fac ? fac.emblem + ' ' : ''}${player.name}'s Capital at (${tx}, ${ty})`;
      if (res.overwroteObjective && DATA.OBJECTIVES[res.overwroteObjective]) {
        note += ` — overwrote ${DATA.OBJECTIVES[res.overwroteObjective].name}!`;
      } else if (res.overwroteTerrain && res.overwroteTerrain !== 'plains' && DATA.TERRAINS[res.overwroteTerrain]) {
        note += ` (replaced ${DATA.TERRAINS[res.overwroteTerrain].name})`;
      }
      this.showToast(note, 'success');

      // Advance automatically to next unplaced faction
      const nextUnplaced = this.state.players.find((p) => !p.capitalPos);
      if (nextUnplaced) {
        this.ui.setupActivePlayerId = nextUnplaced.id;
      }
      this.ui.selectedTile = { x: tx, y: ty };

      if (this.isOnlineMatch) {
        try { await this.network.pushState(this.state); } catch {}
      }
      this.updateAllHUD();
    },

    undoBattleSetupPlacement() {
      if (!this.state || this.state.setupPhase !== 'placing_capitals') return;
      let lastId = this.setupPlacementHistory.pop();
      if (!lastId) {
        const placed = [...this.state.players].reverse().find((p) => Boolean(p.capitalPos));
        if (placed) lastId = placed.id;
      }
      if (!lastId) return;
      const res = ENGINE.clearSetupCapital(this.state, lastId);
      if (res.ok) {
        this.playSfx('undo');
        this.ui.setupActivePlayerId = lastId;
        const p = ENGINE.getPlayer(this.state, lastId);
        this.showToast(`↩️ Cleared ${p ? p.name + "'s" : ''} Capital placement.`, 'info');
        this.updateAllHUD();
      }
    },

    async regenerateBattleSetupMap(terrainPrefOverride) {
      if (!this.state || this.state.setupPhase !== 'placing_capitals') return;
      this.playSfx('reroll');
      const chosenTerrain = terrainPrefOverride || this.state.terrainPref || 'balanced';
      const base = this.lastBattleSetupConfig || {
        mapMode: this.state.mapMode === 'expanding' ? 'medium' : this.state.mapMode,
        terrainPref: chosenTerrain,
        winCondition: this.state.winCondition || 'conquest',
        players: this.state.players.map((p) => ({
          name: p.name,
          factionId: p.factionId,
          isBot: p.isBot,
          botDifficulty: p.botDifficulty,
        })),
      };
      base.terrainPref = chosenTerrain;
      this.lastBattleSetupConfig = base;
      const freshState = ENGINE.createGame({
        ...base,
        terrainPref: chosenTerrain,
        customBattleSetup: true,
        noFog: Boolean(this.ui.setupNoFog),
      });
      if (this.isOnlineMatch) {
        try { await this.network.pushState(freshState); } catch {}
      }
      this.loadState(freshState, true);
      const terrainNames = {
        balanced: '⚖️ Balanced',
        plains: '🌾 Great Plains',
        wilds: '🌲 Deep Wilds',
        peaks: '🏔️ High Peaks',
        archipelago: '🌊 Archipelago',
        darklands: '🌑 Shadow Realm',
      };
      const realmLabel = terrainNames[chosenTerrain] || chosenTerrain;
      this.showToast(
        terrainPrefOverride
          ? `🌿 Switched Battle Setup realm to ${realmLabel}!`
          : `🎲 Generated a fresh ${realmLabel} map for Battle Setup!`,
        'info'
      );
    },

    toggleBattleSetupFog() {
      if (!this.state || this.state.setupPhase !== 'placing_capitals') return;
      this.playSfx('select');
      this.ui.setupNoFog = !this.ui.setupNoFog;
      this.state.noFog = this.ui.setupNoFog;
      this.updateBattleSetupBar();
      this.showToast(
        this.ui.setupNoFog
          ? '👁️ No Fog selected — entire battlefield will be visible during play!'
          : '🌫️ Fog of War selected — classic fog will activate when the battle begins!',
        'info'
      );
    },

    async finalizeBattleSetupAndPlay() {
      if (!this.state || this.state.setupPhase !== 'placing_capitals') return;
      const res = ENGINE.finalizeBattleSetup(this.state, { noFog: Boolean(this.ui.setupNoFog) });
      if (!res.ok) {
        this.showToast(res.error, 'error');
        return;
      }
      this.ui.setupActivePlayerId = null;
      this.setupPlacementHistory = [];
      this.clearSelection();
      this.syncViewerPlayer();
      this.renderer.zoom = 1.0;
      this.centerOnPlayerCapital(this.ui.viewerPlayerId, true);
      if (this.isOnlineMatch) {
        try { await this.network.pushState(this.state); } catch {}
      }
      this.updateAllHUD();
      this.syncAudioContext('gameplay');
      this.playSfx('horn');
      this.showToast(
        `⚔️ Battle Started! (${this.state.noFog ? 'No Fog — Full Map Visible' : 'Fog of War Enabled'})`,
        'success'
      );
      this.maybeRunBotTurn();
    },

    updateBattleSetupBar() {
      const bar = document.getElementById('battle-setup-bar');
      if (!bar) return;
      const isSetup = Boolean(this.state && this.state.setupPhase === 'placing_capitals');
      bar.classList.toggle('hidden', !isSetup);
      if (!isSetup) return;

      const placedCount = this.state.players.filter((p) => Boolean(p.capitalPos)).length;
      const totalCount = this.state.players.length;
      const allPlaced = placedCount === totalCount;

      const activePlayer =
        ENGINE.getPlayer(this.state, this.ui.setupActivePlayerId) ||
        this.state.players.find((p) => !p.capitalPos) ||
        this.state.players[0];
      if (activePlayer) this.ui.setupActivePlayerId = activePlayer.id;
      const activeFac = activePlayer ? this.getPlayerFaction(activePlayer) : null;

      const instrEl = document.getElementById('bs-instruction');
      if (instrEl) {
        instrEl.textContent = allPlaced
          ? 'All Capitals placed! Click any faction pill to reposition, or Start Battle.'
          : `Click any tile to place ${activeFac ? activeFac.emblem + ' ' : ''}${activePlayer.name}'s Capital (overwrites terrain/caves)`;
      }

      const progEl = document.getElementById('bs-progress');
      if (progEl) progEl.textContent = `${placedCount} / ${totalCount} Placed`;

      const terrainSel = document.getElementById('bs-terrain-select');
      if (terrainSel) {
        terrainSel.value = this.state.terrainPref || 'balanced';
      }

      const fogBtn = document.getElementById('btn-bs-fog');
      if (fogBtn) {
        fogBtn.textContent = this.ui.setupNoFog ? '👁️ No Fog' : '🌫️ Fog: ON';
        fogBtn.classList.toggle('btn-gold', Boolean(this.ui.setupNoFog));
        fogBtn.classList.toggle('btn-secondary', !this.ui.setupNoFog);
      }

      const undoBtn = document.getElementById('btn-bs-undo');
      if (undoBtn) undoBtn.disabled = placedCount === 0;

      const startBtn = document.getElementById('btn-bs-start');
      if (startBtn) {
        startBtn.disabled = !allPlaced;
        startBtn.classList.toggle('glow-gold', allPlaced);
      }

      const pillsBox = document.getElementById('bs-faction-pills');
      if (pillsBox) {
        pillsBox.innerHTML = this.state.players
          .map((p) => {
            const fac = this.getPlayerFaction(p);
            const isActive = p.id === this.ui.setupActivePlayerId;
            const isPlaced = Boolean(p.capitalPos);
            const coords = isPlaced ? `✅ (${p.capitalPos.x}, ${p.capitalPos.y})` : '📍 Place';
            return `<button type="button" class="bs-pill${isActive ? ' active' : ''}${isPlaced ? ' placed' : ''}" data-pid="${p.id}">
              <span class="sp-swatch" style="background:${fac.color}"></span>
              <span>${fac.emblem} ${this.escapeHtml(p.name)}</span>
              <span class="bs-pill-coords">${coords}</span>
            </button>`;
          })
          .join('');
        pillsBox.querySelectorAll('.bs-pill').forEach((btn) => {
          btn.onclick = () => {
            this.ui.setupActivePlayerId = btn.dataset.pid;
            const p = ENGINE.getPlayer(this.state, btn.dataset.pid);
            if (p && p.capitalPos) {
              this.renderer.centerOnTile(p.capitalPos.x, p.capitalPos.y, true);
            }
            this.updateBattleSetupBar();
          };
        });
      }
    },

    // ======================== HUD & INSPECTOR ========================
    getMinEnlistCost(player) {
      const classes = (DATA && (DATA.CLASSES || DATA.UNIT_CLASSES)) || {};
      if (!player) return 999;
      let minCost = Infinity;
      for (const c of Object.values(classes)) {
        if (c.isKing || c.isGeneral || c.isGiant) continue;
        if (c.factionOnly && c.factionOnly !== player.factionId) continue;
        if (typeof c.cost === 'number' && c.cost < minCost) minCost = c.cost;
      }
      return Number.isFinite(minCost) ? minCost : 999;
    },

    canPlayerEnlistAny(player) {
      if (!this.state || !player) return { ok: false, reason: 'Unavailable' };
      const minCost = this.getMinEnlistCost(player);
      if ((player.gold || 0) < minCost) {
        return { ok: false, reason: `Need at least ${minCost}g to enlist (Have ${player.gold || 0}g)` };
      }
      const spawns = ENGINE.getEnlistSpawnTiles(this.state, player.id);
      if (!spawns.length) {
        return { ok: false, reason: 'No open deployment tiles available' };
      }
      return { ok: true, minCost, spawns };
    },

    updateAllHUD() {
      if (!this.state) return;
      const isSetup = this.state.setupPhase === 'placing_capitals';
      const curr = ENGINE.getCurrentPlayer(this.state);
      const viewer = ENGINE.getPlayer(this.state, this.ui.viewerPlayerId) || curr;
      const currFac = this.getPlayerFaction(curr);
      const viewerIncome = ENGINE.computePlayerIncome(this.state, viewer.id);
      const isSpec = Boolean(this.ui.spectatorMode);

      document.getElementById('hud-turn').textContent = isSetup
        ? 'Battle Setup'
        : this.state.winCondition === 'score'
        ? `Turn ${this.state.turn} / ${this.state.maxTurns}`
        : `Turn ${this.state.turn}`;

      const wcBtn = document.getElementById('btn-win-conditions');
      if (wcBtn) {
        const wcCfg = DATA.WIN_CONDITIONS && DATA.WIN_CONDITIONS[this.state.winCondition || 'conquest'];
        wcBtn.title = wcCfg ? `Win Conditions: ${wcCfg.name}` : 'View active win conditions & victory progress';
      }

      const chunksEl = document.getElementById('hud-chunks');
      if (chunksEl) {
        const chunksCount = Object.keys(this.state.chunks).length;
        const noFogTag = !isSetup && this.state.noFog ? ' · 👁️ No Fog' : '';
        chunksEl.textContent =
          this.state.mapMode === 'expanding' ? `🗺️ ${chunksCount} Chunks` : `${this.state.mapMode.toUpperCase()} Map${noFogTag}`;
      }

      const activeBadge = document.getElementById('hud-active-player');
      const currTeam = curr && curr.teamId && DATA.TEAMS ? DATA.TEAMS[String(curr.teamId)] : null;
      const currTeamBadge = currTeam ? ` <span class="team-badge-pill" style="background:${currTeam.bg}">${currTeam.short}</span>` : '';
      const waitingRemote = this.isOnlineMatch && !isSetup && !isSpec && !curr.isBot && !this.isMyTurnToControl();
      activeBadge.innerHTML = isSetup
        ? `🎯 <strong>Placing Capitals</strong>`
        : isSpec
        ? `👁️ <strong>SPECTATING</strong> · <span class="sp-swatch" style="background:${currFac.color}"></span> ${currFac.emblem} ${this.escapeHtml(curr.name)}${currTeamBadge}`
        : `<span class="sp-swatch" style="background:${currFac.color}"></span> ${currFac.emblem} <strong>${this.escapeHtml(curr.name)}</strong>${currTeamBadge}${curr.isBot ? ' (Bot...)' : ''}${waitingRemote ? '<span class="hud-wait-pill">⏳ Waiting...</span>' : ''}`;

      const activeTruces = (!isSetup && !isSpec && viewer && ENGINE.getPlayerActiveTruces)
        ? ENGINE.getPlayerActiveTruces(this.state, viewer.id)
        : [];
      const hasTradeTruce = activeTruces.length > 0;
      const goldEl = document.getElementById('hud-gold');
      goldEl.textContent = isSetup
        ? `🗺️ Pick Starting Sites`
        : isSpec
        ? `👁️ All Fog Removed`
        : `💰 ${viewer.gold}g (+${viewerIncome}/t${hasTradeTruce ? ' 🕊️+15%' : ''})`;
      if (!isSetup && !isSpec && viewer) {
        const owned = ENGINE.getPlayerOwnedObjectives(this.state, viewer.id);
        const capCount = owned.filter((t) => t.objective === 'capital').length;
        const vilCount = owned.filter((t) => t.objective === 'village').length;
        const forgeCount = owned.filter((t) => t.objective === 'forge').length;
        const towerCount = owned.filter((t) => t.objective === 'watchtower').length;
        const parts = [`Base +${DATA.BASE_INCOME}g`];
        if (capCount > 0) parts.push(`${capCount} Capital${capCount > 1 ? 's' : ''} +${capCount * (DATA.OBJECTIVES.capital.income || 0)}g`);
        if (vilCount > 0) parts.push(`${vilCount} Village${vilCount > 1 ? 's' : ''} +${vilCount * (DATA.OBJECTIVES.village.income || 0)}g`);
        if (forgeCount > 0) parts.push(`${forgeCount} Forge${forgeCount > 1 ? 's' : ''} +${forgeCount * (DATA.OBJECTIVES.forge.income || 0)}g`);
        if (towerCount > 0) parts.push(`${towerCount} Watchtower${towerCount > 1 ? 's' : ''} +${towerCount * (DATA.OBJECTIVES.watchtower.income || 0)}g`);
        if (hasTradeTruce) parts.push('Trade Truce +15%');
        goldEl.title = `Income Breakdown (+${viewerIncome}g/turn): ${parts.join(', ')}`;
      } else {
        goldEl.title = '';
      }

      const truceEl = document.getElementById('hud-truce');
      if (truceEl) {
        if (!hasTradeTruce) {
          truceEl.classList.add('hidden');
          truceEl.classList.remove('expiring');
          truceEl.textContent = '';
          truceEl.title = '';
        } else {
          const sorted = activeTruces.slice().sort((a, b) => (a.turnsRemaining || 0) - (b.turnsRemaining || 0));
          const soonest = sorted[0];
          const soonestTurns = soonest.turnsRemaining || 0;
          if (sorted.length === 1) {
            const otherId = soonest.p1 === viewer.id ? soonest.p2 : soonest.p1;
            const partner = ENGINE.getPlayer(this.state, otherId);
            truceEl.textContent = `🕊️ Truce (${partner ? partner.name : 'Ally'}): ${soonestTurns} turn${soonestTurns === 1 ? '' : 's'} remaining`;
          } else {
            truceEl.textContent = `🕊️ ${sorted.length} Truces · ${soonestTurns} turn${soonestTurns === 1 ? '' : 's'} remaining`;
          }
          truceEl.classList.toggle('expiring', soonestTurns === 1);
          truceEl.classList.remove('hidden');
          const tooltipLines = sorted.map((tr) => {
            const oid = tr.p1 === viewer.id ? tr.p2 : tr.p1;
            const op = ENGINE.getPlayer(this.state, oid);
            const tRem = tr.turnsRemaining || 0;
            return `${op ? op.name : oid}: ${tRem} turn${tRem === 1 ? '' : 's'} remaining (+15% Trade Gold)`;
          });
          truceEl.title = `${tooltipLines.join('\n')}\nClick to open Empires`;
          if (!truceEl._boundClick) {
            truceEl._boundClick = true;
            truceEl.onclick = () => {
              const empTab = document.querySelector('.side-tab[data-tab="scores"]');
              if (empTab) empTab.click();
            };
          }
        }
      }

      const canAct = !isSetup && !isSpec && this.isMyTurnToControl();
      const enlistBtn = document.getElementById('btn-enlist');
      if (enlistBtn) {
        const enlistCheck = canAct ? this.canPlayerEnlistAny(viewer) : { ok: false, reason: '' };
        enlistBtn.disabled = !canAct || !enlistCheck.ok;
        enlistBtn.title = !canAct ? '' : (enlistCheck.ok ? 'Enlist a new platoon' : enlistCheck.reason);
      }
      const endTurnBtn = document.getElementById('btn-end-turn');
      endTurnBtn.disabled = !canAct;
      endTurnBtn.classList.toggle('hidden', isSpec || isSetup);

      const endSpecBtn = document.getElementById('btn-end-spectator');
      if (endSpecBtn) endSpecBtn.classList.toggle('hidden', !isSpec);

      const resignBtn = document.getElementById('btn-resign');
      if (resignBtn) {
        const resignTarget = this.getResignTargetPlayer();
        const canResign = !isSetup && !isSpec && !this.state.winnerId && !this.state.allHumansDefeated && Boolean(resignTarget);
        resignBtn.classList.toggle('hidden', !canResign);
      }

      const replayBtn = document.getElementById('btn-replay-recap');
      if (replayBtn) {
        const hasEvents = (this.lastReplayEventsByPlayer[viewer.id] || []).length > 0;
        replayBtn.disabled = isSetup || isSpec || !hasEvents || this.recap.active;
      }

      const genBtn = document.getElementById('btn-general');
      const aliveGeneral = !isSetup && Boolean(ENGINE.getPlayerGeneral(this.state, viewer.id));
      const genCd = !isSetup ? (viewer.generalCooldown || 0) : 0;
      if (isSetup) {
        genBtn.textContent = '👑 General (0/3)';
        genBtn.disabled = true;
        genBtn.classList.remove('glow-gold');
      } else if (aliveGeneral) {
        genBtn.textContent = '👑 General Active';
        genBtn.disabled = true;
        genBtn.classList.remove('glow-gold');
      } else if (genCd > 0) {
        genBtn.textContent = `⏳ New General (${genCd}t)`;
        genBtn.disabled = true;
        genBtn.classList.remove('glow-gold');
      } else if (viewer.platoonsBuilt >= DATA.GENERAL_UNLOCK_PLATOONS) {
        genBtn.textContent = `👑 Craft General (${DATA.GENERAL_COST}g)`;
        genBtn.disabled = !canAct || viewer.gold < DATA.GENERAL_COST;
        genBtn.classList.toggle('glow-gold', canAct && viewer.gold >= DATA.GENERAL_COST);
      } else {
        genBtn.textContent = `👑 General (${viewer.platoonsBuilt}/${DATA.GENERAL_UNLOCK_PLATOONS})`;
        genBtn.disabled = true;
        genBtn.classList.remove('glow-gold');
      }

      // Auto-open Craft Supreme General modal whenever eligible on your turn (after any cave retries & modals)
      this.maybeAutoOpenGeneralModal();

      // Online room pill (compact content-fit label; full invite info in tooltip)
      const roomPill = document.getElementById('hud-room-pill');
      if (this.isOnlineMatch && this.network.roomCode) {
        roomPill.classList.remove('hidden');
        const onlineCount = (this.onlineRoomMeta && this.onlineRoomMeta.presence && this.onlineRoomMeta.presence.onlineCount) || 1;
        roomPill.textContent = `🟢 ${this.network.roomCode} · ${onlineCount}`;
        roomPill.title = `Room ${this.network.roomCode} (${onlineCount} online) — Click to copy invite link`;
      } else {
        roomPill.classList.add('hidden');
      }

      this.updateBattleSetupBar();
      this.updateUnderworldBanner();
      this.updateInspector();
      this.updateLogAndScores();
    },

    updateInspector() {
      const box = document.getElementById('inspector-content');
      if (!this.state) return;

      const viewerId = this.ui.viewerPlayerId;
      const isSpec = Boolean(this.ui.spectatorMode);
      const wid = this.ui.activeWorldId || 'overworld';
      const unit = this.ui.selectedUnitId ? ENGINE.getUnit(this.state, this.ui.selectedUnitId) : null;

      if (unit) {
        const owner = ENGINE.getPlayer(this.state, unit.ownerId);
        const fac = this.getPlayerFaction(owner);
        const isOwn = unit.ownerId === viewerId;
        const isAlly = !isOwn && Boolean(ENGINE.areAllies && ENGINE.areAllies(this.state, unit.ownerId, viewerId));
        const isFriendly = isOwn || isAlly;
        const isRevealed = isSpec || isFriendly || Boolean(unit.revealedTo[viewerId]) || Boolean(unit.alwaysRevealed) || Boolean(unit.isGiant);

        if (!isRevealed) {
          this.renderUnitMapActions();
          box.innerHTML = `
            <div class="insp-header">
              <span class="insp-icon">❓</span>
              <div>
                <div class="insp-title">Unknown ${fac.name} Platoon</div>
                <div class="insp-sub">Stratego Mystery Banner · Owned by ${this.escapeHtml(owner.name)}</div>
              </div>
            </div>
            <p class="insp-note">
              Class, Officer, and exact stats are <strong>hidden</strong>! Move adjacent, engage in combat, use <strong>Spy Recon</strong>, or cast <strong>Apollo's Solar Flare</strong> to unmask this platoon.
            </p>
          `;
          return;
        }

        const uWorld = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(unit) : 'overworld';
        const cls = DATA.CLASSES[unit.classId];
        const stats = ENGINE.getUnitStats(this.state, unit);
        const tile = ENGINE.getTile(this.state, unit.x, unit.y, uWorld);
        const terrain = tile ? DATA.TERRAINS[tile.terrain] : null;
        const canControl = !isSpec && this.isMyTurnToControl() && unit.ownerId === ENGINE.getCurrentPlayer(this.state).id;

        const genPower = ENGINE.getGeneralPower(unit);
        const specText = unit.isGiant
          ? `🗿 Autonomous Guardian Giant — Cannot be manually moved. Patrols near its assigned Capital or Village like an iron golem, crushing enemies who get close. Click 🗿 above the Giant on the map to reassign it (marches ${DATA.GIANT_REASSIGN_SPEED || 3} tiles/turn).`
          : unit.isKing
          ? '🤴 Royal Sovereign — Protect him! If captured by an enemy, he is locked in their Capital Jail until you conquer that Capital.'
          : genPower
          ? `${genPower.icon} <strong>${genPower.name}</strong> (${genPower.generalDesc})`
          : unit.isGeneral && unit.commandBuff
          ? `${DATA.OFFICER_BUFFS[unit.commandBuff].icon} Army Buff: ${DATA.OFFICER_BUFFS[unit.commandBuff].desc}`
          : unit.officerBuff
          ? `${DATA.OFFICER_BUFFS[unit.officerBuff].icon} ${DATA.OFFICER_BUFFS[unit.officerBuff].name} (${DATA.OFFICER_BUFFS[unit.officerBuff].desc})`
          : 'Standard Officer';

        let embarkHintHtml = '';
        if (canControl && !unit.isGiant) {
          const canEmbark = ENGINE.canEmbarkShip(this.state, unit);
          const shipCost = ENGINE.getShipCostForUnit(this.state, unit);
          const adjOceanCount = !unit.inShip && uWorld === 'overworld' ? ENGINE.getAdjacentOceanTiles(this.state, unit).length : 0;
          if (canEmbark) {
            embarkHintHtml = `<div class="insp-tile-mini" style="margin-top:6px;color:#7dd3fc;">⛵ Click any highlighted water tile to embark (${shipCost === 0 ? 'Free!' : shipCost + 'g'} · ends turn)</div>`;
          } else if (adjOceanCount > 0 && unit.movesLeft > 0 && owner.gold < shipCost) {
            embarkHintHtml = `<div class="insp-tile-mini" style="margin-top:6px;color:#94a3b8;">⛵ Need ${shipCost}g to embark onto adjacent water</div>`;
          }
        }

        const relicsHtml = unit.supernaturalBuffs && unit.supernaturalBuffs.length > 0
          ? `<div class="relic-tag-row">${unit.supernaturalBuffs.map((rb) => {
              const info = rb.desc || rb.buffSummary || '';
              const timer = typeof rb.turnsRemaining === 'number' && rb.turnsRemaining > 0 ? ` · ${rb.turnsRemaining}t left` : '';
              return `<span class="relic-badge${rb.isNegative ? ' is-negative' : ''}" title="${this.escapeHtml(info)}">${rb.icon} ${this.escapeHtml(rb.name)}${info ? ` (${this.escapeHtml(info)}${timer})` : timer}</span>`;
            }).join('')}</div>`
          : '';
        const giantPostHtml = unit.isGiant
          ? (() => {
              const dist = unit.assignedPos ? ENGINE.chebyshev(unit.x, unit.y, unit.assignedPos.x, unit.assignedPos.y) : 0;
              const isMarching = dist > (DATA.GIANT_PATROL_RADIUS || 3);
              return `<div class="relic-tag-row">
                <span class="relic-badge">🗿 Autonomous Super Unit</span>
                <span class="relic-badge">${isMarching ? `🚶 Marching to ${this.escapeHtml(unit.assignedSiteName || 'Post')} (${dist} tiles)` : `📍 Guarding ${this.escapeHtml(unit.assignedSiteName || 'Capital')}`}</span>
              </div>`;
            })()
          : '';

        const activeTruce = !isSpec && !isOwn && !isAlly && ENGINE.getActiveTruce ? ENGINE.getActiveTruce(this.state, viewerId, unit.ownerId) : null;
        const diploTag = isSpec || isOwn
          ? ''
          : isAlly
          ? ' · <span style="color:#38bdf8;font-weight:800;">🤝 Ally</span>'
          : activeTruce
          ? ` · <span style="color:#facc15;font-weight:800;">🕊️ Truce (${activeTruce.turnsRemaining} turn${activeTruce.turnsRemaining === 1 ? '' : 's'} remaining)</span>`
          : ' · <span style="color:#f87171;font-weight:800;">⚔️ Enemy</span>';
        const ownerTeam = owner && owner.teamId && DATA.TEAMS ? DATA.TEAMS[String(owner.teamId)] : null;
        const ownerTeamTag = ownerTeam ? ` <span class="team-badge-pill" style="background:${ownerTeam.bg}">${ownerTeam.short}</span>` : '';
        box.innerHTML = `
          <div class="insp-header">
            <span class="insp-icon" style="background:${fac.color}">${cls.icon}</span>
            <div>
              <div class="insp-title">${this.escapeHtml(unit.name)} ${unit.isGiant ? '🗿' : unit.isKing ? '🤴' : unit.isGeneral ? '👑' : ''}</div>
              <div class="insp-sub">${cls.name} · ${fac.emblem} ${this.escapeHtml(owner.name)}${ownerTeamTag}${diploTag}${unit.inShip ? ' · ⛵ At Sea (No Combat)' : ''}${uWorld !== 'overworld' ? ' · 🕳️ Underworld' : ''}</div>
            </div>
          </div>
          <div class="hp-row">
            <span>HP ${unit.hp} / ${unit.maxHp}</span>
            <span>${unit.isGiant ? `Auto-March: ${DATA.GIANT_REASSIGN_SPEED || 3} tiles/turn` : `Moves: ${Math.round(unit.movesLeft * 10) / 10} / ${stats.speed}`}</span>
          </div>
          <div class="hp-track"><div class="hp-fill" style="width:${(unit.hp / unit.maxHp) * 100}%"></div></div>
          ${giantPostHtml}
          ${relicsHtml}
          ${tile && tile.objective === 'capital' ? `<div class="relic-tag-row"><span class="relic-badge">🏰 Capital Fortification (+${DATA.OBJECTIVES.capital.defense} DEF)</span></div>` : ''}
          ${unit.needsUnderwearChange ? `<div class="status-warn">💩 Pooped Pants! March to any Village or Capital to change underwear before attacking!</div>` : ''}
          ${unit.isDrunkThisTurn ? `<div class="status-warn">🍺 Hungover! Lost this turn — sobers up next turn!</div>` : ''}
          ${unit.sabotagedTurns > 0 ? `<div class="status-warn">💣 Sabotaged (${unit.sabotagedTurns}t): -2 DEF, -1 SPD</div>` : ''}
          <div class="stat-pills">
            <div><label>ATK</label>${stats.hpAttackMult < 1 ? `<strong style="color:${stats.hpAttackMult <= 0.3 ? '#f87171' : '#fbbf24'}" title="Wounded: ${Math.round(stats.hpAttackMult * 100)}% of ${stats.fullAttack} base ATK">${stats.attack}</strong><small style="display:block;font-size:10px;color:#fbbf24;">${Math.round(stats.hpAttackMult * 100)}%</small>` : `<strong>${stats.attack}</strong>`}</div>
            <div><label>DEF</label><strong>${stats.defense}${tile && tile.objective === 'capital' ? `<span style="color:#60a5fa;font-size:0.74em;"> +${DATA.OBJECTIVES.capital.defense}</span>` : ''}</strong></div>
            <div><label>SPD</label><strong>${stats.speed}</strong></div>
            <div><label>SIGHT</label><strong>${stats.sight}</strong></div>
            <div><label>RNG</label><strong>${stats.range}</strong></div>
            <div><label>INFIL</label><strong>${stats.infiltration}</strong></div>
          </div>
          <div class="insp-spec">${specText}</div>
          ${terrain ? `<div class="insp-tile-mini">Standing on: <strong>${tile.objective && DATA.OBJECTIVES[tile.objective] ? `${DATA.OBJECTIVES[tile.objective].icon} ${this.escapeHtml(tile.siteName || DATA.OBJECTIVES[tile.objective].name)} · ` : ''}${terrain.name}</strong> (Def ${ENGINE.getTerrainDefenseBonus(this.state, unit, tile) >= 0 ? '+' : ''}${ENGINE.getTerrainDefenseBonus(this.state, unit, tile)})</div>` : ''}
          ${embarkHintHtml}
        `;
        this.renderUnitMapActions();
        return;
      }

      this.renderUnitMapActions();

      // Tile inspector
      if (this.ui.selectedTile) {
        const { x, y } = this.ui.selectedTile;
        const tile = ENGINE.getTile(this.state, x, y, wid);
        const exp = ENGINE.getWorldExplored ? ENGINE.getWorldExplored(this.state, viewerId, wid) : (this.state.explored[viewerId] || {});
        if (!tile || (!isSpec && !exp[tileKey(x, y)])) {
          box.innerHTML = `<div class="insp-note">Unexplored Fog (${x}, ${y}). Send scouts or Outriders to uncover this frontier!</div>`;
          return;
        }
        const terrain = DATA.TERRAINS[tile.terrain];
        const obj = tile.objective ? DATA.OBJECTIVES[tile.objective] : null;
        const owner = tile.ownerId ? ENGINE.getPlayer(this.state, tile.ownerId) : null;
        const prisoners = wid === 'overworld' && tile.objective === 'capital' ? ENGINE.getJailedKingsAt(this.state, x, y) : [];
        const viewerPlayer = ENGINE.getPlayer(this.state, viewerId) || ENGINE.getCurrentPlayer(this.state);
        const canEnlistHere =
          wid === 'overworld' &&
          !isSpec &&
          this.isMyTurnToControl() &&
          viewerPlayer &&
          tile.ownerId === viewerPlayer.id &&
          (tile.objective === 'capital' || tile.objective === 'village');
        const hasAliveGenHere = owner ? Boolean(ENGINE.getPlayerGeneral(this.state, owner.id)) : false;
        const genCdHere = owner ? (owner.generalCooldown || 0) : 0;
        const genUnlockedHere =
          canEnlistHere && owner && !hasAliveGenHere && (owner.platoonsBuilt || 0) >= DATA.GENERAL_UNLOCK_PLATOONS;
        const canCraftGeneralHere = genUnlockedHere && ENGINE.canCraftGeneral(this.state, owner.id);
        const genHereLabel = genCdHere > 0 ? `⏳ New General (${genCdHere}t)` : `👑 Craft General Here (${DATA.GENERAL_COST}g)`;
        const jailHtml = prisoners.length > 0
          ? `<div class="status-warn" style="color:#fef08a; background:rgba(180,83,9,0.28); border-color:rgba(250,204,21,0.55); margin-top:8px;">⛓️ <strong>Capital Jail:</strong> Holding ${prisoners.map((k) => {
              const ko = ENGINE.getPlayer(this.state, k.ownerId);
              return `${this.escapeHtml(k.name)} (${ko ? this.escapeHtml(ko.name) : 'Rival'})`;
            }).join(', ')} — Capture this Capital to free or claim!</div>`
          : '';
        const caveMinersHtml = wid === 'overworld' && tile.objective === 'cave' ? this.renderCaveMinersHtml(x, y) : '';
        const isNeutralSpecial = tile.objective === 'cave' || tile.objective === 'tunnel_cave' || tile.objective === 'tunnel_exit' || tile.objective === 'olympus_peak' || tile.objective === 'whirlpool';
        box.innerHTML = `
          <div class="insp-header">
            <span class="insp-icon">${obj ? obj.icon : '🗺️'}</span>
            <div>
              <div class="insp-title">${terrain.name} (${x}, ${y})</div>
              <div class="insp-sub">Move Cost: ${terrain.moveCost >= 99 ? 'Impassable' : terrain.moveCost} · Base Def: ${terrain.defense >= 0 ? '+' : ''}${terrain.defense}</div>
            </div>
          </div>
          <p class="insp-note">${terrain.description}</p>
          ${obj ? `<div class="insp-spec"><strong>${obj.icon} ${this.escapeHtml(tile.siteName || obj.name)}</strong>${tile.siteName ? ` (${obj.name})` : ''}${isNeutralSpecial ? ' · Open to All Factions' : owner ? ` · Owned by ${this.escapeHtml(owner.name)}` : ' · Neutral — move onto it to capture!'}<br/>${obj.desc}</div>` : ''}
          ${caveMinersHtml ? `<div class="insp-spec" style="margin-top:8px;">${caveMinersHtml}</div>` : ''}
          ${wid === 'overworld' && tile.objective === 'cave' ? `<div class="action-grid" style="margin-top:10px;"><button class="btn btn-sm btn-gold" id="act-tile-cave-info">⛏️ Cave Overview</button></div>` : ''}
          ${(() => {
            if (!canEnlistHere) return '';
            const enlistCheck = this.canPlayerEnlistAny(viewerPlayer);
            const enlistDisabled = !enlistCheck.ok;
            const enlistTitle = enlistDisabled ? this.escapeHtml(enlistCheck.reason) : 'Enlist a new platoon at this settlement';
            return `<div class="action-grid" style="margin-top:10px;"><button class="btn btn-sm btn-gold" id="act-tile-enlist" ${enlistDisabled ? 'disabled' : ''} title="${enlistTitle}">🛡️ Enlist Platoon Here</button>${genUnlockedHere ? `<button class="btn btn-sm btn-gold${canCraftGeneralHere ? ' glow-gold' : ''}" id="act-tile-general" ${!canCraftGeneralHere ? 'disabled' : ''}>${genHereLabel}</button>` : ''}</div>`;
          })()}
          ${jailHtml}
        `;
        const tileEnlistBtn = document.getElementById('act-tile-enlist');
        if (tileEnlistBtn) tileEnlistBtn.onclick = () => this.openEnlistModal(tileKey(x, y));
        const tileGeneralBtn = document.getElementById('act-tile-general');
        if (tileGeneralBtn) tileGeneralBtn.onclick = () => this.openGeneralModal(tileKey(x, y));
        const tileCaveBtn = document.getElementById('act-tile-cave-info');
        if (tileCaveBtn) tileCaveBtn.onclick = () => this.openCaveOverviewModal(x, y);
        return;
      }

      box.innerHTML = isSpec
        ? `<p class="insp-note">👁️ <strong>Spectator Mode:</strong> All fog of war is removed! Pan around to watch the bots battle, inspect any platoon or Capital Jail, and click <strong>⏹️ End Game</strong> anytime.</p>`
        : `<p class="insp-note">Tap or click any of your platoons to move, attack, recover health, spy, or embark on a Ship. Protect your Royal King!</p>`;
    },

    renderUnitMapActions() {
      const bar = document.getElementById('unit-map-actions');
      if (!bar) return;
      if (!this.state || this.state.setupPhase || this.ui.spectatorMode || this.recap.active || this.cutsceneActive || !this.isMyTurnToControl()) {
        bar.innerHTML = '';
        bar.classList.add('hidden');
        return;
      }

      const unit = this.ui.selectedUnitId ? ENGINE.getUnit(this.state, this.ui.selectedUnitId) : null;
      const wid = this.ui.activeWorldId || 'overworld';
      const uWorld = unit ? (ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(unit) : 'overworld') : null;
      const curr = ENGINE.getCurrentPlayer(this.state);
      if (!unit || unit.hp <= 0 || unit.inCave || uWorld !== wid || !curr || unit.ownerId !== curr.id) {
        bar.innerHTML = '';
        bar.classList.add('hidden');
        return;
      }

      const owner = ENGINE.getPlayer(this.state, unit.ownerId);
      const tile = ENGINE.getTile(this.state, unit.x, unit.y, uWorld);
      const stats = ENGINE.getUnitStats(this.state, unit);
      const genPower = ENGINE.getGeneralPower(unit);
      const trialPower = ENGINE.getUnitTrialPower ? ENGINE.getUnitTrialPower(unit) : null;

      let html = '';
      if (unit.isGiant) {
        const sites = ENGINE.getPlayerOwnedObjectives(this.state, unit.ownerId).filter(
          (t) => t.objective === 'capital' || t.objective === 'village'
        );
        if (sites.length > 0) {
          const optsHtml = sites
            .map((t) => {
              const k = tileKey(t.x, t.y);
              const icon = DATA.OBJECTIVES[t.objective].icon;
              const sName = t.siteName || DATA.OBJECTIVES[t.objective].name;
              const sel = k === unit.assignedSiteKey ? ' selected' : '';
              return `<option value="${k}"${sel}>${icon} ${this.escapeHtml(sName)} (${t.x}, ${t.y})</option>`;
            })
            .join('');
          html = `
            <div class="uma-giant-wrap">
              <button type="button" class="uma-btn is-gold" id="uma-giant-toggle" data-tip="Reassign Guardian Post">🗿</button>
              <div id="uma-giant-pop" class="uma-giant-pop hidden">
                <div style="font-size:11px;font-weight:800;color:#fde68a;">📍 Reassign Giant (${DATA.GIANT_REASSIGN_SPEED || 3} tiles/turn)</div>
                <select id="uma-giant-select" class="input-select" style="width:100%;font-size:12px;">${optsHtml}</select>
                <button type="button" class="btn btn-sm btn-gold" id="uma-giant-confirm" style="width:100%;">🗿 Reassign</button>
              </div>
            </div>
          `;
        }
      } else {
        const canSurface = ENGINE.canExitUnderworld ? ENGINE.canExitUnderworld(this.state, unit) : false;
        const canRecover = ENGINE.canRecover(this.state, unit);
        const recAmt = Math.max(0, Math.min(Math.max(1, Math.round(unit.maxHp * 0.5)), unit.maxHp - unit.hp));
        const onOwnedBase = uWorld === 'overworld' && tile && tile.ownerId === unit.ownerId && (tile.objective === 'capital' || tile.objective === 'village');
        const canCave = ENGINE.canEnterCave && ENGINE.canEnterCave(this.state, unit);
        const sabTargets = ENGINE.getSabotageTargets(this.state, unit);
        const healTargets = ENGINE.getHealTargets(this.state, unit);
        const canTrial = ENGINE.canUseTrialPower ? ENGINE.canUseTrialPower(this.state, unit) : false;
        const canHades = ENGINE.canUseHadesPower ? ENGINE.canUseHadesPower(this.state, unit) : false;
        const canGod = ENGINE.canUseGodPower(this.state, unit);

        if (canSurface) {
          html += `<button type="button" class="uma-btn is-gold" id="uma-exit-uw" data-tip="Surface to Overworld">☀️</button>`;
        }
        if (canRecover) {
          html += `<button type="button" class="uma-btn" id="uma-recover" data-tip="Recover Health (+${recAmt} HP · 50% max)">⛺<span class="uma-badge">+${recAmt}</span></button>`;
        }
        if (onOwnedBase) {
          const siteLabel = tile.objective === 'capital' ? 'Capital' : 'Village';
          html += `<button type="button" class="uma-btn is-gold" id="uma-enlist" data-tip="Enlist at ${siteLabel}">🛡️</button>`;
          const hasAliveGen = Boolean(ENGINE.getPlayerGeneral(this.state, owner.id));
          const genCd = owner.generalCooldown || 0;
          const genUnlocked = !hasAliveGen && (owner.platoonsBuilt || 0) >= DATA.GENERAL_UNLOCK_PLATOONS;
          if (genUnlocked) {
            const canGen = ENGINE.canCraftGeneral(this.state, owner.id);
            const tip = genCd > 0 ? `New General (${genCd}t cooldown)` : `Craft General (${DATA.GENERAL_COST}g)`;
            html += `<button type="button" class="uma-btn is-gold${canGen ? ' is-glow' : ''}" id="uma-general" ${!canGen ? 'disabled' : ''} data-tip="${tip}">👑${genCd > 0 ? `<span class="uma-badge">${genCd}t</span>` : ''}</button>`;
          }
        }
        if (canCave) {
          html += `<button type="button" class="uma-btn is-gold" id="uma-cave" data-tip="Enter Gold Cave (D6/turn)">⛏️</button>`;
        } else if (uWorld === 'overworld' && tile && tile.objective === 'cave' && !unit.inShip && (unit.isKing || unit.isGeneral)) {
          html += `<button type="button" class="uma-btn" disabled data-tip="Kings & Generals Don't Mine">⛏️</button>`;
        }
        if (!unit.inShip && !unit.hasActed) {
          html += `<button type="button" class="uma-btn" id="uma-spy" data-tip="Spy Recon (r${1 + stats.infiltration})">🕵️</button>`;
        }
        if (sabTargets.length > 0) {
          html += `<button type="button" class="uma-btn${this.ui.actionMode === 'sabotage' ? ' is-active' : ''}" id="uma-sabotage" data-tip="Sabotage (${sabTargets.length})">💣<span class="uma-badge">${sabTargets.length}</span></button>`;
        }
        if (healTargets.length > 0) {
          html += `<button type="button" class="uma-btn${this.ui.actionMode === 'heal' ? ' is-active' : ''}" id="uma-heal" data-tip="Heal Ally (+6 HP)">➕</button>`;
        }
        if (trialPower && trialPower.active) {
          const tcd = unit.trialCooldown || 0;
          html += `<button type="button" class="uma-btn ${this.ui.actionMode === 'trial_power' ? 'is-active' : 'is-gold'}" id="uma-trial" ${!canTrial ? 'disabled' : ''} data-tip="${this.escapeHtml(trialPower.activeName)}${tcd > 0 ? ` (${tcd}t)` : ''}">${trialPower.icon}${tcd > 0 ? `<span class="uma-badge">${tcd}t</span>` : ''}</button>`;
        }
        if (unit.hadesPower) {
          const uses = unit.hadesPower.usesLeft || 0;
          html += `<button type="button" class="uma-btn ${this.ui.actionMode === 'hades_drain' ? 'is-active' : 'is-gold'}" id="uma-hades" ${!canHades ? 'disabled' : ''} data-tip="Stygian Drain 4×4${uses > 0 ? ' (1 Use)' : ' (Spent)'}">💀${uses > 0 ? '<span class="uma-badge">1</span>' : ''}</button>`;
        }
        if (genPower && genPower.active) {
          const cd = unit.abilityCooldown || 0;
          const actLabel = genPower.activeName || (genPower.active === 'thunderbolt' ? 'Strike' : 'Reveal');
          html += `<button type="button" class="uma-btn ${this.ui.actionMode === 'god_power' ? 'is-active' : 'is-gold'}" id="uma-god" ${!canGod ? 'disabled' : ''} data-tip="${this.escapeHtml(actLabel)}${cd > 0 ? ` (${cd}t)` : ''}">${genPower.icon}${cd > 0 ? `<span class="uma-badge">${cd}t</span>` : ''}</button>`;
        }
      }

      if (!html) {
        bar.innerHTML = '';
        bar.classList.add('hidden');
        return;
      }

      bar.innerHTML = html;
      bar.classList.remove('hidden');

      if (!bar._eventsBound) {
        bar._eventsBound = true;
        ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach((evt) => {
          bar.addEventListener(evt, (e) => e.stopPropagation());
        });
      }

      const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
      bind('uma-giant-toggle', () => {
        this.playSfx('select');
        document.getElementById('uma-giant-pop')?.classList.toggle('hidden');
      });
      bind('uma-giant-confirm', async () => {
        const sel = document.getElementById('uma-giant-select');
        if (!sel || !sel.value) return;
        const res = ENGINE.reassignGiant(this.state, unit.id, sel.value);
        if (res.ok) {
          this.playSfx('horn');
          this.showToast(`🗿 ${unit.name} reassigned to ${res.siteName}! It will march ${DATA.GIANT_REASSIGN_SPEED || 3} tiles/turn.`, 'success');
          this.selectUnit(unit);
          await this.afterPlayerAction();
        } else {
          this.playSfx('error');
          this.showToast(res.error, 'error');
        }
      });
      bind('uma-exit-uw', async () => {
        const res = ENGINE.exitUnderworld(this.state, unit.id);
        if (res.ok) {
          this.playSfx('god_power');
          this.switchWorldView('overworld', res.x, res.y);
          this.showToast(`☀️ ${unit.name} surfaced at ${res.siteName}!`, 'success');
          this.selectUnit(unit);
          await this.afterPlayerAction();
        } else {
          this.playSfx('error');
          this.showToast(res.error, 'error');
        }
      });
      bind('uma-recover', async () => {
        const res = ENGINE.recoverUnit(this.state, unit.id);
        if (res.ok) {
          this.playSfx('heal');
          this.showToast(`⛺ ${unit.name} rested for the turn and recovered +${res.healed} HP!`, 'success');
          this.selectUnit(unit);
          await this.afterPlayerAction();
        } else {
          this.playSfx('error');
          this.showToast(res.error, 'error');
        }
      });
      bind('uma-enlist', () => { this.playSfx('select'); this.openEnlistModal(tileKey(unit.x, unit.y)); });
      bind('uma-general', () => { this.playSfx('select'); this.openGeneralModal(tileKey(unit.x, unit.y)); });
      bind('uma-cave', () => { this.playSfx('select'); this.openCaveEntryModal(unit, () => this.afterPlayerAction()); });
      bind('uma-spy', async () => {
        const res = ENGINE.spyAction(this.state, unit.id);
        if (res.ok) {
          this.playSfx('spy');
          this.showToast(`🕵️ Spy Recon complete (${res.revealedCount} hidden unit${res.revealedCount === 1 ? '' : 's'} unmasked)!`, 'success');
          this.selectUnit(unit);
          await this.afterPlayerAction();
        }
      });
      bind('uma-sabotage', () => { this.playSfx('select'); this.setActionMode('sabotage'); });
      bind('uma-heal', () => { this.playSfx('select'); this.setActionMode('heal'); });
      bind('uma-trial', () => { this.playSfx('select'); this.setActionMode('trial_power'); });
      bind('uma-hades', () => { this.playSfx('select'); this.setActionMode('hades_drain'); });
      bind('uma-god', () => { this.playSfx('select'); this.setActionMode('god_power'); });

      this.positionUnitMapActions();
    },

    positionUnitMapActions() {
      const bar = document.getElementById('unit-map-actions');
      if (!bar || bar.classList.contains('hidden')) return;
      const unit = this.state && this.ui.selectedUnitId ? ENGINE.getUnit(this.state, this.ui.selectedUnitId) : null;
      if (!unit || unit.hp <= 0 || unit.inCave) {
        bar.classList.add('hidden');
        return;
      }
      const pos = this.renderer.tileToScreenCenter(unit.x, unit.y);
      const wrap = bar.parentElement;
      const w = wrap ? wrap.clientWidth : this.renderer.width;
      const h = wrap ? wrap.clientHeight : this.renderer.height;
      const yOff = Math.max(44, 52 * (this.renderer.zoom || 1));
      const x = Math.max(80, Math.min(w - 80, pos.x));
      const y = Math.max(54, Math.min(h - 16, pos.y - yOff));
      bar.style.left = `${x.toFixed(1)}px`;
      bar.style.top = `${y.toFixed(1)}px`;
    },

    updateLogAndScores() {
      const logBox = document.getElementById('log-content');
      logBox.innerHTML = this.state.logs
        .slice(0, 35)
        .map((l) => `<div class="log-entry log-${l.kind}"><span class="log-turn">T${l.turn}</span> ${this.escapeHtml(l.text)}</div>`)
        .join('');

      const scoreBox = document.getElementById('scores-content');
      const ranked = ENGINE.getRankings(this.state);
      const giantStep = DATA.GIANT_VICTORIES_THRESHOLD || 10;
      const viewerId = this.isOnlineMatch && this.onlineMyPlayerId ? this.onlineMyPlayerId : this.ui.viewerPlayerId;
      const viewerP = ENGINE.getPlayer(this.state, viewerId);
      const canHumanDip = Boolean(viewerP && !viewerP.isBot && !viewerP.eliminated && !this.state.winnerId && !this.state.setupPhase && !this.ui.spectatorMode);

      scoreBox.innerHTML = ranked
        .map((r, i) => {
          const p = r.player;
          const fac = this.getPlayerFaction(p);
          const objs = ENGINE.getPlayerOwnedObjectives(this.state, p.id).length;
          const jailNote = r.kingJailed ? ` · ⛓️ King in ${this.escapeHtml(r.kingJailerName || 'Enemy')} Jail` : '';
          const kills = p.kills || 0;
          const livingGiants = this.state.units.filter((u) => u.hp > 0 && u.ownerId === p.id && u.isGiant).length;
          const giantNote = ` · 🗿 ${livingGiants > 0 ? `${livingGiants} Giant${livingGiants > 1 ? 's' : ''}, ` : ''}${kills % giantStep}/${giantStep} wins`;
          const pTeam = p.teamId && DATA.TEAMS ? DATA.TEAMS[String(p.teamId)] : null;
          const pTeamBadge = pTeam ? `<span class="team-badge-pill" style="background:${pTeam.bg}">${pTeam.short}</span>` : '';

          let dipHtml = '';
          if (canHumanDip && p.id !== viewerId && !p.eliminated && !ENGINE.areAllies(this.state, viewerId, p.id)) {
            const truce = ENGINE.getActiveTruce ? ENGINE.getActiveTruce(this.state, viewerId, p.id) : null;
            const proposals = this.state.truceProposals || [];
            const incoming = proposals.find((pr) => pr.fromId === p.id && pr.toId === viewerId);
            const outgoing = proposals.find((pr) => pr.fromId === viewerId && pr.toId === p.id);
            if (truce) {
              dipHtml = `<div><span class="truce-badge-pill">🕊️ Truce · ${truce.turnsRemaining} turn${truce.turnsRemaining === 1 ? '' : 's'} remaining (+15%g)</span>`;
              if (truce.turnsRemaining === 1 && !truce.willExpire && !(truce.renewBy && truce.renewBy[viewerId])) {
                dipHtml += ` <button type="button" class="btn btn-gold btn-sm dip-action-btn" data-dip-renew="${truce.id}">🔄 Renew?</button>`;
              }
              dipHtml += `</div>`;
            } else if (incoming) {
              dipHtml = `<div><button type="button" class="btn btn-gold btn-sm dip-action-btn" data-dip-review="${incoming.id}">🤝 Review Truce</button></div>`;
            } else if (outgoing) {
              dipHtml = `<div><span class="truce-badge-pill">⏳ Truce Offered</span></div>`;
            } else {
              dipHtml = `<div><button type="button" class="btn btn-secondary btn-sm dip-action-btn" data-dip-offer="${p.id}">🤝 Offer Truce</button></div>`;
            }
          }

          return `
            <div class="score-row ${p.eliminated ? 'eliminated' : ''}">
              <span class="sp-swatch" style="background:${fac.color}"></span>
              <div class="score-info">
                <strong>#${i + 1} ${fac.emblem} ${this.escapeHtml(p.name)}${pTeamBadge}</strong>
                <small>${fac.name} · ${r.livingUnits} Unit${r.livingUnits === 1 ? '' : 's'} · ${objs} Site${objs === 1 ? '' : 's'}${giantNote}${jailNote}</small>
                ${dipHtml}
              </div>
              <div class="score-pts">${p.eliminated ? (p.resigned ? 'RESIGNED' : 'OUT') : r.score + ' pts'}</div>
            </div>
          `;
        })
        .join('');

      scoreBox.querySelectorAll('[data-dip-offer]').forEach((btn) => {
        btn.onclick = async () => {
          const targetId = btn.dataset.dipOffer;
          const targetP = ENGINE.getPlayer(this.state, targetId);
          const res = ENGINE.offerTruce(this.state, viewerId, targetId);
          if (!res.ok) {
            this.playSfx('error');
            this.showToast(res.error, 'error');
            return;
          }
          if (res.status === 'accepted') {
            this.playSfx('gold');
            this.showToast(`🕊️ ${targetP ? targetP.name : 'Faction'} accepted! 5-turn Truce (+15% Trade Gold)!`, 'success');
          } else if (res.status === 'declined') {
            this.playSfx('tile');
            this.showToast(`⚔️ ${targetP ? targetP.name : 'Faction'} declined your truce offer.`, 'info');
          } else {
            this.playSfx('select');
            this.showToast(`🕊️ Truce offered to ${targetP ? targetP.name : 'Faction'}!`, 'info');
          }
          this.updateAllHUD();
          if (this.isOnlineMatch) {
            try { await this.network.pushState(this.state); } catch {}
          }
        };
      });

      scoreBox.querySelectorAll('[data-dip-review]').forEach((btn) => {
        btn.onclick = () => {
          const prop = (this.state.truceProposals || []).find((pr) => pr.id === btn.dataset.dipReview);
          if (prop) this.openDiplomacyModal({ kind: 'proposal', proposal: prop, viewerId });
        };
      });

      scoreBox.querySelectorAll('[data-dip-renew]').forEach((btn) => {
        btn.onclick = () => {
          const truce = (this.state.truces || []).find((t) => t.id === btn.dataset.dipRenew);
          if (truce) this.openDiplomacyModal({ kind: 'renewal', truce, viewerId });
        };
      });
    },

    updateCombatPreview(tx, ty) {
      const bar = document.getElementById('combat-preview-bar');
      const unit = this.ui.selectedUnitId ? ENGINE.getUnit(this.state, this.ui.selectedUnitId) : null;
      if (!unit || !this.isMyTurnToControl()) {
        bar.classList.add('hidden');
        return;
      }
      const wid = this.ui.activeWorldId || 'overworld';
      const target = ENGINE.getUnitAt(this.state, tx, ty, wid);
      if (!target || !this.ui.attackableUnitIds.includes(target.id)) {
        bar.classList.add('hidden');
        return;
      }
      const p = ENGINE.previewCombat(this.state, unit.id, target.id);
      if (!p) {
        bar.classList.add('hidden');
        return;
      }
      const tags = [];
      if (p.ambush) tags.push('🗡️ AMBUSH');
      if (p.siegeBonus) tags.push('🪨 SIEGE');
      if (p.aresBonus) tags.push('🔥 ARES');
      if (p.capitalDef) tags.push(`🏰 CAPITAL (+${DATA.OBJECTIVES.capital.defense} DEF)`);
      if (p.killsDefender) tags.push(target.isKing ? '⛓️ CAPTURES KING (+20g)' : '💀 DESTROYS TARGET');

      bar.innerHTML = `
        <strong>Attack Preview:</strong> Deal <span class="dmg-deal">${p.damage} dmg</span>
        ${p.canCounter ? `· Take <span class="dmg-take">${p.counterDamage} counter</span>` : '· <span class="dmg-safe">No counter-attack!</span>'}
        ${tags.length ? `· <em>${tags.join(' ')}</em>` : ''}
      `;
      bar.classList.remove('hidden');
    },

    centerOnNextReadyUnit() {
      const viewerId = this.ui.viewerPlayerId;
      const ready = this.state.units.filter(
        (u) => u.hp > 0 && u.ownerId === viewerId && !u.autonomous && !u.isGiant && !u.inCave && (u.movesLeft > 0 || !u.hasActed)
      );
      if (ready.length === 0) {
        this.showToast('All your platoons have acted this turn! Click End Turn.', 'info');
        return;
      }
      const currIdx = ready.findIndex((u) => u.id === this.ui.selectedUnitId);
      const next = ready[(currIdx + 1) % ready.length];
      const nextWorld = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(next) : 'overworld';
      if (this.ui.activeWorldId !== nextWorld) {
        this.ui.activeWorldId = nextWorld;
        this.updateUnderworldBanner();
      }
      this.renderer.centerOnTile(next.x, next.y);
      this.selectUnit(next);
    },

    closeOutcomeCutscene(silent) {
      clearInterval(this._ocInterval);
      const modal = document.getElementById('outcome-cutscene-modal');
      if (modal) modal.classList.add('hidden');
      const wasActive = Boolean(this.outcomeCutsceneActive);
      this.outcomeCutsceneActive = false;
      this.cutsceneActive = false;
      const cb = this._ocOnDone;
      this._ocOnDone = null;
      if (!silent && wasActive && cb) cb();
    },

    playOutcomeCutscene(info, onDone) {
      this.closeBattleCutscene();
      this.closeCapitalCutscene();
      this.closeKingCutscene();
      this.closeOutcomeCutscene(true);

      const modal = document.getElementById('outcome-cutscene-modal');
      if (!modal) {
        if (onDone) onDone();
        return;
      }

      this.outcomeCutsceneActive = true;
      this.cutsceneActive = true;
      this._ocOnDone = onDone || null;

      const card = document.getElementById('outcome-cutscene-card');
      const stage = document.getElementById('oc-stage');
      const badge = document.getElementById('oc-badge');
      const scene = document.getElementById('oc-scene');
      const title = document.getElementById('oc-title');
      const sub = document.getElementById('oc-sub');
      const timerFill = document.getElementById('oc-timer-fill');
      const contBtn = document.getElementById('btn-oc-continue');

      const isDefeat = Boolean(info && info.isDefeat);
      const allResigned = Boolean(info && info.allResigned);
      const winner = info ? info.winner : null;
      const fac = info ? info.fac : null;

      if (card) card.className = `modal-card capital-cutscene-card outcome-cutscene-card${isDefeat ? ' is-defeat' : ''}`;
      if (stage) stage.className = `cc-stage${isDefeat ? ' cc-lost' : ''}`;
      if (badge) {
        badge.textContent = isDefeat
          ? (allResigned ? '🏳️ CAMPAIGN CONCLUDED' : '💀 EMPIRE FALLEN')
          : '🏆 SUPREME VICTORY';
      }
      if (title) {
        title.textContent = isDefeat
          ? (allResigned ? 'MATCH CONCLUDED' : 'DEFEAT')
          : winner
          ? `${fac ? `${fac.emblem} ` : ''}${winner.name.toUpperCase()} WINS!`
          : 'VICTORY!';
      }
      if (sub) {
        sub.textContent = (info && info.reason) || '';
      }

      const artSrc = isDefeat ? 'assets/events/defeat_banner.jpg' : 'assets/events/victory_banner.jpg';
      const overlayStyle = isDefeat
        ? 'background: radial-gradient(circle at 50% 42%, rgba(220,38,38,0.22), rgba(14,8,12,0.72));'
        : 'background: radial-gradient(circle at 50% 36%, rgba(250,204,21,0.24), rgba(15,23,42,0.52));';
      const imgStyle = isDefeat ? 'filter: saturate(0.6) contrast(1.08);' : '';
      const ribbonText = isDefeat
        ? (allResigned ? '🏳️ End of Match' : '💀 Fall of the Realm')
        : (winner && fac ? `${fac.emblem} ${this.escapeHtml(fac.name)}` : '🏆 Realm Unified');

      if (scene) {
        scene.innerHTML = `
          <div class="popup-art-frame sup-art-frame">
            <img class="popup-hero-img" src="${artSrc}" alt="${isDefeat ? 'Defeat' : 'Victory'}" style="${imgStyle}" onerror="this.onerror=null;this.src='assets/splash-bg.jpg';" />
            <div class="sup-art-overlay" style="${overlayStyle}"></div>
            <div class="popup-art-vignette"></div>
            <span class="sup-art-faction-ribbon">${ribbonText}</span>
            <span class="sup-art-badge-pill">⏱️ Turn ${info ? info.turn : this.state.turn}</span>
          </div>
        `;
      }
      if (contBtn) contBtn.onclick = () => this.closeOutcomeCutscene();
      const openedAt = performance.now();
      modal.onclick = (e) => {
        if (e.target === modal && performance.now() - openedAt > 250) this.closeOutcomeCutscene();
      };
      modal.classList.remove('hidden');
    },

    renderVictoryLedger(ranked, isDefeat, allResigned, winner, fac) {
      const card = document.getElementById('victory-ledger-card');
      const crest = document.getElementById('victory-crest');
      if (card) {
        card.className = `modal-card victory-ledger-card ${isDefeat ? 'is-eliminated' : 'is-victory'}`;
      }
      if (crest) {
        crest.textContent = isDefeat ? (allResigned ? '🏳️' : '💀') : '🏆';
      }

      document.getElementById('victory-title').textContent = isDefeat
        ? (allResigned ? '🏳️ Match Ended — Final Rankings' : '💀 Empire Fallen — Final Rankings')
        : winner
        ? `🏆 ${fac ? `${fac.emblem} ` : ''}${winner.name} Wins!`
        : '🏆 Final Rankings';
      document.getElementById('victory-reason').textContent = this.state.winReason || '';

      const metaPills = document.getElementById('victory-meta-pills');
      if (metaPills) {
        const chunksCount = Object.keys(this.state.chunks || {}).length;
        const mapLabel = this.state.mapMode === 'expanding'
          ? `Expanding (${chunksCount} Chunks)`
          : `${(this.state.mapMode || 'medium').toUpperCase()} Map`;
        const winDef = DATA.WIN_CONDITIONS && DATA.WIN_CONDITIONS[this.state.winCondition];
        const decreeLabel = winDef ? winDef.name.replace(/\s*\(Recommended\)/i, '') : (this.state.winCondition || 'Regicide');
        metaPills.innerHTML = `
          <span class="vl-meta-pill">⏱️ Turn ${this.state.turn}</span>
          <span class="vl-meta-pill">🗺️ ${this.escapeHtml(mapLabel)}</span>
          <span class="vl-meta-pill">👑 ${this.escapeHtml(decreeLabel)}</span>
        `;
      }

      const entries = ranked.map((r, idx) => ({ ...r, rank: idx + 1 }));
      const maxOf = (fn) => (entries.length ? Math.max(...entries.map(fn)) : 0);
      const peaks = {
        score: maxOf((r) => r.score),
        platoonsBuilt: maxOf((r) => r.platoonsBuilt),
        kills: maxOf((r) => r.kills),
        tilesMoved: maxOf((r) => r.tilesMoved),
        kingsCaptured: maxOf((r) => r.kingsCaptured),
        territory: maxOf((r) => r.capitalsCaptured + r.villagesCaptured),
        goldEarned: maxOf((r) => r.goldEarned),
        relicsClaimed: maxOf((r) => r.relicsClaimed),
        giantsSpawned: maxOf((r) => r.giantsSpawned),
      };

      const sortKey = this._vlSortKey || 'rank';
      const sortDir = this._vlSortDir || 'asc';
      const rows = entries.slice();
      if (sortKey !== 'rank') {
        const dir = sortDir === 'asc' ? 1 : -1;
        rows.sort((a, b) => {
          if (sortKey === 'name') return a.player.name.localeCompare(b.player.name) * dir;
          if (sortKey === 'territory') {
            return ((a.capitalsCaptured + a.villagesCaptured) - (b.capitalsCaptured + b.villagesCaptured)) * dir;
          }
          return ((a[sortKey] || 0) - (b[sortKey] || 0)) * dir;
        });
      } else if (sortDir === 'desc') {
        rows.reverse();
      }

      const headers = [
        { key: 'rank', label: '#' },
        { key: 'name', label: 'Commander & Faction' },
        { key: 'score', label: 'Score' },
        { key: 'platoonsBuilt', label: '🛡️ Enlisted' },
        { key: 'kills', label: '⚔️ Killed' },
        { key: 'tilesMoved', label: '🥾 Moved' },
        { key: 'kingsCaptured', label: '⛓️ Kings' },
        { key: 'territory', label: '🏰 Cap / Vil' },
        { key: 'goldEarned', label: '💰 Gold' },
        { key: 'relicsClaimed', label: '✨ Relics' },
        { key: 'giantsSpawned', label: '🗿 Giants' },
      ];

      const thHtml = headers
        .map((h) => {
          const sorted = sortKey === h.key;
          const arrow = sorted ? (sortDir === 'desc' ? ' ▼' : ' ▲') : '';
          return `<th data-vl-sort="${h.key}" class="${sorted ? 'is-sorted' : ''}">${h.label}${arrow}</th>`;
        })
        .join('');

      const medals = ['🥇', '🥈', '🥉'];
      const trHtml = rows
        .map((r) => {
          const p = r.player;
          const pf = this.getPlayerFaction(p);
          const isYou = this.isOnlineMatch ? this.onlineMyPlayerId === p.id : !p.isBot;
          const rowClasses = [
            r.rank === 1 && !isDefeat ? 'is-rank-1' : '',
            p.eliminated ? 'is-eliminated-row' : '',
            isDefeat && isYou ? 'is-human-eliminated' : '',
          ].filter(Boolean).join(' ');

          let statusHtml = '';
          if (!isDefeat && r.rank === 1 && !p.eliminated) {
            statusHtml = '<span class="vl-status-pill is-winner">👑 Victorious</span>';
          } else if (!p.eliminated) {
            statusHtml = `<span class="vl-status-pill is-alive">● Active (${r.capitals} Cap · ${r.livingUnits} Units)</span>`;
          } else {
            const label = p.resigned ? 'Resigned' : r.kingJailed ? 'Fallen' : 'Eliminated';
            statusHtml = `<span class="vl-status-pill is-fallen">${label} T${p.eliminatedTurn || this.state.turn}</span>`;
          }

          const jailBadge = r.kingJailed
            ? `<span class="vl-jail-pill">⛓️ Jailed${r.kingJailerName ? ` by ${this.escapeHtml(r.kingJailerName)}` : ''}</span>`
            : '';

          const peakCls = (val, maxVal) => (val > 0 && val === maxVal ? 'vl-stat-leader' : '');
          const star = (val, maxVal) => (val > 0 && val === maxVal ? '<span class="vl-leader-star">★</span>' : '');
          const terr = r.capitalsCaptured + r.villagesCaptured;

          return `
            <tr class="${rowClasses}">
              <td>${medals[r.rank - 1] || `#${r.rank}`}</td>
              <td>
                <div class="vl-cmdr-cell">
                  <span class="sp-swatch" style="background:${pf.color}"></span>
                  <div>
                    <div class="vl-cmdr-name">
                      <span>${pf.emblem} ${this.escapeHtml(p.name)}</span>
                      ${p.teamId && DATA.TEAMS && DATA.TEAMS[String(p.teamId)] ? `<span class="team-badge-pill" style="background:${DATA.TEAMS[String(p.teamId)].bg}">${DATA.TEAMS[String(p.teamId)].short}</span>` : ''}
                      ${isYou ? '<span class="vl-you-pill">You</span>' : ''}
                    </div>
                    <div class="vl-cmdr-sub">
                      <span>${this.escapeHtml(pf.name)}</span>
                      <span>·</span>
                      ${statusHtml}
                      ${jailBadge}
                    </div>
                  </div>
                </div>
              </td>
              <td class="${peakCls(r.score, peaks.score)}">${r.score.toLocaleString()} pts${star(r.score, peaks.score)}</td>
              <td class="${peakCls(r.platoonsBuilt, peaks.platoonsBuilt)}">
                ${r.platoonsBuilt}${star(r.platoonsBuilt, peaks.platoonsBuilt)}
                <span class="vl-sub-num">${r.generalCrafted ? '👑 +General' : 'No General'}</span>
              </td>
              <td class="${peakCls(r.kills, peaks.kills)}">${r.kills}${star(r.kills, peaks.kills)}</td>
              <td class="${peakCls(r.tilesMoved, peaks.tilesMoved)}">${r.tilesMoved}${star(r.tilesMoved, peaks.tilesMoved)}</td>
              <td class="${peakCls(r.kingsCaptured, peaks.kingsCaptured)}">${r.kingsCaptured}${star(r.kingsCaptured, peaks.kingsCaptured)}</td>
              <td class="${peakCls(terr, peaks.territory)}">
                ${r.capitalsCaptured} / ${r.villagesCaptured}${star(terr, peaks.territory)}
                <span class="vl-sub-num">${terr} Captured</span>
              </td>
              <td class="${peakCls(r.goldEarned, peaks.goldEarned)}">${r.goldEarned}g${star(r.goldEarned, peaks.goldEarned)}</td>
              <td class="${peakCls(r.relicsClaimed, peaks.relicsClaimed)}">${r.relicsClaimed}${star(r.relicsClaimed, peaks.relicsClaimed)}</td>
              <td class="${peakCls(r.giantsSpawned, peaks.giantsSpawned)}">${r.giantsSpawned}${star(r.giantsSpawned, peaks.giantsSpawned)}</td>
            </tr>
          `;
        })
        .join('');

      const rankBox = document.getElementById('victory-rankings');
      if (rankBox) {
        rankBox.innerHTML = `
          <div class="vl-ledger-hint">
            <span>★ Indicates match leader in that category</span>
            <span>Click any column header to sort</span>
          </div>
          <table class="vl-ledger-table">
            <thead><tr>${thHtml}</tr></thead>
            <tbody>${trHtml}</tbody>
          </table>
        `;
        rankBox.querySelectorAll('th[data-vl-sort]').forEach((th) => {
          th.onclick = () => {
            const key = th.getAttribute('data-vl-sort');
            if (this._vlSortKey === key) {
              this._vlSortDir = this._vlSortDir === 'desc' ? 'asc' : 'desc';
            } else {
              this._vlSortKey = key;
              this._vlSortDir = key === 'rank' || key === 'name' ? 'asc' : 'desc';
            }
            this.renderVictoryLedger(ranked, isDefeat, allResigned, winner, fac);
          };
        });
      }

      const honoursBox = document.getElementById('victory-honours');
      if (honoursBox && entries.length > 0) {
        const leaderOf = (fn) => entries.slice().sort((a, b) => fn(b) - fn(a))[0];
        const warmaster = leaderOf((r) => r.kills);
        const pathfinder = leaderOf((r) => r.tilesMoved);
        const conqueror = leaderOf((r) => r.capitalsCaptured * 2 + r.villagesCaptured);
        const mythic = leaderOf((r) => r.relicsClaimed * 2 + r.giantsSpawned * 3);
        const fEmblem = (r) => (DATA.FACTIONS[r.player.factionId] || DATA.FACTIONS.denmark).emblem;

        honoursBox.innerHTML = `
          <div class="vl-honour-pill">
            <span class="vl-honour-icon">⚔️</span>
            <div>
              <div class="vl-honour-label">Warmaster</div>
              <div class="vl-honour-val">${fEmblem(warmaster)} ${this.escapeHtml(warmaster.player.name)} (${warmaster.kills} Kills)</div>
            </div>
          </div>
          <div class="vl-honour-pill">
            <span class="vl-honour-icon">🥾</span>
            <div>
              <div class="vl-honour-label">Pathfinder</div>
              <div class="vl-honour-val">${fEmblem(pathfinder)} ${this.escapeHtml(pathfinder.player.name)} (${pathfinder.tilesMoved} Tiles)</div>
            </div>
          </div>
          <div class="vl-honour-pill">
            <span class="vl-honour-icon">🏰</span>
            <div>
              <div class="vl-honour-label">Conqueror</div>
              <div class="vl-honour-val">${fEmblem(conqueror)} ${this.escapeHtml(conqueror.player.name)} (${conqueror.capitalsCaptured}C · ${conqueror.villagesCaptured}V)</div>
            </div>
          </div>
          <div class="vl-honour-pill">
            <span class="vl-honour-icon">🗿</span>
            <div>
              <div class="vl-honour-label">Mythic Seeker</div>
              <div class="vl-honour-val">${fEmblem(mythic)} ${this.escapeHtml(mythic.player.name)} (${mythic.relicsClaimed}✨ · ${mythic.giantsSpawned}🗿)</div>
            </div>
          </div>
        `;
      } else if (honoursBox) {
        honoursBox.innerHTML = '';
      }
    },

    playCampaignTimelapse(onDone) {
      const modal = document.getElementById('timelapse-modal');
      const turnPill = document.getElementById('tl-turn-pill');
      const legendEl = document.getElementById('tl-legend');
      const speedBtn = document.getElementById('btn-tl-speed');
      const playBtn = document.getElementById('btn-tl-play');
      const replayBtn = document.getElementById('btn-tl-replay');
      const scrubber = document.getElementById('tl-scrubber');
      const contBtn = document.getElementById('btn-tl-continue');

      const frames = (this.state && Array.isArray(this.state.timelapseFrames)) ? this.state.timelapseFrames : [];
      if (!modal || !this.renderer || frames.length < 2) {
        if (onDone) onDone();
        return;
      }

      this.clearSelection();
      if (this._timelapseRaf) {
        cancelAnimationFrame(this._timelapseRaf);
        this._timelapseRaf = null;
      }

      // Shallow-clone tiles so replaying ownership flips never mutates this.state.tiles
      const clonedTiles = {};
      const srcTiles = this.state.tiles || {};
      for (const k in srcTiles) {
        const t = srcTiles[k];
        if (!t) continue;
        clonedTiles[k] = Object.assign({}, t);
        if (clonedTiles[k].objective) clonedTiles[k].ownerId = null;
      }

      const replayState = {
        turn: frames[0].turn || 1,
        mapMode: this.state.mapMode,
        noFog: true,
        players: this.state.players || [],
        tiles: clonedTiles,
        units: [],
        explored: {},
        visible: {},
        recentEvents: [],
        truces: [],
      };

      const uiState = {
        viewerPlayerId: this.ui.viewerPlayerId,
        activeWorldId: 'overworld',
        spectatorMode: true,
        timelapseMode: true,
        selectedUnitId: null,
        reachableTiles: null,
        attackableUnitIds: [],
        visualOverrides: {},
      };

      const savedCamera = {
        camX: this.renderer.camX,
        camY: this.renderer.camY,
        zoom: this.renderer.zoom,
        animations: this.renderer.animations ? this.renderer.animations.slice() : [],
      };
      this.renderer.animations = [];
      this.renderer.cancelSmoothPan();

      const playerMeta = {};
      for (const p of this.state.players || []) {
        const fac = this.getPlayerFaction(p);
        playerMeta[p.id] = {
          color: fac.color || '#94a3b8',
          emblem: fac.emblem || '⚔️',
          name: p.name,
        };
      }

      const tl = {
        active: true,
        frames,
        replayState,
        uiState,
        playerMeta,
        totalSegments: Math.max(1, frames.length - 1),
        speedMult: 4, // Default 4x speed
        progress: 0,
        paused: false,
        lastVfxStepIdx: -1,
        lastLegendIdx: -1,
        userOverrodeCamera: false,
        targetCamX: this.renderer.camX,
        targetCamY: this.renderer.camY,
        targetZoom: 0.65,
        turnPill,
        legendEl,
        scrubber,
        playBtn,
        speedBtn,
        contBtn,
      };
      this.timelapse = tl;

      const syncControls = () => {
        if (playBtn) playBtn.textContent = tl.paused ? '▶ Play' : '⏸ Pause';
        if (speedBtn) speedBtn.textContent = `⚡ ${tl.speedMult}×`;
        if (contBtn) {
          contBtn.textContent = tl.progress >= 1 ? '📊 View Final Ledger ▶' : '📊 Continue to Ledger ▶';
        }
      };
      tl.syncControls = syncControls;

      const finish = () => {
        if (!this.timelapse) return;
        this.timelapse.active = false;
        this.timelapse = null;
        this.renderer.camX = savedCamera.camX;
        this.renderer.camY = savedCamera.camY;
        this.renderer.zoom = savedCamera.zoom;
        this.renderer.animations = savedCamera.animations;
        this.renderer.cancelSmoothPan();
        modal.classList.add('hidden');
        if (onDone) onDone();
      };

      if (speedBtn) {
        speedBtn.onclick = () => {
          tl.speedMult = tl.speedMult === 2 ? 4 : tl.speedMult === 4 ? 8 : 2;
          syncControls();
        };
      }
      if (playBtn) {
        playBtn.onclick = () => {
          if (tl.progress >= 1 && tl.paused) {
            tl.progress = 0;
            tl.lastVfxStepIdx = -1;
          }
          tl.paused = !tl.paused;
          syncControls();
        };
      }
      if (replayBtn) {
        replayBtn.onclick = () => {
          tl.progress = 0;
          tl.paused = false;
          tl.lastVfxStepIdx = -1;
          tl.lastLegendIdx = -1;
          tl.userOverrodeCamera = false;
          this.renderer.animations = [];
          this.applyTimelapseFrame(0, false);
          syncControls();
        };
      }
      if (scrubber) {
        scrubber.oninput = () => {
          tl.paused = true;
          tl.progress = Math.max(0, Math.min(1, parseFloat(scrubber.value) || 0));
          this.applyTimelapseFrame(tl.progress, false);
          syncControls();
        };
      }
      if (contBtn) contBtn.onclick = finish;

      syncControls();
      this.applyTimelapseFrame(0, false);
      // Snap camera immediately to Turn 1 framing
      this.renderer.camX = tl.targetCamX;
      this.renderer.camY = tl.targetCamY;
      this.renderer.zoom = tl.targetZoom;
      modal.classList.remove('hidden');
    },

    applyTimelapseFrame(pNorm, fireVfx) {
      const tl = this.timelapse;
      if (!tl || !tl.active) return;
      const frames = tl.frames;
      const totalSegments = tl.totalSegments;
      const exact = Math.max(0, Math.min(totalSegments, pNorm * totalSegments));
      const idxA = Math.min(frames.length - 1, Math.floor(exact));
      const idxB = Math.min(frames.length - 1, idxA + 1);
      const alpha = idxA === idxB ? 0 : (exact - idxA);
      const fA = frames[idxA];
      const fB = frames[idxB];
      const siteFrame = alpha >= 0.5 ? fB : fA;
      const shownIdx = alpha >= 0.5 ? idxB : idxA;
      const shownFrame = frames[shownIdx];

      tl.replayState.turn = shownFrame.turn || 1;

      // Build ownership map for siteFrame and detect captures on step transition
      const tiles = tl.replayState.tiles;
      const nextSiteOwners = new Map();
      for (const s of siteFrame.sites || []) {
        nextSiteOwners.set(`${s[0]},${s[1]}`, s);
      }

      const capturePoints = [];
      for (const k in tiles) {
        const t = tiles[k];
        if (!t || !t.objective) continue;
        const nextEntry = nextSiteOwners.get(k);
        const nextOwner = nextEntry ? nextEntry[2] : null;
        if (t.ownerId !== nextOwner) {
          if (fireVfx && nextOwner && idxB !== tl.lastVfxStepIdx) {
            capturePoints.push({ x: t.x, y: t.y, obj: t.objective });
          }
          t.ownerId = nextOwner;
        }
      }

      // Build units & smooth position overrides
      const bById = new Map();
      for (const ub of fB.units || []) bById.set(ub[0], ub);

      const deathPoints = [];
      if (fireVfx && idxB !== tl.lastVfxStepIdx && idxB > idxA) {
        for (const ua of fA.units || []) {
          if (!bById.has(ua[0])) {
            deathPoints.push({ x: ua[1], y: ua[2] });
          }
        }
      }

      if (fireVfx && idxB !== tl.lastVfxStepIdx) {
        tl.lastVfxStepIdx = idxB;
        for (const cp of capturePoints) {
          this.renderer.spawnAnimation({
            type: 'capture',
            worldId: 'overworld',
            x: cp.x,
            y: cp.y,
            text: cp.obj === 'capital' ? '🏰 CAPTURED!' : '🚩',
          }, 0.9);
        }
        for (const dp of deathPoints) {
          this.renderer.spawnAnimation({
            type: 'attack',
            worldId: 'overworld',
            fromX: dp.x,
            fromY: dp.y,
            toX: dp.x,
            toY: dp.y,
            text: '💀',
          }, 0.7);
        }
      }

      const renderedUnits = [];
      const overrides = {};
      const allRev = {};
      for (const p of tl.replayState.players) allRev[p.id] = true;

      for (const ua of fA.units || []) {
        const ub = bById.get(ua[0]);
        const isRich = ua.length >= 9;
        const classId = isRich ? ua[4] : 'vanguard';
        const hp = isRich ? (ub && ub.length >= 9 ? Math.round(ua[5] + (ub[5] - ua[5]) * alpha) : ua[5]) : 20;
        const maxHp = isRich ? ua[6] : 20;
        const rank = isRich ? ua[7] : (ua[4] || 0);
        const inShip = isRich ? Boolean(ub && ub.length >= 9 ? (alpha >= 0.5 ? ub[8] : ua[8]) : ua[8]) : false;

        const ux = ub ? (ua[1] + (ub[1] - ua[1]) * alpha) : ua[1];
        const uy = ub ? (ua[2] + (ua[2] - ua[2]) * alpha) : ua[2];

        renderedUnits.push({
          id: ua[0],
          x: ua[1],
          y: ua[2],
          ownerId: ua[3],
          classId,
          hp: Math.max(1, hp),
          maxHp: Math.max(1, maxHp),
          isKing: rank === 2,
          isGeneral: rank === 1,
          isGiant: rank === 3,
          inShip,
          worldId: 'overworld',
          revealedTo: allRev,
        });

        if (ub && (ub[1] !== ua[1] || ub[2] !== ua[2])) {
          overrides[ua[0]] = {
            x: ux,
            y: uy,
            hop: Math.sin(alpha * Math.PI) * 0.4,
          };
        }
      }

      // Also include newly spawned units in fB once past halfway
      if (alpha >= 0.5) {
        const aIds = new Set((fA.units || []).map((u) => u[0]));
        for (const ub of fB.units || []) {
          if (aIds.has(ub[0])) continue;
          const isRich = ub.length >= 9;
          const rank = isRich ? ub[7] : (ub[4] || 0);
          renderedUnits.push({
            id: ub[0],
            x: ub[1],
            y: ub[2],
            ownerId: ub[3],
            classId: isRich ? ub[4] : 'vanguard',
            hp: Math.max(1, isRich ? ub[5] : 20),
            maxHp: Math.max(1, isRich ? ub[6] : 20),
            isKing: rank === 2,
            isGeneral: rank === 1,
            isGiant: rank === 3,
            inShip: isRich ? Boolean(ub[8]) : false,
            worldId: 'overworld',
            revealedTo: allRev,
          });
        }
      }

      tl.replayState.units = renderedUnits;
      tl.uiState.visualOverrides = overrides;

      // Compute zoom floor (>= 0.45x) & deadzoned frontline focal point
      let minWX = Infinity, maxWX = -Infinity, minWY = Infinity, maxWY = -Infinity;
      let sumWX = 0, sumWY = 0, totalW = 0;

      const addPoint = (tx, ty, weight) => {
        const wp = this.renderer.tileToWorldCenter(tx, ty);
        if (wp.x < minWX) minWX = wp.x;
        if (wp.x > maxWX) maxWX = wp.x;
        if (wp.y < minWY) minWY = wp.y;
        if (wp.y > maxWY) maxWY = wp.y;
        sumWX += wp.x * weight;
        sumWY += wp.y * weight;
        totalW += weight;
      };

      for (const s of siteFrame.sites || []) addPoint(s[0], s[1], 1);
      for (const u of renderedUnits) addPoint(u.x, u.y, 1);
      for (const cp of capturePoints) addPoint(cp.x, cp.y, 5);
      for (const dp of deathPoints) addPoint(dp.x, dp.y, 3);

      if (totalW > 0 && Number.isFinite(minWX)) {
        const W = Math.max(320, this.renderer.width || 960);
        const H = Math.max(240, this.renderer.height || 640);
        const spanW = Math.max(260, (maxWX - minWX) + 260);
        const spanH = Math.max(220, (maxWY - minWY) + 240);
        const fitZoom = Math.min((W * 0.84) / spanW, (H * 0.72) / spanH);
        tl.targetZoom = Math.min(0.82, Math.max(0.45, fitZoom));

        const focalX = sumWX / totalW;
        const focalY = sumWY / totalW;
        const z = this.renderer.zoom || tl.targetZoom;
        const screenDx = (focalX - this.renderer.camX) * z;
        const screenDy = (focalY - this.renderer.camY) * z;
        // Deadzone: keep camera still if action is already inside center 60% of viewport
        if (Math.abs(screenDx) > W * 0.30 || Math.abs(screenDy) > H * 0.30 || pNorm === 0) {
          tl.targetCamX = focalX;
          tl.targetCamY = focalY;
        }
      }

      const maxTurn = frames[frames.length - 1].turn || this.state.turn || 1;
      if (tl.turnPill) tl.turnPill.textContent = `Turn ${shownFrame.turn} / ${maxTurn}`;
      if (tl.scrubber) tl.scrubber.value = String(pNorm);

      if (shownIdx !== tl.lastLegendIdx) {
        tl.lastLegendIdx = shownIdx;
        const counts = {};
        const siteCounts = {};
        for (const p of tl.replayState.players) {
          counts[p.id] = 0;
          siteCounts[p.id] = 0;
        }
        for (const u of shownFrame.units || []) {
          if (counts[u[3]] !== undefined) counts[u[3]]++;
        }
        for (const s of shownFrame.sites || []) {
          if (siteCounts[s[2]] !== undefined) siteCounts[s[2]]++;
        }
        const elimSet = new Set(shownFrame.eliminated || []);
        if (tl.legendEl) {
          tl.legendEl.innerHTML = tl.replayState.players.map((p) => {
            const pm = tl.playerMeta[p.id];
            const isElim = elimSet.has(p.id);
            return `
              <span class="tl-legend-chip${isElim ? ' eliminated' : ''}">
                <span class="sp-swatch" style="background:${pm.color}"></span>
                <span>${pm.emblem} ${this.escapeHtml(pm.name)}</span>
                <span style="color:#94a3b8;font-weight:600;">${counts[p.id]}u · ${siteCounts[p.id]}s</span>
              </span>
            `;
          }).join('');
        }
      }
    },

    tickTimelapse(dt) {
      const tl = this.timelapse;
      if (!tl || !tl.active) return;

      if (!tl.paused && tl.progress < 1) {
        // 1.6s per turn at 1x -> 0.4s per turn at 4x -> 0.2s per turn at 8x
        const turnRate = tl.speedMult / 1.6;
        tl.progress = Math.min(1, tl.progress + (dt * turnRate) / tl.totalSegments);
        this.applyTimelapseFrame(tl.progress, true);
        if (tl.progress >= 1) {
          tl.paused = true;
          if (tl.syncControls) tl.syncControls();
        }
      }

      if (!tl.userOverrodeCamera) {
        // Gentle, non-dizzy zoom & pan damping with capped max speed
        const zLerp = 1 - Math.exp(-2.2 * dt);
        this.renderer.zoom += (tl.targetZoom - this.renderer.zoom) * zLerp;

        const cLerp = 1 - Math.exp(-1.8 * dt);
        let stepX = (tl.targetCamX - this.renderer.camX) * cLerp;
        let stepY = (tl.targetCamY - this.renderer.camY) * cLerp;
        const maxStep = (420 * dt) / Math.max(0.45, this.renderer.zoom);
        const dist = Math.hypot(stepX, stepY);
        if (dist > maxStep && dist > 0) {
          stepX = (stepX / dist) * maxStep;
          stepY = (stepY / dist) * maxStep;
        }
        this.renderer.camX += stepX;
        this.renderer.camY += stepY;
      }
    },

    openWinConditionsModal() {
      const modal = document.getElementById('win-conditions-modal');
      const pillEl = document.getElementById('wc-mode-pill');
      const bodyEl = document.getElementById('wc-body');
      if (!modal || !bodyEl || !this.state) return;

      const mode = this.state.winCondition || 'conquest';
      const cfg = (DATA.WIN_CONDITIONS && DATA.WIN_CONDITIONS[mode]) || {
        name: mode.toUpperCase(),
        desc: 'Eliminate all rival empires to claim victory.',
      };
      const viewer = ENGINE.getPlayer(this.state, this.ui.viewerPlayerId) || ENGINE.getCurrentPlayer(this.state);
      const rivals = (this.state.players || []).filter(
        (p) => viewer && p.id !== viewer.id && !ENGINE.areAllies(this.state, viewer.id, p.id)
      );
      const allies = (this.state.players || []).filter(
        (p) => viewer && p.id !== viewer.id && ENGINE.areAllies(this.state, viewer.id, p.id)
      );

      if (pillEl) pillEl.textContent = cfg.name;

      let progressLabel = '';
      let progressPct = 0;
      let checklistTitle = 'Rival Victory Requirements';
      let rowsHtml = '';
      let selfNote = '';

      if (mode === 'score') {
        const maxTurns = this.state.maxTurns || 25;
        const currTurn = Math.min(this.state.turn || 1, maxTurns);
        progressPct = Math.round((currTurn / maxTurns) * 100);
        progressLabel = `Turn ${currTurn} of ${maxTurns} (${progressPct}% complete)`;
        checklistTitle = 'Current Empire Standings';

        const ranked = ENGINE.getRankings(this.state);
        const topScore = ranked[0] ? ranked[0].score : 0;
        const myRankIdx = viewer ? ranked.findIndex((r) => r.player.id === viewer.id) : -1;
        const myEntry = myRankIdx >= 0 ? ranked[myRankIdx] : null;

        rowsHtml = ranked.map((r, idx) => {
          const p = r.player;
          const fac = this.getPlayerFaction(p);
          const isMe = viewer && p.id === viewer.id;
          const isMet = !p.eliminated && idx === 0;
          const badge = p.eliminated
            ? `<span class="wc-status-badge met">✅ Eliminated</span>`
            : isMet
            ? `<span class="wc-status-badge met">👑 Leading (${r.score} pts)</span>`
            : `<span class="wc-status-badge pending">${r.score} pts (-${topScore - r.score})</span>`;
          return `
            <div class="wc-row${isMet ? ' is-met' : ''}">
              <div class="wc-row-left">
                <span class="sp-swatch" style="background:${fac.color}"></span>
                <span>#${idx + 1} ${fac.emblem} ${this.escapeHtml(p.name)}${isMe ? ' (You)' : ''}</span>
              </div>
              ${badge}
            </div>
          `;
        }).join('');

        if (myEntry) {
          selfNote = myRankIdx === 0
            ? `✅ <strong>You are currently in 1st place</strong> with <strong>${myEntry.score} pts</strong>. Hold the lead through Turn ${maxTurns} to win!`
            : `⏳ You are in <strong>#${myRankIdx + 1} place</strong> (${myEntry.score} pts, <strong>${topScore - myEntry.score} pts</strong> behind ${this.escapeHtml(ranked[0].player.name)}). Expand territory, capture sites, and win battles to take the lead!`;
        }
      } else {
        let metCount = 0;
        rowsHtml = rivals.map((r) => {
          const fac = this.getPlayerFaction(r);
          let isMet = Boolean(r.eliminated);
          let statusText = '✅ Eliminated';

          if (mode === 'regicide') {
            const king = (this.state.units || []).find((u) => u.isKing && u.ownerId === r.id);
            const kingDown = !king || king.hp <= 0 || Boolean(king.jailedByPlayerId);
            isMet = isMet || kingDown;
            if (isMet) {
              statusText = king && king.jailedByPlayerId ? '✅ King Jailed' : '✅ King Captured';
            } else {
              statusText = `👑 King Active (${king.hp}/${king.maxHp} HP)`;
            }
          } else if (mode === 'capital') {
            const caps = ENGINE.getPlayerOwnedObjectives(this.state, r.id).filter((t) => t.objective === 'capital');
            isMet = isMet || caps.length === 0;
            statusText = isMet ? '✅ Capital Captured' : `🏰 Holds ${caps.length} Capital${caps.length === 1 ? '' : 's'}`;
          } else {
            const units = (this.state.units || []).filter((u) => u.hp > 0 && u.ownerId === r.id && !u.jailedByPlayerId);
            isMet = isMet || units.length === 0;
            statusText = isMet ? '✅ Forces Eliminated' : `⚔️ ${units.length} Unit${units.length === 1 ? '' : 's'} Left`;
          }

          if (isMet) metCount++;
          return `
            <div class="wc-row${isMet ? ' is-met' : ''}">
              <div class="wc-row-left">
                <span class="sp-swatch" style="background:${fac.color}"></span>
                <span>${fac.emblem} ${this.escapeHtml(r.name)}</span>
              </div>
              <span class="wc-status-badge ${isMet ? 'met' : 'pending'}">${statusText}</span>
            </div>
          `;
        }).join('');

        const totalRivals = Math.max(1, rivals.length);
        progressPct = rivals.length > 0 ? Math.round((metCount / totalRivals) * 100) : 100;
        progressLabel = `${metCount} / ${rivals.length} Rival Conditions Met (${progressPct}%)`;

        if (viewer) {
          if (mode === 'regicide') {
            const myKing = (this.state.units || []).find((u) => u.isKing && u.ownerId === viewer.id);
            const myKingOk = myKing && myKing.hp > 0 && !myKing.jailedByPlayerId;
            selfNote = myKingOk
              ? `🛡️ <strong>Protect Your Royal King:</strong> ${this.escapeHtml(myKing.name)} has <strong>${myKing.hp}/${myKing.maxHp} HP</strong>. If your King is captured, you are defeated immediately.`
              : `⚠️ <strong>Your Royal King is captured/fallen!</strong>`;
          } else if (mode === 'capital') {
            const myCaps = ENGINE.getPlayerOwnedObjectives(this.state, viewer.id).filter((t) => t.objective === 'capital');
            selfNote = `🛡️ <strong>Protect Your Capital:</strong> You currently hold <strong>${myCaps.length} Capital${myCaps.length === 1 ? '' : 's'}</strong>. Losing all Capitals eliminates your empire.`;
          } else {
            const myUnits = (this.state.units || []).filter((u) => u.hp > 0 && u.ownerId === viewer.id && !u.jailedByPlayerId);
            selfNote = `🛡️ <strong>Keep Fighting:</strong> You have <strong>${myUnits.length} active unit${myUnits.length === 1 ? '' : 's'}</strong> on the board. Losing all units eliminates your empire.`;
          }
          if (allies.length > 0) {
            selfNote += `<br/>🤝 <strong>Allied Teammates:</strong> ${allies.map((a) => this.escapeHtml(a.name)).join(', ')} (share victory with you).`;
          }
        }
      }

      bodyEl.innerHTML = `
        <div class="wc-desc-box">
          <strong>How to Win (${this.escapeHtml(cfg.name)}):</strong><br/>
          ${this.escapeHtml(cfg.desc)}
        </div>
        <div class="wc-progress-wrap">
          <div class="wc-progress-head">
            <span>Victory Progress</span>
            <span>${progressLabel}</span>
          </div>
          <div class="wc-progress-track">
            <div class="wc-progress-fill" style="width:${progressPct}%;"></div>
          </div>
        </div>
        <h4 class="wc-section-title">${checklistTitle}</h4>
        <div class="wc-checklist">
          ${rowsHtml || '<div class="wc-row is-met"><div class="wc-row-left"><span>🏆 No rival empires remaining!</span></div><span class="wc-status-badge met">✅ Met</span></div>'}
        </div>
        ${selfNote ? `<div class="wc-self-box">${selfNote}</div>` : ''}
      `;

      modal.onclick = (e) => {
        if (e.target === modal) modal.classList.add('hidden');
      };
      modal.classList.remove('hidden');
    },

    showVictoryModal(opts) {
      if (this.checkPendingGeneralDeaths(() => this.showVictoryModal(opts))) return;
      const modal = document.getElementById('victory-modal');
      const winner = ENGINE.getPlayer(this.state, this.state.winnerId);
      const fac = winner ? this.getPlayerFaction(winner) : null;
      const ranked = ENGINE.getRankings(this.state);
      const humans = this.state.players.filter((p) => !p.isBot);
      const allResigned = humans.length > 0 && humans.every((p) => p.resigned);
      const isDefeat = Boolean((this.state.allHumansDefeated && !this.state.spectatorMode) || allResigned);

      const outcomeKey = `${this.state.seed || 0}_${this.state.turn}_${this.state.winnerId || 'none'}_${isDefeat ? 'D' : 'V'}`;
      if (!(opts && opts.skipCutscene) && this._lastOutcomeCutsceneKey !== outcomeKey) {
        this._lastOutcomeCutsceneKey = outcomeKey;
        this._vlSortKey = 'rank';
        this._vlSortDir = 'asc';
        this.playSfx(isDefeat ? 'defeat' : 'victory');
        this.playOutcomeCutscene(
          {
            isDefeat,
            allResigned,
            winner,
            fac,
            reason: this.state.winReason,
            turn: this.state.turn,
          },
          () => this.showVictoryModal({ skipCutscene: true })
        );
        return;
      }

      if (
        !(opts && opts.skipTimelapse) &&
        this._lastTimelapseKey !== outcomeKey &&
        this.state.timelapseFrames &&
        this.state.timelapseFrames.length >= 2
      ) {
        this._lastTimelapseKey = outcomeKey;
        this.playCampaignTimelapse(() => this.showVictoryModal({ skipCutscene: true, skipTimelapse: true }));
        return;
      }

      if (!this._vlSortKey) this._vlSortKey = 'rank';
      if (!this._vlSortDir) this._vlSortDir = 'asc';
      if (opts && opts.skipCutscene === undefined) {
        this.playSfx(isDefeat ? 'defeat' : 'victory');
      }

      this.renderVictoryLedger(ranked, isDefeat, allResigned, winner, fac);

      const aliveBots = this.state.players.filter((p) => p.isBot && !p.eliminated).length;
      const watchBtn = document.getElementById('btn-watch-bots');
      if (watchBtn) {
        const canWatch = Boolean(this.state.allHumansDefeated) && aliveBots >= 2;
        watchBtn.classList.toggle('hidden', !canWatch);
      }

      modal.classList.remove('hidden');
    },

    getResignTargetPlayer() {
      if (!this.state) return null;
      if (this.isOnlineMatch) {
        const me = this.onlineMyPlayerId ? ENGINE.getPlayer(this.state, this.onlineMyPlayerId) : null;
        return me && !me.isBot && !me.eliminated ? me : null;
      }
      const viewer = ENGINE.getPlayer(this.state, this.ui.viewerPlayerId);
      if (viewer && !viewer.isBot && !viewer.eliminated) return viewer;
      const firstHuman = this.state.players.find((p) => !p.isBot && !p.eliminated);
      return firstHuman || null;
    },

    openResignModal() {
      const target = this.getResignTargetPlayer();
      if (!target) return;
      const otherAliveHumans = this.state.players.filter((p) => !p.isBot && !p.eliminated && p.id !== target.id);
      const aliveBots = this.state.players.filter((p) => p.isBot && !p.eliminated).length;
      const msgEl = document.getElementById('resign-modal-msg');
      if (msgEl) {
        if (otherAliveHumans.length > 0) {
          msgEl.textContent = `Resign as ${target.name}? Your armies will stand down, your territory will turn neutral, and the remaining commanders will continue the battle.`;
        } else if (aliveBots >= 2) {
          msgEl.textContent = `Resign as ${target.name}? Your empire will surrender and final rankings will be declared (you'll still be able to watch the remaining bots battle with no fog).`;
        } else {
          msgEl.textContent = `Resign as ${target.name}? Your empire will surrender and the match will end immediately.`;
        }
      }
      document.getElementById('resign-modal').classList.remove('hidden');
    },

    async confirmResign() {
      const target = this.getResignTargetPlayer();
      document.getElementById('resign-modal').classList.add('hidden');
      if (!target || !this.state) return;

      clearTimeout(this.botTimer);
      this.clearSelection();
      const res = ENGINE.resignPlayer(this.state, target.id);
      if (!res.ok) {
        this.showToast(res.error || 'Could not resign.', 'error');
        return;
      }

      if (this.isOnlineMatch) {
        try {
          await this.network.pushState(this.state);
        } catch (err) {
          this.showToast(`Sync error: ${err.message}`, 'error');
        }
      }

      if (this.state.winnerId || this.state.allHumansDefeated) {
        this.updateAllHUD();
        this.showVictoryModal();
        return;
      }

      this.showToast(`🏳️ ${target.name} resigned from the match.`, 'info');
      const next = ENGINE.getCurrentPlayer(this.state);
      const aliveHumans = this.state.players.filter((p) => !p.isBot && !p.eliminated);
      if (!this.isOnlineMatch && aliveHumans.length >= 1 && next && !next.isBot) {
        this.showPassCurtain(next);
      } else {
        this.syncViewerPlayer();
        this.updateAllHUD();
        this.maybeRunBotTurn();
      }
    },

    enterSpectatorMode() {
      if (!this.state) return;
      this.closeOutcomeCutscene(true);
      document.getElementById('victory-modal').classList.add('hidden');
      ENGINE.enableSpectatorMode(this.state);
      this.ui.spectatorMode = true;
      this.clearSelection();
      this.updateAllHUD();
      this.showToast('👁️ Fog removed! Watching bots battle — click End Game anytime.', 'success');
      this.maybeRunBotTurn();
    },

    endSpectatorGame() {
      if (!this.state) return;
      clearTimeout(this.botTimer);
      this.ui.spectatorMode = false;
      this.state.spectatorMode = false;
      const ranked = ENGINE.getRankings(this.state);
      const leader = ranked[0];
      this.state.winnerId = leader ? leader.player.id : null;
      this.state.winReason = leader
        ? `Match ended on Turn ${this.state.turn}. ${leader.player.name} leads with ${leader.score} pts!`
        : `Match ended on Turn ${this.state.turn}.`;
      this.updateAllHUD();
      this.showVictoryModal();
    },

    // ======================== EVENTS ========================
    bindCanvasEvents() {
      const c = this.canvas;
      const getPos = (e) => {
        const rect = c.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
      };

      c.addEventListener('pointerdown', (e) => {
        c.setPointerCapture(e.pointerId);
        this.renderer.cancelSmoothPan();
        const p = getPos(e);
        this.drag = {
          active: true,
          moved: false,
          startX: p.x,
          startY: p.y,
          camStartX: this.renderer.camX,
          camStartY: this.renderer.camY,
        };
      });

      c.addEventListener('pointermove', (e) => {
        const p = getPos(e);
        if (this.drag.active) {
          const dx = p.x - this.drag.startX;
          const dy = p.y - this.drag.startY;
          if (Math.hypot(dx, dy) > 6) this.drag.moved = true;
          if (this.drag.moved) {
            if (this.timelapse && this.timelapse.active) this.timelapse.userOverrodeCamera = true;
            this.renderer.camX = this.drag.camStartX - dx / this.renderer.zoom;
            this.renderer.camY = this.drag.camStartY - dy / this.renderer.zoom;
          }
        } else if (this.state) {
          const tile = this.renderer.screenToTile(p.x, p.y);
          this.ui.hoverTile = tile;
          this.updateCombatPreview(tile.x, tile.y);
        }
      });

      c.addEventListener('pointerup', (e) => {
        const p = getPos(e);
        const wasMoved = this.drag.moved;
        this.drag.active = false;
        if (!wasMoved && this.state) {
          let tile = this.renderer.screenToTile(p.x, p.y);
          const wid = this.ui.activeWorldId || 'overworld';
          const directTile = ENGINE.getTile(this.state, tile.x, tile.y, wid);
          const directUnit = ENGINE.getUnitAt(this.state, tile.x, tile.y, wid);
          const isDirectBase = wid === 'overworld' && directTile && (directTile.objective === 'capital' || directTile.objective === 'village');
          const tkDirect = tileKey(tile.x, tile.y);
          const isDirectActionTarget = Boolean(
            this.ui.selectedUnitId && (
              (this.ui.reachableTiles && this.ui.reachableTiles[tkDirect] !== undefined) ||
              (this.ui.embarkTiles && this.ui.embarkTiles.some((t) => t.x === tile.x && t.y === tile.y)) ||
              (this.ui.specialTargets && this.ui.specialTargets.some((t) => t.x === tile.x && t.y === tile.y))
            )
          );
          if (!directUnit && !isDirectBase && !isDirectActionTarget) {
            const z = this.renderer.zoom || 1;
            const candidates = [
              { x: tile.x + 1, y: tile.y + 1 },
              { x: tile.x + 1, y: tile.y },
              { x: tile.x, y: tile.y + 1 },
            ];
            const vis = ENGINE.getWorldVisible ? ENGINE.getWorldVisible(this.state, this.ui.viewerPlayerId, wid) : (this.state.visible[this.ui.viewerPlayerId] || {});
            let snapped = false;
            // 1. Check foreground tiles for tall unit sprites (head/torso) before snapping to buildings
            for (const cand of candidates) {
              const cu = ENGINE.getUnitAt(this.state, cand.x, cand.y, wid);
              if (!cu) continue;
              const cuVisible = this.ui.spectatorMode || cu.ownerId === this.ui.viewerPlayerId || (ENGINE.areAllies && ENGINE.areAllies(this.state, cu.ownerId, this.ui.viewerPlayerId)) || Boolean(vis[tileKey(cand.x, cand.y)]);
              if (!cuVisible) continue;
              const sc = this.renderer.tileToScreenCenter(cand.x, cand.y);
              const halfW = (cu.isGiant ? 32 : 22) * z;
              const topH = (cu.isGiant ? 62 : 46) * z;
              if (Math.abs(p.x - sc.x) <= halfW && p.y >= sc.y - topH && p.y <= sc.y + 8 * z) {
                tile = cand;
                snapped = true;
                break;
              }
            }
            // 2. Only when idle (no unit selected / no action mode), allow clicking raised Capital/Village roof
            if (!snapped && wid === 'overworld' && !this.ui.selectedUnitId && !this.ui.actionMode) {
              for (const cand of candidates) {
                const ct = ENGINE.getTile(this.state, cand.x, cand.y, wid);
                if (ct && (ct.objective === 'capital' || ct.objective === 'village')) {
                  const sc = this.renderer.tileToScreenCenter(cand.x, cand.y);
                  if (Math.abs(p.x - sc.x) <= 28 * z && p.y >= sc.y - 48 * z && p.y <= sc.y + 12 * z) {
                    tile = cand;
                    break;
                  }
                }
              }
            }
          }
          this.handleTileClick(tile.x, tile.y);
        }
      });

      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (this.timelapse && this.timelapse.active) this.timelapse.userOverrodeCamera = true;
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.renderer.zoom = Math.max(0.45, Math.min(6.0, this.renderer.zoom * factor));
      }, { passive: false });
    },

    bindUIEvents() {
      // Splash screen & 4.2s AI video intro controls
      const splashEl = document.getElementById('splash-screen');
      const splashEnterBtn = document.getElementById('btn-splash-enter');
      const backSplashBtn = document.getElementById('btn-back-splash');
      const splashNameOverlay = document.getElementById('splash-name-overlay');
      const splashNameForm = document.getElementById('splash-name-form');
      const splashNameBackBtn = document.getElementById('btn-splash-name-back');

      // Track held 'T' + 'E' keys (via both code and key) for secret War Lab Test Mode
      this._heldKeys = this._heldKeys || new Set();
      this._isTestComboHeld = () =>
        Boolean(
          this._heldKeys &&
          (this._heldKeys.has('KeyT') || this._heldKeys.has('t')) &&
          (this._heldKeys.has('KeyE') || this._heldKeys.has('e'))
        );
      if (!this._teKeyListenersBound) {
        this._teKeyListenersBound = true;
        window.addEventListener('keydown', (ev) => {
          if (ev && ev.code) this._heldKeys.add(ev.code);
          if (ev && ev.key) this._heldKeys.add(ev.key.toLowerCase());
          if (this._isTestComboHeld() && splashEnterBtn && this.splashState && this.splashState.active) {
            splashEnterBtn.style.boxShadow = '0 0 28px rgba(250, 204, 21, 0.9), 0 0 0 2px #fde047';
          }
        }, true);
        window.addEventListener('keyup', (ev) => {
          if (ev && ev.code) this._heldKeys.delete(ev.code);
          if (ev && ev.key) this._heldKeys.delete(ev.key.toLowerCase());
          if (!this._isTestComboHeld() && splashEnterBtn) {
            splashEnterBtn.style.boxShadow = '';
          }
        }, true);
        window.addEventListener('blur', () => {
          this._heldKeys.clear();
          if (splashEnterBtn) splashEnterBtn.style.boxShadow = '';
        });
      }

      if (splashEnterBtn) {
        splashEnterBtn.onclick = (e) => {
          e.stopPropagation();
          if (this._isTestComboHeld && this._isTestComboHeld()) {
            this._heldKeys.clear();
            splashEnterBtn.style.boxShadow = '';
            this.playSfx('god_power');
            this.openTestLab();
            return;
          }
          this.playSfx('select');
          this.openSplashNamePrompt();
        };
      }

      const tlReopenBtn = document.getElementById('btn-war-lab-reopen');
      if (tlReopenBtn) {
        tlReopenBtn.onclick = () => {
          this.playSfx('select');
          this.openTestLab();
        };
      }
      const tlSandboxMapBtn = document.getElementById('btn-tl-sandbox-map');
      if (tlSandboxMapBtn) {
        tlSandboxMapBtn.onclick = () => {
          document.getElementById('test-lab-modal')?.classList.add('hidden');
          document.getElementById('btn-war-lab-reopen')?.classList.remove('hidden');
        };
      }
      const tlExitSplashBtn = document.getElementById('btn-tl-exit-splash');
      if (tlExitSplashBtn) {
        tlExitSplashBtn.onclick = () => {
          this.testModeActive = false;
          document.getElementById('test-lab-modal')?.classList.add('hidden');
          document.getElementById('btn-war-lab-reopen')?.classList.add('hidden');
          this.playSplashIntro(true);
        };
      }
      const tlFactionSel = document.getElementById('tl-faction-select');
      if (tlFactionSel) {
        tlFactionSel.onchange = () => {
          this.ensureTestLabSandbox(tlFactionSel.value, true);
        };
      }
      document.querySelectorAll('.tl-launch-btn').forEach((btn) => {
        btn.onclick = () => {
          const act = btn.dataset.tlAction;
          if (act) this.runTestLabAction(act);
        };
      });
      if (splashEl) {
        splashEl.onclick = (e) => {
          if (!this.splashState.active) return;
          if (this.splashState.namePromptOpen) return;
          if (e.target && e.target.closest && e.target.closest('#splash-name-overlay')) return;
          if (!this.splashState.introDone) this.finishSplashIntro();
          else {
            this.playSfx('select');
            this.openSplashNamePrompt();
          }
        };
      }
      if (splashNameOverlay) {
        splashNameOverlay.onclick = (e) => {
          e.stopPropagation();
        };
      }
      if (splashNameForm) {
        splashNameForm.onsubmit = (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.submitSplashName();
        };
      }
      if (splashNameBackBtn) {
        splashNameBackBtn.onclick = (e) => {
          e.stopPropagation();
          this.playSfx('tile');
          this.closeSplashNamePrompt();
        };
      }
      if (backSplashBtn) {
        backSplashBtn.onclick = () => {
          this.playSfx('tile');
          this.playSplashIntro(true);
        };
      }

      // Stylized War Council plaques: Game Mode (Standard vs Battle Setup) & Fog of War
      const syncGameModeUI = (mode) => {
        const isBS = mode === 'battle_setup';
        const gmInput = document.getElementById('setup-game-mode');
        if (gmInput) gmInput.value = mode;
        const fogBlock = document.getElementById('setup-fog-block');
        if (fogBlock) fogBlock.classList.toggle('hidden', !isBS);
        // Keep Terrain Realm panel in place as an inactive locked box in Battle Setup so layout stays consistent
        const terrainBlock = document.getElementById('setup-terrain-block');
        if (terrainBlock) terrainBlock.classList.toggle('is-terrain-locked', isBS);

        const expBtn = document.querySelector('#setup-map-cards .wr-plaque[data-map="expanding"]');
        const medBtn = document.querySelector('#setup-map-cards .wr-plaque[data-map="medium"]');
        const mapInput = document.getElementById('setup-map-mode');
        if (expBtn) {
          expBtn.classList.toggle('is-disabled', isBS);
          expBtn.disabled = isBS;
          expBtn.title = isBS ? 'Battle Setup is available for fixed-size maps only' : '';
        }
        if (isBS && mapInput && mapInput.value === 'expanding' && medBtn) {
          document.querySelectorAll('#setup-map-cards .wr-plaque').forEach((b) => b.classList.remove('active'));
          medBtn.classList.add('active');
          mapInput.value = 'medium';
        }
        const launchBtnSpan = document.querySelector('#btn-start-local span:last-child');
        if (launchBtnSpan) launchBtnSpan.textContent = isBS ? 'Enter Battle Setup Map' : 'Launch Campaign';
        this.updateSetupSummary();
      };

      document.querySelectorAll('#setup-gamemode-cards .wr-plaque').forEach((btn) => {
        btn.onclick = () => {
          this.playSfx('select');
          document.querySelectorAll('#setup-gamemode-cards .wr-plaque').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          syncGameModeUI(btn.dataset.gamemode);
        };
      });

      document.querySelectorAll('#setup-fog-cards .wr-plaque').forEach((btn) => {
        btn.onclick = () => {
          this.playSfx('select');
          document.querySelectorAll('#setup-fog-cards .wr-plaque').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          const noFogInput = document.getElementById('setup-no-fog');
          if (noFogInput) noFogInput.value = btn.dataset.fog === 'nofog' ? 'true' : 'false';
        };
      });

      document.querySelectorAll('#setup-map-cards .wr-plaque').forEach((btn) => {
        btn.onclick = () => {
          if (btn.disabled || btn.classList.contains('is-disabled')) return;
          this.playSfx('select');
          document.querySelectorAll('#setup-map-cards .wr-plaque').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          document.getElementById('setup-map-mode').value = btn.dataset.map;
          this.updateSetupSummary();
        };
      });

      const bsTerrainSel = document.getElementById('bs-terrain-select');
      if (bsTerrainSel) bsTerrainSel.onchange = (e) => this.regenerateBattleSetupMap(e.target.value);
      const bsFogBtn = document.getElementById('btn-bs-fog');
      if (bsFogBtn) bsFogBtn.onclick = () => this.toggleBattleSetupFog();
      const bsRegenBtn = document.getElementById('btn-bs-regen');
      if (bsRegenBtn) bsRegenBtn.onclick = () => this.regenerateBattleSetupMap();
      const bsUndoBtn = document.getElementById('btn-bs-undo');
      if (bsUndoBtn) bsUndoBtn.onclick = () => this.undoBattleSetupPlacement();
      const bsStartBtn = document.getElementById('btn-bs-start');
      if (bsStartBtn) bsStartBtn.onclick = () => this.finalizeBattleSetupAndPlay();
      document.querySelectorAll('#setup-terrain-cards .wr-plaque').forEach((btn) => {
        btn.onclick = () => {
          if ((document.getElementById('setup-game-mode') || {}).value === 'battle_setup') return;
          this.playSfx('select');
          document.querySelectorAll('#setup-terrain-cards .wr-plaque').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          document.getElementById('setup-terrain-pref').value = btn.dataset.terrain;
          this.updateSetupSummary();
        };
      });
      document.querySelectorAll('#setup-win-cards .wr-plaque').forEach((btn) => {
        btn.onclick = () => {
          this.playSfx('select');
          document.querySelectorAll('#setup-win-cards .wr-plaque').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          document.getElementById('setup-win-cond').value = btn.dataset.win;
          this.updateSetupSummary();
        };
      });

      const staticAddBtn = document.getElementById('btn-add-player');
      if (staticAddBtn) staticAddBtn.onclick = () => this.addSetupPlayer();
      document.getElementById('btn-start-local').onclick = () => this.startMatch(true);
      const hostBtn = document.getElementById('btn-host-online');
      if (hostBtn) hostBtn.onclick = () => this.startMatch(true);
      document.getElementById('btn-join-online').onclick = async () => {
        const code = document.getElementById('join-room-input').value;
        if (!code.trim()) return;
        try {
          await this.joinOnlineRoom(code);
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      };

      const toggleSideBtn = document.getElementById('btn-toggle-sidebar');
      if (toggleSideBtn) toggleSideBtn.onclick = () => this.toggleSidebar();

      document.getElementById('btn-enlist').onclick = () => this.openEnlistModal();
      document.getElementById('btn-general').onclick = () => this.openGeneralModal();
      document.getElementById('btn-skip-recap').onclick = () => this.stopRecap(false);
      document.getElementById('btn-end-turn').onclick = () => this.handleEndTurn();
      document.getElementById('btn-end-spectator').onclick = () => this.endSpectatorGame();
      document.getElementById('btn-resign').onclick = () => this.openResignModal();
      document.getElementById('btn-confirm-resign').onclick = () => this.confirmResign();
      const openGuideTab = () => {
        window.open('realms-of-command-field-guide-v5.html', '_blank', 'noopener,noreferrer');
      };
      document.getElementById('btn-rules').onclick = openGuideTab;
      const wcBtn = document.getElementById('btn-win-conditions');
      if (wcBtn) wcBtn.onclick = () => this.openWinConditionsModal();
      const splashGuideBtn = document.getElementById('btn-splash-guide');
      if (splashGuideBtn) {
        splashGuideBtn.onclick = (e) => {
          e.stopPropagation();
          openGuideTab();
        };
      }
      const setupGuideBtn = document.getElementById('btn-setup-guide');
      if (setupGuideBtn) {
        setupGuideBtn.onclick = openGuideTab;
      }

      document.getElementById('btn-zoom-in').onclick = () => { this.renderer.zoom = Math.min(6.0, this.renderer.zoom * 1.18); };
      document.getElementById('btn-zoom-out').onclick = () => { this.renderer.zoom = Math.max(0.45, this.renderer.zoom * 0.85); };
      document.getElementById('btn-center-cap').onclick = () => this.centerOnPlayerCapital(this.ui.viewerPlayerId, true);
      document.getElementById('btn-next-unit').onclick = () => this.centerOnNextReadyUnit();

      const hordeContBtn = document.getElementById('btn-horde-continue');
      if (hordeContBtn) hordeContBtn.onclick = () => this.closeHordeRaidModal();

      document.getElementById('btn-pass-ready').onclick = () => this.dismissPassCurtain();
      document.getElementById('btn-watch-bots').onclick = () => this.enterSpectatorMode();
      document.getElementById('btn-victory-new').onclick = () => {
        clearTimeout(this.botTimer);
        this.ui.spectatorMode = false;
        this.closeOutcomeCutscene(true);
        document.getElementById('victory-modal').classList.add('hidden');
        this.openSetupModal();
      };

      document.getElementById('hud-room-pill').onclick = () => {
        const url = this.network.getShareUrl();
        if (navigator.clipboard && url) {
          navigator.clipboard.writeText(url);
          this.showToast(`Copied invite link: ${url}`, 'success');
        }
      };

      document.querySelectorAll('.modal-close').forEach((btn) => {
        btn.onclick = () => {
          const backdrop = btn.closest('.modal-backdrop');
          if (backdrop) backdrop.classList.add('hidden');
          if (this.state) this.updateAllHUD();
          if (backdrop && backdrop.id === 'general-modal' && this.state && !this.state.winnerId) {
            this.checkPendingEncounters();
          }
        };
      });

      document.querySelectorAll('.side-tab').forEach((tab) => {
        tab.onclick = () => {
          document.querySelectorAll('.side-tab').forEach((t) => t.classList.remove('active'));
          tab.classList.add('active');
          const target = tab.dataset.tab;
          document.querySelectorAll('.side-pane').forEach((p) => p.classList.add('hidden'));
          document.getElementById(`pane-${target}`).classList.remove('hidden');
        };
      });

      const worldToggleBtn = document.getElementById('btn-world-toggle');
      if (worldToggleBtn) {
        worldToggleBtn.onclick = () => {
          this.playSfx('select');
          if (this.ui.activeWorldId && this.ui.activeWorldId !== 'overworld') {
            this.switchWorldView('overworld');
          } else {
            const uwUnits = this.state
              ? this.state.units.filter((u) => u.hp > 0 && u.ownerId === this.ui.viewerPlayerId && ENGINE.getUnitWorldId(u) !== 'overworld')
              : [];
            if (uwUnits.length > 0) {
              this.switchWorldView(ENGINE.getUnitWorldId(uwUnits[0]), uwUnits[0].x, uwUnits[0].y);
              this.selectUnit(uwUnits[0]);
            }
          }
        };
      }

      const btStrikeBtn = document.getElementById('btn-bt-strike');
      if (btStrikeBtn) btStrikeBtn.onclick = () => this.handleBossTrialStrike();
      const btContBtn = document.getElementById('btn-bt-continue');
      if (btContBtn) btContBtn.onclick = () => this.closeBossTrialModal();

      // Mountain Cave Dungeon Crawler controls
      const cdResetBtn = document.getElementById('btn-cd-reset');
      if (cdResetBtn) cdResetBtn.onclick = () => this.resetCaveDungeonPuzzle();
      const cdAttackBtn = document.getElementById('btn-cd-attack');
      if (cdAttackBtn) cdAttackBtn.onclick = () => this.performCaveSwordAttack();
      const cdInteractBtn = document.getElementById('btn-cd-interact');
      if (cdInteractBtn) cdInteractBtn.onclick = () => this.triggerCaveDungeonInteract();
      const cdActionBtn = document.getElementById('btn-cd-action');
      if (cdActionBtn) cdActionBtn.onclick = () => this.triggerCaveDungeonInteract();
      const cdShrineCancel = document.getElementById('btn-cd-shrine-cancel');
      if (cdShrineCancel) cdShrineCancel.onclick = () => this.closeCaveShrinePrompt();
      const cdShrineEnter = document.getElementById('btn-cd-shrine-enter');
      if (cdShrineEnter) cdShrineEnter.onclick = () => this.startHadesTrialFromCave();
      const cdDeathReturn = document.getElementById('btn-cd-death-return');
      if (cdDeathReturn) cdDeathReturn.onclick = () => this.closeCaveDungeonAfterDeath();
      document.querySelectorAll('#cave-dungeon-modal .cd-dir-btn').forEach((btn) => {
        btn.onclick = () => {
          const d = btn.dataset.dir;
          if (d === 'up') this.moveCaveDungeonPlayer(0, -1);
          else if (d === 'down') this.moveCaveDungeonPlayer(0, 1);
          else if (d === 'left') this.moveCaveDungeonPlayer(-1, 0);
          else if (d === 'right') this.moveCaveDungeonPlayer(1, 0);
        };
      });
      const cdCanvas = document.getElementById('cd-canvas');
      if (cdCanvas) {
        cdCanvas.onclick = (e) => this.handleCaveDungeonCanvasClick(e);
        cdCanvas.onmousemove = (e) => this.handleCaveDungeonCanvasHover(e);
        cdCanvas.onmouseleave = () => {
          if (this.caveDungeonState) this.caveDungeonState.hoverTile = null;
        };
      }

      window.addEventListener('keyup', (e) => {
        if (this.boulderDodgeState && this.boulderDodgeState.active) {
          this.handleBoulderDodgeKey(e, false);
        }
      });
      window.addEventListener('blur', () => {
        if (this.boulderDodgeState) this.boulderDodgeState.keys = {};
      });

      window.addEventListener('keydown', (e) => {
        if (this.boulderDodgeState && this.boulderDodgeState.active) {
          this.handleBoulderDodgeKey(e, true);
          return;
        }
        if (this.bossTrialState && this.bossTrialState.active) {
          if (e.code === 'Space' || e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) {
              if (this.bossTrialState.finished) this.closeBossTrialModal();
              else this.handleBossTrialStrike();
            }
          } else if (e.key === 'Enter' && this.bossTrialState.finished) {
            e.preventDefault();
            this.closeBossTrialModal();
          }
          return;
        }
        if (this.caveDungeonState && this.caveDungeonState.active) {
          const cd = this.caveDungeonState;
          if (cd.dead) {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              this.closeCaveDungeonAfterDeath();
            }
            return;
          }
          if (cd.shrineModalOpen) {
            if (e.key === 'Escape') {
              e.preventDefault();
              this.closeCaveShrinePrompt();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              this.startHadesTrialFromCave();
            }
            return;
          }
          if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
            e.preventDefault();
            this.moveCaveDungeonPlayer(0, -1);
          } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
            e.preventDefault();
            this.moveCaveDungeonPlayer(0, 1);
          } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
            e.preventDefault();
            this.moveCaveDungeonPlayer(-1, 0);
          } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
            e.preventDefault();
            this.moveCaveDungeonPlayer(1, 0);
          } else if (e.code === 'Space' || e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) this.performCaveSwordAttack();
          } else if (e.key === 'e' || e.key === 'E' || e.key === 'Enter') {
            e.preventDefault();
            this.triggerCaveDungeonInteract();
          } else if (e.key === 'r' || e.key === 'R') {
            e.preventDefault();
            this.resetCaveDungeonPuzzle();
          }
          return;
        }
        if (this.splashState.active) {
          if (this.splashState.namePromptOpen) {
            if (e.key === 'Escape') {
              e.preventDefault();
              this.closeSplashNamePrompt();
            }
            return;
          }
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
            e.preventDefault();
            if (!this.splashState.introDone) this.finishSplashIntro();
            else {
              this.playSfx('select');
              this.openSplashNamePrompt();
            }
            return;
          }
        }
        if ((this.cutsceneActive || this.capitalCutsceneActive || this.kingCutsceneActive || this.supernaturalActive || this.generalDeathActive) && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) {
          e.preventDefault();
          if (this.supernaturalActive) this.closeSupernaturalModal();
          else if (this.generalDeathActive) this.closeGeneralDeathCutscene();
          else if (this.kingCutsceneActive) this.closeKingCutscene();
          else if (this.capitalCutsceneActive) this.closeCapitalCutscene();
          else this.closeBattleCutscene();
        }
      });
    },

    // ======================== UNDERWORLD SUB-WORLD NAVIGATION ========================
    switchWorldView(worldId, focusX, focusY) {
      if (!this.state) return;
      const targetWorld = worldId || 'overworld';
      if (targetWorld !== 'overworld' && !(this.state.underworlds && this.state.underworlds[targetWorld])) {
        return;
      }
      this.ui.activeWorldId = targetWorld;
      this.ui.actionMode = null;
      this.ui.embarkTiles = [];
      this.ui.specialTargets = [];

      if (focusX !== undefined && focusY !== undefined) {
        this.renderer.centerOnTile(focusX, focusY, false);
      } else if (targetWorld === 'overworld') {
        const p = ENGINE.getPlayer(this.state, this.ui.viewerPlayerId);
        if (p && p.capitalPos) this.renderer.centerOnTile(p.capitalPos.x, p.capitalPos.y, false);
      } else {
        const uw = this.state.underworlds[targetWorld];
        const cx = uw.centerPos ? uw.centerPos.x : Math.floor(uw.width / 2);
        const cy = uw.centerPos ? uw.centerPos.y : Math.floor(uw.height / 2);
        this.renderer.centerOnTile(cx, cy, false);
      }
      this.updateUnderworldBanner();
      this.updateInspector();
    },

    updateUnderworldBanner() {
      const banner = document.getElementById('underworld-banner');
      if (!banner || !this.state) return;
      const wid = this.ui.activeWorldId || 'overworld';
      const badge = document.getElementById('uw-badge');
      const title = document.getElementById('uw-title');
      const hint = document.getElementById('uw-hint');
      const btn = document.getElementById('btn-world-toggle');

      if (wid !== 'overworld') {
        const uw = this.state.underworlds && this.state.underworlds[wid];
        banner.classList.remove('hidden', 'compact-pill');
        if (badge) badge.textContent = '🕳️ UNDERWORLD CAVERN';
        if (title) title.textContent = uw ? uw.name : 'Subterranean Tunnel';
        if (hint) hint.textContent = 'Battle foes underground or step onto Gate A / Gate B to emerge on the other side!';
        if (btn) btn.textContent = '🌍 Return to Overworld';
        return;
      }

      // On Overworld: show compact pill if viewer has units emerging from a Mountain Cave next turn
      const myEmerging = this.state.units.filter(
        (u) => u.hp > 0 && u.ownerId === this.ui.viewerPlayerId && u.caveEmerging
      );
      if (myEmerging.length > 0) {
        banner.classList.remove('hidden');
        banner.classList.add('compact-pill');
        if (badge) badge.textContent = `🕳️ ${myEmerging.length} UNIT${myEmerging.length > 1 ? 'S' : ''} EMERGING FROM CAVE NEXT TURN`;
        if (title) title.textContent = '';
        if (hint) hint.textContent = '';
        if (btn) btn.classList.add('hidden');
      } else {
        banner.classList.add('hidden');
        if (btn) btn.classList.add('hidden');
      }
    },

    // ======================== MOUNT OLYMPUS (TITAN), WHIRLPOOL (KRAKEN) & UNDERWORLD (HADES) MINI-GAMES ========================
    openBossTrialModal(trial, onDone) {
      if (!trial || !this.state) {
        if (onDone) onDone();
        return;
      }
      const isTitan = trial.type === 'titan' || trial.type === 'olympus_titan' || Boolean(trial.isTitan);
      const isHades = trial.type === 'hades' || trial.type === 'hades_underworld' || Boolean(trial.isHades);
      const modal = document.getElementById('boss-trial-modal');
      const card = document.getElementById('boss-trial-card');
      const badge = document.getElementById('bt-badge');
      const title = document.getElementById('bt-title');
      const sub = document.getElementById('bt-sub');
      const bossName = document.getElementById('bt-boss-name');
      const heroName = document.getElementById('bt-hero-name');
      const strikeBtn = document.getElementById('btn-bt-strike');
      const meterWrap = document.getElementById('bt-meter-wrap');
      const resPanel = document.getElementById('bt-result-panel');

      if (!modal || !card) {
        ENGINE.resolveBossTrial(this.state, trial.unitId, trial.type, true, trial.x, trial.y, { tunnelRangeId: trial.tunnelRangeId });
        if (onDone) onDone();
        return;
      }

      card.className = `modal-card boss-trial-card ${isTitan ? 'theme-titan' : isHades ? 'theme-hades' : 'theme-kraken'}`;
      badge.textContent = isTitan
        ? '⚡ MOUNT OLYMPUS · TITAN TRIAL'
        : isHades
        ? '💀 UNDERWORLD · TRIAL OF HADES'
        : '🌀 ABYSSAL WHIRLPOOL · KRAKEN TRIAL';
      title.textContent = isTitan
        ? 'Ascended Mount Olympus — Battle the Titan!'
        : isHades
        ? 'Pulled Into the Underworld — Battle Hades!'
        : 'Pulled Into the Maelstrom — Slay the Kraken!';
      sub.textContent = isTitan
        ? 'Hit SPACE in the golden zone to stagger the Titan, then MASH SPACE in Fury Window!'
        : isHades
        ? 'Hit SPACE in the amethyst sweet spot to shatter Hades’ Bident, then MASH SPACE in Fury Window — defeat costs -8 HP (lethal if HP hits 0)!'
        : 'Hit SPACE in the cyan sweet spot to harpoon the Kraken, then MASH SPACE in Fury Window to sink the beast!';
      bossName.textContent = isTitan ? '🔥 OLYMPIAN TITAN' : isHades ? '💀 HADES · LORD OF THE DEAD' : '🐙 ABYSSAL KRAKEN';
      heroName.textContent = `🛡️ ${trial.unitName || 'YOUR PLATOON'}`;
      strikeBtn.textContent = isTitan ? '⚡ LIGHTNING STRIKE! [SPACE]' : isHades ? '💀 STYGIAN STRIKE! [SPACE]' : '🔱 HARPOON VOLLEY! [SPACE]';

      meterWrap.classList.remove('hidden');
      resPanel.classList.add('hidden');
      modal.classList.remove('hidden');

      const bossMax = isHades ? 200 : 185;
      const phase2Threshold = 115;
      const now = performance.now();
      this.bossTrialState = {
        active: true,
        started: false,
        finished: false,
        won: false,
        deathAnim: 0,
        trial,
        isTitan,
        isHades,
        onDone,
        stage: 1,
        phase2Threshold,
        intermissionTimer: 0,
        intermissionTotal: 2.3,
        shrinkStrikes: 0,
        bossHp: bossMax,
        bossMaxHp: bossMax,
        heroHp: 100,
        heroMaxHp: 100,
        timeLeft: isHades ? 25.0 : 26.0,
        needlePos: 0.5,
        needleDir: 1,
        needleSpeed: 0.95,
        sweetMin: 0.36,
        sweetMax: 0.64,
        furyTimer: 4.5, // Phase 1 starts directly in Lightning Barrage!
        combo: 0,
        flashTimer: 0,
        shakeTimer: 0,
        bossHitAnim: 0,
        heroHitAnim: 0,
        callout: isTitan
          ? '⚡ PHASE 1: MASH SPACE FOR LIGHTNING BARRAGE!'
          : isHades
          ? '💀 PHASE 1: MASH SPACE FOR STYGIAN BARRAGE!'
          : '🔱 PHASE 1: MASH SPACE FOR CANNON BARRAGE!',
        lastTick: now,
        rafId: null,
        particles: [],
      };

      this.playSfx('horn');
      this.syncBossTrialDOM();
      const tick = (ts) => {
        if (!this.bossTrialState || !this.bossTrialState.active) return;
        const dt = Math.min(0.05, Math.max(0.001, (ts - this.bossTrialState.lastTick) / 1000));
        this.bossTrialState.lastTick = ts;
        this.stepBossTrial(dt);
        this.drawBossTrialArena();
        if (this.bossTrialState && this.bossTrialState.active) {
          this.bossTrialState.rafId = requestAnimationFrame(tick);
        }
      };
      this.bossTrialState.rafId = requestAnimationFrame(tick);
    },

    stepBossTrial(dt) {
      const bt = this.bossTrialState;
      if (!bt) return;
      if (bt.finished) {
        if (bt.deathAnim < 1) {
          bt.deathAnim = Math.min(1, bt.deathAnim + dt * 2.1);
        }
        if (bt.won && !bt.dissolveSpawned) {
          bt.dissolveSpawned = true;
          const cx = bt.isHades ? 432 : 438;
          const baseY = bt.isTitan || bt.isHades ? 188 : 178;
          const cols = bt.isTitan
            ? ['#fef08a', '#fbbf24', '#fb923c', '#38bdf8', '#ffffff']
            : bt.isHades
            ? ['#f5d0fe', '#d946ef', '#a855f7', '#fde047', '#c084fc']
            : ['#67e8f9', '#38bdf8', '#c084fc', '#fef08a', '#a5f3fc'];
          for (let i = 0; i < 95; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 28 + Math.random() * 95;
            bt.particles.push({
              x: cx + (Math.random() - 0.5) * 96,
              y: baseY - Math.random() * 145,
              vx: Math.cos(angle) * speed * 0.85 + (Math.random() - 0.5) * 30,
              vy: -38 - Math.random() * 115,
              size: 2.2 + Math.random() * 5.0,
              life: 0.75 + Math.random() * 0.65,
              color: cols[i % cols.length],
            });
          }
        }
        for (let i = bt.particles.length - 1; i >= 0; i--) {
          const pt = bt.particles[i];
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          pt.vy *= 0.96;
          pt.life -= dt * 0.75;
          if (pt.life <= 0) bt.particles.splice(i, 1);
        }
        return;
      }
      if (!bt.started) {
        this.syncBossTrialDOM();
        return;
      }

      bt.timeLeft = Math.max(0, bt.timeLeft - dt);
      if (bt.flashTimer > 0) bt.flashTimer = Math.max(0, bt.flashTimer - dt);
      if (bt.shakeTimer > 0) bt.shakeTimer = Math.max(0, bt.shakeTimer - dt);
      if (bt.bossHitAnim > 0) bt.bossHitAnim = Math.max(0, bt.bossHitAnim - dt);
      if (bt.heroHitAnim > 0) bt.heroHitAnim = Math.max(0, bt.heroHitAnim - dt);

      if (bt.intermissionTimer > 0) {
        const prev = bt.intermissionTimer;
        bt.intermissionTimer = Math.max(0, bt.intermissionTimer - dt);
        const half = bt.intermissionTotal * 0.48;
        if (prev > half && bt.intermissionTimer <= half) {
          bt.shakeTimer = 0.22;
          bt.callout = bt.isTitan
            ? '🌋 TITAN RISES ENRAGED! STEADY YOUR BLADE...'
            : bt.isHades
            ? '🔥 HADES RISES IN SOULFIRE! HOLD STEADY...'
            : '🌊 KRAKEN SURFACES IN FURY! AIM HARPOON...';
          this.playSfx('horn');
        }
        if (bt.intermissionTimer === 0) {
          bt.stage = 2;
          bt.shrinkStrikes = 0;
          bt.sweetMin = 0.395;
          bt.sweetMax = 0.605;
          bt.needleSpeed = 0.95;
          bt.needlePos = 0.05;
          bt.needleDir = 1;
          bt.callout = '🎯 PHASE 2 (1/5): LOCK CENTER TARGET — NO MASHING!';
        }
        this.syncBossTrialDOM();
        return;
      }

      if (bt.stage === 1 && bt.furyTimer > 0) {
        bt.furyTimer = Math.max(0, bt.furyTimer - dt);
        bt.needlePos = 0.5;
        if (bt.furyTimer === 0) {
          bt.intermissionTimer = bt.intermissionTotal;
          bt.shakeTimer = 0.28;
          bt.callout = bt.isTitan
            ? '💥 ARMOR CRACKED! TITAN COLLAPSES — HANDS OFF!'
            : bt.isHades
            ? '💥 WARD SHATTERED! HADES FALLS — HANDS OFF!'
            : '💥 SHELL BREACHED! KRAKEN SINKS — HANDS OFF!';
          this.playSfx('error');
        }
      } else if (bt.stage === 2) {
        bt.needlePos += bt.needleDir * bt.needleSpeed * dt;
        if (bt.needlePos >= 0.98) { bt.needlePos = 0.98; bt.needleDir = -1; }
        if (bt.needlePos <= 0.02) { bt.needlePos = 0.02; bt.needleDir = 1; }
      }

      // Update sparks/splashes
      for (let i = bt.particles.length - 1; i >= 0; i--) {
        const p = bt.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 260 * dt;
        p.life -= dt;
        if (p.life <= 0) bt.particles.splice(i, 1);
      }

      if (bt.timeLeft <= 0 && !bt.finished) {
        this.finishBossTrial(false);
        return;
      }
      this.syncBossTrialDOM();
    },

    handleBossTrialStrike() {
      const bt = this.bossTrialState;
      if (!bt || !bt.active || bt.finished) return;
      if (!bt.started) {
        bt.started = true;
      }

      const spawnSparks = (x, y, color, count) => {
        for (let i = 0; i < count; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 80 + Math.random() * 210;
          bt.particles.push({
            x,
            y,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 90,
            color,
            size: 2.5 + Math.random() * 4,
            life: 0.45 + Math.random() * 0.35,
          });
        }
      };

      if (bt.intermissionTimer > 0) {
        // Absorb trailing Phase 1 taps safely while boss collapses and rises
        return;
      }

      if (bt.stage === 1 && bt.furyTimer > 0) {
        bt.combo += 1;
        const dmg = 4 + (bt.combo >= 10 ? 1 : 0);
        bt.bossHp = Math.max(bt.phase2Threshold, bt.bossHp - dmg);
        bt.bossHitAnim = 0.18;
        bt.shakeTimer = 0.14;
        bt.flashTimer = 0.10;
        bt.callout = bt.isTitan
          ? `⚡ LIGHTNING BARRAGE! -${dmg} ARMOR (×${bt.combo})`
          : bt.isHades
          ? `💀 STYGIAN BARRAGE! -${dmg} WARD (×${bt.combo})`
          : `🔱 CANNON BARRAGE! -${dmg} SHELL (×${bt.combo})`;
        this.playSfx('hit');
        spawnSparks(430, 105, bt.isTitan ? '#fde047' : bt.isHades ? '#e879f9' : '#22d3ee', 10);

        if (bt.bossHp <= bt.phase2Threshold) {
          bt.furyTimer = 0;
          bt.intermissionTimer = bt.intermissionTotal;
          bt.shakeTimer = 0.32;
          bt.callout = bt.isTitan
            ? '💥 ARMOR SHATTERED! TITAN FALLS — HANDS OFF!'
            : bt.isHades
            ? '💥 WARD SHATTERED! HADES FALLS — HANDS OFF!'
            : '💥 SHELL SHATTERED! KRAKEN SINKS — HANDS OFF!';
          this.playSfx('god_power');
          spawnSparks(430, 115, '#fbbf24', 26);
        }
      } else if (bt.stage === 2 && bt.needlePos >= bt.sweetMin && bt.needlePos <= bt.sweetMax) {
        const STAGES = [
          { width: 0.21, speed: 0.95 },
          { width: 0.21, speed: 1.18 },
          { width: 0.21, speed: 1.42 },
          { width: 0.21, speed: 1.68 },
          { width: 0.21, speed: 2.05 },
        ];
        bt.combo += 1;
        bt.shrinkStrikes += 1;
        const isFinal = bt.shrinkStrikes >= 5;
        const perfectCenter = Math.abs(bt.needlePos - 0.5) <= (bt.sweetMax - bt.sweetMin) * 0.18;
        const dmg = isFinal ? bt.bossHp : Math.max(18, Math.floor(bt.phase2Threshold / 5) + (perfectCenter ? 4 : 0));
        bt.bossHp = Math.max(0, bt.bossHp - dmg);
        bt.bossHitAnim = 0.34;
        bt.shakeTimer = 0.30;
        bt.flashTimer = 0.24;

        if (!isFinal) {
          const next = STAGES[Math.min(STAGES.length - 1, bt.shrinkStrikes)];
          bt.sweetMin = 0.5 - next.width / 2;
          bt.sweetMax = 0.5 + next.width / 2;
          bt.needleSpeed = next.speed;
          bt.needlePos = Math.random() < 0.5 ? 0.04 : 0.96;
          bt.needleDir = bt.needlePos < 0.5 ? 1 : -1;
        }

        bt.callout = isFinal
          ? `⚡ EXECUTING FINISHER (5/5)! -${dmg} DMG!`
          : bt.shrinkStrikes === 4
          ? `🔥 STRIKE 4/5! MAX SPEED INCOMING!`
          : perfectCenter
          ? `💥 CRITICAL BULLSEYE (${bt.shrinkStrikes}/5)! -${dmg} DMG!`
          : `🎯 CLEAN HIT (${bt.shrinkStrikes}/5)! -${dmg} DMG!`;
        this.playSfx('god_power');
        spawnSparks(430, 105, bt.isTitan ? '#fef08a' : bt.isHades ? '#f0abfc' : '#67e8f9', isFinal ? 34 : 20);
      } else if (bt.stage === 2) {
        bt.combo = 0;
        const bossDmg = 18;
        bt.heroHp = Math.max(0, bt.heroHp - bossDmg);
        bt.heroHitAnim = 0.32;
        bt.shakeTimer = 0.22;
        bt.callout = bt.isTitan
          ? `🔥 MISSED (${bt.shrinkStrikes + 1}/5)! TITAN SLAMMED YOU (-${bossDmg} SHIELD)`
          : bt.isHades
          ? `💀 MISSED (${bt.shrinkStrikes + 1}/5)! HADES SLASHED YOU (-${bossDmg} SHIELD)`
          : `🐙 MISSED (${bt.shrinkStrikes + 1}/5)! TENTACLE CRUSH (-${bossDmg} HULL)`;
        this.playSfx('error');
        spawnSparks(155, 130, '#f87171', 14);
      }

      if (bt.bossHp <= 0) {
        this.finishBossTrial(true);
      } else if (bt.heroHp <= 0) {
        this.finishBossTrial(false);
      } else {
        this.syncBossTrialDOM();
      }
    },

    syncBossTrialDOM() {
      const bt = this.bossTrialState;
      if (!bt) return;
      document.getElementById('bt-timer').textContent = `${bt.timeLeft.toFixed(1)}s`;
      document.getElementById('bt-boss-hp-text').textContent = `${Math.ceil(bt.bossHp)} / ${bt.bossMaxHp}`;
      document.getElementById('bt-hero-hp-text').textContent = `${Math.ceil(bt.heroHp)} / ${bt.heroMaxHp}`;
      document.getElementById('bt-boss-hp-fill').style.width = `${Math.max(0, (bt.bossHp / bt.bossMaxHp) * 100)}%`;
      document.getElementById('bt-hero-hp-fill').style.width = `${Math.max(0, (bt.heroHp / bt.heroMaxHp) * 100)}%`;
      document.getElementById('bt-callout').textContent = bt.callout;
      document.getElementById('bt-combo').textContent = `Combo ×${bt.combo}`;

      const sweetZone = document.getElementById('bt-sweet-zone');
      if (sweetZone) {
        sweetZone.style.left = `${(bt.sweetMin * 100).toFixed(1)}%`;
        sweetZone.style.width = `${((bt.sweetMax - bt.sweetMin) * 100).toFixed(1)}%`;
      }
      const needle = document.getElementById('bt-needle');
      if (needle) needle.style.left = `${(bt.needlePos * 100).toFixed(1)}%`;

      const track = document.querySelector('.bt-meter-track');
      const pill = document.getElementById('bt-phase-pill');
      const strikeBtn = document.getElementById('btn-bt-strike');
      if (bt.intermissionTimer > 0) {
        if (track) track.classList.remove('fury-mode');
        if (pill) {
          pill.classList.remove('fury');
          pill.textContent = `⏳ BOSS RECOVERING (${bt.intermissionTimer.toFixed(1)}s)`;
        }
        if (strikeBtn) strikeBtn.textContent = '✋ HANDS OFF — BOSS RECOVERING...';
      } else if (bt.stage === 1 && bt.furyTimer > 0) {
        if (track) track.classList.add('fury-mode');
        if (pill) {
          pill.classList.add('fury');
          pill.textContent = `⚡ PHASE 1 BARRAGE (${bt.furyTimer.toFixed(1)}s)`;
        }
        if (strikeBtn) strikeBtn.textContent = '⚡ MASH SPACE!! [LIGHTNING BARRAGE]';
      } else {
        if (track) track.classList.remove('fury-mode');
        if (pill) {
          pill.classList.remove('fury');
          pill.textContent = `🎯 PHASE 2 (${Math.min(5, bt.shrinkStrikes + 1)}/5)`;
        }
        if (strikeBtn) {
          strikeBtn.textContent = `🎯 LOCK STRIKE ${Math.min(5, bt.shrinkStrikes + 1)}/5! [SPACE]`;
        }
      }
    },

    drawBossTrialArena() {
      const bt = this.bossTrialState;
      if (!bt) return;
      const canvas = document.getElementById('boss-arena-canvas');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      const t = performance.now() * 0.001;

      ctx.save();
      if (bt.shakeTimer > 0) {
        const mag = bt.shakeTimer * 24;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      if (bt.isTitan) {
        // MOUNT OLYMPUS STORM SANCTUARY & GOLDEN MARBLE TEMPLE ARENA
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, '#090d1a');
        sky.addColorStop(0.45, '#1e294b');
        sky.addColorStop(0.82, '#451a1a');
        sky.addColorStop(1, '#78350f');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // Radiant Olympian sun-aura & storm halo
        const sun = ctx.createRadialGradient(w * 0.56, h * 0.26, 12, w * 0.56, h * 0.26, 240);
        sun.addColorStop(0, 'rgba(254, 240, 138, 0.45)');
        sun.addColorStop(0.5, 'rgba(245, 158, 11, 0.16)');
        sun.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = sun;
        ctx.fillRect(0, 0, w, h);

        // Distant Olympus mountain crags
        ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
        ctx.beginPath();
        ctx.moveTo(0, h - 42);
        ctx.lineTo(95, 92);
        ctx.lineTo(220, 136);
        ctx.lineTo(350, 74);
        ctx.lineTo(485, 124);
        ctx.lineTo(w, 86);
        ctx.lineTo(w, h - 42);
        ctx.closePath();
        ctx.fill();

        // Fluted Greek marble Doric temple columns with capitals
        for (const px of [38, 92, 502, 554]) {
          ctx.fillStyle = 'rgba(226, 232, 240, 0.16)';
          ctx.fillRect(px, 32, 20, h - 74);
          ctx.fillStyle = 'rgba(253, 224, 71, 0.22)';
          ctx.fillRect(px - 5, 25, 30, 8);
          ctx.fillRect(px - 4, h - 49, 28, 7);
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(px + 6, 34); ctx.lineTo(px + 6, h - 50);
          ctx.moveTo(px + 14, 34); ctx.lineTo(px + 14, h - 50);
          ctx.stroke();
        }

        // Golden marble temple plinth floor with gold trim
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(0, h - 42, w, 42);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(0, h - 42, w, 3.5);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(0, h - 28, w, 28);

        // Detailed Hero Champion on left
        const hx = 148 + (bt.heroHitAnim > 0 ? -12 : bt.bossHitAnim > 0 ? 18 : 0);
        const hy = h - 42;
        const capeWave = Math.sin(t * 7) * 4;
        ctx.save();
        if (bt.finished && !bt.won) {
          const heroDeadAngle = -(bt.deathAnim || 1) * 1.46;
          ctx.translate(hx, hy);
          ctx.rotate(heroDeadAngle);
          ctx.translate(-hx, -hy);
        }
        ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
        ctx.beginPath();
        ctx.ellipse(hx, hy + 2, 24, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#991b1b';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(hx - 8, hy - 54);
        ctx.quadraticCurveTo(hx - 26, hy - 28 + capeWave, hx - 32, hy - 4 - capeWave);
        ctx.lineTo(hx - 8, hy - 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.fillRect(hx - 10, hy - 20, 7, 20);
        ctx.fillRect(hx + 3, hy - 20, 7, 20);
        ctx.fillStyle = '#1e3a8a';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(hx - 15, hy - 56, 30, 38, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(hx - 15, hy - 26, 30, 4.5);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(hx, hy - 68, 12.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(hx + 1, hy - 70, 9, 4);
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(hx - 3, hy - 80);
        ctx.quadraticCurveTo(hx - 16, hy - 88 + capeWave * 0.5, hx - 21, hy - 72);
        ctx.quadraticCurveTo(hx - 9, hy - 74, hx - 1, hy - 78);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#1d4ed8';
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(hx + 12, hy - 38, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(hx + 6, hy - 28);
        ctx.lineTo(hx + 46, hy - 74);
        ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(hx + 46, hy - 74);
        ctx.lineTo(hx + 37, hy - 71);
        ctx.lineTo(hx + 43, hy - 64);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // COLOSSAL BRONZE-AND-MAGMA OLYMPIAN TITAN ON RIGHT
        const titanAlpha = (bt.finished && bt.won) ? Math.max(0, 1 - (bt.deathAnim || 0) * 1.45) : 1;
        ctx.save();
        ctx.globalAlpha = titanAlpha;
        if (bt.finished && bt.won) {
          ctx.translate(0, -(bt.deathAnim || 0) * 18);
        } else if (bt.intermissionTimer > 0) {
          const p = 1 - (bt.intermissionTimer / bt.intermissionTotal);
          const fallAngle = p < 0.55 ? Math.min(1.15, (p / 0.25) * 1.15) : Math.max(0, 1.15 * (1 - (p - 0.55) / 0.35));
          ctx.translate(438, h - 42);
          ctx.rotate(fallAngle);
          ctx.translate(-438, -(h - 42));
        }
        const bx = 438 + (bt.bossHitAnim > 0 ? 10 : 0);
        const by = h - 42 + Math.sin(t * 3.5) * 3.5;
        const hitFlash = bt.bossHitAnim > 0;
        const bronzeDark = hitFlash ? '#fef08a' : '#451a03';
        const bronzeMid = hitFlash ? '#fef9c3' : '#92400e';
        const bronzeLight = hitFlash ? '#ffffff' : '#d97706';
        const veinCol = bt.furyTimer > 0 ? '#38bdf8' : '#fb923c';

        ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
        ctx.beginPath();
        ctx.ellipse(bx, h - 40, 62, 9, 0, 0, Math.PI * 2);
        ctx.fill();

        // Towering Olympian Thunder-Hammer
        ctx.save();
        ctx.translate(bx - 52, by - 88);
        ctx.rotate(-0.22 + Math.sin(t * 3.5) * 0.04);
        ctx.fillStyle = '#78350f';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.6;
        ctx.fillRect(-4, -56, 8, 134);
        ctx.strokeRect(-4, -56, 8, 134);
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(-24, -74, 48, 26, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = veinCol;
        ctx.beginPath();
        ctx.arc(0, -61, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Greaves
        ctx.fillStyle = bronzeDark;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(bx - 38, by - 46, 28, 46, 6);
        ctx.roundRect(bx + 10, by - 46, 28, 46, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = bronzeLight;
        ctx.beginPath();
        ctx.arc(bx - 24, by - 26, 7, 0, Math.PI * 2);
        ctx.arc(bx + 24, by - 26, 7, 0, Math.PI * 2);
        ctx.fill();

        // Crimson & Gold Pteruges War-Kilt
        ctx.fillStyle = '#7f1d1d';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(bx - 44, by - 58, 88, 22, 6);
        ctx.fill();
        ctx.stroke();

        // Sculpted Bronze Cuirass
        ctx.fillStyle = bronzeMid;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(bx - 52, by - 118);
        ctx.lineTo(bx + 52, by - 118);
        ctx.lineTo(bx + 42, by - 56);
        ctx.lineTo(bx - 42, by - 56);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Magma/Aether Fissures & Core Crystal
        ctx.strokeStyle = veinCol;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(bx - 30, by - 104);
        ctx.lineTo(bx - 8, by - 84);
        ctx.lineTo(bx - 22, by - 66);
        ctx.moveTo(bx + 30, by - 104);
        ctx.lineTo(bx + 8, by - 84);
        ctx.lineTo(bx + 22, by - 66);
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.moveTo(bx, by - 96);
        ctx.lineTo(bx + 11, by - 84);
        ctx.lineTo(bx, by - 70);
        ctx.lineTo(bx - 11, by - 84);
        ctx.closePath();
        ctx.fill();

        // Spiked Pauldrons
        for (const side of [-1, 1]) {
          const sx = bx + side * 52;
          const sy = by - 110;
          ctx.fillStyle = bronzeLight;
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, 20, Math.PI * 0.9, Math.PI * 0.1);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.moveTo(sx + side * 8, sy - 14);
          ctx.lineTo(sx + side * 24, sy - 28);
          ctx.lineTo(sx + side * 16, sy - 6);
          ctx.closePath();
          ctx.fill();
        }

        // Horned Corinthian War-Helm
        ctx.fillStyle = bronzeMid;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(bx, by - 136, 24, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.moveTo(bx - 6, by - 159);
        ctx.quadraticCurveTo(bx + 14, by - 178, bx + 28, by - 148);
        ctx.quadraticCurveTo(bx + 10, by - 154, bx + 4, by - 158);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#fde68a';
        ctx.beginPath();
        ctx.moveTo(bx - 20, by - 142);
        ctx.quadraticCurveTo(bx - 42, by - 158, bx - 34, by - 174);
        ctx.quadraticCurveTo(bx - 28, by - 156, bx - 16, by - 148);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(bx + 20, by - 142);
        ctx.quadraticCurveTo(bx + 42, by - 158, bx + 34, by - 174);
        ctx.quadraticCurveTo(bx + 28, by - 156, bx + 16, by - 148);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#0f172a';
        ctx.fillRect(bx - 14, by - 141, 28, 7);
        ctx.fillRect(bx - 3, by - 134, 6, 14);
        ctx.fillStyle = bt.furyTimer > 0 ? '#7dd3fc' : '#fef08a';
        ctx.beginPath();
        ctx.arc(bx - 8, by - 137.5, 4.2, 0, Math.PI * 2);
        ctx.arc(bx + 8, by - 137.5, 4.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
        // Jagged double lightning bolt arc when hitting Titan!
        if (bt.bossHitAnim > 0) {
          const midX = (hx + bx) * 0.5;
          const midY = 44 + Math.random() * 42;
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 5.5;
          ctx.beginPath();
          ctx.moveTo(hx + 44, hy - 72);
          ctx.lineTo(midX - 18, midY);
          ctx.lineTo(midX + 14, midY + 18);
          ctx.lineTo(bx, by - 105);
          ctx.stroke();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
      } else if (bt.isHades) {
        // UNDERWORLD RIVER STYX & OBSIDIAN THRONE ROOM ARENA
        const styxSky = ctx.createLinearGradient(0, 0, 0, h);
        styxSky.addColorStop(0, '#07040e');
        styxSky.addColorStop(0.55, '#1e0b36');
        styxSky.addColorStop(1, '#3b0764');
        ctx.fillStyle = styxSky;
        ctx.fillRect(0, 0, w, h);

        // Glowing Stygian violet portal aura behind Hades
        const aura = ctx.createRadialGradient(w * 0.68, h * 0.42, 12, w * 0.68, h * 0.42, 185);
        aura.addColorStop(0, 'rgba(192, 132, 252, 0.42)');
        aura.addColorStop(0.55, 'rgba(126, 34, 206, 0.18)');
        aura.addColorStop(1, 'rgba(88, 28, 135, 0)');
        ctx.fillStyle = aura;
        ctx.fillRect(0, 0, w, h);

        // Jagged obsidian stalactites hanging from cavern ceiling
        ctx.fillStyle = '#090514';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 32);
        ctx.lineTo(65, 16);
        ctx.lineTo(135, 44);
        ctx.lineTo(205, 14);
        ctx.lineTo(285, 38);
        ctx.lineTo(360, 12);
        ctx.lineTo(445, 34);
        ctx.lineTo(525, 16);
        ctx.lineTo(w, 30);
        ctx.lineTo(w, 0);
        ctx.closePath();
        ctx.fill();

        // Carved obsidian pillars with glowing violet rune veins
        for (const px of [36, 98, 492, 552]) {
          ctx.fillStyle = 'rgba(12, 8, 22, 0.88)';
          ctx.fillRect(px, 18, 22, h - 60);
          ctx.fillStyle = 'rgba(168, 85, 247, 0.25)';
          ctx.fillRect(px - 4, 16, 30, 7);
          ctx.strokeStyle = 'rgba(192, 132, 252, 0.35)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(px + 11, 32);
          ctx.lineTo(px + 11, h - 52);
          ctx.stroke();
        }

        // Cerberus 3 pairs of glowing crimson-violet eyes lurking in the shadows behind Hades
        const cPulse = 0.65 + Math.sin(t * 4) * 0.25;
        ctx.fillStyle = `rgba(244, 63, 94, ${cPulse.toFixed(2)})`;
        for (const [ex, ey] of [[502, 122], [512, 122], [526, 113], [536, 113], [548, 125], [558, 125]]) {
          ctx.beginPath();
          ctx.arc(ex, ey, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Drifting ghostly Styx soul wisps
        for (let sIdx = 0; sIdx < 16; sIdx++) {
          const sx = ((sIdx * 47 + t * 28) % (w + 20)) - 10;
          const sy = h - 42 - ((sIdx * 19 + t * 22) % 115) + Math.sin(t * 2 + sIdx) * 8;
          ctx.fillStyle = 'rgba(216, 180, 254, 0.38)';
          ctx.beginPath();
          ctx.arc(sx, sy, 2 + (sIdx % 3), 0, Math.PI * 2);
          ctx.fill();
        }

        // Basalt bridge over the glowing River Styx
        ctx.fillStyle = '#1e1b2e';
        ctx.fillRect(0, h - 42, w, 42);
        ctx.fillStyle = '#a855f7';
        ctx.fillRect(0, h - 42, w, 3);
        ctx.fillStyle = 'rgba(168, 85, 247, 0.48)';
        ctx.fillRect(0, h - 14, w, 14);
        ctx.strokeStyle = 'rgba(233, 213, 255, 0.45)';
        ctx.lineWidth = 1.5;
        for (let r = 0; r < 5; r++) {
          const rx = ((r * 130 + t * 42) % (w + 60)) - 30;
          ctx.beginPath();
          ctx.moveTo(rx, h - 7);
          ctx.lineTo(rx + 36, h - 7);
          ctx.stroke();
        }

        // Detailed Player Champion on left (faction surcoat, cape, helm, shield & Stygian greatsword)
        const hx = 148 + (bt.bossHitAnim > 0 ? 18 : 0) - (bt.heroHitAnim > 0 ? 16 : 0);
        const hy = h - 42;
        const fac = DATA.FACTIONS[bt.trial.factionId] || DATA.FACTIONS.denmark;
        const facColor = fac.color || '#dc2626';
        const capeWave = Math.sin(t * 7) * 4;
        ctx.save();
        if (bt.finished && !bt.won) {
          const heroDeadAngle = -(bt.deathAnim || 1) * 1.46;
          ctx.translate(hx, hy);
          ctx.rotate(heroDeadAngle);
          ctx.translate(-hx, -hy);
        }
        ctx.fillStyle = 'rgba(9, 5, 20, 0.5)';
        ctx.beginPath();
        ctx.ellipse(hx, hy + 2, 24, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = facColor;
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(hx - 8, hy - 56);
        ctx.quadraticCurveTo(hx - 27, hy - 30 + capeWave, hx - 34, hy - 4 - capeWave);
        ctx.lineTo(hx - 8, hy - 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.fillRect(hx - 10, hy - 22, 7, 22);
        ctx.fillRect(hx + 3, hy - 22, 7, 22);
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(hx - 15, hy - 58, 30, 38, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = facColor;
        ctx.fillRect(hx - 7, hy - 56, 14, 34);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(hx - 15, hy - 27, 30, 4.5);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(hx, hy - 70, 12.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(hx + 1, hy - 72, 9, 4);
        ctx.fillStyle = '#e9d5ff';
        ctx.fillRect(hx + 3, hy - 71, 5, 2);
        ctx.fillStyle = facColor;
        ctx.beginPath();
        ctx.moveTo(hx - 3, hy - 82);
        ctx.quadraticCurveTo(hx - 16, hy - 90 + capeWave * 0.5, hx - 21, hy - 74);
        ctx.quadraticCurveTo(hx - 9, hy - 76, hx - 1, hy - 80);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = facColor;
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(hx + 11, hy - 39, 14.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(hx + 11, hy - 39, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.translate(hx + 16, hy - 44);
        ctx.rotate(-0.72 + (bt.bossHitAnim > 0 ? 0.35 : 0));
        ctx.fillStyle = '#facc15';
        ctx.fillRect(-3, -2, 6, 12);
        ctx.fillRect(-9, -4, 18, 4);
        ctx.fillStyle = bt.furyTimer > 0 ? '#f5d0fe' : '#e2e8f0';
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-4, -4);
        ctx.lineTo(-3, -46);
        ctx.lineTo(0, -54);
        ctx.lineTo(3, -46);
        ctx.lineTo(4, -4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        ctx.restore();

        // HADES, LORD OF THE UNDERWORLD (right)
        const hadesAlpha = (bt.finished && bt.won) ? Math.max(0, 1 - (bt.deathAnim || 0) * 1.45) : 1;
        ctx.save();
        ctx.globalAlpha = hadesAlpha;
        if (bt.finished && bt.won) {
          ctx.translate(0, -(bt.deathAnim || 0) * 18);
        } else if (bt.intermissionTimer > 0) {
          const p = 1 - (bt.intermissionTimer / bt.intermissionTotal);
          const fallAngle = p < 0.55 ? Math.min(1.15, (p / 0.25) * 1.15) : Math.max(0, 1.15 * (1 - (p - 0.55) / 0.35));
          ctx.translate(432, h - 42);
          ctx.rotate(fallAngle);
          ctx.translate(-432, -(h - 42));
        }
        const bx = 432 + (bt.bossHitAnim > 0 ? 16 : 0) - (bt.heroHitAnim > 0 ? 18 : 0);
        const by = h - 42 + Math.sin(t * 2.6) * 4;
        const hitFlash = bt.bossHitAnim > 0 || (bt.finished && bt.won);
        const robeWave = Math.sin(t * 4.5) * 5;

        ctx.fillStyle = 'rgba(88, 28, 135, 0.45)';
        ctx.beginPath();
        ctx.ellipse(bx, h - 40, 56, 8.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Ornate Twin-Pronged Stygian Bident with Soul-Orb
        ctx.save();
        ctx.translate(bx - 42, by - 64);
        ctx.rotate(-0.14 + Math.sin(t * 2.6) * 0.03);
        ctx.strokeStyle = '#d8b4fe';
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(0, 62);
        ctx.lineTo(0, -68);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(-13, -70, 26, 5);
        ctx.strokeStyle = '#e879f9';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(-10, -68);
        ctx.quadraticCurveTo(-18, -88, -11, -104);
        ctx.moveTo(10, -68);
        ctx.quadraticCurveTo(18, -88, 11, -104);
        ctx.stroke();
        const orbR = 6 + Math.sin(t * 9) * 1.5;
        ctx.fillStyle = '#f5d0fe';
        ctx.beginPath();
        ctx.arc(0, -88, orbR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Swirling Outer Obsidian & Royal Purple Cloak
        ctx.fillStyle = hitFlash ? '#f5d0fe' : '#130924';
        ctx.strokeStyle = '#a855f7';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(bx - 48, by - 2);
        ctx.lineTo(bx - 36, by - 110);
        ctx.lineTo(bx + 36, by - 110);
        ctx.lineTo(bx + 52, by - 2);
        ctx.quadraticCurveTo(bx + 26, by - 10 + robeWave, bx, by - 2);
        ctx.quadraticCurveTo(bx - 24, by - 10 - robeWave, bx - 48, by - 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Inner Royal Amethyst Vestments
        ctx.fillStyle = hitFlash ? '#ffffff' : '#3b0764';
        ctx.beginPath();
        ctx.moveTo(bx - 24, by - 108);
        ctx.lineTo(bx + 24, by - 108);
        ctx.lineTo(bx + 30, by - 12);
        ctx.lineTo(bx - 30, by - 12);
        ctx.closePath();
        ctx.fill();

        // Ornate Chestplate Ribs & Amethyst Soul-Heart Gem
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 2.2;
        for (const ry of [-94, -80, -66]) {
          ctx.beginPath();
          ctx.moveTo(bx - 22, by + ry);
          ctx.quadraticCurveTo(bx, by + ry + 7, bx + 22, by + ry);
          ctx.stroke();
        }
        ctx.fillStyle = '#e879f9';
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(bx, by - 98);
        ctx.lineTo(bx + 10, by - 86);
        ctx.lineTo(bx, by - 73);
        ctx.lineTo(bx - 10, by - 86);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Jagged Obsidian & Amethyst Shoulder Pauldrons
        for (const side of [-1, 1]) {
          const sx = bx + side * 38;
          const sy = by - 104;
          ctx.fillStyle = '#1e1035';
          ctx.strokeStyle = '#c084fc';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, 16, Math.PI * 0.9, Math.PI * 0.1);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#d8b4fe';
          ctx.beginPath();
          ctx.moveTo(sx + side * 6, sy - 11);
          ctx.lineTo(sx + side * 20, sy - 24);
          ctx.lineTo(sx + side * 13, sy - 4);
          ctx.closePath();
          ctx.fill();
        }

        // Levitating Necromantic Soul-Fire Orb in Hades' Left Hand
        const orbX = bx + 48;
        const orbY = by - 76 + Math.cos(t * 4) * 4;
        const orbGlow = ctx.createRadialGradient(orbX, orbY, 2, orbX, orbY, 22);
        orbGlow.addColorStop(0, 'rgba(245, 208, 254, 0.95)');
        orbGlow.addColorStop(0.5, 'rgba(192, 132, 252, 0.5)');
        orbGlow.addColorStop(1, 'rgba(126, 34, 206, 0)');
        ctx.fillStyle = orbGlow;
        ctx.beginPath();
        ctx.arc(orbX, orbY, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(orbX, orbY, 5.5, 0, Math.PI * 2);
        ctx.fill();

        // Jagged Obsidian Hood & Skeletal Lich-King Visage
        ctx.fillStyle = '#090514';
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(bx - 24, by - 110);
        ctx.quadraticCurveTo(bx - 26, by - 138, bx, by - 146);
        ctx.quadraticCurveTo(bx + 26, by - 138, bx + 24, by - 110);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#e9d5ff';
        ctx.beginPath();
        ctx.arc(bx, by - 122, 13, Math.PI, 0);
        ctx.lineTo(bx + 9, by - 110);
        ctx.lineTo(bx - 9, by - 110);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#090514';
        ctx.beginPath();
        ctx.moveTo(bx, by - 119);
        ctx.lineTo(bx + 2.5, by - 115);
        ctx.lineTo(bx - 2.5, by - 115);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(bx - 6, by - 113, 12, 2.5);

        // Blazing Amethyst Eyes & Flaming Crown Spikes
        ctx.fillStyle = bt.furyTimer > 0 ? '#fef08a' : '#d946ef';
        ctx.beginPath();
        ctx.arc(bx - 5.5, by - 123, 3.6, 0, Math.PI * 2);
        ctx.arc(bx + 5.5, by - 123, 3.6, 0, Math.PI * 2);
        ctx.fill();

        for (const [ox, hOff] of [[-15, 16], [-6, 23], [6, 23], [15, 16]]) {
          const flicker = Math.sin(t * 9 + ox) * 3.5;
          ctx.fillStyle = '#c084fc';
          ctx.beginPath();
          ctx.moveTo(bx + ox - 4, by - 138);
          ctx.lineTo(bx + ox, by - 138 - hOff - flicker);
          ctx.lineTo(bx + ox + 4, by - 138);
          ctx.closePath();
          ctx.fill();
        }

        ctx.restore();
        // Stygian slash arc when hitting Hades
        if (bt.bossHitAnim > 0) {
          ctx.strokeStyle = '#f0abfc';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(hx + 44, hy - 72);
          ctx.lineTo((hx + bx) * 0.5, 54 + Math.random() * 34);
          ctx.lineTo(bx, by - 102);
          ctx.stroke();
        }
      } else {
        // ABYSSAL WHIRLPOOL & KRAKEN STORM SEA ARENA
        const seaSky = ctx.createLinearGradient(0, 0, 0, h);
        seaSky.addColorStop(0, '#020617');
        seaSky.addColorStop(0.55, '#0c233a');
        seaSky.addColorStop(1, '#083344');
        ctx.fillStyle = seaSky;
        ctx.fillRect(0, 0, w, h);

        // Slanted storm rain streaks
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
        ctx.lineWidth = 1.3;
        for (let r = 0; r < 22; r++) {
          const rx = ((r * 37 + t * 180) % (w + 40)) - 20;
          const ry = ((r * 29 + t * 280) % h);
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 8, ry + 18);
          ctx.stroke();
        }

        // Churning whirlpool waves at bottom
        ctx.fillStyle = '#0e4a6b';
        ctx.fillRect(0, h - 54, w, 54);
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
        ctx.lineWidth = 2.5;
        for (let ring = 0; ring < 3; ring++) {
          ctx.beginPath();
          ctx.ellipse(w * 0.5, h - 22, 120 + ring * 70, 14 + ring * 5, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Player Warship tossing on waves (left) — capsizes & sinks on defeat!
        const sx = 142 + (bt.heroHitAnim > 0 ? -12 : bt.bossHitAnim > 0 ? 14 : 0);
        const sy = h - 50 + (bt.finished && !bt.won ? (bt.deathAnim || 1) * 68 : Math.sin(t * 4.2) * 5);
        ctx.save();
        if (bt.finished && !bt.won) {
          ctx.translate(sx, sy);
          ctx.rotate(-(bt.deathAnim || 1) * 0.52);
          ctx.translate(-sx, -sy);
        }
        ctx.fillStyle = '#78350f';
        ctx.beginPath();
        ctx.moveTo(sx - 44, sy - 8);
        ctx.lineTo(sx + 44, sy - 8);
        ctx.lineTo(sx + 28, sy + 14);
        ctx.lineTo(sx - 28, sy + 14);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(sx, sy - 64);
        ctx.lineTo(sx + 30, sy - 16);
        ctx.lineTo(sx - 18, sy - 16);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Giant Abyssal Kraken dome & writhing tentacles (right) — dissolves into mist/foam on victory!
        const krakenAlpha = (bt.finished && bt.won) ? Math.max(0, 1 - (bt.deathAnim || 0) * 1.45) : 1;
        ctx.save();
        ctx.globalAlpha = krakenAlpha;
        if (bt.finished && bt.won) {
          ctx.translate(0, -(bt.deathAnim || 0) * 14);
        } else if (bt.intermissionTimer > 0) {
          const p = 1 - (bt.intermissionTimer / bt.intermissionTotal);
          const sinkY = p < 0.55 ? Math.min(58, (p / 0.25) * 58) : Math.max(0, 58 * (1 - (p - 0.55) / 0.35));
          ctx.translate(0, sinkY);
        }
        const kx = 438 + (bt.bossHitAnim > 0 ? 10 : 0);
        const ky = h - 52 + (bt.finished && bt.won ? 0 : Math.sin(t * 3.0) * 6);
        // 5 writhing tentacles
        ctx.strokeStyle = bt.bossHitAnim > 0 ? '#67e8f9' : '#6b21a8';
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        for (let i = 0; i < 5; i++) {
          const offset = (i - 2) * 32;
          const sway = Math.sin(t * 4.8 + i * 1.4) * 22;
          ctx.beginPath();
          ctx.moveTo(kx + offset * 0.6, ky + 6);
          ctx.quadraticCurveTo(kx + offset + sway, ky - 56, kx + offset * 1.15 - sway * 0.7, ky - 102 - (i % 2) * 24);
          ctx.stroke();
        }
        // Kraken mantle head & glowing abyssal eyes
        ctx.fillStyle = bt.bossHitAnim > 0 ? '#cffafe' : '#581c87';
        ctx.beginPath();
        ctx.ellipse(kx, ky - 52, 46, 54, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = bt.furyTimer > 0 ? '#fde047' : '#22d3ee';
        ctx.beginPath();
        ctx.arc(kx - 16, ky - 38, 6.5, 0, Math.PI * 2);
        ctx.arc(kx + 16, ky - 38, 6.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
        // Harpoon / tidal lightning arc when hitting Kraken!
        if (bt.bossHitAnim > 0) {
          ctx.strokeStyle = '#67e8f9';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(sx + 36, sy - 22);
          ctx.lineTo(kx - 14, ky - 48);
          ctx.stroke();
        }
      }

      // Expanding energy shockwave burst on boss particle dissolution
      if (bt.finished && bt.won && bt.deathAnim < 0.75) {
        const sp = bt.deathAnim / 0.75;
        const scx = bt.isHades ? 432 : 438;
        const scy = bt.isTitan || bt.isHades ? h - 115 : h - 85;
        ctx.save();
        ctx.strokeStyle = bt.isTitan
          ? `rgba(254, 240, 138, ${(1 - sp) * 0.78})`
          : bt.isHades
          ? `rgba(232, 121, 249, ${(1 - sp) * 0.78})`
          : `rgba(103, 232, 249, ${(1 - sp) * 0.78})`;
        ctx.lineWidth = 4 * (1 - sp);
        ctx.beginPath();
        ctx.arc(scx, scy, 18 + sp * 115, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Draw hit & dissolution particles
      for (const p of bt.particles) {
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.8));
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (bt.flashTimer > 0 && !bt.finished) {
        ctx.fillStyle = bt.isTitan
          ? `rgba(254, 240, 138, ${(bt.flashTimer * 1.4).toFixed(2)})`
          : bt.isHades
          ? `rgba(232, 121, 249, ${(bt.flashTimer * 1.4).toFixed(2)})`
          : `rgba(103, 232, 249, ${(bt.flashTimer * 1.4).toFixed(2)})`;
        ctx.fillRect(0, 0, w, h);
      }

      if (!bt.started && !bt.finished) {
        const pulse = 0.94 + Math.sin(t * 7) * 0.06;
        ctx.save();
        ctx.fillStyle = 'rgba(9, 13, 22, 0.58)';
        ctx.fillRect(0, 0, w, h);
        ctx.translate(w * 0.5, h * 0.48);
        ctx.scale(pulse, pulse);
        ctx.font = '900 34px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#090d16';
        ctx.strokeText('⚡ MASH SPACEBAR! ⚡', 0, -8);
        ctx.fillStyle = bt.isTitan ? '#fde047' : bt.isHades ? '#f0abfc' : '#67e8f9';
        ctx.fillText('⚡ MASH SPACEBAR! ⚡', 0, -8);
        ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillStyle = '#f8fafc';
        ctx.fillText('PRESS SPACE OR CLICK TO UNLEASH PHASE 1 BARRAGE', 0, 22);
        ctx.restore();
      }
      ctx.restore();
    },

    finishBossTrial(won) {
      const bt = this.bossTrialState;
      if (!bt || bt.finished) return;
      bt.finished = true;
      bt.won = won;
      bt.furyTimer = 0;
      bt.bossHitAnim = 0;
      bt.heroHitAnim = 0;
      bt.flashTimer = 0;
      bt.shakeTimer = 0;
      bt.deathAnim = won ? 0.12 : 0;

      const res = ENGINE.resolveBossTrial(
        this.state,
        bt.trial.unitId,
        bt.trial.type,
        won,
        bt.trial.x,
        bt.trial.y,
        { tunnelRangeId: bt.trial.tunnelRangeId, fromSide: bt.trial.fromSide, entryHp: bt.trial.entryHp }
      );
      bt.resolveResult = res;
      this.syncBossTrialDOM();

      document.getElementById('bt-meter-wrap').classList.add('hidden');
      const panel = document.getElementById('bt-result-panel');
      const rTitle = document.getElementById('bt-result-title');
      const rDesc = document.getElementById('bt-result-desc');
      const cBtn = document.getElementById('btn-bt-continue');

      if (won && res && res.power) {
        this.playSfx('victory');
        rTitle.textContent = bt.isTitan
          ? `⚡ TITAN VANQUISHED! Claimed ${res.power.name}!`
          : bt.isHades
          ? `💀 HADES DEFEATED! Claimed ${res.power.name}!`
          : `🔱 KRAKEN SLAIN! Claimed ${res.power.name}!`;
        rDesc.textContent = `${bt.trial.unitName} earned ${res.power.buffSummary}, +${res.goldGain} Gold, and a Full Heal!`;
        cBtn.textContent = bt.isHades ? '💀 Claim Power & Return to Cavern ▶' : `${res.power.icon} Claim Power & Return ▶`;
      } else {
        this.playSfx('defeat');
        if (bt.isHades && res && res.died) {
          rTitle.textContent = '💀 CLAIMED BY HADES!';
          rDesc.textContent = `${bt.trial.unitName} fell to the Lord of the Underworld (-${res.damage} HP) and is lost forever.`;
          cBtn.textContent = 'Return to Overworld ▶';
        } else if (bt.isHades) {
          rTitle.textContent = '💀 Battered by Hades’ Bident!';
          rDesc.textContent = `${bt.trial.unitName} took -${(res && res.damage) || 8} HP and staggered back into the mountain cave!`;
          cBtn.textContent = 'Return to Cavern ▶';
        } else {
          rTitle.textContent = bt.isTitan ? '🔥 Repelled From Mount Olympus!' : '🐙 Battered by the Abyssal Kraken!';
          rDesc.textContent = `${bt.trial.unitName} took -${(res && res.damage) || 5} HP and retreated to regroup. Recover and challenge again!`;
          cBtn.textContent = 'Retreat to Map ▶';
        }
      }
      panel.classList.remove('hidden');
    },

    closeBossTrialModal() {
      const bt = this.bossTrialState;
      if (!bt) return;
      if (bt.rafId) cancelAnimationFrame(bt.rafId);
      const onDone = bt.onDone;
      const res = bt.resolveResult || null;
      const unitId = bt.trial ? bt.trial.unitId : null;
      const isHades = bt.isHades;
      this.bossTrialState = null;
      const modal = document.getElementById('boss-trial-modal');
      if (modal) modal.classList.add('hidden');
      if (!isHades && unitId) {
        const u = ENGINE.getUnit(this.state, unitId);
        if (u) this.selectUnit(u);
      }
      this.updateAllHUD();
      if (onDone) onDone(res);
    },

    // ======================== MOUNTAIN CAVE DUNGEON CRAWLER (FULL-SCREEN ISOMETRIC 3D) ========================
    openCaveDungeon(unitId, enterInfo, onDone) {
      const unit = ENGINE.getUnit(this.state, unitId);
      const rangeId = enterInfo && (enterInfo.tunnelRangeId || enterInfo.worldId);
      const uw = rangeId && this.state && this.state.underworlds ? this.state.underworlds[rangeId] : null;
      if (!unit || !uw || !uw.dungeon) {
        if (onDone) onDone();
        return;
      }

      if (this.caveDungeonState && this.caveDungeonState.rafId) {
        cancelAnimationFrame(this.caveDungeonState.rafId);
      }

      const d = uw.dungeon;
      const fromSide = enterInfo.fromSide === 'B' ? 'B' : 'A';
      const startPortal = fromSide === 'B' ? d.portalB : d.portalA;
      const player = ENGINE.getPlayer(this.state, unit.ownerId);
      const faction = DATA.FACTIONS[player ? player.factionId : 'denmark'] || DATA.FACTIONS.denmark;

      const cloneBoulders = () =>
        (d.boulders || []).map((b) => ({
          id: b.id,
          x: b.homeX,
          y: b.homeY,
          visX: b.homeX,
          visY: b.homeY,
          homeX: b.homeX,
          homeY: b.homeY,
        }));
      const cloneBats = () => (d.bats || []).map((b) => ({ ...b, hp: 1, maxHp: 1, hitCd: 0, hitFlash: 0 }));
      const cloneBlobs = () =>
        (d.blobs || d.traps || []).map((bl, idx) => ({
          id: bl.id || `blob_${idx}`,
          x: bl.homeX !== undefined ? bl.homeX : bl.x,
          y: bl.homeY !== undefined ? bl.homeY : bl.y,
          homeX: bl.homeX !== undefined ? bl.homeX : bl.x,
          homeY: bl.homeY !== undefined ? bl.homeY : bl.y,
          fromX: bl.homeX !== undefined ? bl.homeX : bl.x,
          fromY: bl.homeY !== undefined ? bl.homeY : bl.y,
          toX: bl.homeX !== undefined ? bl.homeX : bl.x,
          toY: bl.homeY !== undefined ? bl.homeY : bl.y,
          visX: bl.homeX !== undefined ? bl.homeX : bl.x,
          visY: bl.homeY !== undefined ? bl.homeY : bl.y,
          hp: 2,
          maxHp: 2,
          hitFlash: 0,
          jumpZ: 0,
          state: 'idle', // 'idle' | 'windup' | 'jump'
          timer: 0.7 + ((idx * 0.53) % 1.15),
          splash: 0,
          hitCd: 0,
        }));

      this.caveDungeonState = {
        active: true,
        paused: false,
        dead: false,
        shrineModalOpen: false,
        unitId: unit.id,
        unitName: unit.name,
        classId: unit.classId,
        faction,
        rangeId,
        caveName: uw.name || 'Mountain Cavern',
        themeName: d.themeName || 'Cavern Labyrinth',
        entranceAName: (uw.entranceA && uw.entranceA.gateLabel) || 'West Gate',
        entranceBName: (uw.entranceB && uw.entranceB.gateLabel) || 'East Gate',
        dungeon: d,
        width: d.width,
        height: d.height,
        fromSide,
        spawnX: startPortal.x,
        spawnY: startPortal.y,
        px: startPortal.x,
        py: startPortal.y,
        visX: startPortal.x,
        visY: startPortal.y,
        camX: startPortal.x,
        camY: startPortal.y,
        facing: { dx: fromSide === 'B' ? -1 : 1, dy: 0 },
        attackCd: 0,
        slashFlip: false,
        slashes: [],
        particles: [],
        entryHp: unit.hp,
        hp: unit.hp,
        maxHp: unit.maxHp,
        invulnTimer: 0.45,
        shakeTimer: 0,
        damageFlash: 0,
        crackingTimers: new Map(),
        collapsed: new Set(),
        explored: new Set(),
        boulders: cloneBoulders(),
        chests: (d.chests || []).map((c) => ({ ...c })),
        bats: cloneBats(),
        blobs: cloneBlobs(),
        gatesSolved: Boolean(d.gatesSolved),
        hadesGateSolved: Boolean(d.hadesGateSolved !== false || d.vaultSolved),
        shrineDiscovered: Boolean(d.shrine && d.shrine.discovered),
        hadesDefeated: Boolean(d.hadesDefeated),
        hoverTile: null,
        orthoMetrics: null,
        floatingTexts: [],
        time: 0,
        lastTick: performance.now(),
        rafId: null,
        onDone,
      };

      const cd = this.caveDungeonState;
      this.revealCaveTorchlight(cd.px, cd.py);

      const titleEl = document.getElementById('cd-title');
      if (titleEl) titleEl.textContent = `${cd.caveName} — ${cd.themeName}`;
      const subEl = document.getElementById('cd-sub');
      if (subEl) {
        subEl.textContent = `Entered via ${fromSide === 'B' ? cd.entranceBName : cd.entranceAName} · Navigate the Crystal Aquifer to the far exit & seek the hidden Hades alcove`;
      }

      document.getElementById('cd-shrine-modal')?.classList.add('hidden');
      document.getElementById('cd-death-overlay')?.classList.add('hidden');
      const resetBtn = document.getElementById('btn-cd-reset');
      if (resetBtn) resetBtn.disabled = false;

      document.getElementById('cave-dungeon-modal')?.classList.remove('hidden');
      this.playSfx('tile');
      this.syncCaveDungeonDOM();

      const tick = (ts) => {
        if (!this.caveDungeonState || !this.caveDungeonState.active) return;
        const dt = Math.min(0.05, Math.max(0.001, (ts - this.caveDungeonState.lastTick) / 1000));
        this.caveDungeonState.lastTick = ts;
        if (!this.caveDungeonState.paused && !this.caveDungeonState.dead && !this.caveDungeonState.shrineModalOpen) {
          this.stepCaveDungeon(dt);
        }
        this.drawCaveDungeonCanvas();
        if (this.caveDungeonState && this.caveDungeonState.active) {
          this.caveDungeonState.rafId = requestAnimationFrame(tick);
        }
      };
      cd.rafId = requestAnimationFrame(tick);
    },

    isCaveGateClosedAt(cd, x, y) {
      const d = cd.dungeon;
      const g = (d.gates || []).find((gt) => gt.x === x && gt.y === y);
      if (!g) return false;
      if (g.kind === 'hades' || g.kind === 'vault') return !cd.hadesGateSolved;
      return !cd.gatesSolved;
    },

    revealCaveTorchlight(cx, cy) {
      const cd = this.caveDungeonState;
      if (!cd) return;
      const d = cd.dungeon;
      const hasLineOfSight = (tx, ty) => {
        const steps = Math.max(1, Math.ceil(Math.hypot(tx - cx, ty - cy) * 2));
        for (let i = 1; i < steps; i++) {
          const sx = Math.round(cx + ((tx - cx) * i) / steps);
          const sy = Math.round(cy + ((ty - cy) * i) / steps);
          if (sx === tx && sy === ty) break;
          if (d.grid[sy] && d.grid[sy][sx] === 'wall') return false;
        }
        return true;
      };
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (dx * dx + dy * dy <= 14) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx >= 0 && ny >= 0 && nx < cd.width && ny < cd.height && hasLineOfSight(nx, ny)) {
              cd.explored.add(`${nx},${ny}`);
            }
          }
        }
      }
      if (d.shrine && Math.hypot(d.shrine.x - cx, d.shrine.y - cy) <= 2.5) {
        cd.shrineDiscovered = true;
      }
    },

    addCaveFloatText(x, y, text, color) {
      const cd = this.caveDungeonState;
      if (!cd) return;
      cd.floatingTexts.push({ x, y, lift: 0, text, color: color || '#fde68a', life: 1.5 });
    },

    getCaveInteractionContext() {
      const cd = this.caveDungeonState;
      if (!cd || cd.dead) return null;
      const d = cd.dungeon;
      if (cd.px === d.portalA.x && cd.py === d.portalA.y) {
        return {
          kind: 'exit',
          side: 'A',
          label: `Exit to Overworld (${cd.entranceAName})`,
          text: `☀️ Standing on ${cd.entranceAName} — exit now (ends unit's turn; pops out next turn)`,
        };
      }
      if (cd.px === d.portalB.x && cd.py === d.portalB.y) {
        return {
          kind: 'exit',
          side: 'B',
          label: `Exit to Overworld (${cd.entranceBName})`,
          text: `☀️ Standing on ${cd.entranceBName} — exit now (ends unit's turn; pops out next turn)`,
        };
      }
      if (d.shrine) {
        const dist = Math.abs(cd.px - d.shrine.x) + Math.abs(cd.py - d.shrine.y);
        if (dist === 1) {
          if (cd.hadesDefeated) {
            return {
              kind: 'shrine_done',
              label: 'Inspect Stele [E]',
              text: '🪨 The cracked Obsidian Stele lies silent — Hades has already been bested in this cavern.',
            };
          }
          return {
            kind: 'shrine',
            label: '✨ Interact [E]',
            text: '👁️ Faint cold mist rises from a cracked Obsidian Stele etched with Greek runes...',
          };
        }
      }
      return null;
    },

    syncCaveDungeonDOM() {
      const cd = this.caveDungeonState;
      if (!cd) return;
      const nameEl = document.getElementById('cd-unit-name');
      const hpText = document.getElementById('cd-hp-text');
      const hpFill = document.getElementById('cd-hp-fill');
      const resetBtn = document.getElementById('btn-cd-reset');
      const mainPill = document.getElementById('cd-pill-main-gate');
      const hadesPill = document.getElementById('cd-pill-hades-gate');

      if (nameEl) nameEl.textContent = cd.unitName;
      const pct = Math.max(0, Math.min(100, (cd.hp / Math.max(1, cd.maxHp)) * 100));
      const isLow = pct <= 40;
      if (hpText) {
        hpText.textContent = `${cd.hp} / ${cd.maxHp} HP`;
        hpText.classList.toggle('is-low', isLow);
      }
      if (hpFill) {
        hpFill.style.width = `${pct.toFixed(1)}%`;
        hpFill.classList.toggle('is-low', isLow);
      }
      if (resetBtn) resetBtn.disabled = cd.dead;
      const attackBtn = document.getElementById('btn-cd-attack');
      if (attackBtn) attackBtn.disabled = cd.dead;

      if (mainPill) {
        const hasGates = Array.isArray(cd.dungeon.gates) && cd.dungeon.gates.length > 0;
        if (hasGates) {
          mainPill.textContent = cd.gatesSolved ? '🔓 Main Gate: Open' : '⛓️ Main Gate: Locked';
          mainPill.className = `cd-pill ${cd.gatesSolved ? 'is-open' : 'is-locked'}`;
        } else {
          const totalChests = (cd.chests || []).length;
          const openedChests = (cd.chests || []).filter((c) => c.opened).length;
          mainPill.textContent = `💰 Chests: ${openedChests} / ${totalChests}`;
          mainPill.className = `cd-pill ${openedChests >= totalChests && totalChests > 0 ? 'is-open' : 'is-locked'}`;
        }
      }
      if (hadesPill) {
        if (cd.hadesDefeated) {
          hadesPill.textContent = '💀 Hades: Vanquished';
          hadesPill.className = 'cd-pill is-claimed';
        } else if (cd.shrineDiscovered) {
          hadesPill.textContent = '💀 Hades Sanctum: Found';
          hadesPill.className = 'cd-pill is-open';
        } else if (cd.hadesGateSolved) {
          hadesPill.textContent = '💀 Hades Sanctum: Hidden';
          hadesPill.className = 'cd-pill is-hades';
        } else {
          hadesPill.textContent = '💀 Hades Gate: Sealed';
          hadesPill.className = 'cd-pill is-hades';
        }
      }

      const ctx = this.getCaveInteractionContext();
      const promptBar = document.getElementById('cd-prompt-bar');
      const promptText = document.getElementById('cd-prompt-text');
      const interactBtn = document.getElementById('btn-cd-interact');
      const actionBtn = document.getElementById('btn-cd-action');
      if (ctx) {
        if (promptBar) {
          promptBar.classList.remove('hidden');
          promptBar.classList.toggle('is-exit', ctx.kind === 'exit');
        }
        if (promptText) promptText.textContent = ctx.text;
        if (interactBtn) interactBtn.textContent = ctx.kind === 'exit' ? '☀️ Exit Cave [E]' : ctx.label;
        if (actionBtn) {
          actionBtn.disabled = false;
          actionBtn.textContent = ctx.kind === 'exit' ? '☀️ Exit [E]' : '✨ Interact [E]';
        }
      } else {
        if (promptBar) promptBar.classList.add('hidden');
        if (actionBtn) {
          actionBtn.disabled = true;
          actionBtn.textContent = 'Interact [E]';
        }
      }
    },

    resetCaveDungeonPuzzle() {
      const cd = this.caveDungeonState;
      if (!cd || !cd.active || cd.dead || cd.paused) return;
      if (cd.rafId) cancelAnimationFrame(cd.rafId);
      const onDone = cd.onDone;

      ENGINE.completeCaveDungeon(this.state, cd.unitId, {
        tunnelRangeId: cd.rangeId,
        outcome: 'reset',
        fromSide: cd.fromSide,
        entryHp: cd.entryHp,
        gatesSolved: cd.gatesSolved,
        hadesGateSolved: cd.hadesGateSolved,
        shrineDiscovered: cd.shrineDiscovered,
        hadesDefeated: cd.hadesDefeated,
      });

      this.caveDungeonState = null;
      document.getElementById('cave-dungeon-modal')?.classList.add('hidden');
      this.playSfx('tile');
      this.clearSelection();
      this.switchWorldView('overworld');
      this.showToast(
        `🔄 ${cd.unitName} reset ${cd.caveName} — turn ended; you'll jump straight back into the cave next turn!`,
        'info'
      );
      this.updateAllHUD();
      if (onDone) onDone();
    },

    caveScreenToGrid(clientX, clientY, evt) {
      const cd = this.caveDungeonState;
      if (!cd || !cd.orthoMetrics) return null;
      const canvas = document.getElementById('cd-canvas');
      if (!canvas) return null;
      let mx, my;
      if (evt && typeof evt.offsetX === 'number' && typeof evt.offsetY === 'number') {
        mx = evt.offsetX;
        my = evt.offsetY;
      } else {
        const rect = canvas.getBoundingClientRect();
        mx = clientX - rect.left;
        my = clientY - rect.top;
      }
      const { originX, originY, tileSize, cols, rows } = cd.orthoMetrics;
      const gx = Math.floor((mx - originX) / tileSize);
      const gy = Math.floor((my - originY) / tileSize);
      if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return null;
      return { x: gx, y: gy };
    },

    handleCaveDungeonCanvasHover(e) {
      const cd = this.caveDungeonState;
      if (!cd || !cd.active) return;
      cd.hoverTile = this.caveScreenToGrid(e.clientX, e.clientY, e);
    },

    handleCaveDungeonCanvasClick(e) {
      const cd = this.caveDungeonState;
      if (!cd || !cd.active || cd.dead || cd.paused || cd.shrineModalOpen) return;
      const picked = this.caveScreenToGrid(e.clientX, e.clientY, e);
      if (!picked) return;
      const tx = picked.x;
      const ty = picked.y;

      // Clicking the portal you're standing on, or clicking the adjacent shrine, interacts immediately!
      const ctx = this.getCaveInteractionContext();
      if (ctx && ctx.kind === 'exit' && tx === cd.px && ty === cd.py) {
        this.triggerCaveDungeonInteract();
        return;
      }
      if (ctx && (ctx.kind === 'shrine' || ctx.kind === 'shrine_done') && cd.dungeon.shrine && tx === cd.dungeon.shrine.x && ty === cd.dungeon.shrine.y) {
        this.triggerCaveDungeonInteract();
        return;
      }

      const dx = tx - cd.px;
      const dy = ty - cd.py;
      if (dx === 0 && dy === 0) return;

      // Direct orthogonal neighbor -> step or push immediately
      if (Math.abs(dx) + Math.abs(dy) === 1) {
        this.moveCaveDungeonPlayer(dx, dy);
        return;
      }

      // Otherwise take 1 smart BFS step along the shortest open path toward the clicked tile!
      const d = cd.dungeon;
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      const q = [{ x: cd.px, y: cd.py, first: null }];
      const seen = new Set([`${cd.px},${cd.py}`]);
      let stepDir = null;
      while (q.length > 0) {
        const cur = q.shift();
        if (cur.x === tx && cur.y === ty) {
          stepDir = cur.first;
          break;
        }
        for (const [ox, oy] of dirs) {
          const nx = cur.x + ox;
          const ny = cur.y + oy;
          if (nx < 0 || ny < 0 || nx >= cd.width || ny >= cd.height) continue;
          const nk = `${nx},${ny}`;
          if (seen.has(nk)) continue;
          if (d.grid[ny][nx] === 'wall' || d.grid[ny][nx] === 'water') continue;
          if (this.isCaveGateClosedAt(cd, nx, ny)) continue;
          if (cd.collapsed.has(nk)) continue;
          if (d.shrine && nx === d.shrine.x && ny === d.shrine.y && !(nx === tx && ny === ty)) continue;
          if (cd.boulders.some((b) => b.x === nx && b.y === ny) && !(nx === tx && ny === ty)) continue;
          seen.add(nk);
          q.push({ x: nx, y: ny, first: cur.first || [ox, oy] });
        }
      }
      if (stepDir) {
        this.moveCaveDungeonPlayer(stepDir[0], stepDir[1]);
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        this.moveCaveDungeonPlayer(Math.sign(dx), 0);
      } else {
        this.moveCaveDungeonPlayer(0, Math.sign(dy));
      }
    },

    moveCaveDungeonPlayer(dx, dy) {
      const cd = this.caveDungeonState;
      if (!cd || !cd.active || cd.dead || cd.paused || cd.shrineModalOpen) return;
      if (dx !== 0 || dy !== 0) {
        cd.facing = { dx: Math.sign(dx), dy: Math.sign(dy) };
      }
      const d = cd.dungeon;
      const nx = cd.px + dx;
      const ny = cd.py + dy;
      if (nx < 0 || ny < 0 || nx >= cd.width || ny >= cd.height) return;
      if (d.grid[ny][nx] === 'wall' || d.grid[ny][nx] === 'water') return;

      // Cannot walk onto the Obsidian Stele directly — interact adjacent!
      if (d.shrine && nx === d.shrine.x && ny === d.shrine.y) {
        this.triggerCaveDungeonInteract();
        return;
      }

      // Closed Main Gate or Stygian Hades Gate blocks movement
      const gateHere = (d.gates || []).find((g) => g.x === nx && g.y === ny);
      if (gateHere) {
        const isHadesGate = gateHere.kind === 'hades' || gateHere.kind === 'vault';
        if ((isHadesGate && !cd.hadesGateSolved) || (!isHadesGate && !cd.gatesSolved)) {
          this.playSfx('error');
          this.addCaveFloatText(
            nx,
            ny,
            isHadesGate ? '🔒 Push 🪨 onto Stygian Plate!' : '⛓️ Push 🪨 onto Cyan Plate!',
            isHadesGate ? '#c084fc' : '#67e8f9'
          );
          return;
        }
      }

      // Check for pushable boulder at (nx, ny)
      const boulder = cd.boulders.find((b) => b.x === nx && b.y === ny);
      if (boulder) {
        const bx = nx + dx;
        const by = ny + dy;
        const blockedByWall = bx < 0 || by < 0 || bx >= cd.width || by >= cd.height || d.grid[by][bx] === 'wall' || d.grid[by][bx] === 'water';
        const blockedByGate = this.isCaveGateClosedAt(cd, bx, by);
        const blockedByBoulder = cd.boulders.some((b) => b.x === bx && b.y === by);
        const blockedByShrine = d.shrine && bx === d.shrine.x && by === d.shrine.y;
        const blockedByPortal = (bx === d.portalA.x && by === d.portalA.y) || (bx === d.portalB.x && by === d.portalB.y);
        const blockedByChasm = cd.collapsed.has(`${bx},${by}`);
        if (blockedByWall || blockedByGate || blockedByBoulder || blockedByShrine || blockedByPortal || blockedByChasm) {
          this.playSfx('error');
          return;
        }
        boulder.x = bx;
        boulder.y = by;
        this.playSfx('move');

        // Check if boulder activated a Cyan Main Plate or a Stygian Hades Plate!
        const plate = (d.plates || []).find((p) => p.x === bx && p.y === by);
        if (plate) {
          if ((plate.kind === 'hades' || plate.kind === 'vault') && !cd.hadesGateSolved) {
            cd.hadesGateSolved = true;
            this.playSfx('capture');
            cd.shakeTimer = 0.35;
            this.addCaveFloatText(bx, by, '💀 HADES GATE UNLOCKED!', '#e879f9');
          } else if (plate.kind !== 'hades' && plate.kind !== 'vault' && !cd.gatesSolved) {
            cd.gatesSolved = true;
            d.gatesSolved = true;
            const uObj = ENGINE.getUnit(this.state, cd.unitId);
            const pObj = uObj ? ENGINE.getPlayer(this.state, uObj.ownerId) : null;
            if (pObj) {
              pObj.gold += 4;
              pObj.goldEarned = (pObj.goldEarned || 0) + 4;
            }
            this.playSfx('gold');
            cd.shakeTimer = 0.35;
            this.addCaveFloatText(bx, by, '💠 RUNE SOLVED! +4g', '#67e8f9');
          }
        }
      }

      cd.px = nx;
      cd.py = ny;
      this.revealCaveTorchlight(nx, ny);
      if (!boulder) this.playSfx('tile');

      const destKey = `${nx},${ny}`;

      // Stepping into an already collapsed chasm -> falls in, ends unit's turn & retries cave next turn!
      if (cd.collapsed.has(destKey)) {
        this.triggerCaveDungeonDeath('fell into a crumbling chasm');
        return;
      }

      // Collect treasure chest if standing on one
      if (Array.isArray(cd.chests)) {
        const chest = cd.chests.find((c) => !c.opened && c.x === nx && c.y === ny);
        if (chest) {
          chest.opened = true;
          const origChest = Array.isArray(d.chests) ? d.chests.find((c) => c.id === chest.id) : null;
          if (origChest) origChest.opened = true;
          const uObj = ENGINE.getUnit(this.state, cd.unitId);
          const pObj = uObj ? ENGINE.getPlayer(this.state, uObj.ownerId) : null;
          if (pObj) {
            pObj.gold += chest.gold;
            pObj.goldEarned = (pObj.goldEarned || 0) + chest.gold;
          }
          this.playSfx('gold');
          this.addCaveFloatText(nx, ny, `💰 +${chest.gold}g!`, '#fde047');
        }
      }

      // Stepping onto an undisguised false floor -> starts cracking & collapses after 1.5 seconds!
      if (
        d.cracked.some((c) => c.x === nx && c.y === ny) &&
        !cd.crackingTimers.has(destKey) &&
        !cd.collapsed.has(destKey)
      ) {
        cd.crackingTimers.set(destKey, { x: nx, y: ny, elapsed: 0, dur: 1.5 });
        cd.shakeTimer = Math.max(cd.shakeTimer, 0.12);
        this.spawnCaveParticles(nx, ny, 6, ['#94a3b8', '#64748b', '#fde68a'], 1.4);
        this.addCaveFloatText(nx, ny, '⚠️ CRACKING!', '#fbbf24');
      }

      this.syncCaveDungeonDOM();
    },

    damageCaveDungeonPlayer(amount, cause, fellInChasm) {
      const cd = this.caveDungeonState;
      if (!cd || cd.dead) return;
      if (fellInChasm) {
        this.triggerCaveDungeonDeath(cause || 'fell into a crumbling chasm');
        return;
      }
      if (cd.invulnTimer > 0) return;

      cd.hp = Math.max(0, cd.hp - amount);
      cd.invulnTimer = 0.95;
      cd.shakeTimer = 0.32;
      cd.damageFlash = 0.4;
      this.playSfx('attack');
      this.addCaveFloatText(cd.px, cd.py, `-${amount} HP`, '#f87171');

      const unit = ENGINE.getUnit(this.state, cd.unitId);
      if (unit) unit.hp = cd.hp;

      if (cd.hp <= 0) {
        this.triggerCaveDungeonDeath(cause);
        return;
      }
      this.syncCaveDungeonDOM();
    },

    triggerCaveDungeonInteract() {
      const cd = this.caveDungeonState;
      if (!cd || !cd.active || cd.dead || cd.paused) return;
      const ctx = this.getCaveInteractionContext();
      if (!ctx) return;

      if (ctx.kind === 'exit') {
        this.finishCaveDungeonExit(ctx.side);
      } else if (ctx.kind === 'shrine') {
        this.openCaveShrinePrompt();
      } else if (ctx.kind === 'shrine_done') {
        this.playSfx('tile');
        this.addCaveFloatText(cd.px, cd.py, 'Stele is silent...', '#c084fc');
      }
    },

    openCaveShrinePrompt() {
      const cd = this.caveDungeonState;
      if (!cd || cd.dead) return;
      cd.shrineModalOpen = true;
      cd.shrineDiscovered = true;
      this.playSfx('god_power');
      document.getElementById('cd-shrine-modal')?.classList.remove('hidden');
    },

    closeCaveShrinePrompt() {
      const cd = this.caveDungeonState;
      if (!cd) return;
      cd.shrineModalOpen = false;
      document.getElementById('cd-shrine-modal')?.classList.add('hidden');
    },

    startHadesTrialFromCave() {
      const cd = this.caveDungeonState;
      if (!cd || cd.dead) return;
      this.closeCaveShrinePrompt();
      cd.paused = true;

      const unit = ENGINE.getUnit(this.state, cd.unitId);
      if (unit) unit.hp = cd.hp;

      const trial = {
        type: 'hades',
        unitId: cd.unitId,
        unitName: cd.unitName,
        factionId: cd.faction.id,
        tunnelRangeId: cd.rangeId,
        fromSide: cd.fromSide,
        entryHp: cd.entryHp,
        x: unit ? unit.x : 0,
        y: unit ? unit.y : 0,
        siteName: 'Underworld — River Styx',
      };

      this.openBossTrialModal(trial, (res) => {
        if (!this.caveDungeonState) return;
        this.caveDungeonState.paused = false;
        this.caveDungeonState.lastTick = performance.now();

        if (res && res.won) {
          this.caveDungeonState.hadesDefeated = true;
          const uNow = ENGINE.getUnit(this.state, this.caveDungeonState.unitId);
          this.caveDungeonState.hp = uNow ? uNow.hp : this.caveDungeonState.maxHp;
          this.addCaveFloatText(this.caveDungeonState.px, this.caveDungeonState.py, '💀 HADES VANQUISHED!', '#f0abfc');
          this.syncCaveDungeonDOM();
        } else if (res && res.died) {
          this.caveDungeonState.hp = 0;
          this.caveDungeonState.dead = true;
          const unitLabel = this.caveDungeonState.unitName;
          this.closeCaveDungeonAfterDeath(res.generalDeaths || []);
          this.showToast(
            `💀 Hades repelled ${unitLabel} — turn ended; you'll retry the cavern first thing next turn!`,
            'error'
          );
        } else {
          const uNow = ENGINE.getUnit(this.state, this.caveDungeonState.unitId);
          this.caveDungeonState.hp = uNow ? uNow.hp : Math.max(1, this.caveDungeonState.hp - 8);
          this.caveDungeonState.invulnTimer = 1.2;
          this.addCaveFloatText(this.caveDungeonState.px, this.caveDungeonState.py, `-${(res && res.damage) || 8} HP`, '#f87171');
          this.syncCaveDungeonDOM();
        }
      });
    },

    pickCaveBlobDestination(cd, blob) {
      const d = cd.dungeon;
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      const cands = [];
      for (const [dx, dy] of dirs) {
        const nx = blob.x + dx;
        const ny = blob.y + dy;
        if (nx < 1 || ny < 1 || nx >= cd.width - 1 || ny >= cd.height - 1) continue;
        if (d.grid[ny][nx] === 'wall' || d.grid[ny][nx] === 'water') continue;
        if (this.isCaveGateClosedAt(cd, nx, ny)) continue;
        if (cd.collapsed.has(`${nx},${ny}`)) continue;
        if ((nx === d.portalA.x && ny === d.portalA.y) || (nx === d.portalB.x && ny === d.portalB.y)) continue;
        if (d.shrine && nx === d.shrine.x && ny === d.shrine.y) continue;
        if (cd.boulders.some((b) => b.x === nx && b.y === ny)) continue;
        if (cd.blobs.some((o) => o !== blob && ((o.x === nx && o.y === ny) || (o.toX === nx && o.toY === ny)))) continue;
        cands.push({ x: nx, y: ny });
      }
      if (cands.length === 0) return { x: blob.x, y: blob.y };
      return cands[Math.floor(Math.random() * cands.length)];
    },

    spawnCaveParticles(x, y, count, colors, speed) {
      const cd = this.caveDungeonState;
      if (!cd) return;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (speed || 2.8) * (0.4 + Math.random() * 0.85);
        const maxLife = 0.25 + Math.random() * 0.28;
        cd.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          color: colors[i % colors.length],
          size: 2.5 + Math.random() * 3.5,
          life: maxLife,
          maxLife,
        });
      }
    },

    performCaveSwordAttack() {
      const cd = this.caveDungeonState;
      if (!cd || !cd.active || cd.dead || cd.paused || cd.shrineModalOpen) return;
      if (cd.attackCd > 0) return;

      cd.attackCd = 0.26;
      cd.slashFlip = !cd.slashFlip;

      const RANGE = 1.65;
      const fdx = (cd.facing && cd.facing.dx) || 0;
      const fdy = (cd.facing && cd.facing.dy) || 0;
      let aimAngle = Math.atan2(fdy, fdx || (fdy === 0 ? 1 : 0));

      // Auto-aim sword arc toward closest enemy within slash reach if none are in front of current facing
      const inArc = (ex, ey, angle) => {
        const vx = ex - cd.visX;
        const vy = ey - cd.visY;
        const dist = Math.hypot(vx, vy);
        if (dist > RANGE) return false;
        if (dist <= 1.05) return true;
        const dot = (vx * Math.cos(angle) + vy * Math.sin(angle)) / dist;
        return dot >= -0.38;
      };

      const hasFrontTarget =
        cd.bats.some((b) => inArc(b.x, b.y, aimAngle)) ||
        cd.blobs.some((bl) => inArc(bl.visX, bl.visY, aimAngle));

      if (!hasFrontTarget) {
        let bestDist = RANGE;
        let bestTarget = null;
        for (const b of cd.bats) {
          const dist = Math.hypot(b.x - cd.visX, b.y - cd.visY);
          if (dist <= bestDist) { bestDist = dist; bestTarget = { x: b.x, y: b.y }; }
        }
        for (const bl of cd.blobs) {
          const dist = Math.hypot(bl.visX - cd.visX, bl.visY - cd.visY);
          if (dist <= bestDist) { bestDist = dist; bestTarget = { x: bl.visX, y: bl.visY }; }
        }
        if (bestTarget) {
          aimAngle = Math.atan2(bestTarget.y - cd.visY, bestTarget.x - cd.visX);
        }
      }

      const slash = {
        x: cd.visX,
        y: cd.visY,
        angle: aimAngle,
        flip: cd.slashFlip ? 1 : -1,
        t: 0,
        dur: 0.24,
        hitAny: false,
      };

      // Dispatch bats (1 hit kills!)
      const survivingBats = [];
      for (const b of cd.bats) {
        if (inArc(b.x, b.y, aimAngle)) {
          slash.hitAny = true;
          b.hp = (b.hp !== undefined ? b.hp : 1) - 1;
          if (b.hp <= 0) {
            this.spawnCaveParticles(b.x, b.y, 16, ['#e9d5ff', '#a855f7', '#ffffff', '#facc15'], 3.4);
            this.addCaveFloatText(b.x, b.y, '⚔️ BAT SLAIN!', '#e9d5ff');
            continue;
          }
        }
        survivingBats.push(b);
      }
      cd.bats = survivingBats;

      // Damage / dispatch magma blobs (2 hits kill!)
      const survivingBlobs = [];
      for (const bl of cd.blobs) {
        if (inArc(bl.visX, bl.visY, aimAngle)) {
          slash.hitAny = true;
          bl.hp = (bl.hp !== undefined ? bl.hp : 2) - 1;
          bl.hitFlash = 0.26;
          bl.hitCd = Math.max(bl.hitCd || 0, 0.50);
          if (bl.hp <= 0) {
            this.spawnCaveParticles(bl.visX, bl.visY, 20, ['#fef08a', '#f97316', '#ef4444', '#ffffff'], 3.8);
            this.addCaveFloatText(bl.visX, bl.visY, '🔥 BLOB SLAIN!', '#fde047');
            continue;
          } else {
            this.spawnCaveParticles(bl.visX, bl.visY, 10, ['#ffffff', '#fde047', '#fb923c'], 2.9);
            this.addCaveFloatText(bl.visX, bl.visY, `⚔️ ${bl.hp}/${bl.maxHp || 2} HP`, '#fb923c');
          }
        }
        survivingBlobs.push(bl);
      }
      cd.blobs = survivingBlobs;

      // Steel glint sparks along the blade arc even on air swings
      for (let i = 0; i < 6; i++) {
        const a = aimAngle + ((i / 5) - 0.5) * 1.9;
        const r = 0.55 + Math.random() * 0.45;
        this.spawnCaveParticles(
          cd.visX + Math.cos(a) * r,
          cd.visY + Math.sin(a) * r,
          1,
          slash.hitAny ? ['#ffffff', '#fde047', '#38bdf8'] : ['#e0f2fe', '#7dd3fc', '#ffffff'],
          1.4
        );
      }

      cd.slashes.push(slash);
      this.playSfx(slash.hitAny ? 'attack' : 'tile');
      if (slash.hitAny) {
        cd.shakeTimer = Math.max(cd.shakeTimer, 0.11);
      }
    },

    stepCaveDungeon(dt) {
      const cd = this.caveDungeonState;
      if (!cd) return;
      cd.time += dt;
      if (cd.invulnTimer > 0) cd.invulnTimer = Math.max(0, cd.invulnTimer - dt);
      if (cd.attackCd > 0) cd.attackCd = Math.max(0, cd.attackCd - dt);
      if (cd.shakeTimer > 0) cd.shakeTimer = Math.max(0, cd.shakeTimer - dt);
      if (cd.damageFlash > 0) cd.damageFlash = Math.max(0, cd.damageFlash - dt);

      // Advance sword slash animations & combat particles
      for (const sl of cd.slashes) sl.t += dt;
      cd.slashes = cd.slashes.filter((sl) => sl.t < sl.dur);
      for (const pt of cd.particles) {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= Math.max(0, 1 - dt * 4.5);
        pt.vy *= Math.max(0, 1 - dt * 4.5);
        pt.life -= dt;
      }
      cd.particles = cd.particles.filter((pt) => pt.life > 0);

      // Smooth visual interpolation for player, camera & pushed boulders
      const lerp = Math.min(1, dt * 16);
      cd.visX += (cd.px - cd.visX) * lerp;
      cd.visY += (cd.py - cd.visY) * lerp;
      const camLerp = Math.min(1, dt * 7.5);
      cd.camX += (cd.visX - cd.camX) * camLerp;
      cd.camY += (cd.visY - cd.camY) * camLerp;
      for (const b of cd.boulders) {
        b.visX += (b.x - b.visX) * lerp;
        b.visY += (b.y - b.visY) * lerp;
      }

      // Floating callouts
      for (const f of cd.floatingTexts) {
        f.life -= dt;
        f.lift += dt * 36;
      }
      cd.floatingTexts = cd.floatingTexts.filter((f) => f.life > 0);

      // Tick 1.5s false-floor cracking timers -> collapse into chasm pit; if player still on tile, ends turn!
      if (cd.crackingTimers && cd.crackingTimers.size > 0) {
        const toCollapse = [];
        for (const [ck, entry] of cd.crackingTimers.entries()) {
          entry.elapsed += dt;
          if (Math.random() < dt * 7) {
            this.spawnCaveParticles(entry.x + (Math.random() - 0.5) * 0.4, entry.y + (Math.random() - 0.5) * 0.4, 1, ['#94a3b8', '#475569', '#fbbf24'], 0.9);
          }
          if (entry.elapsed >= entry.dur) {
            toCollapse.push([ck, entry]);
          }
        }
        for (const [ck, entry] of toCollapse) {
          cd.crackingTimers.delete(ck);
          cd.collapsed.add(ck);
          cd.shakeTimer = Math.max(cd.shakeTimer, 0.22);
          this.spawnCaveParticles(entry.x, entry.y, 16, ['#64748b', '#334155', '#fbbf24', '#0f172a'], 2.5);
          if (cd.px === entry.x && cd.py === entry.y) {
            this.triggerCaveDungeonDeath('fell through a collapsing false floor');
            return;
          }
        }
      }

      // Update Jumping Magma Blobs (randomly hop every ~2.0 seconds!)
      const WINDUP_DUR = 0.42;
      const JUMP_DUR = 0.40;
      for (const bl of cd.blobs) {
        if (bl.hitCd > 0) bl.hitCd = Math.max(0, bl.hitCd - dt);
        if (bl.hitFlash > 0) bl.hitFlash = Math.max(0, bl.hitFlash - dt);
        if (bl.splash > 0) bl.splash = Math.max(0, bl.splash - dt * 2.5);
        bl.timer -= dt;

        if (bl.state === 'idle') {
          bl.visX = bl.x;
          bl.visY = bl.y;
          bl.jumpZ = 0;
          if (bl.timer <= 0) {
            const dest = this.pickCaveBlobDestination(cd, bl);
            bl.fromX = bl.x;
            bl.fromY = bl.y;
            bl.toX = dest.x;
            bl.toY = dest.y;
            bl.state = 'windup';
            bl.timer = WINDUP_DUR;
          }
        } else if (bl.state === 'windup') {
          bl.visX = bl.x;
          bl.visY = bl.y;
          bl.jumpZ = 0;
          if (bl.timer <= 0) {
            // Re-verify destination wasn't blocked by a pushed boulder during windup
            if (cd.boulders.some((b) => b.x === bl.toX && b.y === bl.toY) || cd.collapsed.has(`${bl.toX},${bl.toY}`)) {
              bl.toX = bl.x;
              bl.toY = bl.y;
            }
            bl.state = 'jump';
            bl.timer = JUMP_DUR;
          }
        } else if (bl.state === 'jump') {
          const p = Math.max(0, Math.min(1, 1 - bl.timer / JUMP_DUR));
          bl.visX = bl.fromX + (bl.toX - bl.fromX) * p;
          bl.visY = bl.fromY + (bl.toY - bl.fromY) * p;
          bl.jumpZ = Math.sin(p * Math.PI);
          if (bl.timer <= 0) {
            bl.x = bl.toX;
            bl.y = bl.toY;
            bl.visX = bl.x;
            bl.visY = bl.y;
            bl.jumpZ = 0;
            bl.splash = 1;
            bl.state = 'idle';
            // Total cycle = ~1.18 + 0.42 + 0.40 = ~2.0 seconds!
            bl.timer = 1.05 + Math.random() * 0.28;
          }
        }

        // Collision when blob is on the ground (or landing) on player's tile!
        if (bl.hitCd <= 0 && bl.jumpZ < 0.35 && Math.hypot(bl.visX - cd.visX, bl.visY - cd.visY) < 0.52) {
          bl.hitCd = 1.05;
          this.damageCaveDungeonPlayer(3, 'scorched by a leaping magma blob', false);
          if (cd.dead) return;
        }
      }

      // Update patrolling bats & check collision
      for (const b of cd.bats) {
        if (b.hitCd > 0) b.hitCd = Math.max(0, b.hitCd - dt);
        if (b.axis === 'x') {
          b.x += b.dir * b.speed * dt;
          if (b.x <= b.min) { b.x = b.min; b.dir = 1; }
          if (b.x >= b.max) { b.x = b.max; b.dir = -1; }
        } else {
          b.y += b.dir * b.speed * dt;
          if (b.y <= b.min) { b.y = b.min; b.dir = 1; }
          if (b.y >= b.max) { b.y = b.max; b.dir = -1; }
        }
        if (b.hitCd <= 0 && Math.hypot(b.x - cd.visX, b.y - cd.visY) < 0.52) {
          b.dir *= -1;
          b.hitCd = 1.1;
          this.damageCaveDungeonPlayer(2, 'mauled by cavern bats', false);
          if (cd.dead) return;
        }
      }
    },

    getCaveTileSprite(name) {
      if (!this._caveTileCache) this._caveTileCache = {};
      let img = this._caveTileCache[name];
      if (!img) {
        img = new Image();
        img.src = `assets/caves/tiles/${name}.png?v=2`;
        this._caveTileCache[name] = img;
      }
      return img.complete && img.naturalWidth > 0 ? img : null;
    },

    drawCaveDungeonCanvas() {
      const cd = this.caveDungeonState;
      if (!cd) return;
      const canvas = document.getElementById('cd-canvas');
      const wrap = document.getElementById('cd-stage-wrap');
      if (!canvas || !wrap) return;

      const cssW = Math.max(320, wrap.clientWidth);
      const cssH = Math.max(240, wrap.clientHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);

      const d = cd.dungeon;
      const t = cd.time;
      const cols = cd.width;
      const rows = cd.height;

      // Zoomed scrolling orthographic grid (~12x7 visible tiles, smoothly tracking player)
      const tileSize = Math.max(76, Math.min(100, Math.floor(Math.min(cssW / 12.2, cssH / 7.0))));
      const totalW = cols * tileSize;
      const totalH = rows * tileSize;

      let originX = cssW * 0.5 - (cd.camX + 0.5) * tileSize;
      let originY = cssH * 0.5 - (cd.camY + 0.5) * tileSize;

      if (totalW <= cssW - 24) {
        originX = (cssW - totalW) * 0.5;
      } else {
        originX = Math.min(24, Math.max(cssW - totalW - 24, originX));
      }
      if (totalH <= cssH - 24) {
        originY = (cssH - totalH) * 0.5;
      } else {
        originY = Math.min(24, Math.max(cssH - totalH - 24, originY));
      }

      cd.orthoMetrics = { originX, originY, tileSize, cols, rows, dpr };

      if (cd.shakeTimer > 0) {
        const mag = cd.shakeTimer * 14;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      // Pitch-black abyssal cavern void outside explored torchlight
      ctx.fillStyle = '#03050a';
      ctx.fillRect(0, 0, cssW, cssH);

      const minVisX = Math.max(0, Math.floor(-originX / tileSize) - 1);
      const maxVisX = Math.min(cols - 1, Math.ceil((cssW - originX) / tileSize) + 1);
      const minVisY = Math.max(0, Math.floor(-originY / tileSize) - 1);
      const maxVisY = Math.min(rows - 1, Math.ceil((cssH - originY) / tileSize) + 1);

      const flicker = 1 + Math.sin(t * 10.5) * 0.03;
      const isWalkableCell = (c) => c === 'floor' || c === 'step' || c === 'bridge_h' || c === 'bridge_v';

      // Preload painted modular tile sprites
      const spFloor = [
        this.getCaveTileSprite('floor_1'),
        this.getCaveTileSprite('floor_2'),
        this.getCaveTileSprite('floor_3'),
      ];
      const spWater = [
        this.getCaveTileSprite('water_1'),
        this.getCaveTileSprite('water_2'),
      ];
      const spStep = this.getCaveTileSprite('step_1');
      const spBridgeH = this.getCaveTileSprite('bridge_h');
      const spBridgeV = this.getCaveTileSprite('bridge_v');
      const spWallTop = this.getCaveTileSprite('wall_top');
      const spWallSouth = this.getCaveTileSprite('wall_south');
      const spWallCornerSW = this.getCaveTileSprite('wall_corner_sw');
      const spWallCornerSE = this.getCaveTileSprite('wall_corner_se');
      const spCracked = this.getCaveTileSprite('cracked_floor');
      const spExitA = this.getCaveTileSprite('exit_a');
      const spExitB = this.getCaveTileSprite('exit_b');
      const spHades = this.getCaveTileSprite('hades_arch');
      const spCrystalCyan = this.getCaveTileSprite('crystal_cyan');
      const spCrystalAmber = this.getCaveTileSprite('crystal_amber');

      const plateMap = new Map((d.plates || []).map((pl) => [`${pl.x},${pl.y}`, pl]));

      // ==================== PASS 1: MODULAR PAINTED TILE TERRAIN (100% GRID-LOCKED) ====================
      for (let y = minVisY; y <= maxVisY; y++) {
        for (let x = minVisX; x <= maxVisX; x++) {
          const k = `${x},${y}`;
          if (!cd.explored.has(k)) continue;

          const px = originX + x * tileSize;
          const py = originY + y * tileSize;
          const cell = d.grid[y][x];
          const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;

          if (cell === 'wall') {
            const belowOpen = y + 1 < rows && d.grid[y + 1][x] !== 'wall';
            const leftOpen = x > 0 && d.grid[y][x - 1] !== 'wall';
            const rightOpen = x + 1 < cols && d.grid[y][x + 1] !== 'wall';

            let wallImg = spWallTop;
            let usedCorner = false;
            if (belowOpen) {
              if (leftOpen && !rightOpen && spWallCornerSW) {
                wallImg = spWallCornerSW;
                usedCorner = true;
              } else if (rightOpen && !leftOpen && spWallCornerSE) {
                wallImg = spWallCornerSE;
                usedCorner = true;
              } else {
                wallImg = spWallSouth;
              }
            }

            if (wallImg) {
              ctx.drawImage(wallImg, px - 0.5, py - 0.5, tileSize + 1, tileSize + 1);
            } else {
              ctx.fillStyle = belowOpen ? '#1e2533' : '#1b2029';
              ctx.fillRect(px - 0.5, py - 0.5, tileSize + 1, tileSize + 1);
            }
            if (belowOpen) {
              // Subtle bottom cliff edge rim shadow separating wall face from corridor floor
              ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
              ctx.fillRect(px, py + tileSize - 3, tileSize, 3);
            }
            // Subtle side bevel where wall borders an open passage left or right
            if (leftOpen && !usedCorner) {
              ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
              ctx.fillRect(px, py, 2.5, tileSize);
            }
            if (rightOpen && !usedCorner) {
              ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
              ctx.fillRect(px + tileSize - 3, py, 3, tileSize);
            }
          } else if (cell === 'water') {
            const wImg = spWater[h & 1] || spWater[0];
            if (wImg) {
              ctx.drawImage(wImg, px - 0.5, py - 0.5, tileSize + 1, tileSize + 1);
            } else {
              ctx.fillStyle = '#0e7490';
              ctx.fillRect(px - 0.5, py - 0.5, tileSize + 1, tileSize + 1);
            }
            // Animated crystal aquifer shimmer
            const wave = 0.06 + Math.sin(t * 2.5 + x * 0.9 + y * 0.7) * 0.05;
            ctx.fillStyle = `rgba(103, 232, 249, ${wave.toFixed(3)})`;
            ctx.fillRect(px, py, tileSize, tileSize);
            // Soft shoreline ambient shadow under north wall
            if (y > 0 && d.grid[y - 1][x] === 'wall') {
              const g = ctx.createLinearGradient(px, py, px, py + tileSize * 0.34);
              g.addColorStop(0, 'rgba(2, 6, 15, 0.55)');
              g.addColorStop(1, 'rgba(2, 6, 15, 0)');
              ctx.fillStyle = g;
              ctx.fillRect(px, py, tileSize, tileSize * 0.34);
            }
            // Subtle recessed stone shoreline lips where water meets walkable flagstones
            const lip = Math.max(3, tileSize * 0.055);
            if (y > 0 && isWalkableCell(d.grid[y - 1][x])) {
              ctx.fillStyle = 'rgba(6, 12, 22, 0.52)';
              ctx.fillRect(px, py, tileSize, lip);
            }
            if (y + 1 < rows && isWalkableCell(d.grid[y + 1][x])) {
              ctx.fillStyle = 'rgba(103, 232, 249, 0.22)';
              ctx.fillRect(px, py + tileSize - lip * 0.75, tileSize, lip * 0.75);
            }
            if (x > 0 && isWalkableCell(d.grid[y][x - 1])) {
              ctx.fillStyle = 'rgba(6, 12, 22, 0.44)';
              ctx.fillRect(px, py, lip, tileSize);
            }
            if (x + 1 < cols && isWalkableCell(d.grid[y][x + 1])) {
              ctx.fillStyle = 'rgba(6, 12, 22, 0.44)';
              ctx.fillRect(px + tileSize - lip, py, lip, tileSize);
            }
          } else {
            // Walkable tile: floor | step | bridge_h | bridge_v
            if (cd.collapsed.has(k)) {
              // Deep jagged chasm pit where false floor collapsed
              ctx.fillStyle = '#020409';
              ctx.fillRect(px, py, tileSize, tileSize);
              const pitGrad = ctx.createRadialGradient(px + tileSize * 0.5, py + tileSize * 0.5, tileSize * 0.08, px + tileSize * 0.5, py + tileSize * 0.5, tileSize * 0.56);
              pitGrad.addColorStop(0, '#000000');
              pitGrad.addColorStop(0.75, '#070b14');
              pitGrad.addColorStop(1, '#1e293b');
              ctx.fillStyle = pitGrad;
              ctx.fillRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
              ctx.strokeStyle = 'rgba(248, 113, 113, 0.48)';
              ctx.lineWidth = 1.6;
              ctx.strokeRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
              continue;
            }

            let tileImg = spFloor[h % 3] || spFloor[0];
            if (cell === 'step' && spStep) tileImg = spStep;
            else if (cell === 'bridge_h' && spBridgeH) tileImg = spBridgeH;
            else if (cell === 'bridge_v' && spBridgeV) tileImg = spBridgeV;

            // Untouched false floor looks 100% identical to normal floor; once stepped on, trembles & cracks over 1.5s!
            const crackEntry = cd.crackingTimers ? cd.crackingTimers.get(k) : null;
            const crackProg = crackEntry ? Math.min(1, crackEntry.elapsed / crackEntry.dur) : 0;
            const cJx = crackEntry ? (Math.random() - 0.5) * (1.2 + crackProg * 5.2) : 0;
            const cJy = crackEntry ? (Math.random() - 0.5) * (1.2 + crackProg * 5.2) : 0;

            if (tileImg) {
              ctx.drawImage(tileImg, px - 0.5 + cJx, py - 0.5 + cJy, tileSize + 1, tileSize + 1);
            } else {
              ctx.fillStyle = cell === 'step' ? '#334155' : '#2b303b';
              ctx.fillRect(px - 0.5 + cJx, py - 0.5 + cJy, tileSize + 1, tileSize + 1);
            }

            // Ambient occlusion shadow cast onto floor by wall directly above
            if (y > 0 && d.grid[y - 1][x] === 'wall') {
              const ao = ctx.createLinearGradient(px, py, px, py + tileSize * 0.32);
              ao.addColorStop(0, 'rgba(2, 5, 12, 0.52)');
              ao.addColorStop(1, 'rgba(2, 5, 12, 0)');
              ctx.fillStyle = ao;
              ctx.fillRect(px, py, tileSize, tileSize * 0.32);
            }

            // Subtle portal & Hidden Hades Sanctum painted archways (only 3 total in cave)
            if (x === d.portalA.x && y === d.portalA.y) {
              if (spExitA) ctx.drawImage(spExitA, px, py, tileSize, tileSize);
              const ga = ctx.createRadialGradient(px + tileSize * 0.5, py + tileSize * 0.55, 4, px + tileSize * 0.5, py + tileSize * 0.55, tileSize * 0.72);
              ga.addColorStop(0, 'rgba(250, 204, 21, 0.32)');
              ga.addColorStop(1, 'rgba(250, 204, 21, 0)');
              ctx.fillStyle = ga;
              ctx.fillRect(px, py, tileSize, tileSize);
            } else if (x === d.portalB.x && y === d.portalB.y) {
              if (spExitB) ctx.drawImage(spExitB, px, py, tileSize, tileSize);
              const gb = ctx.createRadialGradient(px + tileSize * 0.5, py + tileSize * 0.55, 4, px + tileSize * 0.5, py + tileSize * 0.55, tileSize * 0.72);
              gb.addColorStop(0, 'rgba(52, 211, 153, 0.32)');
              gb.addColorStop(1, 'rgba(52, 211, 153, 0)');
              ctx.fillStyle = gb;
              ctx.fillRect(px, py, tileSize, tileSize);
            } else if (d.shrine && x === d.shrine.x && y === d.shrine.y) {
              if (spHades) ctx.drawImage(spHades, px, py, tileSize, tileSize);
              const pulse = cd.hadesDefeated ? 0.14 : (0.28 + Math.sin(t * 3.0) * 0.14);
              ctx.strokeStyle = `rgba(192, 132, 252, ${pulse.toFixed(2)})`;
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(px + tileSize * 0.5, py + tileSize * 0.62, tileSize * 0.28, 0, Math.PI * 2);
              ctx.stroke();
            }

            // Progressive animated cracking ONLY AFTER player steps on a disguised false floor (1.5s countdown!)
            if (crackEntry) {
              const cx0 = px + cJx;
              const cy0 = py + cJy;
              // Cross-fade painted cracked_floor sprite as the slab fractures
              if (spCracked) {
                ctx.save();
                ctx.globalAlpha = Math.min(1, 0.28 + crackProg * 0.82);
                ctx.drawImage(spCracked, cx0 - 0.5, cy0 - 0.5, tileSize + 1, tileSize + 1);
                ctx.restore();
              } else {
                ctx.fillStyle = `rgba(3, 5, 12, ${(crackProg * 0.42).toFixed(2)})`;
                ctx.fillRect(cx0, cy0, tileSize, tileSize);
              }

              // Deep fracture lines & ember warning glow spreading outward as collapse nears
              ctx.strokeStyle = crackProg > 0.65
                ? `rgba(248, 113, 113, ${(0.55 + crackProg * 0.45).toFixed(2)})`
                : `rgba(251, 191, 36, ${(0.38 + crackProg * 0.48).toFixed(2)})`;
              ctx.lineWidth = 1.6 + crackProg * 1.4;
              ctx.beginPath();
              ctx.moveTo(cx0 + tileSize * 0.50, cy0 + tileSize * 0.50);
              ctx.lineTo(cx0 + tileSize * (0.50 - 0.36 * crackProg), cy0 + tileSize * (0.50 - 0.30 * crackProg));
              ctx.moveTo(cx0 + tileSize * 0.50, cy0 + tileSize * 0.50);
              ctx.lineTo(cx0 + tileSize * (0.50 + 0.38 * crackProg), cy0 + tileSize * (0.50 - 0.22 * crackProg));
              if (crackProg > 0.25) {
                const p2 = Math.min(1, (crackProg - 0.25) / 0.75);
                ctx.moveTo(cx0 + tileSize * 0.50, cy0 + tileSize * 0.50);
                ctx.lineTo(cx0 + tileSize * (0.50 - 0.24 * p2), cy0 + tileSize * (0.50 + 0.40 * p2));
                ctx.moveTo(cx0 + tileSize * 0.50, cy0 + tileSize * 0.50);
                ctx.lineTo(cx0 + tileSize * (0.50 + 0.32 * p2), cy0 + tileSize * (0.50 + 0.34 * p2));
              }
              ctx.stroke();

              // Pulsing crimson warning border as collapse approaches
              if (crackProg > 0.5) {
                ctx.strokeStyle = `rgba(248, 113, 113, ${((crackProg - 0.5) * 1.6).toFixed(2)})`;
                ctx.lineWidth = 2;
                ctx.strokeRect(cx0 + 2, cy0 + 2, tileSize - 4, tileSize - 4);
              }
            }

            // Cyan Rune Pressure Plate
            if (plateMap.has(k)) {
              const pad = tileSize * 0.14;
              ctx.fillStyle = cd.gatesSolved ? 'rgba(34, 211, 238, 0.36)' : 'rgba(34, 211, 238, 0.18)';
              ctx.strokeStyle = '#22d3ee';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.roundRect(px + pad, py + pad, tileSize - pad * 2, tileSize - pad * 2, 8);
              ctx.fill();
              ctx.stroke();
            }

            // Hover highlight on walkable explored tiles
            if (cd.hoverTile && cd.hoverTile.x === x && cd.hoverTile.y === y) {
              ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
              ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
              ctx.lineWidth = 2;
              ctx.fillRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
              ctx.strokeRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
            }
          }
        }
      }

      // ==================== PASS 2: WALL CRYSTALS & FLICKERING TORCHES (EXPLORED ONLY) ====================
      for (const cr of (d.crystals || [])) {
        if (!cd.explored.has(`${cr.x},${cr.y}`)) continue;
        if (cr.x < minVisX || cr.x > maxVisX || cr.y < minVisY || cr.y > maxVisY) continue;
        const px = originX + cr.x * tileSize;
        const py = originY + cr.y * tileSize;
        const sp = cr.color === 'amber' ? spCrystalAmber : spCrystalCyan;
        const glowColor = cr.color === 'amber' ? 'rgba(251, 191, 36, 0.26)' : 'rgba(34, 211, 238, 0.30)';
        const cg = ctx.createRadialGradient(px + tileSize * 0.5, py + tileSize * 0.54, 2, px + tileSize * 0.5, py + tileSize * 0.54, tileSize * 0.78);
        cg.addColorStop(0, glowColor);
        cg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cg;
        ctx.fillRect(px - tileSize * 0.28, py - tileSize * 0.28, tileSize * 1.56, tileSize * 1.56);
        if (sp) {
          const sz = tileSize * 0.78;
          ctx.drawImage(sp, px + (tileSize - sz) * 0.5, py + (tileSize - sz) * 0.52, sz, sz);
        }
      }

      for (const tr of (d.torches || [])) {
        if (!cd.explored.has(`${tr.x},${tr.y}`)) continue;
        if (tr.x < minVisX || tr.x > maxVisX || tr.y < minVisY || tr.y > maxVisY) continue;
        const cx = originX + (tr.x + 0.5) * tileSize;
        const cy = originY + (tr.y + 0.80) * tileSize;
        const tf = 0.9 + Math.sin(t * 14 + tr.x * 2.1 + tr.y) * 0.12;
        const tg = ctx.createRadialGradient(cx, cy + tileSize * 0.25, 2, cx, cy + tileSize * 0.25, tileSize * 1.35 * tf);
        tg.addColorStop(0, 'rgba(251, 146, 60, 0.26)');
        tg.addColorStop(0.5, 'rgba(251, 191, 36, 0.10)');
        tg.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.arc(cx, cy + tileSize * 0.25, tileSize * 1.35 * tf, 0, Math.PI * 2);
        ctx.fill();

        // Iron sconce + flame
        ctx.fillStyle = '#292524';
        ctx.fillRect(cx - 4, cy - 2, 8, 7);
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(cx, cy - 5, 5.2 * tf, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx, cy - 6, 2.8 * tf, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft distance-dimming over explored-but-distant tiles (keeps torchlight mysterious)
      for (let y = minVisY; y <= maxVisY; y++) {
        for (let x = minVisX; x <= maxVisX; x++) {
          if (!cd.explored.has(`${x},${y}`)) continue;
          const dist = Math.hypot(x - cd.visX, y - cd.visY);
          if (dist > 3.1) {
            const dimAlpha = Math.min(0.66, (dist - 3.1) * 0.15);
            ctx.fillStyle = `rgba(3, 5, 10, ${dimAlpha.toFixed(2)})`;
            ctx.fillRect(originX + x * tileSize - 0.5, originY + y * tileSize - 0.5, tileSize + 1, tileSize + 1);
          }
        }
      }

      // Slime jump landing rings (STRICTLY explored-only so nothing ever leaks into black fog!)
      for (const bl of cd.blobs) {
        if ((bl.state === 'windup' || bl.state === 'jump') && (bl.toX !== bl.fromX || bl.toY !== bl.fromY)) {
          if (!cd.explored.has(`${bl.toX},${bl.toY}`)) continue;
          const pulse = 0.55 + Math.sin(t * 22) * 0.35;
          const lx = originX + bl.toX * tileSize;
          const ly = originY + bl.toY * tileSize;
          ctx.fillStyle = `rgba(249, 115, 22, ${(pulse * 0.25).toFixed(2)})`;
          ctx.strokeStyle = `rgba(251, 146, 60, ${pulse.toFixed(2)})`;
          ctx.lineWidth = 2;
          ctx.fillRect(lx + 6, ly + 6, tileSize - 12, tileSize - 12);
          ctx.strokeRect(lx + 6, ly + 6, tileSize - 12, tileSize - 12);
        }
      }

      // Subtle EXIT A / EXIT B floating labels over the painted archways
      const drawExitLabel = (pt, label, accent) => {
        if (!cd.explored.has(`${pt.x},${pt.y}`)) return;
        const cx = originX + (pt.x + 0.5) * tileSize;
        const cy = originY + pt.y * tileSize + tileSize * 0.18;
        ctx.font = `900 ${Math.max(10, Math.round(tileSize * 0.17))}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(5, 8, 17, 0.88)';
        ctx.fillRect(cx - 28, cy - 12, 56, 16);
        ctx.fillStyle = accent;
        ctx.fillText(label, cx, cy);
      };
      drawExitLabel(d.portalA, 'EXIT A', '#facc15');
      drawExitLabel(d.portalB, 'EXIT B', '#34d399');

      // Wooden & Gold Treasure Chests (explored only)
      for (const ch of (cd.chests || [])) {
        if (!cd.explored.has(`${ch.x},${ch.y}`)) continue;
        const cx = originX + (ch.x + 0.5) * tileSize;
        const cy = originY + (ch.y + 0.56) * tileSize;
        const cw = tileSize * 0.48;
        const chH = tileSize * 0.34;
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + chH * 0.48, cw * 0.58, chH * 0.24, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ch.opened ? '#4b3621' : '#92400e';
        ctx.strokeStyle = ch.opened ? '#78716c' : '#fbbf24';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(cx - cw * 0.5, cy - chH * 0.5, cw, chH, 4);
        ctx.fill();
        ctx.stroke();
        if (!ch.opened) {
          ctx.fillStyle = '#fde047';
          ctx.fillRect(cx - 2.5, cy - 3, 5, 6);
        }
      }

      // Depth-sorted dynamic entities (boulders, blobs, bats, player — ALL fog-guarded!)
      const drawList = [];
      for (const b of cd.boulders) drawList.push({ depth: b.visY + 0.5, kind: 'boulder', boulder: b });
      for (const bl of cd.blobs) drawList.push({ depth: bl.visY + 0.55, kind: 'blob', blob: bl });
      for (const bat of cd.bats) drawList.push({ depth: bat.y + 0.65, kind: 'bat', bat });
      drawList.push({ depth: cd.visY + 0.58, kind: 'player' });
      drawList.sort((a, b) => a.depth - b.depth);

      const unitRenderer = canvas._caveRenderer || (canvas._caveRenderer = new RENDERER.BoardRenderer(canvas));
      unitRenderer.time = t;

      for (const item of drawList) {
        if (item.kind === 'boulder') {
          const b = item.boulder;
          if (!cd.explored.has(`${Math.round(b.x)},${Math.round(b.y)}`)) continue;
          const cx = originX + (b.visX + 0.5) * tileSize;
          const cy = originY + (b.visY + 0.55) * tileSize;
          const onPlate = (d.plates || []).some((pl) => pl.x === b.x && pl.y === b.y);
          const rad = tileSize * 0.30;
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.beginPath();
          ctx.ellipse(cx, cy + rad * 0.45, rad * 1.05, rad * 0.42, 0, 0, Math.PI * 2);
          ctx.fill();
          const bg = ctx.createRadialGradient(cx - rad * 0.3, cy - rad * 0.35, rad * 0.12, cx, cy, rad * 1.1);
          bg.addColorStop(0, onPlate ? '#cffafe' : '#a8a29e');
          bg.addColorStop(0.6, '#57534e');
          bg.addColorStop(1, '#292524');
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.arc(cx, cy - rad * 0.12, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = onPlate ? '#22d3ee' : '#1c1917';
          ctx.lineWidth = onPlate ? 2.2 : 1.4;
          ctx.stroke();
          ctx.fillStyle = 'rgba(74, 222, 128, 0.45)';
          ctx.beginPath();
          ctx.ellipse(cx - rad * 0.2, cy - rad * 0.65, rad * 0.45, rad * 0.22, -0.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (item.kind === 'blob') {
          const bl = item.blob;
          if (!cd.explored.has(`${Math.round(bl.visX)},${Math.round(bl.visY)}`)) continue;
          const cx = originX + (bl.visX + 0.5) * tileSize;
          const cy = originY + (bl.visY + 0.55) * tileSize;
          const airLift = bl.jumpZ * tileSize * 0.78;
          const rad = tileSize * 0.26;
          let sx = 1 + Math.sin(t * 7 + bl.homeX) * 0.07;
          let sy = 1 - Math.sin(t * 7 + bl.homeX) * 0.07;
          if (bl.state === 'windup') { sx = 1.3; sy = 0.65; }
          else if (bl.state === 'jump') { sx = 0.85; sy = 1.2; }

          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.beginPath();
          ctx.ellipse(cx, cy + rad * 0.25, rad * 1.1, rad * 0.42, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.translate(cx, cy - airLift - rad * 0.2 * sy);
          ctx.scale(sx, sy);
          const mg = ctx.createRadialGradient(-rad * 0.25, -rad * 0.35, rad * 0.1, 0, 0, rad * 1.15);
          mg.addColorStop(0, '#fef08a');
          mg.addColorStop(0.5, '#f97316');
          mg.addColorStop(1, '#9a3412');
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.roundRect(-rad, -rad * 0.8, rad * 2, rad * 1.5, rad * 0.6);
          ctx.fill();
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = '#fffbeb';
          ctx.beginPath();
          ctx.arc(-rad * 0.3, -rad * 0.1, 2.2, 0, Math.PI * 2);
          ctx.arc(rad * 0.3, -rad * 0.1, 2.2, 0, Math.PI * 2);
          ctx.fill();
          if (bl.hitFlash > 0) {
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, bl.hitFlash * 3.5).toFixed(2)})`;
            ctx.beginPath();
            ctx.roundRect(-rad, -rad * 0.8, rad * 2, rad * 1.5, rad * 0.6);
            ctx.fill();
          }
          ctx.restore();

          // Show 2-pip HP indicator on wounded blobs so player sees 1 more sword hit finishes it!
          if (bl.hp !== undefined && bl.maxHp > 1 && bl.hp < bl.maxHp) {
            const pipY = cy - airLift - rad * 1.35;
            for (let pi = 0; pi < bl.maxHp; pi++) {
              const pipX = cx + (pi - (bl.maxHp - 1) * 0.5) * 9;
              ctx.fillStyle = pi < bl.hp ? '#f97316' : 'rgba(15, 23, 42, 0.85)';
              ctx.strokeStyle = '#fde047';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(pipX, pipY, 3.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        } else if (item.kind === 'bat') {
          const bat = item.bat;
          if (!cd.explored.has(`${Math.round(bat.x)},${Math.round(bat.y)}`)) continue;
          const bx = originX + (bat.x + 0.5) * tileSize;
          const by = originY + (bat.y + 0.5) * tileSize - tileSize * 0.35 + Math.sin(t * 9 + bat.min) * 4;
          const flap = Math.sin(t * 18 + bat.min * 2) * (tileSize * 0.13);
          const ws = Math.max(10, tileSize * 0.24);
          ctx.fillStyle = '#1e1b2e';
          ctx.strokeStyle = '#a855f7';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx - ws * 0.6, by - ws * 0.5 + flap, bx - ws, by + 2 + flap * 0.5);
          ctx.lineTo(bx - ws * 0.35, by + 5);
          ctx.lineTo(bx, by + 3);
          ctx.lineTo(bx + ws * 0.35, by + 5);
          ctx.lineTo(bx + ws, by + 2 + flap * 0.5);
          ctx.quadraticCurveTo(bx + ws * 0.6, by - ws * 0.5 + flap, bx, by);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (item.kind === 'player') {
          const ux = originX + (cd.visX + 0.5) * tileSize;
          const uy = originY + (cd.visY + 0.58) * tileSize;
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.ellipse(ux, uy + tileSize * 0.04, tileSize * 0.34, tileSize * 0.20, 0, 0, Math.PI * 2);
          ctx.stroke();

          const blinkHide = cd.invulnTimer > 0 && Math.floor(t * 16) % 2 === 0;
          if (!blinkHide) {
            const spriteScale = Math.max(0.65, Math.min(1.18, tileSize / 48));
            unitRenderer.zoom = spriteScale;
            if (cd.classId === 'vanguard') unitRenderer.drawVanguard3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'elite_vanguard') unitRenderer.drawEliteVanguard3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'shieldwall') unitRenderer.drawShieldwall3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'marksmen') unitRenderer.drawMarksmen3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'outriders') unitRenderer.drawOutrider3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'shadow_corps') unitRenderer.drawShadowCorps3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'siege') unitRenderer.drawSiege3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'medics') unitRenderer.drawMedic3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'wayfarers') unitRenderer.drawWayfarer3D(ctx, ux, uy, spriteScale, cd.faction);
            else if (cd.classId === 'general') unitRenderer.drawGeneral3D(ctx, ux, uy, spriteScale, cd.faction);
            else unitRenderer.drawVanguard3D(ctx, ux, uy, spriteScale, cd.faction);
          }
        }
      }

      // Flashy multi-layered Sword Swipe Sprite Animation (crescent steel-energy arc + gleaming sword blade!)
      for (const sl of (cd.slashes || [])) {
        const rawP = Math.max(0, Math.min(1, sl.t / sl.dur));
        const easeP = 1 - Math.pow(1 - rawP, 3);
        const fade = rawP < 0.55 ? 1 : Math.max(0, 1 - (rawP - 0.55) / 0.45);
        const sx = originX + (cd.visX + 0.5) * tileSize;
        const sy = originY + (cd.visY + 0.48) * tileSize;

        const sweepSpan = Math.PI * 0.92; // ~165 deg wide cleave
        const startA = sl.angle - sl.flip * (sweepSpan * 0.52);
        const curA = startA + sl.flip * (sweepSpan * easeP);
        const tailA = startA + sl.flip * (sweepSpan * Math.max(0, easeP - 0.58));
        const a0 = sl.flip > 0 ? tailA : curA;
        const a1 = sl.flip > 0 ? curA : tailA;
        const rOuter = tileSize * 1.16;
        const rMid = tileSize * 0.82;
        const rInner = tileSize * 0.48;

        ctx.save();
        ctx.translate(sx, sy);

        // Layer 1: Outer electric cyan / golden hit energy smear crescent
        ctx.globalCompositeOperation = 'lighter';
        ctx.beginPath();
        ctx.arc(0, 0, rOuter, a0, a1, false);
        ctx.arc(0, 0, rInner, a1, a0, true);
        ctx.closePath();
        const outerGrad = ctx.createRadialGradient(0, 0, rInner * 0.9, 0, 0, rOuter);
        if (sl.hitAny) {
          outerGrad.addColorStop(0, `rgba(250, 204, 21, ${(0.08 * fade).toFixed(3)})`);
          outerGrad.addColorStop(0.55, `rgba(253, 224, 71, ${(0.62 * fade).toFixed(3)})`);
          outerGrad.addColorStop(1, `rgba(56, 189, 248, ${(0.85 * fade).toFixed(3)})`);
        } else {
          outerGrad.addColorStop(0, `rgba(56, 189, 248, ${(0.06 * fade).toFixed(3)})`);
          outerGrad.addColorStop(0.6, `rgba(125, 211, 252, ${(0.52 * fade).toFixed(3)})`);
          outerGrad.addColorStop(1, `rgba(224, 242, 254, ${(0.82 * fade).toFixed(3)})`);
        }
        ctx.fillStyle = outerGrad;
        ctx.fill();

        // Layer 2: Razor-bright white-hot leading crescent ribbon
        ctx.beginPath();
        ctx.arc(0, 0, rOuter, a0, a1, false);
        ctx.arc(0, 0, rMid, a1, a0, true);
        ctx.closePath();
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.78 * fade).toFixed(3)})`;
        ctx.fill();

        // Layer 3: Crisp glowing outer shock-rim line
        ctx.strokeStyle = sl.hitAny
          ? `rgba(254, 240, 138, ${(0.95 * fade).toFixed(3)})`
          : `rgba(186, 230, 253, ${(0.90 * fade).toFixed(3)})`;
        ctx.lineWidth = Math.max(2.5, tileSize * 0.04);
        ctx.beginPath();
        ctx.arc(0, 0, rOuter, a0, a1, false);
        ctx.stroke();

        // Layer 4: Animated gleaming sword sprite whipping along the leading angle!
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.rotate(curA);
        const hiltR = tileSize * 0.28;
        const tipR = tileSize * 1.12;
        const bladeW = tileSize * 0.075;
        // Pommel & grip
        ctx.fillStyle = '#92400e';
        ctx.fillRect(hiltR - tileSize * 0.14, -bladeW * 0.45, tileSize * 0.14, bladeW * 0.9);
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(hiltR - tileSize * 0.16, 0, bladeW * 0.68, 0, Math.PI * 2);
        ctx.fill();
        // Golden crossguard
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(hiltR - 2, -bladeW * 2.1, 6, bladeW * 4.2, 2);
        ctx.fill();
        ctx.stroke();
        // Gleaming tapered steel blade
        const bGrad = ctx.createLinearGradient(hiltR, -bladeW, tipR, bladeW);
        bGrad.addColorStop(0, '#cbd5e1');
        bGrad.addColorStop(0.55, '#ffffff');
        bGrad.addColorStop(1, '#7dd3fc');
        ctx.fillStyle = bGrad;
        ctx.beginPath();
        ctx.moveTo(hiltR + 4, -bladeW);
        ctx.lineTo(tipR - tileSize * 0.14, -bladeW * 0.72);
        ctx.lineTo(tipR, 0);
        ctx.lineTo(tipR - tileSize * 0.14, bladeW * 0.72);
        ctx.lineTo(hiltR + 4, bladeW);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        // Specular center ridge
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(hiltR + 6, 0);
        ctx.lineTo(tipR - tileSize * 0.1, 0);
        ctx.stroke();

        ctx.restore();
      }

      // Combat hit sparks, bat feathers & magma ember particles
      for (const pt of (cd.particles || [])) {
        const px = originX + (pt.x + 0.5) * tileSize;
        const py = originY + (pt.y + 0.5) * tileSize;
        const alpha = Math.max(0, Math.min(1, pt.life / pt.maxLife));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(px, py, pt.size * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Warm torchlight bloom around player
      const pScreenX = originX + (cd.visX + 0.5) * tileSize;
      const pScreenY = originY + (cd.visY + 0.5) * tileSize;
      const torch = ctx.createRadialGradient(pScreenX, pScreenY, tileSize * 0.3, pScreenX, pScreenY, tileSize * 4.0 * flicker);
      torch.addColorStop(0, 'rgba(251, 191, 36, 0.14)');
      torch.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = torch;
      ctx.fillRect(0, 0, cssW, cssH);

      // Floating callouts
      ctx.font = `800 ${Math.max(12, Math.round(tileSize * 0.24))}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      for (const f of cd.floatingTexts) {
        const fx = originX + (f.x + 0.5) * tileSize;
        const fy = originY + (f.y + 0.25) * tileSize;
        ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
        ctx.fillStyle = '#000000';
        ctx.fillText(f.text, fx + 1.5, fy - f.lift + 1.5);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, fx, fy - f.lift);
      }
      ctx.globalAlpha = 1;

      if (cd.damageFlash > 0) {
        ctx.fillStyle = `rgba(220, 38, 38, ${(cd.damageFlash * 0.85).toFixed(2)})`;
        ctx.fillRect(0, 0, cssW, cssH);
      }
      ctx.restore();

      // ==================== FIXED UNCLIPPED EXPLORED MINIMAP OVERLAY ====================
      const mmCanvas = document.getElementById('cd-minimap');
      if (mmCanvas) {
        const mmCell = 5;
        const mmPad = 8;
        const mmW = cols * mmCell + mmPad * 2;
        const mmH = rows * mmCell + mmPad * 2;
        const targetMmW = Math.round(mmW * dpr);
        const targetMmH = Math.round(mmH * dpr);
        if (mmCanvas.width !== targetMmW || mmCanvas.height !== targetMmH) {
          mmCanvas.width = targetMmW;
          mmCanvas.height = targetMmH;
          mmCanvas.style.width = `${mmW}px`;
          mmCanvas.style.height = `${mmH}px`;
        }
        const mctx = mmCanvas.getContext('2d');
        mctx.save();
        mctx.scale(dpr, dpr);
        mctx.clearRect(0, 0, mmW, mmH);

        for (let my = 0; my < rows; my++) {
          for (let mx = 0; mx < cols; mx++) {
            if (!cd.explored.has(`${mx},${my}`)) continue;
            const mc = d.grid[my][mx];
            if (mc === 'wall') {
              mctx.fillStyle = 'rgba(30, 41, 59, 0.55)';
            } else if (mc === 'water') {
              mctx.fillStyle = '#0891b2';
            } else if (mc === 'step' || mc === 'bridge_h' || mc === 'bridge_v') {
              mctx.fillStyle = '#94a3b8';
            } else if (isWalkableCell(mc)) {
              mctx.fillStyle = '#64748b';
            } else {
              continue;
            }
            mctx.fillRect(mmPad + mx * mmCell, mmPad + my * mmCell, mmCell - 0.5, mmCell - 0.5);
          }
        }
        for (const ch of (cd.chests || [])) {
          if (!ch.opened && cd.explored.has(`${ch.x},${ch.y}`)) {
            mctx.fillStyle = '#fbbf24';
            mctx.fillRect(mmPad + ch.x * mmCell + 1, mmPad + ch.y * mmCell + 1, mmCell - 2, mmCell - 2);
          }
        }
        if (cd.explored.has(`${d.portalA.x},${d.portalA.y}`)) {
          mctx.fillStyle = '#facc15';
          mctx.fillRect(mmPad + d.portalA.x * mmCell, mmPad + d.portalA.y * mmCell, mmCell, mmCell);
        }
        if (cd.explored.has(`${d.portalB.x},${d.portalB.y}`)) {
          mctx.fillStyle = '#34d399';
          mctx.fillRect(mmPad + d.portalB.x * mmCell, mmPad + d.portalB.y * mmCell, mmCell, mmCell);
        }
        if (d.shrine && cd.explored.has(`${d.shrine.x},${d.shrine.y}`)) {
          mctx.fillStyle = '#c084fc';
          mctx.fillRect(mmPad + d.shrine.x * mmCell, mmPad + d.shrine.y * mmCell, mmCell, mmCell);
        }
        mctx.fillStyle = '#ffffff';
        mctx.fillRect(mmPad + cd.px * mmCell, mmPad + cd.py * mmCell, mmCell, mmCell);
        mctx.restore();
      }
    },

    finishCaveDungeonExit(exitSide) {
      const cd = this.caveDungeonState;
      if (!cd || cd.dead) return;
      if (cd.rafId) cancelAnimationFrame(cd.rafId);
      const onDone = cd.onDone;

      const res = ENGINE.completeCaveDungeon(this.state, cd.unitId, {
        tunnelRangeId: cd.rangeId,
        outcome: 'exit',
        exitSide,
        finalHp: cd.hp,
        gatesSolved: cd.gatesSolved,
        hadesGateSolved: cd.hadesGateSolved,
        shrineDiscovered: cd.shrineDiscovered,
        hadesDefeated: cd.hadesDefeated,
      });

      this.caveDungeonState = null;
      document.getElementById('cave-dungeon-modal')?.classList.add('hidden');
      this.playSfx('god_power');
      this.clearSelection();

      if (res && res.ok) {
        this.switchWorldView('overworld', res.targetX, res.targetY);
        this.showToast(
          `🕳️ ${cd.unitName} reached ${res.siteName} (${res.hp} HP) — turn ended; they will emerge next turn!`,
          'success'
        );
      }
      this.updateAllHUD();
      if (onDone) onDone();
    },

    triggerCaveDungeonDeath(cause) {
      const cd = this.caveDungeonState;
      if (!cd || cd.dead) return;
      cd.dead = true;
      cd.hp = 0;
      this.playSfx('defeat');

      const res = ENGINE.completeCaveDungeon(this.state, cd.unitId, {
        tunnelRangeId: cd.rangeId,
        outcome: 'died',
        finalHp: 0,
        fromSide: cd.fromSide,
        entryHp: cd.entryHp,
        cause,
        gatesSolved: cd.gatesSolved,
        hadesGateSolved: cd.hadesGateSolved,
        shrineDiscovered: cd.shrineDiscovered,
        hadesDefeated: cd.hadesDefeated,
      });
      cd.deathGeneralDeaths = (res && res.generalDeaths) || [];
      this.syncCaveDungeonDOM();

      const dTitle = document.getElementById('cd-death-title');
      const dDesc = document.getElementById('cd-death-desc');
      if (dTitle) dTitle.textContent = `${cd.unitName} Forced Back!`;
      if (dDesc) {
        dDesc.textContent = `Overwhelmed inside ${cd.caveName} (${cause}). This unit's turn has ended — you'll jump straight back into the cavern at the start of your next turn!`;
      }
      document.getElementById('cd-death-overlay')?.classList.remove('hidden');
    },

    closeCaveDungeonAfterDeath(extraGeneralDeaths) {
      const cd = this.caveDungeonState;
      if (!cd) return;
      if (cd.rafId) cancelAnimationFrame(cd.rafId);
      const onDone = cd.onDone;
      const gDeaths = extraGeneralDeaths || cd.deathGeneralDeaths || [];
      this.caveDungeonState = null;
      document.getElementById('cave-dungeon-modal')?.classList.add('hidden');
      document.getElementById('cd-death-overlay')?.classList.add('hidden');
      this.clearSelection();
      this.switchWorldView('overworld');
      this.updateAllHUD();
      if (gDeaths.length > 0 || !this.checkPendingGeneralDeaths(onDone)) {
        if (onDone) onDone();
      }
    },


    // ======================== SECRET DEVELOPER TEST MODE (WAR LAB) ========================
    ensureTestLabSandbox(factionId, forceRebuild) {
      const chosenFac = factionId || document.getElementById('tl-faction-select')?.value || 'denmark';
      if (!forceRebuild && this.state && this.testModeActive && this.state.players && this.state.players[0]?.factionId === chosenFac) {
        return;
      }
      const otherFactions = Object.keys(DATA.FACTIONS).filter((fid) => fid !== chosenFac);
      const players = [
        { name: 'War Lab Tester', factionId: chosenFac, isBot: false },
        { name: 'Bot Rival I', factionId: otherFactions[0] || 'romans', isBot: true },
        { name: 'Bot Rival II', factionId: otherFactions[1] || 'greeks', isBot: true },
      ];
      const st = ENGINE.createGame({
        mapMode: 'medium',
        terrainPref: 'balanced',
        winCondition: 'conquest',
        customBattleSetup: false,
        noFog: true,
        players,
      });
      if (st && st.players && st.players[0]) {
        st.players[0].gold = 5000;
        st.noFog = true;
      }
      this.testModeActive = true;
      if (this.splashState && this.splashState.active) {
        this.splashState.active = false;
        this.splashState.introDone = true;
        document.getElementById('splash-screen')?.classList.add('hidden');
      }
      document.getElementById('setup-modal')?.classList.add('hidden');
      this.loadState(st, true);
      document.getElementById('btn-war-lab-reopen')?.classList.remove('hidden');
    },

    openTestLab() {
      const chosenFac = document.getElementById('tl-faction-select')?.value || 'denmark';
      this.ensureTestLabSandbox(chosenFac, false);
      document.getElementById('test-lab-modal')?.classList.remove('hidden');
      document.getElementById('btn-war-lab-reopen')?.classList.remove('hidden');
    },

    runTestLabAction(action) {
      const chosenFac = document.getElementById('tl-faction-select')?.value || 'denmark';
      this.ensureTestLabSandbox(chosenFac, false);
      const st = this.state;
      const p1 = st.players[0];
      const units = st.units.filter((u) => u.ownerId === p1.id && u.hp > 0);
      const hero = units.find((u) => u.isGeneral) || units[0];
      const labModal = document.getElementById('test-lab-modal');
      const returnToLab = () => {
        if (this.testModeActive) {
          this.updateAllHUD();
          labModal?.classList.remove('hidden');
        }
      };

      if (action === 'cheat_gold') {
        p1.gold += 5000;
        st.noFog = true;
        this.updateAllHUD();
        this.showToast('💰 Granted +5,000g & disabled Fog of War!', 'success');
        return;
      }
      if (action === 'cheat_regen') {
        this.ensureTestLabSandbox(chosenFac, true);
        this.showToast('🎲 Fresh sandbox match generated!', 'success');
        return;
      }

      labModal?.classList.add('hidden');

      if (action === 'boss_titan' || action === 'boss_hades' || action === 'boss_kraken') {
        const type = action === 'boss_titan' ? 'titan' : action === 'boss_hades' ? 'hades' : 'kraken';
        const trial = {
          type,
          unitId: hero ? hero.id : 'test_unit',
          unitName: hero ? hero.name : 'War Lab Champion',
          factionId: p1.factionId,
          classId: hero ? hero.classId : 'vanguard',
          x: hero ? hero.x : 0,
          y: hero ? hero.y : 0,
        };
        this.openBossTrialModal(trial, returnToLab);
        return;
      }

      if (action === 'cave_dungeon') {
        const rangeIds = st.underworlds ? Object.keys(st.underworlds) : [];
        const rid = rangeIds[0];
        if (!rid || !hero) {
          this.showToast('No mountain cavern on this seed — regenerating sandbox...', 'info');
          this.ensureTestLabSandbox(chosenFac, true);
          return this.runTestLabAction('cave_dungeon');
        }
        this.openCaveDungeon(hero.id, { tunnelRangeId: rid, fromSide: 'A' }, returnToLab);
        return;
      }

      if (action === 'boulder_dodge') {
        const rangeIds = st.underworlds ? Object.keys(st.underworlds) : [];
        const rid = rangeIds[0] || 'lab_cave';
        this.openBoulderDodge(hero ? hero.id : 'test_unit', { tunnelRangeId: rid, fromSide: 'A', labTest: true }, returnToLab);
        return;
      }

      if (action === 'cave_d6') {
        const job = {
          playerId: p1.id,
          unitId: hero ? hero.id : 'test_unit',
          unitName: hero ? hero.name : 'Gold Miner Platoon',
          factionId: p1.factionId,
          classId: hero ? hero.classId : 'vanguard',
          x: hero ? hero.x : 0,
          y: hero ? hero.y : 0,
          turnNumber: 2,
          totalTurns: 2,
          isFinalTurn: true,
        };
        this.openCaveRollModal(job, returnToLab);
        return;
      }

      if (action === 'horde_raid') {
        const targets = units.slice(0, 2);
        const centerUnit = targets[0] || { id: 'tl_unit_1', name: 'Vanguard Shieldwall', x: 0, y: 0, hp: 20, maxHp: 20 };
        const cx = centerUnit.x || 0;
        const cy = centerUnit.y || 0;
        const victims = (targets.length > 0 ? targets : [centerUnit]).map((u, idx) => ({
          unitId: u.id,
          ownerId: p1.id,
          name: u.name,
          x: u.x ?? cx,
          y: u.y ?? cy,
          baseDamage: idx === 0 ? 12 : 8,
          damage: idx === 0 ? 12 : 8,
          afterHp: Math.max(1, (u.hp || 20) - (idx === 0 ? 12 : 8)),
          pendingDefense: true,
        }));
        const raid = {
          id: `tl_raid_${Date.now()}`,
          tribeId: 'steppe_wolves',
          tribeName: 'Steppe Iron-Wolf Horde',
          icon: '🐎',
          color: '#b91c1c',
          accent: '#facc15',
          turn: st.turn || 5,
          riderCount: 14,
          flavor: 'Thundering hooves shake the frontier as 14 mounted warbands charge your shieldwall! Time your parries as each rider enters the zone!',
          victims,
          targetPlayerId: p1.id,
        };

        // Authentic engine wide-map scattered stampede across the entire overworld!
        const angle = Math.random() * Math.PI * 2;
        const ux = Math.cos(angle);
        const uy = Math.sin(angle);
        const px = -uy;
        const py = ux;
        const halfSweep = 16;
        const laneSpacing = 1.95;
        const riders = Array.from({ length: 7 }, (_, i) => {
          const laneOffset = (i - 3) * laneSpacing + (Math.random() - 0.5) * 0.65;
          return {
            startX: Math.round(cx - ux * halfSweep + px * laneOffset),
            startY: Math.round(cy - uy * halfSweep + py * laneOffset),
            endX: Math.round(cx + ux * halfSweep + px * laneOffset),
            endY: Math.round(cy + uy * halfSweep + py * laneOffset),
            lane: i,
            delay: (i % 3) * 0.06 + Math.random() * 0.05,
          };
        });
        this.renderer.centerOnTile(cx, cy, true);
        this.playSfx('horn');
        this.showToast('🐎 Steppe Iron-Wolf Horde stampeding across the overworld...', 'error');
        this.renderer.spawnAnimation({
          type: 'horde_raid',
          color: '#b91c1c',
          accent: '#facc15',
          riders,
        }, 5.4);

        if (this._hordeAnimWaitTimer) {
          clearInterval(this._hordeAnimWaitTimer);
          this._hordeAnimWaitTimer = null;
        }
        this._hordeAnimWaitTimer = setInterval(() => {
          if (!this.hasActiveOverworldHordeAnim()) {
            clearInterval(this._hordeAnimWaitTimer);
            this._hordeAnimWaitTimer = null;
            setTimeout(() => {
              if (!this.hordeModalActive) {
                this.openHordeRaidModal(raid, p1.id);
              }
            }, 1000);
          }
        }, 120);
        return;
      }

      if (action === 'enc_shadow' || action === 'enc_sprite' || action === 'enc_eagle') {
        const enemyMap = {
          enc_shadow: { id: 'shadow_cloak', name: 'Shadow Cloak', terrain: 'forest', flavor: 'A wraith-cloaked assassin steps out from the ancient pines!' },
          enc_sprite: { id: 'evil_sprite', name: 'Evil Sprite', terrain: 'hills', flavor: 'Cackling swamp-wisps swirl around your column with wicked hexes!' },
          enc_eagle: { id: 'demon_eagle', name: 'Demon Eagle', terrain: 'mountain', flavor: 'A colossal obsidian-winged raptor dives from the jagged crags!' },
        };
        const info = enemyMap[action];
        const enc = {
          id: `tl_enc_${Date.now()}`,
          playerId: p1.id,
          unitId: hero ? hero.id : 'test_unit',
          unitName: hero ? hero.name : 'Vanguard Platoon',
          factionId: p1.factionId,
          classId: hero ? hero.classId : 'vanguard',
          enemyId: info.id,
          enemyName: info.name,
          terrain: info.terrain,
          flavor: info.flavor,
          x: hero ? hero.x : 0,
          y: hero ? hero.y : 0,
        };
        this.openEncounterModal(enc);
        return;
      }

      if (action === 'sup_excalibur' || action === 'sup_apollo' || action === 'sup_random') {
        const eventId = action === 'sup_excalibur' ? 'excalibur' : action === 'sup_apollo' ? 'apollo_flare' : 'fountain_youth';
        const ev = {
          id: `tl_sup_${Date.now()}`,
          eventId,
          playerId: p1.id,
          unitId: hero ? hero.id : 'test_unit',
          unitName: hero ? hero.name : 'Champion Platoon',
          factionId: p1.factionId,
          classId: hero ? hero.classId : 'vanguard',
          badge: eventId === 'excalibur' ? 'LEGENDARY BLADE DISCOVERED' : eventId === 'apollo_flare' ? 'DIVINE INTERVENTION' : 'ANCIENT BLESSING',
          title: eventId === 'excalibur' ? 'Sword in the Stone!' : eventId === 'apollo_flare' ? "Apollo's Solar Flare!" : 'Waters of Renewal!',
          flavor: 'A miraculous omen descends upon your forces in the War Lab!',
          buffSummary: '+3 ATK & Full HP Restored',
          theme: 'theme-excalibur',
          x: hero ? hero.x : 0,
          y: hero ? hero.y : 0,
        };
        this.openSupernaturalModal(ev);
        return;
      }

      if (action === 'cs_general_death') {
        const gen = units.find((u) => u.isGeneral) || hero;
        this.playGeneralDeathCutscene([
          {
            id: `tl_gd_${Date.now()}`,
            unitName: gen ? gen.name : 'Valkyrie Commander',
            factionId: p1.factionId,
            killerName: 'Imperial Praetorian',
            killerFactionId: 'romans',
            x: gen ? gen.x : 0,
            y: gen ? gen.y : 0,
          },
        ], returnToLab);
        return;
      }

      if (action === 'modal_enlist') {
        this.openEnlistModal();
        return;
      }

      if (action === 'modal_general') {
        this.openGeneralModal();
        return;
      }
    },

    handleBoulderDodgeKey(e, isDown) {
      const bd = this.boulderDodgeState;
      if (!bd || !bd.active) return;
      const moveCodes = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
      const k = (e.key || '').toLowerCase();
      if (moveCodes.has(e.code) || k === 'w' || k === 'a' || k === 's' || k === 'd') {
        e.preventDefault();
      }
      if (e.code) bd.keys[e.code] = isDown;
      if (k === 'w') bd.keys['KeyW'] = isDown;
      if (k === 'a') bd.keys['KeyA'] = isDown;
      if (k === 's') bd.keys['KeyS'] = isDown;
      if (k === 'd') bd.keys['KeyD'] = isDown;
      if (isDown && (e.code === 'Space' || e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        if (!bd.started && !bd.finished) {
          this.startBoulderDodgeClimb();
        } else if (bd.finished) {
          this.closeBoulderDodgeModal();
        }
      }
    },

    openBoulderDodge(unitId, enterInfo, onDone) {
      const modal = document.getElementById('boulder-dodge-modal');
      if (!modal) {
        if (onDone) onDone();
        return;
      }
      if (this.boulderDodgeState && this.boulderDodgeState.rafId) {
        cancelAnimationFrame(this.boulderDodgeState.rafId);
      }

      const unit = ENGINE.getUnit(this.state, unitId);
      const player = unit && this.state ? ENGINE.getPlayer(this.state, unit.ownerId) : null;
      const faction =
        (player && ENGINE.getPlayerFactionTheme ? ENGINE.getPlayerFactionTheme(this.state, player) : null) ||
        DATA.FACTIONS[player ? player.factionId : 'denmark'] ||
        DATA.FACTIONS.denmark;
      const info = enterInfo || {};
      const bd = {
        active: true,
        started: false,
        exiting: false,
        exitTimer: 0,
        finished: false,
        won: false,
        unitId,
        unitName: unit ? unit.name : 'Platoon',
        classId: unit ? unit.classId : 'vanguard',
        faction,
        tunnelRangeId: info.tunnelRangeId || null,
        fromSide: info.fromSide === 'B' ? 'B' : 'A',
        entryX: info.entryX !== undefined ? info.entryX : (unit ? unit.x : 0),
        entryY: info.entryY !== undefined ? info.entryY : (unit ? unit.y : 0),
        labTest: Boolean(info.labTest),
        onDone,
        altitude: 0,
        summitDist: 300,
        climbSpeed: 22,
        hearts: 3,
        maxHearts: 3,
        gold: 0,
        invuln: 0,
        shake: 0,
        player: { x: 550, y: 575, r: 22, vx: 0, vy: 0, stride: 0 },
        boulders: [],
        warnings: [],
        coins: [],
        floatingTexts: [],
        particles: [],
        spawnTimer: 0.45,
        fastTimer: 2.3,
        coinTimer: 1.5,
        keys: {},
        lastTick: performance.now(),
        rafId: null,
      };
      this.boulderDodgeState = bd;

      document.getElementById('bd-intro-overlay')?.classList.remove('hidden');
      document.getElementById('bd-end-overlay')?.classList.add('hidden');
      this.syncBoulderDodgeHUD();
      modal.classList.remove('hidden');

      document.querySelectorAll('#boulder-dodge-modal .bd-ctrl').forEach((btn) => {
        const code = btn.dataset.bdKey;
        btn.onpointerdown = (ev) => { ev.preventDefault(); if (this.boulderDodgeState) this.boulderDodgeState.keys[code] = true; };
        btn.onpointerup = () => { if (this.boulderDodgeState) this.boulderDodgeState.keys[code] = false; };
        btn.onpointerleave = () => { if (this.boulderDodgeState) this.boulderDodgeState.keys[code] = false; };
      });

      const startBtn = document.getElementById('btn-bd-start');
      if (startBtn) startBtn.onclick = () => this.startBoulderDodgeClimb();
      const contBtn = document.getElementById('btn-bd-continue');
      if (contBtn) contBtn.onclick = () => this.closeBoulderDodgeModal();

      const tick = (now) => {
        if (!this.boulderDodgeState || !this.boulderDodgeState.active) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - this.boulderDodgeState.lastTick) / 1000));
        this.boulderDodgeState.lastTick = now;
        this.stepBoulderDodge(dt, now);
        this.drawBoulderDodgeArena(now);
        if (this.boulderDodgeState && this.boulderDodgeState.active) {
          this.boulderDodgeState.rafId = requestAnimationFrame(tick);
        }
      };
      bd.rafId = requestAnimationFrame(tick);
    },

    startBoulderDodgeClimb() {
      const bd = this.boulderDodgeState;
      if (!bd || bd.started) return;
      bd.started = true;
      bd.keys = {};
      bd.lastTick = performance.now();
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      document.getElementById('bd-intro-overlay')?.classList.add('hidden');
      this.playSfx('select');
    },

    stepBoulderDodge(dt) {
      const bd = this.boulderDodgeState;
      if (!bd || !bd.started || bd.finished) return;

      const W = 1100, H = 680;
      const WALL_W = 200, TRACK_X = WALL_W, TRACK_W = W - WALL_W * 2; // 700px across 5 wide lanes
      const LANES = 5, LANE_W = TRACK_W / LANES; // 140px per lane
      const laneCenter = (idx) => TRACK_X + LANE_W * (idx + 0.5);
      const p = bd.player;

      const spawnSparks = (x, y, color, count) => {
        for (let i = 0; i < count; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 70 + Math.random() * 250;
          bd.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3 + Math.random() * 4.5, color, life: 0.45 + Math.random() * 0.35 });
        }
      };

      if (bd.exiting) {
        bd.exitTimer += dt;
        p.vx = (W / 2 - p.x) * 4;
        p.x += (W / 2 - p.x) * Math.min(1, dt * 6);
        p.y -= (390 + bd.exitTimer * 460) * dt;
        p.stride = (p.stride || 0) + dt * 16;
        if (Math.random() < 0.85) {
          bd.particles.push({
            x: p.x + (Math.random() - 0.5) * 26,
            y: p.y + 16,
            vx: (Math.random() - 0.5) * 65,
            vy: 60 + Math.random() * 90,
            r: 3 + Math.random() * 3.5,
            color: Math.random() < 0.5 ? '#fde047' : '#34d399',
            life: 0.5,
          });
        }
        for (let i = bd.floatingTexts.length - 1; i >= 0; i--) {
          bd.floatingTexts[i].y -= 36 * dt;
          bd.floatingTexts[i].life -= dt;
          if (bd.floatingTexts[i].life <= 0) bd.floatingTexts.splice(i, 1);
        }
        for (let i = bd.particles.length - 1; i >= 0; i--) {
          bd.particles[i].x += bd.particles[i].vx * dt;
          bd.particles[i].y += bd.particles[i].vy * dt;
          bd.particles[i].life -= dt;
          if (bd.particles[i].life <= 0) bd.particles.splice(i, 1);
        }
        this.syncBoulderDodgeHUD();
        if (p.y < -60) {
          this.finishBoulderDodgeRun(true);
        }
        return;
      }

      const left = bd.keys['ArrowLeft'] || bd.keys['KeyA'];
      const right = bd.keys['ArrowRight'] || bd.keys['KeyD'];
      const up = bd.keys['ArrowUp'] || bd.keys['KeyW'];
      const down = bd.keys['ArrowDown'] || bd.keys['KeyS'];

      const dirX = (right ? 1 : 0) - (left ? 1 : 0);
      const dirY = (down ? 1 : 0) - (up ? 1 : 0);
      p.vx = dirX;
      p.vy = dirY;
      p.x += dirX * 440 * dt;
      p.y += dirY * 330 * dt;
      p.x = Math.max(TRACK_X + p.r + 10, Math.min(TRACK_X + TRACK_W - p.r - 10, p.x));
      const minY = bd.altitude > bd.summitDist - 48 ? 110 : 195;
      p.y = Math.max(minY, Math.min(H - 52, p.y));

      const climbMult = up ? 1.5 : down ? 0.65 : 1.0;
      p.stride = (p.stride || 0) + dt * (up ? 15 : down ? 6.5 : 10.5);

      // Subtle climbing dust puffs beneath the soldier's boots
      if (Math.random() < (up ? 0.45 : 0.16)) {
        bd.particles.push({
          x: p.x + (Math.random() - 0.5) * 18,
          y: p.y + 18,
          vx: -dirX * 35 + (Math.random() - 0.5) * 28,
          vy: 75 + Math.random() * 55,
          r: 2.5 + Math.random() * 3,
          color: up ? 'rgba(253, 224, 71, 0.7)' : 'rgba(148, 163, 184, 0.45)',
          life: 0.32,
        });
      }

      bd.altitude = Math.min(bd.summitDist, bd.altitude + bd.climbSpeed * climbMult * dt);
      if (bd.invuln > 0) bd.invuln = Math.max(0, bd.invuln - dt);
      if (bd.shake > 0) bd.shake = Math.max(0, bd.shake - dt);

      if (bd.altitude < bd.summitDist - 22) {
        bd.spawnTimer -= dt;
        if (bd.spawnTimer <= 0) {
          const prog = Math.min(1, bd.altitude / bd.summitDist);
          const roll = Math.random();
          if (roll < 0.22 && prog > 0.15) {
            const startLane = Math.floor(Math.random() * (LANES - 1));
            bd.warnings.push({
              x: TRACK_X + LANE_W * (startLane + 1),
              width: LANE_W * 1.78,
              timer: 0.95,
              giant: true,
              fast: false,
              vy: 330 + prog * 135,
              r: LANE_W * 0.72,
            });
          } else if (roll < 0.56) {
            const lane = Math.floor(Math.random() * LANES);
            const dir = lane === 0 ? 1 : lane === LANES - 1 ? -1 : (Math.random() < 0.5 ? -1 : 1);
            bd.boulders.push({
              x: laneCenter(lane),
              y: -48,
              r: 30,
              vx: dir * (95 + Math.random() * 60),
              vy: 355 + prog * 160,
              rot: 0,
              vrot: dir * 4.5,
              type: 'crag',
            });
          } else {
            const count = prog > 0.42 && Math.random() < 0.58 ? 2 : 1;
            const used = new Set();
            for (let i = 0; i < count; i++) {
              let lane = Math.floor(Math.random() * LANES);
              while (used.has(lane)) lane = (lane + 1) % LANES;
              used.add(lane);
              bd.boulders.push({
                x: laneCenter(lane) + (Math.random() - 0.5) * 18,
                y: -50 - i * 40,
                r: 32 + Math.random() * 7,
                vx: 0,
                vy: 325 + prog * 175 + Math.random() * 48,
                rot: Math.random() * Math.PI * 2,
                vrot: (Math.random() < 0.5 ? -1 : 1) * 3.8,
                type: 'granite',
              });
            }
          }
          bd.spawnTimer = Math.max(0.45, 0.96 - prog * 0.44);
        }

        bd.fastTimer -= dt;
        if (bd.fastTimer <= 0) {
          const prog = Math.min(1, bd.altitude / bd.summitDist);
          const pLane = Math.max(0, Math.min(LANES - 1, Math.floor((p.x - TRACK_X) / LANE_W)));
          const lane = Math.random() < 0.55 ? pLane : Math.floor(Math.random() * LANES);
          bd.warnings.push({
            x: laneCenter(lane),
            width: LANE_W * 0.78,
            timer: 0.38,
            giant: false,
            fast: true,
            vy: 760 + Math.random() * 130,
            r: 24,
          });
          bd.fastTimer = Math.max(1.8, 3.3 - prog * 1.2) + Math.random() * 0.9;
        }
      }

      bd.coinTimer -= dt;
      if (bd.coinTimer <= 0 && bd.altitude < bd.summitDist - 25) {
        bd.coins.push({ x: laneCenter(Math.floor(Math.random() * LANES)), y: -28, r: 17, vy: 245, bob: Math.random() * Math.PI * 2 });
        bd.coinTimer = 1.8 + Math.random() * 1.1;
      }

      for (let i = bd.warnings.length - 1; i >= 0; i--) {
        const w = bd.warnings[i];
        w.timer -= dt;
        if (w.timer <= 0) {
          bd.boulders.push({ x: w.x, y: -w.r, r: w.r, vx: 0, vy: w.vy, rot: 0, vrot: w.fast ? 9.5 : 2.2, type: w.fast ? 'fast' : 'giant' });
          if (w.giant) bd.shake = 0.24;
          bd.warnings.splice(i, 1);
        }
      }

      for (let i = bd.boulders.length - 1; i >= 0; i--) {
        const b = bd.boulders[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.rot += b.vrot * dt;
        if (b.x - b.r < TRACK_X) { b.x = TRACK_X + b.r; b.vx = Math.abs(b.vx); spawnSparks(b.x - b.r, b.y, '#67e8f9', 6); }
        if (b.x + b.r > TRACK_X + TRACK_W) { b.x = TRACK_X + TRACK_W - b.r; b.vx = -Math.abs(b.vx); spawnSparks(b.x + b.r, b.y, '#67e8f9', 6); }

        // Trailing debris for giant avalanche & fast meteorites
        if (b.type === 'giant' && Math.random() < 0.45) {
          bd.particles.push({
            x: b.x + (Math.random() - 0.5) * b.r * 1.4,
            y: b.y - b.r * 0.6,
            vx: (Math.random() - 0.5) * 40,
            vy: -40 - Math.random() * 60,
            r: 4 + Math.random() * 5,
            color: Math.random() < 0.35 ? 'rgba(251, 146, 60, 0.7)' : 'rgba(120, 113, 108, 0.55)',
            life: 0.4,
          });
        }

        if (Math.hypot(p.x - b.x, p.y - b.y) < p.r + b.r - 8 && bd.invuln <= 0) {
          bd.hearts -= 1;
          bd.invuln = 1.25;
          bd.shake = 0.36;
          this.playSfx('hit');
          spawnSparks(p.x, p.y, '#ef4444', 24);
          bd.boulders.splice(i, 1);
          if (bd.hearts <= 0) {
            this.syncBoulderDodgeHUD();
            this.finishBoulderDodgeRun(false);
            return;
          }
          continue;
        }
        if (b.y - b.r > H + 45) bd.boulders.splice(i, 1);
      }

      for (let i = bd.coins.length - 1; i >= 0; i--) {
        const c = bd.coins[i];
        c.y += c.vy * dt;
        c.bob += dt * 6;
        if (Math.hypot(p.x - c.x, p.y - c.y) < p.r + c.r + 8) {
          bd.gold += 2;
          this.playSfx('gold');
          spawnSparks(c.x, c.y, '#fde047', 18);
          bd.floatingTexts.push({ x: c.x, y: c.y - 14, text: '+2 GOLD!', life: 0.95 });
          bd.coins.splice(i, 1);
          continue;
        }
        if (c.y > H + 35) bd.coins.splice(i, 1);
      }

      for (let i = bd.floatingTexts.length - 1; i >= 0; i--) {
        bd.floatingTexts[i].y -= 44 * dt;
        bd.floatingTexts[i].life -= dt;
        if (bd.floatingTexts[i].life <= 0) bd.floatingTexts.splice(i, 1);
      }
      for (let i = bd.particles.length - 1; i >= 0; i--) {
        bd.particles[i].x += bd.particles[i].vx * dt;
        bd.particles[i].y += bd.particles[i].vy * dt;
        bd.particles[i].life -= dt;
        if (bd.particles[i].life <= 0) bd.particles.splice(i, 1);
      }

      this.syncBoulderDodgeHUD();

      if (bd.altitude >= bd.summitDist && !bd.exiting) {
        bd.exiting = true;
        bd.exitTimer = 0;
        bd.warnings = [];
        for (const b of bd.boulders) spawnSparks(b.x, b.y, '#94a3b8', 14);
        bd.boulders = [];
        bd.floatingTexts.push({ x: W / 2, y: H * 0.42, text: '☀️ SUMMIT ARCHWAY CLEAR! ASCENDING! ☀️', life: 1.6 });
        spawnSparks(p.x, p.y, '#4ade80', 28);
        this.playSfx('god_power');
      }
    },

    finishBoulderDodgeRun(won) {
      const bd = this.boulderDodgeState;
      if (!bd || bd.finished) return;
      bd.finished = true;
      bd.exiting = false;
      bd.won = won;
      bd.keys = {};

      const titleEl = document.getElementById('bd-end-title');
      const descEl = document.getElementById('bd-end-desc');
      if (won) {
        const bonus = bd.hearts === bd.maxHearts ? 3 : 0;
        const totalGold = bd.gold + bonus;
        if (!bd.labTest && this.state && bd.unitId) {
          const u = ENGINE.getUnit(this.state, bd.unitId);
          const pl = u ? ENGINE.getPlayer(this.state, u.ownerId) : null;
          if (pl && totalGold > 0) {
            pl.gold += totalGold;
            pl.goldEarned = (pl.goldEarned || 0) + totalGold;
          }
          const farSide = bd.fromSide === 'A' ? 'B' : 'A';
          ENGINE.completeCaveDungeon(this.state, bd.unitId, {
            tunnelRangeId: bd.tunnelRangeId,
            outcome: 'exit',
            exitSide: farSide,
            finalHp: u ? u.hp : undefined,
          });
        }
        if (titleEl) titleEl.textContent = '🏔️ Summit Gate Reached!';
        if (descEl) descEl.innerHTML = `${this.escapeHtml(bd.unitName)} cleared the <strong>300m</strong> pass with <strong>${bd.hearts}/${bd.maxHearts} hearts</strong> and earned <strong>+${totalGold} Gold</strong>${bonus ? ' (includes +3g Unscathed Bonus!)' : ''}! Will emerge on the far side next turn.`;
        this.playSfx('victory');
      } else {
        if (!bd.labTest && this.state && bd.unitId && ENGINE.abortCavePassage) {
          ENGINE.abortCavePassage(this.state, bd.unitId, bd.entryX, bd.entryY);
        }
        if (titleEl) titleEl.textContent = '💥 Knocked Back Outside!';
        if (descEl) descEl.innerHTML = `${this.escapeHtml(bd.unitName)} reached <strong>${Math.floor(bd.altitude)}m / 300m</strong> and returned outside the cave entrance with <strong>no HP lost</strong>.`;
        this.playSfx('error');
      }
      document.getElementById('bd-end-overlay')?.classList.remove('hidden');
    },

    closeBoulderDodgeModal() {
      const bd = this.boulderDodgeState;
      if (!bd) return;
      if (bd.rafId) cancelAnimationFrame(bd.rafId);
      const onDone = bd.onDone;
      const won = bd.won;
      const unitId = bd.unitId;
      this.boulderDodgeState = null;
      document.getElementById('boulder-dodge-modal')?.classList.add('hidden');
      if (this.ui.activeWorldId && this.ui.activeWorldId !== 'overworld') {
        this.ui.activeWorldId = 'overworld';
        this.updateUnderworldBanner();
      }
      if (!won && unitId && this.state) {
        const u = ENGINE.getUnit(this.state, unitId);
        if (u && u.hp > 0) {
          this.renderer.centerOnTile(u.x, u.y, true);
          this.selectUnit(u);
        }
      }
      this.updateAllHUD();
      if (onDone) onDone();
    },

    syncBoulderDodgeHUD() {
      const bd = this.boulderDodgeState;
      if (!bd) return;
      const hEl = document.getElementById('bd-hearts');
      const aEl = document.getElementById('bd-alt');
      const gEl = document.getElementById('bd-gold');
      const pEl = document.getElementById('bd-progress-fill');
      if (hEl) hEl.textContent = '❤️'.repeat(Math.max(0, bd.hearts)) + '🖤'.repeat(Math.max(0, bd.maxHearts - bd.hearts));
      if (aEl) aEl.textContent = `🏔️ ${Math.floor(bd.altitude)}m / ${bd.summitDist}m`;
      if (gEl) gEl.textContent = `🪙 +${bd.gold}g`;
      if (pEl) pEl.style.width = `${Math.min(100, (bd.altitude / bd.summitDist) * 100)}%`;
    },

    drawBoulderDodgeArena(now) {
      const bd = this.boulderDodgeState;
      if (!bd) return;
      const t = now * 0.001;

      // Crystal Aquifer painted tiles (reused seamlessly from our Cave Dungeon tileset!)
      const spFloor = [
        this.getCaveTileSprite('floor_1'),
        this.getCaveTileSprite('floor_2'),
        this.getCaveTileSprite('floor_3'),
      ];
      const spWater = [
        this.getCaveTileSprite('water_1'),
        this.getCaveTileSprite('water_2'),
      ];
      const spWallTop = this.getCaveTileSprite('wall_top');
      const spWallSouth = this.getCaveTileSprite('wall_south');
      const spCrystalCyan = this.getCaveTileSprite('crystal_cyan');
      const spCrystalAmber = this.getCaveTileSprite('crystal_amber');
      const spExitArch = this.getCaveTileSprite(bd.fromSide === 'A' ? 'exit_b' : 'exit_a');

      // 1. Crystal Aquifer themed Cave-Collapse Intro Banner
      const introOv = document.getElementById('bd-intro-overlay');
      const cArt = document.getElementById('bd-collapse-canvas');
      if (introOv && !introOv.classList.contains('hidden') && cArt) {
        const actx = cArt.getContext('2d');
        const cw = cArt.width, ch = cArt.height;
        actx.save();
        actx.translate(Math.sin(t * 34) * 2.2, Math.cos(t * 40) * 1.6);
        const grad = actx.createLinearGradient(0, 0, 0, ch);
        grad.addColorStop(0, '#050814');
        grad.addColorStop(0.55, '#0f1c2e');
        grad.addColorStop(1, '#123846');
        actx.fillStyle = grad;
        actx.fillRect(-6, -6, cw + 12, ch + 12);

        // Basalt cavern walls framing the collapsing tunnel
        actx.fillStyle = '#0c111d';
        actx.beginPath();
        actx.moveTo(0, 0); actx.lineTo(195, 0); actx.lineTo(132, 90); actx.lineTo(75, ch); actx.lineTo(0, ch);
        actx.closePath(); actx.fill();
        actx.beginPath();
        actx.moveTo(cw, 0); actx.lineTo(cw - 195, 0); actx.lineTo(cw - 132, 90); actx.lineTo(cw - 75, ch); actx.lineTo(cw, ch);
        actx.closePath(); actx.fill();

        // Glowing turquoise & amber crystal fissures
        actx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
        actx.lineWidth = 2.4;
        actx.beginPath();
        actx.moveTo(82, 16); actx.lineTo(118, 56); actx.lineTo(94, 102);
        actx.moveTo(cw - 82, 16); actx.lineTo(cw - 118, 56); actx.lineTo(cw - 94, 102);
        actx.stroke();

        // Falling faceted basalt boulders
        for (let i = 0; i < 10; i++) {
          const rx = 165 + ((i * 73) % (cw - 330));
          const ry = ((i * 33 + t * (105 + i * 24)) % (ch + 32)) - 16;
          const rr = 7 + (i % 3) * 4;
          actx.fillStyle = i % 3 === 0 ? '#9a3412' : '#475569';
          actx.strokeStyle = i % 3 === 0 ? '#fde047' : '#94a3b8';
          actx.lineWidth = 1.4;
          actx.beginPath();
          for (let k = 0; k < 7; k++) {
            const a = (k / 7) * Math.PI * 2 + t * 2 + i;
            const d = rr * (0.82 + ((k * 5) % 3) * 0.12);
            if (k === 0) actx.moveTo(rx + Math.cos(a) * d, ry + Math.sin(a) * d);
            else actx.lineTo(rx + Math.cos(a) * d, ry + Math.sin(a) * d);
          }
          actx.closePath(); actx.fill(); actx.stroke();
        }
        actx.restore();
      }

      // 2. Main Near-Fullscreen Crystal Aquifer Avalanche Pass Canvas (Logical 1100 x 680 @ up to 2x DPR)
      const canvas = document.getElementById('bd-canvas');
      if (!canvas) return;
      const W = 1100, H = 680;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(W * dpr);
      const targetH = Math.round(H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);

      const WALL_W = 200, WATER_W = 76, CLIFF_W = WALL_W - WATER_W;
      const TRACK_X = WALL_W, TRACK_W = W - WALL_W * 2; // 700px
      const LANES = 5, LANE_W = TRACK_W / LANES; // 140px
      const tilePx = LANE_W; // 140px tiles align 1:1 with the 5 wide lanes!

      if (bd.shake > 0) {
        const mag = bd.shake * 26;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      // Deep dark basalt abyss backdrop
      ctx.fillStyle = '#050811';
      ctx.fillRect(0, 0, W, H);

      // Continuous world scroll distance in pixels
      const worldDistPx = bd.altitude * 22 + (bd.exiting ? bd.exitTimer * 440 : 0);
      const startRow = Math.floor(-worldDistPx / tilePx) - 1;
      const numRows = Math.ceil(H / tilePx) + 3;
      const subOffY = ((worldDistPx % tilePx) + tilePx) % tilePx;

      // ==================== LAYER 1: SCROLLING WET BASALT FLAGSTONE CAUSEWAY (5 WIDE LANES) ====================
      for (let r = -1; r < numRows; r++) {
        const worldRow = r - Math.floor(worldDistPx / tilePx);
        const ty = r * tilePx + subOffY - tilePx;
        for (let col = 0; col < LANES; col++) {
          const tx = TRACK_X + col * tilePx;
          const h = Math.abs(((col * 73856093) ^ (worldRow * 19349663)) | 0);
          const fImg = spFloor[h % 3] || spFloor[0];
          if (fImg) {
            ctx.drawImage(fImg, tx - 0.5, ty - 0.5, tilePx + 1, tilePx + 1);
          } else {
            ctx.fillStyle = (col + worldRow) % 2 === 0 ? '#272c38' : '#222733';
            ctx.fillRect(tx, ty, tilePx, tilePx);
          }
        }
      }

      // Subtle dark stone lane guides & side-curb ambient occlusion shadows
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
      ctx.lineWidth = 2;
      ctx.setLineDash([14, 18]);
      for (let i = 1; i < LANES; i++) {
        const lx = TRACK_X + i * LANE_W;
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, H);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      const leftAO = ctx.createLinearGradient(TRACK_X, 0, TRACK_X + 34, 0);
      leftAO.addColorStop(0, 'rgba(3, 6, 15, 0.55)');
      leftAO.addColorStop(1, 'rgba(3, 6, 15, 0)');
      ctx.fillStyle = leftAO;
      ctx.fillRect(TRACK_X, 0, 34, H);

      const rightAO = ctx.createLinearGradient(TRACK_X + TRACK_W - 34, 0, TRACK_X + TRACK_W, 0);
      rightAO.addColorStop(0, 'rgba(3, 6, 15, 0)');
      rightAO.addColorStop(1, 'rgba(3, 6, 15, 0.55)');
      ctx.fillStyle = rightAO;
      ctx.fillRect(TRACK_X + TRACK_W - 34, 0, 34, H);

      // ==================== LAYER 2: RUSHING TURQUOISE AQUIFER STREAMS & BASALT CLIFF WALLS ====================
      const waterScrollY = ((worldDistPx * 1.18) % tilePx + tilePx) % tilePx;
      const waterBaseRow = Math.floor((worldDistPx * 1.18) / tilePx);
      const cliffBaseRow = Math.floor(worldDistPx / tilePx);
      for (let r = -1; r < numRows; r++) {
        const wy = r * tilePx + waterScrollY - tilePx;
        const wRow = r - waterBaseRow;
        const wImgL = spWater[(wRow & 1)] || spWater[0];
        const wImgR = spWater[((wRow + 1) & 1)] || spWater[0];
        // Left & Right glowing turquoise aquifer channels flanking the stone pass
        if (wImgL) ctx.drawImage(wImgL, CLIFF_W - 1, wy - 0.5, WATER_W + 2, tilePx + 1);
        else { ctx.fillStyle = '#0e7490'; ctx.fillRect(CLIFF_W, wy, WATER_W, tilePx); }
        if (wImgR) ctx.drawImage(wImgR, TRACK_X + TRACK_W - 1, wy - 0.5, WATER_W + 2, tilePx + 1);
        else { ctx.fillStyle = '#0e7490'; ctx.fillRect(TRACK_X + TRACK_W, wy, WATER_W, tilePx); }

        // Outer basalt cliff walls (world-locked so tiles scroll smoothly without strobing)
        const cy = r * tilePx + subOffY - tilePx;
        const cRow = r - cliffBaseRow;
        const wallImg = spWallTop || spWallSouth;
        if (wallImg) {
          ctx.drawImage(wallImg, 0, cy - 0.5, CLIFF_W + 2, tilePx + 1);
          ctx.drawImage(wallImg, W - CLIFF_W - 2, cy - 0.5, CLIFF_W + 2, tilePx + 1);
        } else {
          ctx.fillStyle = '#1b2029';
          ctx.fillRect(0, cy, CLIFF_W, tilePx);
          ctx.fillRect(W - CLIFF_W, cy, CLIFF_W, tilePx);
        }
        // Subtle recessed cliff rim edge where basalt rock overhangs the rushing aquifer water
        ctx.fillStyle = (cRow & 1) ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.08)';
        ctx.fillRect(CLIFF_W - 4, cy, 4, tilePx + 1);
        ctx.fillRect(W - CLIFF_W, cy, 4, tilePx + 1);
        ctx.fillStyle = 'rgba(2, 6, 15, 0.45)';
        ctx.fillRect(CLIFF_W, cy, 7, tilePx + 1);
        ctx.fillRect(W - CLIFF_W - 7, cy, 7, tilePx + 1);
      }

      // Animated turquoise aquifer shimmer + rushing rapids foam lines
      const waterWave = 0.08 + Math.sin(t * 3.0) * 0.05;
      ctx.fillStyle = `rgba(103, 232, 249, ${waterWave.toFixed(3)})`;
      ctx.fillRect(CLIFF_W, 0, WATER_W, H);
      ctx.fillRect(TRACK_X + TRACK_W, 0, WATER_W, H);

      ctx.strokeStyle = 'rgba(207, 250, 254, 0.28)';
      ctx.lineWidth = 2;
      for (let s = 0; s < 10; s++) {
        const sy = ((s * 92 + worldDistPx * 1.45) % (H + 90)) - 45;
        const oxL = CLIFF_W + 16 + ((s * 23) % (WATER_W - 32));
        const oxR = TRACK_X + TRACK_W + 16 + ((s * 31) % (WATER_W - 32));
        ctx.beginPath();
        ctx.moveTo(oxL, sy); ctx.lineTo(oxL, sy + 26);
        ctx.moveTo(oxR, sy + 30); ctx.lineTo(oxR, sy + 56);
        ctx.stroke();
      }

      // Beveled carved stone curbs separating the 5-lane causeway from the glowing water
      const drawCurb = (cx) => {
        ctx.fillStyle = '#334155';
        ctx.fillRect(cx - 5, 0, 10, H);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(cx - 3, 0, 3, H);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx + 2, 0, 3, H);
      };
      drawCurb(TRACK_X);
      drawCurb(TRACK_X + TRACK_W);

      // Scrolling glowing crystals & flickering wall torches along both cliff walls!
      const propSpacing = 175;
      const propCount = Math.ceil(H / propSpacing) + 2;
      const basePropIdx = Math.floor(worldDistPx / propSpacing);
      for (let i = -1; i < propCount; i++) {
        const idx = basePropIdx - i;
        const py = ((worldDistPx % propSpacing) + i * propSpacing) - 40;
        for (const side of [0, 1]) {
          const h = Math.abs(((idx * 374761393) ^ (side * 668265263)) | 0);
          const cx = side === 0 ? CLIFF_W * 0.56 : W - CLIFF_W * 0.56;
          if (h % 3 === 0) {
            // Flickering iron wall torch sconce casting warm golden glow across the water onto the pass
            const tf = 0.9 + Math.sin(t * 14 + idx * 2.1 + side) * 0.12;
            const tg = ctx.createRadialGradient(cx, py, 4, cx, py, 145 * tf);
            tg.addColorStop(0, 'rgba(251, 146, 60, 0.34)');
            tg.addColorStop(0.5, 'rgba(251, 191, 36, 0.12)');
            tg.addColorStop(1, 'rgba(251, 191, 36, 0)');
            ctx.fillStyle = tg;
            ctx.beginPath(); ctx.arc(cx, py, 145 * tf, 0, Math.PI * 2); ctx.fill();

            ctx.fillStyle = '#292524';
            ctx.fillRect(cx - 5, py - 2, 10, 9);
            ctx.fillStyle = '#f97316';
            ctx.beginPath(); ctx.arc(cx, py - 6, 7.5 * tf, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#fef08a';
            ctx.beginPath(); ctx.arc(cx, py - 7, 3.8 * tf, 0, Math.PI * 2); ctx.fill();
          } else {
            // Glowing cyan or amber crystal cluster embedded in cliff rock (clean alpha transparency!)
            const isAmber = h % 3 === 1;
            const sp = isAmber ? spCrystalAmber : spCrystalCyan;
            const cg = ctx.createRadialGradient(cx, py, 4, cx, py, 95);
            cg.addColorStop(0, isAmber ? 'rgba(251, 191, 36, 0.30)' : 'rgba(34, 211, 238, 0.36)');
            cg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = cg;
            ctx.beginPath(); ctx.arc(cx, py, 95, 0, Math.PI * 2); ctx.fill();
            if (sp) {
              const crSz = 68;
              ctx.drawImage(sp, cx - crSz * 0.5, py - crSz * 0.5, crSz, crSz);
            }
          }
        }
      }

      // ==================== LAYER 3: PAINTED SUNLIT SUMMIT ARCHWAY & GOD-RAYS ====================
      if (bd.altitude > bd.summitDist - 58) {
        const distLeft = Math.max(0, bd.summitDist - bd.altitude);
        const gateY = 108 - distLeft * 5.2 + (bd.exiting ? bd.exitTimer * 195 : 0);
        if (gateY > -60) {
          // Volumetric sunlight pouring down onto the wet basalt flagstones!
          const rayGrad = ctx.createLinearGradient(0, Math.max(0, gateY - 40), 0, Math.min(H, gateY + 260));
          rayGrad.addColorStop(0, 'rgba(254, 240, 138, 0.52)');
          rayGrad.addColorStop(0.45, 'rgba(74, 222, 128, 0.24)');
          rayGrad.addColorStop(1, 'rgba(74, 222, 128, 0)');
          ctx.fillStyle = rayGrad;
          ctx.beginPath();
          ctx.moveTo(W / 2 - 140, Math.max(0, gateY - 20));
          ctx.lineTo(W / 2 + 140, Math.max(0, gateY - 20));
          ctx.lineTo(TRACK_X + TRACK_W - 20, Math.min(H, gateY + 260));
          ctx.lineTo(TRACK_X + 20, Math.min(H, gateY + 260));
          ctx.closePath();
          ctx.fill();

          if (spExitArch) {
            ctx.save();
            ctx.drawImage(spExitArch, W / 2 - 110, gateY - 90, 220, 140);
            ctx.restore();
          }

          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 3.5;
          ctx.strokeRect(TRACK_X + 12, gateY - 24, TRACK_W - 24, 52);
          ctx.fillStyle = '#fef08a';
          ctx.strokeStyle = '#050811';
          ctx.lineWidth = 4;
          ctx.font = '900 18px Inter, sans-serif';
          ctx.textAlign = 'center';
          const bannerTxt = bd.exiting ? '🏆 ESCAPING TO THE OVERWORLD! 🏆' : '☀️ SUMMIT ARCHWAY — KEEP CLIMBING! ☀️';
          ctx.strokeText(bannerTxt, W / 2, gateY + 9);
          ctx.fillText(bannerTxt, W / 2, gateY + 9);
        }
      }

      // ==================== LAYER 4: FULL-HEIGHT PULSING LANE WARNING BEAMS ====================
      for (const w of bd.warnings) {
        const flash = Math.sin(w.timer * 34) > 0;
        const beamGrad = ctx.createLinearGradient(0, 0, 0, H);
        if (w.fast) {
          beamGrad.addColorStop(0, flash ? 'rgba(251, 146, 60, 0.45)' : 'rgba(239, 68, 68, 0.22)');
          beamGrad.addColorStop(0.55, flash ? 'rgba(249, 115, 22, 0.16)' : 'rgba(239, 68, 68, 0.08)');
          beamGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        } else {
          beamGrad.addColorStop(0, flash ? 'rgba(239, 68, 68, 0.42)' : 'rgba(245, 158, 11, 0.22)');
          beamGrad.addColorStop(0.65, flash ? 'rgba(239, 68, 68, 0.15)' : 'rgba(245, 158, 11, 0.07)');
          beamGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        }
        ctx.fillStyle = beamGrad;
        ctx.fillRect(w.x - w.width / 2, 0, w.width, H);

        ctx.strokeStyle = w.fast ? 'rgba(253, 224, 71, 0.72)' : 'rgba(248, 113, 113, 0.75)';
        ctx.lineWidth = 2;
        ctx.strokeRect(w.x - w.width / 2 + 2, 2, w.width - 4, 58);
        ctx.fillStyle = '#fef08a';
        ctx.font = '900 17px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(w.fast ? '🔥 FAST!' : '⚠️ AVALANCHE! ⚠️', w.x, 38);
      }

      // ==================== LAYER 5: FACETED 3D GLOWING GOLD NUGGETS ====================
      for (const c of bd.coins) {
        const pulse = 1 + Math.sin(c.bob) * 0.11;
        ctx.save();
        ctx.translate(c.x, c.y);

        // Soft golden floor aura
        const ng = ctx.createRadialGradient(0, 0, 3, 0, 0, c.r * 2.4);
        ng.addColorStop(0, 'rgba(250, 204, 21, 0.42)');
        ng.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = ng;
        ctx.beginPath(); ctx.arc(0, 0, c.r * 2.4, 0, Math.PI * 2); ctx.fill();

        // Ground shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.beginPath(); ctx.ellipse(0, c.r * 0.85, c.r * 0.9, c.r * 0.36, 0, 0, Math.PI * 2); ctx.fill();

        ctx.scale(pulse, pulse);
        const nGrad = ctx.createLinearGradient(-c.r, -c.r, c.r, c.r);
        nGrad.addColorStop(0, '#fef9c3');
        nGrad.addColorStop(0.45, '#facc15');
        nGrad.addColorStop(1, '#b45309');
        ctx.fillStyle = nGrad;
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-14, -5); ctx.lineTo(-4, -15); ctx.lineTo(11, -11); ctx.lineTo(15, 4); ctx.lineTo(3, 14); ctx.lineTo(-12, 8);
        ctx.closePath(); ctx.fill(); ctx.stroke();

        // Inner highlight facet
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.beginPath();
        ctx.moveTo(-4, -13); ctx.lineTo(8, -9); ctx.lineTo(1, -1); ctx.lineTo(-9, -4);
        ctx.closePath(); ctx.fill();

        ctx.fillStyle = '#fef08a';
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 3;
        ctx.font = '900 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeText('GOLD +2g', 0, -21);
        ctx.fillText('GOLD +2g', 0, -21);
        ctx.restore();
      }

      // ==================== LAYER 6: 3D-SHADED FACETED VOLCANIC & GRANITE BOULDERS ====================
      for (const b of bd.boulders) {
        ctx.save();
        ctx.translate(b.x, b.y);

        // Grounded drop shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
        ctx.beginPath();
        ctx.ellipse(6, b.r * 0.72, b.r * 0.96, b.r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();

        // Blazing comet trail for Fast Meteorites
        if (b.type === 'fast') {
          const streak = ctx.createLinearGradient(0, -b.r * 5.8, 0, b.r);
          streak.addColorStop(0, 'rgba(239, 68, 68, 0)');
          streak.addColorStop(0.45, 'rgba(249, 115, 22, 0.48)');
          streak.addColorStop(1, 'rgba(254, 240, 138, 0.92)');
          ctx.fillStyle = streak;
          ctx.beginPath();
          ctx.moveTo(-b.r * 0.92, 0); ctx.lineTo(0, -b.r * 5.8); ctx.lineTo(b.r * 0.92, 0);
          ctx.closePath(); ctx.fill();
        }

        ctx.rotate(b.rot);
        const bGrad = ctx.createRadialGradient(-b.r * 0.32, -b.r * 0.34, b.r * 0.12, 0, 0, b.r * 1.12);
        if (b.type === 'fast') {
          bGrad.addColorStop(0, '#fef9c3');
          bGrad.addColorStop(0.42, '#f97316');
          bGrad.addColorStop(1, '#7c2d12');
        } else if (b.type === 'giant') {
          bGrad.addColorStop(0, '#78716c');
          bGrad.addColorStop(0.55, '#44403c');
          bGrad.addColorStop(1, '#1c1917');
        } else if (b.type === 'crag') {
          bGrad.addColorStop(0, '#94a3b8');
          bGrad.addColorStop(0.55, '#475569');
          bGrad.addColorStop(1, '#1e293b');
        } else {
          bGrad.addColorStop(0, '#9ca3af');
          bGrad.addColorStop(0.58, '#4b5563');
          bGrad.addColorStop(1, '#1f2937');
        }

        ctx.fillStyle = bGrad;
        ctx.strokeStyle = b.type === 'fast' ? '#fef08a' : b.type === 'giant' ? '#fb923c' : b.type === 'crag' ? '#67e8f9' : '#cbd5e1';
        ctx.lineWidth = b.type === 'fast' ? 3 : 2.2;
        ctx.beginPath();
        const verts = [];
        for (let k = 0; k < 9; k++) {
          const ang = (k / 9) * Math.PI * 2;
          const jag = 0.84 + ((k * 7) % 3) * 0.09;
          const rx = Math.cos(ang) * b.r * jag;
          const ry = Math.sin(ang) * b.r * jag;
          verts.push([rx, ry]);
          if (k === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();

        // Low-poly chiseled rock facet lines & glowing fissures
        ctx.strokeStyle = b.type === 'giant'
          ? 'rgba(249, 115, 22, 0.72)'
          : b.type === 'crag'
            ? 'rgba(103, 232, 249, 0.65)'
            : 'rgba(15, 23, 42, 0.42)';
        ctx.lineWidth = b.type === 'giant' ? 2.6 : 1.6;
        ctx.beginPath();
        ctx.moveTo(verts[0][0] * 0.8, verts[0][1] * 0.8);
        ctx.lineTo(0, 0);
        ctx.lineTo(verts[3][0] * 0.85, verts[3][1] * 0.85);
        ctx.moveTo(0, 0);
        ctx.lineTo(verts[6][0] * 0.82, verts[6][1] * 0.82);
        ctx.stroke();

        // Specular rock highlight plane
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(verts[5][0] * 0.75, verts[5][1] * 0.75);
        ctx.lineTo(verts[7][0] * 0.75, verts[7][1] * 0.75);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
      }

      // ==================== LAYER 7: REAL 3D FACTION SOLDIER UNIT SPRITE ====================
      const p = bd.player;
      const blink = !bd.exiting && bd.invuln > 0 && Math.floor(bd.invuln * 16) % 2 === 0;
      if (!blink) {
        const unitRenderer = canvas._bdRenderer || (canvas._bdRenderer = new RENDERER.BoardRenderer(canvas));
        unitRenderer.time = t;
        const bobY = Math.sin(p.stride || 0) * 3.5;
        const lean = (p.vx || 0) * 0.10;
        const exitScale = bd.exiting ? 1 + Math.min(0.32, bd.exitTimer * 0.35) : 1;
        const spriteScale = 1.32 * exitScale;
        const fac = bd.faction || DATA.FACTIONS.denmark;

        ctx.save();
        ctx.translate(p.x, p.y);

        // Warm torchlight aura around the climbing soldier
        const pTorch = ctx.createRadialGradient(0, 0, 12, 0, 0, 135);
        pTorch.addColorStop(0, 'rgba(251, 191, 36, 0.20)');
        pTorch.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.fillStyle = pTorch;
        ctx.beginPath(); ctx.arc(0, 0, 135, 0, Math.PI * 2); ctx.fill();

        // Ground shadow + golden command ring
        ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
        ctx.beginPath();
        ctx.ellipse(0, 16, 26 * exitScale, 12 * exitScale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.90)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 14, 29 * exitScale, 14 * exitScale, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle dodge banking tilt & running stride bob
        ctx.translate(0, 10 + bobY);
        ctx.rotate(lean);
        unitRenderer.zoom = spriteScale;
        if (bd.classId === 'vanguard') unitRenderer.drawVanguard3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'elite_vanguard') unitRenderer.drawEliteVanguard3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'shieldwall') unitRenderer.drawShieldwall3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'marksmen') unitRenderer.drawMarksmen3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'outriders') unitRenderer.drawOutrider3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'shadow_corps') unitRenderer.drawShadowCorps3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'siege') unitRenderer.drawSiege3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'medics') unitRenderer.drawMedic3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'wayfarers') unitRenderer.drawWayfarer3D(ctx, 0, 0, spriteScale, fac);
        else if (bd.classId === 'general') unitRenderer.drawGeneral3D(ctx, 0, 0, spriteScale, fac);
        else unitRenderer.drawVanguard3D(ctx, 0, 0, spriteScale, fac);

        ctx.restore();
      }

      // ==================== LAYER 8: SPARK PARTICLES & FLOATING CALLOUTS ====================
      for (const pt of bd.particles) {
        ctx.fillStyle = pt.color;
        ctx.globalAlpha = Math.max(0, Math.min(1, pt.life * 2.1));
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;

      for (const ft of bd.floatingTexts) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, ft.life * 1.4);
        ctx.font = '900 18px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fde047';
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 4;
        ctx.strokeText(ft.text, ft.x, ft.y);
        ctx.fillText(ft.text, ft.x, ft.y);
        ctx.restore();
      }

      ctx.restore();
    },

    dismissPromoteGeneralNotice() {
      const el = document.getElementById('promote-general-notice');
      if (!el || el.classList.contains('hidden')) return;
      clearTimeout(this._pgnTimer1);
      clearTimeout(this._pgnTimer2);
      const card = el.querySelector('.pgn-card');
      if (card) card.classList.remove('show');
      this._pgnTimer2 = setTimeout(() => {
        el.classList.add('hidden');
      }, 180);
    },

    showPromoteGeneralNotice(playerId) {
      const el = document.getElementById('promote-general-notice');
      if (!el || !this.state) return;

      const p = ENGINE.getPlayer(this.state, playerId);
      const f = p ? DATA.FACTIONS[p.factionId] : null;
      if (!f) return;

      const artImg = document.getElementById('pgn-art');
      const tagEl = document.getElementById('pgn-faction-tag');
      const fillEl = document.getElementById('pgn-timer-fill');
      const card = el.querySelector('.pgn-card');

      if (card) {
        card.style.maxWidth = '960px';
        card.style.padding = '36px 42px';
        card.style.gap = '32px';
      }
      if (artImg) {
        artImg.src = this.getFactionArtPath(f.id);
        if (artImg.parentElement) {
          artImg.parentElement.style.width = '220px';
          artImg.parentElement.style.height = '260px';
        }
      }
      if (tagEl) tagEl.textContent = `${f.emblem} ${f.name.toUpperCase()} GENERAL AVAILABLE`;
      if (fillEl) {
        fillEl.style.transition = 'none';
        fillEl.style.width = '100%';
        void fillEl.offsetHeight;
      }

      clearTimeout(this._pgnTimer1);
      clearTimeout(this._pgnTimer2);

      el.onclick = () => this.dismissPromoteGeneralNotice();
      el.classList.remove('hidden');
      requestAnimationFrame(() => {
        if (card) card.classList.add('show');
        if (fillEl) {
          fillEl.style.transition = 'width 3000ms linear';
          fillEl.style.width = '0%';
        }
      });

      this.playSfx('select');

      this._pgnTimer1 = setTimeout(() => {
        this.dismissPromoteGeneralNotice();
      }, 3000);
    },

    escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    },
  };

  root.RoC.APP = App;
  window.addEventListener('DOMContentLoaded', () => { window._rocApp = App; App.init(); });
})(window);
