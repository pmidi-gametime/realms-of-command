(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./data.js'));
  } else {
    root.RoC = root.RoC || {};
    root.RoC.MAP = factory(root.RoC.DATA);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA) {
  const CHUNK_SIZE = DATA.CHUNK_SIZE;
  const RANGE_MIN_DIST = DATA.MOUNTAIN_RANGE_MIN_DISTANCE || 50;
  const RANGE_SECTOR_SIZE = 58; // Macro-sector >= 50 tiles for expanding maps
  const WHIRLPOOL_MIN_TILES = DATA.WHIRLPOOL_MIN_WATER_TILES || 14;

  const RANGE_NAMES = [
    'Titan’s Spine',
    'Olympus Ridge',
    'Stormpeak Range',
    'Ironcrest Mountains',
    'Cloudbreaker Peaks',
    'Thunderback Range',
    'Aegis Cordillera',
    'Dragonspine Range',
  ];

  // True isometric screen-aligned ridge orientations:
  // In isometric projection (screenX = tx - ty, screenY = tx + ty):
  //   North (up) = (-1,-1), South (down) = (+1,+1), East (right) = (+1,-1), West (left) = (-1,+1)
  //   NE (up-right) = (0,-1), SW (down-left) = (0,+1), NW (up-left) = (-1,0), SE (down-right) = (+1,0)
  const RIDGE_DIRS = [
    { ux: 0.7071, uy: -0.7071, px: -0.7071, py: -0.7071, labelA: 'North Gate', labelB: 'South Gate' },
    { ux: 0.7071, uy: 0.7071, px: 0.7071, py: -0.7071, labelA: 'East Gate', labelB: 'West Gate' },
    { ux: 1, uy: 0, px: 0, py: -1, labelA: 'NE Gate', labelB: 'SW Gate' },
    { ux: 0, uy: 1, px: -1, py: 0, labelA: 'NW Gate', labelB: 'SE Gate' },
  ];

  function hash2D(seed, x, y) {
    let h = (seed ^ (x * 374761393) ^ (y * 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(t) {
    return t * t * (3 - 2 * t);
  }

  function valueNoise2D(seed, x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = smoothstep(x - xi);
    const yf = smoothstep(y - yi);

    const n00 = hash2D(seed, xi, yi);
    const n10 = hash2D(seed, xi + 1, yi);
    const n01 = hash2D(seed, xi, yi + 1);
    const n11 = hash2D(seed, xi + 1, yi + 1);

    return lerp(lerp(n00, n10, xf), lerp(n01, n11, xf), yf);
  }

  function fbm(seed, x, y, scale) {
    const sx = x / scale;
    const sy = y / scale;
    const v1 = valueNoise2D(seed, sx, sy) * 0.65;
    const v2 = valueNoise2D(seed + 1013, sx * 2.1, sy * 2.1) * 0.25;
    const v3 = valueNoise2D(seed + 4099, sx * 4.3, sy * 4.3) * 0.10;
    return v1 + v2 + v3;
  }

  function tileKey(x, y) {
    return `${x},${y}`;
  }

  function chunkKey(cx, cy) {
    return `${cx},${cy}`;
  }

  function worldToChunk(x, y) {
    return {
      cx: Math.floor(x / CHUNK_SIZE),
      cy: Math.floor(y / CHUNK_SIZE),
    };
  }

  function prefAllowsVolcanoes(pref) {
    return pref === 'peaks' || pref === 'archipelago' || pref === 'darklands';
  }

  function prefAllowsMountains(pref) {
    return pref !== 'plains' && pref !== 'archipelago';
  }

  // ==================== ARCHIPELAGO ISLAND ARC GENERATOR (HAWAII / JAPAN / ALEUTIANS) ====================

  const ARCH_SECTOR_SIZE = 32;
  const _archCache = new Map();

  function getArchipelagoSector(seed, sx, sy) {
    const key = `${seed}|${sx}|${sy}`;
    if (_archCache.has(key)) return _archCache.get(key);
    if (_archCache.size > 128) _archCache.clear();

    const scx = sx * ARCH_SECTOR_SIZE;
    const scy = sy * ARCH_SECTOR_SIZE;
    // Slight organic arc offset from sector center so chains feel hand-charted
    const ox = (hash2D(seed + 9109, sx, sy) - 0.5) * 4.2;
    const oy = (hash2D(seed + 9127, sx, sy) - 0.5) * 4.2;
    const theta = hash2D(seed + 9137, sx, sy) * Math.PI * 2;
    const ux = Math.cos(theta);
    const uy = Math.sin(theta);
    const px = -uy;
    const py = ux;

    const styleIdx = Math.floor(hash2D(seed + 9151, sx, sy) * 3); // 0=hawaii, 1=japan, 2=aleutians
    const bendSign = hash2D(seed + 9161, sx, sy) > 0.5 ? 1 : -1;
    const dirSign = hash2D(seed + 9181, sx, sy) > 0.5 ? 1 : -1;
    const islands = [];

    const addArcIsland = (s, perpExtra, rx, ry, bendAmp, sCurveAmp, idx, groupId) => {
      const tNorm = Math.max(-1, Math.min(1, s / 14.0));
      const curve = bendSign * bendAmp * (1 - tNorm * tNorm) + sCurveAmp * Math.sin(tNorm * Math.PI);
      // Tangent angle of the curve at tNorm so elongated islands follow the arc naturally
      const dCurveDs = (bendSign * bendAmp * (-2 * tNorm) + sCurveAmp * Math.PI * Math.cos(tNorm * Math.PI)) / 14.0;
      const localAngle = theta + Math.atan(dCurveDs);
      const jx = (hash2D(seed + 9203 + idx * 31, sx, sy) - 0.5) * 0.55;
      const jy = (hash2D(seed + 9221 + idx * 47, sx, sy) - 0.5) * 0.55;
      const ix = scx + ox + ux * s + px * (curve + perpExtra) + jx;
      const iy = scy + oy + uy * s + py * (curve + perpExtra) + jy;
      islands.push({
        ix,
        iy,
        rx,
        ry,
        cosA: Math.cos(-localAngle),
        sinA: Math.sin(-localAngle),
        groupId: groupId || `isl_${sx}_${sy}_${idx}`,
        seedSalt: idx * 73 + sx * 19 + sy * 37,
      });
    };

    if (styleIdx === 0) {
      // STYLE 0: HAWAIIAN HOTSPOT CHAIN — iconic Big Island tapering across crisp sea channels through Maui, Molokai, Oahu, Kauai & trailing atolls
      const bend = 2.2 + hash2D(seed + 9173, sx, sy) * 2.2;
      const specs = [
        { s: -10.8, rx: 2.9, ry: 2.5, perp: 0.0 },   // Big Island
        { s: -5.2,  rx: 2.1, ry: 1.7, perp: 0.5 },   // Maui
        { s: -1.1,  rx: 1.5, ry: 1.15, perp: -1.2 }, // Molokai / Lanai
        { s: 2.7,   rx: 1.9, ry: 1.5, perp: 0.5 },   // Oahu
        { s: 7.0,   rx: 1.7, ry: 1.4, perp: -0.3 },  // Kauai
        { s: 10.8,  rx: 1.3, ry: 1.1, perp: 0.5 },   // Niihau
        { s: 13.8,  rx: 1.15, ry: 1.0, perp: -0.4 }, // Trailing Midway-style atoll
      ];
      specs.forEach((sp, i) => {
        const sizeJ = 0.90 + hash2D(seed + 9301 + i * 29, sx, sy) * 0.18;
        addArcIsland(sp.s * dirSign, sp.perp, sp.rx * sizeJ, sp.ry * sizeJ, bend, 0.35, i);
      });
      // 3 small off-arc oceanic islets for wide naval maneuvers
      addArcIsland(-4.0 * dirSign, -6.8 * bendSign, 1.45, 1.25, bend * 0.35, 0, 20);
      addArcIsland(4.8 * dirSign, 6.8 * bendSign, 1.40, 1.20, bend * 0.35, 0, 21);
      addArcIsland(-9.5 * dirSign, 6.4 * bendSign, 1.25, 1.10, bend * 0.25, 0, 22);
    } else if (styleIdx === 1) {
      // STYLE 1: JAPANESE CURVED ARC — sculpted crescent of distinct elongated islands (Kyushu, Shikoku, curved Honshu, Hokkaido) + Ryukyu/Kuril islets
      const bend = 3.2 + hash2D(seed + 9173, sx, sy) * 1.8;
      const sCurve = 1.2 * dirSign;
      const honshuGroup = `honshu_${sx}_${sy}`;
      const specs = [
        { s: -9.8,  rx: 2.2, ry: 1.55, perp: 0.2,  g: null },        // Kyushu
        { s: -4.6,  rx: 1.65, ry: 1.15, perp: -3.2, g: null },       // Shikoku across the Seto Inland Sea
        { s: -2.2,  rx: 2.4, ry: 1.50, perp: 0.6,  g: honshuGroup }, // Honshu West
        { s: 2.2,   rx: 2.4, ry: 1.50, perp: 0.5,  g: honshuGroup }, // Honshu East (joins Honshu West into curved main island)
        { s: 8.6,   rx: 2.3, ry: 1.75, perp: -0.2, g: null },        // Hokkaido across Tsugaru Strait
        { s: -13.6, rx: 1.25, ry: 1.05, perp: 1.0, g: null },        // Okinawa / Ryukyu tail
        { s: 13.4,  rx: 1.25, ry: 1.0,  perp: 1.1, g: null },        // Kuril stepping stone
      ];
      specs.forEach((sp, i) => {
        const sizeJ = 0.92 + hash2D(seed + 9341 + i * 37, sx, sy) * 0.14;
        addArcIsland(sp.s * dirSign, sp.perp * bendSign, sp.rx * sizeJ, sp.ry * sizeJ, bend, sCurve, i, sp.g);
      });
      // Small Sea-of-Japan / Pacific satellite islets
      addArcIsland(0.4 * dirSign, 6.4 * bendSign, 1.40, 1.15, bend * 0.3, 0, 22);
      addArcIsland(6.0 * dirSign, -6.4 * bendSign, 1.35, 1.15, bend * 0.3, 0, 23);
    } else {
      // STYLE 2: ALEUTIAN LONG CHAIN (ALASKA) — sweeping arc of 9-10 crisp small volcanic stepping-stone islands with clean sea straits
      const bend = 4.4 + hash2D(seed + 9173, sx, sy) * 2.2;
      const count = 9;
      for (let i = 0; i < count; i++) {
        const frac = i / (count - 1); // 0..1
        const sBase = -13.6 + frac * 27.2; // ~3.4 tiles center-to-center spacing along arc
        const sJitter = (hash2D(seed + 9403 + i * 23, sx, sy) - 0.5) * 0.45;
        const rx = 1.25 + hash2D(seed + 9431 + i * 41, sx, sy) * 0.55; // 1.25..1.80
        const ry = 0.95 + hash2D(seed + 9461 + i * 53, sx, sy) * 0.42; // 0.95..1.37
        const perpJitter = (hash2D(seed + 9491 + i * 67, sx, sy) - 0.5) * 1.6;
        addArcIsland((sBase + sJitter) * dirSign, perpJitter, rx, ry, bend, 0.5, i);
      }
      // 3 tiny Bering-Sea / Pribilof-style outer islets
      addArcIsland(-5.0 * dirSign, 7.2 * bendSign, 1.40, 1.20, bend * 0.2, 0, 24);
      addArcIsland(4.8 * dirSign, -7.0 * bendSign, 1.35, 1.15, bend * 0.2, 0, 25);
      addArcIsland(10.5 * dirSign, 6.6 * bendSign, 1.25, 1.05, bend * 0.2, 0, 26);
    }

    const result = { style: styleIdx === 0 ? 'hawaii' : styleIdx === 1 ? 'japan' : 'aleutians', islands };
    _archCache.set(key, result);
    return result;
  }

  function pickArchipelagoTerrain(seed, x, y) {
    const sx = Math.floor((x + ARCH_SECTOR_SIZE / 2) / ARCH_SECTOR_SIZE);
    const sy = Math.floor((y + ARCH_SECTOR_SIZE / 2) / ARCH_SECTOR_SIZE);

    let bestDist = 999;
    let bestIsland = null;
    let secondGroupDist = 999;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const sector = getArchipelagoSector(seed, sx + dx, sy + dy);
        for (const isl of sector.islands) {
          const ddx = x - isl.ix;
          const ddy = y - isl.iy;
          const maxR = Math.max(isl.rx, isl.ry) + 2.2;
          if (Math.abs(ddx) > maxR || Math.abs(ddy) > maxR) continue;
          const lx = ddx * isl.cosA - ddy * isl.sinA;
          const ly = ddx * isl.sinA + ddy * isl.cosA;
          const nd = Math.hypot(lx / isl.rx, ly / isl.ry);
          if (nd < bestDist) {
            if (bestIsland && bestIsland.groupId !== isl.groupId && bestDist < secondGroupDist) {
              secondGroupDist = bestDist;
            }
            bestDist = nd;
            bestIsland = isl;
          } else if (bestIsland && isl.groupId !== bestIsland.groupId && nd < secondGroupDist) {
            secondGroupDist = nd;
          }
        }
      }
    }

    if (!bestIsland) return 'ocean';

    // Voronoi sea-strait guard: keep distinct islands cleanly separated by open water channels!
    if (secondGroupDist - bestDist < 0.28) return 'ocean';

    // Smooth coastline wobble so shorelines form natural coves, capes, and peninsulas without breaking into noise
    const coastWobble = (valueNoise2D(seed + 9601, x / 2.6, y / 2.6) - 0.5) * 0.28;
    const edgeVal = bestDist + coastWobble;
    if (edgeVal > 1.0) return 'ocean';

    // Lush island interior biome mix: verdant plains, coastal forests, occasional tropical marsh/cove
    const bioNoise = valueNoise2D(seed + 9719 + bestIsland.seedSalt, x / 3.2, y / 3.2);
    if (bioNoise > 0.62) return 'forest';
    if (bioNoise < 0.11 && edgeVal > 0.55) return 'swamp';
    return 'plains';
  }

  // 20-region stratified biome bags (4x5 Voronoi cells per macro-sector).
  // Mountains & Volcanoes are generated exclusively via cohesive Mountain Ranges so fixed maps have
  // strictly 1 mountain range and expanding maps space mountain ranges >= 50 tiles apart!
  const BIOME_BAGS = {
    balanced: [
      'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains',
      'forest', 'forest', 'forest', 'forest',
      'ocean', 'ocean',
      'darklands', 'darklands',
      'swamp', 'swamp',
    ],
    plains: [
      'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains',
      'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains',
      'forest', 'forest', 'swamp', 'swamp',
    ],
    wilds: [
      'plains', 'plains', 'plains', 'plains', 'plains',
      'forest', 'forest', 'forest', 'forest', 'forest', 'forest', 'forest', 'forest',
      'swamp', 'swamp', 'swamp', 'ocean', 'ocean', 'darklands', 'darklands',
    ],
    peaks: [
      'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains', 'plains',
      'plains', 'plains', 'plains', 'plains',
      'forest', 'forest', 'forest',
      'ocean', 'swamp', 'swamp',
    ],
    archipelago: [
      'ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ocean',
      'ocean', 'ocean', 'ocean', 'ocean',
      'plains', 'plains', 'plains', 'plains', 'forest', 'forest',
    ],
    darklands: [
      'darklands', 'darklands', 'darklands', 'darklands', 'darklands', 'darklands', 'darklands', 'darklands',
      'plains', 'plains', 'plains', 'plains', 'plains', 'plains',
      'forest', 'forest', 'ocean', 'ocean', 'swamp', 'swamp',
    ],
  };

  let _bagCacheKey = '';
  let _bagCacheVal = null;

  function getBlockBag(seed, bx, by, pref) {
    const key = `${seed}|${bx}|${by}|${pref}`;
    if (key === _bagCacheKey && _bagCacheVal) return _bagCacheVal;

    const bag = (BIOME_BAGS[pref] || BIOME_BAGS.balanced).slice();
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(hash2D(seed + 7919 + i * 31, bx, by) * (i + 1));
      const tmp = bag[i];
      bag[i] = bag[j];
      bag[j] = tmp;
    }

    _bagCacheKey = key;
    _bagCacheVal = bag;
    return bag;
  }

  // Legacy helper kept for API compatibility — volcanoes are now embedded inside Mountain Ranges / Archipelago islands
  function computeLimitedVolcanoClusters() {
    return [];
  }

  function pickTerrain(seed, x, y, terrainPref) {
    const pref = terrainPref || 'balanced';
    if (pref === 'archipelago') {
      return pickArchipelagoTerrain(seed, x, y);
    }
    const CELL = 6.5;

    // Smooth organic domain warp so large Voronoi biomes have sweeping, natural borders
    const wx = x + (valueNoise2D(seed + 101, x / 5.5, y / 5.5) - 0.5) * 3.0;
    const wy = y + (valueNoise2D(seed + 307, x / 5.5, y / 5.5) - 0.5) * 3.0;

    const gx = Math.floor(wx / CELL);
    const gy = Math.floor(wy / CELL);

    let bestDist = 1e9;
    let secondDist = 1e9;
    let bestCx = gx;
    let bestCy = gy;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = gx + dx;
        const cy = gy + dy;
        const px = (cx + 0.2 + hash2D(seed + 17, cx, cy) * 0.6) * CELL;
        const py = (cy + 0.2 + hash2D(seed + 593, cx, cy) * 0.6) * CELL;
        const d = (wx - px) * (wx - px) + (wy - py) * (wy - py);
        if (d < bestDist) {
          secondDist = bestDist;
          bestDist = d;
          bestCx = cx;
          bestCy = cy;
        } else if (d < secondDist) {
          secondDist = d;
        }
      }
    }

    const bx = Math.floor(bestCx / 4);
    const by = Math.floor(bestCy / 5);
    const lx = ((bestCx % 4) + 4) % 4;
    const ly = ((bestCy % 5) + 5) % 5;
    const bag = getBlockBag(seed, bx, by, pref);
    const biome = bag[ly * 4 + lx];

    if (pref === 'plains' && (biome === 'forest' || biome === 'swamp')) {
      const edgeRatio = Math.sqrt(bestDist) / (Math.sqrt(secondDist) + 0.001);
      return edgeRatio > 0.60 ? 'plains' : biome;
    }
    return biome;
  }

  function isWithinBounds(state, x, y) {
    if (state.mapMode === 'expanding') return true;
    const half = state.boundedHalf;
    return x >= -half && x < half && y >= -half && y < half;
  }

  // ==================== MOUNTAIN RANGES, MOUNT OLYMPUS & UNDERWORLD SUB-MAPS ====================

  function buildUnderworldSubMap(state, range) {
    // Match exact Overworld direction from Entrance A -> Entrance B and scale distance proportionally!
    const ovDx = range.entranceB.x - range.entranceA.x;
    const ovDy = range.entranceB.y - range.entranceA.y;
    const ovEucl = Math.max(1, Math.hypot(ovDx, ovDy));
    const ovCheb = Math.max(1, Math.max(Math.abs(ovDx), Math.abs(ovDy)));

    // Proportional tunnel length: similar to crossing the range, clamped 4..16 tiles so small..colossal High Peaks ranges scale naturally
    const targetSpan = Math.max(4, Math.min(16, Math.round(ovEucl * 1.0)));
    const scale = targetSpan / ovEucl;
    const rawDx = Math.round(ovDx * scale);
    const rawDy = Math.round(ovDy * scale);

    // Ensure non-zero vector matching the exact overworld quadrant/direction
    const dx = rawDx === 0 && ovDx !== 0 ? Math.sign(ovDx) * 4 : rawDx;
    const dy = rawDy === 0 && ovDy !== 0 ? Math.sign(ovDy) * 4 : rawDy;

    const segLen = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / segLen;
    const uy = dy / segLen;
    // Perpendicular vector for cavern chamber width
    const px = -uy;
    const py = ux;

    const corridorHalfW = ovCheb >= 6 ? 2.25 : 1.9;
    const salt = range.index * 997 + 313;

    // Carve raw interior cavern tiles around segment (0,0) -> (dx, dy)
    const minRawX = Math.min(0, dx) - 4;
    const maxRawX = Math.max(0, dx) + 4;
    const minRawY = Math.min(0, dy) - 4;
    const maxRawY = Math.max(0, dy) + 4;

    const rawInterior = new Set();
    const rawCoords = [];
    for (let ry = minRawY; ry <= maxRawY; ry++) {
      for (let rx = minRawX; rx <= maxRawX; rx++) {
        const along = rx * ux + ry * uy;
        const perp = rx * px + ry * py;
        if (along < -0.85 || along > segLen + 0.85) continue;
        // Gently widen the middle battle chamber while tapering slightly near the two portal mouths
        const midFactor = Math.sin(Math.max(0, Math.min(1, along / segLen)) * Math.PI);
        const w = corridorHalfW * (0.72 + 0.35 * midFactor);
        const jitter = (hash2D(state.seed + salt + 109, rx, ry) - 0.5) * 0.32;
        if (Math.abs(perp) <= w + jitter) {
          const k = tileKey(rx, ry);
          rawInterior.add(k);
          rawCoords.push({ x: rx, y: ry, along, perp });
        }
      }
    }

    // Always guarantee Portal A (0, 0), Portal B (dx, dy), and the straight spine between them are carved floor
    const steps = Math.max(2, Math.ceil(segLen * 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = Math.round(dx * t);
      const sy = Math.round(dy * t);
      const k = tileKey(sx, sy);
      if (!rawInterior.has(k)) {
        rawInterior.add(k);
        rawCoords.push({ x: sx, y: sy, along: segLen * t, perp: 0 });
      }
    }

    // Add a 1-tile bedrock cavern_wall perimeter around every carved interior tile
    const rawWalls = new Set();
    for (const c of rawCoords) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nk = tileKey(c.x + ox, c.y + oy);
          if (!rawInterior.has(nk)) rawWalls.add(nk);
        }
      }
    }

    // Normalize coordinates so the underworld sits cleanly starting at (0, 0)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const k of [...rawInterior, ...rawWalls]) {
      const [x, y] = k.split(',').map(Number);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const shiftX = -minX;
    const shiftY = -minY;
    const W = maxX - minX + 1;
    const H = maxY - minY + 1;
    const portalA = { x: shiftX, y: shiftY };
    const portalB = { x: dx + shiftX, y: dy + shiftY };

    const tiles = {};
    for (const k of rawWalls) {
      const [rx, ry] = k.split(',').map(Number);
      const x = rx + shiftX;
      const y = ry + shiftY;
      tiles[tileKey(x, y)] = {
        x,
        y,
        terrain: 'cavern_wall',
        objective: null,
        ownerId: null,
        revealedByFlare: 0,
      };
    }
    for (const c of rawCoords) {
      const x = c.x + shiftX;
      const y = c.y + shiftY;
      tiles[tileKey(x, y)] = {
        x,
        y,
        terrain: 'cavern_floor',
        objective: null,
        ownerId: null,
        revealedByFlare: 0,
      };
    }

    // Place 1-2 central cavern_chasm fissures so players have flanking lanes, while verifying BFS path A <-> B
    const distFromEnds = (x, y) => Math.min(
      Math.max(Math.abs(x - portalA.x), Math.abs(y - portalA.y)),
      Math.max(Math.abs(x - portalB.x), Math.abs(y - portalB.y))
    );

    const hasPath = () => {
      const q = [{ x: portalA.x, y: portalA.y }];
      const seen = new Set([tileKey(portalA.x, portalA.y)]);
      while (q.length > 0) {
        const cur = q.shift();
        if (cur.x === portalB.x && cur.y === portalB.y) return true;
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          const nx = cur.x + ox;
          const ny = cur.y + oy;
          const k = tileKey(nx, ny);
          const t = tiles[k];
          if (!t || seen.has(k)) continue;
          if (t.terrain === 'cavern_wall' || t.terrain === 'cavern_chasm') continue;
          seen.add(k);
          q.push({ x: nx, y: ny });
        }
      }
      return false;
    };

    const midChasmCands = rawCoords
      .filter((c) => {
        const x = c.x + shiftX;
        const y = c.y + shiftY;
        return distFromEnds(x, y) >= 2 && c.along >= segLen * 0.3 && c.along <= segLen * 0.7 && Math.abs(c.perp) <= 0.75;
      })
      .sort((a, b) => Math.abs(a.perp) - Math.abs(b.perp));

    let chasmsPlaced = 0;
    const maxChasms = segLen >= 6 ? 2 : 1;
    for (const c of midChasmCands) {
      if (chasmsPlaced >= maxChasms) break;
      const x = c.x + shiftX;
      const y = c.y + shiftY;
      const tk = tileKey(x, y);
      tiles[tk].terrain = 'cavern_chasm';
      if (!hasPath()) {
        tiles[tk].terrain = 'cavern_floor';
      } else {
        chasmsPlaced++;
      }
    }

    // Add glowing Crystal Stalagmite cover pillars (+2 DEF, Ambush cover) along the cavern flanks
    let pillarsPlaced = 0;
    const maxPillars = Math.max(3, Math.min(6, Math.round(segLen * 0.7)));
    for (let i = 0; i < rawCoords.length && pillarsPlaced < maxPillars; i++) {
      const c = rawCoords[i];
      const x = c.x + shiftX;
      const y = c.y + shiftY;
      if (distFromEnds(x, y) < 2) continue;
      if (Math.abs(c.perp) < 0.95) continue;
      const t = tiles[tileKey(x, y)];
      if (t && t.terrain === 'cavern_floor' && hash2D(state.seed + salt + 700 + i * 29, x, y) < 0.48) {
        t.terrain = 'cavern_pillar';
        pillarsPlaced++;
      }
    }

    // Portal A -> Overworld Entrance A
    const pA = tiles[tileKey(portalA.x, portalA.y)];
    pA.terrain = 'cavern_floor';
    pA.objective = 'tunnel_exit';
    pA.exitSide = 'A';
    pA.gateLabel = range.entranceA.gateLabel;
    pA.tunnelRangeId = range.id;
    pA.targetX = range.entranceA.x;
    pA.targetY = range.entranceA.y;
    pA.siteName = `${range.name} — ${range.entranceA.gateLabel}`;

    // Portal B -> Overworld Entrance B
    const pB = tiles[tileKey(portalB.x, portalB.y)];
    pB.terrain = 'cavern_floor';
    pB.objective = 'tunnel_exit';
    pB.exitSide = 'B';
    pB.gateLabel = range.entranceB.gateLabel;
    pB.tunnelRangeId = range.id;
    pB.targetX = range.entranceB.x;
    pB.targetY = range.entranceB.y;
    pB.siteName = `${range.name} — ${range.entranceB.gateLabel}`;

    const visible = {};
    const explored = {};
    if (Array.isArray(state.players)) {
      for (const p of state.players) {
        visible[p.id] = {};
        explored[p.id] = {};
      }
    }

    return {
      id: range.id,
      rangeId: range.id,
      name: `${range.name} Cavern`,
      width: W,
      height: H,
      centerPos: { x: Math.round((portalA.x + portalB.x) / 2), y: Math.round((portalA.y + portalB.y) / 2) },
      portalA,
      portalB,
      entranceA: { ...range.entranceA },
      entranceB: { ...range.entranceB },
      tiles,
      visible,
      explored,
      dungeon: buildCaveDungeonLayout(state.seed + salt, range),
    };
  }

  // Procedural 29x19 Crystal Aquifer Labyrinth generator:
  // '#' / 'wall' = Organic faceted cavern rock, 'floor' = Wet basalt flagstones
  // 'water' = Turquoise subterranean aquifer, 'step' = Raised walkable stepping-pad over water
  // Strictly 3 portals: EXIT A (left), EXIT B (right), and a subtle hidden Hades archway in a deep dead-end alcove.
  const AQUIFER_THEMES = [
    'The Crystal Aquifer',
    'Sunken Geode Labyrinth',
    'Whispering Basalt Cavern',
    'Drowned Crystal Vault',
  ];

  function buildCaveDungeonLayout(seed, range) {
    const W = 29;
    const H = 19;
    const baseSeed = ((seed | 0) + (range ? (range.index + 1) * 977 : 0)) >>> 0;
    let rngState = (baseSeed ^ 0x6d2b79f5) >>> 0;
    const rand = () => {
      rngState = (rngState + 0x6d2b79f5) >>> 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const randInt = (n) => Math.floor(rand() * n);

    const grid = Array.from({ length: H }, () => Array(W).fill('wall'));
    const isWalkable = (c) => c === 'floor' || c === 'step';

    // 1. Randomized DFS maze on odd coordinates (creates genuine winding corridors & dead ends)
    const startX = 1;
    const startY = 9;
    grid[startY][startX] = 'floor';
    const stack = [{ x: startX, y: startY }];
    const dirs2 = [[2, 0], [-2, 0], [0, 2], [0, -2]];

    while (stack.length > 0) {
      const cur = stack[stack.length - 1];
      const neighbors = [];
      for (const [dx, dy] of dirs2) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (nx > 0 && ny > 0 && nx < W - 1 && ny < H - 1 && grid[ny][nx] === 'wall') {
          neighbors.push({ nx, ny, mx: cur.x + dx / 2, my: cur.y + dy / 2 });
        }
      }
      if (neighbors.length === 0) {
        stack.pop();
        continue;
      }
      const pick = neighbors[randInt(neighbors.length)];
      grid[pick.my][pick.mx] = 'floor';
      grid[pick.ny][pick.nx] = 'floor';
      stack.push({ x: pick.nx, y: pick.ny });
    }

    // 2. Carve organic chambers: central Aquifer Chamber + 1-2 side chambers for visual variety
    const carveRoom = (cx, cy, rx, ry) => {
      for (let y = Math.max(1, cy - ry); y <= Math.min(H - 2, cy + ry); y++) {
        for (let x = Math.max(1, cx - rx); x <= Math.min(W - 2, cx + rx); x++) {
          if (Math.abs(x - cx) === rx && Math.abs(y - cy) === ry && rand() < 0.55) continue;
          grid[y][x] = 'floor';
        }
      }
    };
    const midX = 14 + (randInt(3) - 1);
    const midY = 9 + (randInt(3) - 1);
    carveRoom(midX, midY, 3, 2);

    const upperChamberX = 8 + randInt(5);
    const upperChamberY = 3 + randInt(2);
    carveRoom(upperChamberX, upperChamberY, 2, 1);

    // Add 3 controlled extra loops so players have flanking choices while preserving dead ends
    let loopsAdded = 0;
    for (let attempt = 0; attempt < 40 && loopsAdded < 3; attempt++) {
      const lx = 3 + randInt(W - 6);
      const ly = 2 + randInt(H - 4);
      if (grid[ly][lx] !== 'wall') continue;
      const horiz = grid[ly][lx - 1] === 'floor' && grid[ly][lx + 1] === 'floor' && grid[ly - 1][lx] === 'wall' && grid[ly + 1][lx] === 'wall';
      const vert = grid[ly - 1][lx] === 'floor' && grid[ly + 1][lx] === 'floor' && grid[ly][lx - 1] === 'wall' && grid[ly][lx + 1] === 'wall';
      if (horiz || vert) {
        grid[ly][lx] = 'floor';
        loopsAdded++;
      }
    }

    // 3. Place EXIT A (far left) & EXIT B (far right)
    const findEdgeFloor = (col) => {
      const rows = [];
      for (let y = 1; y < H - 1; y++) {
        if (grid[y][col] === 'floor') rows.push(y);
      }
      if (rows.length === 0) {
        grid[9][col] = 'floor';
        return 9;
      }
      rows.sort((a, b) => Math.abs(a - 9) - Math.abs(b - 9));
      return rows[0];
    };
    const portalA = { x: 1, y: findEdgeFloor(1) };
    const portalB = { x: W - 2, y: findEdgeFloor(W - 2) };

    // 4. Carve turquoise aquifer water in the lower/central cavern with walkable stepping stones
    const bfsDistances = (sx, sy) => {
      const dist = Array.from({ length: H }, () => Array(W).fill(-1));
      const q = [{ x: sx, y: sy }];
      dist[sy][sx] = 0;
      let head = 0;
      while (head < q.length) {
        const cur = q[head++];
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cur.x + dx;
          const ny = cur.y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (dist[ny][nx] !== -1 || !isWalkable(grid[ny][nx])) continue;
          dist[ny][nx] = dist[cur.y][cur.x] + 1;
          q.push({ x: nx, y: ny });
        }
      }
      return dist;
    };

    const waterPools = [
      { cx: midX, cy: Math.min(H - 3, midY + 2), rx: 2, ry: 1 },
      { cx: Math.max(4, midX - 4), cy: Math.min(H - 3, midY + 3), rx: 2, ry: 1 },
      { cx: Math.min(W - 5, midX + 4), cy: Math.min(H - 3, midY + 2), rx: 2, ry: 1 },
    ];
    for (const wp of waterPools) {
      for (let y = wp.cy - wp.ry; y <= wp.cy + wp.ry; y++) {
        for (let x = wp.cx - wp.rx; x <= wp.cx + wp.rx; x++) {
          if (x <= 2 || x >= W - 3 || y <= 1 || y >= H - 2) continue;
          if ((x === portalA.x && y === portalA.y) || (x === portalB.x && y === portalB.y)) continue;
          if (grid[y][x] !== 'floor') continue;
          const prev = grid[y][x];
          // Leave central stepping stones across the pool
          const isStepStone = (y === wp.cy && x % 2 === 0);
          grid[y][x] = isStepStone ? 'step' : 'water';
          const dCheck = bfsDistances(portalA.x, portalA.y);
          if (dCheck[portalB.y][portalB.x] === -1) {
            grid[y][x] = prev === 'floor' && isStepStone ? 'step' : 'step';
          }
        }
      }
    }

    // 5. Find true dead-end leaf cells for Hidden Hades Sanctum & Treasure Chests
    const distFromA = bfsDistances(portalA.x, portalA.y);
    const distFromB = bfsDistances(portalB.x, portalB.y);
    const deadEnds = [];
    for (let y = 1; y < H - 1; y++) {
      for (let x = 2; x < W - 2; x++) {
        if (grid[y][x] !== 'floor') continue;
        if (distFromA[y][x] < 6 || distFromB[y][x] < 6) continue;
        let openNeighbors = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (isWalkable(grid[y + dy][x + dx])) openNeighbors++;
        }
        if (openNeighbors === 1) {
          deadEnds.push({ x, y, score: distFromA[y][x] + distFromB[y][x] });
        }
      }
    }
    deadEnds.sort((a, b) => b.score - a.score);

    // Fallback if all dead ends were merged by rooms: pick deepest reachable floor tile far from A & B
    let shrine = null;
    if (deadEnds.length > 0) {
      shrine = { x: deadEnds[0].x, y: deadEnds[0].y, discovered: false };
    } else {
      let bestScore = -1;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 3; x < W - 3; x++) {
          if (grid[y][x] !== 'floor') continue;
          const dSum = distFromA[y][x] + distFromB[y][x];
          if (distFromA[y][x] >= 6 && distFromB[y][x] >= 6 && dSum > bestScore) {
            bestScore = dSum;
            shrine = { x, y, discovered: false };
          }
        }
      }
      if (!shrine) shrine = { x: midX, y: Math.max(2, midY - 2), discovered: false };
    }

    // Treasure chests in 2-3 other dead ends (or deep alcoves)
    const chests = [];
    for (let i = 1; i < deadEnds.length && chests.length < 3; i++) {
      const de = deadEnds[i];
      if (Math.hypot(de.x - shrine.x, de.y - shrine.y) < 4) continue;
      chests.push({ id: `chest_${chests.length}`, x: de.x, y: de.y, gold: 4 + randInt(3), opened: false });
    }

    // 6. Optional mossy boulder + cyan rune in central chamber (grants +4g bonus when solved, never blocks A <-> B)
    const boulders = [];
    const plates = [];
    const bCandX = Math.max(2, midX - 1);
    const bCandY = Math.max(2, midY - 1);
    if (grid[bCandY][bCandX] === 'floor' && grid[bCandY][bCandX + 2] === 'floor') {
      boulders.push({ id: 'b_0', x: bCandX, y: bCandY, homeX: bCandX, homeY: bCandY });
      plates.push({ id: 'pm_0', x: bCandX + 2, y: bCandY, kind: 'main' });
    }

    // 7. Faceted Cyan & Amber Crystal clusters along walls (extra cyan crystals around Hidden Hades alcove!)
    const crystals = [];
    const crystalKeys = new Set();
    const addCrystal = (cx, cy, color, size) => {
      const k = `${cx},${cy}`;
      if (crystalKeys.has(k)) return;
      crystalKeys.add(k);
      crystals.push({ x: cx, y: cy, color, size });
    };
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, -1]]) {
      const nx = shrine.x + dx;
      const ny = shrine.y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && grid[ny][nx] === 'wall') {
        addCrystal(nx, ny, 'cyan', 1.05);
      }
    }
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        if (grid[y][x] !== 'wall') continue;
        const nearFloor = isWalkable(grid[y + 1][x]) || grid[y + 1][x] === 'water' || isWalkable(grid[y][x + 1]) || isWalkable(grid[y][x - 1]);
        if (!nearFloor) continue;
        if (rand() < 0.14) {
          addCrystal(x, y, rand() < 0.68 ? 'cyan' : 'amber', 0.72 + rand() * 0.45);
        }
      }
    }

    // 8. Flickering Torch Braziers near EXIT A, EXIT B, and open chambers
    const torches = [];
    const tryAddTorch = (tx, ty) => {
      if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1) return;
      if (grid[ty][tx] !== 'floor') return;
      if ((tx === portalA.x && ty === portalA.y) || (tx === portalB.x && ty === portalB.y)) return;
      if (shrine && tx === shrine.x && ty === shrine.y) return;
      if (torches.some((tc) => Math.hypot(tc.x - tx, tc.y - ty) < 4)) return;
      torches.push({ x: tx, y: ty });
    };
    tryAddTorch(portalA.x + 1, portalA.y - 1);
    tryAddTorch(portalA.x + 1, portalA.y + 1);
    tryAddTorch(portalB.x - 1, portalB.y - 1);
    tryAddTorch(portalB.x - 1, portalB.y + 1);
    tryAddTorch(midX - 2, midY - 1);
    tryAddTorch(midX + 2, midY - 1);
    tryAddTorch(upperChamberX, upperChamberY);

    // 9. Jumping Orange Slimes (blobs), Patrolling Bats, and Crumbling Floor tiles
    const occupied = new Set([
      `${portalA.x},${portalA.y}`,
      `${portalB.x},${portalB.y}`,
      `${shrine.x},${shrine.y}`,
      ...boulders.map((b) => `${b.x},${b.y}`),
      ...plates.map((p) => `${p.x},${p.y}`),
      ...chests.map((c) => `${c.x},${c.y}`),
      ...torches.map((tc) => `${tc.x},${tc.y}`),
    ]);

    const blobs = [];
    for (let attempt = 0; attempt < 90 && blobs.length < 5; attempt++) {
      const bx = 4 + randInt(W - 8);
      const by = 2 + randInt(H - 4);
      const bk = `${bx},${by}`;
      if (grid[by][bx] !== 'floor' && grid[by][bx] !== 'step') continue;
      if (occupied.has(bk)) continue;
      if (distFromA[by][bx] < 4 || distFromB[by][bx] < 4) continue;
      if (blobs.some((o) => Math.hypot(o.x - bx, o.y - by) < 3)) continue;
      occupied.add(bk);
      blobs.push({
        id: `blob_${blobs.length}`,
        x: bx,
        y: by,
        homeX: bx,
        homeY: by,
        phase: (blobs.length * 0.67 + bx * 0.19) % 1.4,
      });
    }

    const bats = [];
    for (let attempt = 0; attempt < 80 && bats.length < 4; attempt++) {
      const sx = 4 + randInt(W - 8);
      const sy = 2 + randInt(H - 4);
      if (!isWalkable(grid[sy][sx]) && grid[sy][sx] !== 'water') continue;
      if (distFromA[sy][sx] < 4 || distFromB[sy][sx] < 4) continue;
      const axis = rand() < 0.6 ? 'x' : 'y';
      let lo = axis === 'x' ? sx : sy;
      let hi = lo;
      while (lo > 2 && (axis === 'x' ? grid[sy][lo - 1] !== 'wall' : grid[lo - 1][sx] !== 'wall')) lo--;
      while (hi < (axis === 'x' ? W - 3 : H - 3) && (axis === 'x' ? grid[sy][hi + 1] !== 'wall' : grid[hi + 1][sx] !== 'wall')) hi++;
      if (hi - lo < 3) continue;
      if (bats.some((b) => Math.hypot(b.x - sx, b.y - sy) < 4)) continue;
      bats.push({
        id: `bat_${bats.length}`,
        x: sx,
        y: sy,
        axis,
        min: lo,
        max: hi,
        speed: 1.9 + rand() * 0.7,
        dir: bats.length % 2 === 0 ? 1 : -1,
      });
    }

    const cracked = [];
    for (let attempt = 0; attempt < 60 && cracked.length < 4; attempt++) {
      const cx = 4 + randInt(W - 8);
      const cy = 2 + randInt(H - 4);
      const ck = `${cx},${cy}`;
      if (grid[cy][cx] !== 'floor' || occupied.has(ck)) continue;
      if (distFromA[cy][cx] < 4 || distFromB[cy][cx] < 4) continue;
      occupied.add(ck);
      cracked.push({ x: cx, y: cy });
    }

    const themeName = AQUIFER_THEMES[baseSeed % AQUIFER_THEMES.length];

    return {
      templateId: baseSeed % 1000,
      themeName,
      width: W,
      height: H,
      grid,
      portalA,
      portalB,
      shrine,
      vaultGold: null,
      boulders,
      plates,
      gates: [],
      chests,
      crystals,
      torches,
      cracked,
      blobs,
      traps: blobs,
      bats,
      gatesSolved: false,
      hadesGateSolved: true,
      hadesDefeated: false,
    };
  }

  function buildMountainRangeDef(state, cx, cy, index, avoidSpawns) {
    const pref = state.terrainPref || 'balanced';
    const isPeaks = pref === 'peaks';
    const isSmall = state.mapMode === 'small';
    const isMedium = state.mapMode === 'medium';

    const dirIdx = Math.floor(hash2D(state.seed + 6101 + index * 37, cx, cy) * RIDGE_DIRS.length);
    const dir = RIDGE_DIRS[dirIdx];
    const phase = hash2D(state.seed + 6203 + index * 53, cx, cy) * Math.PI * 2;

    // Distinct, varied Mountain Range sizes per seed & preset (all tiers shifted up):
    // - High Peaks: MASSIVE (Large -> XL -> XXL sweeping cordilleras)
    // - Balanced, Shadow Realm, Wilds, Archipelago: Small -> Medium -> Large (no tiny slivers)
    const sizeRoll = hash2D(state.seed + 6151 + index * 47, cx, cy);
    const aspectJitter = (hash2D(state.seed + 6173 + index * 61, cx, cy) - 0.5) * 0.25;
    const lenFactor = Math.max(0, Math.min(1, sizeRoll + aspectJitter));
    const widFactor = Math.max(0, Math.min(1, sizeRoll - aspectJitter * 0.6));
    let halfLen;
    let halfWidth;
    let sizeTier;

    if (isPeaks) {
      // COLOSSAL High Peaks ranges (~2x previous massive size — think Himalayas / Rockies!)
      if (isSmall) {
        halfLen = 7 + Math.round(lenFactor * 3.5);   // 7..11
        halfWidth = 3.80 + widFactor * 1.90;          // 3.80..5.70
      } else if (isMedium) {
        halfLen = 10 + Math.round(lenFactor * 4.8);  // 10..15
        halfWidth = 4.80 + widFactor * 2.40;          // 4.80..7.20
      } else {
        halfLen = 13 + Math.round(lenFactor * 6.8);  // 13..20
        halfWidth = 5.60 + widFactor * 3.00;          // 5.60..8.60
      }
      sizeTier = sizeRoll > 0.65 ? 'xxxl' : sizeRoll > 0.30 ? 'xxl' : 'xl';
    } else {
      // Bumped-up Small -> Medium -> Large spectrum for Balanced, Shadow Realm, Wilds
      if (isSmall) {
        halfLen = 3 + Math.round(lenFactor * 2.2); // 3..5
        halfWidth = 1.55 + widFactor * 1.00;       // 1.55..2.55
      } else if (isMedium) {
        halfLen = 4 + Math.round(lenFactor * 3.0); // 4..7
        halfWidth = 1.85 + widFactor * 1.35;       // 1.85..3.20
      } else {
        halfLen = 5 + Math.round(lenFactor * 3.8); // 5..9
        halfWidth = 2.05 + widFactor * 1.60;       // 2.05..3.65
      }
      sizeTier = sizeRoll > 0.65 ? 'large' : sizeRoll > 0.28 ? 'medium' : 'small';
    }
    const pad = Math.ceil(halfLen + halfWidth + 3);

    const spawns = Array.isArray(avoidSpawns) ? avoidSpawns : [];
    const nearSpawn = (x, y, minD) => {
      for (const sp of spawns) {
        if (Math.max(Math.abs(x - sp.x), Math.abs(y - sp.y)) <= minD) return true;
      }
      return false;
    };

    const mtnSet = new Set();
    const mtnCoords = [];
    const addMtn = (x, y) => {
      if (!isWithinBounds(state, x, y)) return;
      // Keep a safe buffer around player spawn Capitals so no Capital is buried in mountains
      if (nearSpawn(x, y, 1)) return;
      const k = tileKey(x, y);
      if (!mtnSet.has(k)) {
        mtnSet.add(k);
        mtnCoords.push({ x, y });
      }
    };

    // 1. Guarantee center peak + continuous spine so the mountain range is 1 single connected body
    addMtn(cx, cy);
    for (let s = -halfLen; s <= halfLen; s++) {
      const curve = Math.sin(s * 0.55 + phase) * 0.45;
      const sx = Math.round(cx + dir.ux * s + dir.px * curve);
      const sy = Math.round(cy + dir.uy * s + dir.py * curve);
      addMtn(sx, sy);
    }

    // 2. Fill organic flanks around the spine
    for (let dy = -pad; dy <= pad; dy++) {
      for (let dx = -pad; dx <= pad; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (!isWithinBounds(state, x, y)) continue;
        const along = dx * dir.ux + dy * dir.uy;
        const perp = dx * dir.px + dy * dir.py;
        if (Math.abs(along) > halfLen + 0.35) continue;
        const curve = Math.sin(along * 0.55 + phase) * 0.45;
        const taper = 1 - Math.pow(Math.abs(along) / (halfLen + 0.9), 2);
        const w = halfWidth * Math.max(0.45, taper);
        const jitter = (hash2D(state.seed + 6311 + index * 17, x, y) - 0.5) * 0.45;
        if (Math.abs(perp - curve) <= w + jitter) {
          addMtn(x, y);
        }
      }
    }

    // 3. Keep only the single 8-connected component attached to (cx, cy) so there are zero stray detached islands!
    const connected = new Set();
    const centerKey = tileKey(cx, cy);
    if (mtnSet.has(centerKey)) {
      const stack = [{ x: cx, y: cy }];
      connected.add(centerKey);
      while (stack.length > 0) {
        const cur = stack.pop();
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nx = cur.x + ox;
            const ny = cur.y + oy;
            const nk = tileKey(nx, ny);
            if (mtnSet.has(nk) && !connected.has(nk)) {
              connected.add(nk);
              stack.push({ x: nx, y: ny });
            }
          }
        }
      }
    }

    const finalMtns = [];
    for (const k of connected) {
      const [x, y] = k.split(',').map(Number);
      finalMtns.push({ x, y });
    }

    // 4. Find opposing Tunnel Cave Entrances on opposite perpendicular sides (+perp and -perp)
    const findSideEntrance = (sign, otherEnt) => {
      const isOther = (x, y) => otherEnt && otherEnt.x === x && otherEnt.y === y;
      // Search directly along perpendicular ray first (up to step 22 for colossal High Peaks massifs)
      for (let step = 1; step <= 22; step++) {
        const ex = Math.round(cx + dir.px * sign * step);
        const ey = Math.round(cy + dir.py * sign * step);
        if (!isWithinBounds(state, ex, ey)) break;
        const ek = tileKey(ex, ey);
        if (!connected.has(ek) && !nearSpawn(ex, ey, 0) && !isOther(ex, ey)) {
          return { x: ex, y: ey };
        }
      }
      // If an off-center colossal range touches a map edge straight ahead, slide along the spine to find open ground on the same flank
      for (let shift = 1; shift <= Math.ceil(halfLen); shift++) {
        for (const sgnAlong of [1, -1]) {
          for (let step = 1; step <= 22; step++) {
            const ex = Math.round(cx + dir.ux * sgnAlong * shift + dir.px * sign * step);
            const ey = Math.round(cy + dir.uy * sgnAlong * shift + dir.py * sign * step);
            if (!isWithinBounds(state, ex, ey)) break;
            const ek = tileKey(ex, ey);
            if (!connected.has(ek) && !nearSpawn(ex, ey, 0) && !isOther(ex, ey)) {
              return { x: ex, y: ey };
            }
          }
        }
      }
      // Last-resort fallback: outermost flank tile (never the central Olympus peak or the opposite entrance)
      let best = { x: cx, y: cy, proj: -999 };
      for (const m of finalMtns) {
        if ((m.x === cx && m.y === cy) || isOther(m.x, m.y)) continue;
        const p = (m.x - cx) * dir.px * sign + (m.y - cy) * dir.py * sign;
        if (p > best.proj) best = { x: m.x, y: m.y, proj: p };
      }
      const nx = best.x + Math.round(dir.px * sign);
      const ny = best.y + Math.round(dir.py * sign);
      if (isWithinBounds(state, nx, ny) && !nearSpawn(nx, ny, 0) && (nx !== cx || ny !== cy) && !isOther(nx, ny)) {
        connected.delete(tileKey(nx, ny));
        return { x: nx, y: ny };
      }
      connected.delete(tileKey(best.x, best.y));
      return { x: best.x, y: best.y };
    };

    const entA = findSideEntrance(1, null);
    const entB = findSideEntrance(-1, entA);

    // 5. Embed volcanoes inside the mountain range ONLY for realms that allow volcanoes!
    const volcanoSet = new Set();
    if (prefAllowsVolcanoes(pref)) {
      const targetVolcanoes = isPeaks
        ? (isSmall ? 2 : 3 + Math.floor(sizeRoll * 2.5)) // 2 on small, 3-5 on colossal med/large High Peaks
        : 1 + Math.floor(hash2D(state.seed + 6551 + index * 23, cx, cy) * 2); // 1-2 for darklands
      const vCandidates = finalMtns.filter((m) => {
        if (!connected.has(tileKey(m.x, m.y))) return false;
        // Keep central Mount Olympus peak and its 4 orthogonal approaches clear of lava!
        const distCenter = Math.max(Math.abs(m.x - cx), Math.abs(m.y - cy));
        if (distCenter <= 1) return false;
        // Keep tunnel entrances safe from adjacent lava blocking entry
        if (Math.max(Math.abs(m.x - entA.x), Math.abs(m.y - entA.y)) <= 1) return false;
        if (Math.max(Math.abs(m.x - entB.x), Math.abs(m.y - entB.y)) <= 1) return false;
        if (nearSpawn(m.x, m.y, 2)) return false;
        return true;
      });
      // Deterministic shuffle of candidates
      vCandidates.sort((a, b) => {
        const ha = hash2D(state.seed + 6701 + index * 19, a.x, a.y);
        const hb = hash2D(state.seed + 6701 + index * 19, b.x, b.y);
        return ha - hb;
      });

      const placedVolcCenters = [];
      for (const cand of vCandidates) {
        if (placedVolcCenters.length >= targetVolcanoes) break;
        // Space volcano peaks cleanly within the mountain range
        if (placedVolcCenters.some((v) => Math.max(Math.abs(v.x - cand.x), Math.abs(v.y - cand.y)) < 2)) continue;
        placedVolcCenters.push(cand);
        volcanoSet.add(tileKey(cand.x, cand.y));
      }
      // Fallback if small map filtered too strictly: relax distance to entrances slightly
      if (placedVolcCenters.length === 0) {
        const fallback = finalMtns.find((m) => {
          const k = tileKey(m.x, m.y);
          return connected.has(k) && !(m.x === cx && m.y === cy) && !nearSpawn(m.x, m.y, 1);
        });
        if (fallback) volcanoSet.add(tileKey(fallback.x, fallback.y));
      }
    }

    const rangeId = `range_${index}`;
    const name = RANGE_NAMES[Math.abs(index + Math.floor(hash2D(state.seed + 6907, cx, cy) * RANGE_NAMES.length)) % RANGE_NAMES.length];

    // Pre-build tile definition dictionary for deterministic chunk overlay
    const tileDefs = {};
    for (const k of connected) {
      const [x, y] = k.split(',').map(Number);
      const isCenter = x === cx && y === cy;
      const isVolc = volcanoSet.has(k) && !isCenter;
      tileDefs[k] = {
        x,
        y,
        terrain: isVolc ? 'volcano' : 'mountain',
        objective: isCenter ? 'olympus_peak' : null,
        olympusRangeId: isCenter ? rangeId : null,
        siteName: isCenter ? `Mount Olympus (${name})` : null,
        mountainRangeId: rangeId,
      };
    }

    tileDefs[tileKey(entA.x, entA.y)] = {
      x: entA.x,
      y: entA.y,
      terrain: 'plains',
      objective: 'tunnel_cave',
      tunnelRangeId: rangeId,
      tunnelSide: 'A',
      siteName: `${name} — ${dir.labelA}`,
      mountainRangeId: rangeId,
    };
    tileDefs[tileKey(entB.x, entB.y)] = {
      x: entB.x,
      y: entB.y,
      terrain: 'plains',
      objective: 'tunnel_cave',
      tunnelRangeId: rangeId,
      tunnelSide: 'B',
      siteName: `${name} — ${dir.labelB}`,
      mountainRangeId: rangeId,
    };

    const range = {
      id: rangeId,
      index,
      name,
      sizeTier,
      tileCount: connected.size,
      cx,
      cy,
      radius: pad,
      olympusPos: { x: cx, y: cy },
      entranceA: { x: entA.x, y: entA.y, gateLabel: dir.labelA },
      entranceB: { x: entB.x, y: entB.y, gateLabel: dir.labelB },
      tileDefs,
    };

    return range;
  }

  function applyRangeTileDefToTile(state, tile, def) {
    if (!tile || !def) return;
    // Never overwrite a player Capital!
    if (tile.objective === 'capital') return;
    // If replacing a Gold Cave, clean up caveCoords registry
    if (tile.objective === 'cave' && Array.isArray(state.caveCoords)) {
      state.caveCoords = state.caveCoords.filter((c) => !(c.x === tile.x && c.y === tile.y));
    }
    tile.terrain = def.terrain;
    tile.mountainRangeId = def.mountainRangeId;
    if (def.objective === 'olympus_peak') {
      tile.objective = 'olympus_peak';
      tile.ownerId = null;
      tile.olympusRangeId = def.olympusRangeId;
      tile.siteName = def.siteName;
      if (tile.titanDefeated === undefined) tile.titanDefeated = false;
    } else if (def.objective === 'tunnel_cave') {
      tile.objective = 'tunnel_cave';
      tile.ownerId = null;
      tile.tunnelRangeId = def.tunnelRangeId;
      tile.tunnelSide = def.tunnelSide;
      tile.siteName = def.siteName;
    } else if (def.terrain === 'volcano') {
      tile.objective = null;
      tile.ownerId = null;
    } else if (tile.objective === 'village' || tile.objective === 'watchtower' || tile.objective === 'forge') {
      // Keep strategic structures clear of interior mountain range peaks so the ridge looks clean
      tile.objective = null;
      tile.ownerId = null;
    }
  }

  function ensureEntranceApproachable(state, ent) {
    if (!ent) return;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let openLand = 0;
    for (const [dx, dy] of dirs) {
      const nt = state.tiles[tileKey(ent.x + dx, ent.y + dy)];
      if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && nt.terrain !== 'mountain') openLand++;
    }
    if (openLand === 0) {
      for (const [dx, dy] of dirs) {
        const nt = state.tiles[tileKey(ent.x + dx, ent.y + dy)];
        if (nt && nt.terrain === 'ocean' && !nt.objective) {
          nt.terrain = 'plains';
          break;
        }
      }
    }
  }

  function registerAndApplyMountainRange(state, range) {
    if (!state.mountainRanges) state.mountainRanges = [];
    if (!state.underworlds) state.underworlds = {};
    if (!state.rangeTileIndex) state.rangeTileIndex = {};

    state.mountainRanges.push(range);
    state.underworlds[range.id] = buildUnderworldSubMap(state, range);

    for (const k in range.tileDefs) {
      state.rangeTileIndex[k] = range.tileDefs[k];
      const existing = state.tiles[k];
      if (existing) {
        applyRangeTileDefToTile(state, existing, range.tileDefs[k]);
      }
    }
    ensureEntranceApproachable(state, range.entranceA);
    ensureEntranceApproachable(state, range.entranceB);
  }

  function canPlaceMountainRangeCenter(state, cx, cy) {
    const ranges = state.mountainRanges || [];
    for (const r of ranges) {
      const cheb = Math.max(Math.abs(cx - r.cx), Math.abs(cy - r.cy));
      const eucl = Math.hypot(cx - r.cx, cy - r.cy);
      if (cheb < RANGE_MIN_DIST || eucl < RANGE_MIN_DIST) return false;
    }
    return true;
  }

  function pickFixedMapRangeCenter(state, spawns) {
    const half = state.boundedHalf || 12;
    // Allow organic placement across the whole map (NW, NE, SW, SE, flanks, or occasionally center)
    const margin = Math.max(3, Math.floor(half * 0.25));
    const minC = -half + margin;
    const maxC = half - 1 - margin;
    const span = Math.max(1, maxC - minC + 1);
    const list = Array.isArray(spawns) ? spawns : [];
    const desiredClearance = half <= 8 ? 3 : 4;

    let best = { x: 0, y: 0, minSpawnDist: -1 };
    for (let attempt = 0; attempt < 50; attempt++) {
      const cx = minC + Math.floor(hash2D(state.seed + 7103 + attempt * 43, half, 13) * span);
      const cy = minC + Math.floor(hash2D(state.seed + 7309 + attempt * 67, half, 29) * span);

      let minSpawnDist = 99;
      for (const sp of list) {
        const d = Math.max(Math.abs(cx - sp.x), Math.abs(cy - sp.y));
        if (d < minSpawnDist) minSpawnDist = d;
      }
      // Accept the first randomized spot safely clear of all Capitals — zero center bias!
      if (minSpawnDist >= desiredClearance) {
        return { x: cx, y: cy };
      }
      if (minSpawnDist > best.minSpawnDist) {
        best = { x: cx, y: cy, minSpawnDist };
      }
    }
    return { x: best.x, y: best.y };
  }

  function ensureExpandingMountainRangeForSector(state, sx, sy, spawns) {
    if (!prefAllowsMountains(state.terrainPref)) return null;
    if (!state.mountainRangeSectors) state.mountainRangeSectors = {};
    const sk = `${sx},${sy}`;
    if (state.mountainRangeSectors[sk]) return null;

    let cx, cy;
    if (sx === 0 && sy === 0) {
      // Place the starting frontier mountain range organically anywhere in the opening sector (clear of initial Capitals!)
      const spList = Array.isArray(spawns) ? spawns : [];
      let best = { x: 0, y: 0, minD: -1 };
      for (let attempt = 0; attempt < 40; attempt++) {
        const tx = Math.round((hash2D(state.seed + 8101 + attempt * 31, 0, 0) - 0.5) * 34);
        const ty = Math.round((hash2D(state.seed + 8209 + attempt * 59, 0, 0) - 0.5) * 34);
        let minD = 99;
        for (const sp of spList) {
          const d = Math.max(Math.abs(tx - sp.x), Math.abs(ty - sp.y));
          if (d < minD) minD = d;
        }
        if (minD >= 5) {
          best = { x: tx, y: ty, minD };
          break;
        }
        if (minD > best.minD) best = { x: tx, y: ty, minD };
      }
      cx = best.x;
      cy = best.y;
    } else {
      // Keep candidate strictly inside inner sector margin so neighboring sectors naturally stay >= 50 tiles apart
      const pad = 6;
      const span = RANGE_SECTOR_SIZE - pad * 2;
      const halfSec = Math.floor(RANGE_SECTOR_SIZE / 2);
      const baseX = sx * RANGE_SECTOR_SIZE - halfSec;
      const baseY = sy * RANGE_SECTOR_SIZE - halfSec;
      cx = baseX + pad + Math.floor(hash2D(state.seed + 8419, sx, sy) * span);
      cy = baseY + pad + Math.floor(hash2D(state.seed + 8527, sx, sy) * span);
    }

    state.mountainRangeSectors[sk] = true;
    if (!canPlaceMountainRangeCenter(state, cx, cy)) return null;

    const idx = (state.mountainRanges || []).length;
    const range = buildMountainRangeDef(state, cx, cy, idx, spawns);
    registerAndApplyMountainRange(state, range);
    return range;
  }

  function ensureMountainRangesForArea(state, x, y, radius, spawns) {
    if (!prefAllowsMountains(state.terrainPref)) return;
    if (!state.mountainRanges) state.mountainRanges = [];
    if (!state.underworlds) state.underworlds = {};
    if (!state.rangeTileIndex) state.rangeTileIndex = {};

    if (state.mapMode !== 'expanding') {
      // Fixed maps: strictly 1 mountain range per entire map!
      if (state.mountainRanges.length === 0) {
        const center = pickFixedMapRangeCenter(state, spawns);
        const range = buildMountainRangeDef(state, center.x, center.y, 0, spawns);
        registerAndApplyMountainRange(state, range);
      }
      return;
    }

    // Expanding maps: check every macro-sector overlapping (x +/- radius, y +/- radius)
    const r = (radius || 8) + 8;
    const halfSec = Math.floor(RANGE_SECTOR_SIZE / 2);
    const minSx = Math.floor((x - r + halfSec) / RANGE_SECTOR_SIZE);
    const maxSx = Math.floor((x + r + halfSec) / RANGE_SECTOR_SIZE);
    const minSy = Math.floor((y - r + halfSec) / RANGE_SECTOR_SIZE);
    const maxSy = Math.floor((y + r + halfSec) / RANGE_SECTOR_SIZE);

    for (let sy = minSy; sy <= maxSy; sy++) {
      for (let sx = minSx; sx <= maxSx; sx++) {
        ensureExpandingMountainRangeForSector(state, sx, sy, spawns);
      }
    }
  }

  // ==================== WHIRLPOOLS IN LARGE BODIES OF WATER ====================

  function ensureWhirlpoolsInLargeWaters(state) {
    const visited = new Set();
    const placed = [];

    for (const tk in state.tiles) {
      const start = state.tiles[tk];
      if (!start || start.terrain !== 'ocean' || visited.has(tk)) continue;

      // Flood-fill 4-connected ocean body
      const comp = [];
      let alreadyHasWhirlpool = false;
      const stack = [start];
      visited.add(tk);

      while (stack.length > 0) {
        const cur = stack.pop();
        comp.push(cur);
        if (cur.objective === 'whirlpool') alreadyHasWhirlpool = true;

        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = tileKey(cur.x + dx, cur.y + dy);
          if (visited.has(nk)) continue;
          const nt = state.tiles[nk];
          if (nt && nt.terrain === 'ocean') {
            visited.add(nk);
            stack.push(nt);
          }
        }
      }

      if (alreadyHasWhirlpool || comp.length < WHIRLPOOL_MIN_TILES) continue;

      // Pick the most open deep-water interior tile near the water body's centroid
      let sumX = 0;
      let sumY = 0;
      for (const t of comp) { sumX += t.x; sumY += t.y; }
      const meanX = sumX / comp.length;
      const meanY = sumY / comp.length;

      let best = null;
      let bestScore = -1e9;
      for (const t of comp) {
        if (t.objective) continue;
        let oceanNeighbors = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nt = state.tiles[tileKey(t.x + ox, t.y + oy)];
            if (nt && nt.terrain === 'ocean') oceanNeighbors++;
          }
        }
        const distCenter = Math.hypot(t.x - meanX, t.y - meanY);
        const score = oceanNeighbors * 3 - distCenter * 0.65;
        if (score > bestScore) {
          bestScore = score;
          best = t;
        }
      }

      if (best) {
        best.objective = 'whirlpool';
        best.ownerId = null;
        best.krakenDefeated = false;
        best.siteName = 'Abyssal Whirlpool';
        placed.push({ x: best.x, y: best.y, bodySize: comp.length });
      }
    }

    return placed;
  }

  // ==================== ARCHIPELAGO ISLAND VOLCANOES (HAWAII / MT. FUJI / ALEUTIAN PEAKS) ====================

  function ensureArchipelagoVolcanoes(state, spawns) {
    if (state.terrainPref !== 'archipelago') return [];
    const spList = Array.isArray(spawns) ? spawns : (state.players || []).map((p) => p.capitalPos).filter(Boolean);
    const nearAnySpawn = (x, y, dist) => {
      for (const sp of spList) {
        if (Math.max(Math.abs(x - sp.x), Math.abs(y - sp.y)) <= dist) return true;
      }
      return false;
    };

    // Count existing volcanoes on fixed maps so we keep 1..3 iconic volcanic island peaks
    const existingVolcs = [];
    for (const tk in state.tiles) {
      const t = state.tiles[tk];
      if (t && t.terrain === 'volcano') existingVolcs.push(t);
    }
    const targetCount = state.mapMode === 'small'
      ? (hash2D(state.seed + 9811, 1, 1) > 0.65 ? 2 : 1)
      : state.mapMode === 'medium'
        ? 2
        : (hash2D(state.seed + 9829, 2, 2) > 0.45 ? 3 : 2);

    if (state.mapMode !== 'expanding' && existingVolcs.length >= targetCount) return [];
    if (state.mapMode === 'expanding' && existingVolcs.length >= Math.max(targetCount, Math.floor(Object.keys(state.tiles).length / 450) + 1)) {
      return [];
    }

    // Discover all 4-connected land islands
    const visited = new Set();
    const islands = [];
    for (const tk in state.tiles) {
      const t = state.tiles[tk];
      if (!t || t.terrain === 'ocean' || visited.has(tk)) continue;
      const comp = [];
      let hasVolc = false;
      const stack = [t];
      visited.add(tk);
      while (stack.length > 0) {
        const cur = stack.pop();
        comp.push(cur);
        if (cur.terrain === 'volcano') hasVolc = true;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = tileKey(cur.x + dx, cur.y + dy);
          if (visited.has(nk)) continue;
          const nt = state.tiles[nk];
          if (nt && nt.terrain !== 'ocean') {
            visited.add(nk);
            stack.push(nt);
          }
        }
      }
      islands.push({ comp, hasVolc });
    }

    // Largest islands first (Big Island / Honshu / Unimak get iconic volcanic peaks!)
    islands.sort((a, b) => b.comp.length - a.comp.length);

    const placed = [];
    const need = Math.max(0, targetCount - existingVolcs.length);
    const tryPlaceOnIsland = (isl, minSpawnDist, minLandNeighbors) => {
      let sumX = 0;
      let sumY = 0;
      for (const t of isl.comp) { sumX += t.x; sumY += t.y; }
      const mx = sumX / isl.comp.length;
      const my = sumY / isl.comp.length;

      let best = null;
      let bestScore = -1e9;
      for (const t of isl.comp) {
        if (t.terrain === 'volcano' || t.objective) continue;
        if (nearAnySpawn(t.x, t.y, minSpawnDist)) continue;
        // Keep distinct volcanic peaks spaced apart so they form separate dramatic clusters
        let nearVolc = false;
        for (const v of [...existingVolcs, ...placed]) {
          if (Math.max(Math.abs(t.x - v.x), Math.abs(t.y - v.y)) <= 2) { nearVolc = true; break; }
        }
        if (nearVolc) continue;

        let landN = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nt = state.tiles[tileKey(t.x + ox, t.y + oy)];
            if (nt && nt.terrain !== 'ocean') landN++;
          }
        }
        if (landN < minLandNeighbors) continue;
        const score = landN * 3 - Math.hypot(t.x - mx, t.y - my);
        if (score > bestScore) {
          bestScore = score;
          best = t;
        }
      }
      if (best) {
        best.terrain = 'volcano';
        best.objective = null;
        best.ownerId = null;
        isl.hasVolc = true;
        placed.push(best);
        return true;
      }
      return false;
    };

    for (const isl of islands) {
      if (placed.length >= need) break;
      if (isl.hasVolc || isl.comp.length < 4) continue;
      tryPlaceOnIsland(isl, 2, 3);
    }
    // Guarantee at least 1 iconic volcanic island peak even on tight small maps
    if (existingVolcs.length + placed.length === 0) {
      for (const isl of islands) {
        if (tryPlaceOnIsland(isl, 2, 1)) break;
      }
    }
    if (existingVolcs.length + placed.length === 0) {
      for (const isl of islands) {
        if (tryPlaceOnIsland(isl, 1, 0)) break;
      }
    }
    return placed;
  }

  // ==================== CHUNK GENERATION ====================

  function generateChunk(state, cx, cy) {
    const ck = chunkKey(cx, cy);
    if (state.chunks[ck]) return false;

    // In bounded mode, skip chunks fully outside bounds
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    if (state.mapMode !== 'expanding') {
      const half = state.boundedHalf;
      if (x0 >= half || x0 + CHUNK_SIZE <= -half || y0 >= half || y0 + CHUNK_SIZE <= -half) {
        return false;
      }
    }

    state.chunks[ck] = true;
    const landTiles = [];
    const rangeIndex = state.rangeTileIndex || {};

    for (let dy = 0; dy < CHUNK_SIZE; dy++) {
      for (let dx = 0; dx < CHUNK_SIZE; dx++) {
        const x = x0 + dx;
        const y = y0 + dy;
        if (!isWithinBounds(state, x, y)) continue;
        const tk = tileKey(x, y);
        if (state.tiles[tk]) continue;

        const terrain = pickTerrain(state.seed, x, y, state.terrainPref);
        const tile = {
          x,
          y,
          terrain,
          objective: null,
          ownerId: null,
          revealedByFlare: 0,
        };
        state.tiles[tk] = tile;

        // If this tile belongs to an already-registered mountain range, apply its range definition immediately
        if (rangeIndex[tk]) {
          applyRangeTileDefToTile(state, tile, rangeIndex[tk]);
        }

        if (tile.terrain !== 'ocean' && tile.terrain !== 'volcano' && !tile.objective && !tile.mountainRangeId) {
          landTiles.push(tile);
        }
      }
    }

    const isArch = state.terrainPref === 'archipelago';
    const minLandForSites = isArch ? 3 : 6;

    // Pass 1: Place 1-2 permanent strategic sites (Villages, Watchtowers, Forges) per chunk
    if (landTiles.length >= minLandForSites) {
      const roll = hash2D(state.seed + 7717, cx, cy);
      const count = isArch ? (landTiles.length >= 10 && roll > 0.45 ? 2 : 1) : (roll > 0.35 ? 2 : 1);
      for (let i = 0; i < count; i++) {
        const idx = Math.floor(hash2D(state.seed + 3313 + i * 97, cx, cy) * landTiles.length);
        const tile = landTiles[idx];
        if (!tile || tile.objective || tile.mountainRangeId) continue;
        let tooClose = false;
        for (let oy = -2; oy <= 2; oy++) {
          for (let ox = -2; ox <= 2; ox++) {
            const nt = state.tiles[tileKey(tile.x + ox, tile.y + oy)];
            if (nt && nt.objective) tooClose = true;
          }
        }
        if (tooClose) continue;

        const typeRoll = hash2D(state.seed + 8821 + i * 53, cx, cy);
        let objType = 'village';
        if (typeRoll < 0.46) objType = 'village';
        else if (typeRoll < 0.74) objType = 'watchtower';
        else objType = 'forge';

        tile.objective = objType;
        if (tile.terrain === 'darklands' && objType === 'village') tile.terrain = 'plains';
      }
    }

    // Pass 2: Scatter 2-4 random exploration pickups (Gold Bounties +3-6g & Native Peoples Camps!) per chunk
    if (landTiles.length >= (isArch ? 2 : 6)) {
      const bonusRoll = hash2D(state.seed + 14231, cx, cy);
      const bonusCount = isArch
        ? Math.min(landTiles.length >= 8 ? 3 : 2, Math.max(1, Math.floor(landTiles.length / 3)))
        : (bonusRoll > 0.62 ? 4 : bonusRoll > 0.25 ? 3 : 2);
      let placed = 0;
      for (let attempt = 0; attempt < 18 && placed < bonusCount; attempt++) {
        const idx = Math.floor(hash2D(state.seed + 19001 + attempt * 131, cx, cy) * landTiles.length);
        const tile = landTiles[idx];
        if (!tile || tile.objective || tile.mountainRangeId) continue;
        let adjacentObj = false;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const nt = state.tiles[tileKey(tile.x + ox, tile.y + oy)];
            if (nt && nt.objective) adjacentObj = true;
          }
        }
        if (adjacentObj) continue;

        const kindRoll = hash2D(state.seed + 24509 + attempt * 67, cx, cy);
        tile.objective = kindRoll < 0.62 ? 'cache' : 'native_camp';
        placed++;
      }
    }

    // Update map bounds metadata
    for (let dy = 0; dy < CHUNK_SIZE; dy++) {
      for (let dx = 0; dx < CHUNK_SIZE; dx++) {
        const x = x0 + dx;
        const y = y0 + dy;
        if (!state.tiles[tileKey(x, y)]) continue;
        if (x < state.bounds.minX) state.bounds.minX = x;
        if (x > state.bounds.maxX) state.bounds.maxX = x;
        if (y < state.bounds.minY) state.bounds.minY = y;
        if (y > state.bounds.maxY) state.bounds.maxY = y;
      }
    }

    return true;
  }

  // ==================== GOLD CAVES NEAR MOUNTAINS ====================

  function caveSectorKey(x, y) {
    const size = DATA.CAVE_MIN_DISTANCE || 40;
    const half = Math.floor(size / 2);
    return `${Math.floor((x + half) / size)},${Math.floor((y + half) / size)}`;
  }

  function getExistingCaves(state) {
    if (!Array.isArray(state.caveCoords)) {
      state.caveCoords = [];
      for (const tk in state.tiles) {
        const t = state.tiles[tk];
        if (t && t.objective === 'cave') {
          state.caveCoords.push({ x: t.x, y: t.y });
        }
      }
    }
    return state.caveCoords;
  }

  function canPlaceCaveAt(state, x, y) {
    const caves = getExistingCaves(state);
    // Bounded / set map sizes (small, medium, large): strictly at most 1 gold cave per entire map!
    if (state.mapMode !== 'expanding') {
      return caves.length < 1;
    }
    // Expanding Frontier: every gold cave must be at least 40 tiles away from every other gold cave!
    const minDist = DATA.CAVE_MIN_DISTANCE || 40;
    for (const c of caves) {
      if (Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) < minDist) {
        return false;
      }
    }
    return true;
  }

  function isAdjacentToMountain(state, x, y) {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (ox === 0 && oy === 0) continue;
        const nt = state.tiles[tileKey(x + ox, y + oy)];
        if (nt && nt.terrain === 'mountain') return true;
      }
    }
    return false;
  }

  function tryPlaceCaveInTiles(state, tiles, salt) {
    const existing = getExistingCaves(state);
    if (state.mapMode !== 'expanding' && existing.length >= 1) return null;

    const preferred = [];
    const fallback = [];
    for (const tile of tiles) {
      if (!tile || tile.objective || tile.terrain === 'ocean' || tile.terrain === 'volcano') continue;
      if (!canPlaceCaveAt(state, tile.x, tile.y)) continue;
      if (!isAdjacentToMountain(state, tile.x, tile.y)) continue;

      let nearObj = false;
      for (let oy = -1; oy <= 1 && !nearObj; oy++) {
        for (let ox = -1; ox <= 1 && !nearObj; ox++) {
          const nt = state.tiles[tileKey(tile.x + ox, tile.y + oy)];
          if (nt && nt.objective) nearObj = true;
        }
      }
      if (nearObj) continue;

      if (tile.terrain !== 'mountain') preferred.push(tile);
      else fallback.push(tile);
    }

    const pool = preferred.length > 0 ? preferred : fallback;
    if (pool.length === 0) return null;

    const pickIdx = Math.floor(hash2D(state.seed + 52103 + (salt || 0), pool.length, 19) * pool.length);
    const chosen = pool[pickIdx];
    if (!canPlaceCaveAt(state, chosen.x, chosen.y)) return null;

    chosen.objective = 'cave';
    chosen.ownerId = null;
    existing.push({ x: chosen.x, y: chosen.y });
    if (!state.caveSectors) state.caveSectors = {};
    state.caveSectors[caveSectorKey(chosen.x, chosen.y)] = tileKey(chosen.x, chosen.y);
    return chosen;
  }

  function ensureStartingCaveNearMountains(state) {
    if (state.mapMode !== 'expanding' && getExistingCaves(state).length >= 1) return null;
    const allTiles = Object.values(state.tiles);
    return tryPlaceCaveInTiles(state, allTiles, 777);
  }

  function ensureCavesNearMountainRanges(state) {
    if (!state.mountainRanges || state.mountainRanges.length === 0) return;
    for (const range of state.mountainRanges) {
      if (state.mapMode !== 'expanding' && getExistingCaves(state).length >= 1) break;
      const nearby = [];
      const r = range.radius + 2;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const t = state.tiles[tileKey(range.cx + dx, range.cy + dy)];
          if (t) nearby.push(t);
        }
      }
      tryPlaceCaveInTiles(state, nearby, range.index * 131 + 777);
    }
  }

  function ensureChunksAround(state, x, y, tileRadius, spawns) {
    const r = tileRadius || 6;
    const minC = worldToChunk(x - r, y - r);
    const maxC = worldToChunk(x + r, y + r);
    const newlyGenerated = [];

    // Register mountain ranges overlapping this region BEFORE/DURING chunk generation
    if (state.mapMode === 'expanding') {
      ensureMountainRangesForArea(state, x, y, r, spawns);
    }

    for (let cy = minC.cy; cy <= maxC.cy; cy++) {
      for (let cx = minC.cx; cx <= maxC.cx; cx++) {
        if (generateChunk(state, cx, cy)) {
          newlyGenerated.push({ cx, cy });
        }
      }
    }

    if (newlyGenerated.length > 0) {
      if (state.mapMode === 'expanding') {
        ensureMountainRangesForArea(state, x, y, r, spawns);
        ensureCavesNearMountainRanges(state);
        if (state.terrainPref === 'archipelago') {
          ensureArchipelagoVolcanoes(state, spawns);
        }
      }
      ensureWhirlpoolsInLargeWaters(state);
    }

    return newlyGenerated;
  }

  function initWorldFeatures(state, spawns) {
    ensureMountainRangesForArea(state, 0, 0, state.mapMode === 'expanding' ? 12 : (state.boundedHalf || 12), spawns);
    ensureCavesNearMountainRanges(state);
    if (state.terrainPref === 'archipelago') {
      ensureArchipelagoVolcanoes(state, spawns);
    }
    ensureWhirlpoolsInLargeWaters(state);
  }

  function computeSpawnPositions(playerCount, mapMode, boundedHalf) {
    const positions = [];
    const radius = mapMode === 'expanding'
      ? Math.max(5, Math.min(7, 4 + Math.floor(playerCount * 0.6)))
      : Math.max(4, Math.min(boundedHalf - 3, Math.floor(boundedHalf * 0.68)));

    if (playerCount === 1) {
      return [{ x: 0, y: 0 }];
    }
    const angleOffset = Math.PI / 6;
    for (let i = 0; i < playerCount; i++) {
      const angle = angleOffset + (i * Math.PI * 2) / playerCount;
      positions.push({
        x: Math.round(Math.cos(angle) * radius),
        y: Math.round(Math.sin(angle) * radius),
      });
    }
    return positions;
  }

  function carveStartingArea(state, sx, sy, playerId, factionId, isBot) {
    ensureChunksAround(state, sx, sy, 6);
    const capitalTile = state.tiles[tileKey(sx, sy)];
    if (capitalTile) {
      if (capitalTile.objective === 'cave') {
        if (Array.isArray(state.caveCoords)) {
          state.caveCoords = state.caveCoords.filter((c) => !(c.x === sx && c.y === sy));
        }
        if (state.caveSectors) {
          const sk = caveSectorKey(sx, sy);
          if (state.caveSectors[sk] === tileKey(sx, sy)) delete state.caveSectors[sk];
        }
      }
      capitalTile.terrain = 'plains';
      capitalTile.objective = 'capital';
      capitalTile.ownerId = playerId;
    }

    // On Archipelago, if the player's Capital landed in open sea, sculpt a natural organic home island (~10-15 tiles)
    if (state.terrainPref === 'archipelago') {
      let existingLand = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const t = state.tiles[tileKey(sx + dx, sy + dy)];
          if (t && t.terrain !== 'ocean') existingLand++;
        }
      }
      if (existingLand < 8) {
        const rx = 2.05 + hash2D(state.seed + 9901, sx, sy) * 0.45;
        const ry = 1.90 + hash2D(state.seed + 9923, sx, sy) * 0.45;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (dx === 0 && dy === 0) continue;
            const t = state.tiles[tileKey(sx + dx, sy + dy)];
            if (!t || t.objective === 'capital') continue;
            const wobble = (hash2D(state.seed + 9949, sx + dx, sy + dy) - 0.5) * 0.35;
            if (Math.hypot(dx / rx, dy / ry) + wobble <= 1.0) {
              if (t.terrain === 'ocean' || t.terrain === 'volcano') {
                const bio = hash2D(state.seed + 9973, sx + dx, sy + dy);
                t.terrain = bio > 0.72 ? 'forest' : 'plains';
                if (t.objective === 'whirlpool') t.objective = null;
              }
            }
          }
        }
      }
    }

    // Never spawn human players in (or immediately surrounded by) Darklands!
    const darkClearRadius = isBot ? 1 : 3;
    for (let dy = -darkClearRadius; dy <= darkClearRadius; dy++) {
      for (let dx = -darkClearRadius; dx <= darkClearRadius; dx++) {
        if (dx === 0 && dy === 0) continue;
        const t = state.tiles[tileKey(sx + dx, sy + dy)];
        if (t && t.terrain === 'darklands') {
          const r = hash2D(state.seed + 5151, sx + dx, sy + dy);
          t.terrain = r > 0.58 ? 'forest' : 'plains';
        }
      }
    }

    // Ensure at least 5 walkable land tiles around capital so player isn't trapped on a 1-tile island
    const neighbors = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [-1, 1], [1, -1], [-1, -1],
    ];
    let landCount = 0;
    for (const [dx, dy] of neighbors) {
      const t = state.tiles[tileKey(sx + dx, sy + dy)];
      if (!t) continue;
      if (t.terrain === 'volcano') t.terrain = 'plains';
      if (t.terrain !== 'ocean') landCount++;
    }
    let displacedWhirlpool = false;
    if (landCount < 5) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1]]) {
        const t = state.tiles[tileKey(sx + dx, sy + dy)];
        if (t && (t.terrain === 'ocean' || t.terrain === 'volcano')) {
          t.terrain = 'plains';
          if (t.objective === 'whirlpool') {
            t.objective = null;
            t.siteName = null;
            t.krakenDefeated = false;
            displacedWhirlpool = true;
          }
        }
      }
    }

    // Guarantee a walkable tile directly adjacent for starting platoon
    const startNeighbor = state.tiles[tileKey(sx + 1, sy)] || state.tiles[tileKey(sx - 1, sy)];
    if (startNeighbor && (startNeighbor.terrain === 'ocean' || startNeighbor.terrain === 'volcano' || startNeighbor.terrain === 'darklands')) {
      startNeighbor.terrain = 'plains';
      if (startNeighbor.objective === 'whirlpool') {
        startNeighbor.objective = null;
        startNeighbor.siteName = null;
        startNeighbor.krakenDefeated = false;
        displacedWhirlpool = true;
      }
    }

    // Final sweep: never allow any whirlpool/Kraken on non-ocean terrain
    for (const tk in state.tiles) {
      const t = state.tiles[tk];
      if (t && t.objective === 'whirlpool' && t.terrain !== 'ocean') {
        t.objective = null;
        t.siteName = null;
        t.krakenDefeated = false;
        displacedWhirlpool = true;
      }
    }
    if (displacedWhirlpool) {
      ensureWhirlpoolsInLargeWaters(state);
    }
  }

  return {
    hash2D,
    tileKey,
    chunkKey,
    worldToChunk,
    pickTerrain,
    computeLimitedVolcanoClusters,
    isWithinBounds,
    generateChunk,
    ensureChunksAround,
    initWorldFeatures,
    ensureMountainRangesForArea,
    ensureWhirlpoolsInLargeWaters,
    computeSpawnPositions,
    carveStartingArea,
    caveSectorKey,
    ensureStartingCaveNearMountains,
  };
});
