(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../engine/data.js'), require('../engine/mapGen.js'), require('../engine/gameEngine.js'));
  } else {
    root.RoC = root.RoC || {};
    root.RoC.RENDERER = factory(root.RoC.DATA, root.RoC.MAP, root.RoC.ENGINE);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA, MAP, ENGINE) {
  const { tileKey } = MAP;

  function shadeHex(hex, percent) {
    if (!hex || hex[0] !== '#' || hex.length !== 7) return hex || '#888888';
    const num = parseInt(hex.slice(1), 16);
    const r = Math.max(0, Math.min(255, ((num >> 16) & 255) + percent));
    const g = Math.max(0, Math.min(255, ((num >> 8) & 255) + percent));
    const b = Math.max(0, Math.min(255, (num & 255) + percent));
    return `rgb(${r},${g},${b})`;
  }

  class BoardRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      // Polytopia-style 2:1 isometric diamond dimensions (in logical world px at zoom=1)
      this.tileW = 92;
      this.tileH = 46;
      this.slabH = 14;
      this.camX = 0;
      this.camY = 0;
      this.targetCamX = null;
      this.targetCamY = null;
      this.zoom = 1.0;
      this.time = 0;
      this.animations = [];
      this.seenEventId = 0;
      this.shakeTime = 0;
      this.mistSprites = this.buildMistSprites();
    }

    makeRadialSprite(size, stops) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      const r = size * 0.5;
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      for (const [offset, color] of stops) grad.addColorStop(offset, color);
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
      return c;
    }

    buildMistSprites() {
      return {
        // Silky, low-contrast matte cloud-bank base (gentle on the eyes, never harsh black)
        fogBaseDark: this.makeRadialSprite(160, [
          [0.0, 'rgba(64, 83, 108, 0.90)'],
          [0.42, 'rgba(60, 78, 102, 0.72)'],
          [0.72, 'rgba(56, 73, 96, 0.30)'],
          [1.0, 'rgba(52, 68, 90, 0.0)'],
        ]),
        fogBaseLight: this.makeRadialSprite(160, [
          [0.0, 'rgba(224, 232, 242, 0.92)'],
          [0.45, 'rgba(218, 227, 238, 0.74)'],
          [0.74, 'rgba(212, 222, 235, 0.30)'],
          [1.0, 'rgba(212, 222, 235, 0.0)'],
        ]),
        // Very subtle, wide sunlit cloud sheen (<= 0.075 alpha so zero noisy spots!)
        cloudBillowDark: this.makeRadialSprite(160, [
          [0.0, 'rgba(190, 210, 232, 0.075)'],
          [0.50, 'rgba(160, 184, 210, 0.04)'],
          [1.0, 'rgba(130, 156, 186, 0.0)'],
        ]),
        cloudBillowLight: this.makeRadialSprite(160, [
          [0.0, 'rgba(255, 255, 255, 0.28)'],
          [0.55, 'rgba(248, 252, 255, 0.12)'],
          [1.0, 'rgba(240, 246, 252, 0.0)'],
        ]),
        // Gentle cool-mist shroud for explored-but-out-of-sight areas
        shroudVeil: this.makeRadialSprite(160, [
          [0.0, 'rgba(38, 52, 72, 0.22)'],
          [0.55, 'rgba(38, 52, 72, 0.11)'],
          [1.0, 'rgba(38, 52, 72, 0.0)'],
        ]),
        // Soft atmospheric violet haze over Darklands
        darklandsMist: this.makeRadialSprite(160, [
          [0.0, 'rgba(88, 56, 146, 0.24)'],
          [0.55, 'rgba(58, 34, 102, 0.11)'],
          [1.0, 'rgba(36, 20, 68, 0.0)'],
        ]),
      };
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(300, Math.floor(rect.height));
      if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
        this.canvas.width = Math.floor(w * dpr);
        this.canvas.height = Math.floor(h * dpr);
      }
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.width = w;
      this.height = h;
    }

    tileToWorldCenter(tx, ty) {
      return {
        x: (tx - ty) * (this.tileW * 0.5),
        y: (tx + ty) * (this.tileH * 0.5),
      };
    }

    centerOnTile(tx, ty, smooth) {
      const p = this.tileToWorldCenter(tx, ty);
      if (smooth) {
        this.targetCamX = p.x;
        this.targetCamY = p.y;
      } else {
        this.camX = p.x;
        this.camY = p.y;
        this.targetCamX = null;
        this.targetCamY = null;
      }
    }

    cancelSmoothPan() {
      this.targetCamX = null;
      this.targetCamY = null;
    }

    tileToScreenCenter(tx, ty) {
      const w = this.tileToWorldCenter(tx, ty);
      return {
        x: (w.x - this.camX) * this.zoom + this.width * 0.5,
        y: (w.y - this.camY) * this.zoom + this.height * 0.5,
      };
    }

    screenToTile(sx, sy) {
      const wx = (sx - this.width * 0.5) / this.zoom + this.camX;
      const wy = (sy - this.height * 0.5) / this.zoom + this.camY;
      const halfW = this.tileW * 0.5;
      const halfH = this.tileH * 0.5;
      // Add 0.5 because tileToWorldCenter maps (tx, ty) to the diamond center
      const fx = (wx / halfW + wy / halfH) * 0.5 + 0.5;
      const fy = (wy / halfH - wx / halfW) * 0.5 + 0.5;
      return {
        x: Math.floor(fx),
        y: Math.floor(fy),
      };
    }

    spawnAnimation(evt, duration) {
      if (evt && evt.type === 'horde_raid' && evt.raidId) {
        if (!this._playedHordeRaidIds) this._playedHordeRaidIds = new Set();
        if (this._playedHordeRaidIds.has(evt.raidId)) return;
        this._playedHordeRaidIds.add(evt.raidId);
      }
      this.animations.push({
        evt,
        start: this.time,
        duration: duration || (evt.type === 'horde_raid' ? 5.4 : evt.type === 'volcano' ? 1.45 : evt.type === 'lightning' ? 1.25 : 0.85),
      });
      if (evt.type === 'volcano') this.shakeTime = 0.65;
      else if (evt.type === 'horde_raid') this.shakeTime = 0.75;
    }

    ingestEvents(state, suppressAuto) {
      if (!state || !state.recentEvents) return;
      for (const evt of state.recentEvents) {
        if (evt.id > this.seenEventId) {
          this.seenEventId = evt.id;
          if (!suppressAuto) {
            this.spawnAnimation(evt);
          }
        }
      }
    }

    render(state, uiState, dt) {
      const stepDt = dt || 0.016;
      this.time += stepDt;
      if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - stepDt);

      // Smooth camera glide when tracking recap or jumping to a unit
      if (this.targetCamX !== null && this.targetCamY !== null) {
        const ease = 1 - Math.exp(-8.5 * stepDt);
        this.camX += (this.targetCamX - this.camX) * ease;
        this.camY += (this.targetCamY - this.camY) * ease;
        if (Math.hypot(this.targetCamX - this.camX, this.targetCamY - this.camY) < 1.5) {
          this.camX = this.targetCamX;
          this.camY = this.targetCamY;
          this.targetCamX = null;
          this.targetCamY = null;
        }
      }

      this.resize();
      if (!state) return;
      this.ingestEvents(state, Boolean(uiState.isRecapPlaying));

      const ctx = this.ctx;
      const isLight = document.documentElement.classList.contains('light');
      const isSpectator = Boolean(uiState.spectatorMode || state.spectatorMode);
      const isSetupMode = state.setupPhase === 'placing_capitals';
      const showFullMap = isSpectator || Boolean(state.noFog) || isSetupMode;
      const activeWorldId = uiState.activeWorldId || 'overworld';
      const isUnderworld = activeWorldId !== 'overworld';
      const worldTiles = ENGINE.getWorldTiles ? ENGINE.getWorldTiles(state, activeWorldId) : state.tiles;

      // Soft, eye-friendly sky/tabletop backdrop gradient (or deep obsidian-amethyst cavern backdrop in Underworld!)
      const bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
      if (isUnderworld) {
        bgGrad.addColorStop(0, '#090714');
        bgGrad.addColorStop(0.55, '#130e24');
        bgGrad.addColorStop(1, '#1a1230');
      } else if (isLight) {
        bgGrad.addColorStop(0, '#d2e0ee');
        bgGrad.addColorStop(1, '#e2ebf3');
      } else {
        bgGrad.addColorStop(0, '#2a3b52');
        bgGrad.addColorStop(1, '#364b66');
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, this.width, this.height);

      ctx.save();
      if (this.shakeTime > 0) {
        const mag = this.shakeTime * 14;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      const viewerId = uiState.viewerPlayerId;
      const visible = ENGINE.getWorldVisible ? ENGINE.getWorldVisible(state, viewerId, activeWorldId) : (state.visible[viewerId] || {});
      const explored = ENGINE.getWorldExplored ? ENGINE.getWorldExplored(state, viewerId, activeWorldId) : (state.explored[viewerId] || {});
      const overrides = uiState.visualOverrides || {};

      // Determine visible isometric grid bounds from screen corners
      const corners = [
        this.screenToTile(-80, -80),
        this.screenToTile(this.width + 80, -80),
        this.screenToTile(-80, this.height + 120),
        this.screenToTile(this.width + 80, this.height + 120),
      ];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
      minX -= 2; maxX += 2; minY -= 2; maxY += 2;

      // Build list of tiles sorted back-to-front by (tx + ty)
      const tilesToDraw = [];
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          const tk = tileKey(tx, ty);
          const tile = worldTiles[tk];
          if (tile) {
            tilesToDraw.push({ tx, ty, tk, tile, depth: tx + ty });
          } else if (!isUnderworld && state.mapMode === 'expanding') {
            if (
              tx >= state.bounds.minX - 2 && tx <= state.bounds.maxX + 2 &&
              ty >= state.bounds.minY - 2 && ty <= state.bounds.maxY + 2
            ) {
              tilesToDraw.push({ tx, ty, tk, tile: null, depth: tx + ty });
            }
          }
        }
      }
      tilesToDraw.sort((a, b) => a.depth - b.depth || a.tx - b.tx);

      // Build unit map indexed by visual position for accurate depth-sorted 3D layering
      const unitsToDraw = [];
      for (const u of state.units) {
        const ov = overrides[u.id];
        const effHp = ov && ov.hp !== undefined ? ov.hp : u.hp;
        if (effHp <= 0) continue;
        if (u.inCave) continue;
        if (ov && ov.hidden) continue;
        const uWorld = ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(u) : (u.worldId || 'overworld');
        if (uWorld !== activeWorldId) continue;

        const vx = ov && ov.x !== undefined ? ov.x : u.x;
        const vy = ov && ov.y !== undefined ? ov.y : u.y;
        const rx = Math.round(vx);
        const ry = Math.round(vy);
        const tk = tileKey(rx, ry);
        const inSight = showFullMap || u.ownerId === viewerId || Boolean(visible[tk]) || Boolean(ov && ov.forceVisible);
        if (!inSight) continue;

        unitsToDraw.push({
          unit: u,
          vx,
          vy,
          hp: effHp,
          hop: (ov && ov.hop) || 0,
          lungeX: (ov && ov.lungeX) || 0,
          lungeY: (ov && ov.lungeY) || 0,
          depth: vx + vy + 0.15,
        });
      }
      unitsToDraw.sort((a, b) => a.depth - b.depth);

      const hw = this.tileW * 0.5 * this.zoom;
      const hh = this.tileH * 0.5 * this.zoom;
      const sh = this.slabH * this.zoom;

      // PASS 1: Draw explored/visible isometric terrain slabs
      for (const item of tilesToDraw) {
        const { tx, ty, tk, tile } = item;
        if (!tile) continue;
        const isVis = showFullMap || Boolean(visible[tk]);
        const isExp = showFullMap || Boolean(explored[tk]);
        if (!isExp && !isVis) continue;
        const c = this.tileToScreenCenter(tx, ty);
        this.drawTerrainSlab(ctx, tile, c.x, c.y, hw, hh, sh, tx, ty, isVis, state.seed);
      }

      // PASS 2: Draw tactical diamond overlays (reachable tiles, ship embark, attack reticles, hover)
      this.drawOverlays(ctx, state, uiState, hw, hh, showFullMap);

      // PASS 3: Draw recap/movement trail arrow if active
      if (uiState.activeTrail && (!uiState.activeTrail.worldId || uiState.activeTrail.worldId === activeWorldId)) {
        this.drawMovementTrail(ctx, uiState.activeTrail, hw, hh);
      }

      // PASS 4: Depth-sorted 3D props interleaved with 3D troop figures
      const renderables = [];
      for (const item of tilesToDraw) {
        const { tx, ty, tk, tile } = item;
        if (!tile) continue;
        const isVis = showFullMap || Boolean(visible[tk]);
        const isExp = showFullMap || Boolean(explored[tk]);
        if (!isExp && !isVis) continue;
        renderables.push({ kind: 'prop', tx, ty, tile, isVis, depth: tx + ty + 0.05 });
      }
      for (const ud of unitsToDraw) {
        renderables.push({ kind: 'unit', ud, depth: ud.depth });
      }
      renderables.sort((a, b) => a.depth - b.depth);

      for (const r of renderables) {
        if (r.kind === 'prop') {
          const c = this.tileToScreenCenter(r.tx, r.ty);
          this.drawTileProps3D(ctx, state, r.tile, c.x, c.y, hw, hh, r.isVis, activeWorldId);
        } else if (r.kind === 'unit') {
          const { ud } = r;
          const c = this.tileToScreenCenter(ud.vx, ud.vy);
          const waterDip = ud.unit.inShip ? hh * 0.26 : 0;
          const hopPx = ud.hop * hh * 0.9;
          this.drawUnit3D(
            ctx,
            state,
            ud.unit,
            ud.hp,
            viewerId,
            c.x + ud.lungeX * hw * 0.55,
            c.y + waterDip - hopPx + ud.lungeY * hh * 0.55,
            hw,
            hh,
            uiState.selectedUnitId === ud.unit.id,
            isSpectator
          );
        }
      }

      // PASS 4.2: During Battle Setup, draw clean floating faction banners over placed Capitals
      if (isSetupMode) {
        for (const p of state.players) {
          if (!p.capitalPos) continue;
          const fac = ENGINE.getPlayerFactionTheme ? ENGINE.getPlayerFactionTheme(state, p) : DATA.FACTIONS[p.factionId];
          const c = this.tileToScreenCenter(p.capitalPos.x, p.capitalPos.y);
          const label = `${fac ? fac.emblem : '🏰'} ${p.name}`;
          ctx.save();
          ctx.font = `800 ${Math.max(11, Math.floor(13 * this.zoom))}px sans-serif`;
          const tw = ctx.measureText(label).width;
          const padX = 8 * this.zoom;
          const boxH = 22 * this.zoom;
          const bx = c.x - tw * 0.5 - padX;
          const by = c.y - hh * 2.4 - boxH * 0.5;
          ctx.fillStyle = 'rgba(15, 23, 36, 0.88)';
          ctx.strokeStyle = (fac && fac.colorLight) || '#fde047';
          ctx.lineWidth = Math.max(1.4, 1.8 * this.zoom);
          ctx.beginPath();
          ctx.roundRect(bx, by, tw + padX * 2, boxH, 6 * this.zoom);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fef9c3';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, c.x, by + boxH * 0.5);
          ctx.restore();
        }
      }

      // PASS 4.5: Smooth, calm, low-contrast rolling mist Fog of War (cleared in Spectator, No Fog, and Setup!)
      this.drawFluidFogPass(ctx, tilesToDraw, visible, explored, hw, hh, isLight, showFullMap);

      // PASS 5: Combat projectiles, lightning, volcano bursts, floating damage numbers
      this.drawAnimations(ctx, hw, hh);

      ctx.restore();
    }

    fogHash(x, y, salt) {
      let h = ((x * 374761393) ^ (y * 668265263) ^ (salt * 1442695041)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    drawFluidFogPass(ctx, tilesToDraw, visible, explored, hw, hh, isLight, isSpectator) {
      const sprites = this.mistSprites;
      const baseSprite = isLight ? sprites.fogBaseLight : sprites.fogBaseDark;
      const billowSprite = isLight ? sprites.cloudBillowLight : sprites.cloudBillowDark;
      const t = this.time;

      const unexploredItems = [];

      // Layer 1: Gentle cool shroud on explored-out-of-sight tiles & soft violet haze over Darklands
      for (const item of tilesToDraw) {
        const { tx, ty, tk, tile } = item;
        const isVis = isSpectator || Boolean(visible[tk]);
        const isExp = isSpectator || Boolean(explored[tk]);

        if (!tile || (!isExp && !isVis)) {
          if (!isSpectator) unexploredItems.push(item);
          continue;
        }

        const c = this.tileToScreenCenter(tx, ty);
        const h1 = this.fogHash(tx, ty, 1);
        const driftX = Math.sin(t * 0.22 + h1 * 6.28) * hw * 0.08;
        const driftY = Math.cos(t * 0.18 + h1 * 6.28) * hh * 0.06;

        if (!isVis) {
          const w = hw * 2.85;
          const h = hh * 2.85;
          ctx.drawImage(sprites.shroudVeil, c.x - w * 0.5 + driftX * 0.4, c.y - h * 0.5 + driftY * 0.4, w, h);
        }

        if (tile.terrain === 'darklands') {
          const dw = hw * 2.55;
          const dh = hh * 2.45;
          ctx.drawImage(sprites.darklandsMist, c.x - dw * 0.5 + driftX, c.y - dh * 0.5 - hh * 0.10 + driftY, dw, dh);
        }
      }

      if (isSpectator || unexploredItems.length === 0) return;

      // Layer 2: Wide, overlapping silky cloud-bank base (blends seamlessly with zero sharp tile seams or dark blotches!)
      for (const item of unexploredItems) {
        const { tx, ty, tile } = item;
        const c = this.tileToScreenCenter(tx, ty);
        const h1 = this.fogHash(tx, ty, 2);
        const h2 = this.fogHash(tx, ty, 3);
        const jx = (h1 - 0.5) * hw * 0.25;
        const jy = (h2 - 0.5) * hh * 0.20;
        const scale = tile ? (1.88 + h1 * 0.20) : (1.55 + h1 * 0.18);
        const w = hw * 2.0 * scale;
        const h = hh * 2.15 * scale;
        ctx.drawImage(baseSprite, c.x + jx - w * 0.5, c.y + jy - h * 0.52, w, h);
      }

      // Layer 3: Ultra-wide, ultra-subtle slowly gliding mist sheen (only on every ~2nd tile or frontier edge so no polka-dots!)
      for (const item of unexploredItems) {
        const { tx, ty, tile } = item;
        if (!tile) continue;
        const isEdge =
          Boolean(explored[tileKey(tx + 1, ty)]) ||
          Boolean(explored[tileKey(tx - 1, ty)]) ||
          Boolean(explored[tileKey(tx, ty + 1)]) ||
          Boolean(explored[tileKey(tx, ty - 1)]);
        if (!isEdge && ((tx + ty) & 1) !== 0) continue;

        const c = this.tileToScreenCenter(tx, ty);
        const h1 = this.fogHash(tx, ty, 4);
        const h2 = this.fogHash(tx, ty, 5);
        const breezeX = Math.sin(t * 0.24 + tx * 0.25 + ty * 0.20 + h1 * 6.28) * hw * 0.14;
        const breezeY = Math.cos(t * 0.18 + tx * 0.20 + ty * 0.25 + h2 * 6.28) * hh * 0.08;

        const w1 = hw * (isEdge ? 3.2 : 3.6);
        const h1px = hh * (isEdge ? 2.8 : 3.2);
        ctx.drawImage(billowSprite, c.x + breezeX - w1 * 0.5, c.y + breezeY - h1px * 0.52, w1, h1px);
      }
    }

    // ==================== ISOMETRIC SLAB & TERRAIN ART ====================
    traceDiamond(ctx, cx, cy, hw, hh) {
      ctx.beginPath();
      ctx.moveTo(cx, cy - hh);
      ctx.lineTo(cx + hw, cy);
      ctx.lineTo(cx, cy + hh);
      ctx.lineTo(cx - hw, cy);
      ctx.closePath();
    }

    drawSlab(ctx, cx, cy, hw, hh, sh, topFill, leftFill, rightFill, strokeCol) {
      // Left 3D wall
      ctx.fillStyle = leftFill;
      ctx.beginPath();
      ctx.moveTo(cx - hw, cy);
      ctx.lineTo(cx, cy + hh);
      ctx.lineTo(cx, cy + hh + sh);
      ctx.lineTo(cx - hw, cy + sh);
      ctx.closePath();
      ctx.fill();

      // Right 3D wall (darker shadow side)
      ctx.fillStyle = rightFill;
      ctx.beginPath();
      ctx.moveTo(cx + hw, cy);
      ctx.lineTo(cx, cy + hh);
      ctx.lineTo(cx, cy + hh + sh);
      ctx.lineTo(cx + hw, cy + sh);
      ctx.closePath();
      ctx.fill();

      // Top isometric face
      ctx.fillStyle = topFill;
      this.traceDiamond(ctx, cx, cy, hw, hh);
      ctx.fill();

      if (strokeCol) {
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = Math.max(0.8, 1 * this.zoom);
        ctx.stroke();
      }
    }

    getTerrainVariant(seed, tx, ty) {
      return MAP.hash2D((seed || 0) + 8819, tx, ty) < 0.48 ? 2 : 1;
    }

    drawTerrainSlab(ctx, tile, cx, cy, hw, hh, sh, tx, ty, isVis, seed) {
      const alt = ((tx + ty) & 1) === 0;
      const t = tile.terrain;
      const v2 = this.getTerrainVariant(seed, tx, ty) === 2;

      if (t === 'ocean') {
        // Recessed shimmering ocean slab!
        const dip = hh * 0.28;
        const top = v2 ? (alt ? '#287eb9' : '#2475ae') : (alt ? '#2e88c9' : '#297fbe');
        this.drawSlab(ctx, cx, cy + dip, hw, hh, sh * 0.45, top, '#1d5d8f', '#154870', 'rgba(160,220,255,0.22)');

        // Animated shimmering water crests (Var 1 paired arcs vs Var 2 current swell + whitecap glint)
        const wave = Math.sin(this.time * 2.2 + tx * 0.9 + ty * 0.6) * hw * 0.08;
        if (!v2) {
          ctx.strokeStyle = 'rgba(210, 244, 255, 0.48)';
          ctx.lineWidth = Math.max(1.1, 1.5 * this.zoom);
          ctx.beginPath();
          ctx.moveTo(cx - hw * 0.32 + wave, cy + dip - hh * 0.08);
          ctx.quadraticCurveTo(cx - hw * 0.12 + wave, cy + dip - hh * 0.22, cx + hw * 0.08 + wave, cy + dip - hh * 0.08);
          ctx.moveTo(cx - hw * 0.05 - wave, cy + dip + hh * 0.26);
          ctx.quadraticCurveTo(cx + hw * 0.14 - wave, cy + dip + hh * 0.12, cx + hw * 0.34 - wave, cy + dip + hh * 0.26);
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(16, 68, 108, 0.22)';
          ctx.beginPath();
          ctx.ellipse(cx + hw * 0.04, cy + dip + hh * 0.04, hw * 0.44, hh * 0.26, -0.15, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(232, 250, 255, 0.68)';
          ctx.lineWidth = Math.max(1.3, 1.8 * this.zoom);
          ctx.beginPath();
          ctx.moveTo(cx - hw * 0.36 - wave * 0.8, cy + dip + hh * 0.06);
          ctx.quadraticCurveTo(cx - hw * 0.14 - wave * 0.8, cy + dip - hh * 0.12, cx + hw * 0.10 - wave * 0.8, cy + dip + hh * 0.04);
          ctx.stroke();
          const glint = 0.45 + 0.55 * Math.sin(this.time * 3.1 + tx * 1.7 + ty);
          ctx.fillStyle = `rgba(255, 255, 255, ${0.55 * glint})`;
          ctx.beginPath();
          ctx.arc(cx + hw * 0.24 + wave * 0.5, cy + dip - hh * 0.18, 1.7 * this.zoom, 0, Math.PI * 2);
          ctx.arc(cx - hw * 0.18 - wave * 0.5, cy + dip + hh * 0.24, 1.4 * this.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t === 'plains') {
        const top = v2 ? (alt ? '#83c558' : '#7ac052') : (alt ? '#88ca5e' : '#7ec255');
        this.drawSlab(ctx, cx, cy, hw, hh, sh, top, '#6b8c4e', '#4d6836', 'rgba(255,255,255,0.12)');
        if (!v2) {
          // Sunlit patch + wildflowers
          ctx.fillStyle = 'rgba(255,255,210,0.12)';
          ctx.beginPath();
          ctx.ellipse(cx - hw * 0.15, cy - hh * 0.1, hw * 0.28, hh * 0.22, 0, 0, Math.PI * 2);
          ctx.fill();
          if (((tx * 13 + ty * 7) & 3) === 0) {
            ctx.fillStyle = '#fef08a';
            ctx.beginPath();
            ctx.arc(cx + hw * 0.24, cy + hh * 0.12, 1.8 * this.zoom, 0, Math.PI * 2);
            ctx.arc(cx - hw * 0.22, cy + hh * 0.18, 1.5 * this.zoom, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Warmer meadow patch + waving grass tufts + tiny pale pebbles/clover
          ctx.fillStyle = 'rgba(220, 245, 165, 0.14)';
          ctx.beginPath();
          ctx.ellipse(cx + hw * 0.14, cy + hh * 0.06, hw * 0.30, hh * 0.20, 0.18, 0, Math.PI * 2);
          ctx.fill();
          const sway = Math.sin(this.time * 2.1 + tx + ty) * 1.4 * this.zoom;
          ctx.strokeStyle = '#5ca13c';
          ctx.lineWidth = Math.max(1.1, 1.35 * this.zoom);
          ctx.lineCap = 'round';
          for (const [ox, oy] of [[-0.24, 0.04], [0.16, -0.14], [0.04, 0.26]]) {
            const bx = cx + hw * ox;
            const by = cy + hh * oy;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx - 2.6 * this.zoom + sway, by - 5.5 * this.zoom);
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + 1.2 * this.zoom + sway, by - 6.6 * this.zoom);
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + 3.4 * this.zoom + sway, by - 4.6 * this.zoom);
            ctx.stroke();
          }
          ctx.fillStyle = '#cbd5c0';
          ctx.beginPath();
          ctx.ellipse(cx - hw * 0.08, cy - hh * 0.22, 2.6 * this.zoom, 1.5 * this.zoom, 0.2, 0, Math.PI * 2);
          ctx.ellipse(cx - hw * 0.02, cy - hh * 0.18, 1.6 * this.zoom, 1.0 * this.zoom, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fffbeb';
          ctx.beginPath();
          ctx.arc(cx + hw * 0.26, cy - hh * 0.06, 1.4 * this.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t === 'forest') {
        const top = v2 ? (alt ? '#559443' : '#4e8a3e') : (alt ? '#5a9946' : '#528f40');
        this.drawSlab(ctx, cx, cy, hw, hh, sh, top, '#597441', '#3f542d', 'rgba(255,255,255,0.10)');
        if (v2) {
          ctx.fillStyle = 'rgba(42, 82, 34, 0.24)';
          ctx.beginPath();
          ctx.ellipse(cx + hw * 0.06, cy + hh * 0.08, hw * 0.36, hh * 0.24, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#94a398';
          ctx.beginPath();
          ctx.ellipse(cx - hw * 0.24, cy + hh * 0.24, 3.2 * this.zoom, 1.9 * this.zoom, -0.1, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t === 'mountain') {
        const top = v2 ? (alt ? '#88939d' : '#7f8a94') : (alt ? '#8f9aa3' : '#859099');
        this.drawSlab(ctx, cx, cy, hw, hh, sh * 1.1, top, '#636d78', '#464f59', 'rgba(255,255,255,0.14)');
      } else if (t === 'swamp') {
        const top = v2 ? (alt ? '#547858' : '#4c6f50') : (alt ? '#5a7e5c' : '#527554');
        this.drawSlab(ctx, cx, cy, hw, hh, sh * 0.85, top, '#465e49', '#324535', 'rgba(130,220,180,0.14)');
        if (!v2) {
          // Shimmering bog pools + lily pad
          ctx.fillStyle = '#316a64';
          ctx.beginPath();
          ctx.ellipse(cx - hw * 0.14, cy + hh * 0.08, hw * 0.30, hh * 0.28, 0.1, 0, Math.PI * 2);
          ctx.ellipse(cx + hw * 0.26, cy - hh * 0.12, hw * 0.18, hh * 0.16, -0.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#6ec26b';
          ctx.beginPath();
          ctx.ellipse(cx - hw * 0.12, cy + hh * 0.06, hw * 0.09, hh * 0.09, 0, 0.2, Math.PI * 1.85);
          ctx.fill();
        } else {
          // Deeper emerald mire pool + mossy fallen log + pink marsh blossom
          ctx.fillStyle = '#265c59';
          ctx.beginPath();
          ctx.ellipse(cx + hw * 0.06, cy + hh * 0.06, hw * 0.36, hh * 0.30, -0.18, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#6b4c35';
          ctx.lineWidth = Math.max(3, 4.4 * this.zoom);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx - hw * 0.30, cy - hh * 0.12);
          ctx.lineTo(cx - hw * 0.04, cy - hh * 0.24);
          ctx.stroke();
          ctx.strokeStyle = '#73b05e';
          ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom);
          ctx.beginPath();
          ctx.moveTo(cx - hw * 0.22, cy - hh * 0.17);
          ctx.lineTo(cx - hw * 0.10, cy - hh * 0.23);
          ctx.stroke();
          ctx.fillStyle = '#62b862';
          ctx.beginPath();
          ctx.ellipse(cx + hw * 0.12, cy + hh * 0.10, hw * 0.09, hh * 0.09, 0, 0.3, Math.PI * 1.9);
          ctx.fill();
          ctx.fillStyle = '#f9a8d4';
          ctx.beginPath();
          ctx.arc(cx + hw * 0.11, cy + hh * 0.08, 2.2 * this.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t === 'darklands') {
        const top = v2 ? (alt ? '#2e2444' : '#281f3b') : (alt ? '#33294a' : '#2c2340');
        this.drawSlab(ctx, cx, cy, hw, hh, sh, top, '#221a33', '#161124', 'rgba(167,139,250,0.20)');
        // Glowing mystic ground fissures (Var 1 single vs Var 2 forked rune fissure)
        ctx.strokeStyle = v2 ? 'rgba(192, 132, 252, 0.34)' : 'rgba(167, 139, 250, 0.26)';
        ctx.lineWidth = Math.max(1, 1.25 * this.zoom);
        ctx.beginPath();
        if (!v2) {
          ctx.moveTo(cx - hw * 0.28, cy + hh * 0.05);
          ctx.lineTo(cx, cy + hh * 0.22);
          ctx.lineTo(cx + hw * 0.30, cy - hh * 0.06);
        } else {
          ctx.moveTo(cx - hw * 0.32, cy - hh * 0.04);
          ctx.lineTo(cx - hw * 0.04, cy + hh * 0.10);
          ctx.lineTo(cx + hw * 0.28, cy + hh * 0.18);
          ctx.moveTo(cx - hw * 0.04, cy + hh * 0.10);
          ctx.lineTo(cx + hw * 0.14, cy - hh * 0.18);
        }
        ctx.stroke();
      } else if (t === 'volcano') {
        this.drawSlab(ctx, cx, cy, hw, hh, sh * 1.15, v2 ? '#453936' : '#4b3f3c', '#352b29', '#241d1b', 'rgba(255,120,40,0.28)');
      } else if (t === 'cavern_floor') {
        const top = alt ? '#2b2740' : '#242038';
        this.drawSlab(ctx, cx, cy, hw, hh, sh * 0.9, top, '#1b172c', '#120f20', 'rgba(139, 92, 246, 0.22)');
        // Subtle glowing subterranean crystal veins on carved stone flagstones
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.lineWidth = Math.max(0.9, 1.15 * this.zoom);
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.28, cy + hh * 0.08);
        ctx.lineTo(cx + hw * 0.04, cy - hh * 0.06);
        ctx.lineTo(cx + hw * 0.24, cy + hh * 0.14);
        ctx.stroke();
      } else if (t === 'cavern_pillar') {
        const top = alt ? '#322b4d' : '#2b2444';
        this.drawSlab(ctx, cx, cy, hw, hh, sh * 1.0, top, '#1f1936', '#151026', 'rgba(192, 132, 252, 0.30)');
      } else if (t === 'cavern_chasm') {
        const dip = hh * 0.26;
        this.drawSlab(ctx, cx, cy + dip, hw, hh, sh * 0.45, '#090613', '#05030b', '#020107', 'rgba(244, 63, 94, 0.28)');
        const glow = 0.55 + Math.sin(this.time * 2.4 + tx + ty) * 0.25;
        ctx.strokeStyle = `rgba(168, 85, 247, ${(0.35 * glow).toFixed(2)})`;
        ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom);
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.34, cy + dip - hh * 0.05);
        ctx.lineTo(cx, cy + dip + hh * 0.14);
        ctx.lineTo(cx + hw * 0.32, cy + dip - hh * 0.08);
        ctx.stroke();
      } else if (t === 'cavern_wall') {
        this.drawSlab(ctx, cx, cy - hh * 0.22, hw, hh, sh * 1.9, alt ? '#3a364a' : '#322e42', '#231f30', '#161321', 'rgba(148, 163, 184, 0.14)');
      }

      // Subtle dim on explored-out-of-sight tiles (feathered radial shroud mist renders over top in Pass 4.5!)
      if (!isVis) {
        const dip = t === 'ocean' ? hh * 0.28 : 0;
        this.traceDiamond(ctx, cx, cy + dip, hw, hh);
        ctx.fillStyle = t === 'darklands' ? 'rgba(12, 8, 24, 0.36)' : 'rgba(15, 23, 36, 0.20)';
        ctx.fill();
      } else if (tile.revealedByFlare > 0) {
        this.traceDiamond(ctx, cx, cy, hw, hh);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.20)';
        ctx.fill();
      }
    }

    // ==================== 3D LOW-POLY TERRAIN PROPS & OBJECTIVES ====================
    drawTileProps3D(ctx, state, tile, cx, cy, hw, hh, isVis, activeWorldId) {
      ctx.save();
      if (!isVis) ctx.globalAlpha = 0.62;

      const t = tile.terrain;
      const wid = activeWorldId || 'overworld';
      const hasUnit = Boolean(ENGINE.getUnitAt(state, tile.x, tile.y, wid));
      const v2 = this.getTerrainVariant(state.seed, tile.x, tile.y) === 2;

      if (t === 'forest' && !tile.objective) {
        if (hasUnit) {
          this.drawPine3D(ctx, cx - hw * 0.46, cy - hh * 0.05, hw * 0.16, hh * 0.63);
          if (v2) this.drawOak3D(ctx, cx + hw * 0.46, cy - hh * 0.02, hw * 0.16, hh * 0.62);
          else this.drawPine3D(ctx, cx + hw * 0.46, cy - hh * 0.02, hw * 0.155, hh * 0.61);
        } else if (!v2) {
          const trees = [[-0.32, -0.14, 0.92], [0.28, -0.18, 0.85], [0.02, 0.16, 1.05]];
          for (const [ox, oy, sc] of trees) {
            this.drawPine3D(ctx, cx + hw * ox, cy + hh * oy, hw * 0.22 * sc, hh * 0.88 * sc);
          }
        } else {
          this.drawPine3D(ctx, cx - hw * 0.30, cy - hh * 0.18, hw * 0.20, hh * 0.82);
          this.drawOak3D(ctx, cx + hw * 0.26, cy - hh * 0.10, hw * 0.23, hh * 0.88);
          this.drawPine3D(ctx, cx - hw * 0.04, cy + hh * 0.20, hw * 0.21, hh * 0.86);
        }
      } else if (t === 'mountain' && tile.objective === 'olympus_peak') {
        this.drawMountOlympus3D(ctx, tile, cx, cy, hw, hh, hasUnit);
      } else if (t === 'mountain' && tile.objective !== 'cave') {
        this.drawMountain3D(ctx, cx, cy, hw, hh, hasUnit, v2);
      } else if (t === 'volcano') {
        this.drawVolcano3D(ctx, cx, cy, hw, hh, tile.x + tile.y, v2);
      } else if (t === 'cavern_pillar') {
        this.drawCavernPillar3D(ctx, cx, cy, hw, hh, hasUnit, tile.x + tile.y);
      } else if (t === 'darklands' && !tile.objective) {
        this.drawDarklandsProp(ctx, cx, cy, hw, hh, tile.x, tile.y, hasUnit, v2);
      } else if (t === 'swamp' && !tile.objective && !hasUnit) {
        // Tall swaying marsh reeds (Var 2 adds cattail tips)
        const sway = Math.sin(this.time * 2 + tile.x) * hw * 0.04;
        ctx.strokeStyle = '#9ec479';
        ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom);
        const stalks = v2 ? [-0.26, 0.20, 0.28] : [-0.28, -0.20, 0.24];
        for (let idx = 0; idx < stalks.length; idx++) {
          const bx = cx + hw * stalks[idx];
          const by = cy + hh * (v2 && idx === 0 ? 0.22 : 0.12);
          const tipX = bx + sway * 1.4;
          const tipY = by - hh * (v2 ? 0.68 : 0.65);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + sway, by - hh * 0.35, tipX, tipY);
          ctx.stroke();
          if (v2 && idx > 0) {
            ctx.strokeStyle = '#6b4423';
            ctx.lineWidth = Math.max(2.4, 3.2 * this.zoom);
            ctx.beginPath();
            ctx.moveTo(tipX, tipY + 1.5 * this.zoom);
            ctx.lineTo(tipX - sway * 0.2, tipY + 6.5 * this.zoom);
            ctx.stroke();
            ctx.strokeStyle = '#9ec479';
            ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom);
          }
        }
      }

      if (tile.objective && tile.objective !== 'olympus_peak') {
        this.drawObjective3D(ctx, state, tile, cx, cy, hw, hh, hasUnit);
      }
      ctx.restore();
    }

    drawMountOlympus3D(ctx, tile, cx, cy, hw, hh, compact) {
      // Extra-tall majestic celestial peak rising high above all surrounding mountains!
      const sc = compact ? 0.72 : 1.08;
      const ox = compact ? -hw * 0.18 : 0;
      const baseY = cy + hh * 0.14;
      const peakX = cx + ox;
      const peakY = baseY - hh * 2.55 * sc;
      const pulse = 0.72 + Math.sin(this.time * 3.4 + tile.x) * 0.28;
      const defeated = Boolean(tile.titanDefeated);

      // Mystical celestial ground aura ring
      const auraGrad = ctx.createRadialGradient(peakX, baseY - hh * 0.4 * sc, hw * 0.08, peakX, baseY - hh * 0.4 * sc, hw * 0.92 * sc);
      auraGrad.addColorStop(0, defeated ? 'rgba(250, 204, 21, 0.34)' : `rgba(56, 189, 248, ${(0.42 * pulse).toFixed(2)})`);
      auraGrad.addColorStop(0.55, defeated ? 'rgba(253, 224, 71, 0.14)' : `rgba(250, 204, 21, ${(0.22 * pulse).toFixed(2)})`);
      auraGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = auraGrad;
      ctx.beginPath();
      ctx.ellipse(peakX, baseY - hh * 0.35 * sc, hw * 0.92 * sc, hh * 0.85 * sc, 0, 0, Math.PI * 2);
      ctx.fill();

      // Secondary shoulder peaks framing the towering central spire
      ctx.fillStyle = '#6f7e91';
      ctx.beginPath();
      ctx.moveTo(peakX - hw * 0.78 * sc, baseY + hh * 0.04);
      ctx.lineTo(peakX - hw * 0.38 * sc, baseY - hh * 1.25 * sc);
      ctx.lineTo(peakX - hw * 0.08 * sc, baseY + hh * 0.06);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#495668';
      ctx.beginPath();
      ctx.moveTo(peakX + hw * 0.78 * sc, baseY + hh * 0.04);
      ctx.lineTo(peakX + hw * 0.38 * sc, baseY - hh * 1.18 * sc);
      ctx.lineTo(peakX + hw * 0.08 * sc, baseY + hh * 0.06);
      ctx.closePath();
      ctx.fill();

      // Towering central Mount Olympus Spire (marble-slate left sunlit face + deep indigo-slate right face)
      ctx.fillStyle = '#9aa8ba';
      ctx.beginPath();
      ctx.moveTo(peakX - hw * 0.54 * sc, baseY + hh * 0.08);
      ctx.lineTo(peakX, peakY);
      ctx.lineTo(peakX + hw * 0.02 * sc, baseY + hh * 0.18);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#566478';
      ctx.beginPath();
      ctx.moveTo(peakX + hw * 0.54 * sc, baseY + hh * 0.08);
      ctx.lineTo(peakX, peakY);
      ctx.lineTo(peakX + hw * 0.02 * sc, baseY + hh * 0.18);
      ctx.closePath();
      ctx.fill();

      // Radiant golden-snow summit crown
      ctx.fillStyle = '#fffbeb';
      ctx.beginPath();
      ctx.moveTo(peakX, peakY);
      ctx.lineTo(peakX - hw * 0.22 * sc, peakY + hh * 0.92 * sc);
      ctx.lineTo(peakX - hw * 0.04 * sc, peakY + hh * 0.78 * sc);
      ctx.lineTo(peakX + hw * 0.03 * sc, peakY + hh * 0.96 * sc);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.moveTo(peakX, peakY);
      ctx.lineTo(peakX + hw * 0.22 * sc, peakY + hh * 0.90 * sc);
      ctx.lineTo(peakX + hw * 0.03 * sc, peakY + hh * 0.96 * sc);
      ctx.closePath();
      ctx.fill();

      // Ethereal cloud ring floating near the upper summit
      const drift = Math.sin(this.time * 1.6 + tile.x) * hw * 0.08;
      ctx.fillStyle = 'rgba(241, 245, 249, 0.56)';
      ctx.beginPath();
      ctx.ellipse(peakX - hw * 0.22 * sc + drift, peakY + hh * 0.85 * sc, hw * 0.24 * sc, hh * 0.11 * sc, 0, 0, Math.PI * 2);
      ctx.ellipse(peakX + hw * 0.24 * sc - drift, peakY + hh * 1.02 * sc, hw * 0.20 * sc, hh * 0.09 * sc, 0, 0, Math.PI * 2);
      ctx.fill();

      // Crackling celestial lightning & golden beacon orb at the apex
      ctx.fillStyle = defeated ? 'rgba(250, 204, 21, 0.85)' : `rgba(125, 211, 252, ${(0.75 * pulse).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(peakX, peakY - hh * 0.10 * sc, (defeated ? 3.5 : 5.2) * this.zoom * sc, 0, Math.PI * 2);
      ctx.fill();

      if (!defeated) {
        ctx.strokeStyle = `rgba(254, 240, 138, ${(0.78 * pulse).toFixed(2)})`;
        ctx.lineWidth = Math.max(1.4, 2.0 * this.zoom);
        const boltShift = Math.sin(this.time * 11 + tile.y) * hw * 0.08;
        ctx.beginPath();
        ctx.moveTo(peakX + boltShift, peakY - hh * 0.72 * sc);
        ctx.lineTo(peakX - hw * 0.08 * sc, peakY - hh * 0.36 * sc);
        ctx.lineTo(peakX + hw * 0.06 * sc, peakY - hh * 0.28 * sc);
        ctx.lineTo(peakX, peakY - hh * 0.04 * sc);
        ctx.stroke();
      }

      // Floating emblem badge
      if (this.zoom >= 0.52) {
        const label = defeated ? '👑 OLYMPUS' : '⚡ OLYMPUS';
        const fs = Math.max(9.5, Math.floor(10.5 * this.zoom));
        ctx.font = `900 ${fs}px sans-serif`;
        const tw = ctx.measureText(label).width;
        const bw = tw + 10 * this.zoom;
        const bh = fs + 5 * this.zoom;
        const ly = peakY - hh * 0.42 * sc - bh * 0.5;
        ctx.fillStyle = 'rgba(15, 20, 34, 0.88)';
        ctx.beginPath();
        ctx.roundRect(peakX - bw * 0.5, ly, bw, bh, 99);
        ctx.fill();
        ctx.strokeStyle = defeated ? '#facc15' : '#38bdf8';
        ctx.lineWidth = Math.max(1.1, 1.4 * this.zoom);
        ctx.stroke();
        ctx.fillStyle = defeated ? '#fef08a' : '#e0f2fe';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, peakX, ly + bh * 0.54);
      }
    }

    drawCavernPillar3D(ctx, cx, cy, hw, hh, compact, seed) {
      const sc = compact ? 0.65 : 1.0;
      const ox = compact ? -hw * 0.34 : 0;
      const baseY = cy + hh * 0.10;
      const glow = 0.65 + Math.sin(this.time * 3.1 + seed) * 0.35;

      // Glowing crystal base mist
      ctx.fillStyle = `rgba(168, 85, 247, ${(0.22 * glow).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(cx + ox, baseY, hw * 0.40 * sc, hh * 0.24 * sc, 0, 0, Math.PI * 2);
      ctx.fill();

      // 3 faceted glowing amethyst/cyan stalagmite crystals
      const shards = [
        { dx: -0.18, h: 0.92, w: 0.14, colL: '#a855f7', colR: '#6b21a8' },
        { dx: 0.16, h: 0.78, w: 0.13, colL: '#38bdf8', colR: '#0369a1' },
        { dx: 0.0, h: 1.24, w: 0.17, colL: '#c084fc', colR: '#7e22ce' },
      ];
      for (const sh of shards) {
        const sx = cx + ox + hw * sh.dx * sc;
        const tipY = baseY - hh * sh.h * sc;
        ctx.fillStyle = sh.colL;
        ctx.beginPath();
        ctx.moveTo(sx - hw * sh.w * sc, baseY);
        ctx.lineTo(sx, tipY);
        ctx.lineTo(sx, baseY + hh * 0.06 * sc);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = sh.colR;
        ctx.beginPath();
        ctx.moveTo(sx + hw * sh.w * sc, baseY);
        ctx.lineTo(sx, tipY);
        ctx.lineTo(sx, baseY + hh * 0.06 * sc);
        ctx.closePath();
        ctx.fill();
      }
    }

    drawPine3D(ctx, x, y, r, h) {
      // Soft ground shadow
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(x + r * 0.25, y + r * 0.12, r * 0.95, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      // Trunk
      ctx.fillStyle = '#6b4226';
      ctx.fillRect(x - r * 0.16, y - h * 0.2, r * 0.32, h * 0.24);
      // 2-tier faceted low-poly pine (left sunlit, right shaded!)
      const tiers = [
        { baseY: y - h * 0.14, topY: y - h * 0.72, w: r * 1.05 },
        { baseY: y - h * 0.44, topY: y - h * 1.05, w: r * 0.80 },
      ];
      for (const tier of tiers) {
        // Left sunlit facet
        ctx.fillStyle = '#3f8a42';
        ctx.beginPath();
        ctx.moveTo(x, tier.topY);
        ctx.lineTo(x - tier.w, tier.baseY);
        ctx.lineTo(x, tier.baseY + r * 0.22);
        ctx.closePath();
        ctx.fill();
        // Right shaded facet
        ctx.fillStyle = '#255c2b';
        ctx.beginPath();
        ctx.moveTo(x, tier.topY);
        ctx.lineTo(x + tier.w, tier.baseY);
        ctx.lineTo(x, tier.baseY + r * 0.22);
        ctx.closePath();
        ctx.fill();
      }
    }

    drawOak3D(ctx, x, y, r, h) {
      // Rounded low-poly broadleaf crown for Forest Variation 2
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(x + r * 0.22, y + r * 0.12, r * 1.0, r * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6b4226';
      ctx.fillRect(x - r * 0.18, y - h * 0.34, r * 0.36, h * 0.36);

      ctx.fillStyle = '#2d6a32';
      ctx.beginPath();
      ctx.arc(x + r * 0.34, y - h * 0.56, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4a9944';
      ctx.beginPath();
      ctx.arc(x - r * 0.22, y - h * 0.58, r * 0.76, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#5eb250';
      ctx.beginPath();
      ctx.arc(x + r * 0.02, y - h * 0.78, r * 0.64, 0, Math.PI * 2);
      ctx.fill();
    }

    drawMountain3D(ctx, cx, cy, hw, hh, compact, v2) {
      const sc = compact ? 0.68 : 1.0;
      const ox = compact ? -hw * 0.22 : 0;
      const baseY = cy + hh * 0.15;

      if (!v2) {
        const peakY = cy - hh * (1.28 * sc);
        // Secondary left peak
        ctx.fillStyle = '#7b8794';
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.34 + ox, cy - hh * 0.72 * sc);
        ctx.lineTo(cx - hw * 0.72 + ox, baseY - hh * 0.06);
        ctx.lineTo(cx - hw * 0.12 + ox, baseY + hh * 0.05);
        ctx.closePath();
        ctx.fill();

        // Main peak — sunlit left face
        ctx.fillStyle = '#9aa5b1';
        ctx.beginPath();
        ctx.moveTo(cx + ox, peakY);
        ctx.lineTo(cx - hw * 0.62 * sc + ox, baseY);
        ctx.lineTo(cx + ox, baseY + hh * 0.28 * sc);
        ctx.closePath();
        ctx.fill();

        // Main peak — cool shaded right face
        ctx.fillStyle = '#5c6773';
        ctx.beginPath();
        ctx.moveTo(cx + ox, peakY);
        ctx.lineTo(cx + hw * 0.64 * sc + ox, baseY - hh * 0.02);
        ctx.lineTo(cx + ox, baseY + hh * 0.28 * sc);
        ctx.closePath();
        ctx.fill();

        // Crisp two-tone snow cap
        const snowY = peakY + (baseY - peakY) * 0.36;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.moveTo(cx + ox, peakY);
        ctx.lineTo(cx - hw * 0.23 * sc + ox, snowY);
        ctx.lineTo(cx + ox, snowY + hh * 0.12 * sc);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(cx + ox, peakY);
        ctx.lineTo(cx + hw * 0.24 * sc + ox, snowY);
        ctx.lineTo(cx + ox, snowY + hh * 0.12 * sc);
        ctx.closePath();
        ctx.fill();
      } else {
        // Variation 2: Twin alpine ridge (right shoulder crag + scree boulders + jagged snowline)
        const peakY = cy - hh * (1.18 * sc);
        ctx.fillStyle = '#687380';
        ctx.beginPath();
        ctx.moveTo(cx + hw * 0.38 * sc + ox, cy - hh * 0.86 * sc);
        ctx.lineTo(cx + hw * 0.74 * sc + ox, baseY - hh * 0.04);
        ctx.lineTo(cx + hw * 0.12 * sc + ox, baseY + hh * 0.10);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(cx + hw * 0.38 * sc + ox, cy - hh * 0.86 * sc);
        ctx.lineTo(cx + hw * 0.26 * sc + ox, cy - hh * 0.54 * sc);
        ctx.lineTo(cx + hw * 0.50 * sc + ox, cy - hh * 0.56 * sc);
        ctx.closePath();
        ctx.fill();

        const mx = cx - hw * 0.10 * sc + ox;
        ctx.fillStyle = '#a3aeb9';
        ctx.beginPath();
        ctx.moveTo(mx, peakY);
        ctx.lineTo(mx - hw * 0.56 * sc, baseY);
        ctx.lineTo(mx, baseY + hh * 0.26 * sc);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#56616d';
        ctx.beginPath();
        ctx.moveTo(mx, peakY);
        ctx.lineTo(mx + hw * 0.54 * sc, baseY);
        ctx.lineTo(mx, baseY + hh * 0.26 * sc);
        ctx.closePath();
        ctx.fill();

        const snowY = peakY + (baseY - peakY) * 0.32;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.moveTo(mx, peakY);
        ctx.lineTo(mx - hw * 0.20 * sc, snowY + hh * 0.06 * sc);
        ctx.lineTo(mx - hw * 0.08 * sc, snowY - hh * 0.03 * sc);
        ctx.lineTo(mx, snowY + hh * 0.12 * sc);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(mx, peakY);
        ctx.lineTo(mx + hw * 0.20 * sc, snowY + hh * 0.04 * sc);
        ctx.lineTo(mx, snowY + hh * 0.12 * sc);
        ctx.closePath();
        ctx.fill();

        if (!compact) {
          ctx.fillStyle = '#737f8c';
          ctx.beginPath();
          ctx.ellipse(cx - hw * 0.34, baseY + hh * 0.12, 4.2 * this.zoom, 2.4 * this.zoom, 0, 0, Math.PI * 2);
          ctx.ellipse(cx + hw * 0.24, baseY + hh * 0.22, 3.2 * this.zoom, 1.9 * this.zoom, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    drawVolcano3D(ctx, cx, cy, hw, hh, seed, v2) {
      const baseY = cy + hh * 0.18;
      const topY = cy - hh * (v2 ? 1.08 : 1.15);
      const rimW = hw * (v2 ? 0.26 : 0.22);

      // Left basalt slope
      ctx.fillStyle = v2 ? '#443735' : '#4a3d3b';
      ctx.beginPath();
      ctx.moveTo(cx - rimW, topY + (v2 ? hh * 0.05 : 0));
      ctx.lineTo(cx - hw * 0.68, baseY);
      ctx.lineTo(cx, baseY + hh * 0.30);
      ctx.lineTo(cx, topY + hh * 0.14);
      ctx.closePath();
      ctx.fill();

      // Right dark basalt slope
      ctx.fillStyle = '#2d2423';
      ctx.beginPath();
      ctx.moveTo(cx + rimW, topY - (v2 ? hh * 0.05 : 0));
      ctx.lineTo(cx + hw * 0.68, baseY);
      ctx.lineTo(cx, baseY + hh * 0.30);
      ctx.lineTo(cx, topY + hh * 0.14);
      ctx.closePath();
      ctx.fill();

      // Pulsing glowing magma crater
      const pulse = 0.78 + Math.sin(this.time * 3.8 + seed) * 0.22;
      ctx.fillStyle = `rgba(255, 94, 20, ${pulse})`;
      ctx.beginPath();
      ctx.ellipse(cx, topY + hh * 0.03, rimW * 0.95, hh * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(254, 240, 138, ${pulse})`;
      ctx.beginPath();
      ctx.ellipse(cx, topY + hh * 0.03, rimW * 0.50, hh * 0.09, 0, 0, Math.PI * 2);
      ctx.fill();

      // Molten lava vein(s) trickling down
      ctx.strokeStyle = `rgba(255, 132, 30, ${pulse})`;
      ctx.lineWidth = Math.max(1.8, 2.5 * this.zoom);
      ctx.beginPath();
      if (!v2) {
        ctx.moveTo(cx - rimW * 0.2, topY + hh * 0.10);
        ctx.lineTo(cx - hw * 0.12, cy - hh * 0.30);
        ctx.lineTo(cx - hw * 0.04, cy + hh * 0.10);
      } else {
        ctx.moveTo(cx + rimW * 0.15, topY + hh * 0.10);
        ctx.lineTo(cx + hw * 0.14, cy - hh * 0.34);
        ctx.lineTo(cx + hw * 0.26, cy + hh * 0.02);
        ctx.moveTo(cx + hw * 0.14, cy - hh * 0.34);
        ctx.lineTo(cx + hw * 0.02, cy + hh * 0.12);
      }
      ctx.stroke();

      if (v2) {
        const puff = (((this.time * 0.55 + seed * 0.4) % 1) + 1) % 1;
        ctx.fillStyle = `rgba(60, 52, 52, ${(1 - puff) * 0.42})`;
        ctx.beginPath();
        ctx.arc(cx - puff * hw * 0.14, topY - hh * (0.18 + puff * 0.72), Math.max(1, (4 + puff * 5.5) * this.zoom), 0, Math.PI * 2);
        ctx.fill();
      }

      // Rising ember sparks
      const emberPhase = (((this.time * 0.9 + seed * 0.3) % 1) + 1) % 1;
      ctx.fillStyle = `rgba(255, 180, 60, ${1 - emberPhase})`;
      ctx.beginPath();
      ctx.arc(cx + Math.sin(this.time * 3 + seed) * hw * 0.14, topY - emberPhase * hh * 0.9, Math.max(1, 2.4 * this.zoom), 0, Math.PI * 2);
      ctx.fill();
    }

    drawDarklandsProp(ctx, cx, cy, hw, hh, tx, ty, compact, v2) {
      const sc = compact ? 0.65 : 1.0;
      if (!v2) {
        // Eerie faceted purple obsidian crystal monolith + drifting mist
        const mx = cx + (compact ? -hw * 0.36 : hw * 0.16);
        const my = cy - hh * 0.05;
        ctx.fillStyle = '#5b3ea8';
        ctx.beginPath();
        ctx.moveTo(mx, my - hh * 0.72 * sc);
        ctx.lineTo(mx - hw * 0.10 * sc, my);
        ctx.lineTo(mx, my + hh * 0.10 * sc);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#3b2478';
        ctx.beginPath();
        ctx.moveTo(mx, my - hh * 0.72 * sc);
        ctx.lineTo(mx + hw * 0.10 * sc, my);
        ctx.lineTo(mx, my + hh * 0.10 * sc);
        ctx.closePath();
        ctx.fill();
      } else {
        // Variation 2: Twin angled jagged obsidian shards + floating arcane wisp
        const ox = compact ? -hw * 0.24 : 0;
        const drawShard = (sx, sy, hScale, tilt) => {
          ctx.fillStyle = '#6d4bc4';
          ctx.beginPath();
          ctx.moveTo(sx + tilt * sc, sy - hh * hScale * sc);
          ctx.lineTo(sx - hw * 0.08 * sc, sy);
          ctx.lineTo(sx, sy + hh * 0.08 * sc);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#382074';
          ctx.beginPath();
          ctx.moveTo(sx + tilt * sc, sy - hh * hScale * sc);
          ctx.lineTo(sx + hw * 0.08 * sc, sy);
          ctx.lineTo(sx, sy + hh * 0.08 * sc);
          ctx.closePath();
          ctx.fill();
        };
        drawShard(cx - hw * 0.18 * sc + ox, cy + hh * 0.04, 0.64, -hw * 0.06);
        drawShard(cx + hw * 0.04 * sc + ox, cy - hh * 0.06, 0.44, hw * 0.09);
        const wy = cy - hh * 0.48 * sc + Math.sin(this.time * 2.6 + tx) * 3 * this.zoom;
        ctx.fillStyle = 'rgba(216, 180, 254, 0.72)';
        ctx.beginPath();
        ctx.arc(cx + hw * 0.22 * sc + ox, wy, 2.0 * this.zoom, 0, Math.PI * 2);
        ctx.fill();
      }

      const drift = Math.sin(this.time * 1.6 + tx + ty) * hw * 0.12;
      ctx.fillStyle = 'rgba(139, 92, 246, 0.16)';
      ctx.beginPath();
      ctx.ellipse(cx + drift, cy - hh * 0.15, hw * 0.42, hh * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    drawIsoBox(ctx, cx, cy, w, d, h, topCol, leftCol, rightCol) {
      // Isometric 3D prism centered at (cx, cy) bottom-center
      ctx.fillStyle = leftCol;
      ctx.beginPath();
      ctx.moveTo(cx - w, cy);
      ctx.lineTo(cx, cy + d);
      ctx.lineTo(cx, cy + d - h);
      ctx.lineTo(cx - w, cy - h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = rightCol;
      ctx.beginPath();
      ctx.moveTo(cx + w, cy);
      ctx.lineTo(cx, cy + d);
      ctx.lineTo(cx, cy + d - h);
      ctx.lineTo(cx + w, cy - h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = topCol;
      ctx.beginPath();
      ctx.moveTo(cx, cy - d - h);
      ctx.lineTo(cx + w, cy - h);
      ctx.lineTo(cx, cy + d - h);
      ctx.lineTo(cx - w, cy - h);
      ctx.closePath();
      ctx.fill();
    }

    drawObjective3D(ctx, state, tile, cx, cy, hw, hh, hasUnit) {
      const owner = tile.ownerId ? ENGINE.getPlayer(state, tile.ownerId) : null;
      const ownerFac = owner ? (ENGINE.getPlayerFactionTheme ? ENGINE.getPlayerFactionTheme(state, owner) : DATA.FACTIONS[owner.factionId]) : null;
      const color = ownerFac ? ownerFac.color : '#d4a847';
      const lightColor = ownerFac ? ownerFac.colorLight : '#fde047';

      // Glowing isometric faction territory border on tile
      this.traceDiamond(ctx, cx, cy, hw * 0.90, hh * 0.90);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, 2.8 * this.zoom);
      ctx.stroke();

      // Offset building slightly to back-left when a 3D unit is standing on it so both are clearly readable!
      const bx = hasUnit ? cx - hw * 0.34 : cx;
      const by = hasUnit ? cy - hh * 0.22 : cy + hh * 0.04;
      const sc = hasUnit ? 0.62 : 1.0;

      // Helper for crisp 3D two-tone pyramidal roof on top of an isometric building
      const drawIsoRoof = (rx, ry, rw, rh, peakH, colL, colR) => {
        ctx.fillStyle = colL;
        ctx.beginPath();
        ctx.moveTo(rx, ry - peakH);
        ctx.lineTo(rx - rw * 1.12, ry);
        ctx.lineTo(rx, ry + rh * 1.08);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = colR;
        ctx.beginPath();
        ctx.moveTo(rx, ry - peakH);
        ctx.lineTo(rx + rw * 1.12, ry);
        ctx.lineTo(rx, ry + rh * 1.08);
        ctx.closePath();
        ctx.fill();
      };

      if (tile.objective === 'capital') {
        // Grand 3D Faction-Themed Royal Citadel!
        const fid = owner ? owner.factionId : 'saxons';
        const roofDark = shadeHex(color, -34);
        const roofMid = shadeHex(color, -14);
        const tFlick = 0.8 + Math.sin(this.time * 6.5 + tile.x) * 0.2;
        const wave = Math.sin(this.time * 4 + tile.x) * hw * 0.045;
        let poleBase = by - hh * 1.77 * sc;
        let poleTop = by - hh * 2.22 * sc;

        // Shared helper for the tall Golden Flagpole & Waving Swallowtail Royal Banner
        const drawRoyalBanner = (px, pBase, pTop, stripeCol) => {
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = Math.max(1.4, 2.0 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(px, pBase);
          ctx.lineTo(px, pTop);
          ctx.stroke();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(px, pTop, Math.max(1.6, 2.3 * this.zoom * sc), 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(px, pTop + hh * 0.02 * sc);
          ctx.lineTo(px + hw * 0.34 * sc, pTop + hh * 0.07 * sc + wave);
          ctx.lineTo(px + hw * 0.24 * sc, pTop + hh * 0.16 * sc + wave * 0.7);
          ctx.lineTo(px + hw * 0.34 * sc, pTop + hh * 0.25 * sc + wave);
          ctx.lineTo(px, pTop + hh * 0.28 * sc);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = stripeCol || '#fde047';
          ctx.lineWidth = Math.max(1, 1.4 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(px + hw * 0.02 * sc, pTop + hh * 0.15 * sc);
          ctx.lineTo(px + hw * 0.23 * sc, pTop + hh * 0.16 * sc + wave * 0.7);
          ctx.stroke();
        };

        if (fid === 'denmark') {
          // 🪓 DENMARK: Snow-Dusted Nordic Timber Mead-Hall Citadel with Dragon Finials & Palisade Shields
          this.traceDiamond(ctx, bx, by + hh * 0.08 * sc, hw * 0.76 * sc, hh * 0.76 * sc);
          ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
          ctx.fill();
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom * sc);
          ctx.stroke();

          // Timber palisade corner watch-posts
          for (const [dx, dy, h] of [[-0.36, -0.14, 0.78], [0.36, -0.14, 0.78], [-0.42, 0.16, 0.42], [0.42, 0.16, 0.42]]) {
            this.drawIsoBox(ctx, bx + hw * dx * sc, by + hh * dy * sc, hw * 0.10 * sc, hh * 0.10 * sc, hh * h * sc, '#92582e', '#78350f', '#451a03');
            drawIsoRoof(bx + hw * dx * sc, by + hh * (dy - h) * sc, hw * 0.11 * sc, hh * 0.11 * sc, hh * 0.26 * sc, '#f1f5f9', color);
          }

          // Grand Viking Timber Longhouse Mead-Hall base
          this.drawIsoBox(ctx, bx, by + hh * 0.05 * sc, hw * 0.42 * sc, hh * 0.34 * sc, hh * 0.56 * sc, '#9a5b2c', '#7c431c', '#52290e');
          // Steep snow-dusted Viking gable roof
          drawIsoRoof(bx, by - hh * 0.51 * sc, hw * 0.45 * sc, hh * 0.37 * sc, hh * 0.52 * sc, color, roofDark);
          // Snow-capped ridge highlight
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = Math.max(1.5, 2.2 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(bx - hw * 0.28 * sc, by - hh * 0.76 * sc);
          ctx.lineTo(bx, by - hh * 1.03 * sc);
          ctx.lineTo(bx + hw * 0.28 * sc, by - hh * 0.76 * sc);
          ctx.stroke();

          // Upper Chieftain Watchtower behind the hall
          this.drawIsoBox(ctx, bx, by - hh * 0.84 * sc, hw * 0.21 * sc, hh * 0.21 * sc, hh * 0.48 * sc, '#854d27', '#6b3a19', '#451a03');
          drawIsoRoof(bx, by - hh * 1.32 * sc, hw * 0.23 * sc, hh * 0.23 * sc, hh * 0.48 * sc, lightColor, roofDark);

          // Crossed Golden Dragon-Head Ridge Finials on the roof peak
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = Math.max(1.4, 2.0 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(bx - hw * 0.12 * sc, by - hh * 1.66 * sc);
          ctx.quadraticCurveTo(bx, by - hh * 1.88 * sc, bx + hw * 0.12 * sc, by - hh * 1.66 * sc);
          ctx.stroke();

          // Warm roaring mead-hall hearth doorway & painted round shields on the timber wall
          const gx = bx - hw * 0.21 * sc;
          const gy = by + hh * 0.14 * sc;
          ctx.fillStyle = `rgba(251, 146, 60, ${tFlick})`;
          ctx.beginPath();
          ctx.moveTo(gx - hw * 0.08 * sc, gy);
          ctx.lineTo(gx - hw * 0.08 * sc, gy - hh * 0.22 * sc);
          ctx.quadraticCurveTo(gx, gy - hh * 0.34 * sc, gx + hw * 0.08 * sc, gy - hh * 0.22 * sc);
          ctx.lineTo(gx + hw * 0.08 * sc, gy);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#451a03';
          ctx.lineWidth = Math.max(1.1, 1.5 * this.zoom * sc);
          ctx.stroke();

          // Row of 3 miniature round Viking shields mounted along the right hall wall
          for (let i = 0; i < 3; i++) {
            const sx = bx + hw * (0.10 + i * 0.10) * sc;
            const sy = by + hh * (0.04 - i * 0.05) * sc;
            ctx.fillStyle = i % 2 === 0 ? color : '#f8fafc';
            ctx.beginPath();
            ctx.arc(sx, sy, Math.max(2.0, hw * 0.048 * sc), 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = Math.max(0.8, 1.1 * this.zoom * sc);
            ctx.stroke();
          }
          poleBase = by - hh * 1.80 * sc;
          poleTop = by - hh * 2.24 * sc;
          drawRoyalBanner(bx, poleBase, poleTop, '#f8fafc');
        } else if (fid === 'romans') {
          // 🦅 ROMANS: Imperial White Marble Colonnade Citadel with Triumphal Pillars & Golden Cupola
          this.traceDiamond(ctx, bx, by + hh * 0.08 * sc, hw * 0.78 * sc, hh * 0.78 * sc);
          ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
          ctx.fill();
          ctx.strokeStyle = '#b45309';
          ctx.lineWidth = Math.max(1.3, 1.9 * this.zoom * sc);
          ctx.stroke();
          this.traceDiamond(ctx, bx, by + hh * 0.06 * sc, hw * 0.62 * sc, hh * 0.62 * sc);
          ctx.strokeStyle = 'rgba(185, 28, 28, 0.55)';
          ctx.lineWidth = Math.max(1, 1.3 * this.zoom * sc);
          ctx.stroke();

          // Twin flanking marble triumphal columns topped with burning golden braziers
          for (const side of [-1, 1]) {
            const tx = bx + side * hw * 0.37 * sc;
            const ty = by - hh * 0.08 * sc;
            this.drawIsoBox(ctx, tx, ty, hw * 0.10 * sc, hh * 0.10 * sc, hh * 0.92 * sc, '#ffffff', '#e2e8f0', '#cbd5e1');
            this.drawIsoBox(ctx, tx, ty - hh * 0.92 * sc, hw * 0.12 * sc, hh * 0.12 * sc, hh * 0.10 * sc, '#fde68a', '#eab308', '#a16207');
            ctx.fillStyle = `rgba(251, 146, 60, ${tFlick})`;
            ctx.beginPath();
            ctx.arc(tx, ty - hh * 1.07 * sc, Math.max(2.0, hw * 0.055 * sc), 0, Math.PI * 2);
            ctx.fill();
          }

          // Stepped white marble Imperial Basilica base
          this.drawIsoBox(ctx, bx, by + hh * 0.05 * sc, hw * 0.42 * sc, hh * 0.42 * sc, hh * 0.58 * sc, '#ffffff', '#f1f5f9', '#cbd5e1');
          // Crimson & gold cornice entablature
          this.drawIsoBox(ctx, bx, by - hh * 0.53 * sc, hw * 0.44 * sc, hh * 0.44 * sc, hh * 0.11 * sc, lightColor, color, roofDark);
          // Fluted colonnade arches on both visible walls
          ctx.fillStyle = '#334155';
          for (let i = 0; i < 3; i++) {
            const lx = bx - hw * (0.31 - i * 0.10) * sc;
            const ly = by + hh * (0.04 + i * 0.055) * sc;
            ctx.fillRect(lx, ly - hh * 0.30 * sc, Math.max(1.8, hw * 0.045 * sc), Math.max(3, hh * 0.24 * sc));
            const rx = bx + hw * (0.08 + i * 0.10) * sc;
            const ry = by + hh * (0.14 - i * 0.055) * sc;
            ctx.fillRect(rx, ry - hh * 0.30 * sc, Math.max(1.8, hw * 0.045 * sc), Math.max(3, hh * 0.24 * sc));
          }

          // Upper Pantheon-style Marble Rotunda + Crimson-and-Gold Dome
          this.drawIsoBox(ctx, bx, by - hh * 0.64 * sc, hw * 0.26 * sc, hh * 0.26 * sc, hh * 0.46 * sc, '#ffffff', '#e2e8f0', '#cbd5e1');
          this.drawIsoBox(ctx, bx, by - hh * 1.10 * sc, hw * 0.28 * sc, hh * 0.28 * sc, hh * 0.08 * sc, '#fef08a', '#eab308', '#a16207');
          // Domed imperial roof
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.ellipse(bx, by - hh * 1.18 * sc, hw * 0.28 * sc, hh * 0.48 * sc, 0, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom * sc);
          ctx.stroke();

          // Front marble pedestals
          for (const side of [-1, 1]) {
            this.drawIsoBox(ctx, bx + side * hw * 0.42 * sc, by + hh * 0.16 * sc, hw * 0.09 * sc, hh * 0.09 * sc, hh * 0.36 * sc, '#ffffff', '#e2e8f0', '#cbd5e1');
            this.drawIsoBox(ctx, bx + side * hw * 0.42 * sc, by - hh * 0.20 * sc, hw * 0.10 * sc, hh * 0.10 * sc, hh * 0.08 * sc, '#fde047', '#ca8a04', '#854d0e');
          }

          poleBase = by - hh * 1.66 * sc;
          poleTop = by - hh * 2.18 * sc;
          drawRoyalBanner(bx, poleBase, poleTop, '#fde047');
        } else if (fid === 'greeks') {
          // ⚡ GREEKS: White & Sapphire Parthenon Acropolis Citadel with Doric Columns & Lightning Pediment
          this.traceDiamond(ctx, bx, by + hh * 0.09 * sc, hw * 0.78 * sc, hh * 0.78 * sc);
          ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1.3, 1.9 * this.zoom * sc);
          ctx.stroke();

          // Stepped Acropolis Marble Stylobate
          this.drawIsoBox(ctx, bx, by + hh * 0.08 * sc, hw * 0.50 * sc, hh * 0.50 * sc, hh * 0.18 * sc, '#f8fafc', '#e2e8f0', '#cbd5e1');
          // Inner sapphire cella temple core
          this.drawIsoBox(ctx, bx, by - hh * 0.10 * sc, hw * 0.34 * sc, hh * 0.34 * sc, hh * 0.68 * sc, '#1e3a8a', '#1d4ed8', '#172554');

          // Crisp white Doric marble columns encircling the front colonnade
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = Math.max(0.8, 1.0 * this.zoom * sc);
          for (let i = 0; i < 4; i++) {
            const t = i / 3;
            const lx = bx - hw * (0.40 - t * 0.36) * sc;
            const ly = by - hh * (0.08 - t * 0.22) * sc;
            ctx.fillRect(lx - hw * 0.024 * sc, ly - hh * 0.68 * sc, Math.max(2.0, hw * 0.048 * sc), hh * 0.68 * sc);
            const rx = bx + hw * (0.04 + t * 0.36) * sc;
            const ry = by + hh * (0.14 - t * 0.22) * sc;
            ctx.fillRect(rx - hw * 0.024 * sc, ry - hh * 0.68 * sc, Math.max(2.0, hw * 0.048 * sc), hh * 0.68 * sc);
          }

          // Golden-trimmed Greek Frieze Entablature
          this.drawIsoBox(ctx, bx, by - hh * 0.78 * sc, hw * 0.44 * sc, hh * 0.44 * sc, hh * 0.14 * sc, '#fef08a', '#eab308', '#ca8a04');
          // Classic Aegean Sapphire Pediment Roof
          drawIsoRoof(bx, by - hh * 0.92 * sc, hw * 0.46 * sc, hh * 0.46 * sc, hh * 0.48 * sc, lightColor, color);

          // Upper Olympus Sanctuary Shrine + Lightning Crest
          this.drawIsoBox(ctx, bx, by - hh * 1.24 * sc, hw * 0.20 * sc, hh * 0.20 * sc, hh * 0.36 * sc, '#ffffff', '#e2e8f0', '#cbd5e1');
          drawIsoRoof(bx, by - hh * 1.60 * sc, hw * 0.22 * sc, hh * 0.22 * sc, hh * 0.28 * sc, '#38bdf8', '#1d4ed8');

          // Glowing golden lightning bolt sigil on the front pediment
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = Math.max(1.4, 2.0 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(bx + hw * 0.03 * sc, by - hh * 1.22 * sc);
          ctx.lineTo(bx - hw * 0.04 * sc, by - hh * 1.04 * sc);
          ctx.lineTo(bx + hw * 0.03 * sc, by - hh * 1.02 * sc);
          ctx.lineTo(bx - hw * 0.03 * sc, by - hh * 0.86 * sc);
          ctx.stroke();

          // Flanking marble tripod pillars
          for (const side of [-1, 1]) {
            this.drawIsoBox(ctx, bx + side * hw * 0.44 * sc, by + hh * 0.10 * sc, hw * 0.08 * sc, hh * 0.08 * sc, hh * 0.46 * sc, '#ffffff', '#cbd5e1', '#94a3b8');
            ctx.fillStyle = '#38bdf8';
            ctx.beginPath();
            ctx.arc(bx + side * hw * 0.44 * sc, by - hh * 0.40 * sc, Math.max(1.8, hw * 0.048 * sc), 0, Math.PI * 2);
            ctx.fill();
          }

          poleBase = by - hh * 1.88 * sc;
          poleTop = by - hh * 2.30 * sc;
          drawRoyalBanner(bx, poleBase, poleTop, '#fde047');
        } else if (fid === 'druids') {
          // 🌿 DRUIDS: Living Great Tree Sanctuary Citadel with Standing Stones & Glowing Emerald Canopy
          this.traceDiamond(ctx, bx, by + hh * 0.08 * sc, hw * 0.78 * sc, hh * 0.78 * sc);
          ctx.fillStyle = 'rgba(22, 101, 52, 0.52)';
          ctx.fill();
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = Math.max(1.3, 1.8 * this.zoom * sc);
          ctx.stroke();

          // Ring of mossy Celtic standing stones around the sacred glade
          for (const [dx, dy, h] of [[-0.44, 0.06, 0.48], [0.44, 0.06, 0.48], [-0.36, -0.18, 0.56], [0.36, -0.18, 0.56]]) {
            this.drawIsoBox(ctx, bx + hw * dx * sc, by + hh * dy * sc, hw * 0.08 * sc, hh * 0.08 * sc, hh * h * sc, '#94a3b8', '#64748b', '#475569');
            ctx.fillStyle = '#22c55e';
            ctx.beginPath();
            ctx.ellipse(bx + hw * dx * sc, by + hh * (dy - h) * sc, hw * 0.09 * sc, hh * 0.07 * sc, 0, 0, Math.PI * 2);
            ctx.fill();
          }

          // Moss-draped Carved Stone Sanctum Base woven into giant roots
          this.drawIsoBox(ctx, bx, by + hh * 0.04 * sc, hw * 0.36 * sc, hh * 0.36 * sc, hh * 0.48 * sc, '#86efac', '#64748b', '#475569');
          // Gnarled Ancient Great-Oak Trunk rising out of the stone sanctum
          this.drawIsoBox(ctx, bx, by - hh * 0.36 * sc, hw * 0.22 * sc, hh * 0.22 * sc, hh * 0.78 * sc, '#78350f', '#5c2b0e', '#3f1d09');

          // Glowing Emerald Spirit Archway at the base of the Great Tree
          const gx = bx - hw * 0.18 * sc;
          const gy = by + hh * 0.14 * sc;
          ctx.fillStyle = `rgba(74, 222, 128, ${tFlick})`;
          ctx.beginPath();
          ctx.moveTo(gx - hw * 0.08 * sc, gy);
          ctx.lineTo(gx - hw * 0.08 * sc, gy - hh * 0.22 * sc);
          ctx.quadraticCurveTo(gx, gy - hh * 0.36 * sc, gx + hw * 0.08 * sc, gy - hh * 0.22 * sc);
          ctx.lineTo(gx + hw * 0.08 * sc, gy);
          ctx.closePath();
          ctx.fill();

          // Lush Multi-Tiered Emerald & Sunlit-Jade Great Tree Canopy Crown!
          const lobes = [
            [-0.24, -1.04, 0.26, 0.28, '#15803d'],
            [0.24, -1.04, 0.26, 0.28, '#166534'],
            [0.0, -1.12, 0.34, 0.34, '#16a34a'],
            [-0.14, -1.36, 0.26, 0.26, '#22c55e'],
            [0.14, -1.36, 0.24, 0.25, '#16a34a'],
            [0.0, -1.54, 0.24, 0.24, '#4ade80']
          ];
          for (const [lx, ly, rw, rh, col] of lobes) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.ellipse(bx + hw * lx * sc, by + hh * ly * sc, Math.max(2, hw * rw * sc), Math.max(2, hh * rh * sc), 0, 0, Math.PI * 2);
            ctx.fill();
          }
          // Drifting glowing forest spirit motes
          ctx.fillStyle = `rgba(187, 247, 208, ${tFlick})`;
          for (let i = 0; i < 4; i++) {
            const a = this.time * 1.8 + i * 1.6;
            ctx.beginPath();
            ctx.arc(bx + Math.cos(a) * hw * 0.30 * sc, by - hh * (1.15 + Math.sin(a * 1.3) * 0.24) * sc, Math.max(1.3, 1.8 * this.zoom * sc), 0, Math.PI * 2);
            ctx.fill();
          }

          poleBase = by - hh * 1.72 * sc;
          poleTop = by - hh * 2.22 * sc;
          drawRoyalBanner(bx, poleBase, poleTop, '#86efac');
        } else if (fid === 'puebloans') {
          // ⛰️ PUEBLOANS: Stepped Sun-Baked Terracotta Adobe Mesa Palace with Viga Beams & Turquoise Trim
          this.traceDiamond(ctx, bx, by + hh * 0.08 * sc, hw * 0.78 * sc, hh * 0.78 * sc);
          ctx.fillStyle = 'rgba(217, 119, 6, 0.42)';
          ctx.fill();
          ctx.strokeStyle = '#14b8a6';
          ctx.lineWidth = Math.max(1.3, 1.9 * this.zoom * sc);
          ctx.stroke();

          // Tier 1: Wide Terracotta Adobe Courtyard Base
          this.drawIsoBox(ctx, bx, by + hh * 0.06 * sc, hw * 0.48 * sc, hh * 0.46 * sc, hh * 0.44 * sc, '#f2a46b', '#d97742', '#b4532a');
          // Turquoise ceremonial band along Tier 1 parapet
          this.drawIsoBox(ctx, bx, by - hh * 0.34 * sc, hw * 0.49 * sc, hh * 0.47 * sc, hh * 0.08 * sc, '#5eead4', '#14b8a6', '#0f766e');

          // Side circular Kiva Sanctuary Bastion
          this.drawIsoBox(ctx, bx + hw * 0.42 * sc, by + hh * 0.14 * sc, hw * 0.14 * sc, hh * 0.14 * sc, hh * 0.34 * sc, '#f2a46b', '#d97742', '#9a3412');

          // Tier 2: Stepped Middle Adobe Palace Story
          this.drawIsoBox(ctx, bx - hw * 0.03 * sc, by - hh * 0.42 * sc, hw * 0.33 * sc, hh * 0.31 * sc, hh * 0.44 * sc, '#f5b07c', '#e08248', '#b4532a');
          // Tier 3: Upper Sun-Watch Adobe Tower
          this.drawIsoBox(ctx, bx - hw * 0.04 * sc, by - hh * 0.86 * sc, hw * 0.20 * sc, hh * 0.20 * sc, hh * 0.44 * sc, '#fbbf8b', '#e08248', '#9a3412');
          // Turquoise crowning cornice
          this.drawIsoBox(ctx, bx - hw * 0.04 * sc, by - hh * 1.24 * sc, hw * 0.21 * sc, hh * 0.21 * sc, hh * 0.08 * sc, '#5eead4', '#14b8a6', '#0f766e');

          // Protruding dark-timber Viga roof beams + warm glowing recessed adobe windows
          ctx.fillStyle = '#451a03';
          for (let i = 0; i < 4; i++) {
            ctx.fillRect(bx - hw * (0.34 - i * 0.09) * sc, by - hh * (0.28 - i * 0.04) * sc, Math.max(1.8, hw * 0.04 * sc), Math.max(1.5, hh * 0.05 * sc));
            ctx.fillRect(bx + hw * (0.06 + i * 0.09) * sc, by - hh * (0.16 + i * 0.04) * sc, Math.max(1.8, hw * 0.04 * sc), Math.max(1.5, hh * 0.05 * sc));
          }
          // Warm glowing hearth windows
          ctx.fillStyle = `rgba(254, 240, 138, ${tFlick})`;
          ctx.fillRect(bx - hw * 0.26 * sc, by - hh * 0.14 * sc, Math.max(2, hw * 0.06 * sc), Math.max(2.6, hh * 0.12 * sc));
          ctx.fillRect(bx + hw * 0.14 * sc, by - hh * 0.64 * sc, Math.max(2, hw * 0.055 * sc), Math.max(2.4, hh * 0.11 * sc));
          ctx.fillRect(bx - hw * 0.12 * sc, by - hh * 1.08 * sc, Math.max(1.8, hw * 0.05 * sc), Math.max(2.2, hh * 0.10 * sc));

          // Signature wooden pueblo ladders leaning up the terraced walls
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = Math.max(1.1, 1.5 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(bx - hw * 0.10 * sc, by + hh * 0.14 * sc);
          ctx.lineTo(bx - hw * 0.06 * sc, by - hh * 0.44 * sc);
          ctx.moveTo(bx - hw * 0.04 * sc, by + hh * 0.16 * sc);
          ctx.lineTo(bx, by - hh * 0.42 * sc);
          ctx.stroke();

          poleBase = by - hh * 1.32 * sc;
          poleTop = by - hh * 2.16 * sc;
          drawRoyalBanner(bx - hw * 0.04 * sc, poleBase, poleTop, '#5eead4');
        } else {
          // 🗡️ SAXONS (and default): Ironbound Dark-Stone Royal Keep Fortress with Twin Turrets & Portcullis
          this.traceDiamond(ctx, bx, by + hh * 0.08 * sc, hw * 0.76 * sc, hh * 0.76 * sc);
          ctx.fillStyle = 'rgba(100, 116, 139, 0.76)';
          ctx.fill();
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = Math.max(1.2, 1.8 * this.zoom * sc);
          ctx.stroke();

          this.traceDiamond(ctx, bx, by + hh * 0.06 * sc, hw * 0.60 * sc, hh * 0.60 * sc);
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
          ctx.lineWidth = Math.max(1, 1.2 * this.zoom * sc);
          ctx.stroke();

          const drawTurret = (tx, ty, tw, td, th, spireH) => {
            this.drawIsoBox(ctx, tx, ty, tw, td, th, '#cbd5e1', '#94a3b8', '#64748b');
            this.drawIsoBox(ctx, tx, ty - th * 0.88, tw * 1.10, td * 1.10, th * 0.12, '#fde68a', '#eab308', '#ca8a04');
            drawIsoRoof(tx, ty - th, tw * 1.05, td * 1.05, spireH, color, roofDark);
            ctx.fillStyle = '#fde047';
            ctx.beginPath();
            ctx.arc(tx, ty - th - spireH, Math.max(1.4, 2.0 * this.zoom * sc), 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(tx - tw * 0.48, ty - th * 0.58, Math.max(1.4, tw * 0.28), Math.max(2.2, th * 0.16));
          };

          drawTurret(bx - hw * 0.34 * sc, by - hh * 0.14 * sc, hw * 0.13 * sc, hh * 0.13 * sc, hh * 1.04 * sc, hh * 0.44 * sc);
          drawTurret(bx + hw * 0.34 * sc, by - hh * 0.14 * sc, hw * 0.13 * sc, hh * 0.13 * sc, hh * 1.04 * sc, hh * 0.44 * sc);

          // Lower Fortress Keep Body
          this.drawIsoBox(ctx, bx, by + hh * 0.04 * sc, hw * 0.38 * sc, hh * 0.38 * sc, hh * 0.64 * sc, '#cbd5e1', '#94a3b8', '#64748b');
          this.drawIsoBox(ctx, bx, by - hh * 0.56 * sc, hw * 0.40 * sc, hh * 0.40 * sc, hh * 0.10 * sc, '#e2e8f0', '#94a3b8', '#475569');

          // Grand arched iron portcullis gatehouse + glowing torch sconces
          const gx = bx - hw * 0.21 * sc;
          const gy = by + hh * 0.14 * sc;
          ctx.fillStyle = '#1e293b';
          ctx.beginPath();
          ctx.moveTo(gx - hw * 0.08 * sc, gy);
          ctx.lineTo(gx - hw * 0.08 * sc, gy - hh * 0.20 * sc);
          ctx.quadraticCurveTo(gx, gy - hh * 0.34 * sc, gx + hw * 0.08 * sc, gy - hh * 0.20 * sc);
          ctx.lineTo(gx + hw * 0.08 * sc, gy);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#eab308';
          ctx.lineWidth = Math.max(1, 1.3 * this.zoom * sc);
          ctx.stroke();

          ctx.fillStyle = `rgba(251, 191, 36, ${tFlick})`;
          ctx.beginPath();
          ctx.arc(gx - hw * 0.11 * sc, gy - hh * 0.16 * sc, Math.max(1.3, 1.9 * this.zoom * sc), 0, Math.PI * 2);
          ctx.arc(gx + hw * 0.11 * sc, gy - hh * 0.12 * sc, Math.max(1.3, 1.9 * this.zoom * sc), 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#fef08a';
          ctx.fillRect(bx + hw * 0.10 * sc, by - hh * 0.28 * sc, Math.max(1.8, hw * 0.055 * sc), Math.max(2.6, hh * 0.14 * sc));
          ctx.fillRect(bx + hw * 0.22 * sc, by - hh * 0.34 * sc, Math.max(1.8, hw * 0.055 * sc), Math.max(2.6, hh * 0.14 * sc));

          // Upper Royal Keep Tower
          this.drawIsoBox(ctx, bx, by - hh * 0.64 * sc, hw * 0.23 * sc, hh * 0.23 * sc, hh * 0.54 * sc, '#e2e8f0', '#94a3b8', '#64748b');
          this.drawIsoBox(ctx, bx, by - hh * 1.12 * sc, hw * 0.25 * sc, hh * 0.25 * sc, hh * 0.09 * sc, '#fef08a', '#eab308', '#a16207');
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(bx - hw * 0.13 * sc, by - hh * 0.94 * sc, Math.max(1.8, hw * 0.055 * sc), Math.max(2.6, hh * 0.14 * sc));
          ctx.fillRect(bx + hw * 0.08 * sc, by - hh * 0.94 * sc, Math.max(1.8, hw * 0.055 * sc), Math.max(2.6, hh * 0.14 * sc));

          drawIsoRoof(bx, by - hh * 1.21 * sc, hw * 0.25 * sc, hh * 0.25 * sc, hh * 0.56 * sc, lightColor, roofMid);
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.lineWidth = Math.max(1, 1.2 * this.zoom * sc);
          ctx.beginPath();
          ctx.moveTo(bx, by - hh * 1.77 * sc);
          ctx.lineTo(bx, by - hh * 0.94 * sc);
          ctx.stroke();

          // Front flanking low corner bastions
          this.drawIsoBox(ctx, bx - hw * 0.42 * sc, by + hh * 0.16 * sc, hw * 0.11 * sc, hh * 0.11 * sc, hh * 0.44 * sc, '#cbd5e1', '#94a3b8', '#64748b');
          drawIsoRoof(bx - hw * 0.42 * sc, by - hh * 0.28 * sc, hw * 0.11 * sc, hh * 0.11 * sc, hh * 0.22 * sc, color, roofDark);
          this.drawIsoBox(ctx, bx + hw * 0.42 * sc, by + hh * 0.16 * sc, hw * 0.11 * sc, hh * 0.11 * sc, hh * 0.44 * sc, '#cbd5e1', '#94a3b8', '#64748b');
          drawIsoRoof(bx + hw * 0.42 * sc, by - hh * 0.28 * sc, hw * 0.11 * sc, hh * 0.11 * sc, hh * 0.22 * sc, color, roofDark);

          drawRoyalBanner(bx, poleBase, poleTop, '#fde047');
        }
      } else if (tile.objective === 'village') {
        // Developed 3D Fortified Town: Cobblestone Plaza + Central Town Hall + 2 Flanking Timber Houses + Warm Windows + Pennant!
        const roofMain = owner ? color : '#b84a32';
        const roofDark = owner ? shadeHex(color, -32) : '#84311e';
        const roofAlt = owner ? lightColor : '#c96f38';
        const roofAltDark = owner ? shadeHex(color, -18) : '#964b20';

        // Cobblestone town foundation plaza (grounds the settlement like a mini-capital)
        this.traceDiamond(ctx, bx, by + hh * 0.04 * sc, hw * 0.62 * sc, hh * 0.62 * sc);
        ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.65)';
        ctx.lineWidth = Math.max(1, 1.3 * this.zoom * sc);
        ctx.stroke();

        // 1. Back-left flanking timber cottage
        const h1x = bx - hw * 0.27 * sc;
        const h1y = by - hh * 0.02 * sc;
        this.drawIsoBox(ctx, h1x, h1y, hw * 0.18 * sc, hh * 0.18 * sc, hh * 0.42 * sc, '#f5ebd8', '#e0d0b4', '#bba484');
        drawIsoRoof(h1x, h1y - hh * 0.42 * sc, hw * 0.18 * sc, hh * 0.18 * sc, hh * 0.34 * sc, roofAlt, roofAltDark);
        // Warm glowing window on left cottage
        ctx.fillStyle = '#fde047';
        ctx.fillRect(h1x - hw * 0.11 * sc, h1y - hh * 0.22 * sc, Math.max(1.5, hw * 0.055 * sc), Math.max(2, hh * 0.11 * sc));

        // 2. Central Stone-and-Timber Town Hall (larger, taller centerpiece closer to a Capital keep)
        const hx = bx + hw * 0.01 * sc;
        const hy = by - hh * 0.06 * sc;
        // Stone lower foundation + plaster upper story
        this.drawIsoBox(ctx, hx, hy, hw * 0.27 * sc, hh * 0.27 * sc, hh * 0.24 * sc, '#cbd5e1', '#94a3b8', '#64748b');
        this.drawIsoBox(ctx, hx, hy - hh * 0.24 * sc, hw * 0.25 * sc, hh * 0.25 * sc, hh * 0.42 * sc, '#f8efe0', '#e5d4b8', '#c2aa89');
        // Shaded 3D peaked hall roof
        drawIsoRoof(hx, hy - hh * 0.66 * sc, hw * 0.26 * sc, hh * 0.26 * sc, hh * 0.48 * sc, roofMain, roofDark);
        // Stone chimney beside roof peak
        this.drawIsoBox(ctx, hx + hw * 0.13 * sc, hy - hh * 0.80 * sc, hw * 0.055 * sc, hh * 0.055 * sc, hh * 0.22 * sc, '#cbd5e1', '#94a3b8', '#64748b');
        // Arched oak doorway & warm lantern windows on Town Hall
        ctx.fillStyle = '#5c3a21';
        ctx.fillRect(hx - hw * 0.14 * sc, hy - hh * 0.03 * sc, Math.max(2, hw * 0.07 * sc), Math.max(2.5, hh * 0.17 * sc));
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(hx - hw * 0.15 * sc, hy - hh * 0.44 * sc, Math.max(1.8, hw * 0.06 * sc), Math.max(2, hh * 0.11 * sc));
        ctx.fillRect(hx + hw * 0.09 * sc, hy - hh * 0.44 * sc, Math.max(1.8, hw * 0.06 * sc), Math.max(2, hh * 0.11 * sc));

        // Town Hall waving pennant banner (shorter than Capital's royal spire, clearly signals ownership)
        const vWave = Math.sin(this.time * 4.2 + tile.x) * hw * 0.03;
        const poleTopY = hy - hh * 1.44 * sc;
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = Math.max(1.1, 1.5 * this.zoom * sc);
        ctx.beginPath();
        ctx.moveTo(hx, hy - hh * 1.12 * sc);
        ctx.lineTo(hx, poleTopY);
        ctx.stroke();
        ctx.fillStyle = owner ? lightColor : '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(hx, poleTopY);
        ctx.lineTo(hx + hw * 0.22 * sc, poleTopY + hh * 0.10 * sc + vWave);
        ctx.lineTo(hx, poleTopY + hh * 0.20 * sc);
        ctx.closePath();
        ctx.fill();

        // 3. Front-right flanking cottage
        const h2x = bx + hw * 0.25 * sc;
        const h2y = by + hh * 0.14 * sc;
        this.drawIsoBox(ctx, h2x, h2y, hw * 0.18 * sc, hh * 0.18 * sc, hh * 0.36 * sc, '#f5ebd8', '#e0d0b4', '#bba484');
        drawIsoRoof(h2x, h2y - hh * 0.36 * sc, hw * 0.18 * sc, hh * 0.18 * sc, hh * 0.32 * sc, roofMain, roofDark);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(h2x + hw * 0.05 * sc, h2y - hh * 0.15 * sc, Math.max(1.5, hw * 0.055 * sc), Math.max(2, hh * 0.10 * sc));
      } else if (tile.objective === 'forge') {
        const isDarkSite = tile.terrain === 'darklands' || (() => {
          let dc = 0;
          for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
            if (!ox && !oy) continue;
            const nt = state && state.tiles ? state.tiles[`${tile.x + ox},${tile.y + oy}`] : null;
            if (nt && nt.terrain === 'darklands') dc++;
          }
          return dc >= 4;
        })();
        if (isDarkSite) {
          this.drawIsoBox(ctx, bx, by, hw * 0.28 * sc, hh * 0.28 * sc, hh * 0.44 * sc, '#4c3d5e', '#352847', '#211830');
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.arc(bx - hw * 0.10 * sc, by - hh * 0.10 * sc, hw * 0.095 * sc, Math.PI, 0);
          ctx.fill();
          this.drawIsoBox(ctx, bx + hw * 0.12 * sc, by - hh * 0.42 * sc, hw * 0.08 * sc, hh * 0.08 * sc, hh * 0.38 * sc, '#3b2e4d', '#281d38', '#160f24');
        } else {
          this.drawIsoBox(ctx, bx, by, hw * 0.28 * sc, hh * 0.28 * sc, hh * 0.44 * sc, '#64748b', '#475569', '#334155');
          // Glowing hearth furnace
          ctx.fillStyle = '#fb923c';
          ctx.beginPath();
          ctx.arc(bx - hw * 0.10 * sc, by - hh * 0.10 * sc, hw * 0.09 * sc, Math.PI, 0);
          ctx.fill();
          // Chimney
          this.drawIsoBox(ctx, bx + hw * 0.12 * sc, by - hh * 0.42 * sc, hw * 0.08 * sc, hh * 0.08 * sc, hh * 0.38 * sc, '#475569', '#334155', '#1e293b');
        }
      } else if (tile.objective === 'watchtower') {
        const isDarkTower = tile.terrain === 'darklands' || (() => {
          let dc = 0;
          for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
            if (!ox && !oy) continue;
            const nt = state && state.tiles ? state.tiles[`${tile.x + ox},${tile.y + oy}`] : null;
            if (nt && nt.terrain === 'darklands') dc++;
          }
          return dc >= 4;
        })();

        if (isDarkTower) {
          // Darklands Obsidian Shadow Watchtower: stepped basalt plinth, gothic dark-amethyst spire, glowing violet arcane brazier
          const pulse = 0.78 + 0.22 * Math.sin(this.time * 5.2 + tile.x * 1.7 + tile.y);
          // Stepped dark obsidian base
          this.drawIsoBox(ctx, bx, by + hh * 0.04 * sc, hw * 0.28 * sc, hh * 0.28 * sc, hh * 0.16 * sc, '#3b2d52', '#261b3a', '#160e26');
          // Tapered obsidian tower shaft
          this.drawIsoBox(ctx, bx, by - hh * 0.10 * sc, hw * 0.19 * sc, hh * 0.19 * sc, hh * 1.08 * sc, '#4a3a66', '#33254c', '#1e1530');
          // Eerie violet arrow-slit windows
          ctx.fillStyle = `rgba(216, 180, 254, ${0.65 * pulse})`;
          ctx.fillRect(bx - hw * 0.10 * sc, by - hh * 0.68 * sc, Math.max(1.5, hw * 0.045 * sc), Math.max(3, hh * 0.16 * sc));
          ctx.fillRect(bx + hw * 0.05 * sc, by - hh * 0.44 * sc, Math.max(1.5, hw * 0.045 * sc), Math.max(3, hh * 0.16 * sc));
          // Notched Gothic parapet crown (owner color if captured, otherwise Shadow Amethyst)
          const crownCol = owner ? color : '#7c3aed';
          this.drawIsoBox(ctx, bx, by - hh * 1.16 * sc, hw * 0.25 * sc, hh * 0.25 * sc, hh * 0.18 * sc, crownCol, shadeHex(crownCol, -25), shadeHex(crownCol, -50));
          // Corner obsidian spire teeth
          for (const [ox, oy] of [[-0.17, -0.02], [0.17, -0.02], [0, -0.14], [0, 0.10]]) {
            this.drawIsoBox(ctx, bx + hw * ox * sc, by - hh * (1.32 - oy * 0.4) * sc, hw * 0.055 * sc, hh * 0.055 * sc, hh * 0.14 * sc, '#3b2d52', '#261b3a', '#160e26');
          }
          // Arcane violet-magenta brazier aura & flame
          const flameY = by - hh * 1.54 * sc;
          const aura = ctx.createRadialGradient(bx, flameY, hw * 0.02 * sc, bx, flameY, hw * 0.28 * sc);
          aura.addColorStop(0, `rgba(240, 171, 252, ${0.82 * pulse})`);
          aura.addColorStop(0.5, `rgba(168, 85, 247, ${0.42 * pulse})`);
          aura.addColorStop(1, 'rgba(88, 28, 135, 0)');
          ctx.fillStyle = aura;
          ctx.beginPath();
          ctx.arc(bx, flameY, hw * 0.28 * sc, 0, Math.PI * 2);
          ctx.fill();
          // Flame core
          ctx.fillStyle = '#f5d0fe';
          ctx.beginPath();
          ctx.moveTo(bx, flameY - hh * 0.18 * sc * pulse);
          ctx.quadraticCurveTo(bx + hw * 0.09 * sc, flameY, bx, flameY + hh * 0.09 * sc);
          ctx.quadraticCurveTo(bx - hw * 0.09 * sc, flameY, bx, flameY - hh * 0.18 * sc * pulse);
          ctx.fill();
        } else {
          // Classic Sunlit Stone Watchtower with plinth + warm golden signal fire
          const pulse = 0.85 + 0.15 * Math.sin(this.time * 4.5 + tile.x);
          this.drawIsoBox(ctx, bx, by + hh * 0.03 * sc, hw * 0.24 * sc, hh * 0.24 * sc, hh * 0.12 * sc, '#cbd5e1', '#94a3b8', '#64748b');
          this.drawIsoBox(ctx, bx, by - hh * 0.08 * sc, hw * 0.18 * sc, hh * 0.18 * sc, hh * 1.08 * sc, '#e2e8f0', '#cbd5e1', '#94a3b8');
          this.drawIsoBox(ctx, bx, by - hh * 1.15 * sc, hw * 0.23 * sc, hh * 0.23 * sc, hh * 0.18 * sc, color, shadeHex(color, -20), shadeHex(color, -45));
          // Beacon fire + soft glow
          const flameY = by - hh * 1.46 * sc;
          const aura = ctx.createRadialGradient(bx, flameY, hw * 0.02 * sc, bx, flameY, hw * 0.20 * sc);
          aura.addColorStop(0, `rgba(254, 240, 138, ${0.75 * pulse})`);
          aura.addColorStop(1, 'rgba(251, 146, 60, 0)');
          ctx.fillStyle = aura;
          ctx.beginPath();
          ctx.arc(bx, flameY, hw * 0.20 * sc, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(bx, flameY, hw * 0.09 * sc, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (tile.objective === 'cache') {
        // 3D Treasure Chest gleaming with floating gold shimmer
        const shimmer = Math.sin(this.time * 4.5 + tile.x) * hh * 0.08;
        this.drawIsoBox(ctx, bx, by, hw * 0.24 * sc, hh * 0.20 * sc, hh * 0.32 * sc, '#facc15', '#a16207', '#78350f');
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(bx, by - hh * 0.44 * sc + shimmer, hw * 0.09 * sc, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ca8a04';
        ctx.lineWidth = Math.max(1, 1.3 * this.zoom);
        ctx.stroke();
      } else if (tile.objective === 'native_camp') {
        // Two cozy 3D Frontier Teepees + warm crackling campfire (compact encampment, smaller than Villages)
        const drawTeepee = (tx, ty, r, h, colL, colR) => {
          // Crossed lodge poles poking out the top
          ctx.strokeStyle = '#92400e';
          ctx.lineWidth = Math.max(1.1, 1.3 * this.zoom);
          ctx.beginPath();
          ctx.moveTo(tx - r * 0.16, ty - h * 1.12);
          ctx.lineTo(tx + r * 0.12, ty - h * 0.72);
          ctx.moveTo(tx + r * 0.16, ty - h * 1.12);
          ctx.lineTo(tx - r * 0.12, ty - h * 0.72);
          ctx.stroke();
          // Left sunlit canvas face
          ctx.fillStyle = colL;
          ctx.beginPath();
          ctx.moveTo(tx, ty - h);
          ctx.lineTo(tx - r, ty);
          ctx.lineTo(tx, ty + r * 0.34);
          ctx.closePath();
          ctx.fill();
          // Right shaded canvas face
          ctx.fillStyle = colR;
          ctx.beginPath();
          ctx.moveTo(tx, ty - h);
          ctx.lineTo(tx + r, ty);
          ctx.lineTo(tx, ty + r * 0.34);
          ctx.closePath();
          ctx.fill();
          // Terracotta decorative band
          ctx.strokeStyle = '#c2410c';
          ctx.lineWidth = Math.max(1.1, 1.6 * this.zoom);
          ctx.beginPath();
          ctx.moveTo(tx - r * 0.62, ty - h * 0.35);
          ctx.lineTo(tx, ty - h * 0.20);
          ctx.lineTo(tx + r * 0.62, ty - h * 0.35);
          ctx.stroke();
        };
        drawTeepee(bx - hw * 0.16 * sc, by + hh * 0.04 * sc, hw * 0.19 * sc, hh * 0.60 * sc, '#fef3c7', '#e7c89a');
        drawTeepee(bx + hw * 0.18 * sc, by + hh * 0.09 * sc, hw * 0.15 * sc, hh * 0.48 * sc, '#fde68a', '#d4b07e');
        // Warm flickering campfire between teepees
        const flick = 0.8 + Math.sin(this.time * 7 + tile.x) * 0.2;
        ctx.fillStyle = `rgba(249, 115, 22, ${flick})`;
        ctx.beginPath();
        ctx.arc(bx + hw * 0.01 * sc, by + hh * 0.20 * sc, hw * 0.07 * sc, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(bx + hw * 0.01 * sc, by + hh * 0.18 * sc, hw * 0.036 * sc, 0, Math.PI * 2);
        ctx.fill();
      } else if (tile.objective === 'cave') {
        // Sculpted 3D Mountain Gold Cave with rocky arch, timber beams, lantern glow & gold ore!
        const rBaseY = by + hh * 0.16 * sc;
        // Rocky cliff mound (left sunlit, right shaded)
        ctx.fillStyle = '#7c8691';
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.56 * sc, rBaseY);
        ctx.quadraticCurveTo(bx - hw * 0.42 * sc, by - hh * 0.96 * sc, bx, by - hh * 0.98 * sc);
        ctx.lineTo(bx, rBaseY + hh * 0.16 * sc);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#4e5863';
        ctx.beginPath();
        ctx.moveTo(bx + hw * 0.56 * sc, rBaseY);
        ctx.quadraticCurveTo(bx + hw * 0.44 * sc, by - hh * 0.92 * sc, bx, by - hh * 0.98 * sc);
        ctx.lineTo(bx, rBaseY + hh * 0.16 * sc);
        ctx.closePath();
        ctx.fill();

        // Dark arched tunnel interior
        ctx.fillStyle = '#121014';
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.24 * sc, rBaseY + hh * 0.06 * sc);
        ctx.lineTo(bx - hw * 0.24 * sc, by - hh * 0.28 * sc);
        ctx.quadraticCurveTo(bx, by - hh * 0.68 * sc, bx + hw * 0.24 * sc, by - hh * 0.28 * sc);
        ctx.lineTo(bx + hw * 0.24 * sc, rBaseY + hh * 0.06 * sc);
        ctx.closePath();
        ctx.fill();

        // Timber mine support frame
        ctx.strokeStyle = '#925427';
        ctx.lineWidth = Math.max(2.2, 3.2 * this.zoom * sc);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.26 * sc, rBaseY + hh * 0.04 * sc);
        ctx.lineTo(bx - hw * 0.24 * sc, by - hh * 0.42 * sc);
        ctx.lineTo(bx + hw * 0.24 * sc, by - hh * 0.42 * sc);
        ctx.lineTo(bx + hw * 0.26 * sc, rBaseY + hh * 0.04 * sc);
        ctx.stroke();

        // Warm flickering miner's lantern inside the arch + shimmering gold ore veins
        const glow = 0.72 + Math.sin(this.time * 5.2 + tile.x * 2 + tile.y) * 0.28;
        ctx.fillStyle = `rgba(251, 191, 36, ${0.32 * glow})`;
        ctx.beginPath();
        ctx.arc(bx, by - hh * 0.24 * sc, hw * 0.20 * sc, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(254, 240, 138, ${glow})`;
        ctx.beginPath();
        ctx.arc(bx, by - hh * 0.30 * sc, hw * 0.055 * sc, 0, Math.PI * 2);
        ctx.fill();

        // Embedded gold ore nuggets on the cliff face
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(bx - hw * 0.35 * sc, by - hh * 0.22 * sc, 2.3 * this.zoom * sc, 0, Math.PI * 2);
        ctx.arc(bx + hw * 0.34 * sc, by - hh * 0.14 * sc, 2.0 * this.zoom * sc, 0, Math.PI * 2);
        ctx.arc(bx - hw * 0.14 * sc, by - hh * 0.68 * sc, 2.1 * this.zoom * sc, 0, Math.PI * 2);
        ctx.fill();

        // Active miners underground indicator badge
        const miners = ENGINE.getUnitsInCave ? ENGINE.getUnitsInCave(state, tile.x, tile.y) : [];
        if (miners.length > 0 && this.zoom >= 0.55) {
          const badgeY = by - hh * 1.15 * sc;
          const label = `⛏️ ${miners.length}`;
          const fs = Math.max(10, Math.floor(11.5 * this.zoom));
          ctx.font = `800 ${fs}px sans-serif`;
          const tw = ctx.measureText(label).width;
          const bw = tw + 12 * this.zoom;
          const bh = fs + 6 * this.zoom;
          ctx.fillStyle = 'rgba(18, 14, 10, 0.88)';
          ctx.beginPath();
          ctx.roundRect(bx - bw * 0.5, badgeY - bh * 0.5, bw, bh, 99);
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = Math.max(1.1, 1.5 * this.zoom);
          ctx.stroke();
          ctx.fillStyle = '#fef08a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bx, badgeY + 0.5);
        }
      } else if (tile.objective === 'tunnel_cave') {
        // Distinct Underworld Cave Entrance: carved dark-basalt rune archway + glowing indigo/cyan braziers + descending steps!
        const rBaseY = by + hh * 0.16 * sc;
        const pulse = 0.72 + Math.sin(this.time * 4.0 + tile.x * 1.7 + tile.y) * 0.28;

        // Carved obsidian/slate hillside surround
        ctx.fillStyle = '#474666';
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.56 * sc, rBaseY);
        ctx.quadraticCurveTo(bx - hw * 0.44 * sc, by - hh * 0.92 * sc, bx, by - hh * 0.96 * sc);
        ctx.lineTo(bx, rBaseY + hh * 0.14 * sc);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#2a2842';
        ctx.beginPath();
        ctx.moveTo(bx + hw * 0.56 * sc, rBaseY);
        ctx.quadraticCurveTo(bx + hw * 0.44 * sc, by - hh * 0.90 * sc, bx, by - hh * 0.96 * sc);
        ctx.lineTo(bx, rBaseY + hh * 0.14 * sc);
        ctx.closePath();
        ctx.fill();

        // Deep subterranean stairwell maw
        ctx.fillStyle = '#070512';
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.27 * sc, rBaseY + hh * 0.08 * sc);
        ctx.lineTo(bx - hw * 0.25 * sc, by - hh * 0.30 * sc);
        ctx.quadraticCurveTo(bx, by - hh * 0.72 * sc, bx + hw * 0.25 * sc, by - hh * 0.30 * sc);
        ctx.lineTo(bx + hw * 0.27 * sc, rBaseY + hh * 0.08 * sc);
        ctx.closePath();
        ctx.fill();

        // Carved rune stone arch rim (cyan-violet glow, unmistakable vs warm gold mine!)
        ctx.strokeStyle = `rgba(129, 140, 248, ${(0.78 * pulse).toFixed(2)})`;
        ctx.lineWidth = Math.max(2.0, 2.8 * this.zoom * sc);
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.27 * sc, rBaseY + hh * 0.04 * sc);
        ctx.lineTo(bx - hw * 0.25 * sc, by - hh * 0.30 * sc);
        ctx.quadraticCurveTo(bx, by - hh * 0.72 * sc, bx + hw * 0.25 * sc, by - hh * 0.30 * sc);
        ctx.lineTo(bx + hw * 0.27 * sc, rBaseY + hh * 0.04 * sc);
        ctx.stroke();

        // Descending stone steps inside the tunnel mouth
        ctx.strokeStyle = 'rgba(165, 180, 252, 0.55)';
        ctx.lineWidth = Math.max(1.2, 1.6 * this.zoom * sc);
        for (let st = 0; st < 3; st++) {
          const sy = rBaseY - hh * (0.04 + st * 0.10) * sc;
          const sw = hw * (0.19 - st * 0.035) * sc;
          ctx.beginPath();
          ctx.moveTo(bx - sw, sy);
          ctx.lineTo(bx + sw, sy);
          ctx.stroke();
        }

        // Twin glowing blue/amethyst crystal torches flanking the entrance
        ctx.fillStyle = `rgba(56, 189, 248, ${(0.90 * pulse).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(bx - hw * 0.34 * sc, by - hh * 0.16 * sc, 3.0 * this.zoom * sc, 0, Math.PI * 2);
        ctx.arc(bx + hw * 0.34 * sc, by - hh * 0.16 * sc, 3.0 * this.zoom * sc, 0, Math.PI * 2);
        ctx.fill();

        if (this.zoom >= 0.55) {
          const badgeY = by - hh * 1.12 * sc;
          const label = '🕳️ TUNNEL';
          const fs = Math.max(9, Math.floor(10.5 * this.zoom));
          ctx.font = `800 ${fs}px sans-serif`;
          const tw = ctx.measureText(label).width;
          const bw = tw + 10 * this.zoom;
          const bh = fs + 5 * this.zoom;
          ctx.fillStyle = 'rgba(15, 13, 34, 0.88)';
          ctx.beginPath();
          ctx.roundRect(bx - bw * 0.5, badgeY - bh * 0.5, bw, bh, 99);
          ctx.fill();
          ctx.strokeStyle = '#818cf8';
          ctx.lineWidth = Math.max(1.1, 1.4 * this.zoom);
          ctx.stroke();
          ctx.fillStyle = '#c7d2fe';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bx, badgeY + 0.5);
        }
      } else if (tile.objective === 'tunnel_exit') {
        // Radiant subterranean ascent portal leading back to the Overworld!
        const pulse = 0.72 + Math.sin(this.time * 4.2 + tile.x) * 0.28;
        const pGrad = ctx.createRadialGradient(bx, by, hw * 0.05, bx, by, hw * 0.58 * sc);
        pGrad.addColorStop(0, `rgba(254, 240, 138, ${(0.88 * pulse).toFixed(2)})`);
        pGrad.addColorStop(0.45, `rgba(56, 189, 248, ${(0.52 * pulse).toFixed(2)})`);
        pGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.ellipse(bx, by, hw * 0.58 * sc, hh * 0.54 * sc, 0, 0, Math.PI * 2);
        ctx.fill();

        // Swirling portal stone ring
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = Math.max(1.8, 2.5 * this.zoom * sc);
        ctx.beginPath();
        ctx.ellipse(bx, by, hw * 0.36 * sc, hh * 0.34 * sc, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Ascending light pillar beam
        const beamGrad = ctx.createLinearGradient(bx, by, bx, by - hh * 1.45 * sc);
        beamGrad.addColorStop(0, `rgba(254, 240, 138, ${(0.42 * pulse).toFixed(2)})`);
        beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(bx - hw * 0.16 * sc, by - hh * 1.45 * sc, hw * 0.32 * sc, hh * 1.45 * sc);

        if (this.zoom >= 0.45) {
          const badgeY = by - hh * 0.96 * sc;
          const gateTxt = tile.gateLabel
            ? `☀️ ${tile.gateLabel.toUpperCase()}`
            : (tile.exitSide === 'B' ? '☀️ EXIT GATE B' : '☀️ EXIT GATE A');
          const fs = Math.max(9.5, Math.floor(10.8 * this.zoom));
          ctx.font = `900 ${fs}px sans-serif`;
          const tw = ctx.measureText(gateTxt).width;
          const bw = tw + 12 * this.zoom;
          const bh = fs + 6 * this.zoom;
          ctx.fillStyle = 'rgba(12, 18, 34, 0.90)';
          ctx.beginPath();
          ctx.roundRect(bx - bw * 0.5, badgeY - bh * 0.5, bw, bh, 99);
          ctx.fill();
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = Math.max(1.2, 1.5 * this.zoom);
          ctx.stroke();
          ctx.fillStyle = '#fef08a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(gateTxt, bx, badgeY + 0.5);
        }
      } else if (tile.objective === 'whirlpool' && tile.terrain === 'ocean') {
        // Animated Abyssal Whirlpool maelstrom + writhing Kraken silhouette tentacles!
        const wy = cy + hh * 0.28;
        const rot = this.time * 2.4;
        const defeated = Boolean(tile.krakenDefeated);

        // Dark abyssal funnel eye
        const vGrad = ctx.createRadialGradient(cx, wy, hw * 0.04, cx, wy, hw * 0.72);
        vGrad.addColorStop(0, defeated ? 'rgba(14, 116, 144, 0.90)' : 'rgba(6, 14, 28, 0.96)');
        vGrad.addColorStop(0.55, defeated ? 'rgba(56, 189, 248, 0.42)' : 'rgba(15, 76, 117, 0.65)');
        vGrad.addColorStop(1, 'rgba(15, 76, 117, 0)');
        ctx.fillStyle = vGrad;
        ctx.beginPath();
        ctx.ellipse(cx, wy, hw * 0.72, hh * 0.66, 0, 0, Math.PI * 2);
        ctx.fill();

        // Spinning concentric whitecap foam spiral arcs
        for (let ring = 0; ring < 3; ring++) {
          const rScale = 0.24 + ring * 0.19;
          const startA = rot * (1.2 - ring * 0.25) + ring * 2.1;
          ctx.strokeStyle = ring === 0 ? 'rgba(224, 242, 254, 0.88)' : 'rgba(125, 211, 252, 0.68)';
          ctx.lineWidth = Math.max(1.3, (2.4 - ring * 0.4) * this.zoom);
          ctx.beginPath();
          ctx.ellipse(cx, wy, hw * rScale, hh * rScale * 0.92, 0, startA, startA + Math.PI * 1.15);
          ctx.stroke();
        }

        // Shadowy animated Kraken tentacle tips rising from the vortex when active!
        if (!defeated) {
          ctx.strokeStyle = '#581c87';
          ctx.lineWidth = Math.max(2.0, 3.0 * this.zoom);
          ctx.lineCap = 'round';
          for (let i = 0; i < 3; i++) {
            const ang = rot * 0.55 + (i * Math.PI * 2) / 3;
            const tx0 = cx + Math.cos(ang) * hw * 0.24;
            const ty0 = wy + Math.sin(ang) * hh * 0.22;
            const wave = Math.sin(this.time * 4.5 + i * 2) * hw * 0.08;
            ctx.beginPath();
            ctx.moveTo(tx0, ty0);
            ctx.quadraticCurveTo(tx0 + wave, ty0 - hh * 0.34, tx0 + Math.cos(ang) * hw * 0.18, ty0 - hh * 0.52);
            ctx.stroke();
          }
        }

        if (this.zoom >= 0.52) {
          const badgeY = wy - hh * 0.85;
          const label = defeated ? '🔱 CALM VORTEX' : '🌀 KRAKEN';
          const fs = Math.max(9, Math.floor(10.5 * this.zoom));
          ctx.font = `900 ${fs}px sans-serif`;
          const tw = ctx.measureText(label).width;
          const bw = tw + 10 * this.zoom;
          const bh = fs + 5 * this.zoom;
          ctx.fillStyle = 'rgba(7, 18, 32, 0.88)';
          ctx.beginPath();
          ctx.roundRect(cx - bw * 0.5, badgeY - bh * 0.5, bw, bh, 99);
          ctx.fill();
          ctx.strokeStyle = defeated ? '#38bdf8' : '#22d3ee';
          ctx.lineWidth = Math.max(1.1, 1.4 * this.zoom);
          ctx.stroke();
          ctx.fillStyle = '#cffafe';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, cx, badgeY + 0.5);
        }
      }

      // Draw crisp miniature nameplate for named Villages & Capitals!
      if (tile.siteName && this.zoom >= 0.65 && (tile.objective === 'village' || tile.objective === 'capital')) {
        const label = tile.siteName;
        const fontSize = Math.max(9.5, Math.min(12, Math.floor(10.5 * this.zoom)));
        ctx.font = `800 ${fontSize}px sans-serif`;
        const tw = ctx.measureText(label).width;
        const padX = 5 * this.zoom;
        const boxW = tw + padX * 2;
        const boxH = fontSize + 5 * this.zoom;
        const lx = cx - boxW * 0.5;
        const ly = cy + hh * 0.62;

        ctx.fillStyle = 'rgba(12, 18, 28, 0.82)';
        ctx.beginPath();
        ctx.roundRect(lx, ly, boxW, boxH, 4 * this.zoom);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, 1.3 * this.zoom);
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, ly + boxH * 0.52);
      }

      // Draw Capital Jail badge whenever an enemy King is imprisoned in this Citadel!
      if (tile.objective === 'capital') {
        const prisoners = ENGINE.getJailedKingsAt(state, tile.x, tile.y);
        if (prisoners.length > 0) {
          const jLabel = prisoners.length > 1 ? `⛓️👑×${prisoners.length}` : '⛓️👑';
          const jFont = Math.max(10, Math.floor(11.5 * this.zoom));
          ctx.font = `900 ${jFont}px sans-serif`;
          const jw = ctx.measureText(jLabel).width + 10 * this.zoom;
          const jh = jFont + 6 * this.zoom;
          const jx = bx + hw * 0.24;
          const jy = by - hh * 1.42 * sc - jh * 0.5;

          ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
          ctx.beginPath();
          ctx.roundRect(jx, jy, jw, jh, 5 * this.zoom);
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = Math.max(1.2, 1.6 * this.zoom);
          ctx.stroke();

          ctx.fillStyle = '#fef08a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(jLabel, jx + jw * 0.5, jy + jh * 0.54);
        }
      }
    }

    // ==================== TACTICAL OVERLAYS & MOVEMENT TRAIL ====================
    drawOverlays(ctx, state, uiState, hw, hh, isSpectator) {
      const activeWorldId = uiState.activeWorldId || 'overworld';

      // Reachable tiles
      if (uiState.reachableTiles) {
        for (const k in uiState.reachableTiles) {
          const [tx, ty] = k.split(',').map(Number);
          const tile = ENGINE.getTile(state, tx, ty, activeWorldId);
          const dip = tile && tile.terrain === 'ocean' ? hh * 0.28 : 0;
          const c = this.tileToScreenCenter(tx, ty);
          this.traceDiamond(ctx, c.x, c.y + dip, hw * 0.88, hh * 0.88);
          ctx.fillStyle = 'rgba(45, 212, 191, 0.26)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(20, 220, 175, 0.92)';
          ctx.lineWidth = Math.max(1.8, 2.4 * this.zoom);
          ctx.stroke();

          // Center movement dot
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.beginPath();
          ctx.arc(c.x, c.y + dip, 3.2 * this.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Direct shoreline Ship embark moves (adjacent water tiles when unit is at the coast)
      if (activeWorldId === 'overworld' && !uiState.actionMode && uiState.embarkTiles && uiState.embarkTiles.length > 0) {
        const shipCost = typeof uiState.embarkCost === 'number' ? uiState.embarkCost : 4;
        const costTag = shipCost === 0 ? '⛵ Free' : `⛵ ${shipCost}g`;
        for (const t of uiState.embarkTiles) {
          const c = this.tileToScreenCenter(t.x, t.y);
          const dip = hh * 0.28;
          const isHov = uiState.hoverTile && uiState.hoverTile.x === t.x && uiState.hoverTile.y === t.y;
          this.traceDiamond(ctx, c.x, c.y + dip, hw * 0.89, hh * 0.89);
          ctx.fillStyle = isHov ? 'rgba(56, 189, 248, 0.44)' : 'rgba(56, 189, 248, 0.27)';
          ctx.fill();
          ctx.strokeStyle = isHov ? '#bae6fd' : '#38bdf8';
          ctx.lineWidth = Math.max(1.8, (isHov ? 3.1 : 2.4) * this.zoom);
          ctx.stroke();

          if (this.zoom >= 0.65) {
            ctx.save();
            ctx.font = `700 ${Math.max(9, Math.round(11 * this.zoom))}px system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const tw = ctx.measureText(costTag).width + 10 * this.zoom;
            const th = 16 * this.zoom;
            const bx = c.x - tw / 2;
            const by = c.y + dip - th / 2;
            ctx.fillStyle = isHov ? 'rgba(8, 47, 73, 0.92)' : 'rgba(8, 47, 73, 0.78)';
            ctx.beginPath();
            ctx.roundRect(bx, by, tw, th, 6 * this.zoom);
            ctx.fill();
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.75)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#e0f2fe';
            ctx.fillText(costTag, c.x, c.y + dip + 0.5);
            ctx.restore();
          } else {
            ctx.fillStyle = 'rgba(224, 242, 254, 0.9)';
            ctx.beginPath();
            ctx.arc(c.x, c.y + dip, 3.2 * this.zoom, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Attackable enemies
      if (uiState.attackableUnitIds && uiState.attackableUnitIds.length > 0) {
        for (const uid of uiState.attackableUnitIds) {
          const eu = ENGINE.getUnit(state, uid);
          if (!eu) continue;
          if ((ENGINE.getUnitWorldId ? ENGINE.getUnitWorldId(eu) : (eu.worldId || 'overworld')) !== activeWorldId) continue;
          const c = this.tileToScreenCenter(eu.x, eu.y);
          this.traceDiamond(ctx, c.x, c.y, hw * 0.92, hh * 0.92);
          ctx.fillStyle = 'rgba(239, 68, 68, 0.30)';
          ctx.fill();
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = Math.max(2.2, 3.2 * this.zoom);
          ctx.stroke();
        }
      }

      // Special mode targets
      if (uiState.specialTargets && uiState.specialTargets.length > 0) {
        const col = uiState.actionMode === 'heal'
          ? '#22c55e'
          : uiState.actionMode === 'sabotage'
          ? '#a855f7'
          : uiState.actionMode === 'trial_power'
          ? '#38bdf8'
          : uiState.actionMode === 'hades_drain'
          ? '#c084fc'
          : '#f59e0b';
        for (const t of uiState.specialTargets) {
          const c = this.tileToScreenCenter(t.x, t.y);
          this.traceDiamond(ctx, c.x, c.y, hw * 0.90, hh * 0.90);
          ctx.fillStyle = uiState.actionMode === 'hades_drain' ? 'rgba(168, 85, 247, 0.16)' : `${col}44`;
          ctx.fill();
          ctx.strokeStyle = uiState.actionMode === 'hades_drain' ? 'rgba(192, 132, 252, 0.45)' : col;
          ctx.lineWidth = Math.max(1.5, (uiState.actionMode === 'hades_drain' ? 1.8 : 3) * this.zoom);
          ctx.stroke();
        }
      }

      // Live 4x4 Hades Stygian Drain AoE footprint under hovered tile
      if (activeWorldId === 'overworld' && uiState.actionMode === 'hades_drain' && uiState.hoverTile && ENGINE.getHadesDrainFootprint) {
        const selU = uiState.selectedUnitId ? ENGINE.getUnit(state, uiState.selectedUnitId) : null;
        if (selU && Math.max(Math.abs(selU.x - uiState.hoverTile.x), Math.abs(selU.y - uiState.hoverTile.y)) <= ((selU.hadesPower && selU.hadesPower.range) || 4)) {
          const footprint = ENGINE.getHadesDrainFootprint(uiState.hoverTile.x, uiState.hoverTile.y);
          const pulse = 0.72 + Math.sin(this.time * 6) * 0.22;
          for (const cell of footprint) {
            const ct = ENGINE.getTile(state, cell.x, cell.y, 'overworld');
            if (!ct) continue;
            const c = this.tileToScreenCenter(cell.x, cell.y);
            const hasEnemy = state.units.some(
              (u) => u.hp > 0 && !u.inCave && u.ownerId !== selU.ownerId && ENGINE.getUnitWorldId(u) === 'overworld' && u.x === cell.x && u.y === cell.y
            );
            this.traceDiamond(ctx, c.x, c.y, hw * 0.92, hh * 0.92);
            ctx.fillStyle = hasEnemy
              ? `rgba(232, 121, 249, ${(0.48 * pulse).toFixed(2)})`
              : `rgba(147, 51, 234, ${(0.28 * pulse).toFixed(2)})`;
            ctx.fill();
            ctx.strokeStyle = hasEnemy ? '#f0abfc' : '#c084fc';
            ctx.lineWidth = Math.max(2, (hasEnemy ? 3.2 : 2.2) * this.zoom);
            ctx.stroke();
          }
        }
      }

      // Hover highlight diamond (only on explored tiles so cloud fog stays fluid!)
      if (uiState.hoverTile) {
        const hk = tileKey(uiState.hoverTile.x, uiState.hoverTile.y);
        const exp = ENGINE.getWorldExplored ? ENGINE.getWorldExplored(state, uiState.viewerPlayerId, activeWorldId) : (state.explored[uiState.viewerPlayerId] || {});
        const vis = ENGINE.getWorldVisible ? ENGINE.getWorldVisible(state, uiState.viewerPlayerId, activeWorldId) : (state.visible[uiState.viewerPlayerId] || {});
        const tile = ENGINE.getTile(state, uiState.hoverTile.x, uiState.hoverTile.y, activeWorldId);
        if (tile && (isSpectator || exp[hk] || vis[hk])) {
          const dip = tile.terrain === 'ocean' ? hh * 0.28 : 0;
          const c = this.tileToScreenCenter(uiState.hoverTile.x, uiState.hoverTile.y);
          if (state.setupPhase === 'placing_capitals' && uiState.setupActivePlayerId) {
            const sp = ENGINE.getPlayer(state, uiState.setupActivePlayerId);
            const fac = sp ? (ENGINE.getPlayerFactionTheme ? ENGINE.getPlayerFactionTheme(state, sp) : DATA.FACTIONS[sp.factionId]) : null;
            const blocked = tile.objective === 'capital' && tile.ownerId && tile.ownerId !== uiState.setupActivePlayerId;
            this.traceDiamond(ctx, c.x, c.y + dip, hw * 0.94, hh * 0.94);
            ctx.fillStyle = blocked ? 'rgba(239, 68, 68, 0.34)' : `${(fac && fac.color) || '#facc15'}55`;
            ctx.fill();
            ctx.strokeStyle = blocked ? '#ef4444' : '#fde047';
            ctx.lineWidth = Math.max(2.2, 3.0 * this.zoom);
            ctx.stroke();
          } else {
            this.traceDiamond(ctx, c.x, c.y + dip, hw * 0.94, hh * 0.94);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = Math.max(1.8, 2.2 * this.zoom);
            ctx.stroke();
          }
        }
      }
    }

    drawMovementTrail(ctx, trail, hw, hh) {
      const a = this.tileToScreenCenter(trail.fromX, trail.fromY);
      const b = this.tileToScreenCenter(trail.toX, trail.toY);
      ctx.save();
      ctx.strokeStyle = trail.color || '#facc15';
      ctx.lineWidth = Math.max(2.5, 3.8 * this.zoom);
      ctx.setLineDash([7 * this.zoom, 5 * this.zoom]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Arrowhead at destination
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const head = 10 * this.zoom;
      ctx.fillStyle = trail.color || '#facc15';
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - head * Math.cos(ang - 0.5), b.y - head * Math.sin(ang - 0.5));
      ctx.lineTo(b.x - head * Math.cos(ang + 0.5), b.y - head * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // ==================== 3D SCULPTED TROOP FIGURES ====================
    drawUnit3D(ctx, state, unit, effHp, viewerId, cx, cy, hw, hh, isSelected, isSpectator) {
      const owner = ENGINE.getPlayer(state, unit.ownerId);
      const faction = ENGINE.getPlayerFactionTheme ? ENGINE.getPlayerFactionTheme(state, owner) : DATA.FACTIONS[owner.factionId];
      const isOwn = unit.ownerId === viewerId;
      const isAlly = !isOwn && Boolean(ENGINE.areAllies && ENGINE.areAllies(state, unit.ownerId, viewerId));
      const isFriendly = isOwn || isAlly;
      const isTruce = !isFriendly && Boolean(ENGINE.haveTruce && ENGINE.haveTruce(state, unit.ownerId, viewerId));
      const isGiant = Boolean(unit.isGiant);
      const isRevealed = Boolean(isSpectator) || isFriendly || Boolean(unit.revealedTo[viewerId]) || Boolean(unit.alwaysRevealed) || isGiant;
      const s = this.zoom;
      const bob = isGiant
        ? Math.sin(this.time * 1.9 + unit.x * 1.7 + unit.y * 2.3) * 1.1 * s
        : Math.sin(this.time * 3.2 + unit.x * 1.7 + unit.y * 2.3) * 1.6 * s;

      // Selection halo on ground
      if (isSelected) {
        const pulse = 1 + Math.sin(this.time * 6) * 0.07;
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = (isGiant ? 3.8 : 3) * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 2 * s, hw * (isGiant ? 0.68 : 0.52) * pulse, hh * (isGiant ? 0.64 : 0.52) * pulse, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Ground shadow / 3D miniature plinth
      ctx.fillStyle = isGiant ? 'rgba(0,0,0,0.46)' : 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + (isGiant ? 5 : 4) * s, hw * (isGiant ? 0.56 : 0.36), hh * (isGiant ? 0.50 : 0.34), 0, 0, Math.PI * 2);
      ctx.fill();

      // Clear Overworld Diplomatic Ring (Emerald = Friendly/Allied, Gold = Truce, Crimson = Enemy)
      if (!isSpectator) {
        ctx.strokeStyle = isFriendly
          ? 'rgba(74, 222, 128, 0.78)'
          : isTruce
          ? 'rgba(250, 204, 21, 0.88)'
          : 'rgba(248, 113, 113, 0.85)';
        ctx.lineWidth = (isFriendly || isTruce ? 2.0 : 1.9) * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + (isGiant ? 4.5 : 3.5) * s, hw * (isGiant ? 0.60 : 0.42), hh * (isGiant ? 0.54 : 0.40), 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Guardian Giant ancient stone/gold sentinel dais
      if (isGiant) {
        const gPulse = 0.72 + Math.sin(this.time * 2.6 + unit.x) * 0.18;
        ctx.strokeStyle = `rgba(251, 191, 36, ${gPulse.toFixed(2)})`;
        ctx.lineWidth = 3.0 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 3 * s, hw * 0.60, hh * 0.54, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // General / Royal King radiant golden dais
      if (isRevealed && (unit.isGeneral || unit.isKing)) {
        ctx.strokeStyle = unit.isKing ? '#fde047' : '#fbbf24';
        ctx.lineWidth = (unit.isKing ? 3.2 : 2.6) * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 2 * s, hw * (unit.isKing ? 0.45 : 0.42), hh * (unit.isKing ? 0.43 : 0.40), 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Zeus Olympian Power crackling electric gold aura
      if (isRevealed && unit.zeusPower) {
        const zPulse = 0.72 + Math.sin(this.time * 7.5 + unit.x) * 0.28;
        ctx.strokeStyle = `rgba(250, 204, 21, ${(0.88 * zPulse).toFixed(2)})`;
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 2 * s, hw * 0.49, hh * 0.46, 0, 0, Math.PI * 2);
        ctx.stroke();
        const sparkA = this.time * 5.2;
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.arc(cx + Math.cos(sparkA) * hw * 0.44, cy + Math.sin(sparkA) * hh * 0.40, 2.3 * s, 0, Math.PI * 2);
        ctx.arc(cx - Math.cos(sparkA) * hw * 0.44, cy - Math.sin(sparkA) * hh * 0.40, 2.0 * s, 0, Math.PI * 2);
        ctx.fill();
      }

      // Poseidon / Kraken-Slayer shimmering sea-tempest aura
      if (isRevealed && unit.krakenPower) {
        const kPulse = 0.72 + Math.sin(this.time * 5.5 + unit.y) * 0.28;
        ctx.strokeStyle = `rgba(34, 211, 238, ${(0.88 * kPulse).toFixed(2)})`;
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 2 * s, hw * 0.51, hh * 0.48, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Sabotage purple aura ring
      if (unit.sabotagedTurns > 0) {
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 2.2 * s;
        ctx.setLineDash([4 * s, 3 * s]);
        ctx.beginPath();
        ctx.ellipse(cx, cy + 2 * s, hw * (isGiant ? 0.64 : 0.46), hh * (isGiant ? 0.58 : 0.44), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // If at sea, draw 3D wooden longship / galley under the figure!
      if (unit.inShip) {
        this.drawShip3D(ctx, cx, cy, s, faction);
      }

      const fy = unit.inShip ? cy - 8 * s + bob * 0.7 : cy + bob;

      if (!isRevealed) {
        // Stratego 3D Shrouded Mystery Sentinel Figure
        this.drawMysteryFigure3D(ctx, cx, fy, s, faction);
      } else {
        switch (unit.classId) {
          case 'giant':
            this.drawGiant3D(ctx, cx, fy, s, faction);
            break;
          case 'elite_vanguard':
            this.drawEliteVanguard3D(ctx, cx, fy, s, faction);
            break;
          case 'shieldwall':
            this.drawShieldwall3D(ctx, cx, fy, s, faction);
            break;
          case 'marksmen':
            this.drawMarksmen3D(ctx, cx, fy, s, faction);
            break;
          case 'outriders':
            this.drawOutrider3D(ctx, cx, fy, s, faction);
            break;
          case 'shadow_corps':
            this.drawShadowCorps3D(ctx, cx, fy, s, faction);
            break;
          case 'siege':
            this.drawSiege3D(ctx, cx, fy, s, faction);
            break;
          case 'medics':
            this.drawMedic3D(ctx, cx, fy, s, faction);
            break;
          case 'wayfarers':
            this.drawWayfarer3D(ctx, cx, fy, s, faction);
            break;
          case 'general':
            this.drawGeneral3D(ctx, cx, fy, s, faction);
            break;
          case 'king':
            this.drawKing3D(ctx, cx, fy, s, faction);
            break;
          default:
            this.drawVanguard3D(ctx, cx, fy, s, faction);
            break;
        }
      }

      // Supernatural Relic / Mishap glowing shimmer aura!
      const hasPositiveRelic = isRevealed && unit.supernaturalBuffs && unit.supernaturalBuffs.some((b) => !b.isNegative);
      const hasNegativeAffliction = isRevealed && (
        unit.needsUnderwearChange ||
        unit.isDrunkThisTurn ||
        (unit.supernaturalBuffs && unit.supernaturalBuffs.some((b) => b.isNegative))
      );
      if (hasPositiveRelic || hasNegativeAffliction) {
        const orb1 = this.time * 2.8 + unit.x;
        const orb2 = orb1 + Math.PI;
        ctx.fillStyle = hasNegativeAffliction && !hasPositiveRelic ? '#a3e635' : '#fef08a';
        ctx.beginPath();
        ctx.arc(cx + Math.cos(orb1) * 15 * s, fy - 24 * s + Math.sin(orb1) * 5 * s, 2.7 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hasNegativeAffliction ? '#f97316' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(cx + Math.cos(orb2) * 15 * s, fy - 24 * s + Math.sin(orb2) * 5 * s, 2.4 * s, 0, Math.PI * 2);
        ctx.fill();
      }

      // Floating HP bar + ready indicator + officer/god micro-badge above figure
      const barW = (isGiant ? 50 : 36) * s;
      const barH = (isGiant ? 6.5 : 5) * s;
      const bx = cx - barW * 0.5;
      const by = cy + (isGiant ? 12 : 10) * s;
      const hpRatio = Math.max(0, Math.min(1, effHp / unit.maxHp));

      ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
      ctx.fillRect(bx - 1.2 * s, by - 1.2 * s, barW + 2.4 * s, barH + 2.4 * s);
      if (!isSpectator) {
        ctx.strokeStyle = isFriendly ? '#4ade80' : isTruce ? '#facc15' : '#f87171';
        ctx.lineWidth = 1.1 * s;
        ctx.strokeRect(bx - 1.2 * s, by - 1.2 * s, barW + 2.4 * s, barH + 2.4 * s);
      }
      ctx.fillStyle = hpRatio > 0.5 ? '#22c55e' : hpRatio > 0.25 ? '#f59e0b' : '#ef4444';
      ctx.fillRect(bx, by, barW * hpRatio, barH);

      if (isTruce && !isSpectator) {
        ctx.font = `${Math.max(9, Math.round(10 * s))}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('🕊️', bx + barW + 3 * s, by + barH * 0.5);
      }

      // Compact Team Badge pill (T1/T2/T3) to the left of the HP bar when teams are active
      if (owner && owner.teamId) {
        const teamMeta = DATA.TEAMS && DATA.TEAMS[owner.teamId];
        const tLabel = teamMeta ? teamMeta.short : `T${owner.teamId}`;
        const tBg = teamMeta ? teamMeta.bg : 'rgba(56, 189, 248, 0.92)';
        const pw = 16 * s;
        const ph = Math.max(9 * s, barH + 4 * s);
        const px = bx - pw - 3 * s;
        const py = by + barH * 0.5 - ph * 0.5;
        ctx.fillStyle = tBg;
        ctx.beginPath();
        ctx.roundRect(px, py, pw, ph, 3 * s);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `900 ${Math.max(7, Math.round(7.5 * s))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tLabel, px + pw * 0.5, py + ph * 0.55);
      }

      // Ready-to-move green pip for manually controlled own units; amber sentinel diamond for own autonomous Giants
      if (isOwn && isGiant) {
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 1.2 * s;
        ctx.beginPath();
        const px = bx + barW + 5.5 * s;
        const py = by + barH * 0.5;
        ctx.moveTo(px, py - 4.2 * s);
        ctx.lineTo(px + 4.2 * s, py);
        ctx.lineTo(px, py + 4.2 * s);
        ctx.lineTo(px - 4.2 * s, py);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (isOwn && !unit.autonomous && (unit.movesLeft > 0 || !unit.hasActed)) {
        ctx.fillStyle = '#4ade80';
        ctx.strokeStyle = '#052e16';
        ctx.lineWidth = 1.2 * s;
        ctx.beginPath();
        ctx.arc(bx + barW + 5 * s, by + barH * 0.5, 3.6 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    drawShip3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      // Water wake ripple
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.7)';
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 5 * s, 26 * s, 10 * s, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Faction hull palette
      const hullColor =
        id === 'denmark' ? '#6b3e1e' :
        id === 'romans' ? '#7c3f1d' :
        id === 'greeks' ? '#784824' :
        id === 'druids' ? '#5c3d1e' :
        id === 'puebloans' ? '#b4532a' :
        '#573924';

      // 3D wooden hull (shaded left/right)
      ctx.fillStyle = hullColor;
      ctx.beginPath();
      ctx.moveTo(cx - 24 * s, cy - 2 * s);
      ctx.lineTo(cx, cy + 8 * s);
      ctx.lineTo(cx + 24 * s, cy - 2 * s);
      ctx.lineTo(cx + 16 * s, cy + 9 * s);
      ctx.lineTo(cx, cy + 14 * s);
      ctx.lineTo(cx - 16 * s, cy + 9 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#3b210d';
      ctx.lineWidth = 1.2 * s;
      ctx.stroke();

      // Faction prow, hull & oar accents
      if (id === 'denmark') {
        // Carved Viking Dragon-Head Prow & sweeping tail stern
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 2.6 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 22 * s, cy - 1 * s);
        ctx.quadraticCurveTo(cx + 29 * s, cy - 11 * s, cx + 24 * s, cy - 17 * s);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(cx + 25 * s, cy - 17 * s, 2.4 * s, 0, Math.PI * 2);
        ctx.fill();
        // Row of round Viking shields hung along the gunwale
        for (let i = -1; i <= 1; i++) {
          ctx.fillStyle = i === 0 ? '#f8fafc' : faction.color;
          ctx.beginPath();
          ctx.arc(cx + i * 8 * s, cy + 6 * s, 3.2 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 0.9 * s;
          ctx.stroke();
        }
      } else if (id === 'romans' || id === 'greeks') {
        // Bronze underwater trireme beak ram + row of oars
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.moveTo(cx + 22 * s, cy + 2 * s);
        ctx.lineTo(cx + 31 * s, cy + 5 * s);
        ctx.lineTo(cx + 19 * s, cy + 8 * s);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 1.1 * s;
        for (let i = -2; i <= 1; i++) {
          ctx.beginPath();
          ctx.moveTo(cx + i * 6 * s, cy + 8 * s);
          ctx.lineTo(cx + i * 6 * s - 4 * s, cy + 16 * s);
          ctx.stroke();
        }
        if (id === 'greeks') {
          // Painted apotropaic trireme eye on bow
          ctx.fillStyle = '#f8fafc';
          ctx.beginPath();
          ctx.arc(cx + 16 * s, cy + 3 * s, 2.1 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#1d4ed8';
          ctx.beginPath();
          ctx.arc(cx + 16.4 * s, cy + 3 * s, 1.0 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (id === 'druids') {
        // Living-wood sweeping emerald leaf prow
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 2.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 21 * s, cy - 1 * s);
        ctx.quadraticCurveTo(cx + 28 * s, cy - 10 * s, cx + 22 * s, cy - 14 * s);
        ctx.stroke();
      } else if (id === 'puebloans') {
        // Turquoise geometric painted stripe along hull
        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 2.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 17 * s, cy + 4 * s);
        ctx.lineTo(cx, cy + 10 * s);
        ctx.lineTo(cx + 17 * s, cy + 4 * s);
        ctx.stroke();
      } else if (id === 'saxons') {
        // Raised timber aftcastle & iron hull bands
        ctx.fillStyle = '#475569';
        ctx.fillRect(cx - 21 * s, cy - 6 * s, 8 * s, 6 * s);
      }

      // Mast & billowing faction square sail
      ctx.strokeStyle = '#5c3a1e';
      ctx.lineWidth = 2.4 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 4 * s, cy + 2 * s);
      ctx.lineTo(cx - 4 * s, cy - 30 * s);
      ctx.stroke();

      ctx.fillStyle = faction.color;
      ctx.beginPath();
      ctx.moveTo(cx - 15 * s, cy - 26 * s);
      ctx.quadraticCurveTo(cx + 2 * s, cy - 22 * s, cx + 12 * s, cy - 24 * s);
      ctx.quadraticCurveTo(cx + 16 * s, cy - 15 * s, cx + 10 * s, cy - 9 * s);
      ctx.quadraticCurveTo(cx - 2 * s, cy - 8 * s, cx - 15 * s, cy - 11 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1 * s;
      ctx.stroke();

      // Faction sail motif (Viking stripes, Roman gold bar, Greek lightning, Druid vine, Puebloan turquoise chevron)
      if (id === 'denmark') {
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.fillRect(cx - 10 * s, cy - 24 * s, 3.8 * s, 14 * s);
        ctx.fillRect(cx + 1 * s, cy - 23 * s, 3.8 * s, 14 * s);
      } else if (id === 'romans') {
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 10 * s, cy - 17 * s);
        ctx.lineTo(cx + 9 * s, cy - 17 * s);
        ctx.stroke();
      } else if (id === 'greeks') {
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.8 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 1 * s, cy - 23 * s);
        ctx.lineTo(cx - 4 * s, cy - 17 * s);
        ctx.lineTo(cx + 2 * s, cy - 16 * s);
        ctx.lineTo(cx - 3 * s, cy - 10 * s);
        ctx.stroke();
      } else if (id === 'druids') {
        ctx.strokeStyle = '#86efac';
        ctx.lineWidth = 1.8 * s;
        ctx.beginPath();
        ctx.arc(cx - 1 * s, cy - 16 * s, 4.5 * s, 0, Math.PI * 2);
        ctx.stroke();
      } else if (id === 'puebloans') {
        ctx.strokeStyle = '#5eead4';
        ctx.lineWidth = 2 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 11 * s, cy - 14 * s);
        ctx.lineTo(cx - 1 * s, cy - 21 * s);
        ctx.lineTo(cx + 9 * s, cy - 14 * s);
        ctx.stroke();
      } else if (id === 'saxons') {
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.8 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 1 * s, cy - 23 * s);
        ctx.lineTo(cx - 1 * s, cy - 10 * s);
        ctx.moveTo(cx - 8 * s, cy - 17 * s);
        ctx.lineTo(cx + 6 * s, cy - 17 * s);
        ctx.stroke();
      }
    }

    drawFactionHeadgear(ctx, x, headY, s, faction) {
      const id = faction.id;
      if (id === 'denmark') {
        // Viking steel spangenhelm + curved ivory horns
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath();
        ctx.arc(x, headY - 1 * s, 6.2 * s, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2 * s;
        ctx.beginPath();
        ctx.moveTo(x - 5 * s, headY - 3 * s);
        ctx.quadraticCurveTo(x - 10 * s, headY - 6 * s, x - 8 * s, headY - 11 * s);
        ctx.moveTo(x + 5 * s, headY - 3 * s);
        ctx.quadraticCurveTo(x + 10 * s, headY - 6 * s, x + 8 * s, headY - 11 * s);
        ctx.stroke();
      } else if (id === 'romans') {
        // Roman bronze galea with faction-colored plume crest
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.arc(x, headY - 1 * s, 6 * s, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = faction.color;
        ctx.beginPath();
        ctx.ellipse(x, headY - 8 * s, 6.5 * s, 3 * s, 0, Math.PI, 0);
        ctx.fill();
      } else if (id === 'greeks') {
        // Corinthian bronze helm + sweeping faction-colored crest
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.arc(x, headY - 1 * s, 6 * s, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = faction.colorLight;
        ctx.beginPath();
        ctx.moveTo(x - 2 * s, headY - 6 * s);
        ctx.quadraticCurveTo(x + 2 * s, headY - 13 * s, x + 8 * s, headY - 6 * s);
        ctx.closePath();
        ctx.fill();
      } else if (id === 'saxons') {
        // Iron helm with faction-colored brow band
        ctx.fillStyle = '#64748b';
        ctx.beginPath();
        ctx.arc(x, headY - 1 * s, 6 * s, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = faction.colorLight;
        ctx.fillRect(x - 6 * s, headY - 2.5 * s, 12 * s, 2 * s);
      } else if (id === 'druids') {
        // Faction-colored hood + miniature antler crown
        ctx.fillStyle = faction.colorDark;
        ctx.beginPath();
        ctx.arc(x, headY - 1 * s, 6.5 * s, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = '#d6b485';
        ctx.lineWidth = 1.6 * s;
        ctx.beginPath();
        ctx.moveTo(x - 3 * s, headY - 6 * s);
        ctx.lineTo(x - 7 * s, headY - 12 * s);
        ctx.moveTo(x + 3 * s, headY - 6 * s);
        ctx.lineTo(x + 7 * s, headY - 12 * s);
        ctx.stroke();
      } else if (id === 'puebloans') {
        // Faction-colored headband + twin red-tip feathers
        ctx.fillStyle = faction.colorLight;
        ctx.fillRect(x - 6 * s, headY - 4 * s, 12 * s, 2.5 * s);
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2 * s;
        ctx.beginPath();
        ctx.moveTo(x - 2 * s, headY - 4 * s);
        ctx.lineTo(x - 6 * s, headY - 12 * s);
        ctx.moveTo(x + 2 * s, headY - 4 * s);
        ctx.lineTo(x + 5 * s, headY - 12 * s);
        ctx.stroke();
      }
    }

    drawFactionArmorDetails(ctx, cx, cy, s, faction, ws) {
      const id = faction.id;
      if (id === 'denmark') {
        // Shaggy pale wolf-fur collar mantle & leather baldric
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 20.5 * s, 8.2 * s * ws, 2.8 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 0.8 * s;
        ctx.stroke();
      } else if (id === 'romans') {
        // Lorica segmentata steel/bronze horizontal chest plates + gold belt
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.8)';
        ctx.lineWidth = 1.3 * s;
        for (const dy of [-18, -14.5, -11]) {
          ctx.beginPath();
          ctx.moveTo(cx - 6.2 * s * ws, cy + dy * s);
          ctx.lineTo(cx + 6.2 * s * ws, cy + dy * s);
          ctx.stroke();
        }
        ctx.fillStyle = '#facc15';
        ctx.fillRect(cx - 6 * s * ws, cy - 8.8 * s, 12 * s * ws, 2.0 * s);
      } else if (id === 'greeks') {
        // Gilded bronze muscle cuirass trim + white linen tunic hem
        ctx.fillStyle = 'rgba(250, 204, 21, 0.62)';
        ctx.beginPath();
        ctx.moveTo(cx - 6.2 * s * ws, cy - 19 * s);
        ctx.lineTo(cx + 6.2 * s * ws, cy - 19 * s);
        ctx.lineTo(cx + 4.8 * s * ws, cy - 11 * s);
        ctx.lineTo(cx - 4.8 * s * ws, cy - 11 * s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(cx - 5.8 * s * ws, cy - 8.5 * s, 11.6 * s * ws, 2.6 * s);
      } else if (id === 'saxons') {
        // Dark-leather ranger shoulder cloak + amber-buckled iron belt
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 20.5 * s, 7.6 * s * ws, 2.3 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(cx - 6 * s * ws, cy - 10 * s, 12 * s * ws, 2.2 * s);
        ctx.fillStyle = faction.colorLight;
        ctx.fillRect(cx - 1.8 * s, cy - 10.3 * s, 3.6 * s, 2.8 * s);
      } else if (id === 'druids') {
        // Draped faction-colored leaf shoulder mantle + glowing clasp
        ctx.fillStyle = faction.colorDark;
        ctx.beginPath();
        ctx.moveTo(cx - 8.5 * s * ws, cy - 20 * s);
        ctx.quadraticCurveTo(cx, cy - 14 * s, cx + 8.5 * s * ws, cy - 20 * s);
        ctx.lineTo(cx + 6 * s * ws, cy - 22.5 * s);
        ctx.lineTo(cx - 6 * s * ws, cy - 22.5 * s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = faction.colorLight;
        ctx.beginPath();
        ctx.arc(cx, cy - 18 * s, 1.8 * s, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'puebloans') {
        // Turquoise & ochre diagonal ceremonial chest bandolier
        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 2.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 6.5 * s * ws, cy - 20 * s);
        ctx.lineTo(cx + 5.5 * s * ws, cy - 8 * s);
        ctx.stroke();
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(cx - 5.8 * s * ws, cy - 9.2 * s, 11.6 * s * ws, 2.2 * s);
      }
    }

    drawFactionShield(ctx, cx, cy, s, faction, style) {
      // style: 'standard' (Vanguard), 'elite' (Elite Vanguard), 'tower' (Shieldwall)
      const id = faction.id;
      const isTower = style === 'tower';
      const isElite = style === 'elite';
      const rim = isElite ? '#facc15' : (id === 'greeks' ? '#eab308' : '#e2e8f0');

      if (id === 'denmark') {
        // Round Viking Shield with painted radial bands & steel/gold boss
        const sx = isTower ? cx - 3 * s : cx - 9.5 * s;
        const sy = isTower ? cy - 12.5 * s : cy - 13 * s;
        const r = isTower ? 10.6 * s : (isElite ? 7.6 * s : 6.8 * s);
        ctx.fillStyle = faction.color;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        // Alternating cream Viking wedges
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        for (const a0 of [0, Math.PI]) {
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.arc(sx, sy, r * 0.92, a0, a0 + Math.PI * 0.5);
          ctx.closePath();
          ctx.fill();
        }
        ctx.strokeStyle = rim;
        ctx.lineWidth = (isTower ? 2.1 : 1.6) * s;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.stroke();
        // Central boss
        ctx.fillStyle = isElite ? '#fef08a' : '#cbd5e1';
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.30, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'romans') {
        // Rectangular Curved Roman Scutum with gold trim & winged boss
        const w = isTower ? 17.5 * s : (isElite ? 12.5 * s : 11 * s);
        const h = isTower ? 22.5 * s : (isElite ? 16.5 * s : 15 * s);
        const sx = isTower ? cx - 11.5 * s : cx - 15 * s;
        const sy = isTower ? cy - 23.5 * s : cy - 21 * s;
        ctx.fillStyle = faction.color;
        ctx.fillRect(sx, sy, w, h);
        ctx.fillStyle = faction.colorDark;
        ctx.fillRect(sx + w * 0.5, sy, w * 0.5, h);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = (isTower ? 2.0 : 1.5) * s;
        ctx.strokeRect(sx, sy, w, h);
        // Gold legionary wings & central boss
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.2 * s;
        ctx.beginPath();
        ctx.moveTo(sx + w * 0.16, sy + h * 0.25);
        ctx.lineTo(sx + w * 0.84, sy + h * 0.75);
        ctx.moveTo(sx + w * 0.84, sy + h * 0.25);
        ctx.lineTo(sx + w * 0.16, sy + h * 0.75);
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(sx + w * 0.5, sy + h * 0.5, (isTower ? 3.0 : 2.1) * s, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'greeks') {
        // Circular Bronze Hoplon (Aspis) with crisp golden Lightning Bolt emblem
        const sx = isTower ? cx - 3 * s : cx - 9.5 * s;
        const sy = isTower ? cy - 12.5 * s : cy - 13 * s;
        const r = isTower ? 11.0 * s : (isElite ? 7.8 * s : 7.0 * s);
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = faction.color;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.78, 0, Math.PI * 2);
        ctx.fill();
        // Golden lightning bolt sigil
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = (isTower ? 2.0 : 1.5) * s;
        ctx.beginPath();
        ctx.moveTo(sx + r * 0.14, sy - r * 0.48);
        ctx.lineTo(sx - r * 0.22, sy - r * 0.02);
        ctx.lineTo(sx + r * 0.18, sy + r * 0.04);
        ctx.lineTo(sx - r * 0.14, sy + r * 0.48);
        ctx.stroke();
      } else if (id === 'druids') {
        // Living-Oak Carved Leaf Shield with moss accents & glowing emerald rune
        const sx = isTower ? cx - 3 * s : cx - 9.5 * s;
        const sy = isTower ? cy - 12.5 * s : cy - 13 * s;
        const rx = isTower ? 9.5 * s : (isElite ? 6.8 * s : 6.0 * s);
        const ry = isTower ? 12.0 * s : (isElite ? 9.0 * s : 8.2 * s);
        ctx.fillStyle = '#78350f';
        ctx.beginPath();
        ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isElite ? '#86efac' : faction.color;
        ctx.lineWidth = (isTower ? 2.2 : 1.6) * s;
        ctx.stroke();
        // Glowing Celtic spiral/rune core
        ctx.strokeStyle = faction.colorLight;
        ctx.lineWidth = 1.4 * s;
        ctx.beginPath();
        ctx.arc(sx, sy, rx * 0.45, 0, Math.PI * 1.65);
        ctx.stroke();
        ctx.fillStyle = '#bbf7d0';
        ctx.beginPath();
        ctx.arc(sx, sy, 1.8 * s, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'puebloans') {
        // Sunburst Woven Round Shield with faction-colored fill & rim
        const sx = isTower ? cx - 3 * s : cx - 9.5 * s;
        const sy = isTower ? cy - 13.0 * s : cy - 13.5 * s;
        const r = isTower ? 10.4 * s : (isElite ? 7.5 * s : 6.7 * s);
        // Hanging crimson feathers below shield rim
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.6 * s;
        for (const dx of [-0.45, 0, 0.45]) {
          ctx.beginPath();
          ctx.moveTo(sx + r * dx, sy + r * 0.85);
          ctx.lineTo(sx + r * dx * 1.15, sy + r + 4.2 * s);
          ctx.stroke();
        }
        ctx.fillStyle = faction.color;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = faction.colorLight;
        ctx.lineWidth = (isTower ? 2.4 : 1.8) * s;
        ctx.stroke();
        ctx.fillStyle = faction.color;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.56, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.25, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Saxons: Iconic Teardrop Kite Shield (riveted Tower Kite for Shieldwall)
        if (isTower) {
          ctx.fillStyle = faction.color;
          ctx.beginPath();
          ctx.moveTo(cx - 12 * s, cy - 23 * s);
          ctx.lineTo(cx + 6 * s, cy - 23 * s);
          ctx.lineTo(cx + 5 * s, cy - 8 * s);
          ctx.lineTo(cx - 3 * s, cy + 1 * s);
          ctx.lineTo(cx - 11 * s, cy - 8 * s);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 2.0 * s;
          ctx.stroke();
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 1.8 * s;
          ctx.beginPath();
          ctx.moveTo(cx - 3 * s, cy - 22 * s);
          ctx.lineTo(cx - 3 * s, cy - 2 * s);
          ctx.moveTo(cx - 10 * s, cy - 14 * s);
          ctx.lineTo(cx + 4 * s, cy - 14 * s);
          ctx.stroke();
          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.arc(cx - 3 * s, cy - 14 * s, 2.8 * s, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = faction.color;
          ctx.beginPath();
          ctx.moveTo(cx - 14 * s, cy - 21 * s);
          ctx.lineTo(cx - 3 * s, cy - 19 * s);
          ctx.lineTo(cx - 4 * s, cy - 9 * s);
          ctx.lineTo(cx - 9.5 * s, cy - 3 * s);
          ctx.lineTo(cx - 15 * s, cy - 10 * s);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = rim;
          ctx.lineWidth = (isElite ? 2.0 : 1.5) * s;
          ctx.stroke();
          ctx.fillStyle = isElite ? '#fef08a' : '#1e293b';
          ctx.beginPath();
          ctx.arc(cx - 9 * s, cy - 13 * s, 2.0 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    drawFactionMeleeWeapon(ctx, cx, cy, s, faction, isHeavy) {
      const id = faction.id;
      const reach = isHeavy ? 1.18 : 1.0;

      if (id === 'denmark') {
        // Bearded Viking Battleaxe (Gilded Double Dane-Axe when heavy)
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = (isHeavy ? 2.8 : 2.3) * s;
        ctx.beginPath();
        ctx.moveTo(cx + 8 * s, cy - 11 * s);
        ctx.lineTo(cx + (15 * reach) * s, cy - (32 * reach) * s);
        ctx.stroke();
        // Crescent bearded axe head
        const ax = cx + (14.5 * reach) * s;
        const ay = cy - (30 * reach) * s;
        ctx.fillStyle = isHeavy ? '#fef08a' : '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(ax, ay - 3.5 * s);
        ctx.quadraticCurveTo(ax + 8.5 * s, ay - 2 * s, ax + 6.5 * s, ay + 6.5 * s);
        ctx.quadraticCurveTo(ax + 1.5 * s, ay + 3 * s, ax - 1 * s, ay + 1.5 * s);
        ctx.closePath();
        ctx.fill();
        if (isHeavy) {
          ctx.beginPath();
          ctx.moveTo(ax - 1 * s, ay - 3 * s);
          ctx.quadraticCurveTo(ax - 7.5 * s, ay - 1 * s, ax - 5.5 * s, ay + 5.5 * s);
          ctx.closePath();
          ctx.fill();
        }
      } else if (id === 'romans') {
        // Broad Roman Gladius / Gilded Spatha with spherical gold pommel
        ctx.strokeStyle = isHeavy ? '#fef08a' : '#e2e8f0';
        ctx.lineWidth = (isHeavy ? 3.5 : 3.0) * s;
        ctx.beginPath();
        ctx.moveTo(cx + 9 * s, cy - 14 * s);
        ctx.lineTo(cx + (15.5 * reach) * s, cy - (29 * reach) * s);
        ctx.stroke();
        // Red grip + golden crossguard & pommel
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.6 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 6.5 * s, cy - 16 * s);
        ctx.lineTo(cx + 12.5 * s, cy - 13 * s);
        ctx.stroke();
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(cx + 7.5 * s, cy - 11.5 * s, 2.0 * s, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'greeks') {
        // Long Hoplite Dory Spear with gleaming bronze leaf blade & cobalt tassel
        ctx.strokeStyle = '#854d0e';
        ctx.lineWidth = 2.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 7 * s, cy - 5 * s);
        ctx.lineTo(cx + (15 * reach) * s, cy - (36 * reach) * s);
        ctx.stroke();
        const tx = cx + (15 * reach) * s;
        const ty = cy - (36 * reach) * s;
        ctx.fillStyle = isHeavy ? '#fef08a' : '#facc15';
        ctx.beginPath();
        ctx.moveTo(tx + 1.5 * s, ty - 6.5 * s);
        ctx.lineTo(tx - 2.6 * s, ty + 1.2 * s);
        ctx.lineTo(tx + 3.4 * s, ty + 1.8 * s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(tx - 1.5 * s, ty + 1.5 * s, 3.2 * s, 2.8 * s);
      } else if (id === 'druids') {
        // Gnarled Runic Oak Glaive / War-Staff with glowing emerald crescent
        ctx.strokeStyle = '#713f12';
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 8 * s, cy - 6 * s);
        ctx.lineTo(cx + (14.5 * reach) * s, cy - (33 * reach) * s);
        ctx.stroke();
        const gx = cx + (14.5 * reach) * s;
        const gy = cy - (33 * reach) * s;
        ctx.fillStyle = isHeavy ? '#bbf7d0' : '#4ade80';
        ctx.beginPath();
        ctx.arc(gx, gy, (isHeavy ? 4.4 : 3.5) * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#15803d';
        ctx.lineWidth = 1.2 * s;
        ctx.stroke();
      } else if (id === 'puebloans') {
        // Obsidian-Edged Macuahuitl War-Club / Spear with turquoise wrap
        ctx.strokeStyle = '#92400e';
        ctx.lineWidth = (isHeavy ? 3.8 : 3.2) * s;
        ctx.beginPath();
        ctx.moveTo(cx + 8.5 * s, cy - 12 * s);
        ctx.lineTo(cx + (16 * reach) * s, cy - (31 * reach) * s);
        ctx.stroke();
        // Jet-black obsidian jagged edge studs
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.0 * s;
        ctx.setLineDash([2.4 * s, 1.8 * s]);
        ctx.beginPath();
        ctx.moveTo(cx + 10.5 * s, cy - 17 * s);
        ctx.lineTo(cx + (17.5 * reach) * s, cy - (32 * reach) * s);
        ctx.stroke();
        ctx.setLineDash([]);
        // Turquoise wrist binding
        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 6.5 * s, cy - 14.5 * s);
        ctx.lineTo(cx + 12 * s, cy - 12 * s);
        ctx.stroke();
      } else {
        // Saxons: Steel Broadsword / Heavy Claymore with wide amber-gold crossguard
        ctx.strokeStyle = isHeavy ? '#f8fafc' : '#e2e8f0';
        ctx.lineWidth = (isHeavy ? 3.3 : 2.6) * s;
        ctx.beginPath();
        ctx.moveTo(cx + 9 * s, cy - 14 * s);
        ctx.lineTo(cx + (16 * reach) * s, cy - (32 * reach) * s);
        ctx.stroke();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = (isHeavy ? 2.8 : 2.4) * s;
        ctx.beginPath();
        ctx.moveTo(cx + 6 * s, cy - 16.5 * s);
        ctx.lineTo(cx + 14 * s, cy - 13.5 * s);
        ctx.stroke();
      }
    }

    drawBaseBody3D(ctx, cx, cy, s, faction, widthScale) {
      const ws = widthScale || 1;
      // Legs / boots
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(cx - 5 * s * ws, cy - 8 * s, 4 * s, 9 * s);
      ctx.fillRect(cx + 1 * s * ws, cy - 8 * s, 4 * s, 9 * s);

      // 3D faceted torso (left sunlit, right shaded)
      ctx.fillStyle = faction.colorLight;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 23 * s);
      ctx.lineTo(cx - 8 * s * ws, cy - 20 * s);
      ctx.lineTo(cx - 6 * s * ws, cy - 6 * s);
      ctx.lineTo(cx, cy - 5 * s);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = faction.colorDark;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 23 * s);
      ctx.lineTo(cx + 8 * s * ws, cy - 20 * s);
      ctx.lineTo(cx + 6 * s * ws, cy - 6 * s);
      ctx.lineTo(cx, cy - 5 * s);
      ctx.closePath();
      ctx.fill();

      // Faction-specific armor, fur mantle, cuirass, or sash detail
      this.drawFactionArmorDetails(ctx, cx, cy, s, faction, ws);

      // Head (faction skin tone: Romans medium-dark, Puebloans very dark)
      ctx.fillStyle = this.getFactionSkinTone(faction);
      ctx.beginPath();
      ctx.arc(cx, cy - 26 * s, 5.5 * s, 0, Math.PI * 2);
      ctx.fill();
      this.drawFactionHeadgear(ctx, cx, cy - 26 * s, s, faction);
    }

    getFactionSkinTone(faction) {
      const id = faction && faction.id;
      if (id === 'romans') return '#a66c46';
      if (id === 'puebloans') return '#4a2715';
      return '#f6cfb0';
    }

    drawVanguard3D(ctx, cx, cy, s, faction) {
      this.drawBaseBody3D(ctx, cx, cy, s, faction, 1.0);
      this.drawFactionMeleeWeapon(ctx, cx, cy, s, faction, false);
      this.drawFactionShield(ctx, cx, cy, s, faction, 'standard');
    }

    drawShieldwall3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      this.drawBaseBody3D(ctx, cx, cy, s, faction, 1.2);
      // Tall faction pike / sarissa / pilum behind the shieldwall
      const pikeTop = id === 'greeks' ? cy - 45 * s : cy - 39 * s;
      ctx.strokeStyle = id === 'druids' ? '#5c3a1e' : '#92400e';
      ctx.lineWidth = 2.2 * s;
      ctx.beginPath();
      ctx.moveTo(cx + 8 * s, cy - 2 * s);
      ctx.lineTo(cx + 11 * s, pikeTop);
      ctx.stroke();

      // Faction spearhead tip
      ctx.fillStyle = id === 'greeks' || id === 'romans' ? '#facc15' : (id === 'puebloans' ? '#0f172a' : (id === 'druids' ? '#4ade80' : '#e2e8f0'));
      ctx.beginPath();
      ctx.moveTo(cx + 11 * s, pikeTop - 5.5 * s);
      ctx.lineTo(cx + 8 * s, pikeTop + 2.5 * s);
      ctx.lineTo(cx + 14 * s, pikeTop + 2.5 * s);
      ctx.closePath();
      ctx.fill();

      // Oversized faction defensive Tower Shield in front
      this.drawFactionShield(ctx, cx, cy, s, faction, 'tower');
    }

    drawMarksmen3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      // Quiver behind back
      ctx.fillStyle = id === 'puebloans' ? '#0f766e' : '#78350f';
      ctx.fillRect(cx - 10 * s, cy - 23 * s, 4 * s, 12 * s);
      this.drawBaseBody3D(ctx, cx, cy, s, faction, 0.9);

      // Faction-styled Bow (Saxon extra-tall yew longbow, Druid glowing emerald bow, Greek gilded recurve, Puebloan turquoise bow, etc.)
      const bowR = id === 'saxons' ? 14.5 * s : 12.2 * s;
      const bowCol =
        id === 'druids' ? '#4ade80' :
        id === 'greeks' ? '#eab308' :
        id === 'puebloans' ? '#14b8a6' :
        id === 'romans' ? '#9a3412' :
        '#b45309';

      ctx.strokeStyle = bowCol;
      ctx.lineWidth = (id === 'saxons' ? 3.0 : 2.6) * s;
      ctx.beginPath();
      ctx.arc(cx + 7 * s, cy - 16 * s, bowR, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();

      // Taut bowstring
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.1 * s;
      ctx.beginPath();
      ctx.moveTo(cx + 9 * s, cy - 16 * s - bowR * 0.98);
      ctx.lineTo(cx + 5 * s, cy - 16 * s);
      ctx.lineTo(cx + 9 * s, cy - 16 * s + bowR * 0.98);
      ctx.stroke();

      // Faction-fletched Arrow
      ctx.strokeStyle = id === 'druids' ? '#86efac' : (id === 'puebloans' ? '#fb923c' : '#fde047');
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.moveTo(cx + 4 * s, cy - 16 * s);
      ctx.lineTo(cx + 21 * s, cy - 18 * s);
      ctx.stroke();
      // Arrowhead glint
      ctx.fillStyle = id === 'puebloans' ? '#0f172a' : (id === 'druids' ? '#4ade80' : '#f8fafc');
      ctx.beginPath();
      ctx.arc(cx + 21.5 * s, cy - 18 * s, 1.8 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    drawOutrider3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      // Faction Warhorse Coat & Mane Colors (Option 4 — Tabletop Chess-Knight Crest)
      const coatDark =
        id === 'denmark' ? '#475569' :
        id === 'romans' ? '#5c2d14' :
        id === 'greeks' ? '#94a3b8' :
        id === 'druids' ? '#3f2a1f' :
        id === 'puebloans' ? '#7c4212' :
        '#4a2a12';
      const coatMid =
        id === 'denmark' ? '#7c8ea3' :
        id === 'romans' ? '#8a431d' :
        id === 'greeks' ? '#e2e8f0' :
        id === 'druids' ? '#6b4c3b' :
        id === 'puebloans' ? '#c26d22' :
        '#784421';
      const maneCol =
        id === 'greeks' ? '#cbd5e1' :
        id === 'denmark' ? '#1e293b' :
        '#1c1008';

      const ink = '#0f172a';
      const t = this.time || 0;
      const rear = Math.sin(t * 2.6 + cx * 0.05) * 1.1 * s;
      const y0 = cy - 1 * s;

      ctx.save();
      // 1. Subtle Tabletop Miniature Plinth Base Disc with faction rim
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2.2 * s, 17.8 * s, 6.8 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = faction.colorLight;
      ctx.lineWidth = Math.max(1.2, 1.7 * s);
      ctx.stroke();

      // 2. Flowing dark-outlined tail
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4.8 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 12 * s, y0 - 11 * s);
      ctx.quadraticCurveTo(cx - 21 * s, y0 - 9 * s, cx - 19 * s, y0 + 1 * s);
      ctx.stroke();
      ctx.strokeStyle = maneCol;
      ctx.lineWidth = 2.8 * s;
      ctx.stroke();

      // 3. Planted hind legs + raised pawing front legs (rearing chess-knight stance)
      const inkLeg = (x1, y1, x2, y2, x3, y3, col) => {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 4.8 * s;
        ctx.beginPath();
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3);
        ctx.stroke();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.7 * s;
        ctx.stroke();
      };
      inkLeg(cx - 8 * s, y0 - 8 * s, cx - 10 * s, y0 - 2 * s, cx - 8 * s, y0 + 2.4 * s, coatDark);
      inkLeg(cx - 11 * s, y0 - 8 * s, cx - 13 * s, y0 - 1.5 * s, cx - 11.5 * s, y0 + 2.8 * s, coatMid);
      inkLeg(cx + 6.5 * s, y0 - 12 * s, cx + 13 * s, y0 - 11 * s - rear, cx + 11 * s, y0 - 4.5 * s - rear, coatDark);
      inkLeg(cx + 8.5 * s, y0 - 12.5 * s, cx + 16 * s, y0 - 13.5 * s - rear * 1.2, cx + 14.5 * s, y0 - 7.5 * s - rear * 1.2, coatMid);

      // 4. Angled rearing warhorse torso with crisp tabletop ink outline
      ctx.save();
      ctx.translate(cx - 1 * s, y0 - 12.5 * s);
      ctx.rotate(-0.22);
      ctx.fillStyle = coatMid;
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(1.2, 1.7 * s);
      ctx.beginPath();
      ctx.ellipse(0, 0, 14.2 * s, 6.6 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Pinto patch for Puebloan mustang
      if (id === 'puebloans') {
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath();
        ctx.ellipse(-4.5 * s, 0.5 * s, 4.8 * s, 3.2 * s, 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 5. Iconic High-Arched Chess-Knight Neck & Complete Sculpted Horse Head!
      const hx = cx + 12.5 * s;
      const hy = y0 - 29.2 * s - rear * 0.5;
      ctx.fillStyle = coatMid;
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(1.2, 1.7 * s);
      ctx.beginPath();
      ctx.moveTo(cx + 4 * s, y0 - 17 * s);
      ctx.quadraticCurveTo(cx + 4.5 * s, y0 - 29.8 * s, hx - 1 * s, hy - 2.5 * s);
      ctx.lineTo(hx + 3.2 * s, hy - 2.0 * s);
      ctx.lineTo(hx + 11.2 * s, hy + 4.2 * s);
      ctx.quadraticCurveTo(hx + 11.4 * s, hy + 7.2 * s, hx + 8.2 * s, hy + 7.6 * s);
      ctx.lineTo(hx + 2.5 * s, hy + 5.2 * s);
      ctx.quadraticCurveTo(cx + 12.5 * s, y0 - 17 * s, cx + 11.5 * s, y0 - 12 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Bold sculpted crested mane along chess-knight arch
      ctx.strokeStyle = maneCol;
      ctx.lineWidth = 3.6 * s;
      ctx.beginPath();
      ctx.moveTo(hx - 1.2 * s, hy - 2.2 * s);
      ctx.quadraticCurveTo(cx + 4.2 * s, y0 - 28.8 * s, cx + 3.2 * s, y0 - 17.5 * s);
      ctx.stroke();

      // Twin crisp alert ears
      ctx.fillStyle = coatMid;
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(1.0, 1.3 * s);
      ctx.beginPath();
      ctx.moveTo(hx - 1.2 * s, hy - 2.4 * s); ctx.lineTo(hx - 0.5 * s, hy - 8.2 * s); ctx.lineTo(hx + 2.2 * s, hy - 2.6 * s);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(hx + 1.0 * s, hy - 2.2 * s); ctx.lineTo(hx + 2.8 * s, hy - 8.5 * s); ctx.lineTo(hx + 4.2 * s, hy - 2.0 * s);
      ctx.closePath(); ctx.fill(); ctx.stroke();

      // Eye + crisp white glint + nostril + golden/turquoise bridle
      ctx.fillStyle = '#0f172a';
      ctx.beginPath(); ctx.arc(hx + 3.0 * s, hy + 1.0 * s, 1.4 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(hx + 3.4 * s, hy + 0.6 * s, 0.5 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath(); ctx.arc(hx + 9.4 * s, hy + 5.2 * s, 0.85 * s, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = id === 'puebloans' ? '#2dd4bf' : '#facc15';
      ctx.lineWidth = 1.3 * s;
      ctx.beginPath();
      ctx.moveTo(hx + 7.2 * s, hy + 2.2 * s);
      ctx.lineTo(hx + 5.5 * s, hy + 6.2 * s);
      ctx.stroke();

      // Faction steed crest ornaments (Druid stag antlers, Roman crimson / Greek azure horse plume)
      if (id === 'druids') {
        ctx.strokeStyle = '#d6b485';
        ctx.lineWidth = 1.4 * s;
        ctx.beginPath();
        ctx.moveTo(hx + 1.5 * s, hy - 7.5 * s); ctx.lineTo(hx + 4.2 * s, hy - 12.8 * s);
        ctx.moveTo(hx + 1.5 * s, hy - 7.5 * s); ctx.lineTo(hx - 1.5 * s, hy - 12.2 * s);
        ctx.stroke();
      } else if (id === 'romans' || id === 'greeks') {
        ctx.fillStyle = id === 'romans' ? '#dc2626' : '#38bdf8';
        ctx.beginPath();
        ctx.ellipse(hx + 1.4 * s, hy - 8.6 * s, 3.2 * s, 1.8 * s, -0.25, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Heraldic Saddle Blanket + Viking Flank Shield
      ctx.fillStyle = faction.color;
      ctx.strokeStyle = id === 'puebloans' ? '#2dd4bf' : '#facc15';
      ctx.lineWidth = 1.3 * s;
      ctx.beginPath();
      ctx.roundRect(cx - 8.5 * s, y0 - 20.5 * s, 13.5 * s, 8.8 * s, 2.4 * s);
      ctx.fill();
      ctx.stroke();

      if (id === 'denmark') {
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath(); ctx.arc(cx - 2 * s, y0 - 15.8 * s, 3.4 * s, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = faction.color; ctx.lineWidth = 1.4 * s; ctx.stroke();
      }

      // 7. Heroic Mounted Rider with crisp dark outline & faction headgear
      ctx.fillStyle = faction.colorLight;
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(1.1, 1.5 * s);
      ctx.beginPath();
      ctx.roundRect(cx - 6.8 * s, y0 - 32 * s, 10.5 * s, 12.2 * s, 2.6 * s);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = this.getFactionSkinTone(faction);
      ctx.beginPath();
      ctx.arc(cx - 1.5 * s, y0 - 36.2 * s, 4.9 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      this.drawFactionHeadgear(ctx, cx - 1.5 * s, y0 - 36.2 * s, s * 0.94, faction);

      // 8. Tall fluttering faction battle standard behind rider
      ctx.strokeStyle = id === 'puebloans' ? '#92400e' : '#f8fafc';
      ctx.lineWidth = 2.0 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 8 * s, y0 - 16 * s);
      ctx.lineTo(cx - 10 * s, y0 - 49 * s);
      ctx.stroke();

      const flagWave = Math.sin(t * 5 + cx * 0.1) * 1.4 * s;
      ctx.fillStyle = faction.color;
      ctx.strokeStyle = id === 'puebloans' ? '#2dd4bf' : '#facc15';
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 10 * s, y0 - 48 * s);
      ctx.lineTo(cx - 23.5 * s, y0 - 44.5 * s + flagWave);
      ctx.lineTo(cx - 18.5 * s, y0 - 41 * s);
      ctx.lineTo(cx - 23.5 * s, y0 - 37.5 * s + flagWave);
      ctx.lineTo(cx - 9.5 * s, y0 - 38.5 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    drawShadowCorps3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      // Crouched dark-cloaked 3D infiltrator with faction-styled twin blades
      const cloakCol =
        id === 'druids' ? '#052e16' :
        id === 'puebloans' ? '#291a12' :
        id === 'romans' ? '#2b0f14' :
        '#1e1b2e';

      ctx.fillStyle = cloakCol;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 28 * s);
      ctx.lineTo(cx - 12 * s, cy - 2 * s);
      ctx.lineTo(cx + 11 * s, cy - 2 * s);
      ctx.closePath();
      ctx.fill();

      // Faction scarf/sash
      ctx.fillStyle = faction.colorLight;
      ctx.fillRect(cx - 7 * s, cy - 18 * s, 14 * s, 3.8 * s);

      // Hooded head with glowing faction-tinted eyes
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx, cy - 23 * s, 5.8 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle =
        id === 'druids' ? '#4ade80' :
        id === 'puebloans' ? '#2dd4bf' :
        id === 'romans' ? '#f87171' :
        id === 'saxons' ? '#fbbf24' :
        '#38bdf8';
      ctx.fillRect(cx - 3 * s, cy - 23.5 * s, 2 * s, 1.5 * s);
      ctx.fillRect(cx + 1 * s, cy - 23.5 * s, 2 * s, 1.5 * s);

      // Twin gleaming faction blades (obsidian fangs for Puebloans, emerald thorns for Druids, steel daggers otherwise)
      ctx.strokeStyle = id === 'puebloans' ? '#0f172a' : (id === 'druids' ? '#4ade80' : '#e2e8f0');
      ctx.lineWidth = 2.3 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 8 * s, cy - 12 * s);
      ctx.lineTo(cx - 17 * s, cy - 19 * s);
      ctx.moveTo(cx + 8 * s, cy - 12 * s);
      ctx.lineTo(cx + 17 * s, cy - 19 * s);
      ctx.stroke();
    }

    drawSiege3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      // Faction-themed 3D Siege Engine!
      const frameTop = id === 'druids' ? '#3f6212' : (id === 'puebloans' ? '#c2410c' : (id === 'romans' ? '#92400e' : '#a16207'));
      const frameLeft = id === 'druids' ? '#365314' : (id === 'puebloans' ? '#9a3412' : '#854d0e');
      const frameRight = id === 'druids' ? '#1a2e05' : (id === 'puebloans' ? '#7c2d12' : '#713f12');

      // Timber / root chassis
      this.drawIsoBox(ctx, cx, cy - 3 * s, 15 * s, 8 * s, 8 * s, frameTop, frameLeft, frameRight);

      // Faction armored side-plate (Bronze for Romans/Greeks, Turquoise cloth for Puebloans, Moss for Druids)
      if (id === 'romans' || id === 'greeks') {
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.6 * s;
        ctx.strokeRect(cx - 7 * s, cy - 9 * s, 14 * s, 5 * s);
      } else if (id === 'puebloans') {
        ctx.fillStyle = '#14b8a6';
        ctx.fillRect(cx - 8 * s, cy - 8.5 * s, 16 * s, 2.5 * s);
      } else if (id === 'druids') {
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 10 * s, 10 * s, 3 * s, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Spoked wheels
      for (const wx of [-10, 10]) {
        ctx.fillStyle = '#451a03';
        ctx.beginPath();
        ctx.arc(cx + wx * s, cy - 1 * s, 5.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = id === 'romans' || id === 'greeks' ? '#facc15' : '#d97706';
        ctx.lineWidth = 1.6 * s;
        ctx.stroke();
      }

      if (id === 'romans') {
        // Precision Roman Ballista Bow Arms & Iron-Tipped Heavy Bolt
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 2.8 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 14 * s, cy - 16 * s);
        ctx.quadraticCurveTo(cx, cy - 24 * s, cx + 14 * s, cy - 16 * s);
        ctx.stroke();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 6 * s, cy - 11 * s);
        ctx.lineTo(cx - 15 * s, cy - 26 * s);
        ctx.stroke();
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(cx - 15.5 * s, cy - 26.5 * s, 2.8 * s, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Throwing arm & faction projectile
        ctx.strokeStyle = id === 'druids' ? '#65a30d' : '#b45309';
        ctx.lineWidth = 3.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx + 4 * s, cy - 10 * s);
        ctx.lineTo(cx - 14 * s, cy - 27 * s);
        ctx.stroke();
        // Projectile (Greek Fire pot, Druid glowing rune-boulder, Puebloan redrock/obsidian, Viking frost-stone)
        ctx.fillStyle =
          id === 'greeks' ? '#f97316' :
          id === 'druids' ? '#4ade80' :
          id === 'puebloans' ? '#9a3412' :
          id === 'denmark' ? '#cbd5e1' :
          '#94a3b8';
        ctx.beginPath();
        ctx.arc(cx - 15 * s, cy - 29 * s, 5.2 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = id === 'greeks' ? '#fef08a' : '#475569';
        ctx.lineWidth = 1.2 * s;
        ctx.stroke();
      }

      // Faction pennant on frame
      ctx.fillStyle = faction.color;
      ctx.beginPath();
      ctx.moveTo(cx + 10 * s, cy - 10 * s);
      ctx.lineTo(cx + 10 * s, cy - 25 * s);
      ctx.lineTo(cx + 21 * s, cy - 21 * s);
      ctx.lineTo(cx + 10 * s, cy - 17 * s);
      ctx.closePath();
      ctx.fill();
    }

    drawMedic3D(ctx, cx, cy, s, faction) {
      const id = faction.id;
      this.drawBaseBody3D(ctx, cx, cy, s, faction, 0.95);
      // White apothecary tabard with bright emerald cross
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(cx - 6 * s, cy - 19 * s, 12 * s, 12 * s);
      ctx.fillStyle = id === 'puebloans' ? '#14b8a6' : '#16a34a';
      ctx.fillRect(cx - 1.6 * s, cy - 17 * s, 3.2 * s, 8 * s);
      ctx.fillRect(cx - 4 * s, cy - 14.6 * s, 8 * s, 3.2 * s);
      // Glowing lantern / healing staff
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(cx + 10 * s, cy - 2 * s);
      ctx.lineTo(cx + 10 * s, cy - 28 * s);
      ctx.stroke();
      ctx.fillStyle = id === 'puebloans' ? '#5eead4' : '#4ade80';
      ctx.beginPath();
      ctx.arc(cx + 10 * s, cy - 30 * s, 4 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    drawWayfarer3D(ctx, cx, cy, s, faction) {
      // Druid Exclusive Long-Range Expedition Figure: emerald cloak, glowing bow & leaf motes
      ctx.fillStyle = '#14532d';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 27 * s);
      ctx.lineTo(cx - 13 * s, cy - 2 * s);
      ctx.lineTo(cx + 10 * s, cy - 2 * s);
      ctx.closePath();
      ctx.fill();
      this.drawBaseBody3D(ctx, cx, cy, s, faction, 0.95);
      // Glowing emerald runic longbow
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.6 * s;
      ctx.beginPath();
      ctx.arc(cx + 8 * s, cy - 17 * s, 13 * s, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
      // Orbiting self-supply vitality leaf mote
      const ang = this.time * 3;
      ctx.fillStyle = '#86efac';
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * 14 * s, cy - 22 * s + Math.sin(ang) * 4 * s, 2.6 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    drawGeneral3D(ctx, cx, cy, s, faction) {
      // High-Detail Warrior-Woman Supreme General (Chess Queen inspiration, strictly military garb)
      const id = faction.id;
      const wave = Math.sin(this.time * 4.2) * 2.5 * s;

      // 1) Two-tone billowing commander war-cape with gold hem
      ctx.fillStyle = faction.colorDark;
      ctx.beginPath();
      ctx.moveTo(cx - 6.5 * s, cy - 25 * s);
      ctx.lineTo(cx - 20 * s + wave, cy - 1 * s);
      ctx.lineTo(cx + 14 * s + wave * 0.4, cy - 2 * s);
      ctx.lineTo(cx + 6.5 * s, cy - 25 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.4 * s;
      ctx.stroke();

      // 2) Tall Gold-Banded War Standard with Emblem, Fringe & Finial
      const sx = cx - 12.5 * s;
      const sTop = cy - 47 * s;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.6 * s;
      ctx.beginPath();
      ctx.moveTo(sx, cy - 1 * s);
      ctx.lineTo(sx, sTop);
      ctx.stroke();
      ctx.fillStyle = faction.color;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(sx, sTop + 2 * s);
      ctx.lineTo(sx + 19 * s, sTop + 5 * s + wave * 0.6);
      ctx.lineTo(sx + 15 * s, sTop + 9 * s + wave * 0.5);
      ctx.lineTo(sx + 19 * s, sTop + 13 * s + wave * 0.6);
      ctx.lineTo(sx, sTop + 15 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(sx + 7.5 * s, sTop + 8.5 * s + wave * 0.3, 2.2 * s, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fef08a';
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1.6 * s;
      if (id === 'romans') {
        ctx.beginPath();
        ctx.moveTo(sx - 6 * s, sTop - 3 * s);
        ctx.lineTo(sx, sTop + 1 * s);
        ctx.lineTo(sx + 6 * s, sTop - 3 * s);
        ctx.stroke();
      } else if (id === 'greeks') {
        ctx.beginPath();
        ctx.moveTo(sx + 2 * s, sTop - 6 * s);
        ctx.lineTo(sx - 2 * s, sTop - 1 * s);
        ctx.lineTo(sx + 2 * s, sTop);
        ctx.lineTo(sx - 1 * s, sTop + 4 * s);
        ctx.stroke();
      } else if (id === 'druids') {
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.arc(sx, sTop - 2 * s, 3.2 * s, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'puebloans') {
        ctx.strokeStyle = '#2dd4bf';
        ctx.beginPath();
        ctx.arc(sx, sTop - 2 * s, 3.6 * s, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(sx, sTop - 6 * s);
        ctx.lineTo(sx + 3 * s, sTop - 1 * s);
        ctx.lineTo(sx, sTop + 2 * s);
        ctx.lineTo(sx - 3 * s, sTop - 1 * s);
        ctx.closePath();
        ctx.fill();
      }

      // 3) Armored Greaves & Sculpted Valkyrie / Commander Cuirass + Battle Tassets
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(cx - 5.0 * s, cy - 8.5 * s, 3.6 * s, 7.5 * s);
      ctx.fillRect(cx + 1.4 * s, cy - 8.5 * s, 3.6 * s, 7.5 * s);

      ctx.fillStyle = faction.colorDark;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.1 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 6.2 * s, cy - 13 * s);
      ctx.lineTo(cx + 6.2 * s, cy - 13 * s);
      ctx.lineTo(cx + 8.6 * s, cy - 5.5 * s);
      ctx.lineTo(cx - 8.6 * s, cy - 5.5 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = faction.color;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 8.2 * s, cy - 24.5 * s);
      ctx.lineTo(cx + 8.2 * s, cy - 24.5 * s);
      ctx.lineTo(cx + 6.0 * s, cy - 13 * s);
      ctx.lineTo(cx - 6.0 * s, cy - 13 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 6.2 * s, cy - 23 * s);
      ctx.lineTo(cx, cy - 16.5 * s);
      ctx.lineTo(cx + 6.2 * s, cy - 23 * s);
      ctx.stroke();
      ctx.fillStyle = '#facc15';
      ctx.fillRect(cx - 6.4 * s, cy - 14.2 * s, 12.8 * s, 2.3 * s);

      // 4) Flowing Warrior Hair / Valkyrie Braids
      const hairColor =
        id === 'denmark' ? '#f59e0b' :
        id === 'saxons' ? '#b45309' :
        id === 'druids' ? '#7c2d12' :
        '#1e1b18';
      ctx.fillStyle = hairColor;
      ctx.beginPath();
      ctx.moveTo(cx - 5.2 * s, cy - 31 * s);
      ctx.quadraticCurveTo(cx - 10.5 * s, cy - 23 * s, cx - 8.8 * s + wave * 0.35, cy - 13 * s);
      ctx.lineTo(cx - 5.2 * s, cy - 15 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + 5.2 * s, cy - 31 * s);
      ctx.quadraticCurveTo(cx + 10.5 * s, cy - 23 * s, cx + 8.8 * s + wave * 0.35, cy - 13 * s);
      ctx.lineTo(cx + 5.2 * s, cy - 15 * s);
      ctx.closePath();
      ctx.fill();
      if (id === 'puebloans') {
        ctx.fillStyle = '#14b8a6';
        ctx.fillRect(cx - 9.0 * s, cy - 17 * s, 3.2 * s, 1.8 * s);
        ctx.fillRect(cx + 5.8 * s, cy - 17 * s, 3.2 * s, 1.8 * s);
      }

      // 5) Sculpted Gold Pauldrons with Rivets
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#eab308';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.arc(cx + side * 8.4 * s, cy - 22.8 * s, 3.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx + side * 8.4 * s, cy - 23.5 * s, 1.1 * s, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6) Face & Faction Military Commander Helm (strictly military garb — no crown!)
      ctx.fillStyle = this.getFactionSkinTone(faction);
      ctx.beginPath();
      ctx.arc(cx, cy - 30 * s, 5.6 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(cx - 2.6 * s, cy - 30.2 * s, 1.5 * s, 1.4 * s);
      ctx.fillRect(cx + 1.1 * s, cy - 30.2 * s, 1.5 * s, 1.4 * s);
      ctx.fillStyle = id === 'puebloans' ? '#991b1b' : '#be123c';
      ctx.fillRect(cx - 1.1 * s, cy - 27.2 * s, 2.2 * s, 1.0 * s);

      const hy = cy - 31.2 * s;
      if (id === 'denmark') {
        // Shieldmaiden Valkyrie steel & gold winged spangenhelm
        ctx.fillStyle = '#94a3b8';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.arc(cx, hy, 6.2 * s, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#facc15';
        ctx.fillRect(cx - 6.2 * s, hy - 1.6 * s, 12.4 * s, 2.0 * s);
        ctx.fillRect(cx - 0.8 * s, hy - 1.0 * s, 1.6 * s, 4.0 * s);
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 5.5 * s, hy - 2 * s);
        ctx.lineTo(cx - 12.5 * s, hy - 10.5 * s);
        ctx.lineTo(cx - 8.5 * s, hy - 1.5 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx + 5.5 * s, hy - 2 * s);
        ctx.lineTo(cx + 12.5 * s, hy - 10.5 * s);
        ctx.lineTo(cx + 8.5 * s, hy - 1.5 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (id === 'romans') {
        ctx.fillStyle = '#d97706';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.arc(cx, hy, 6.1 * s, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#dc2626';
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.0 * s;
        ctx.beginPath();
        ctx.ellipse(cx, hy - 7.8 * s, 8.2 * s, 3.6 * s, 0, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (id === 'greeks') {
        ctx.fillStyle = '#eab308';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.arc(cx, hy, 6.1 * s, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillRect(cx - 5.6 * s, hy - 0.5 * s, 2.2 * s, 3.4 * s);
        ctx.fillRect(cx + 3.4 * s, hy - 0.5 * s, 2.2 * s, 3.4 * s);
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.0 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 2.5 * s, hy - 5.5 * s);
        ctx.quadraticCurveTo(cx + 2.5 * s, hy - 14.5 * s, cx + 9.5 * s, hy - 5.5 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (id === 'saxons') {
        ctx.fillStyle = '#475569';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.arc(cx, hy, 6.1 * s, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(cx - 6.1 * s, hy - 1.8 * s, 12.2 * s, 2.0 * s);
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(cx - 1.5 * s, hy - 6 * s);
        ctx.quadraticCurveTo(cx + 2 * s, hy - 13.5 * s, cx + 6.5 * s, hy - 8 * s);
        ctx.closePath();
        ctx.fill();
      } else if (id === 'druids') {
        ctx.fillStyle = '#166534';
        ctx.beginPath();
        ctx.arc(cx, hy, 6.4 * s, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#d97706';
        ctx.fillRect(cx - 6.0 * s, hy - 1.6 * s, 12.0 * s, 1.8 * s);
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 1.7 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 3.2 * s, hy - 5.5 * s);
        ctx.lineTo(cx - 7.8 * s, hy - 12.5 * s);
        ctx.moveTo(cx + 3.2 * s, hy - 5.5 * s);
        ctx.lineTo(cx + 7.8 * s, hy - 12.5 * s);
        ctx.stroke();
      } else if (id === 'puebloans') {
        ctx.fillStyle = '#14b8a6';
        ctx.fillRect(cx - 6.0 * s, hy - 2.6 * s, 12.0 * s, 2.6 * s);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(cx - 2 * s, hy - 2.6 * s, 4 * s, 2.6 * s);
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2.0 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 2.2 * s, hy - 2.6 * s);
        ctx.lineTo(cx - 6.5 * s, hy - 12.0 * s);
        ctx.moveTo(cx + 2.2 * s, hy - 2.6 * s);
        ctx.lineTo(cx + 5.5 * s, hy - 12.0 * s);
        ctx.stroke();
      }

      // 7) Command Buckler Shield (left) & Signature Weapon (right)
      ctx.fillStyle = faction.colorLight;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.arc(cx - 6.2 * s, cy - 15.5 * s, 5.0 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(cx - 6.2 * s, cy - 15.5 * s, 1.5 * s, 0, Math.PI * 2);
      ctx.fill();

      this.drawFactionMeleeWeapon(ctx, cx + 1.5 * s, cy - 2 * s, s * 1.1, faction, true);
    }

    drawEliteVanguard3D(ctx, cx, cy, s, faction) {
      // Short flowing war-cloak behind
      ctx.fillStyle = faction.colorDark;
      ctx.beginPath();
      ctx.moveTo(cx - 7 * s, cy - 22 * s);
      ctx.lineTo(cx - 14 * s, cy - 4 * s);
      ctx.lineTo(cx + 11 * s, cy - 5 * s);
      ctx.lineTo(cx + 7 * s, cy - 22 * s);
      ctx.closePath();
      ctx.fill();

      // Broader elite armored body
      this.drawBaseBody3D(ctx, cx, cy, s * 1.05, faction, 1.12);

      // Gilded shoulder pauldrons & heroic crest plume
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(cx - 8 * s, cy - 21 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.arc(cx + 8 * s, cy - 21 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.moveTo(cx - 1 * s, cy - 33 * s);
      ctx.quadraticCurveTo(cx + 5 * s, cy - 42 * s, cx + 10 * s, cy - 34 * s);
      ctx.closePath();
      ctx.fill();

      // Heavy gilded faction melee weapon & elite gilded faction shield
      this.drawFactionMeleeWeapon(ctx, cx, cy, s * 1.05, faction, true);
      this.drawFactionShield(ctx, cx, cy, s * 1.04, faction, 'elite');
    }

    drawKing3D(ctx, cx, cy, s, faction) {
      // High-Detail Regal Sovereign (Chess King) with ermine-spotted velvet mantle, sovereign crown, royal orb & scepter!
      const id = faction.id;
      const wave = Math.sin(this.time * 3.0) * 1.8 * s;

      // 1) Sweeping Royal Velvet Cloak with Gold Brocade & Ermine Lining
      ctx.fillStyle = faction.colorDark || '#7f1d1d';
      ctx.beginPath();
      ctx.moveTo(cx - 9 * s, cy - 26 * s);
      ctx.lineTo(cx - 20 * s + wave, cy - 0.5 * s);
      ctx.lineTo(cx + 19 * s + wave * 0.5, cy - 0.5 * s);
      ctx.lineTo(cx + 9 * s, cy - 26 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.6 * s;
      ctx.stroke();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.0 * s;
      ctx.stroke();

      // 2) Quartered Royal Surcoat & Gilded Filigree Breastplate
      ctx.fillStyle = faction.colorLight;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 26 * s);
      ctx.lineTo(cx - 10 * s, cy - 22 * s);
      ctx.lineTo(cx - 8 * s, cy - 3 * s);
      ctx.lineTo(cx, cy - 2 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = faction.color;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 26 * s);
      ctx.lineTo(cx + 10 * s, cy - 22 * s);
      ctx.lineTo(cx + 8 * s, cy - 3 * s);
      ctx.lineTo(cx, cy - 2 * s);
      ctx.closePath();
      ctx.fill();

      // Ornate Gold Belt & Royal Sash
      ctx.strokeStyle = id === 'puebloans' ? '#2dd4bf' : '#facc15';
      ctx.lineWidth = 2.6 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 7.5 * s, cy - 21 * s);
      ctx.lineTo(cx + 6.5 * s, cy - 6 * s);
      ctx.stroke();
      ctx.fillStyle = '#eab308';
      ctx.fillRect(cx - 8.5 * s, cy - 11 * s, 17 * s, 2.5 * s);

      // 3) Plush White Ermine Collar with Black Ermine Tails & Twin Gold Clasps
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 23.2 * s, 11 * s, 4.0 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.0 * s;
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      for (const ex of [-6.5, -2.2, 2.2, 6.5]) {
        ctx.beginPath();
        ctx.arc(cx + ex * s, cy - 23.0 * s, 0.85 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(cx - 6.5 * s, cy - 21.5 * s, 1.8 * s, 0, Math.PI * 2);
      ctx.arc(cx + 6.5 * s, cy - 21.5 * s, 1.8 * s, 0, Math.PI * 2);
      ctx.fill();

      // 4) Sovereign Face, Royal Beard & Eyes
      ctx.fillStyle = this.getFactionSkinTone(faction);
      ctx.beginPath();
      ctx.arc(cx, cy - 30.5 * s, 6.4 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = id === 'denmark' ? '#d97706' : id === 'saxons' ? '#92400e' : '#334155';
      ctx.beginPath();
      ctx.arc(cx, cy - 29.2 * s, 5.2 * s, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(cx - 2.6 * s, cy - 31.4 * s, 1.5 * s, 1.4 * s);
      ctx.fillRect(cx + 1.1 * s, cy - 31.4 * s, 1.5 * s, 1.4 * s);

      // 5) Velvet Crown Cap + Tall 5-Point Sovereign Crown + 3 Jewels
      const ky = cy - 35.5 * s;
      ctx.fillStyle = faction.color;
      ctx.beginPath();
      ctx.arc(cx, ky - 2 * s, 6.5 * s, Math.PI, 0);
      ctx.fill();

      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(cx - 8.5 * s, ky);
      ctx.lineTo(cx - 10.2 * s, ky - 9.5 * s);
      ctx.lineTo(cx - 4.8 * s, ky - 4.2 * s);
      ctx.lineTo(cx, ky - 13 * s);
      ctx.lineTo(cx + 4.8 * s, ky - 4.2 * s);
      ctx.lineTo(cx + 10.2 * s, ky - 9.5 * s);
      ctx.lineTo(cx + 8.5 * s, ky);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const mainJewel =
        id === 'greeks' ? '#38bdf8' :
        id === 'druids' ? '#22c55e' :
        id === 'puebloans' ? '#14b8a6' :
        '#ef4444';
      ctx.fillStyle = mainJewel;
      ctx.beginPath(); ctx.arc(cx, ky - 3.2 * s, 2.0 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath(); ctx.arc(cx - 5.2 * s, ky - 2.4 * s, 1.2 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#4ade80';
      ctx.beginPath(); ctx.arc(cx + 5.2 * s, ky - 2.4 * s, 1.2 * s, 0, Math.PI * 2); ctx.fill();

      // 6) Jeweled Royal Orb (Globus Cruciger) in Left Hand
      const ox = cx - 11.5 * s;
      const oy = cy - 15.5 * s;
      ctx.fillStyle = faction.colorLight;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.4 * s;
      ctx.beginPath();
      ctx.arc(ox, oy, 3.8 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ox, oy - 3.8 * s);
      ctx.lineTo(ox, oy - 7.5 * s);
      ctx.moveTo(ox - 2.2 * s, oy - 5.8 * s);
      ctx.lineTo(ox + 2.2 * s, oy - 5.8 * s);
      ctx.stroke();

      // 7) Faction-Bespoke Royal Scepter in Right Hand
      const rx = cx + 13 * s;
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 2.8 * s;
      ctx.beginPath();
      ctx.moveTo(rx - 1 * s, cy - 2 * s);
      ctx.lineTo(rx, cy - 35 * s);
      ctx.stroke();
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.moveTo(rx - 3.5 * s, cy - 32 * s);
      ctx.lineTo(rx + 3.5 * s, cy - 32 * s);
      ctx.stroke();
      ctx.fillStyle = id === 'druids' ? '#86efac' : (id === 'puebloans' ? '#5eead4' : '#fef08a');
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 1.1 * s;
      ctx.beginPath();
      ctx.arc(rx, cy - 37 * s, 4.2 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    drawMysteryFigure3D(ctx, cx, cy, s, faction) {
      // Stylized Heraldic War Banner & Faceted "?" Shield (matches the crisp low-poly unit art!)
      const col = faction.color || '#64748b';
      const light = faction.colorLight || '#94a3b8';
      const dark = faction.colorDark || '#1e293b';
      const wave = Math.sin(this.time * 4.2 + cx * 0.03) * 2.4 * s;

      ctx.save();

      // 1) Wooden banner pole with gilded spear finial
      const px = cx - 6 * s;
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = Math.max(1.6, 3.0 * s);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, cy + 1 * s);
      ctx.lineTo(px, cy - 39 * s);
      ctx.stroke();

      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.moveTo(px, cy - 45 * s);
      ctx.lineTo(px - 3.5 * s, cy - 38 * s);
      ctx.lineTo(px + 3.5 * s, cy - 38 * s);
      ctx.closePath();
      ctx.fill();

      // 2) Fluttering swallowtail war banner in faction colors
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(px + 1 * s, cy - 37 * s);
      ctx.lineTo(px + 22 * s, cy - 34 * s + wave);
      ctx.lineTo(px + 16 * s, cy - 27.5 * s + wave * 0.7);
      ctx.lineTo(px + 22 * s, cy - 21 * s + wave);
      ctx.lineTo(px + 1 * s, cy - 20 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = Math.max(1, 1.4 * s);
      ctx.stroke();

      // Gold heraldic bar on flag
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(px + 3 * s, cy - 29.5 * s + wave * 0.2, 11 * s, 2.2 * s);

      // 3) Stylized faceted Mystery Shield propped at the banner base
      const sx = cx + 4 * s;
      const sy = cy - 11 * s;
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 11 * s);
      ctx.lineTo(sx - 9 * s, sy - 9 * s);
      ctx.lineTo(sx - 8 * s, sy + 2 * s);
      ctx.lineTo(sx, sy + 11 * s);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 11 * s);
      ctx.lineTo(sx + 9 * s, sy - 9 * s);
      ctx.lineTo(sx + 8 * s, sy + 2 * s);
      ctx.lineTo(sx, sy + 11 * s);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = Math.max(1.2, 1.8 * s);
      ctx.beginPath();
      ctx.moveTo(sx, sy - 11 * s);
      ctx.lineTo(sx - 9 * s, sy - 9 * s);
      ctx.lineTo(sx - 8 * s, sy + 2 * s);
      ctx.lineTo(sx, sy + 11 * s);
      ctx.lineTo(sx + 8 * s, sy + 2 * s);
      ctx.lineTo(sx + 9 * s, sy - 9 * s);
      ctx.closePath();
      ctx.stroke();

      // 4) Crisp golden '?' directly on the shield face
      ctx.font = `900 ${Math.max(11, Math.round(13.5 * s))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillText('?', sx + 0.8 * s, sy + 0.8 * s);
      ctx.fillStyle = '#fef08a';
      ctx.fillText('?', sx, sy);

      ctx.restore();
    }

    drawGiant3D(ctx, cx, cy, s, faction) {
      // Big, hulking, slow, slightly goofy-but-STRONG faction-specific mythological Giants (~1.75x scale, no crowns!)
      const id = faction ? faction.id : 'saxons';
      const col = (faction && faction.color) || '#64748b';
      const light = (faction && faction.colorLight) || '#94a3b8';
      const dark = (faction && faction.colorDark) || '#1e293b';
      const sway = Math.sin(this.time * 1.7 + cx * 0.02) * 1.3 * s;

      ctx.save();

      // Shared hulking ogre/giant body helper (wide pear/barrel belly, sloped shoulders, heavy knuckle arms, big club)
      const drawHulkingBody = (opts) => {
        const { skinLight, skinMid, skinDark, beltColor, clothColor, clubStyle } = opts;

        // Thick stumpy pillar legs + giant bare/strapped feet
        for (const side of [-1, 1]) {
          const lx = cx + side * 9.2 * s;
          const lg = ctx.createLinearGradient(lx - 6 * s, cy - 22 * s, lx + 6 * s, cy);
          lg.addColorStop(0, skinLight);
          lg.addColorStop(0.55, skinMid);
          lg.addColorStop(1, skinDark);
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.roundRect(lx - 5.8 * s, cy - 22 * s, 11.6 * s, 21 * s, 4 * s);
          ctx.fill();
          ctx.strokeStyle = 'rgba(15,23,42,0.75)';
          ctx.lineWidth = Math.max(1, 1.3 * s);
          ctx.stroke();

          // Chunky giant foot
          ctx.fillStyle = skinDark;
          ctx.beginPath();
          ctx.ellipse(lx + side * 1.5 * s, cy - 1.5 * s, 7.6 * s, 3.8 * s, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Massive hunched barrel torso & big gut (pear-shaped strongman silhouette!)
        const tg = ctx.createRadialGradient(cx - 6 * s, cy - 42 * s, 4 * s, cx, cy - 34 * s, 26 * s);
        tg.addColorStop(0, skinLight);
        tg.addColorStop(0.58, skinMid);
        tg.addColorStop(1, skinDark);
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.moveTo(cx - 19 * s, cy - 47 * s);
        ctx.quadraticCurveTo(cx, cy - 56 * s, cx + 19 * s, cy - 47 * s);
        ctx.quadraticCurveTo(cx + 22 * s, cy - 32 * s, cx + 16 * s, cy - 18 * s);
        ctx.quadraticCurveTo(cx, cy - 13 * s, cx - 16 * s, cy - 18 * s);
        ctx.quadraticCurveTo(cx - 22 * s, cy - 32 * s, cx - 19 * s, cy - 47 * s);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(15,23,42,0.78)';
        ctx.lineWidth = Math.max(1.2, 1.5 * s);
        ctx.stroke();

        // Faction loincloth / kilt & chunky leather belt
        ctx.fillStyle = clothColor || col;
        ctx.beginPath();
        ctx.moveTo(cx - 15.5 * s, cy - 23 * s);
        ctx.lineTo(cx + 15.5 * s, cy - 23 * s);
        ctx.lineTo(cx + 13 * s, cy - 10 * s);
        ctx.lineTo(cx + 5 * s, cy - 13 * s);
        ctx.lineTo(cx, cy - 8.5 * s);
        ctx.lineTo(cx - 5 * s, cy - 13 * s);
        ctx.lineTo(cx - 13 * s, cy - 10 * s);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(15,23,42,0.65)';
        ctx.lineWidth = Math.max(0.9, 1.1 * s);
        ctx.stroke();

        ctx.fillStyle = beltColor || '#5c3a21';
        ctx.beginPath();
        ctx.roundRect(cx - 16.5 * s, cy - 25.5 * s, 33 * s, 5.2 * s, 2 * s);
        ctx.fill();
        ctx.fillStyle = '#d97706';
        ctx.fillRect(cx - 3.2 * s, cy - 25.1 * s, 6.4 * s, 4.4 * s);

        // Giant hunched knuckle-dragging arms
        for (const side of [-1, 1]) {
          const sx = cx + side * 20.5 * s;
          const handY = cy - 11 * s + sway * side * 0.6;
          const ag = ctx.createLinearGradient(sx - 6 * s, cy - 48 * s, sx + 6 * s, handY);
          ag.addColorStop(0, skinLight);
          ag.addColorStop(0.6, skinMid);
          ag.addColorStop(1, skinDark);
          ctx.fillStyle = ag;
          ctx.beginPath();
          ctx.moveTo(cx + side * 14 * s, cy - 48 * s);
          ctx.quadraticCurveTo(sx + side * 6 * s, cy - 42 * s, sx + side * 4.5 * s, handY);
          ctx.lineTo(sx - side * 5.2 * s, handY);
          ctx.quadraticCurveTo(sx - side * 4 * s, cy - 34 * s, cx + side * 12 * s, cy - 35 * s);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(15,23,42,0.75)';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.stroke();

          // Huge meaty fist
          ctx.fillStyle = skinMid;
          ctx.beginPath();
          ctx.arc(sx, handY + 1.5 * s, 6.8 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Huge weapon held in right fist (club / trunk / ice club / pillar / stone maul)
        const wx = cx + 22 * s;
        const wy = cy - 11 * s + sway * 0.6;
        if (clubStyle === 'ice') {
          ctx.fillStyle = '#bae6fd';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.beginPath();
          ctx.moveTo(wx - 2.5 * s, wy + 2 * s);
          ctx.lineTo(wx + 2.5 * s, wy + 2 * s);
          ctx.lineTo(wx + 9 * s, wy - 29 * s);
          ctx.lineTo(wx + 3.5 * s, wy - 35 * s);
          ctx.lineTo(wx - 2 * s, wy - 27 * s);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (clubStyle === 'pillar') {
          // Chipped marble colosseum pillar chunk!
          ctx.fillStyle = '#f1f5f9';
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.beginPath();
          ctx.moveTo(wx - 3 * s, wy + 2 * s);
          ctx.lineTo(wx + 3 * s, wy + 2 * s);
          ctx.lineTo(wx + 10.5 * s, wy - 26 * s);
          ctx.lineTo(wx + 6 * s, wy - 31 * s);
          ctx.lineTo(wx + 1.5 * s, wy - 28 * s);
          ctx.lineTo(wx - 2.5 * s, wy - 30 * s);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          // Fluted pillar grooves
          ctx.strokeStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.moveTo(wx + 1 * s, wy - 2 * s);
          ctx.lineTo(wx + 5 * s, wy - 26 * s);
          ctx.stroke();
        } else if (clubStyle === 'stone_maul') {
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 4.2 * s;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(wx - 1 * s, wy + 3 * s);
          ctx.lineTo(wx + 7 * s, wy - 28 * s);
          ctx.stroke();
          ctx.fillStyle = '#9a3412';
          ctx.strokeStyle = '#1c1917';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.beginPath();
          ctx.roundRect(wx - 1.5 * s, wy - 35 * s, 16 * s, 11 * s, 3 * s);
          ctx.fill();
          ctx.stroke();
          // Turquoise band on stone maul
          ctx.fillStyle = '#14b8a6';
          ctx.fillRect(wx + 4.5 * s, wy - 34.5 * s, 3.2 * s, 10 * s);
        } else {
          // Rough knotted tree-trunk wooden club (Cyclops / Hill Giant)
          const cg = ctx.createLinearGradient(wx, wy, wx + 8 * s, wy - 32 * s);
          cg.addColorStop(0, '#78350f');
          cg.addColorStop(1, '#451a03');
          ctx.fillStyle = cg;
          ctx.strokeStyle = '#1c1917';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.beginPath();
          ctx.moveTo(wx - 2.2 * s, wy + 3 * s);
          ctx.lineTo(wx + 2.5 * s, wy + 3 * s);
          ctx.lineTo(wx + 11 * s, wy - 29 * s);
          ctx.quadraticCurveTo(wx + 5 * s, wy - 36 * s, wx - 1 * s, wy - 28 * s);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          // Stubby wood knots / iron band
          ctx.fillStyle = clubStyle === 'iron_club' ? '#94a3b8' : '#92400e';
          ctx.beginPath();
          ctx.arc(wx + 8.5 * s, wy - 22 * s, 2.3 * s, 0, Math.PI * 2);
          ctx.arc(wx + 2.5 * s, wy - 26 * s, 2.1 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      // ==================== 1. DENMARK: FROST JOTUNN (ICE GIANT) ====================
      if (id === 'denmark') {
        drawHulkingBody({
          skinLight: '#dbeafe',
          skinMid: '#93c5fd',
          skinDark: '#3b82f6',
          beltColor: '#451a03',
          clothColor: col,
          clubStyle: 'ice',
        });

        // Shaggy fur shoulder pelt & jagged ice crystal spikes on left shoulder
        ctx.fillStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.ellipse(cx - 15 * s, cy - 48 * s, 9.5 * s, 5.5 * s, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e0f2fe';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = Math.max(0.9, 1.1 * s);
        ctx.beginPath();
        ctx.moveTo(cx - 21 * s, cy - 49 * s);
        ctx.lineTo(cx - 26 * s, cy - 61 * s);
        ctx.lineTo(cx - 16 * s, cy - 52 * s);
        ctx.lineTo(cx - 15 * s, cy - 63 * s);
        ctx.lineTo(cx - 10 * s, cy - 51 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Hunched big goofy Frost Giant head + snowy beard + underbite tusks
        ctx.fillStyle = '#bfdbfe';
        ctx.strokeStyle = '#1e3a8a';
        ctx.lineWidth = Math.max(1.1, 1.4 * s);
        ctx.beginPath();
        ctx.roundRect(cx - 10.5 * s, cy - 64.5 * s, 21 * s, 18.5 * s, 6 * s);
        ctx.fill();
        ctx.stroke();

        // Big shaggy white Viking beard
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.moveTo(cx - 9.5 * s, cy - 51 * s);
        ctx.lineTo(cx + 9.5 * s, cy - 51 * s);
        ctx.lineTo(cx + 7 * s, cy - 39 * s);
        ctx.lineTo(cx, cy - 35 * s);
        ctx.lineTo(cx - 7 * s, cy - 39 * s);
        ctx.closePath();
        ctx.fill();

        // Heavy sloped caveman brow & slightly cross-eyed icy stare
        ctx.fillStyle = '#60a5fa';
        ctx.fillRect(cx - 9 * s, cy - 59.5 * s, 18 * s, 3.6 * s);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx - 4.2 * s, cy - 55.2 * s, 2.5 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4.2 * s, cy - 55.2 * s, 2.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(cx - 3.6 * s, cy - 55.0 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.arc(cx + 3.6 * s, cy - 55.0 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.fill();

        // Goofy underbite tusks poking up from beard
        ctx.fillStyle = '#fef9c3';
        ctx.beginPath();
        ctx.moveTo(cx - 6 * s, cy - 49 * s);
        ctx.lineTo(cx - 4.5 * s, cy - 53 * s);
        ctx.lineTo(cx - 2.5 * s, cy - 49 * s);
        ctx.moveTo(cx + 2.5 * s, cy - 49 * s);
        ctx.lineTo(cx + 4.5 * s, cy - 53 * s);
        ctx.lineTo(cx + 6 * s, cy - 49 * s);
        ctx.fill();

        // Comically small crooked horned iron cap perched on his huge head
        ctx.fillStyle = '#64748b';
        ctx.beginPath();
        ctx.arc(cx, cy - 63.5 * s, 7.5 * s, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2.6 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 6.5 * s, cy - 65 * s);
        ctx.quadraticCurveTo(cx - 13 * s, cy - 69 * s, cx - 10 * s, cy - 75 * s);
        ctx.moveTo(cx + 6.5 * s, cy - 65 * s);
        ctx.quadraticCurveTo(cx + 13 * s, cy - 69 * s, cx + 11 * s, cy - 73 * s);
        ctx.stroke();

      // ==================== 2. ROMANS: COLOSSEUM ARENA BEHEMOTH ====================
      } else if (id === 'romans') {
        drawHulkingBody({
          skinLight: '#c48960',
          skinMid: '#a06742',
          skinDark: '#693e22',
          beltColor: '#7c2d12',
          clothColor: col,
          clubStyle: 'pillar',
        });

        // Crimson gladiator leather chest-strap & oversized bronze shoulder pauldron on left arm
        ctx.strokeStyle = col;
        ctx.lineWidth = 5.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 16 * s, cy - 48 * s);
        ctx.lineTo(cx + 12 * s, cy - 25 * s);
        ctx.stroke();

        ctx.fillStyle = '#d97706';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = Math.max(1.1, 1.4 * s);
        ctx.beginPath();
        ctx.ellipse(cx - 17 * s, cy - 48 * s, 9.5 * s, 7.5 * s, -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Big blocky brute head + heavy unibrow + square dim-witted jaw
        ctx.fillStyle = '#ae734c';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = Math.max(1.1, 1.4 * s);
        ctx.beginPath();
        ctx.roundRect(cx - 10.5 * s, cy - 64.5 * s, 21 * s, 18.5 * s, 5.5 * s);
        ctx.fill();
        ctx.stroke();

        // Thick unibrow & small earnest eyes
        ctx.fillStyle = '#3f2310';
        ctx.fillRect(cx - 7.8 * s, cy - 58.5 * s, 15.6 * s, 3.0 * s);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx - 4 * s, cy - 54.5 * s, 2.3 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4 * s, cy - 54.5 * s, 2.3 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(cx - 3.8 * s, cy - 54.5 * s, 1.1 * s, 0, Math.PI * 2);
        ctx.arc(cx + 3.8 * s, cy - 54.5 * s, 1.1 * s, 0, Math.PI * 2);
        ctx.fill();

        // Goofy flat toothy grimace
        ctx.fillStyle = '#451a03';
        ctx.beginPath();
        ctx.roundRect(cx - 5.8 * s, cy - 50.2 * s, 11.6 * s, 3.6 * s, 1.5 * s);
        ctx.fill();
        ctx.fillStyle = '#fefce8';
        ctx.fillRect(cx - 4.2 * s, cy - 49.8 * s, 2.2 * s, 2.4 * s);
        ctx.fillRect(cx + 1.8 * s, cy - 49.8 * s, 2.2 * s, 2.4 * s);

        // Slightly-too-small gladiator bronze brow-cap with fluffy crimson plume (no crown!)
        ctx.fillStyle = '#b45309';
        ctx.beginPath();
        ctx.arc(cx, cy - 62.5 * s, 8.2 * s, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(cx, cy - 71.5 * s, 8.5 * s, 4.2 * s, 0, Math.PI, 0);
        ctx.fill();

      // ==================== 3. GREEKS: HUGE ONE-EYED CYCLOPS! ====================
      } else if (id === 'greeks') {
        drawHulkingBody({
          skinLight: '#f1c7a4',
          skinMid: '#d59c72',
          skinDark: '#8f5938',
          beltColor: '#1e3a8a',
          clothColor: col,
          clubStyle: 'wood',
        });

        // Blue Hellenic shoulder tunic draped over left shoulder
        ctx.fillStyle = col;
        ctx.strokeStyle = light;
        ctx.lineWidth = Math.max(1, 1.3 * s);
        ctx.beginPath();
        ctx.moveTo(cx - 18 * s, cy - 50 * s);
        ctx.lineTo(cx - 4 * s, cy - 49 * s);
        ctx.lineTo(cx + 14 * s, cy - 23 * s);
        ctx.lineTo(cx - 15 * s, cy - 23 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Massive bald/shaggy Cyclops head with big floppy ears
        ctx.fillStyle = '#d59c72';
        ctx.beginPath();
        ctx.ellipse(cx - 11.5 * s, cy - 55 * s, 3.4 * s, 5.2 * s, -0.2, 0, Math.PI * 2);
        ctx.ellipse(cx + 11.5 * s, cy - 55 * s, 3.4 * s, 5.2 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();

        const cg = ctx.createRadialGradient(cx - 3 * s, cy - 61 * s, 2 * s, cx, cy - 56 * s, 14 * s);
        cg.addColorStop(0, '#f4cfb0');
        cg.addColorStop(0.65, '#d59c72');
        cg.addColorStop(1, '#8f5938');
        ctx.fillStyle = cg;
        ctx.strokeStyle = '#5c3317';
        ctx.lineWidth = Math.max(1.2, 1.5 * s);
        ctx.beginPath();
        ctx.roundRect(cx - 11.2 * s, cy - 69 * s, 22.4 * s, 22 * s, 9 * s);
        ctx.fill();
        ctx.stroke();

        // Scruffy tuft of dark curly hair on top (no crown!)
        ctx.fillStyle = '#29170d';
        ctx.beginPath();
        ctx.arc(cx - 4 * s, cy - 68.5 * s, 4.2 * s, 0, Math.PI * 2);
        ctx.arc(cx + 1 * s, cy - 70 * s, 4.8 * s, 0, Math.PI * 2);
        ctx.arc(cx + 5.5 * s, cy - 68 * s, 3.8 * s, 0, Math.PI * 2);
        ctx.fill();

        // ONE GIANT EXPRESSIVE CYCLOPS EYE right in the center!
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#5c3317';
        ctx.lineWidth = Math.max(1.1, 1.4 * s);
        ctx.beginPath();
        ctx.ellipse(cx, cy - 58.2 * s, 6.8 * s, 5.4 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Blue-gold iris + pupil looking slightly derpy
        const eyeDrift = Math.sin(this.time * 1.4) * 1.1 * s;
        ctx.fillStyle = '#0284c7';
        ctx.beginPath();
        ctx.arc(cx + eyeDrift, cy - 58.0 * s, 3.6 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(cx + eyeDrift, cy - 58.0 * s, 1.9 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx + eyeDrift - 1.3 * s, cy - 59.3 * s, 1.0 * s, 0, Math.PI * 2);
        ctx.fill();

        // Thick goofy arched single eyebrow above the giant eye
        ctx.strokeStyle = '#29170d';
        ctx.lineWidth = 3.0 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 7.8 * s, cy - 63.6 * s);
        ctx.quadraticCurveTo(cx, cy - 67.2 * s, cx + 7.8 * s, cy - 63.6 * s);
        ctx.stroke();

        // Big dopey toothy grin
        ctx.fillStyle = '#451a03';
        ctx.beginPath();
        ctx.moveTo(cx - 7 * s, cy - 50.5 * s);
        ctx.quadraticCurveTo(cx, cy - 45.2 * s, cx + 7 * s, cy - 50.5 * s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fefce8';
        ctx.fillRect(cx - 4.5 * s, cy - 50.5 * s, 2.5 * s, 2.6 * s);
        ctx.fillRect(cx + 1.8 * s, cy - 50.5 * s, 2.5 * s, 2.2 * s);

      // ==================== 4. SAXONS: MOSSY HILL GIANT / BOG TROLL ====================
      } else if (id === 'saxons') {
        drawHulkingBody({
          skinLight: '#b8c49e',
          skinMid: '#8a9a6e',
          skinDark: '#556341',
          beltColor: '#451a03',
          clothColor: col,
          clubStyle: 'iron_club',
        });

        // Patchy amber hide shoulder-wrap
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(cx - 18 * s, cy - 49 * s);
        ctx.quadraticCurveTo(cx - 6 * s, cy - 42 * s, cx + 16 * s, cy - 48 * s);
        ctx.lineTo(cx + 12 * s, cy - 39 * s);
        ctx.quadraticCurveTo(cx - 2 * s, cy - 34 * s, cx - 16 * s, cy - 40 * s);
        ctx.closePath();
        ctx.fill();

        // Big pointed troll ears
        ctx.fillStyle = '#8a9a6e';
        ctx.strokeStyle = '#364128';
        ctx.lineWidth = Math.max(1, 1.3 * s);
        ctx.beginPath();
        ctx.moveTo(cx - 9 * s, cy - 57 * s);
        ctx.lineTo(cx - 18 * s, cy - 62 * s);
        ctx.lineTo(cx - 9 * s, cy - 51 * s);
        ctx.moveTo(cx + 9 * s, cy - 57 * s);
        ctx.lineTo(cx + 18 * s, cy - 62 * s);
        ctx.lineTo(cx + 9 * s, cy - 51 * s);
        ctx.fill();
        ctx.stroke();

        // Heavy hunched pear-shaped Troll head (no crown!)
        ctx.fillStyle = '#a3b18a';
        ctx.beginPath();
        ctx.roundRect(cx - 10.5 * s, cy - 64.5 * s, 21 * s, 19 * s, 7.5 * s);
        ctx.fill();
        ctx.stroke();

        // Dumb droopy eyes + big bulbous troll nose + single crooked snaggletooth
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx - 4.4 * s, cy - 57.5 * s, 2.5 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4.4 * s, cy - 57.5 * s, 2.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(cx - 4.8 * s, cy - 57.2 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4.8 * s, cy - 57.2 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.fill();

        // Droopy brow lids
        ctx.fillStyle = '#6f7e56';
        ctx.fillRect(cx - 7.5 * s, cy - 60.5 * s, 15 * s, 2.6 * s);

        // Bulbous nose
        ctx.fillStyle = '#79895d';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 53.5 * s, 4.2 * s, 3.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crooked dumb jaw + big snaggletooth
        ctx.strokeStyle = '#364128';
        ctx.lineWidth = 1.6 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 6.5 * s, cy - 48.5 * s);
        ctx.quadraticCurveTo(cx, cy - 46.8 * s, cx + 6.5 * s, cy - 49.5 * s);
        ctx.stroke();
        ctx.fillStyle = '#fef9c3';
        ctx.beginPath();
        ctx.moveTo(cx + 2 * s, cy - 48.8 * s);
        ctx.lineTo(cx + 4.2 * s, cy - 53.2 * s);
        ctx.lineTo(cx + 5.8 * s, cy - 49.2 * s);
        ctx.closePath();
        ctx.fill();

      // ==================== 5. DRUIDS: ANCIENT TREANT (HULKING TREE GIANT) ====================
      } else if (id === 'druids') {
        // Thick twisted root-trunk legs
        for (const side of [-1, 1]) {
          const lx = cx + side * 9 * s;
          ctx.fillStyle = '#5c3a21';
          ctx.strokeStyle = '#29170d';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.beginPath();
          ctx.moveTo(lx - 5 * s, cy - 23 * s);
          ctx.lineTo(lx + 5 * s, cy - 23 * s);
          ctx.lineTo(lx + 7.5 * s, cy);
          ctx.lineTo(lx - 7.5 * s, cy);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }

        // Massive gnarled oak trunk body
        const barkGrad = ctx.createLinearGradient(cx - 19 * s, cy - 56 * s, cx + 19 * s, cy - 16 * s);
        barkGrad.addColorStop(0, '#8b5e3c');
        barkGrad.addColorStop(0.5, '#6b4423');
        barkGrad.addColorStop(1, '#3b2313');
        ctx.fillStyle = barkGrad;
        ctx.strokeStyle = '#24140a';
        ctx.lineWidth = Math.max(1.2, 1.6 * s);
        ctx.beginPath();
        ctx.moveTo(cx - 18 * s, cy - 50 * s);
        ctx.quadraticCurveTo(cx, cy - 60 * s, cx + 18 * s, cy - 50 * s);
        ctx.lineTo(cx + 15 * s, cy - 18 * s);
        ctx.quadraticCurveTo(cx, cy - 14 * s, cx - 15 * s, cy - 18 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Bark grain lines + mossy emerald hollow heart
        ctx.strokeStyle = 'rgba(30, 15, 5, 0.45)';
        ctx.lineWidth = 1.3 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 9 * s, cy - 45 * s);
        ctx.lineTo(cx - 7 * s, cy - 22 * s);
        ctx.moveTo(cx + 8 * s, cy - 46 * s);
        ctx.lineTo(cx + 10 * s, cy - 23 * s);
        ctx.stroke();

        // Glowing emerald sap knot in chest
        const pulse = 0.72 + Math.sin(this.time * 3) * 0.25;
        ctx.fillStyle = `rgba(74, 222, 128, ${pulse.toFixed(2)})`;
        ctx.beginPath();
        ctx.ellipse(cx, cy - 33 * s, 4.5 * s, 6.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();

        // Giant gnarled branch arms hanging low with wooden club-fists
        for (const side of [-1, 1]) {
          const sx = cx + side * 20.5 * s;
          const handY = cy - 9 * s + sway * side * 0.6;
          ctx.fillStyle = '#6b4423';
          ctx.strokeStyle = '#24140a';
          ctx.lineWidth = Math.max(1.1, 1.4 * s);
          ctx.beginPath();
          ctx.roundRect(sx - 5.2 * s, cy - 48 * s, 10.4 * s, 36 * s, 4 * s);
          ctx.fill();
          ctx.stroke();
          // Big gnarled wooden fist
          ctx.beginPath();
          ctx.arc(sx, handY, 7.2 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Lush emerald leaf-canopy shoulders & mossy beard
        ctx.fillStyle = col;
        for (const [bx, by, br] of [
          [-19, -50, 8.5], [-12, -55, 7.5], [19, -50, 8.5], [12, -55, 7.5],
          [-6, -68, 7], [6, -68, 7], [0, -71, 8],
        ]) {
          ctx.beginPath();
          ctx.arc(cx + bx * s, cy + by * s, br * s, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = light;
        for (const [bx, by, br] of [[-18, -53, 4.5], [17, -53, 4.5], [-2, -72, 4.8]]) {
          ctx.beginPath();
          ctx.arc(cx + bx * s, cy + by * s, br * s, 0, Math.PI * 2);
          ctx.fill();
        }

        // Sprawling wooden branch antlers sticking out of leafy top (no crown!)
        ctx.strokeStyle = '#5c3a21';
        ctx.lineWidth = 3.0 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 8 * s, cy - 66 * s);
        ctx.lineTo(cx - 17 * s, cy - 77 * s);
        ctx.moveTo(cx - 13 * s, cy - 72 * s);
        ctx.lineTo(cx - 11 * s, cy - 79 * s);
        ctx.moveTo(cx + 8 * s, cy - 66 * s);
        ctx.lineTo(cx + 17 * s, cy - 77 * s);
        ctx.moveTo(cx + 13 * s, cy - 72 * s);
        ctx.lineTo(cx + 11 * s, cy - 79 * s);
        ctx.stroke();

        // Wide goofy wooden Treant face embedded in upper trunk
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx - 5.2 * s, cy - 55.5 * s, 2.7 * s, 0, Math.PI * 2);
        ctx.arc(cx + 5.2 * s, cy - 55.5 * s, 2.7 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#14532d';
        ctx.beginPath();
        ctx.arc(cx - 4.8 * s, cy - 55.5 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4.8 * s, cy - 55.5 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.fill();

        // Big hollow "O" surprised wooden mouth + mossy beard
        ctx.fillStyle = '#24140a';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 48.5 * s, 4.2 * s, 3.4 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 42.5 * s, 7.5 * s, 3.6 * s, 0, 0, Math.PI * 2);
        ctx.fill();

      // ==================== 6. PUEBLOANS: REDROCK CANYON GIANT ====================
      } else {
        drawHulkingBody({
          skinLight: '#f29f74',
          skinMid: '#c4622d',
          skinDark: '#7c2d12',
          beltColor: '#14b8a6',
          clothColor: '#9a3412',
          clubStyle: 'stone_maul',
        });

        // Sandstone mesa strata cracks & turquoise sacred war-paint stripes across giant chest
        ctx.strokeStyle = '#14b8a6';
        ctx.lineWidth = 2.6 * s;
        ctx.beginPath();
        ctx.moveTo(cx - 13 * s, cy - 41 * s);
        ctx.lineTo(cx - 5 * s, cy - 37 * s);
        ctx.lineTo(cx + 5 * s, cy - 37 * s);
        ctx.lineTo(cx + 13 * s, cy - 41 * s);
        ctx.stroke();

        // Jagged redrock mesa shoulder boulders
        ctx.fillStyle = '#b45309';
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = Math.max(1, 1.3 * s);
        ctx.beginPath();
        ctx.moveTo(cx - 24 * s, cy - 46 * s);
        ctx.lineTo(cx - 19 * s, cy - 56 * s);
        ctx.lineTo(cx - 11 * s, cy - 53 * s);
        ctx.lineTo(cx - 12 * s, cy - 44 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Flat-topped red-sandstone mesa head (no crown!)
        ctx.fillStyle = '#d97742';
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = Math.max(1.2, 1.5 * s);
        ctx.beginPath();
        ctx.moveTo(cx - 9.5 * s, cy - 66 * s);
        ctx.lineTo(cx + 9.5 * s, cy - 66 * s);
        ctx.lineTo(cx + 11.5 * s, cy - 48 * s);
        ctx.lineTo(cx - 11.5 * s, cy - 48 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Turquoise war-paint headband & twin red feathers poking out the back
        ctx.fillStyle = '#14b8a6';
        ctx.fillRect(cx - 10 * s, cy - 62.5 * s, 20 * s, 3.0 * s);
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2.6 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 5 * s, cy - 66 * s);
        ctx.lineTo(cx - 9 * s, cy - 75 * s);
        ctx.moveTo(cx + 4 * s, cy - 66 * s);
        ctx.lineTo(cx + 8 * s, cy - 74 * s);
        ctx.stroke();

        // Warm glowing amber canyon eyes under heavy rock brow + goofy wide rock grin
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx - 4.5 * s, cy - 56.5 * s, 2.5 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4.5 * s, cy - 56.5 * s, 2.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#451a03';
        ctx.beginPath();
        ctx.arc(cx - 4.5 * s, cy - 56.5 * s, 1.1 * s, 0, Math.PI * 2);
        ctx.arc(cx + 4.5 * s, cy - 56.5 * s, 1.1 * s, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#451a03';
        ctx.beginPath();
        ctx.roundRect(cx - 6.2 * s, cy - 51.8 * s, 12.4 * s, 3.2 * s, 1.4 * s);
        ctx.fill();
      }

      ctx.restore();
    }

    // ==================== COMBAT / VOLCANO / GOD ANIMATIONS ====================
    drawAnimations(ctx, hw, hh) {
      const active = [];
      for (const anim of this.animations) {
        const age = this.time - anim.start;
        if (age > anim.duration) continue;
        active.push(anim);
        const t = age / anim.duration;
        const e = anim.evt;

        if ((e.type === 'attack' || e.type === 'counter') && e.fromX !== undefined && e.toX !== undefined) {
          const a = this.tileToScreenCenter(e.fromX, e.fromY);
          const b = this.tileToScreenCenter(e.toX, e.toY);
          const pt = Math.min(1, t * 2.2);
          const px = a.x + (b.x - a.x) * pt;
          const py = a.y + (b.y - a.y) * pt - Math.sin(pt * Math.PI) * hh * 1.4;
          if (pt < 1) {
            ctx.fillStyle = e.type === 'counter' ? '#fbbf24' : '#f87171';
            ctx.beginPath();
            ctx.arc(px, py - hh * 0.4, 5 * this.zoom, 0, Math.PI * 2);
            ctx.fill();
          } else {
            // Impact burst ring
            const bt = (t - 0.45) / 0.55;
            ctx.strokeStyle = `rgba(248, 113, 113, ${1 - bt})`;
            ctx.lineWidth = 3.5 * this.zoom;
            ctx.beginPath();
            ctx.ellipse(b.x, b.y, hw * (0.25 + bt * 0.55), hh * (0.25 + bt * 0.55), 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (e.type === 'volcano') {
          const c = this.tileToScreenCenter(e.x, e.y);
          // Fiery molten ground flash covering the 2-tile blast zone
          const blastGrad = ctx.createRadialGradient(c.x, c.y, hw * 0.15, c.x, c.y, hw * (1.2 + t * 2.4));
          blastGrad.addColorStop(0, `rgba(254, 240, 138, ${(1 - t) * 0.72})`);
          blastGrad.addColorStop(0.45, `rgba(249, 115, 22, ${(1 - t) * 0.48})`);
          blastGrad.addColorStop(1, 'rgba(220, 38, 38, 0)');
          ctx.fillStyle = blastGrad;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (1.2 + t * 2.4), hh * (1.2 + t * 2.4), 0, 0, Math.PI * 2);
          ctx.fill();

          // Outer shockwave ring
          ctx.strokeStyle = `rgba(255, 82, 20, ${1 - t})`;
          ctx.lineWidth = 8 * (1 - t) * this.zoom;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.45 + t * 3.1), hh * (0.45 + t * 3.1), 0, 0, Math.PI * 2);
          ctx.stroke();

          // Inner superheated core ring
          ctx.strokeStyle = `rgba(253, 224, 71, ${(1 - t) * 0.9})`;
          ctx.lineWidth = 4.5 * (1 - t) * this.zoom;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.25 + t * 1.9), hh * (0.25 + t * 1.9), 0, 0, Math.PI * 2);
          ctx.stroke();

          // Flying lava bombs / embers
          for (let i = 0; i < 10; i++) {
            const ang = (i / 10) * Math.PI * 2 + 0.35;
            const distR = t * (1.4 + (i % 3) * 0.55);
            const ex = c.x + Math.cos(ang) * hw * distR;
            const arcLift = Math.sin(t * Math.PI) * hh * (1.4 + (i % 2) * 0.6);
            const ey = c.y + Math.sin(ang) * hh * distR - arcLift;
            ctx.fillStyle = i % 2 === 0 ? `rgba(254, 215, 170, ${1 - t})` : `rgba(239, 68, 68, ${1 - t})`;
            ctx.beginPath();
            ctx.arc(ex, ey, Math.max(2, (5.5 - t * 3) * this.zoom), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (e.type === 'lava_hit') {
          const c = this.tileToScreenCenter(e.x, e.y);
          ctx.fillStyle = `rgba(239, 68, 68, ${(1 - t) * 0.45})`;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.3 + t * 0.65), hh * (0.3 + t * 0.65), 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.type === 'lightning') {
          const c = this.tileToScreenCenter(e.x, e.y);
          ctx.strokeStyle = `rgba(253, 224, 71, ${1 - t})`;
          ctx.lineWidth = 4.5 * this.zoom;
          ctx.beginPath();
          ctx.moveTo(c.x - 14 * this.zoom, c.y - hh * 3.8);
          ctx.lineTo(c.x + 12 * this.zoom, c.y - hh * 2.1);
          ctx.lineTo(c.x - 8 * this.zoom, c.y - hh * 1.0);
          ctx.lineTo(c.x, c.y - hh * 0.2);
          ctx.stroke();
        } else if (e.type === 'flare') {
          const c = this.tileToScreenCenter(e.x, e.y);
          ctx.fillStyle = `rgba(253, 224, 71, ${(1 - t) * 0.34})`;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.6 + t * 3.2), hh * (0.6 + t * 3.2), 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.type === 'slash') {
          // Melee clash: two crossing blade arcs + flying sparks over the struck platoon
          const c = this.tileToScreenCenter(e.x, e.y);
          const cy = c.y - hh * 0.9;
          const r = hw * 0.55;
          const sweep = Math.min(1, t * 2.4);
          ctx.save();
          ctx.lineCap = 'round';
          ctx.strokeStyle = `rgba(255, 255, 255, ${1 - t})`;
          ctx.lineWidth = 5 * this.zoom * (1 - t * 0.6);
          ctx.beginPath();
          ctx.arc(c.x, cy, r, -2.4, -2.4 + sweep * 2.2);
          ctx.stroke();
          ctx.strokeStyle = `rgba(${e.color || '248, 113, 113'}, ${1 - t})`;
          ctx.beginPath();
          ctx.arc(c.x, cy, r * 0.82, -0.7, -0.7 - sweep * 2.2, true);
          ctx.stroke();
          for (let i = 0; i < 9; i++) {
            const ang = (i / 9) * Math.PI * 2 + 0.4;
            const d = hw * (0.15 + t * 0.75);
            ctx.fillStyle = i % 2 ? `rgba(253, 224, 71, ${1 - t})` : `rgba(255, 255, 255, ${1 - t})`;
            ctx.beginPath();
            ctx.arc(c.x + Math.cos(ang) * d, cy + Math.sin(ang) * d * 0.6, Math.max(1.5, 3.2 * this.zoom * (1 - t)), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        } else if (e.type === 'kill_burst') {
          const c = this.tileToScreenCenter(e.x, e.y);
          const g = ctx.createRadialGradient(c.x, c.y - hh * 0.6, 2, c.x, c.y - hh * 0.6, hw * (0.4 + t * 1.3));
          g.addColorStop(0, `rgba(255, 255, 255, ${(1 - t) * 0.85})`);
          g.addColorStop(0.4, `rgba(251, 146, 60, ${(1 - t) * 0.6})`);
          g.addColorStop(1, 'rgba(127, 29, 29, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y - hh * 0.6, hw * (0.4 + t * 1.3), hh * (0.6 + t * 1.6), 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(254, 202, 202, ${1 - t})`;
          ctx.lineWidth = 3 * this.zoom;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.3 + t * 1.1), hh * (0.3 + t * 1.1), 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (e.type === 'giant_spawn') {
          const c = this.tileToScreenCenter(e.x, e.y);
          ctx.strokeStyle = `rgba(251, 191, 36, ${1 - t})`;
          ctx.lineWidth = 5 * (1 - t * 0.5) * this.zoom;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.4 + t * 1.9), hh * (0.4 + t * 1.9), 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = `rgba(254, 240, 138, ${(1 - t) * 0.85})`;
          ctx.lineWidth = 2.6 * this.zoom;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, hw * (0.2 + t * 1.15), hh * (0.2 + t * 1.15), 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (e.type === 'horde_raid' && Array.isArray(e.riders)) {
          // Detailed galloping Warhorse + Mounted Mongol / Hun / Barbarian Raider stampede!
          const tribeCol = e.color || '#b91c1c';
          const accentCol = e.accent || '#facc15';
          const horseCoats = ['#4e2c18', '#2e1d14', '#6d3e21', '#5a3622', '#3a2419', '#784c2c'];
          const isBarbarian = e.tribeId === 'barbarians';

          // Sort riders by screen Y so nearer horses naturally overlap farther horses
          const activeRiders = [];
          for (let ri = 0; ri < e.riders.length; ri++) {
            const r = e.riders[ri];
            const stagger = (r.delay || 0) * 1.4;
            const rt = (t - stagger) / Math.max(0.35, 1 - stagger);
            if (rt < 0 || rt > 1) continue;
            const a = this.tileToScreenCenter(r.startX, r.startY);
            const b = this.tileToScreenCenter(r.endX, r.endY);
            const rx = a.x + (b.x - a.x) * rt;
            const ry = a.y + (b.y - a.y) * rt;
            activeRiders.push({ r, ri, rt, a, b, rx, ry });
          }
          activeRiders.sort((p, q) => p.ry - q.ry);

          for (const item of activeRiders) {
            const { r, ri, rt, a, b, rx, ry } = item;
            const dirX = b.x - a.x;
            const dirY = b.y - a.y;
            const dMag = Math.max(1, Math.hypot(dirX, dirY));
            const nx = dirX / dMag;
            const ny = dirY / dMag;
            const facing = nx >= 0 ? 1 : -1;
            const stride = rt * Math.PI * 24 + (r.lane || ri) * 1.7;
            const gallopBob = Math.abs(Math.sin(stride)) * 3.8 * this.zoom;
            const alpha = rt < 0.06 ? rt / 0.06 : rt > 0.90 ? (1 - rt) / 0.10 : 1;
            const s = this.zoom * 1.12;
            const coat = horseCoats[ri % horseCoats.length];
            const darkCoat = '#1f130c';

            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

            // 1. Billowing dust clouds kicked up behind the rear hooves
            for (let k = 1; k <= 3; k++) {
              const puffX = rx - nx * (14 * k) * s + Math.sin(stride + k) * 2 * s;
              const puffY = ry - ny * (10 * k) * s + 3 * s;
              ctx.fillStyle = `rgba(210, 182, 138, ${(0.34 - k * 0.08) * alpha})`;
              ctx.beginPath();
              ctx.arc(puffX, puffY, (5.5 + k * 2.8) * s, 0, Math.PI * 2);
              ctx.fill();
            }

            // 2. Ground cast shadow under hooves
            ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
            ctx.beginPath();
            ctx.ellipse(rx, ry + 3.5 * s, 14.5 * s, 5.2 * s, 0, 0, Math.PI * 2);
            ctx.fill();

            // Transform into horse-local space oriented cleanly along `facing`
            ctx.translate(rx, ry - gallopBob);
            ctx.scale(facing, 1);

            const fSwing = Math.sin(stride) * 7.5 * s;
            const bSwing = Math.sin(stride + Math.PI * 0.85) * 7.5 * s;

            // 3. Far-side galloping legs (darker shade for 3D depth)
            ctx.strokeStyle = darkCoat;
            ctx.lineWidth = Math.max(1.8, 2.5 * s);
            ctx.lineCap = 'round';
            // Far rear leg
            ctx.beginPath();
            ctx.moveTo(-7.5 * s, -6 * s);
            ctx.lineTo(-10 * s - bSwing * 0.6, -1 * s);
            ctx.lineTo(-9 * s - bSwing, 3 * s);
            ctx.stroke();
            // Far front leg
            ctx.beginPath();
            ctx.moveTo(7 * s, -6 * s);
            ctx.lineTo(9.5 * s + fSwing * 0.6, -1 * s);
            ctx.lineTo(10.5 * s + fSwing, 3 * s);
            ctx.stroke();

            // 4. Streaming dark horse tail
            ctx.strokeStyle = '#18100a';
            ctx.lineWidth = Math.max(1.8, 2.6 * s);
            ctx.beginPath();
            ctx.moveTo(-11.5 * s, -10.5 * s);
            ctx.quadraticCurveTo(-18 * s, -10 * s + Math.sin(stride) * 2.5 * s, -21 * s, -5.5 * s);
            ctx.stroke();

            // 5. Muscular horse body with crisp tabletop ink outline
            const inkCol = '#0f172a';
            ctx.fillStyle = coat;
            ctx.strokeStyle = inkCol;
            ctx.lineWidth = Math.max(1.2, 1.6 * s);
            ctx.beginPath();
            ctx.ellipse(0, -10.4 * s, 12.2 * s, 5.8 * s, -0.08, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            // 6. Option 4 High-Arched Chess-Knight Neck + Complete Sculpted Horse Head + Twin Ears + Eye Glint!
            const hx = 12.2 * s;
            const hy = -25.8 * s;
            ctx.fillStyle = coat;
            ctx.strokeStyle = inkCol;
            ctx.lineWidth = Math.max(1.2, 1.6 * s);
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

            // Flowing dark crested mane along arch
            ctx.strokeStyle = '#18100a';
            ctx.lineWidth = Math.max(2.0, 3.2 * s);
            ctx.beginPath();
            ctx.moveTo(hx - 1.0 * s, hy - 2.0 * s);
            ctx.quadraticCurveTo(4.8 * s, -25.8 * s, 3.6 * s, -15.2 * s);
            ctx.stroke();

            // Twin crisp pointed ears
            ctx.fillStyle = coat;
            ctx.strokeStyle = inkCol;
            ctx.lineWidth = Math.max(1.0, 1.3 * s);
            ctx.beginPath();
            ctx.moveTo(hx - 1.0 * s, hy - 2.2 * s); ctx.lineTo(hx - 0.4 * s, hy - 7.8 * s); ctx.lineTo(hx + 2.0 * s, hy - 2.4 * s);
            ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(hx + 1.0 * s, hy - 2.0 * s); ctx.lineTo(hx + 2.6 * s, hy - 8.0 * s); ctx.lineTo(hx + 4.0 * s, hy - 1.8 * s);
            ctx.closePath(); ctx.fill(); ctx.stroke();

            // Crisp eye + glint + nostril + bridle
            ctx.fillStyle = '#0f172a';
            ctx.beginPath(); ctx.arc(hx + 2.8 * s, hy + 1.0 * s, 1.35 * s, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath(); ctx.arc(hx + 3.2 * s, hy + 0.6 * s, 0.48 * s, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#0f172a';
            ctx.beginPath(); ctx.arc(hx + 9.0 * s, hy + 4.8 * s, 0.8 * s, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = accentCol;
            ctx.lineWidth = Math.max(1.0, 1.2 * s);
            ctx.beginPath();
            ctx.moveTo(hx + 6.8 * s, hy + 2.0 * s);
            ctx.lineTo(hx + 5.2 * s, hy + 5.8 * s);
            ctx.stroke();

            // 7. Near-side galloping legs + dark hooves
            ctx.strokeStyle = coat;
            ctx.lineWidth = Math.max(2.0, 2.8 * s);
            // Near rear leg
            ctx.beginPath();
            ctx.moveTo(-8.5 * s, -6.5 * s);
            ctx.lineTo(-10.5 * s + bSwing * 0.55, -0.5 * s);
            ctx.lineTo(-8.5 * s + bSwing, 3.2 * s);
            ctx.stroke();
            // Near front leg
            ctx.beginPath();
            ctx.moveTo(7.5 * s, -6.5 * s);
            ctx.lineTo(10 * s - fSwing * 0.55, -0.5 * s);
            ctx.lineTo(11.5 * s - fSwing, 3.2 * s);
            ctx.stroke();

            // 8. Ornate crimson/gold saddle blanket
            ctx.fillStyle = tribeCol;
            ctx.beginPath();
            ctx.roundRect(-6.5 * s, -15.2 * s, 11.5 * s, 6.2 * s, 2 * s);
            ctx.fill();
            ctx.strokeStyle = accentCol;
            ctx.lineWidth = Math.max(1, 1.2 * s);
            ctx.stroke();

            // 9. Mounted Armored Rider in the saddle
            // Riding boot & leg
            ctx.fillStyle = '#291c14';
            ctx.fillRect(-2.5 * s, -14.5 * s, 3.6 * s, 7.5 * s);
            // Armored steppe tunic / fur cloak
            ctx.fillStyle = tribeCol;
            ctx.beginPath();
            ctx.roundRect(-5.2 * s, -25.5 * s, 9.2 * s, 11.5 * s, 3 * s);
            ctx.fill();
            ctx.strokeStyle = '#111827';
            ctx.lineWidth = Math.max(0.9, 1.1 * s);
            ctx.stroke();
            // Fur shoulder trim
            ctx.fillStyle = '#78350f';
            ctx.beginPath();
            ctx.ellipse(-0.6 * s, -24.5 * s, 5.8 * s, 2.4 * s, 0, 0, Math.PI * 2);
            ctx.fill();
            // Rider head + conical Mongol/Hun iron helmet (or horned Barbarian helm)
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
            // Helmet crest plume or barbarian horns
            if (isBarbarian) {
              ctx.strokeStyle = '#f5f5f4';
              ctx.lineWidth = Math.max(1.2, 1.6 * s);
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

            // 10. Weapon in hand: drawn recurve bow (Mongols/Huns) or raised battle-axe (Barbarians)
            if (isBarbarian) {
              ctx.strokeStyle = '#78350f';
              ctx.lineWidth = Math.max(1.5, 2.0 * s);
              ctx.beginPath();
              ctx.moveTo(3 * s, -21 * s);
              ctx.lineTo(10.5 * s, -32 * s);
              ctx.stroke();
              ctx.fillStyle = '#cbd5e1';
              ctx.beginPath();
              ctx.moveTo(9 * s, -31 * s);
              ctx.lineTo(14.5 * s, -34 * s);
              ctx.lineTo(12.5 * s, -27.5 * s);
              ctx.closePath();
              ctx.fill();
            } else {
              // Curved steppe recurve bow drawn forward
              ctx.strokeStyle = '#f59e0b';
              ctx.lineWidth = Math.max(1.4, 1.9 * s);
              ctx.beginPath();
              ctx.moveTo(6.5 * s, -30 * s);
              ctx.quadraticCurveTo(13.5 * s, -24.5 * s, 7.0 * s, -18.5 * s);
              ctx.stroke();
              // Drawn arrow
              ctx.strokeStyle = '#fef3c7';
              ctx.lineWidth = Math.max(1.0, 1.3 * s);
              ctx.beginPath();
              ctx.moveTo(2.5 * s, -24.2 * s);
              ctx.lineTo(14.5 * s, -24.2 * s);
              ctx.stroke();
            }

            // 11. Short upright war-standard lance behind saddle on lead riders
            if (ri % 2 === 0) {
              ctx.strokeStyle = '#92400e';
              ctx.lineWidth = Math.max(1.1, 1.5 * s);
              ctx.beginPath();
              ctx.moveTo(-4.5 * s, -16 * s);
              ctx.lineTo(-6.5 * s, -38 * s);
              ctx.stroke();
              const wave = Math.sin(stride * 0.6) * 2.5 * s;
              ctx.fillStyle = accentCol;
              ctx.beginPath();
              ctx.moveTo(-6.5 * s, -37.5 * s);
              ctx.lineTo(-16.5 * s, -35.5 * s + wave);
              ctx.lineTo(-13.5 * s, -32.8 * s + wave * 0.6);
              ctx.lineTo(-16.5 * s, -30.5 * s + wave);
              ctx.lineTo(-6.0 * s, -31.5 * s);
              ctx.closePath();
              ctx.fill();
            }

            ctx.restore();
          }
        } else if (e.type === 'horde_hit') {
          const c = this.tileToScreenCenter(e.x, e.y);
          ctx.strokeStyle = `rgba(239, 68, 68, ${1 - t})`;
          ctx.lineWidth = 3.5 * this.zoom;
          ctx.beginPath();
          ctx.moveTo(c.x - hw * 0.35, c.y - hh * 0.8);
          ctx.lineTo(c.x + hw * 0.35, c.y - hh * 0.1);
          ctx.stroke();
          ctx.strokeStyle = `rgba(250, 204, 21, ${(1 - t) * 0.85})`;
          ctx.lineWidth = 2.2 * this.zoom;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y - hh * 0.35, hw * (0.2 + t * 0.55), hh * (0.2 + t * 0.55), 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Floating pop text
        const tx = e.toX !== undefined ? e.toX : e.x;
        const ty = e.toY !== undefined ? e.toY : e.y;
        if (tx !== undefined && ty !== undefined) {
          const c = this.tileToScreenCenter(tx, ty);
          const label = e.text || (e.damage ? `-${e.damage}` : '');
          if (label) {
            ctx.save();
            ctx.globalAlpha = Math.max(0, 1 - t);
            ctx.font = `900 ${Math.max(14, Math.floor(18 * this.zoom))}px sans-serif`;
            ctx.textAlign = 'center';
            const ly = c.y - hh * 1.4 - t * 34 * this.zoom;
            ctx.fillStyle = 'rgba(0,0,0,0.85)';
            ctx.fillText(label, c.x + 1.5, ly + 1.5);
            ctx.fillStyle = e.type === 'heal' ? '#4ade80' : (e.type === 'gold' || e.type === 'giant_spawn') ? '#facc15' : '#fef2f2';
            ctx.fillText(label, c.x, ly);
            ctx.restore();
          }
        }
      }
      this.animations = active;
    }
  }

  return { BoardRenderer };
});
