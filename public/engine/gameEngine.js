(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./data.js'), require('./mapGen.js'));
  } else {
    root.RoC = root.RoC || {};
    root.RoC.ENGINE = factory(root.RoC.DATA, root.RoC.MAP);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA, MAP) {
  const { tileKey } = MAP;

  function chebyshev(x1, y1, x2, y2) {
    return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
  }

  function nextRng(state) {
    // Deterministic LCG stored in state so multiplayer & tests are reproducible
    state.rngState = (Math.imul(state.rngState, 1664525) + 1013904223) >>> 0;
    return state.rngState / 4294967296;
  }

  function addLog(state, text, kind) {
    state.logs.unshift({
      turn: state.turn,
      text,
      kind: kind || 'info',
    });
    if (state.logs.length > 80) state.logs.length = 80;
  }

  function pushEvent(state, evt) {
    state.recentEvents.push(Object.assign({ id: ++state.eventSeq }, evt));
    if (state.recentEvents.length > 30) state.recentEvents.shift();
  }

  function pushHistory(state, entry) {
    if (!state.turnHistory) state.turnHistory = [];
    if (typeof state.historySeq !== 'number') state.historySeq = 0;

    // Record which players currently have sight of any involved tile (so recap still plays even if a defender dies)
    const seenBy = {};
    const coords = [];
    if (entry.fromX !== undefined && entry.fromY !== undefined) coords.push([entry.fromX, entry.fromY]);
    if (entry.toX !== undefined && entry.toY !== undefined) coords.push([entry.toX, entry.toY]);
    if (entry.x !== undefined && entry.y !== undefined) coords.push([entry.x, entry.y]);

    for (const p of state.players) {
      const vis = state.visible[p.id] || {};
      const exp = state.explored[p.id] || {};
      let canSee = false;
      if (entry.defenderOwnerId === p.id || entry.prevOwnerId === p.id || entry.targetOwnerId === p.id) {
        canSee = true;
      } else if (entry.type === 'volcano') {
        for (const [cx, cy] of coords) {
          if (exp[tileKey(cx, cy)] || vis[tileKey(cx, cy)]) canSee = true;
        }
        if (entry.victims && entry.victims.some((v) => v.ownerId === p.id)) canSee = true;
      } else {
        for (const [cx, cy] of coords) {
          if (vis[tileKey(cx, cy)]) canSee = true;
        }
      }
      if (canSee) seenBy[p.id] = true;
    }

    const record = Object.assign(
      {
        seq: ++state.historySeq,
        turn: state.turn,
        seenBy,
      },
      entry
    );
    state.turnHistory.push(record);
    if (state.turnHistory.length > 220) state.turnHistory.shift();
    return record;
  }

  function getVisibleRecapEvents(state, viewerId, afterSeq) {
    if (!state || !state.turnHistory) return [];
    const vis = state.visible[viewerId] || {};
    const out = [];

    for (const ev of state.turnHistory) {
      if (ev.seq <= (afterSeq || 0)) continue;
      if (ev.actorPlayerId === viewerId && ev.type !== 'volcano' && ev.type !== 'horde_raid') continue;

      const isGlobalRaid = ev.type === 'horde_raid';
      const isKingAlert =
        (ev.type === 'king_jailed' || ev.type === 'king_rescued' || ev.type === 'king_transferred') &&
        (ev.kingOwnerId === viewerId || ev.jailerId === viewerId);

      const currentlyVisible =
        (ev.fromX !== undefined && vis[tileKey(ev.fromX, ev.fromY)]) ||
        (ev.toX !== undefined && vis[tileKey(ev.toX, ev.toY)]) ||
        (ev.x !== undefined && vis[tileKey(ev.x, ev.y)]);

      if (!isGlobalRaid && !isKingAlert && !(ev.seenBy && ev.seenBy[viewerId]) && !currentlyVisible) continue;

      // Respect Stratego secrecy: mask unrevealed enemy unit identities in captions!
      const clone = Object.assign({}, ev);
      if (clone.unitId && clone.actorPlayerId && clone.actorPlayerId !== viewerId) {
        const u = state.units.find((x) => x.id === clone.unitId);
        const revealed = u ? Boolean(u.revealedTo && u.revealedTo[viewerId]) : Boolean(clone.revealsActor);
        if (!revealed) {
          const fac = DATA.FACTIONS[clone.factionId];
          clone.displayUnitName = `Unknown ${fac ? fac.name : 'Enemy'} Platoon`;
          clone.isMasked = true;
        } else {
          clone.displayUnitName = clone.unitName;
          clone.isMasked = false;
        }
      } else {
        clone.displayUnitName = clone.unitName;
        clone.isMasked = false;
      }
      out.push(clone);
    }
    return out;
  }

  function getPlayer(state, playerId) {
    return state.players.find((p) => p.id === playerId) || null;
  }

  function getCurrentPlayer(state) {
    return state.players[state.currentPlayerIndex] || null;
  }

  function getUnit(state, unitId) {
    return state.units.find((u) => u.id === unitId && u.hp > 0) || null;
  }

  function getUnitWorldId(unit) {
    return (unit && unit.worldId) || 'overworld';
  }

  function isUnitInAnyCave(unit) {
    if (!unit) return false;
    return Boolean(unit.inCave || unit.caveEmerging || unit.caveRetryPending || getUnitWorldId(unit) !== 'overworld');
  }

  function getWorldTiles(state, worldId) {
    if (!worldId || worldId === 'overworld') return state.tiles;
    return (state.underworlds && state.underworlds[worldId] && state.underworlds[worldId].tiles) || {};
  }

  function getWorldVisible(state, playerId, worldId) {
    if (!worldId || worldId === 'overworld') return state.visible[playerId] || {};
    const uw = state.underworlds && state.underworlds[worldId];
    return (uw && uw.visible && uw.visible[playerId]) || {};
  }

  function getWorldExplored(state, playerId, worldId) {
    if (!worldId || worldId === 'overworld') return state.explored[playerId] || {};
    const uw = state.underworlds && state.underworlds[worldId];
    return (uw && uw.explored && uw.explored[playerId]) || {};
  }

  function getUnitAt(state, x, y, worldId) {
    const wid = worldId || 'overworld';
    return state.units.find((u) => u.hp > 0 && !u.inCave && getUnitWorldId(u) === wid && u.x === x && u.y === y) || null;
  }

  function getUnitsInCave(state, x, y) {
    return state.units.filter((u) => u.hp > 0 && u.inCave && u.caveMining && u.caveMining.x === x && u.caveMining.y === y);
  }

  function getTile(state, x, y, worldId) {
    const tiles = getWorldTiles(state, worldId);
    return tiles[tileKey(x, y)] || null;
  }

  function getPlayerGeneral(state, playerId) {
    return state.units.find((u) => u.hp > 0 && u.ownerId === playerId && u.isGeneral) || null;
  }

  function getPlayerOwnedObjectives(state, playerId) {
    const owned = [];
    for (const key in state.tiles) {
      const t = state.tiles[key];
      if (t.objective && t.ownerId === playerId) owned.push(t);
    }
    return owned;
  }

  function computePlayerIncome(state, playerId) {
    let income = DATA.BASE_INCOME;
    const owned = getPlayerOwnedObjectives(state, playerId);
    for (const t of owned) {
      const obj = DATA.OBJECTIVES[t.objective];
      if (obj && obj.income) income += obj.income;
    }
    if (getPlayerActiveTruces(state, playerId).length > 0) {
      income += Math.max(1, Math.round(income * 0.15));
    }
    return income;
  }

  function computePlayerScore(state, playerId) {
    const player = getPlayer(state, playerId);
    if (!player) return 0;
    const exploredCount = Object.keys(state.explored[playerId] || {}).length;
    const owned = getPlayerOwnedObjectives(state, playerId);
    const livingUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === playerId);
    let score = exploredCount * 2;
    score += owned.length * 40;
    score += livingUnits.length * 25;
    score += (player.kills || 0) * 50;
    if (getPlayerGeneral(state, playerId)) score += 80;
    return score;
  }

  function getGeneralPower(unit) {
    if (!unit || !unit.isGeneral) return null;
    const pid = unit.generalPowerId || unit.godId;
    return pid && DATA.GENERAL_POWERS ? (DATA.GENERAL_POWERS[pid] || null) : null;
  }

  function resolveGeneralPowerId(factionId, opts) {
    const list = (DATA.FACTION_GENERAL_POWERS && DATA.FACTION_GENERAL_POWERS[factionId]) || [];
    const requested = opts && (opts.generalPowerId || opts.godId);
    if (requested && list.some((p) => p.id === requested)) return requested;
    if (opts && opts.commandBuff) {
      const match = list.find((p) => p.generalArmyBuff && p.generalArmyBuff[opts.commandBuff]);
      if (match) return match.id;
    }
    return list[0] ? list[0].id : null;
  }

  function getUnitStats(state, unit) {
    const cls = DATA.CLASSES[unit.classId];
    const player = getPlayer(state, unit.ownerId);
    const faction = DATA.FACTIONS[player.factionId];

    let attack = cls.attack + (faction.mods.attack || 0) + (unit.forgeBonus || 0);
    let defense = cls.defense + (faction.mods.defense || 0);
    let speed = cls.speed + (faction.mods.speed || 0);
    let sight = cls.sight + (faction.mods.sight || 0);
    let range = cls.range + (cls.isRanged ? (faction.mods.range || 0) : 0);
    let infiltration = cls.infiltration + (faction.mods.infiltration || 0);

    if (cls.isRanged && faction.mods.rangedAttack) {
      attack += faction.mods.rangedAttack;
    }

    // Standard Officer buff for regular platoons across ALL factions (including Greeks — God/Supreme Powers are General-only!)
    if (!unit.isGeneral && unit.officerBuff && DATA.OFFICER_BUFFS[unit.officerBuff]) {
      const buff = DATA.OFFICER_BUFFS[unit.officerBuff];
      const val = buff.officerBonus;
      if (buff.stat === 'attack') attack += val;
      if (buff.stat === 'defense') defense += val;
      if (buff.stat === 'speed') speed += val;
      if (buff.stat === 'sight') sight += val;
      if (buff.stat === 'range') range += val;
      if (buff.stat === 'infiltration') infiltration += val;
    }

    // Army-wide Supreme General Command Buff (applies ONCE to every friendly unit, including the General — no double-dip!)
    const general = getPlayerGeneral(state, unit.ownerId);
    if (general) {
      const gp = getGeneralPower(general);
      if (gp && gp.generalArmyBuff) {
        const gBuff = gp.generalArmyBuff;
        attack += gBuff.attack || 0;
        defense += gBuff.defense || 0;
        speed += gBuff.speed || 0;
        sight += gBuff.sight || 0;
        if (gBuff.range && cls.isRanged) range += gBuff.range;
        infiltration += gBuff.infiltration || 0;
      } else if (general.commandBuff && DATA.OFFICER_BUFFS[general.commandBuff]) {
        const cb = DATA.OFFICER_BUFFS[general.commandBuff];
        if (cb.stat === 'attack') attack += cb.generalBonus;
        if (cb.stat === 'defense') defense += cb.generalBonus;
        if (cb.stat === 'speed') speed += cb.generalBonus;
        if (cb.stat === 'sight') sight += cb.generalBonus;
        if (cb.stat === 'range' && cls.isRanged) range += cb.generalBonus;
        if (cb.stat === 'infiltration') infiltration += cb.generalBonus;
      }
    }

    // Adjacent Supreme General defensive aura (Athena, Valkyrie Wall, Testudo, Living Bark, Obsidian Bastion)
    if (general && general.id !== unit.id && general.hp > 0 && getUnitWorldId(general) === getUnitWorldId(unit)) {
      const gp = getGeneralPower(general);
      if (gp && gp.auraDefense && chebyshev(general.x, general.y, unit.x, unit.y) <= 1) {
        defense += gp.auraDefense;
      }
    }

    // Empire-wide Naval General speed bonus (Poseidon, Denmark Longship Fleet)
    if (unit.inShip && general) {
      const gp = getGeneralPower(general);
      if (gp && gp.navalSpeedBonus) speed += gp.navalSpeedBonus;
    }

    // Supernatural relics & future-tech buffs (Excalibur, Alien Tech, Starfall Aegis, Chrono-Boots, Olympus/Kraken rewards, etc.)
    if (unit.supernaturalBuffs && unit.supernaturalBuffs.length > 0) {
      for (const sb of unit.supernaturalBuffs) {
        const b = sb.bonuses || {};
        attack += b.attack || 0;
        defense += b.defense || 0;
        speed += b.speed || 0;
        sight += b.sight || 0;
        range += b.range || 0;
        infiltration += b.infiltration || 0;
      }
    }

    // Sabotage debuff
    if (unit.sabotagedTurns > 0) {
      defense = Math.max(0, defense - 2);
      speed = Math.max(1, speed - 1);
    }

    const maxHp = Math.max(1, unit.maxHp || 1);
    const hp = Math.max(0, unit.hp || 0);
    const hpRatio = hp / maxHp;
    const hpAttackMult = hpRatio >= 0.75 ? 1.0 : hpRatio >= 0.5 ? 0.75 : hpRatio >= 0.2 ? 0.6 : 0.3;
    const fullAttack = Math.max(1, attack);
    const effectiveAttack = Math.max(1, Math.round(fullAttack * hpAttackMult * 10) / 10);

    return {
      attack: effectiveAttack,
      fullAttack,
      hpAttackMult,
      defense: Math.max(0, defense),
      speed: Math.max(1, speed),
      sight: Math.max(1, sight),
      range: Math.max(1, range),
      infiltration: Math.max(0, infiltration),
    };
  }

  function getTerrainMoveCost(state, unit, tile) {
    if (!tile) return 99;
    const terrain = DATA.TERRAINS[tile.terrain];
    if (!terrain) return 99;
    const player = getPlayer(state, unit.ownerId);
    const faction = DATA.FACTIONS[player.factionId];

    if (tile.terrain === 'volcano' || tile.terrain === 'cavern_wall' || tile.terrain === 'cavern_chasm') return 99;
    if (tile.terrain === 'ocean') {
      return unit.inShip ? 1 : 99;
    }
    if (!terrain.passable) return 99;
    if (unit.inShip) {
      // Disembarking onto land takes 1 movement point
      return 1;
    }
    if (unit.isGiant) {
      // Colossal stride crosses all passable land at 1 move/tile (3 tiles/turn when reassigned!)
      return 1;
    }
    if (tile.terrain === 'mountain' && faction.traits.mountainMastery) return 1;
    if (tile.terrain === 'swamp' && faction.traits.swampMastery) return 1;
    const gp = getGeneralPower(unit);
    if (tile.terrain === 'forest' && gp && gp.forestStrider) return 1;
    return terrain.moveCost;
  }

  function getTerrainDefenseBonus(state, unit, tile) {
    if (!tile) return 0;
    const terrain = DATA.TERRAINS[tile.terrain];
    if (!terrain) return 0;
    const player = getPlayer(state, unit.ownerId);
    const faction = DATA.FACTIONS[player.factionId];

    let bonus = terrain.defense;
    if (tile.terrain === 'mountain' && faction.traits.mountainMastery) bonus = 3;
    if (tile.terrain === 'swamp' && faction.traits.swampMastery) bonus = 0;

    if (tile.objective && DATA.OBJECTIVES[tile.objective]) {
      bonus += DATA.OBJECTIVES[tile.objective].defense || 0;
    }
    return bonus;
  }

  function getShipCostForUnit(state, unit) {
    const general = getPlayerGeneral(state, unit.ownerId);
    const gp = getGeneralPower(general);
    if (gp && gp.freeShips) {
      return 0;
    }
    return DATA.SHIP_COST;
  }

  function getAdjacentOceanTiles(state, unit) {
    if (unit.inShip || getUnitWorldId(unit) !== 'overworld') return [];
    const results = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = unit.x + dx;
        const ny = unit.y + dy;
        const t = getTile(state, nx, ny, 'overworld');
        if (t && t.terrain === 'ocean' && !getUnitAt(state, nx, ny, 'overworld')) {
          results.push({ x: nx, y: ny });
        }
      }
    }
    return results;
  }

  function canEmbarkShip(state, unit) {
    if (!unit || unit.hp <= 0 || unit.inShip || unit.inCave || unit.autonomous || unit.movesLeft <= 0) return false;
    if (getUnitWorldId(unit) !== 'overworld') return false;
    const player = getPlayer(state, unit.ownerId);
    const cost = getShipCostForUnit(state, unit);
    if (player.gold < cost) return false;
    return getAdjacentOceanTiles(state, unit).length > 0;
  }

  function embarkShip(state, unitId, targetX, targetY) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    if (getUnitWorldId(unit) !== 'overworld') return { ok: false, error: 'Cannot build ships underground' };
    const player = getPlayer(state, unit.ownerId);
    if (player.id !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };
    if (unit.inShip) return { ok: false, error: 'Already in a ship' };
    if (unit.movesLeft <= 0) return { ok: false, error: 'No movement remaining' };

    const tile = getTile(state, targetX, targetY, 'overworld');
    if (!tile || tile.terrain !== 'ocean') return { ok: false, error: 'Target must be an Ocean tile' };
    if (chebyshev(unit.x, unit.y, targetX, targetY) !== 1) return { ok: false, error: 'Ocean tile must be adjacent' };
    if (getUnitAt(state, targetX, targetY, 'overworld')) return { ok: false, error: 'Ocean tile is occupied' };

    const cost = getShipCostForUnit(state, unit);
    if (player.gold < cost) return { ok: false, error: `Need ${cost} Gold to build a Ship` };

    const fromX = unit.x;
    const fromY = unit.y;
    player.gold -= cost;
    unit.inShip = true;
    unit.x = targetX;
    unit.y = targetY;
    unit.movesLeft = 0; // Embarking onto water always ends the unit's turn!
    unit.hasMoved = true;
    unit.hasActed = true;

    const expanded = state.mapMode === 'expanding' ? MAP.ensureChunksAround(state, unit.x, unit.y, 6) : [];
    recomputeAllVisibility(state);
    pushHistory(state, {
      type: 'embark',
      actorPlayerId: player.id,
      actorName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      classId: unit.classId,
      fromX,
      fromY,
      toX: targetX,
      toY: targetY,
    });
    addLog(state, `${unit.name} embarked on a transport ship${cost === 0 ? ' (Poseidon’s Blessing)' : ` (${cost}g)`} (turn ended).`, 'move');
    if (expanded.length > 0) {
      addLog(state, `Uncharted waters discovered! (${expanded.length} new map chunk${expanded.length > 1 ? 's' : ''})`, 'explore');
    }
    let bossTrial = null;
    if (tile.objective === 'whirlpool' && tile.terrain === 'ocean' && !tile.krakenDefeated && !unit.krakenPower && !unit.autonomous) {
      if (player.isBot) {
        resolveBossTrial(state, unit.id, 'kraken', nextRng(state) < 0.35, tile.x, tile.y);
      } else {
        bossTrial = {
          type: 'kraken',
          unitId: unit.id,
          unitName: unit.name,
          factionId: player.factionId,
          x: tile.x,
          y: tile.y,
          siteName: tile.siteName || 'Abyssal Whirlpool',
        };
      }
    }
    return { ok: true, cost, fromX, fromY, toX: targetX, toY: targetY, expanded, bossTrial };
  }

  function getPrimaryCapitalTile(state, playerId) {
    const player = getPlayer(state, playerId);
    if (!player) return null;
    if (player.capitalPos) {
      const home = getTile(state, player.capitalPos.x, player.capitalPos.y);
      if (home && home.objective === 'capital' && home.ownerId === playerId) return home;
    }
    const caps = getPlayerOwnedObjectives(state, playerId).filter((t) => t.objective === 'capital');
    if (caps.length > 0) return caps[0];
    const vils = getPlayerOwnedObjectives(state, playerId).filter((t) => t.objective === 'village');
    return vils[0] || null;
  }

  function getJailedKingsAt(state, x, y) {
    const key = tileKey(x, y);
    return state.units.filter((u) => u.isKing && u.jailedByPlayerId && u.jailedAtKey === key);
  }

  function jailKing(state, kingUnit, capturerPlayer) {
    if (!kingUnit || !kingUnit.isKing || !capturerPlayer) return null;
    const kingOwner = getPlayer(state, kingUnit.ownerId);
    const jailCap = getPrimaryCapitalTile(state, capturerPlayer.id);
    if (!jailCap) return null;

    const bountyGold = DATA.KING_CAPTURE_GOLD || 20;
    capturerPlayer.gold += bountyGold;
    capturerPlayer.goldEarned = (capturerPlayer.goldEarned || 0) + bountyGold;
    capturerPlayer.kingsCaptured = (capturerPlayer.kingsCaptured || 0) + 1;

    kingUnit.hp = 0;
    kingUnit.inShip = false;
    kingUnit.jailedByPlayerId = capturerPlayer.id;
    kingUnit.jailedAtKey = tileKey(jailCap.x, jailCap.y);
    kingUnit.jailedCapitalName = jailCap.siteName || `${capturerPlayer.name}'s Capital`;

    const kingEvent = {
      type: 'jailed',
      kingUnitId: kingUnit.id,
      kingName: kingUnit.name,
      kingOwnerId: kingOwner.id,
      kingOwnerName: kingOwner.name,
      kingFactionId: kingOwner.factionId,
      jailerId: capturerPlayer.id,
      jailerName: capturerPlayer.name,
      jailerFactionId: capturerPlayer.factionId,
      jailCapitalName: kingUnit.jailedCapitalName,
      bountyGold,
      x: jailCap.x,
      y: jailCap.y,
    };

    pushEvent(state, { type: 'gold', x: kingUnit.x, y: kingUnit.y, text: `💰 +${bountyGold}g KING!` });
    pushHistory(state, Object.assign({
      actorPlayerId: capturerPlayer.id,
      actorName: capturerPlayer.name,
      factionId: capturerPlayer.factionId,
      defenderOwnerId: kingOwner.id,
    }, kingEvent, { type: 'king_jailed' }));
    addLog(
      state,
      `⛓️ ${capturerPlayer.name} CAPTURED ${kingOwner.name}'s King (${kingUnit.name}) for +${bountyGold} Gold and locked him in ${kingUnit.jailedCapitalName} Jail!`,
      'victory'
    );
    return kingEvent;
  }

  function handleJailedKingsOnCapitalCapture(state, capitalTile, newOwnerPlayer) {
    const prisoners = getJailedKingsAt(state, capitalTile.x, capitalTile.y);
    const events = [];

    for (const king of prisoners) {
      const kingOwner = getPlayer(state, king.ownerId);
      if (king.ownerId === newOwnerPlayer.id) {
        // RESCUED by their own empire!
        let spawnX = capitalTile.x;
        let spawnY = capitalTile.y;
        if (getUnitAt(state, spawnX, spawnY)) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
            const nt = getTile(state, capitalTile.x + dx, capitalTile.y + dy);
            if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
              spawnX = nt.x;
              spawnY = nt.y;
              break;
            }
          }
        }
        king.hp = king.maxHp;
        king.x = spawnX;
        king.y = spawnY;
        king.jailedByPlayerId = null;
        king.jailedAtKey = null;
        king.jailedCapitalName = null;
        king.movesLeft = 0;
        king.hasActed = true;
        king.hasMoved = true;

        const ev = {
          type: 'rescued',
          kingUnitId: king.id,
          kingName: king.name,
          kingOwnerId: kingOwner.id,
          kingOwnerName: kingOwner.name,
          kingFactionId: kingOwner.factionId,
          jailCapitalName: capitalTile.siteName || 'the Citadel',
          x: spawnX,
          y: spawnY,
        };
        events.push(ev);
        pushHistory(state, Object.assign({
          actorPlayerId: newOwnerPlayer.id,
          actorName: newOwnerPlayer.name,
          factionId: newOwnerPlayer.factionId,
          defenderOwnerId: kingOwner.id,
        }, ev, { type: 'king_rescued' }));
        addLog(state, `👑 ${kingOwner.name} RESCUED ${king.name} from ${ev.jailCapitalName} Jail!`, 'victory');
      } else {
        // TRANSFERRED to the new conqueror's Capital Jail!
        const newJail = getPrimaryCapitalTile(state, newOwnerPlayer.id) || capitalTile;
        king.jailedByPlayerId = newOwnerPlayer.id;
        king.jailedAtKey = tileKey(newJail.x, newJail.y);
        king.jailedCapitalName = newJail.siteName || `${newOwnerPlayer.name}'s Capital`;

        const ev = {
          type: 'transferred',
          kingUnitId: king.id,
          kingName: king.name,
          kingOwnerId: kingOwner.id,
          kingOwnerName: kingOwner.name,
          kingFactionId: kingOwner.factionId,
          jailerId: newOwnerPlayer.id,
          jailerName: newOwnerPlayer.name,
          jailerFactionId: newOwnerPlayer.factionId,
          jailCapitalName: king.jailedCapitalName,
          x: newJail.x,
          y: newJail.y,
        };
        events.push(ev);
        pushHistory(state, Object.assign({
          actorPlayerId: newOwnerPlayer.id,
          actorName: newOwnerPlayer.name,
          factionId: newOwnerPlayer.factionId,
          defenderOwnerId: kingOwner.id,
        }, ev, { type: 'king_transferred' }));
        addLog(
          state,
          `⛓️ ${kingOwner.name}'s captive King (${king.name}) was transferred to ${newOwnerPlayer.name}'s ${king.jailedCapitalName} Jail!`,
          'victory'
        );
      }
    }
    return events;
  }

  function getReachableTiles(state, unit) {
    if (!unit || unit.hp <= 0 || unit.inCave || unit.movesLeft <= 0) return {};
    const worldId = getUnitWorldId(unit);
    const distMap = {};
    const queue = [{ x: unit.x, y: unit.y, cost: 0 }];
    distMap[tileKey(unit.x, unit.y)] = 0;

    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [-1, 1], [1, -1], [-1, -1],
    ];

    while (queue.length > 0) {
      queue.sort((a, b) => a.cost - b.cost);
      const curr = queue.shift();
      if (curr.cost > distMap[tileKey(curr.x, curr.y)]) continue;

      for (const [dx, dy] of dirs) {
        const nx = curr.x + dx;
        const ny = curr.y + dy;
        const tile = getTile(state, nx, ny, worldId);
        if (!tile) continue;

        const occ = getUnitAt(state, nx, ny, worldId);
        if (occ) continue; // Cannot step onto occupied tiles

        const stepCost = getTerrainMoveCost(state, unit, tile);
        if (stepCost >= 99) continue;

        const nextCost = curr.cost + stepCost;
        // Allow moving at least 1 tile into rough terrain if full movement hasn't been spent yet
        const canEnterFirstStep = curr.cost === 0 && unit.movesLeft > 0 && nextCost > unit.movesLeft;
        const effectiveNextCost = canEnterFirstStep ? unit.movesLeft : nextCost;

        if (effectiveNextCost > unit.movesLeft) continue;

        const nk = tileKey(nx, ny);
        if (distMap[nk] === undefined || effectiveNextCost < distMap[nk]) {
          distMap[nk] = effectiveNextCost;
          // If disembarking from ship onto land, stop further sea movement in this step
          if (unit.inShip && tile.terrain !== 'ocean') {
            continue;
          }
          queue.push({ x: nx, y: ny, cost: effectiveNextCost });
        }
      }
    }

    delete distMap[tileKey(unit.x, unit.y)];
    return distMap;
  }

  function captureObjectiveIfPresent(state, unit) {
    const worldId = getUnitWorldId(unit);
    if (worldId !== 'overworld') return null;
    const tile = getTile(state, unit.x, unit.y, 'overworld');
    if (!tile || !tile.objective) return null;
    if (
      tile.objective === 'cave' ||
      tile.objective === 'tunnel_cave' ||
      tile.objective === 'tunnel_exit' ||
      tile.objective === 'olympus_peak' ||
      tile.objective === 'whirlpool'
    ) {
      return null;
    }
    if (tile.ownerId && cannotAttackEachOther(state, tile.ownerId, unit.ownerId)) return null;

    const player = getPlayer(state, unit.ownerId);
    const obj = DATA.OBJECTIVES[tile.objective];

    if (tile.objective === 'cache') {
      const minG = obj.minGold || 3;
      const maxG = obj.maxGold || 6;
      const goldGain = minG + Math.floor(nextRng(state) * (maxG - minG + 1));
      player.gold += goldGain;
      player.goldEarned = (player.goldEarned || 0) + goldGain;
      tile.objective = null;
      tile.ownerId = null;
      addLog(state, `💰 ${player.name}'s ${unit.name} claimed a Gold Bounty (+${goldGain}g)!`, 'objective');
      pushEvent(state, { type: 'gold', x: unit.x, y: unit.y, text: `💰 +${goldGain}g` });
      return { objective: 'cache', capitalCapture: null, villageCapture: null, kingEvents: [], goldBounty: goldGain, nativeRecruit: null };
    }

    if (tile.objective === 'native_camp') {
      tile.objective = null;
      tile.ownerId = null;
      // Find an open walkable tile adjacent to the camp (or within radius 2) to spawn the converted native platoon!
      let spawnTile = null;
      const ring1 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
      for (const [dx, dy] of ring1) {
        const nt = getTile(state, tile.x + dx, tile.y + dy);
        if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
          spawnTile = nt;
          break;
        }
      }
      if (!spawnTile) {
        for (let dy = -2; dy <= 2 && !spawnTile; dy++) {
          for (let dx = -2; dx <= 2 && !spawnTile; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nt = getTile(state, tile.x + dx, tile.y + dy);
            if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
              spawnTile = nt;
            }
          }
        }
      }

      if (spawnTile) {
        const classPool = ['vanguard', 'marksmen', 'outriders', 'shieldwall'];
        const clsId = classPool[Math.floor(nextRng(state) * classPool.length)];
        const nativeNames = [
          'Frontier Braves', 'Riverfolk Scouts', 'Wildwood Kin', 'Timberland Guard',
          'Highland Rangers', 'Sunfire Riders', 'Stonevale Spears', 'Starlight Sentinels',
        ];
        const buffKeys = Object.keys(DATA.OFFICER_BUFFS);
        const nativeUnit = createUnitObject(state, player, {
          classId: clsId,
          name: nativeNames[Math.floor(nextRng(state) * nativeNames.length)],
          x: spawnTile.x,
          y: spawnTile.y,
          officerBuff: buffKeys[Math.floor(nextRng(state) * buffKeys.length)],
          readyImmediately: false,
        });
        state.units.push(nativeUnit);
        player.platoonsBuilt = (player.platoonsBuilt || 0) + 1;

        const cls = DATA.CLASSES[clsId];
        addLog(state, `⛺ ${player.name}'s ${unit.name} converted Native Peoples into "${nativeUnit.name}" (${cls.name})!`, 'objective');
        pushEvent(state, { type: 'gold', x: spawnTile.x, y: spawnTile.y, text: `⛺ +1 ${cls.name.toUpperCase()}!` });
        pushHistory(state, {
          type: 'enlist',
          actorPlayerId: player.id,
          actorName: player.name,
          factionId: player.factionId,
          unitId: nativeUnit.id,
          unitName: nativeUnit.name,
          classId: nativeUnit.classId,
          x: nativeUnit.x,
          y: nativeUnit.y,
        });
        return { objective: 'native_camp', capitalCapture: null, villageCapture: null, kingEvents: [], goldBounty: 0, nativeRecruit: nativeUnit };
      }

      // Fallback if completely surrounded by water/units: tribe gifts +6 Gold!
      player.gold += 6;
      player.goldEarned = (player.goldEarned || 0) + 6;
      addLog(state, `⛺ Native Peoples had no room to muster, so they gifted ${player.name} +6 Gold!`, 'objective');
      pushEvent(state, { type: 'gold', x: unit.x, y: unit.y, text: '⛺ +6g' });
      return { objective: 'native_camp', capitalCapture: null, villageCapture: null, kingEvents: [], goldBounty: 6, nativeRecruit: null };
    }

    const prevOwner = tile.ownerId ? getPlayer(state, tile.ownerId) : null;
    let origOwnerId = tile.originalOwnerId || null;
    if (!origOwnerId && tile.objective === 'capital' && state.players) {
      const origPlayer = state.players.find((p) => p.capitalPos && p.capitalPos.x === tile.x && p.capitalPos.y === tile.y);
      if (origPlayer) origOwnerId = origPlayer.id;
    }
    const originalOwner = origOwnerId ? getPlayer(state, origOwnerId) : null;
    const isReclaimedOwnCapital = Boolean(tile.objective === 'capital' && origOwnerId && origOwnerId === player.id);

    tile.ownerId = unit.ownerId;
    const captureRecord = {
      type: 'capture',
      actorPlayerId: player.id,
      actorName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      classId: unit.classId,
      x: unit.x,
      y: unit.y,
      objective: tile.objective,
      existingName: tile.siteName || '',
      prevOwnerId: prevOwner ? prevOwner.id : null,
      prevOwnerName: prevOwner ? prevOwner.name : null,
      prevFactionId: prevOwner ? prevOwner.factionId : null,
      originalOwnerId: origOwnerId,
      originalOwnerName: originalOwner ? originalOwner.name : null,
      isReclaimedOwnCapital,
    };
    pushHistory(state, captureRecord);
    if (tile.objective === 'capital') {
      player.capitalsCaptured = (player.capitalsCaptured || 0) + 1;
    } else if (tile.objective === 'village') {
      player.villagesCaptured = (player.villagesCaptured || 0) + 1;
    }
    if (tile.objective === 'capital' && prevOwner) {
      if (isReclaimedOwnCapital) {
        addLog(state, `🏰 ${player.name} RECLAIMED their Capital from ${prevOwner.name}!`, 'victory');
        pushEvent(state, { type: 'capture', x: unit.x, y: unit.y, text: 'CAPITAL RECLAIMED!' });
      } else if (originalOwner && originalOwner.id !== prevOwner.id) {
        addLog(state, `${player.name} CAPTURED ${originalOwner.name}'s Capital from ${prevOwner.name}!`, 'victory');
        pushEvent(state, { type: 'capture', x: unit.x, y: unit.y, text: 'CAPITAL CAPTURED!' });
      } else {
        addLog(state, `${player.name} CAPTURED ${prevOwner.name}'s Capital!`, 'victory');
        pushEvent(state, { type: 'capture', x: unit.x, y: unit.y, text: 'CAPITAL CAPTURED!' });
      }
      const kingEvents = handleJailedKingsOnCapitalCapture(state, tile, player);
      return { objective: 'capital', capitalCapture: captureRecord, villageCapture: null, kingEvents, goldBounty: 0, nativeRecruit: null };
    }
    let villageCapture = null;
    if (tile.objective === 'village') {
      const fac = DATA.FACTIONS[player.factionId];
      if (player.isBot && !tile.siteName && fac && fac.villageNames) {
        const idx = Math.abs(tile.x * 7 + tile.y * 13) % fac.villageNames.length;
        tile.siteName = fac.villageNames[idx];
      }
      villageCapture = {
        x: tile.x,
        y: tile.y,
        objective: 'village',
        ownerId: player.id,
        factionId: player.factionId,
        unitName: unit.name,
        existingName: tile.siteName || '',
      };
    }
    addLog(state, `${player.name}'s ${unit.name} captured ${tile.siteName ? `"${tile.siteName}"` : `a ${obj.name}`}!`, 'objective');
    pushEvent(state, { type: 'capture', x: unit.x, y: unit.y, text: tile.siteName || obj.name });
    return { objective: tile.objective, capitalCapture: null, villageCapture, kingEvents: [], goldBounty: 0, nativeRecruit: null };
  }

  function nameObjective(state, x, y, name) {
    const tile = getTile(state, x, y);
    if (!tile || !tile.objective) return { ok: false, error: 'No site at tile' };
    const clean = String(name || '').trim().slice(0, 28);
    if (!clean) return { ok: false, error: 'Name cannot be empty' };
    tile.siteName = clean;
    if (tile.objective === 'capital') {
      const prisoners = getJailedKingsAt(state, x, y);
      for (const k of prisoners) {
        k.jailedCapitalName = clean;
      }
      addLog(state, `🏰 Capital at (${x}, ${y}) renamed to "${clean}"!`, 'objective');
    } else {
      addLog(state, `🏘️ Village at (${x}, ${y}) named "${clean}"!`, 'objective');
    }
    return { ok: true, siteName: clean };
  }

  function findOpenTileNear(state, cx, cy, worldId, excludeCenter) {
    const wid = worldId || 'overworld';
    if (!excludeCenter) {
      const center = getTile(state, cx, cy, wid);
      if (center && DATA.TERRAINS[center.terrain] && DATA.TERRAINS[center.terrain].passable && !getUnitAt(state, cx, cy, wid)) {
        return { x: cx, y: cy };
      }
    }
    for (let rad = 1; rad <= 3; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const nt = getTile(state, cx + dx, cy + dy, wid);
          if (nt && DATA.TERRAINS[nt.terrain] && DATA.TERRAINS[nt.terrain].passable && !getUnitAt(state, nt.x, nt.y, wid)) {
            return { x: nt.x, y: nt.y };
          }
        }
      }
    }
    return { x: cx, y: cy };
  }

  function getActiveHumanCount(state) {
    if (!state || !Array.isArray(state.players)) return 0;
    return state.players.filter((p) => p && !p.isBot && !p.eliminated).length;
  }

  function shouldUseCaveClimb(state) {
    if (!state) return false;
    // Multiple human players: ALWAYS use Cave Climb (Avalanche Pass) to keep turns brisk
    if (getActiveHumanCount(state) >= 2) return true;
    // Solo human player: 1st cave passage is the Cave Maze; 2nd+ passages are always Cave Climb
    // (regardless of whether Hades was fought or defeated in the 1st passage)
    return Boolean(state.humanCaveMazeDone);
  }

  function enterUnderworld(state, unitId) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    if (unit.isKing || unit.classId === 'king') {
      return { ok: false, error: 'Royal Kings cannot enter perilous Mountain Caves!' };
    }
    if (unit.inShip || unit.inCave || unit.autonomous) return { ok: false, error: 'This unit cannot enter the Mountain Cave' };
    if (getUnitWorldId(unit) !== 'overworld') return { ok: false, error: 'Unit is already inside a Mountain Cave' };

    const tile = getTile(state, unit.x, unit.y, 'overworld');
    if (!tile || tile.objective !== 'tunnel_cave' || !tile.tunnelRangeId) {
      return { ok: false, error: 'Unit must be at a Mountain Cave Entrance' };
    }
    const uw = state.underworlds && state.underworlds[tile.tunnelRangeId];
    if (!uw) return { ok: false, error: 'Mountain Cave cavern not found' };

    const boulderDodge = shouldUseCaveClimb(state);
    const entryPortal = tile.tunnelSide === 'B' ? uw.portalB : uw.portalA;
    const dest = findOpenTileNear(state, entryPortal.x, entryPortal.y, uw.id);
    unit.worldId = uw.id;
    unit.x = dest.x;
    unit.y = dest.y;
    // Preserve remaining movement (minimum 1 move so legacy underworld traversal still works)
    unit.movesLeft = Math.max(1, unit.movesLeft);

    const player = getPlayer(state, unit.ownerId);
    addLog(state, `🕳️ ${player ? player.name + "'s " : ''}${unit.name} descended into ${uw.name}!`, 'move');
    recomputeAllVisibility(state);
    return {
      ok: true,
      worldId: uw.id,
      tunnelRangeId: uw.id,
      underworldName: uw.name,
      fromSide: tile.tunnelSide || 'A',
      entryX: tile.x,
      entryY: tile.y,
      boulderDodge,
      x: unit.x,
      y: unit.y,
    };
  }

  function canExitUnderworld(state, unit) {
    if (!unit || unit.hp <= 0 || unit.inCave || unit.autonomous) return false;
    const wid = getUnitWorldId(unit);
    if (wid === 'overworld') return false;
    const tile = getTile(state, unit.x, unit.y, wid);
    return Boolean(tile && tile.objective === 'tunnel_exit');
  }

  function exitUnderworld(state, unitId) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    const wid = getUnitWorldId(unit);
    if (wid === 'overworld') return { ok: false, error: 'Unit is already on the Overworld' };

    const tile = getTile(state, unit.x, unit.y, wid);
    if (!tile || tile.objective !== 'tunnel_exit') {
      return { ok: false, error: 'Stand on an Overworld Ascent Portal to exit' };
    }

    if (state.mapMode === 'expanding') {
      MAP.ensureChunksAround(state, tile.targetX, tile.targetY, 6);
    }

    const dest = findOpenTileNear(state, tile.targetX, tile.targetY, 'overworld', true);
    const prevUw = state.underworlds && state.underworlds[wid];
    unit.worldId = 'overworld';
    unit.x = dest.x;
    unit.y = dest.y;
    unit.caveEmerging = null;
    unit.movesLeft = Math.max(1, unit.movesLeft);

    const player = getPlayer(state, unit.ownerId);
    addLog(
      state,
      `☀️ ${player ? player.name + "'s " : ''}${unit.name} emerged from ${prevUw ? prevUw.name : 'the Cavern'} at ${tile.siteName || 'the far side of the mountains'}!`,
      'move'
    );
    recomputeAllVisibility(state);
    return {
      ok: true,
      worldId: 'overworld',
      exitSide: tile.exitSide || 'A',
      siteName: tile.siteName || 'Overworld Gate',
      x: unit.x,
      y: unit.y,
    };
  }

  function abortCavePassage(state, unitId, entryX, entryY) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    const wid = getUnitWorldId(unit);
    const uw = state.underworlds && state.underworlds[wid];
    const ex = entryX !== undefined ? entryX : unit.x;
    const ey = entryY !== undefined ? entryY : unit.y;
    const dest = findOpenTileNear(state, ex, ey, 'overworld', true);
    unit.worldId = 'overworld';
    unit.x = dest.x;
    unit.y = dest.y;
    unit.caveEmerging = null;
    unit.movesLeft = 0;
    unit.hasMoved = true;
    unit.hasActed = true;
    const player = getPlayer(state, unit.ownerId);
    addLog(
      state,
      `⛰️ ${player ? player.name + "'s " : ''}${unit.name} turned back from ${uw ? uw.name : 'Avalanche Pass'} to (${unit.x}, ${unit.y}) unharmed.`,
      'move'
    );
    recomputeAllVisibility(state);
    return { ok: true, x: unit.x, y: unit.y };
  }

  function completeCaveDungeon(state, unitId, opts) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    const cfg = opts || {};
    const rangeId = cfg.tunnelRangeId || getUnitWorldId(unit);
    const uw = state.underworlds && state.underworlds[rangeId];
    if (!uw) return { ok: false, error: 'Mountain Cave not found' };

    const player = getPlayer(state, unit.ownerId);

    // Persist solved stone gates, Stygian Hades gate, and shrine/Hades state on this mountain range's cave
    let vaultGoldAwarded = 0;
    if (uw.dungeon) {
      if (cfg.gatesSolved) {
        uw.dungeon.gatesSolved = true;
        if (Array.isArray(uw.dungeon.gates)) {
          uw.dungeon.gates.forEach((g) => { if (!g.kind || g.kind === 'main') g.opened = true; });
        }
      }
      if (cfg.hadesGateSolved || cfg.vaultSolved) {
        uw.dungeon.hadesGateSolved = true;
        if (Array.isArray(uw.dungeon.gates)) {
          uw.dungeon.gates.forEach((g) => { if (g.kind === 'hades' || g.kind === 'vault') g.opened = true; });
        }
      }
      if (cfg.shrineDiscovered && uw.dungeon.shrine) {
        uw.dungeon.shrine.discovered = true;
      }
      if (cfg.hadesDefeated) {
        uw.dungeon.hadesDefeated = true;
      }
    }

    // DEFEAT OR RESET INSIDE CAVE: Ends this unit's turn; unit stays safely at the cave entrance
    // and retries the cavern as the very first action at the start of the player's next turn!
    if (
      cfg.outcome === 'died' ||
      cfg.outcome === 'reset' ||
      cfg.outcome === 'retry' ||
      (typeof cfg.finalHp === 'number' && cfg.finalHp <= 0)
    ) {
      const fromSide = cfg.fromSide === 'B' ? 'B' : 'A';
      const entryPortal = fromSide === 'B' ? uw.portalB : uw.portalA;
      const restoredHp =
        typeof cfg.entryHp === 'number' && cfg.entryHp > 0
          ? Math.max(1, Math.min(unit.maxHp, Math.round(cfg.entryHp)))
          : unit.maxHp;
      const reason = cfg.outcome === 'reset' ? 'reset' : 'fell';

      unit.hp = restoredHp;
      unit.worldId = uw.id;
      if (entryPortal) {
        unit.x = entryPortal.x;
        unit.y = entryPortal.y;
      }
      unit.movesLeft = 0;
      unit.hasMoved = true;
      unit.hasActed = true;
      unit.caveEmerging = null;
      unit.caveRetryPending = {
        rangeId: uw.id,
        caveName: uw.name,
        fromSide,
        entryHp: restoredHp,
        reason,
      };

      addLog(
        state,
        reason === 'reset'
          ? `🔄 ${player ? player.name + "'s " : ''}${unit.name} reset ${uw.name} — turn ended; will retry the cavern first thing next turn!`
          : `🕳️ ${player ? player.name + "'s " : ''}${unit.name} was forced back inside ${uw.name} (${cfg.cause || 'cavern hazards'}) — turn ended; will retry the cavern first thing next turn!`,
        'move'
      );
      recomputeAllVisibility(state);
      return { ok: true, outcome: 'retry', reason, hp: unit.hp, retry: unit.caveRetryPending, generalDeaths: [] };
    }

    // EXITED PORTAL A OR B: End unit's turn now; pops out onto the Overworld at the start of next turn!
    // Once a human completes their 1st cave passage (regardless of Hades), all subsequent passages use Cave Climb.
    if (player && !player.isBot) {
      state.humanCaveMazeDone = true;
    }
    const exitSide = cfg.exitSide === 'B' ? 'B' : 'A';
    const exitEntrance = exitSide === 'B' ? uw.entranceB : uw.entranceA;
    const exitPortal = exitSide === 'B' ? uw.portalB : uw.portalA;
    const portalTile = exitPortal ? getTile(state, exitPortal.x, exitPortal.y, uw.id) : null;
    const targetX = (portalTile && portalTile.targetX !== undefined) ? portalTile.targetX : exitEntrance.x;
    const targetY = (portalTile && portalTile.targetY !== undefined) ? portalTile.targetY : exitEntrance.y;
    const siteName = (portalTile && portalTile.siteName) || `${uw.name} — ${exitEntrance.gateLabel || ('Gate ' + exitSide)}`;

    if (typeof cfg.finalHp === 'number') {
      unit.hp = Math.max(1, Math.min(unit.maxHp, Math.round(cfg.finalHp)));
    }
    unit.worldId = uw.id;
    if (exitPortal) {
      unit.x = exitPortal.x;
      unit.y = exitPortal.y;
    }
    unit.movesLeft = 0;
    unit.hasMoved = true;
    unit.hasActed = true;
    unit.caveRetryPending = null;
    unit.caveEmerging = {
      rangeId: uw.id,
      caveName: uw.name,
      exitSide,
      targetX,
      targetY,
      siteName,
    };

    if (state.mapMode === 'expanding') {
      MAP.ensureChunksAround(state, targetX, targetY, 5);
    }

    pushEvent(state, {
      type: 'move',
      worldId: 'overworld',
      x: targetX,
      y: targetY,
      text: `🕳️ EXITING NEXT TURN`,
    });
    addLog(
      state,
      `🕳️ ${player ? player.name + "'s " : ''}${unit.name} traversed ${uw.name} (${unit.hp}/${unit.maxHp} HP) and reached ${siteName} — will emerge next turn!`,
      'move'
    );
    recomputeAllVisibility(state);
    return {
      ok: true,
      outcome: 'exit',
      exitSide,
      targetX,
      targetY,
      siteName,
      hp: unit.hp,
      vaultGoldAwarded,
    };
  }

  function processCaveEmergences(state, playerId) {
    const emerged = [];
    const player = getPlayer(state, playerId);
    for (const u of state.units) {
      if (u.hp <= 0 || u.ownerId !== playerId || !u.caveEmerging) continue;
      const em = u.caveEmerging;
      if (state.mapMode === 'expanding') {
        MAP.ensureChunksAround(state, em.targetX, em.targetY, 6);
      }
      const dest = findOpenTileNear(state, em.targetX, em.targetY, 'overworld', true);
      u.worldId = 'overworld';
      u.x = dest.x;
      u.y = dest.y;
      u.caveEmerging = null;
      emerged.push({ unitId: u.id, unitName: u.name, x: dest.x, y: dest.y, siteName: em.siteName });
      pushEvent(state, {
        type: 'move',
        worldId: 'overworld',
        x: dest.x,
        y: dest.y,
        text: `☀️ ${u.name.toUpperCase()} EMERGED!`,
      });
      addLog(
        state,
        `☀️ ${player ? player.name + "'s " : ''}${u.name} emerged from ${em.siteName || em.caveName} onto the Overworld, ready for command!`,
        'move'
      );
    }
    if (emerged.length > 0) {
      recomputeAllVisibility(state);
    }
    return emerged;
  }

  function resolveBossTrial(state, unitId, trialType, won, tx, ty, extra) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    const player = getPlayer(state, unit.ownerId);
    if (!player) return { ok: false, error: 'Player not found' };
    const cfg = DATA.TRIAL_POWERS && DATA.TRIAL_POWERS[trialType];
    if (!cfg) return { ok: false, error: 'Unknown trial type' };

    const tileX = tx !== undefined ? tx : unit.x;
    const tileY = ty !== undefined ? ty : unit.y;
    const tile = getTile(state, tileX, tileY, 'overworld');
    const rangeId = (extra && extra.tunnelRangeId) || (trialType === 'hades' ? getUnitWorldId(unit) : null);
    const uw = rangeId && state.underworlds ? state.underworlds[rangeId] : null;

    if (won) {
      if (tile) {
        if (trialType === 'titan') tile.titanDefeated = true;
        if (trialType === 'kraken') tile.krakenDefeated = true;
      }
      if (trialType === 'hades' && uw && uw.dungeon) {
        uw.dungeon.hadesDefeated = true;
      }
      if (trialType === 'titan') {
        unit.zeusPower = { ...cfg };
        unit.trialCooldown = 0;
      } else if (trialType === 'kraken') {
        unit.krakenPower = { ...cfg };
        unit.trialCooldown = 0;
      } else if (trialType === 'hades') {
        unit.hadesPower = { ...cfg, usesLeft: 1 };
      }

      if (!unit.supernaturalBuffs) unit.supernaturalBuffs = [];
      unit.supernaturalBuffs = unit.supernaturalBuffs.filter((b) => b.id !== cfg.id);
      unit.supernaturalBuffs.push({
        id: cfg.id,
        name: cfg.name,
        icon: cfg.icon,
        buffSummary: cfg.buffSummary,
        bonuses: { ...(cfg.bonuses || {}) },
      });

      unit.hp = unit.maxHp;
      const goldGain = cfg.goldReward || 6;
      player.gold += goldGain;
      player.goldEarned = (player.goldEarned || 0) + goldGain;
      player.relicsClaimed = (player.relicsClaimed || 0) + 1;
      const spawnedGiants = recordFactionVictory(state, player);

      const bossLabel =
        trialType === 'titan'
          ? 'the Titan atop Mount Olympus'
          : trialType === 'hades'
          ? 'Hades, Lord of the Underworld'
          : 'the Abyssal Kraken';
      pushEvent(state, {
        type: 'lightning',
        worldId: getUnitWorldId(unit),
        x: unit.x,
        y: unit.y,
        text: `${cfg.icon} ${cfg.name.toUpperCase()}!`,
      });
      addLog(
        state,
        `${cfg.icon} VICTORY! ${player.name}'s ${unit.name} vanquished ${bossLabel} and claimed ${cfg.name} (${cfg.buffSummary}, +${goldGain}g, Full Heal)!`,
        'god'
      );
      recomputeAllVisibility(state);
      return { ok: true, won: true, trialType, power: cfg, goldGain, spawnedGiants };
    }

    // Hades defeat: if HP hits 0, ends turn & retries the cave first thing next turn!
    if (trialType === 'hades') {
      const dmg = Math.min(unit.hp, 8);
      unit.hp = Math.max(0, unit.hp - 8);
      if (unit.hp <= 0) {
        const retryRes = completeCaveDungeon(state, unit.id, {
          tunnelRangeId: rangeId,
          outcome: 'died',
          finalHp: 0,
          fromSide: (extra && extra.fromSide) || 'A',
          entryHp: (extra && extra.entryHp) || unit.maxHp,
          cause: 'repelled by Hades in the Underworld',
        });
        return {
          ok: true,
          won: false,
          trialType,
          damage: dmg,
          died: true,
          retryNextTurn: true,
          generalDeaths: retryRes.generalDeaths || [],
        };
      }
      addLog(
        state,
        `💀 ${player.name}'s ${unit.name} barely escaped Hades’ wrath (-${dmg} HP, ${unit.hp}/${unit.maxHp} HP left)!`,
        'combat'
      );
      return { ok: true, won: false, trialType, damage: dmg, died: false };
    }

    // Titan / Kraken defeat: dramatic knockback damage (non-lethal, leaves at least 1 HP so they can retry!)
    const dmg = Math.min(5, Math.max(0, unit.hp - 1));
    unit.hp = Math.max(1, unit.hp - 5);
    unit.movesLeft = 0;
    unit.hasActed = true;
    const bossLabel = trialType === 'titan' ? 'Mount Olympus Titan' : 'Abyssal Kraken';
    pushEvent(state, {
      type: 'attack',
      worldId: 'overworld',
      fromX: unit.x,
      fromY: unit.y,
      toX: unit.x,
      toY: unit.y,
      damage: dmg,
      text: `💥 REPELLED -${dmg} HP`,
    });
    addLog(
      state,
      `💥 ${player.name}'s ${unit.name} was repelled by the ${bossLabel} (-${dmg} HP) and must regroup before challenging again!`,
      'combat'
    );
    return { ok: true, won: false, trialType, damage: dmg };
  }

  function getUnitTrialPower(unit) {
    if (!unit) return null;
    if (unit.zeusPower) return unit.zeusPower;
    if (unit.krakenPower) return unit.krakenPower;
    return null;
  }

  function canUseTrialPower(state, unit) {
    if (!unit || unit.hp <= 0 || unit.hasActed || unit.inCave || unit.autonomous) return false;
    const pwr = getUnitTrialPower(unit);
    if (!pwr || !pwr.active) return false;
    return (unit.trialCooldown || 0) <= 0;
  }

  function getHadesDrainFootprint(centerX, centerY) {
    // Exact 4x4 tile footprint (16 tiles): [cx-1 .. cx+2] x [cy-1 .. cy+2]
    const coords = [];
    for (let dy = -1; dy <= 2; dy++) {
      for (let dx = -1; dx <= 2; dx++) {
        coords.push({ x: centerX + dx, y: centerY + dy });
      }
    }
    return coords;
  }

  function canUseHadesPower(state, unit) {
    if (!unit || unit.hp <= 0 || unit.hasActed || unit.inCave || unit.autonomous) return false;
    if (getUnitWorldId(unit) !== 'overworld') return false;
    return Boolean(unit.hadesPower && (unit.hadesPower.usesLeft || 0) > 0);
  }

  function useHadesPower(state, unitId, centerX, centerY) {
    const unit = getUnit(state, unitId);
    if (!canUseHadesPower(state, unit)) return { ok: false, error: 'Hades’ Soul Harvest is unavailable or already spent' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const pwr = unit.hadesPower;
    const maxRange = pwr.range || 4;
    const dist = chebyshev(unit.x, unit.y, centerX, centerY);
    if (dist > maxRange) return { ok: false, error: `Target center must be within ${maxRange} tiles` };

    const footprint = getHadesDrainFootprint(centerX, centerY);
    const tileSet = new Set(footprint.map((c) => tileKey(c.x, c.y)));
    const targets = state.units.filter(
      (u) =>
        u.hp > 0 &&
        !cannotAttackEachOther(state, u.ownerId, unit.ownerId) &&
        !u.inCave &&
        getUnitWorldId(u) === 'overworld' &&
        tileSet.has(tileKey(u.x, u.y))
    );
    if (targets.length === 0) {
      return { ok: false, error: 'At least one enemy unit must be inside the 4×4 Stygian Drain zone' };
    }

    const dmg = pwr.damage || 8;
    const healPer = pwr.healPerTarget || 4;
    const aPlayer = getPlayer(state, unit.ownerId);
    const kingEvents = [];
    const generalDeaths = [];
    let spawnedGiants = [];
    let totalDrained = 0;
    let kills = 0;

    for (const target of targets) {
      const dealt = Math.min(target.hp, dmg);
      target.hp = Math.max(0, target.hp - dmg);
      totalDrained += dealt;
      target.revealedTo[unit.ownerId] = true;
      unit.revealedTo[target.ownerId] = true;
      pushEvent(state, {
        type: 'lightning',
        worldId: 'overworld',
        x: target.x,
        y: target.y,
        damage: dmg,
        text: `💀 -${dmg} DRAIN`,
      });
      if (target.hp <= 0) {
        kills++;
        const gs = recordFactionVictory(state, aPlayer);
        if (gs && gs.length) spawnedGiants = spawnedGiants.concat(gs);
        if (target.isGeneral) {
          const gd = recordGeneralDeath(state, target, {
            killerPlayerId: aPlayer.id,
            killerName: aPlayer.name,
            killerFactionId: aPlayer.factionId,
            killerUnitName: unit.name,
            cause: `had their soul drained by ${aPlayer.name}'s Hades’ Soul Harvest`,
          });
          if (gd) generalDeaths.push(gd);
        }
        if (target.isKing) {
          const ke = jailKing(state, target, aPlayer);
          if (ke) kingEvents.push(ke);
        }
      }
    }

    const beforeHp = unit.hp;
    const rawHeal = targets.length * healPer;
    unit.hp = Math.min(unit.maxHp, unit.hp + rawHeal);
    const healed = unit.hp - beforeHp;
    if (healed > 0) {
      pushEvent(state, {
        type: 'heal',
        worldId: 'overworld',
        x: unit.x,
        y: unit.y,
        text: `💀 +${healed} HP`,
      });
    }

    // Consume single-use power permanently!
    unit.hadesPower.usesLeft = 0;
    unit.hasActed = true;

    addLog(
      state,
      `💀 ${aPlayer.name}'s ${unit.name} unleashed Hades’ 4×4 Stygian Drain! Siphoned ${totalDrained} HP across ${targets.length} foe${targets.length === 1 ? '' : 's'}${kills ? ` (${kills} slain!)` : ''}${healed > 0 ? ` and healed +${healed} HP` : ''}!`,
      'god'
    );

    recomputeAllVisibility(state);
    checkWinCondition(state);
    return {
      ok: true,
      powerName: pwr.activeName,
      icon: pwr.icon,
      hitCount: targets.length,
      totalDrained,
      healed,
      kills,
      kingEvents,
      generalDeaths,
      spawnedGiants,
    };
  }

  function useTrialPower(state, unitId, targetX, targetY) {
    const unit = getUnit(state, unitId);
    if (!canUseTrialPower(state, unit)) return { ok: false, error: 'Olympian / Sea Power unavailable' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const pwr = getUnitTrialPower(unit);
    const wid = getUnitWorldId(unit);
    const maxRange = pwr.range || 3;
    const dist = chebyshev(unit.x, unit.y, targetX, targetY);
    if (dist < 1 || dist > maxRange) return { ok: false, error: `Target must be within ${maxRange} tiles` };

    const target = getUnitAt(state, targetX, targetY, wid);
    if (!target || cannotAttackEachOther(state, target.ownerId, unit.ownerId) || target.inCave) {
      return { ok: false, error: 'Select a visible enemy platoon' };
    }
    const vis = getWorldVisible(state, unit.ownerId, wid);
    if (!vis[tileKey(targetX, targetY)]) return { ok: false, error: 'Target is not visible' };

    const dmg = pwr.damage || 10;
    target.hp = Math.max(0, target.hp - dmg);
    if (pwr.active === 'tidal_surge' && target.hp > 0) {
      target.sabotagedTurns = Math.max(target.sabotagedTurns || 0, 1);
    }
    target.revealedTo[unit.ownerId] = true;
    unit.revealedTo[target.ownerId] = true;
    unit.hasActed = true;
    unit.trialCooldown = pwr.cooldown || 2;

    const aPlayer = getPlayer(state, unit.ownerId);
    pushEvent(state, { type: 'lightning', worldId: wid, x: targetX, y: targetY, damage: dmg, text: `${pwr.icon} -${dmg}` });
    addLog(
      state,
      `${pwr.icon} ${unit.name} unleashed ${pwr.activeName} on ${target.name} for ${dmg} piercing damage${pwr.active === 'tidal_surge' && target.hp > 0 ? ' (drenched & slowed!)' : ''}!`,
      'god'
    );

    const kingEvents = [];
    const generalDeaths = [];
    let spawnedGiants = [];
    if (target.hp <= 0) {
      spawnedGiants = recordFactionVictory(state, aPlayer);
      if (target.isGeneral) {
        const gd = recordGeneralDeath(state, target, {
          killerPlayerId: aPlayer.id,
          killerName: aPlayer.name,
          killerFactionId: aPlayer.factionId,
          killerUnitName: unit.name,
          cause: `was struck down by ${aPlayer.name}'s ${pwr.activeName}`,
        });
        if (gd) generalDeaths.push(gd);
      }
      if (target.isKing) {
        const ke = jailKing(state, target, aPlayer);
        if (ke) kingEvents.push(ke);
      }
      addLog(state, `${target.name} was ${target.isKing ? 'captured' : 'obliterated'} by ${pwr.activeName}!`, 'combat');
    }
    recomputeAllVisibility(state);
    checkWinCondition(state);
    return { ok: true, powerName: pwr.activeName, icon: pwr.icon, damage: dmg, kingEvents, generalDeaths, spawnedGiants };
  }

  function moveUnit(state, unitId, targetX, targetY, opts) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    if (unit.autonomous && !(opts && opts.allowAutonomous)) {
      return { ok: false, error: 'Guardian Giants act autonomously — reassign their Capital or Village instead' };
    }
    const player = getPlayer(state, unit.ownerId);
    if (player.id !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const worldId = getUnitWorldId(unit);
    const reachable = getReachableTiles(state, unit);
    const tk = tileKey(targetX, targetY);
    if (reachable[tk] === undefined) {
      return { ok: false, error: 'Tile is not reachable' };
    }

    const fromX = unit.x;
    const fromY = unit.y;
    const tile = getTile(state, targetX, targetY, worldId);
    const wasInShip = unit.inShip;
    unit.x = targetX;
    unit.y = targetY;
    const stepDist = chebyshev(fromX, fromY, targetX, targetY);
    if (stepDist > 0) {
      player.tilesMoved = (player.tilesMoved || 0) + stepDist;
    }
    unit.movesLeft = Math.max(0, unit.movesLeft - reachable[tk]);
    unit.hasMoved = true;

    let disembarked = false;
    if (wasInShip && tile.terrain !== 'ocean') {
      unit.inShip = false;
      unit.movesLeft = 0;
      disembarked = true;
      addLog(state, `${unit.name} disembarked onto ${DATA.TERRAINS[tile.terrain].name}.`, 'move');
    }

    // Minecraft-style automatic chunk expansion when exploring overworld frontier
    let expanded = [];
    if (worldId === 'overworld' && state.mapMode === 'expanding') {
      expanded = MAP.ensureChunksAround(state, unit.x, unit.y, 6);
      if (expanded.length > 0) {
        addLog(state, `${unit.name} pushed the frontier! (+${expanded.length} new region${expanded.length > 1 ? 's' : ''})`, 'explore');
      }
    }

    pushHistory(state, {
      type: 'move',
      worldId,
      actorPlayerId: player.id,
      actorName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      classId: unit.classId,
      fromX,
      fromY,
      toX: targetX,
      toY: targetY,
      inShip: unit.inShip,
      disembarked,
    });

    const capRes = captureObjectiveIfPresent(state, unit);
    const capitalCapture = capRes && capRes.capitalCapture ? capRes.capitalCapture : null;
    const villageCapture = capRes && capRes.villageCapture ? capRes.villageCapture : null;
    const kingEvents = capRes && capRes.kingEvents ? capRes.kingEvents : [];
    const goldBounty = capRes && capRes.goldBounty ? capRes.goldBounty : 0;
    const nativeRecruit = capRes && capRes.nativeRecruit ? capRes.nativeRecruit : null;

    // If the platoon pooped their pants, visiting ANY Village or Capital lets them change underwear & battle again!
    let underwearChanged = false;
    if (worldId === 'overworld' && unit.needsUnderwearChange && tile && (tile.objective === 'village' || tile.objective === 'capital')) {
      unit.needsUnderwearChange = false;
      if (unit.supernaturalBuffs) {
        unit.supernaturalBuffs = unit.supernaturalBuffs.filter((b) => b.id !== 'pooped_pants');
      }
      underwearChanged = true;
      const siteName = tile.siteName || (tile.objective === 'capital' ? 'the Capital' : 'the Village');
      pushEvent(state, { type: 'heal', worldId: 'overworld', x: unit.x, y: unit.y, text: '🩲 FRESH UNDIES!' });
      addLog(state, `🩲 ${unit.name} changed into fresh underwear at ${siteName} and is ready to battle again!`, 'objective');
    }

    const landedOnCave = Boolean(worldId === 'overworld' && tile && tile.objective === 'cave' && !unit.inShip);

    // Seamless Mountain Cave Dungeon entry (Overworld -> Cave) & legacy exit (Underworld -> Overworld)
    let enteredUnderworld = null;
    let exitedUnderworld = null;
    let caveBlockedKing = false;
    if (worldId === 'overworld' && tile && tile.objective === 'tunnel_cave' && !unit.inShip && !unit.autonomous) {
      if (unit.isKing || unit.classId === 'king') {
        caveBlockedKing = true;
        addLog(state, `👑 ${unit.name} halted at the Mountain Cave mouth — Royal Kings cannot enter perilous caves!`, 'move');
      } else {
        const entRes = enterUnderworld(state, unit.id);
        if (entRes.ok) {
          if (player.isBot) {
            // Bots pass through behind the scenes and emerge onto the Overworld on the same turn
            const farSide = entRes.fromSide === 'A' ? 'B' : 'A';
            completeCaveDungeon(state, unit.id, {
              tunnelRangeId: entRes.worldId,
              outcome: 'exit',
              exitSide: farSide,
              finalHp: unit.hp,
            });
            processCaveEmergences(state, player.id);
            unit.lastCaveTurn = state.turn;
          } else {
            enteredUnderworld = entRes;
          }
        }
      }
    } else if (worldId !== 'overworld' && tile && tile.objective === 'tunnel_exit' && !unit.autonomous) {
      const exRes = exitUnderworld(state, unit.id);
      if (exRes.ok) exitedUnderworld = exRes;
    }

    // Mount Olympus (Titan) & Abyssal Whirlpool (Kraken) Boss Trials!
    let bossTrial = null;
    if (worldId === 'overworld' && tile && !unit.autonomous) {
      if (tile.objective === 'olympus_peak' && !unit.inShip && !tile.titanDefeated && !unit.zeusPower) {
        if (player.isBot) {
          resolveBossTrial(state, unit.id, 'titan', nextRng(state) < 0.35, tile.x, tile.y);
        } else {
          bossTrial = {
            type: 'titan',
            unitId: unit.id,
            unitName: unit.name,
            factionId: player.factionId,
            x: tile.x,
            y: tile.y,
            siteName: tile.siteName || 'Mount Olympus Spire',
          };
        }
      } else if (tile.objective === 'whirlpool' && tile.terrain === 'ocean' && unit.inShip && !tile.krakenDefeated && !unit.krakenPower) {
        if (player.isBot) {
          resolveBossTrial(state, unit.id, 'kraken', nextRng(state) < 0.35, tile.x, tile.y);
        } else {
          bossTrial = {
            type: 'kraken',
            unitId: unit.id,
            unitName: unit.name,
            factionId: player.factionId,
            x: tile.x,
            y: tile.y,
            siteName: tile.siteName || 'Abyssal Whirlpool',
          };
        }
      }
    }

    recomputeAllVisibility(state);
    checkWinCondition(state);
    return {
      ok: true,
      expanded,
      fromX,
      fromY,
      toX: targetX,
      toY: targetY,
      capitalCapture,
      villageCapture,
      kingEvents,
      goldBounty,
      nativeRecruit,
      underwearChanged,
      landedOnCave,
      enteredUnderworld,
      exitedUnderworld,
      caveBlockedKing,
      bossTrial,
    };
  }

  function canRecover(state, unit) {
    if (!unit || unit.hp <= 0 || unit.inShip || unit.inCave || unit.autonomous) return false;
    if (unit.hp >= unit.maxHp) return false;
    if (unit.hasMoved || unit.hasActed) return false;
    return true;
  }

  function recoverUnit(state, unitId) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };
    if (!canRecover(state, unit)) {
      return { ok: false, error: 'Must forfeit all movement and attacks this turn to recover health' };
    }
    const tile = getTile(state, unit.x, unit.y);
    const beforeHp = unit.hp;
    const maxHeal = Math.max(1, Math.round(unit.maxHp * 0.5));
    const healed = Math.max(0, Math.min(maxHeal, unit.maxHp - unit.hp));
    unit.hp = Math.min(unit.maxHp, unit.hp + healed);
    const cured = unit.sabotagedTurns > 0;
    unit.sabotagedTurns = 0;
    if (unit.needsUnderwearChange && tile && (tile.objective === 'village' || tile.objective === 'capital')) {
      unit.needsUnderwearChange = false;
      if (unit.supernaturalBuffs) {
        unit.supernaturalBuffs = unit.supernaturalBuffs.filter((b) => b.id !== 'pooped_pants');
      }
    }
    unit.movesLeft = 0;
    unit.hasActed = true;
    unit.hasMoved = true;

    const player = getPlayer(state, unit.ownerId);
    pushEvent(state, { type: 'heal', x: unit.x, y: unit.y, text: `⛺ +${healed} HP` });
    pushHistory(state, {
      type: 'heal',
      actorPlayerId: player.id,
      actorName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      fromX: unit.x,
      fromY: unit.y,
      toX: unit.x,
      toY: unit.y,
      targetId: unit.id,
      targetName: unit.name,
      healed,
      beforeHp,
      afterHp: unit.hp,
    });
    addLog(state, `⛺ ${unit.name} rested for the turn and recovered +${healed} HP (50% max HP)${cured ? ' (Sabotage cleared)' : ''}.`, 'heal');
    return { ok: true, healed };
  }

  // ==================== GOLD CAVE MINING ====================
  function canEnterCave(state, unit) {
    if (!unit || unit.hp <= 0 || unit.inShip || unit.inCave || unit.autonomous) return false;
    if (unit.isKing || unit.isGeneral || unit.classId === 'king' || unit.classId === 'general') return false;
    if (unit.hasActed || unit.isDrunkThisTurn) return false;
    const tile = getTile(state, unit.x, unit.y);
    return Boolean(tile && tile.objective === 'cave');
  }

  function queueCaveRoll(state, unit) {
    if (!unit || !unit.caveMining) return null;
    if (!state.pendingCaveRolls) state.pendingCaveRolls = [];
    if (typeof state.caveRollSeq !== 'number') state.caveRollSeq = 0;
    // Avoid double-queuing for the same unit on the same turn
    const existing = state.pendingCaveRolls.find((r) => r.unitId === unit.id);
    if (existing) return existing;

    const player = getPlayer(state, unit.ownerId);
    const turnNumber = unit.caveMining.turnsCompleted + 1;
    const job = {
      id: `cave_${++state.caveRollSeq}`,
      playerId: unit.ownerId,
      unitId: unit.id,
      unitName: unit.name,
      classId: unit.classId,
      factionId: player ? player.factionId : 'denmark',
      x: unit.caveMining.x,
      y: unit.caveMining.y,
      turnNumber,
      totalTurns: unit.caveMining.totalTurns,
      isFinalTurn: turnNumber >= unit.caveMining.totalTurns,
    };
    state.pendingCaveRolls.push(job);
    return job;
  }

  function enterCave(state, unitId, turns) {
    const unit = getUnit(state, unitId);
    if (!unit) return { ok: false, error: 'Unit not found' };
    const player = getPlayer(state, unit.ownerId);
    if (!player || player.id !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };
    if (unit.isKing || unit.isGeneral || unit.classId === 'king' || unit.classId === 'general') {
      return { ok: false, error: 'Kings and Supreme Generals cannot work in the mines' };
    }
    if (!canEnterCave(state, unit)) return { ok: false, error: 'Unit must be standing on a Gold Cave and able to act' };

    const chosenTurns = Math.floor(Number(turns));
    if (!Number.isFinite(chosenTurns) || chosenTurns < 1 || chosenTurns > 10) {
      return { ok: false, error: 'Choose between 1 and 10 mining turns' };
    }

    unit.inCave = true;
    unit.caveMining = {
      x: unit.x,
      y: unit.y,
      totalTurns: chosenTurns,
      turnsCompleted: 0,
      turnsLeft: chosenTurns,
      totalGoldEarned: 0,
    };
    unit.movesLeft = 0;
    unit.hasMoved = true;
    unit.hasActed = true;

    const rollJob = queueCaveRoll(state, unit);
    addLog(
      state,
      `⛏️ ${player.name}'s ${unit.name} entered the Gold Cave to mine for ${chosenTurns} turn${chosenTurns === 1 ? '' : 's'}!`,
      'objective'
    );
    recomputeAllVisibility(state);
    return { ok: true, rollJob };
  }

  function findCaveExitTile(state, cx, cy) {
    for (let rad = 1; rad <= 3; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const nt = getTile(state, cx + dx, cy + dy);
          if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
            return { x: nt.x, y: nt.y };
          }
        }
      }
    }
    return { x: cx, y: cy };
  }

  function resolveCaveRoll(state, rollId) {
    if (!state.pendingCaveRolls) return { ok: false, error: 'No pending cave roll' };
    const idx = state.pendingCaveRolls.findIndex((r) => r.id === rollId);
    if (idx === -1) return { ok: false, error: 'Cave roll not found' };
    const job = state.pendingCaveRolls.splice(idx, 1)[0];

    const unit = getUnit(state, job.unitId);
    const player = getPlayer(state, job.playerId);
    if (!unit || !player || !unit.caveMining) {
      return { ok: false, error: 'Mining platoon no longer active' };
    }

    const roll = 1 + Math.floor(nextRng(state) * 6); // D6: 1-6 Gold
    player.gold += roll;
    player.goldEarned = (player.goldEarned || 0) + roll;
    unit.caveMining.turnsCompleted += 1;
    unit.caveMining.turnsLeft = Math.max(0, unit.caveMining.totalTurns - unit.caveMining.turnsCompleted);
    unit.caveMining.totalGoldEarned += roll;

    const turnsCompleted = unit.caveMining.turnsCompleted;
    const totalTurns = unit.caveMining.totalTurns;
    let priceBonus = 0;
    let exited = false;
    let exitPos = null;

    if (unit.caveMining.turnsLeft <= 0) {
      // Leaving the mine! If mined 2+ turns, 15% chance of +5 bonus Gold ("Gold prices are up!")
      if (totalTurns >= (DATA.CAVE_BONUS_MIN_TURNS || 2) && nextRng(state) < (DATA.CAVE_BONUS_CHANCE || 0.15)) {
        priceBonus = DATA.CAVE_BONUS_GOLD || 5;
        player.gold += priceBonus;
        player.goldEarned = (player.goldEarned || 0) + priceBonus;
        unit.caveMining.totalGoldEarned += priceBonus;
      }
      const totalGoldEarned = unit.caveMining.totalGoldEarned;
      exitPos = findCaveExitTile(state, unit.caveMining.x, unit.caveMining.y);
      unit.x = exitPos.x;
      unit.y = exitPos.y;
      unit.inCave = false;
      unit.caveMining = null;
      unit.movesLeft = 0;
      unit.hasMoved = true;
      unit.hasActed = true;
      exited = true;

      pushEvent(state, {
        type: 'gold',
        x: exitPos.x,
        y: exitPos.y,
        text: priceBonus > 0 ? `📈 +${roll + priceBonus}g!` : `⛏️ +${roll}g`,
      });
      addLog(
        state,
        priceBonus > 0
          ? `⛏️ ${player.name}'s ${unit.name} rolled ${roll}g and exited the Gold Cave — 📈 Gold prices are up! (+${priceBonus} bonus Gold, ${totalGoldEarned}g total!)`
          : `⛏️ ${player.name}'s ${unit.name} rolled ${roll}g (Turn ${turnsCompleted}/${totalTurns}) and exited the Gold Cave (${totalGoldEarned}g total)!`,
        'objective'
      );
      recomputeAllVisibility(state);
      return { ok: true, roll, priceBonus, totalGoldThisRoll: roll + priceBonus, exited, exitPos, turnsCompleted, totalTurns, totalGoldEarned };
    }

    const totalGoldEarned = unit.caveMining.totalGoldEarned;
    pushEvent(state, { type: 'gold', x: job.x, y: job.y, text: `⛏️ +${roll}g` });
    addLog(
      state,
      `⛏️ ${player.name}'s ${unit.name} mined +${roll} Gold in the cave (Turn ${turnsCompleted}/${totalTurns}, ${unit.caveMining.turnsLeft} left).`,
      'objective'
    );
    recomputeAllVisibility(state);
    return { ok: true, roll, priceBonus: 0, totalGoldThisRoll: roll, exited: false, exitPos: null, turnsCompleted, totalTurns, totalGoldEarned };
  }

  function recomputeVisibility(state, playerId) {
    const vis = {};
    const exp = state.explored[playerId] || (state.explored[playerId] = {});

    // Full-map visibility during Battle Setup capital placement OR when No Fog option is enabled
    if (state.setupPhase === 'placing_capitals' || state.noFog) {
      for (const key in state.tiles) {
        vis[key] = true;
        exp[key] = true;
      }
      state.visible[playerId] = vis;
    } else {
      const viewers = [];

      for (const u of state.units) {
        if (u.hp <= 0 || !areAllies(state, u.ownerId, playerId) || getUnitWorldId(u) !== 'overworld') continue;
        const stats = getUnitStats(state, u);
        const standing = getTile(state, u.x, u.y, 'overworld');
        const inDarklands = standing && standing.terrain === 'darklands';
        viewers.push({
          x: u.x,
          y: u.y,
          sight: inDarklands ? 1 : stats.sight,
          isUnit: true,
        });
      }

      for (const key in state.tiles) {
        const t = state.tiles[key];
        if (t.ownerId && areAllies(state, t.ownerId, playerId) && t.objective) {
          const obj = DATA.OBJECTIVES[t.objective];
          viewers.push({
            x: t.x,
            y: t.y,
            sight: obj.sightRadius || 2,
            isUnit: false,
          });
        }
        // Apollo Solar Flare reveals tiles directly
        if (t.revealedByFlare && t.flareOwnerId && areAllies(state, t.flareOwnerId, playerId)) {
          vis[key] = true;
          exp[key] = true;
        }
      }

      for (const v of viewers) {
        const r = v.sight;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const tx = v.x + dx;
            const ty = v.y + dy;
            const tk = tileKey(tx, ty);
            const tile = state.tiles[tk];
            if (!tile) continue;
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            // Darklands rule: ALWAYS fog — can only see 1 tile ahead into Darklands!
            if (tile.terrain === 'darklands' && dist > 1) continue;
            vis[tk] = true;
            exp[tk] = true;
          }
        }
      }

      state.visible[playerId] = vis;
    }

    // Recompute visibility for every Underworld cavern sub-map!
    if (state.underworlds) {
      for (const wid in state.underworlds) {
        const uw = state.underworlds[wid];
        if (!uw) continue;
        if (!uw.visible) uw.visible = {};
        if (!uw.explored) uw.explored = {};
        const uVis = {};
        const uExp = uw.explored[playerId] || (uw.explored[playerId] = {});

        if (state.setupPhase === 'placing_capitals' || state.noFog) {
          for (const key in uw.tiles) {
            uVis[key] = true;
            uExp[key] = true;
          }
        } else {
          for (const u of state.units) {
            if (u.hp <= 0 || !areAllies(state, u.ownerId, playerId) || getUnitWorldId(u) !== wid) continue;
            const stats = getUnitStats(state, u);
            const r = Math.max(2, stats.sight);
            for (let dy = -r; dy <= r; dy++) {
              for (let dx = -r; dx <= r; dx++) {
                const tk = tileKey(u.x + dx, u.y + dy);
                if (!uw.tiles[tk]) continue;
                uVis[tk] = true;
                uExp[tk] = true;
              }
            }
          }
          for (const key in uw.tiles) {
            const t = uw.tiles[key];
            if (t.revealedByFlare && t.flareOwnerId && areAllies(state, t.flareOwnerId, playerId)) {
              uVis[key] = true;
              uExp[key] = true;
            }
          }
        }
        uw.visible[playerId] = uVis;
      }
    }

    // Stratego auto-reveal: any enemy unit in the SAME world within 1 tile of a friendly unit or inside player's flare is revealed
    for (const enemy of state.units) {
      if (enemy.hp <= 0 || areAllies(state, enemy.ownerId, playerId)) continue;
      if (enemy.revealedTo[playerId]) continue;

      const eWorld = getUnitWorldId(enemy);
      const tile = getTile(state, enemy.x, enemy.y, eWorld);
      if (tile && tile.revealedByFlare > 0 && tile.flareOwnerId && areAllies(state, tile.flareOwnerId, playerId)) {
        enemy.revealedTo[playerId] = true;
        continue;
      }

      for (const ally of state.units) {
        if (ally.hp <= 0 || !areAllies(state, ally.ownerId, playerId)) continue;
        if (getUnitWorldId(ally) !== eWorld) continue;
        if (chebyshev(ally.x, ally.y, enemy.x, enemy.y) <= 1) {
          enemy.revealedTo[playerId] = true;
          break;
        }
      }
    }
  }

  function recomputeAllVisibility(state) {
    for (const p of state.players) {
      recomputeVisibility(state, p.id);
    }
  }

  function canAttackTarget(state, attacker, defender) {
    if (!attacker || !defender || attacker.hp <= 0 || defender.hp <= 0) return false;
    if (cannotAttackEachOther(state, attacker.ownerId, defender.ownerId)) return false;
    if (attacker.hasActed) return false;
    if (attacker.needsUnderwearChange) return false;
    // No water combat or attacking units locked underground in a Gold Cave!
    if (attacker.inShip || defender.inShip || attacker.inCave || defender.inCave) return false;
    // Must be on the same map layer (Overworld or the same Underworld Cavern!)
    const wid = getUnitWorldId(attacker);
    if (wid !== getUnitWorldId(defender)) return false;

    const vis = getWorldVisible(state, attacker.ownerId, wid);
    if (!vis[tileKey(defender.x, defender.y)]) return false;

    const stats = getUnitStats(state, attacker);
    const dist = chebyshev(attacker.x, attacker.y, defender.x, defender.y);
    return dist >= 1 && dist <= stats.range;
  }

  function previewCombat(state, attackerId, defenderId) {
    const attacker = getUnit(state, attackerId);
    const defender = getUnit(state, defenderId);
    if (!attacker || !defender || !canAttackTarget(state, attacker, defender)) return null;

    const wid = getUnitWorldId(attacker);
    const aStats = getUnitStats(state, attacker);
    const dStats = getUnitStats(state, defender);
    const aTile = getTile(state, attacker.x, attacker.y, wid);
    const dTile = getTile(state, defender.x, defender.y, wid);
    const aClass = DATA.CLASSES[attacker.classId];
    const dClass = DATA.CLASSES[defender.classId];
    const aPlayer = getPlayer(state, attacker.ownerId);
    const aFaction = DATA.FACTIONS[aPlayer.factionId];

    const terrainDef = getTerrainDefenseBonus(state, defender, dTile);
    const totalDef = dStats.defense + terrainDef;

    // Ambush check: striking from Forest, Darklands, or while hidden from defender
    const fromCover = aTile && DATA.TERRAINS[aTile.terrain].ambush;
    const isHiddenFromDefender = !attacker.revealedTo[defender.ownerId];
    const ambush = Boolean(fromCover || isHiddenFromDefender);
    const ambushMult = ambush ? (aStats.infiltration >= 3 || aFaction.traits.shadowDoctrine ? 1.35 : 1.2) : 1.0;

    // Siege bonus against Shieldwall or fortified objectives
    const siegeBonus = Boolean(
      aClass.siegeBonus && (defender.classId === 'shieldwall' || (dTile && dTile.objective))
    );
    const siegeMult = siegeBonus ? 1.4 : 1.0;

    // Supreme General charge bonus (Ares, Odin's Fury, Aquila Standard, Phantom Blade, Canyon Fury)
    const atkPower = getGeneralPower(attacker);
    const aresBonus = (atkPower && atkPower.chargeBonus) || 0;

    const dist = chebyshev(attacker.x, attacker.y, defender.x, defender.y);
    const isNormalBowAttack = !attacker.isGeneral && !attacker.isKing && !attacker.isGiant && attacker.classId !== 'siege' && (aClass.isRanged || dist > 1);
    const bowMult = isNormalBowAttack ? 0.8 : 1.0;

    // Polytopia-inspired clean deterministic damage formula
    const rawDamage = (aStats.attack * 2.2) - (totalDef * 0.72) + aresBonus;
    const damage = Math.max(2, Math.round(rawDamage * ambushMult * siegeMult * bowMult));

    // Counter-attack if defender survives and has range to strike back
    const canCounter = defender.hp > damage && dist <= dStats.range;
    let counterDamage = 0;
    if (canCounter) {
      const aTerrainDef = getTerrainDefenseBonus(state, attacker, aTile);
      const aTotalDef = aStats.defense + aTerrainDef;
      const isNormalBowCounter = !defender.isGeneral && !defender.isKing && !defender.isGiant && defender.classId !== 'siege' && (dClass.isRanged || dist > 1);
      const counterBowMult = isNormalBowCounter ? 0.8 : 1.0;
      const rawCounter = ((dStats.attack * 1.7) - (aTotalDef * 0.65)) * 0.75;
      counterDamage = Math.max(1, Math.round(rawCounter * counterBowMult));
    }

    return {
      damage,
      counterDamage,
      canCounter,
      ambush,
      siegeBonus,
      aresBonus,
      terrainDef,
      capitalDef: Boolean(dTile && dTile.objective === 'capital'),
      killsDefender: defender.hp <= damage,
      killsAttacker: canCounter && attacker.hp <= counterDamage,
      defenderHidden: !defender.revealedTo[attacker.ownerId],
    };
  }

  function recordGeneralDeath(state, generalUnit, killerInfo) {
    if (!state || !generalUnit || !generalUnit.isGeneral) return null;
    const owner = getPlayer(state, generalUnit.ownerId);
    if (!owner) return null;
    owner.generalFallen = true;
    const cd = DATA.GENERAL_RESPAWN_COOLDOWN || 2;
    owner.generalCooldown = cd;
    if (!state.pendingGeneralDeaths) state.pendingGeneralDeaths = [];
    if (typeof state.generalDeathSeq !== 'number') state.generalDeathSeq = 0;

    const info = killerInfo || {};
    const ev = {
      id: `gend_${++state.generalDeathSeq}`,
      generalUnitId: generalUnit.id,
      generalName: generalUnit.name,
      ownerId: owner.id,
      ownerName: owner.name,
      ownerFactionId: owner.factionId,
      killerPlayerId: info.killerPlayerId || null,
      killerName: info.killerName || null,
      killerFactionId: info.killerFactionId || null,
      killerUnitName: info.killerUnitName || null,
      cause: info.cause || 'fell in battle',
      x: generalUnit.x,
      y: generalUnit.y,
      turn: state.turn,
      respawnCooldown: cd,
    };
    state.pendingGeneralDeaths.push(ev);
    pushEvent(state, { type: 'attack', fromX: ev.x, fromY: ev.y, toX: ev.x, toY: ev.y, text: '💀 GENERAL FALLEN!' });
    addLog(state, `💀👑 THE GENERAL IS DEAD! ${owner.name}'s Supreme General "${generalUnit.name}" ${ev.cause}! (Can commission a new General in ${cd} turns.)`, 'victory');
    return ev;
  }

  function consumeGeneralDeath(state, deathId) {
    if (!state || !state.pendingGeneralDeaths) return false;
    const idx = state.pendingGeneralDeaths.findIndex((e) => e.id === deathId);
    if (idx === -1) return false;
    state.pendingGeneralDeaths.splice(idx, 1);
    return true;
  }

  function attackUnit(state, attackerId, defenderId, opts) {
    const attacker = getUnit(state, attackerId);
    const defender = getUnit(state, defenderId);
    if (attacker && attacker.autonomous && !(opts && opts.allowAutonomous)) {
      return { ok: false, error: 'Guardian Giants attack automatically — you cannot control them directly' };
    }
    const preview = previewCombat(state, attackerId, defenderId);
    if (!preview) return { ok: false, error: 'Cannot attack target' };
    if (attacker.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const wid = getUnitWorldId(attacker);
    const aPlayer = getPlayer(state, attacker.ownerId);
    const dPlayer = getPlayer(state, defender.ownerId);
    const fromX = attacker.x;
    const fromY = attacker.y;
    const toX = defender.x;
    const toY = defender.y;
    const attackerBeforeHp = attacker.hp;
    const defenderBeforeHp = defender.hp;
    const defenderWasHidden = !defender.revealedTo[attacker.ownerId];
    const attackerWasHidden = !attacker.revealedTo[defender.ownerId];
    const battleTile = getTile(state, toX, toY, wid);
    const battleTerrain = battleTile ? battleTile.terrain : 'plains';

    // Combat reveals both units to each other (Stratego clash!)
    attacker.revealedTo[defender.ownerId] = true;
    defender.revealedTo[attacker.ownerId] = true;

    defender.hp = Math.max(0, defender.hp - preview.damage);
    attacker.hasActed = true;
    attacker.movesLeft = 0;

    pushEvent(state, {
      type: 'attack',
      worldId: wid,
      fromX,
      fromY,
      toX,
      toY,
      damage: preview.damage,
      ambush: preview.ambush,
    });

    const tags = [];
    if (preview.ambush) tags.push('AMBUSH!');
    if (preview.siegeBonus) tags.push('SIEGE!');
    if (preview.aresBonus) tags.push('ARES RAGE!');
    const tagStr = tags.length ? ` [${tags.join(' ')}]` : '';

    let advanced = false;
    let capitalCapture = null;
    let villageCapture = null;
    let goldBounty = 0;
    let nativeRecruit = null;
    const kingEvents = [];
    const generalDeaths = [];
    const spawnedGiants = [];
    if (defender.hp <= 0) {
      const sg = recordFactionVictory(state, aPlayer);
      if (sg.length) spawnedGiants.push(...sg);
      addLog(
        state,
        `${attacker.name} ${defender.isKing ? 'captured' : 'destroyed'} ${dPlayer.name}'s ${defender.name} for ${preview.damage} dmg!${tagStr}`,
        'combat'
      );
      if (defender.isGeneral) {
        const gd = recordGeneralDeath(state, defender, {
          killerPlayerId: aPlayer.id,
          killerName: aPlayer.name,
          killerFactionId: aPlayer.factionId,
          killerUnitName: attacker.name,
          cause: `was slain by ${aPlayer.name}'s ${attacker.name}`,
        });
        if (gd) generalDeaths.push(gd);
      }
      if (defender.isKing) {
        const ke = jailKing(state, defender, aPlayer);
        if (ke) kingEvents.push(ke);
      }

      // Melee winner advances onto conquered tile (autonomous patrolling Giants stay anchored near their post unless close)
      if (chebyshev(fromX, fromY, toX, toY) === 1) {
        const dTile = getTile(state, toX, toY, wid);
        if (dTile && DATA.TERRAINS[dTile.terrain] && DATA.TERRAINS[dTile.terrain].passable) {
          attacker.x = toX;
          attacker.y = toY;
          aPlayer.tilesMoved = (aPlayer.tilesMoved || 0) + 1;
          advanced = true;
          const capRes = captureObjectiveIfPresent(state, attacker);
          if (capRes && capRes.capitalCapture) capitalCapture = capRes.capitalCapture;
          if (capRes && capRes.villageCapture) villageCapture = capRes.villageCapture;
          if (capRes && capRes.goldBounty) goldBounty = capRes.goldBounty;
          if (capRes && capRes.nativeRecruit) nativeRecruit = capRes.nativeRecruit;
          if (capRes && capRes.kingEvents && capRes.kingEvents.length) kingEvents.push(...capRes.kingEvents);
        }
      }
    } else {
      addLog(
        state,
        `${attacker.name} struck ${defender.name} for ${preview.damage} dmg${tagStr}${preview.canCounter ? ` (counter: -${preview.counterDamage})` : ''}.`,
        'combat'
      );
      if (preview.canCounter) {
        attacker.hp = Math.max(0, attacker.hp - preview.counterDamage);
        pushEvent(state, {
          type: 'counter',
          worldId: wid,
          fromX: toX,
          fromY: toY,
          toX: fromX,
          toY: fromY,
          damage: preview.counterDamage,
        });
        if (attacker.hp <= 0) {
          const sgCounter = recordFactionVictory(state, dPlayer);
          if (sgCounter.length) spawnedGiants.push(...sgCounter);
          addLog(state, `${defender.name}'s counter-attack ${attacker.isKing ? 'captured' : 'defeated'} ${attacker.name}!`, 'combat');
          if (attacker.isGeneral) {
            const gd = recordGeneralDeath(state, attacker, {
              killerPlayerId: dPlayer.id,
              killerName: dPlayer.name,
              killerFactionId: dPlayer.factionId,
              killerUnitName: defender.name,
              cause: `fell to a counter-attack by ${dPlayer.name}'s ${defender.name}`,
            });
            if (gd) generalDeaths.push(gd);
          }
          if (attacker.isKing) {
            const ke = jailKing(state, attacker, dPlayer);
            if (ke) kingEvents.push(ke);
          }
        }
      }
    }

    const battleReport = {
      type: 'attack',
      actorPlayerId: aPlayer.id,
      actorName: aPlayer.name,
      factionId: aPlayer.factionId,
      unitId: attacker.id,
      unitName: attacker.name,
      classId: attacker.classId,
      isGeneral: Boolean(attacker.isGeneral),
      isKing: Boolean(attacker.isKing),
      revealsActor: true,
      fromX,
      fromY,
      toX,
      toY,
      terrain: battleTerrain,
      defenderId: defender.id,
      defenderName: defender.name,
      defenderClassId: defender.classId,
      defenderIsGeneral: Boolean(defender.isGeneral),
      defenderIsKing: Boolean(defender.isKing),
      defenderOwnerId: dPlayer.id,
      defenderOwnerName: dPlayer.name,
      defenderFactionId: dPlayer.factionId,
      defenderWasHidden,
      attackerWasHidden,
      damage: preview.damage,
      counterDamage: preview.canCounter ? preview.counterDamage : 0,
      attackerBeforeHp,
      attackerAfterHp: attacker.hp,
      attackerMaxHp: attacker.maxHp,
      defenderBeforeHp,
      defenderAfterHp: defender.hp,
      defenderMaxHp: defender.maxHp,
      killsDefender: defender.hp <= 0,
      killsAttacker: attacker.hp <= 0,
      ambush: preview.ambush,
      siegeBonus: preview.siegeBonus,
      aresBonus: preview.aresBonus,
      advanced,
    };

    pushHistory(state, battleReport);

    recomputeAllVisibility(state);
    checkWinCondition(state);
    return { ok: true, preview, battleReport, capitalCapture, villageCapture, kingEvents, generalDeaths, spawnedGiants, goldBounty, nativeRecruit };
  }

  function spyAction(state, unitId) {
    const unit = getUnit(state, unitId);
    if (!unit || unit.hasActed || unit.inShip || unit.inCave || unit.autonomous) return { ok: false, error: 'Cannot spy right now' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const wid = getUnitWorldId(unit);
    const stats = getUnitStats(state, unit);
    const radius = 1 + stats.infiltration;
    let revealedCount = 0;

    for (const enemy of state.units) {
      if (enemy.hp <= 0 || enemy.ownerId === unit.ownerId || getUnitWorldId(enemy) !== wid) continue;
      if (chebyshev(unit.x, unit.y, enemy.x, enemy.y) <= radius) {
        if (!enemy.revealedTo[unit.ownerId]) {
          enemy.revealedTo[unit.ownerId] = true;
          revealedCount++;
          pushEvent(state, { type: 'spy', worldId: wid, x: enemy.x, y: enemy.y, text: 'REVEALED!' });
        }
      }
    }

    // Spy also peeks fog within radius (respecting Darklands 1-tile cap)
    const exp = getWorldExplored(state, unit.ownerId, wid);
    const vis = getWorldVisible(state, unit.ownerId, wid);
    const worldTiles = getWorldTiles(state, wid);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const tk = tileKey(unit.x + dx, unit.y + dy);
        const t = worldTiles[tk];
        if (!t) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (t.terrain === 'darklands' && d > 1) continue;
        vis[tk] = true;
        exp[tk] = true;
      }
    }

    unit.hasActed = true;
    addLog(
      state,
      `${unit.name} ran Spy Recon (radius ${radius}): ${revealedCount > 0 ? `unmasked ${revealedCount} hidden enemy platoon${revealedCount > 1 ? 's' : ''}!` : 'scanned surrounding fog.'}`,
      'spy'
    );
    return { ok: true, revealedCount, radius };
  }

  function getSabotageTargets(state, unit) {
    if (!unit || unit.hp <= 0 || unit.hasActed || unit.inShip || unit.inCave || unit.autonomous) return [];
    const stats = getUnitStats(state, unit);
    if (stats.infiltration < 1) return [];
    const wid = getUnitWorldId(unit);
    const range = 1 + Math.floor(stats.infiltration / 2);
    const vis = getWorldVisible(state, unit.ownerId, wid);
    return state.units.filter(
      (e) =>
        e.hp > 0 &&
        !cannotAttackEachOther(state, e.ownerId, unit.ownerId) &&
        !e.inShip &&
        !e.inCave &&
        getUnitWorldId(e) === wid &&
        vis[tileKey(e.x, e.y)] &&
        chebyshev(unit.x, unit.y, e.x, e.y) <= range
    );
  }

  function sabotageAction(state, unitId, targetId) {
    const unit = getUnit(state, unitId);
    const target = getUnit(state, targetId);
    if (!unit || !target) return { ok: false, error: 'Invalid target' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const valid = getSabotageTargets(state, unit).some((t) => t.id === targetId);
    if (!valid) return { ok: false, error: 'Target out of sabotage range' };

    target.sabotagedTurns = 2;
    target.revealedTo[unit.ownerId] = true;
    unit.hasActed = true;

    const sPlayer = getPlayer(state, unit.ownerId);
    pushEvent(state, { type: 'sabotage', worldId: getUnitWorldId(unit), x: target.x, y: target.y, text: 'SABOTAGED!' });
    pushHistory(state, {
      type: 'sabotage',
      actorPlayerId: sPlayer.id,
      actorName: sPlayer.name,
      factionId: sPlayer.factionId,
      unitId: unit.id,
      unitName: unit.name,
      fromX: unit.x,
      fromY: unit.y,
      toX: target.x,
      toY: target.y,
      targetId: target.id,
      targetName: target.name,
      targetOwnerId: target.ownerId,
    });
    addLog(state, `${unit.name} sabotaged ${target.name} (-2 DEF, -1 SPD for 2 turns)!`, 'spy');
    return { ok: true };
  }

  function getHealTargets(state, unit) {
    if (!unit || unit.hp <= 0 || unit.hasActed || unit.inShip || unit.inCave || unit.autonomous) return [];
    const cls = DATA.CLASSES[unit.classId];
    if (!cls.canHeal) return [];
    const wid = getUnitWorldId(unit);
    return state.units.filter(
      (a) =>
        a.hp > 0 &&
        !a.inCave &&
        getUnitWorldId(a) === wid &&
        areAllies(state, a.ownerId, unit.ownerId) &&
        a.id !== unit.id &&
        chebyshev(unit.x, unit.y, a.x, a.y) <= 1 &&
        (a.hp < a.maxHp || a.sabotagedTurns > 0)
    );
  }

  function healAction(state, unitId, targetId) {
    const unit = getUnit(state, unitId);
    const target = getUnit(state, targetId);
    if (!unit || !target) return { ok: false, error: 'Invalid target' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };
    if (!getHealTargets(state, unit).some((t) => t.id === targetId)) {
      return { ok: false, error: 'Target cannot be healed' };
    }

    const beforeHp = target.hp;
    const healed = Math.min(6, target.maxHp - target.hp);
    target.hp += healed;
    const cured = target.sabotagedTurns > 0;
    target.sabotagedTurns = 0;
    unit.hasActed = true;

    const hPlayer = getPlayer(state, unit.ownerId);
    pushEvent(state, { type: 'heal', worldId: getUnitWorldId(unit), x: target.x, y: target.y, text: `+${healed} HP` });
    pushHistory(state, {
      type: 'heal',
      actorPlayerId: hPlayer.id,
      actorName: hPlayer.name,
      factionId: hPlayer.factionId,
      unitId: unit.id,
      unitName: unit.name,
      fromX: unit.x,
      fromY: unit.y,
      toX: target.x,
      toY: target.y,
      targetId: target.id,
      targetName: target.name,
      healed,
      beforeHp,
      afterHp: target.hp,
    });
    addLog(
      state,
      `${unit.name} tended ${target.name} (+${healed} HP${cured ? ', Sabotage cleared' : ''}).`,
      'heal'
    );
    return { ok: true, healed };
  }

  function canUseGodPower(state, unit) {
    if (!unit || unit.hp <= 0 || unit.hasActed || unit.inShip || unit.inCave || !unit.isGeneral) return false;
    const power = getGeneralPower(unit);
    if (!power || !power.active) return false;
    return (unit.abilityCooldown || 0) <= 0;
  }

  function useGodPower(state, unitId, targetX, targetY) {
    const unit = getUnit(state, unitId);
    if (!canUseGodPower(state, unit)) return { ok: false, error: 'General Power unavailable' };
    if (unit.ownerId !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const wid = getUnitWorldId(unit);
    const power = getGeneralPower(unit);
    const powerLabel = power.activeName || power.name;
    const dist = chebyshev(unit.x, unit.y, targetX, targetY);
    if (dist > 3) return { ok: false, error: 'Target must be within 3 tiles' };

    const gPlayer = getPlayer(state, unit.ownerId);
    if (power.active === 'thunderbolt') {
      const target = getUnitAt(state, targetX, targetY, wid);
      if (!target || cannotAttackEachOther(state, target.ownerId, unit.ownerId) || target.inShip || target.inCave) {
        return { ok: false, error: 'Select a visible enemy platoon on land' };
      }
      const vis = getWorldVisible(state, unit.ownerId, wid);
      if (!vis[tileKey(targetX, targetY)]) return { ok: false, error: 'Target is not visible' };

      const beforeHp = target.hp;
      const dmg = power.activeDamage || 8;
      target.hp = Math.max(0, target.hp - dmg);
      target.revealedTo[unit.ownerId] = true;
      unit.revealedTo[target.ownerId] = true;
      unit.hasActed = true;
      unit.abilityCooldown = power.cooldown || 3;

      pushEvent(state, { type: 'lightning', worldId: wid, x: targetX, y: targetY, damage: dmg, text: `${power.icon} -${dmg}` });
      pushHistory(state, {
        type: 'god_power',
        power: 'thunderbolt',
        powerName: powerLabel,
        actorPlayerId: gPlayer.id,
        actorName: gPlayer.name,
        factionId: gPlayer.factionId,
        unitId: unit.id,
        unitName: unit.name,
        revealsActor: true,
        fromX: unit.x,
        fromY: unit.y,
        toX: targetX,
        toY: targetY,
        defenderId: target.id,
        defenderName: target.name,
        defenderOwnerId: target.ownerId,
        damage: dmg,
        defenderBeforeHp: beforeHp,
        defenderAfterHp: target.hp,
      });
      addLog(state, `${power.icon} ${unit.name} unleashed ${powerLabel} on ${target.name} for ${dmg} piercing damage!`, 'god');

      const kingEvents = [];
      const generalDeaths = [];
      let spawnedGiants = [];
      if (target.hp <= 0) {
        const aPlayer = getPlayer(state, unit.ownerId);
        spawnedGiants = recordFactionVictory(state, aPlayer);
        if (target.isGeneral) {
          const gd = recordGeneralDeath(state, target, {
            killerPlayerId: aPlayer.id,
            killerName: aPlayer.name,
            killerFactionId: aPlayer.factionId,
            killerUnitName: unit.name,
            cause: `was struck down by ${aPlayer.name}'s ${powerLabel}`,
          });
          if (gd) generalDeaths.push(gd);
        }
        if (target.isKing) {
          const ke = jailKing(state, target, aPlayer);
          if (ke) kingEvents.push(ke);
        }
        addLog(state, `${target.name} was ${target.isKing ? 'captured' : 'obliterated'} by ${powerLabel}!`, 'combat');
      }
      recomputeAllVisibility(state);
      checkWinCondition(state);
      return { ok: true, power: 'thunderbolt', powerName: powerLabel, damage: dmg, kingEvents, generalDeaths, spawnedGiants };
    }

    if (power.active === 'solar_flare') {
      let unmasked = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const t = getTile(state, targetX + dx, targetY + dy, wid);
          if (!t) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          // Reveal power peeks up to 2 tiles into Darklands!
          if (t.terrain === 'darklands' && d > 2) continue;
          t.revealedByFlare = 2;
          t.flareOwnerId = unit.ownerId;
        }
      }
      for (const e of state.units) {
        if (e.hp > 0 && !areAllies(state, e.ownerId, unit.ownerId) && getUnitWorldId(e) === wid && chebyshev(targetX, targetY, e.x, e.y) <= 3) {
          if (!e.revealedTo[unit.ownerId]) {
            e.revealedTo[unit.ownerId] = true;
            unmasked++;
          }
        }
      }
      unit.hasActed = true;
      unit.abilityCooldown = power.cooldown || 3;
      pushEvent(state, { type: 'flare', worldId: wid, x: targetX, y: targetY, text: `${power.icon} ${powerLabel.toUpperCase()}` });
      pushHistory(state, {
        type: 'god_power',
        power: 'solar_flare',
        powerName: powerLabel,
        actorPlayerId: gPlayer.id,
        actorName: gPlayer.name,
        factionId: gPlayer.factionId,
        unitId: unit.id,
        unitName: unit.name,
        fromX: unit.x,
        fromY: unit.y,
        toX: targetX,
        toY: targetY,
        unmasked,
      });
      addLog(state, `${power.icon} ${unit.name} cast ${powerLabel} (unmasked ${unmasked} hidden enemy platoon${unmasked === 1 ? '' : 's'})!`, 'god');
      recomputeVisibility(state, unit.ownerId);
      return { ok: true, power: 'solar_flare', powerName: powerLabel, unmasked };
    }

    return { ok: false, error: 'Unknown god power' };
  }

  function isPassableLandSpawn(state, tx, ty) {
    const tile = getTile(state, tx, ty, 'overworld');
    if (!tile || !DATA.TERRAINS[tile.terrain] || !DATA.TERRAINS[tile.terrain].passable) return false;
    if (tile.terrain === 'ocean' || tile.terrain === 'volcano') return false;
    if (getUnitAt(state, tx, ty, 'overworld')) return false;
    return true;
  }

  function findClosestSpawnTilesAround(state, anchorX, anchorY, maxCount, excludeSet) {
    const out = [];
    const seen = excludeSet || new Set();
    if (typeof anchorX !== 'number' || typeof anchorY !== 'number') return out;

    const tryAdd = (tx, ty) => {
      if (out.length >= maxCount) return;
      const k = tileKey(tx, ty);
      if (seen.has(k)) return;
      if (!isPassableLandSpawn(state, tx, ty)) return;
      seen.add(k);
      out.push({ x: tx, y: ty });
    };

    // 1. Center tile of chosen settlement first
    tryAdd(anchorX, anchorY);
    if (out.length >= maxCount) return out;

    // 2. Expand outward ring by ring as far as needed, sorted by Euclidean distance
    const maxRadius = Math.max(state.width || 40, state.height || 40);
    for (let rad = 1; rad <= maxRadius && out.length < maxCount; rad++) {
      const ring = [];
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          ring.push({ x: anchorX + dx, y: anchorY + dy, d2: dx * dx + dy * dy });
        }
      }
      ring.sort((a, b) => a.d2 - b.d2);
      for (const cell of ring) {
        tryAdd(cell.x, cell.y);
        if (out.length >= maxCount) break;
      }
    }
    return out;
  }

  function getBatchSpawnTiles(state, playerId, anchorX, anchorY, maxCount) {
    return findClosestSpawnTilesAround(state, anchorX, anchorY, maxCount);
  }

  function getEnlistSpawnTiles(state, playerId) {
    const owned = getPlayerOwnedObjectives(state, playerId).filter(
      (t) => DATA.OBJECTIVES[t.objective] && DATA.OBJECTIVES[t.objective].canEnlist
    );
    const valid = [];
    const seen = new Set();

    for (const base of owned) {
      const siteName = base.siteName || DATA.OBJECTIVES[base.objective].name;
      const baseKey = tileKey(base.x, base.y);
      const found = findClosestSpawnTilesAround(state, base.x, base.y, 1, seen);
      if (found.length) {
        valid.push({
          x: found[0].x,
          y: found[0].y,
          source: base.objective,
          siteName,
          baseKey,
        });
      }
    }
    return valid;
  }

  function countPlayerForges(state, playerId) {
    return getPlayerOwnedObjectives(state, playerId).filter((t) => t.objective === 'forge').length;
  }

  function createUnitObject(state, player, opts) {
    const cls = DATA.CLASSES[opts.classId];
    const faction = DATA.FACTIONS[player.factionId];
    const forges = countPlayerForges(state, player.id);
    const resolvedGenPower = cls.isGeneral ? resolveGeneralPowerId(player.factionId, opts) : null;

    const unit = {
      id: `u_${++state.unitSeq}`,
      ownerId: player.id,
      classId: opts.classId,
      name: (opts.name || '').trim() || `${faction.platoonNames[state.unitSeq % faction.platoonNames.length]}`,
      x: opts.x,
      y: opts.y,
      worldId: opts.worldId || 'overworld',
      hp: cls.maxHp,
      maxHp: cls.maxHp,
      isGeneral: Boolean(cls.isGeneral),
      isKing: Boolean(cls.isKing),
      isGiant: Boolean(cls.isGiant),
      autonomous: Boolean(cls.autonomous),
      alwaysRevealed: Boolean(cls.isGiant),
      assignedSiteKey: opts.assignedSiteKey || null,
      assignedSiteName: opts.assignedSiteName || null,
      assignedPos: opts.assignedPos || null,
      jailedByPlayerId: null,
      jailedAtKey: null,
      jailedCapitalName: null,
      // All factions' regular platoons use standard Officer specializations; Supreme General powers are General-only!
      officerBuff: !cls.isGeneral && !cls.isKing && !cls.isGiant ? (opts.officerBuff || 'attack') : null,
      commandBuff: cls.isGeneral ? (opts.commandBuff || null) : null,
      generalPowerId: resolvedGenPower,
      godId: cls.isGeneral && player.factionId === 'greeks' ? resolvedGenPower : null,
      forgeBonus: cls.isKing || cls.isGiant ? 0 : forges,
      supernaturalBuffs: [],
      zeusPower: null,
      krakenPower: null,
      hadesPower: null,
      caveEmerging: null,
      caveRetryPending: null,
      inShip: false,
      movesLeft: 0,
      hasMoved: false,
      hasActed: true, // Newly enlisted units are ready next turn (unless starting unit!)
      sabotagedTurns: 0,
      abilityCooldown: 0,
      trialCooldown: 0,
      revealedTo: { [player.id]: true },
    };

    if (opts.readyImmediately) {
      const stats = getUnitStats(state, unit);
      unit.movesLeft = stats.speed;
      unit.hasMoved = false;
      unit.hasActed = false;
    }

    return unit;
  }

  function enlistPlatoon(state, playerId, opts) {
    const player = getPlayer(state, playerId);
    if (!player) return { ok: false, error: 'Player not found' };
    if (player.id !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };

    const cls = DATA.CLASSES[opts.classId];
    if (!cls || cls.isGeneral || cls.isKing || cls.isGiant) return { ok: false, error: 'Invalid platoon class' };
    if (cls.factionOnly && cls.factionOnly !== player.factionId) {
      return { ok: false, error: `Only ${DATA.FACTIONS[cls.factionOnly].name} can enlist ${cls.name}` };
    }
    if (player.gold < cls.cost) return { ok: false, error: `Need ${cls.cost} Gold` };

    const spawns = getEnlistSpawnTiles(state, playerId);
    if (spawns.length === 0) return { ok: false, error: 'No open Capital or Village spawn tile available' };

    const chosen =
      (opts.x !== undefined && opts.y !== undefined ? spawns.find((s) => s.x === opts.x && s.y === opts.y) : null) ||
      (player.lastDeploySiteKey ? spawns.find((s) => s.baseKey === player.lastDeploySiteKey) : null) ||
      spawns[0];
    player.lastDeploySiteKey = chosen.baseKey;
    player.gold -= cls.cost;
    player.platoonsBuilt = (player.platoonsBuilt || 0) + 1;

    const unit = createUnitObject(state, player, {
      classId: opts.classId,
      name: opts.name,
      x: chosen.x,
      y: chosen.y,
      officerBuff: opts.officerBuff,
      readyImmediately: false,
    });
    state.units.push(unit);
    recomputeAllVisibility(state);

    const specLabel = `Led by ${DATA.OFFICER_BUFFS[unit.officerBuff].name}`;
    addLog(state, `${player.name} enlisted "${unit.name}" (${cls.name}, ${specLabel}).`, 'enlist');
    pushEvent(state, { type: 'enlist', x: unit.x, y: unit.y, text: 'ENLISTED!' });
    pushHistory(state, {
      type: 'enlist',
      actorPlayerId: player.id,
      actorName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      classId: unit.classId,
      x: unit.x,
      y: unit.y,
      isGeneral: false,
    });
    return { ok: true, unit };
  }

  function canCraftGeneral(state, playerId) {
    const player = getPlayer(state, playerId);
    if (!player) return false;
    if (getPlayerGeneral(state, playerId)) return false;
    if ((player.generalCooldown || 0) > 0) return false;
    if ((player.platoonsBuilt || 0) < DATA.GENERAL_UNLOCK_PLATOONS) return false;
    if (player.gold < DATA.GENERAL_COST) return false;
    return getEnlistSpawnTiles(state, playerId).length > 0;
  }

  function craftGeneral(state, playerId, opts) {
    const player = getPlayer(state, playerId);
    if (!player) return { ok: false, error: 'Player not found' };
    if (player.id !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };
    if (getPlayerGeneral(state, playerId)) return { ok: false, error: 'You already have an active Supreme General' };
    if ((player.generalCooldown || 0) > 0) {
      return {
        ok: false,
        error: `Your General fell — you can commission a new General in ${player.generalCooldown} turn${player.generalCooldown > 1 ? 's' : ''}`,
      };
    }
    if ((player.platoonsBuilt || 0) < DATA.GENERAL_UNLOCK_PLATOONS) {
      return { ok: false, error: `Enlist at least ${DATA.GENERAL_UNLOCK_PLATOONS} platoons first` };
    }
    if (player.gold < DATA.GENERAL_COST) return { ok: false, error: `Need ${DATA.GENERAL_COST} Gold` };

    const spawns = getEnlistSpawnTiles(state, playerId);
    if (spawns.length === 0) return { ok: false, error: 'No open Capital or Village tile to deploy General' };

    const chosen =
      (opts.x !== undefined && opts.y !== undefined ? spawns.find((s) => s.x === opts.x && s.y === opts.y) : null) ||
      (player.lastDeploySiteKey ? spawns.find((s) => s.baseKey === player.lastDeploySiteKey) : null) ||
      spawns[0];
    player.lastDeploySiteKey = chosen.baseKey;
    player.gold -= DATA.GENERAL_COST;
    player.generalCrafted = true;
    player.generalFallen = false;
    player.generalCooldown = 0;
    const genNum = player.generalsCraftedCount || 0;
    player.generalsCraftedCount = genNum + 1;

    const faction = DATA.FACTIONS[player.factionId];
    const defaultGenName = faction.generalNames[genNum % faction.generalNames.length] || faction.generalNames[0];
    const unit = createUnitObject(state, player, {
      classId: 'general',
      name: (opts.name || '').trim() || defaultGenName,
      x: chosen.x,
      y: chosen.y,
      commandBuff: opts.commandBuff,
      generalPowerId: opts.generalPowerId || opts.godId,
      godId: opts.godId,
      readyImmediately: true,
    });
    state.units.push(unit);
    recomputeAllVisibility(state);

    const gp = getGeneralPower(unit);
    const specLabel = gp
      ? `${gp.icon} ${gp.name} (${gp.title})`
      : `Army Command: ${DATA.OFFICER_BUFFS[unit.commandBuff].desc}`;
    addLog(state, `👑 ${player.name} crafted Supreme General "${unit.name}" (${specLabel})!`, 'victory');
    pushEvent(state, { type: 'general', x: unit.x, y: unit.y, text: '👑 GENERAL DEPLOYED!' });
    pushHistory(state, {
      type: 'general',
      actorPlayerId: player.id,
      actorName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      classId: 'general',
      x: unit.x,
      y: unit.y,
      isGeneral: true,
    });
    return { ok: true, unit };
  }

  function processVolcanoEruptions(state) {
    const eruptions = [];
    const radius = DATA.VOLCANO_BLAST_RADIUS || 2;
    const innerDmg = DATA.VOLCANO_DAMAGE_INNER || 18;
    const outerDmg = DATA.VOLCANO_DAMAGE_OUTER || 11;
    for (const key in state.tiles) {
      const tile = state.tiles[key];
      if (tile.terrain !== 'volcano') continue;
      if (nextRng(state) < DATA.VOLCANO_ERUPTION_CHANCE) {
        const victims = [];
        for (const u of state.units) {
          if (u.hp <= 0 || u.jailedByPlayerId || isUnitInAnyCave(u)) continue;
          const dist = chebyshev(tile.x, tile.y, u.x, u.y);
          if (dist <= radius) {
            const beforeHp = u.hp;
            const dmg = dist === 1 ? innerDmg : outerDmg;
            u.hp = Math.max(0, u.hp - dmg);
            const killed = u.hp <= 0;
            victims.push({ unitId: u.id, ownerId: u.ownerId, name: u.name, x: u.x, y: u.y, damage: dmg, beforeHp, afterHp: u.hp, killed });
            pushEvent(state, {
              type: 'lava_hit',
              x: u.x,
              y: u.y,
              damage: dmg,
              text: killed ? `💀 -${dmg} LAVA!` : `🔥 -${dmg} LAVA`,
            });
            if (killed && u.isGeneral) {
              recordGeneralDeath(state, u, { cause: 'was incinerated in a volcanic eruption' });
            }
          }
        }
        const killedCount = victims.filter((v) => v.killed).length;
        eruptions.push({ x: tile.x, y: tile.y, victims });
        pushEvent(state, { type: 'volcano', x: tile.x, y: tile.y, text: '🌋 ERUPTION!' });
        pushHistory(state, {
          type: 'volcano',
          x: tile.x,
          y: tile.y,
          victims,
        });
        const casualtyMsg = victims.length > 0
          ? `${victims.length} platoon${victims.length > 1 ? 's' : ''} scorched by lava${killedCount > 0 ? ` (${killedCount} incinerated!)` : '!'}`
          : 'Molten lava rained onto empty ground.';
        addLog(
          state,
          `🌋 A Volcano at (${tile.x}, ${tile.y}) ERUPTED violently! ${casualtyMsg}`,
          'volcano'
        );
      }
    }
    return eruptions;
  }

  function checkTerrainEncounters(state, playerId) {
    const player = getPlayer(state, playerId);
    if (!player || player.eliminated) return null;
    if (!state.pendingEncounters) state.pendingEncounters = [];
    if (typeof state.encounterSeq !== 'number') state.encounterSeq = 0;

    // Evaluate living units standing on Darklands (25%), Forest (10%), or Mountain (10%)
    // Cap to at most 1 random neutral encounter per player turn so it stays fun and punchy!
    for (const u of state.units) {
      if (u.hp <= 0 || u.ownerId !== playerId || u.inShip || u.isGiant || isUnitInAnyCave(u)) continue;
      const tile = getTile(state, u.x, u.y);
      if (!tile) continue;
      const cfg = DATA.ENCOUNTERS[tile.terrain];
      if (!cfg) continue;

      if (nextRng(state) < cfg.chance) {
        const enc = {
          id: `enc_${++state.encounterSeq}`,
          playerId: player.id,
          playerName: player.name,
          factionId: player.factionId,
          unitId: u.id,
          unitName: u.name,
          classId: u.classId,
          x: u.x,
          y: u.y,
          terrain: tile.terrain,
          enemyId: cfg.id,
          enemyName: cfg.name,
          rollNeeded: cfg.rollNeeded,
          flavor: cfg.flavor,
        };
        state.pendingEncounters.push(enc);

        // Bots resolve encounters automatically using the exact same D20 rule
        if (player.isBot) {
          resolveEncounter(state, enc.id);
        }
        return enc;
      }
    }
    return null;
  }

  function resolveEncounter(state, encounterId, forcedRoll) {
    if (!state.pendingEncounters) return { ok: false, error: 'No pending encounters' };
    const idx = state.pendingEncounters.findIndex((e) => e.id === encounterId);
    if (idx === -1) return { ok: false, error: 'Encounter not found' };

    const enc = state.pendingEncounters.splice(idx, 1)[0];
    const cfg = DATA.ENCOUNTERS[enc.terrain];
    const player = getPlayer(state, enc.playerId);
    const unit = getUnit(state, enc.unitId);

    const roll = forcedRoll !== undefined
      ? Math.max(1, Math.min(20, Math.round(forcedRoll)))
      : (Math.floor(nextRng(state) * 20) + 1);

    const won = roll >= cfg.rollNeeded;
    const critWin = roll === 20;
    const critFail = roll === 1;

    let rewardGold = 0;
    let healAmount = 0;
    let damage = 0;
    let unitKilled = false;

    let spawnedGiants = [];
    if (won) {
      rewardGold = critWin ? cfg.critGold : cfg.rewardGold;
      if (player) {
        player.gold += rewardGold;
        player.goldEarned = (player.goldEarned || 0) + rewardGold;
        spawnedGiants = recordFactionVictory(state, player);
      }
      if (critWin && unit) {
        healAmount = Math.min(cfg.critHeal, unit.maxHp - unit.hp);
        unit.hp += healAmount;
      }
      pushEvent(state, {
        type: 'gold',
        x: enc.x,
        y: enc.y,
        text: critWin ? `🎲 NAT 20! +${rewardGold}g` : `🎲 ${roll}! +${rewardGold}g`,
      });
      addLog(
        state,
        `🎲 ${enc.unitName} rolled a ${roll} (D20) and defeated a ${enc.enemyName} in the ${DATA.TERRAINS[enc.terrain].name}! (+${rewardGold}g${healAmount > 0 ? `, +${healAmount} HP` : ''})`,
        'objective'
      );
    } else {
      damage = critFail ? cfg.critFailDamage : cfg.failDamage;
      if (unit) {
        unit.hp = Math.max(0, unit.hp - damage);
        unitKilled = unit.hp <= 0;
        if (unitKilled && unit.isGeneral && player) {
          recordGeneralDeath(state, unit, { cause: `was slain in the wilds by a ${enc.enemyName}` });
        }
      }
      pushEvent(state, {
        type: 'attack',
        fromX: enc.x,
        fromY: enc.y,
        toX: enc.x,
        toY: enc.y,
        damage,
        text: `🎲 ${roll}! -${damage} HP`,
      });
      addLog(
        state,
        `🎲 ${enc.unitName} rolled a ${roll} (D20) and was mauled by a ${enc.enemyName} (-${damage} HP${unitKilled ? ', DESTROYED!' : ''})!`,
        'volcano'
      );
      recomputeAllVisibility(state);
      checkWinCondition(state);
    }

    return {
      ok: true,
      encounter: enc,
      roll,
      won,
      critWin,
      critFail,
      rewardGold,
      healAmount,
      damage,
      unitKilled,
      spawnedGiants,
    };
  }

  function startPlayerTurn(state, playerId) {
    const player = getPlayer(state, playerId);
    if (!player || player.eliminated) return;

    // Tick down Supreme General replacement cooldown (can craft a new General 2 turns after death)
    if (!getPlayerGeneral(state, playerId) && (player.generalCooldown || 0) > 0) {
      player.generalCooldown = Math.max(0, player.generalCooldown - 1);
      if (player.generalCooldown === 0) {
        player.generalCrafted = false;
        player.generalFallen = false;
        addLog(state, `👑 ${player.name} may now commission a new Supreme General!`, 'victory');
      }
    }

    const income = computePlayerIncome(state, playerId);
    player.gold += income;
    player.goldEarned = (player.goldEarned || 0) + income;

    // Decay flare timers owned by this player
    for (const key in state.tiles) {
      const t = state.tiles[key];
      if (t.revealedByFlare > 0 && t.flareOwnerId === playerId) {
        t.revealedByFlare = Math.max(0, t.revealedByFlare - 1);
        if (t.revealedByFlare === 0) t.flareOwnerId = null;
      }
    }

    // Emerge any units that finished traversing a Mountain Cave on their previous turn
    processCaveEmergences(state, playerId);

    // Refresh units
    for (const u of state.units) {
      if (u.hp <= 0 || u.ownerId !== playerId) continue;

      // Bots never stall inside a cave retry — emerge them cleanly onto the Overworld
      if (u.caveRetryPending && player.isBot) {
        const uw = state.underworlds && state.underworlds[u.caveRetryPending.rangeId];
        const ent = uw ? (u.caveRetryPending.fromSide === 'B' ? uw.entranceB : uw.entranceA) : null;
        const dest = ent ? findOpenTileNear(state, ent.x, ent.y, 'overworld', true) : { x: u.x, y: u.y };
        u.worldId = 'overworld';
        u.x = dest.x;
        u.y = dest.y;
        u.caveRetryPending = null;
      }

      // Units currently inside any cave (Gold Mine or Mountain Cave retry/underground) are
      // immune to positive/negative Overworld effects (drunk, self-supply, sabotage, etc.) until they emerge!
      const inAnyCave = isUnitInAnyCave(u);

      if (!inAnyCave) {
        if (u.sabotagedTurns > 0) u.sabotagedTurns--;
        if (u.abilityCooldown > 0) u.abilityCooldown--;
        if (u.trialCooldown > 0) u.trialCooldown--;
        u.chargeStreak = 0;

        // Druids' Verdant Wayfarers self-supply healing (Overworld only)
        const cls = DATA.CLASSES[u.classId];
        if (cls.selfSupply && u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + 2);
        }
      }

      const stats = getUnitStats(state, u);
      if (u.inCave && u.caveMining) {
        // Locked underground mining in the Gold Cave — cannot move or leave early!
        u.movesLeft = 0;
        u.hasMoved = true;
        u.hasActed = true;
        const job = queueCaveRoll(state, u);
        if (job && player.isBot) {
          resolveCaveRoll(state, job.id);
        }
      } else if (u.caveRetryPending) {
        // Waiting to retry Mountain Cave as the first action of this turn
        u.worldId = u.caveRetryPending.rangeId;
        u.movesLeft = 0;
        u.hasMoved = true;
        u.hasActed = true;
      } else if (!inAnyCave && u.drunkSkipTurns > 0) {
        u.drunkSkipTurns--;
        u.isDrunkThisTurn = true;
        u.movesLeft = 0;
        u.hasMoved = true;
        u.hasActed = true;
      } else {
        if (u.isDrunkThisTurn && u.supernaturalBuffs) {
          u.supernaturalBuffs = u.supernaturalBuffs.filter((b) => b.id !== 'got_drunk');
        }
        u.isDrunkThisTurn = false;
        u.movesLeft = stats.speed;
        u.hasMoved = false;
        u.hasActed = false;
      }
    }

    recomputeAllVisibility(state);
    addLog(state, `--- ${player.name}'s Turn (Turn ${state.turn}, +${income}g) ---`, 'turn');

    // Between-turns neutral terrain mini-battle check!
    checkTerrainEncounters(state, playerId);
  }

  function getRankings(state) {
    return state.players
      .map((p) => {
        const score = computePlayerScore(state, p.id);
        const owned = getPlayerOwnedObjectives(state, p.id);
        const capitals = owned.filter((t) => t.objective === 'capital').length;
        const villages = owned.filter((t) => t.objective === 'village').length;
        const livingUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === p.id).length;
        const king = state.units.find((u) => u.isKing && u.ownerId === p.id);
        return {
          player: p,
          score,
          capitals,
          villages,
          livingUnits,
          platoonsBuilt: p.platoonsBuilt || 0,
          generalCrafted: Boolean(p.generalCrafted || (p.generalsCraftedCount || 0) > 0),
          generalsCraftedCount: p.generalsCraftedCount || 0,
          kills: p.kills || 0,
          tilesMoved: p.tilesMoved || 0,
          kingsCaptured: p.kingsCaptured || 0,
          capitalsCaptured: p.capitalsCaptured || 0,
          villagesCaptured: p.villagesCaptured || 0,
          goldEarned: p.goldEarned || 0,
          relicsClaimed: p.relicsClaimed || 0,
          giantsSpawned: p.giantsSpawned || 0,
          kingJailed: Boolean(king && king.jailedByPlayerId),
          kingJailerName: king && king.jailedByPlayerId ? (getPlayer(state, king.jailedByPlayerId) || {}).name : null,
        };
      })
      .sort((a, b) => {
        if (state.winnerId && a.player.id === state.winnerId) return -1;
        if (state.winnerId && b.player.id === state.winnerId) return 1;
        if (a.player.eliminated !== b.player.eliminated) return a.player.eliminated ? 1 : -1;
        if (a.player.eliminated && b.player.eliminated) {
          const dt = (b.player.eliminatedTurn || 0) - (a.player.eliminatedTurn || 0);
          if (dt !== 0) return dt;
        }
        return b.score - a.score;
      });
  }

  function enableSpectatorMode(state) {
    if (!state) return false;
    state.spectatorMode = true;
    state.winnerId = null;
    state.winReason = '';
    return true;
  }

  function resignPlayer(state, playerId) {
    if (!state || state.winnerId) return { ok: false, error: 'Match has already ended' };
    const player = getPlayer(state, playerId);
    if (!player) return { ok: false, error: 'Unknown player' };
    if (player.eliminated) return { ok: false, error: 'Player is already eliminated' };

    player.eliminated = true;
    player.eliminatedTurn = state.turn;
    player.resigned = true;

    // Stand down all units belonging to the resigning player
    for (const u of state.units) {
      if (u.ownerId === playerId) {
        u.hp = 0;
        u.inCave = false;
        u.caveMining = null;
        u.caveEmerging = null;
        u.caveRetryPending = null;
        u.jailedByPlayerId = null;
        u.jailedAtKey = null;
        u.jailedCapitalName = null;
      }
    }

    // Free any enemy Kings held in the resigning player's Capital Jail back to their home Capital
    for (const u of state.units) {
      if (u.isKing && u.jailedByPlayerId === playerId) {
        const kingOwner = getPlayer(state, u.ownerId);
        if (kingOwner && !kingOwner.eliminated) {
          const homeCap = getPlayerOwnedObjectives(state, kingOwner.id).find((t) => t.objective === 'capital');
          let rx = homeCap ? homeCap.x : u.x;
          let ry = homeCap ? homeCap.y : u.y;
          if (getUnitAt(state, rx, ry)) {
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
              const nt = getTile(state, rx + dx, ry + dy);
              if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
                rx = nt.x;
                ry = nt.y;
                break;
              }
            }
          }
          u.hp = u.maxHp;
          u.x = rx;
          u.y = ry;
          u.jailedByPlayerId = null;
          u.jailedAtKey = null;
          u.jailedCapitalName = null;
          addLog(state, `👑 ${kingOwner.name}'s King (${u.name}) was freed when ${player.name} resigned!`, 'victory');
        } else {
          u.jailedByPlayerId = null;
          u.jailedAtKey = null;
          u.jailedCapitalName = null;
        }
      }
    }

    // Release owned objectives back to neutral so remaining commanders can claim them
    for (const k in state.tiles) {
      if (state.tiles[k].ownerId === playerId) {
        state.tiles[k].ownerId = null;
      }
    }

    addLog(state, `🏳️ ${player.name} resigned from the match!`, 'victory');

    if (state.players.length <= 1) {
      state.allHumansDefeated = true;
      state.winReason = `${player.name} resigned on Turn ${state.turn}.`;
    } else {
      checkWinCondition(state);
      // Refine win reason if resigning triggered the match end
      if (state.winnerId && state.allHumansDefeated && !state.spectatorMode) {
        const humans = state.players.filter((p) => !p.isBot);
        if (humans.every((h) => h.resigned)) {
          const leader = getPlayer(state, state.winnerId);
          state.winReason = humans.length === 1
            ? `${player.name} resigned on Turn ${state.turn}. ${leader ? `${leader.name} leads the realm!` : ''}`
            : `All human commanders resigned on Turn ${state.turn}. ${leader ? `${leader.name} leads the realm!` : ''}`;
        }
      } else if (state.winnerId) {
        const alive = state.players.filter((p) => !p.eliminated);
        if (alive.length === 1) {
          state.winReason = `${alive[0].name} wins after ${player.name} resigned!`;
        }
      }
    }

    let advancedTurn = false;
    const curr = getCurrentPlayer(state);
    if (!state.winnerId && !state.allHumansDefeated && curr && curr.id === playerId) {
      endTurn(state);
      advancedTurn = true;
    }

    recomputeAllVisibility(state);
    return { ok: true, player, winnerId: state.winnerId, advancedTurn };
  }

  function checkPlayerElimination(state) {
    if (state.players.length <= 1 || state.phase === 'battle_setup') return;
    for (const p of state.players) {
      if (p.eliminated) continue;
      const capitals = getPlayerOwnedObjectives(state, p.id).filter((t) => t.objective === 'capital');
      const onBoardUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === p.id && !u.jailedByPlayerId);

      if (state.winCondition === 'capital' && capitals.length === 0) {
        p.eliminated = true;
        p.eliminatedTurn = state.turn;
        addLog(state, `${p.name} lost their Capital and was defeated!`, 'victory');
      } else if (state.winCondition === 'regicide') {
        // Regicide: capture the Royal King (Generals do not matter)
        const king = state.units.find((u) => u.isKing && u.ownerId === p.id);
        const kingCaptured = !king || king.hp <= 0 || Boolean(king.jailedByPlayerId);
        if (kingCaptured) {
          p.eliminated = true;
          p.eliminatedTurn = state.turn;
          addLog(state, `${p.name}'s Royal King was captured — defeated in Regicide!`, 'victory');
        }
      } else if (state.winCondition === 'conquest') {
        // Conquest: kill everyone — no rival units left on the board
        if (onBoardUnits.length === 0) {
          p.eliminated = true;
          p.eliminatedTurn = state.turn;
          addLog(state, `${p.name} has no units left on the board and was eliminated!`, 'victory');
        }
      } else if (capitals.length === 0 && onBoardUnits.length === 0) {
        p.eliminated = true;
        p.eliminatedTurn = state.turn;
        addLog(state, `${p.name} has been eliminated!`, 'victory');
      }
    }
  }

  function checkWinCondition(state) {
    if (state.winnerId || state.players.length <= 1 || state.phase === 'battle_setup') return state.winnerId;

    checkPlayerElimination(state);
    const alive = state.players.filter((p) => !p.eliminated);
    if (alive.length >= 1 && alive.every((p) => areAllies(state, alive[0].id, p.id))) {
      const isTeamWin = alive.length > 1 && Boolean(alive[0].teamId);
      state.winnerId = alive[0].id;
      state.winningTeamId = alive[0].teamId || null;
      if (isTeamWin) {
        const names = alive.map((p) => p.name).join(' & ');
        state.winReason =
          state.winCondition === 'conquest'
            ? `Team ${alive[0].teamId} (${names}) eliminated all rival forces!`
            : state.winCondition === 'regicide'
            ? `Team ${alive[0].teamId} (${names}) captured every rival Royal King!`
            : `Team ${alive[0].teamId} (${names}) conquered the realm!`;
      } else {
        state.winReason =
          state.winCondition === 'conquest'
            ? `${alive[0].name} eliminated all rival forces!`
            : state.winCondition === 'regicide'
            ? `${alive[0].name} captured every rival Royal King!`
            : `${alive[0].name} conquered the realm!`;
      }
      addLog(state, `🏆 VICTORY! ${state.winReason}`, 'victory');
      recordTimelapseFrame(state);
      return state.winnerId;
    }

    // In Capture the Flag (capital) mode, holding all capitals on the map (or by one team) wins immediately
    if (state.winCondition === 'capital') {
      const allCapitals = [];
      for (const k in state.tiles) {
        if (state.tiles[k].objective === 'capital') allCapitals.push(state.tiles[k]);
      }
      if (allCapitals.length > 0) {
        const firstOwner = allCapitals[0].ownerId;
        if (firstOwner && allCapitals.every((c) => c.ownerId && areAllies(state, firstOwner, c.ownerId))) {
          const winner = getPlayer(state, firstOwner);
          const ownerIds = new Set(allCapitals.map((c) => c.ownerId));
          state.winnerId = winner.id;
          state.winningTeamId = winner.teamId || null;
          if (ownerIds.size > 1 && winner.teamId) {
            const teamNames = state.players.filter((p) => p.teamId === winner.teamId).map((p) => p.name).join(' & ');
            state.winReason = `Team ${winner.teamId} (${teamNames}) captured every Capital!`;
          } else {
            state.winReason = `${winner.name} captured every Capital!`;
          }
          addLog(state, `🏆 VICTORY! ${state.winReason}`, 'victory');
          return state.winnerId;
        }
      }
    }

    // Score victory at turn limit
    if (state.winCondition === 'score' && state.turn > state.maxTurns) {
      const ranked = getRankings(state);
      const best = ranked[0];
      state.winnerId = best.player.id;
      state.winningTeamId = best.player.teamId || null;
      state.winReason = `${best.player.name} won on Empire Score (${best.score} pts) at Turn ${state.maxTurns}!`;
      addLog(state, `🏆 VICTORY! ${state.winReason}`, 'victory');
      recordTimelapseFrame(state);
      return state.winnerId;
    }

    // If all human players are eliminated (and we're not in Spectator Mode), end immediately & declare rankings!
    const humans = state.players.filter((p) => !p.isBot);
    const aliveHumans = humans.filter((p) => !p.eliminated);
    if (humans.length > 0 && aliveHumans.length === 0 && !state.spectatorMode) {
      const ranked = getRankings(state);
      const leader = ranked[0];
      state.allHumansDefeated = true;
      state.winnerId = leader ? leader.player.id : null;
      state.winReason = humans.length === 1
        ? `Your empire has fallen! ${leader.player.name} leads the realm.`
        : `All human empires have fallen! ${leader.player.name} leads the realm.`;
      addLog(state, `💀 ${state.winReason}`, 'victory');
      recordTimelapseFrame(state);
      return state.winnerId;
    }

    return null;
  }

  function triggerSupernaturalEvent(state, forcedPlayerId, forcedEventId) {
    const events = DATA.SUPERNATURAL_EVENTS || [];
    if (events.length === 0) return null;
    if (!state.pendingSupernatural) state.pendingSupernatural = [];
    if (typeof state.supernaturalSeq !== 'number') state.supernaturalSeq = 0;

    // Pick recipient empire
    let player = forcedPlayerId ? getPlayer(state, forcedPlayerId) : null;
    if (!player || player.eliminated) {
      const alivePlayers = state.players.filter((p) => !p.eliminated && state.units.some((u) => u.hp > 0 && u.ownerId === p.id));
      if (alivePlayers.length === 0) return null;
      const aliveHumans = alivePlayers.filter((p) => !p.isBot);
      const aliveBots = alivePlayers.filter((p) => p.isBot);

      // Guarantee first supernatural discovery blesses a human player so they always get the fun cutscene early!
      if (aliveHumans.length > 0 && (state.supernaturalSeq === 0 || aliveBots.length === 0 || nextRng(state) < 0.72)) {
        player = aliveHumans[state.supernaturalSeq % aliveHumans.length];
      } else {
        player = alivePlayers[Math.floor(nextRng(state) * alivePlayers.length)];
      }
    }

    // Pick one living Overworld platoon of that empire (cave units are immune to all positive & negative effects until they emerge!)
    const living = state.units.filter((u) => u.hp > 0 && !isUnitInAnyCave(u) && u.ownerId === player.id);
    if (living.length === 0) return null;
    const combat = living.filter((u) => !u.isKing);
    const poolBase = combat.length > 0 ? combat : living;
    const unbuffed = poolBase.filter((u) => !u.supernaturalBuffs || u.supernaturalBuffs.length === 0);
    const pool = unbuffed.length > 0 ? unbuffed : poolBase;
    let unit = pool[Math.floor(nextRng(state) * pool.length)];

    // Pick a supernatural event with smart fairness guards:
    // 1. Negative events (e.g. Hawaii AWOL, Plague, Famine, Pooped Pants, Got Drunk) NEVER repeat twice for the same player!
    // 2. If a player has suffered 2 negative events in a row, the next event MUST be positive!
    // 3. Avoid repeating the exact same relic on the same unit or back-to-back, and never AWOL a player's last combat unit.
    if (!Array.isArray(player.usedNegativeEvents)) player.usedNegativeEvents = [];
    if (typeof player.consecutiveNegatives !== 'number') player.consecutiveNegatives = 0;

    let template = forcedEventId ? events.find((e) => e.id === forcedEventId) : null;
    if (!template) {
      const existingIds = new Set((unit.supernaturalBuffs || []).map((b) => b.id));
      const usedNegIds = new Set(player.usedNegativeEvents);
      const mustBePositive = player.consecutiveNegatives >= 2;

      const isAllowed = (e) => {
        // Protect every player from Famine & Plague during their first 3 turns!
        if ((e.id === 'famine' || e.id === 'plague') && (state.turn || 1) <= 3) {
          return false;
        }
        if (e.isNegative) {
          if (mustBePositive) return false;
          // Allow Got Drunk to repeat across the match; other negative events stay once-per-player
          if (e.id !== 'got_drunk' && usedNegIds.has(e.id)) return false;
        }
        if (e.id === 'got_drunk' && unit.isDrunkThisTurn) return false;
        if (e.id === 'unit_rebellion' && combat.length <= 1) return false;
        if (e.id === 'pooped_pants' && unit.needsUnderwearChange) return false;
        return true;
      };

      const allowed = events.filter(isAllowed);
      const fresh = allowed.filter((e) => !existingIds.has(e.id) && e.id !== player.lastSupernaturalEventId);
      const noDupOnUnit = allowed.filter((e) => !existingIds.has(e.id));
      const positiveFallback = events.filter((e) => !e.isNegative);
      const basePool = fresh.length > 0
        ? fresh
        : noDupOnUnit.length > 0
          ? noDupOnUnit
          : allowed.length > 0
            ? allowed
            : positiveFallback;
      // Weight Got Drunk 3x higher so tavern benders happen more often!
      const ePool = [];
      for (const ev of basePool) {
        const copies = ev.id === 'got_drunk' ? 3 : 1;
        for (let c = 0; c < copies; c++) ePool.push(ev);
      }
      template = ePool[Math.floor(nextRng(state) * ePool.length)];
    }

    // Track per-player negative history & consecutive negative streak
    player.lastSupernaturalEventId = template.id;
    if (template.isNegative) {
      if (!player.usedNegativeEvents.includes(template.id)) {
        player.usedNegativeEvents.push(template.id);
      }
      player.consecutiveNegatives += 1;
    } else {
      player.consecutiveNegatives = 0;
    }

    // For Pooped Pants, prefer picking a combat unit NOT already standing on a Village/Capital so they have to march there!
    if (template.id === 'pooped_pants' && poolBase.length > 1) {
      const currTile = getTile(state, unit.x, unit.y);
      if (currTile && (currTile.objective === 'village' || currTile.objective === 'capital')) {
        const away = poolBase.filter((u) => {
          const t = getTile(state, u.x, u.y);
          return !t || (t.objective !== 'village' && t.objective !== 'capital');
        });
        if (away.length > 0) {
          unit = away[Math.floor(nextRng(state) * away.length)];
        }
      }
    }

    const b = template.bonuses || {};
    const keepBadge = !b.awol && !b.hpDamage;
    if (keepBadge) {
      if (!unit.supernaturalBuffs) unit.supernaturalBuffs = [];
      const buffObj = {
        id: template.id,
        name: template.shortName,
        icon: template.icon,
        desc: template.buffSummary,
        isNegative: Boolean(template.isNegative),
        bonuses: Object.assign({}, template.bonuses),
      };
      if (b.durationTurns && b.durationTurns > 0) {
        buffObj.turnsRemaining = b.durationTurns;
      }
      unit.supernaturalBuffs.push(buffObj);
    }

    if (b.maxHp) {
      unit.maxHp += b.maxHp;
      unit.hp = b.fullHeal ? unit.maxHp : Math.min(unit.maxHp, unit.hp + b.maxHp);
    } else if (b.fullHeal) {
      unit.hp = unit.maxHp;
    }
    if (b.speed) {
      const newSpd = getUnitStats(state, unit).speed;
      if (b.speed > 0 && !unit.hasMoved) {
        unit.movesLeft += b.speed;
      } else if (b.speed < 0) {
        unit.movesLeft = Math.min(unit.movesLeft, newSpd);
      }
    }
    if (b.gold) {
      player.gold += b.gold;
      if (b.gold > 0) {
        player.goldEarned = (player.goldEarned || 0) + b.gold;
      }
    }
    if (b.needsUnderwearChange) {
      unit.needsUnderwearChange = true;
    }
    if (b.awol) {
      unit.hp = 0;
      unit.wentAwol = true;
      if (unit.isGeneral) {
        player.generalFallen = true;
        player.generalCooldown = DATA.GENERAL_RESPAWN_COOLDOWN || 2;
      }
    }
    if (b.hpDamage) {
      const minFloor = (!forcedEventId && combat.length <= 1) ? 1 : 0;
      unit.hp = Math.max(minFloor, unit.hp - b.hpDamage);
      if (unit.hp <= 0 && unit.isGeneral) {
        recordGeneralDeath(state, unit, { cause: 'succumbed to the Plague' });
      }
    }
    if (b.loseTurn) {
      unit.drunkSkipTurns = 1;
      unit.isDrunkThisTurn = true;
      unit.movesLeft = 0;
      unit.hasMoved = true;
      unit.hasActed = true;
    }

    if (!template.isNegative) {
      player.relicsClaimed = (player.relicsClaimed || 0) + 1;
    }

    const record = {
      id: `sup_${++state.supernaturalSeq}`,
      turn: state.turn,
      eventId: template.id,
      name: template.name,
      shortName: template.shortName,
      icon: template.icon,
      badge: template.badge,
      theme: template.theme,
      isNegative: Boolean(template.isNegative),
      flavor: template.flavor,
      buffSummary: template.buffSummary,
      playerId: player.id,
      playerName: player.name,
      factionId: player.factionId,
      unitId: unit.id,
      unitName: unit.name,
      classId: unit.classId,
      x: unit.x,
      y: unit.y,
    };

    recomputeAllVisibility(state);
    if (b.awol || b.hpDamage) {
      checkWinCondition(state);
    }
    pushEvent(state, { type: template.isNegative ? 'sabotage' : 'gold', x: unit.x, y: unit.y, text: `${template.icon} ${template.shortName}!` });
    addLog(
      state,
      `${template.isNegative ? '⚠️ WILD MISHAP!' : '✨ SUPERNATURAL EVENT!'} ${player.name}'s ${unit.name} experienced "${template.name}" (${template.buffSummary})!`,
      template.isNegative ? 'combat' : 'objective'
    );

    // Queue cutscene for human players
    if (!player.isBot) {
      state.pendingSupernatural.push(record);
    }
    return record;
  }

  function consumeSupernaturalEvent(state, eventId) {
    if (!state || !state.pendingSupernatural) return false;
    const idx = state.pendingSupernatural.findIndex((e) => e.id === eventId);
    if (idx === -1) return false;
    state.pendingSupernatural.splice(idx, 1);
    return true;
  }

  // ==================== GUARDIAN GIANTS (SUPER UNITS) ====================
  function findGiantSpawnTile(state, homeX, homeY) {
    for (let rad = 1; rad <= 4; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const nt = getTile(state, homeX + dx, homeY + dy);
          if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
            return nt;
          }
        }
      }
    }
    const center = getTile(state, homeX, homeY);
    if (center && !getUnitAt(state, center.x, center.y)) return center;
    return null;
  }

  function spawnGuardianGiant(state, player) {
    if (!state || !player || player.eliminated) return null;
    const primaryCap = getPrimaryCapitalTile(state, player.id);
    const ownedBases = getPlayerOwnedObjectives(state, player.id).filter(
      (t) => t.objective === 'capital' || t.objective === 'village'
    );
    const homeTile = primaryCap || ownedBases[0] || getTile(state, player.capitalPos.x, player.capitalPos.y);
    if (!homeTile) return null;

    const spawnTile = findGiantSpawnTile(state, homeTile.x, homeTile.y);
    if (!spawnTile) return null;

    const names = (DATA.GIANT_NAMES && DATA.GIANT_NAMES[player.factionId]) || ['Iron Colossus', 'Stone Titan', 'Obsidian Golem'];
    const giantIdx = player.giantsSpawned || 0;
    const gName = names[giantIdx % names.length];
    const homeName = homeTile.siteName || (DATA.OBJECTIVES[homeTile.objective] ? DATA.OBJECTIVES[homeTile.objective].name : `${player.name}'s Capital`);

    const giant = createUnitObject(state, player, {
      classId: 'giant',
      name: gName,
      x: spawnTile.x,
      y: spawnTile.y,
      assignedSiteKey: tileKey(homeTile.x, homeTile.y),
      assignedSiteName: homeName,
      assignedPos: { x: homeTile.x, y: homeTile.y },
      readyImmediately: true,
    });
    // Giants are towering colossi — always recognizable once in sight!
    for (const p of state.players) giant.revealedTo[p.id] = true;
    state.units.push(giant);
    player.giantsSpawned = giantIdx + 1;

    pushEvent(state, { type: 'giant_spawn', x: giant.x, y: giant.y, text: `🗿 ${gName.toUpperCase()}!` });
    addLog(
      state,
      `🗿 COLOSSUS AWAKENS! ${player.name} reached ${player.giantsSpawned * (DATA.GIANT_VICTORIES_THRESHOLD || 10)} victories and summoned Guardian Giant "${gName}" near ${homeName}!`,
      'victory'
    );
    recomputeAllVisibility(state);
    return giant;
  }

  function recordFactionVictory(state, player) {
    if (!state || !player) return [];
    player.kills = (player.kills || 0) + 1;
    const threshold = DATA.GIANT_VICTORIES_THRESHOLD || 10;
    const spawned = [];
    while (Math.floor(player.kills / threshold) > (player.giantsSpawned || 0)) {
      const g = spawnGuardianGiant(state, player);
      if (!g) break;
      spawned.push(g);
    }
    return spawned;
  }

  function reassignGiant(state, giantId, siteKey) {
    const giant = getUnit(state, giantId);
    if (!giant || !giant.isGiant || giant.hp <= 0) return { ok: false, error: 'Guardian Giant not found' };
    const player = getPlayer(state, giant.ownerId);
    if (!player || player.id !== getCurrentPlayer(state).id) return { ok: false, error: 'Not your turn' };
    const tile = state.tiles[siteKey];
    if (!tile || tile.ownerId !== player.id || (tile.objective !== 'capital' && tile.objective !== 'village')) {
      return { ok: false, error: 'Select one of your owned Capitals or Villages' };
    }
    const siteName = tile.siteName || (DATA.OBJECTIVES[tile.objective] ? DATA.OBJECTIVES[tile.objective].name : 'Settlement');
    giant.assignedSiteKey = siteKey;
    giant.assignedSiteName = siteName;
    giant.assignedPos = { x: tile.x, y: tile.y };
    addLog(state, `🗿 ${player.name} reassigned ${giant.name} to guard ${siteName} (marches ${DATA.GIANT_REASSIGN_SPEED || 3} tiles/turn).`, 'objective');
    return { ok: true, siteName };
  }

  function computeGiantPathToward(state, giant, goalX, goalY, maxSteps) {
    const startKey = tileKey(giant.x, giant.y);
    const goalKey = tileKey(goalX, goalY);
    if (startKey === goalKey) return [];

    // BFS over passable land tiles to find shortest route toward assigned Capital/Village
    const parent = { [startKey]: null };
    const queue = [{ x: giant.x, y: giant.y, dist: 0 }];
    let bestKey = startKey;
    let bestDistToGoal = chebyshev(giant.x, giant.y, goalX, goalY);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    let visited = 0;

    while (queue.length > 0 && visited < 650) {
      const cur = queue.shift();
      visited++;
      if (cur.dist >= 22) continue;
      for (const [dx, dy] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nk = tileKey(nx, ny);
        if (parent[nk] !== undefined) continue;
        const nt = getTile(state, nx, ny);
        if (!nt || nt.terrain === 'ocean' || nt.terrain === 'volcano') continue;
        // Allow goal tile even if occupied so we route right beside it; avoid stepping through other units
        const occ = getUnitAt(state, nx, ny);
        if (occ && nk !== goalKey) continue;
        parent[nk] = tileKey(cur.x, cur.y);
        const dGoal = chebyshev(nx, ny, goalX, goalY);
        if (!occ && dGoal < bestDistToGoal) {
          bestDistToGoal = dGoal;
          bestKey = nk;
        }
        if (nk === goalKey) {
          bestKey = occ ? tileKey(cur.x, cur.y) : nk;
          queue.length = 0;
          break;
        }
        queue.push({ x: nx, y: ny, dist: cur.dist + 1 });
      }
    }

    if (bestKey === startKey) return [];
    const path = [];
    let k = bestKey;
    while (k && k !== startKey) {
      const [px, py] = k.split(',').map(Number);
      path.unshift({ x: px, y: py });
      k = parent[k];
    }
    return path.slice(0, maxSteps);
  }

  function runAutonomousGiants(state, playerId) {
    const player = getPlayer(state, playerId);
    if (!player || player.eliminated || state.winnerId) return [];
    const giants = state.units.filter((u) => u.hp > 0 && u.ownerId === playerId && u.isGiant && !u.inCave);
    if (giants.length === 0) return [];

    const actions = [];
    const patrolRadius = DATA.GIANT_PATROL_RADIUS || 3;
    const reassignSpeed = DATA.GIANT_REASSIGN_SPEED || 3;

    for (const giant of giants) {
      if (giant.hp <= 0 || state.winnerId) continue;
      if (giant.isDrunkThisTurn) continue;

      // Ensure assigned Capital/Village is still owned; otherwise fall back to primary Capital or first Village
      let assignedTile = giant.assignedSiteKey ? state.tiles[giant.assignedSiteKey] : null;
      if (!assignedTile || assignedTile.ownerId !== playerId || (assignedTile.objective !== 'capital' && assignedTile.objective !== 'village')) {
        const fallback =
          getPrimaryCapitalTile(state, playerId) ||
          getPlayerOwnedObjectives(state, playerId).find((t) => t.objective === 'capital' || t.objective === 'village');
        if (fallback) {
          giant.assignedSiteKey = tileKey(fallback.x, fallback.y);
          giant.assignedPos = { x: fallback.x, y: fallback.y };
          giant.assignedSiteName = fallback.siteName || (DATA.OBJECTIVES[fallback.objective] ? DATA.OBJECTIVES[fallback.objective].name : 'Capital');
          assignedTile = fallback;
        }
      }
      const home = giant.assignedPos || (assignedTile ? { x: assignedTile.x, y: assignedTile.y } : player.capitalPos);

      giant.movesLeft = reassignSpeed;
      giant.hasMoved = false;
      giant.hasActed = false;

      const trySmashAdjacent = () => {
        if (giant.hasActed || giant.hp <= 0 || state.winnerId) return false;
        const adjEnemies = state.units
          .filter((e) => e.hp > 0 && !e.inCave && !e.inShip && !cannotAttackEachOther(state, e.ownerId, playerId) && chebyshev(giant.x, giant.y, e.x, e.y) <= 1)
          .sort((a, b) => a.hp - b.hp);
        for (const enemy of adjEnemies) {
          if (canAttackTarget(state, giant, enemy)) {
            const atkRes = attackUnit(state, giant.id, enemy.id, { allowAutonomous: true });
            if (atkRes.ok) {
              actions.push({ type: 'giant_attack', giantId: giant.id, targetId: enemy.id });
              return true;
            }
          }
        }
        return false;
      };

      const distToHome = chebyshev(giant.x, giant.y, home.x, home.y);
      const startPos = { x: giant.x, y: giant.y };
      let movedThisTurn = false;

      // Helper: pick an active patrol step (1-2 tiles) around home within 1..patrolRadius, avoiding backtracking to lastPos
      const pickWanderTile = (maxStep) => {
        const steps = maxStep || 2;
        const candidates = [];
        for (let dy = -steps; dy <= steps; dy++) {
          for (let dx = -steps; dx <= steps; dx++) {
            const stepDist = Math.max(Math.abs(dx), Math.abs(dy));
            if (stepDist < 1 || stepDist > steps) continue;
            const nx = giant.x + dx;
            const ny = giant.y + dy;
            const nt = getTile(state, nx, ny);
            if (!nt || nt.terrain === 'ocean' || nt.terrain === 'volcano') continue;
            if (getUnitAt(state, nx, ny)) continue;
            const dh = chebyshev(nx, ny, home.x, home.y);
            if (dh < 1 || dh > patrolRadius) continue;
            // Verify reachable via BFS within maxStep
            const path = computeGiantPathToward(state, giant, nx, ny, steps);
            if (path.length === 0) continue;
            const endPt = path[path.length - 1];
            if (endPt.x !== nx || endPt.y !== ny) continue;
            candidates.push({ tile: nt, dh, stepDist });
          }
        }
        if (candidates.length === 0) return null;
        // Strongly prefer NOT immediately backtracking to lastPos so the Giant actively circles its settlement
        const fresh = giant.lastPos
          ? candidates.filter((c) => !(c.tile.x === giant.lastPos.x && c.tile.y === giant.lastPos.y))
          : candidates;
        const pool = fresh.length > 0 ? fresh : candidates;
        // Prefer 1-2 tile patrolling along the 1..3 ring around the Capital/Village
        return pool[Math.floor(nextRng(state) * pool.length)].tile;
      };

      if (distToHome > patrolRadius) {
        // Relocating to newly reassigned Capital/Village: smash anyone right in front, march 3 tiles/turn!
        trySmashAdjacent();
        if (giant.hp <= 0 || state.winnerId) continue;

        const path = computeGiantPathToward(state, giant, home.x, home.y, reassignSpeed);
        if (path.length > 0) {
          const dest = path[path.length - 1];
          const mv = moveUnit(state, giant.id, dest.x, dest.y, { allowAutonomous: true });
          if (mv.ok) {
            movedThisTurn = true;
            actions.push({ type: 'giant_march', giantId: giant.id, steps: path.length, toX: dest.x, toY: dest.y });
          }
        }
        trySmashAdjacent();
      } else {
        // Guarding near assigned Capital/Village (active colossus patrol!)
        const vis = state.visible[playerId] || {};
        const nearbyEnemies = state.units
          .filter(
            (e) =>
              e.hp > 0 &&
              !e.inCave &&
              !e.inShip &&
              !cannotAttackEachOther(state, e.ownerId, playerId) &&
              vis[tileKey(e.x, e.y)] &&
              (chebyshev(home.x, home.y, e.x, e.y) <= patrolRadius + 1 || chebyshev(giant.x, giant.y, e.x, e.y) <= patrolRadius)
          )
          .sort((a, b) => chebyshev(giant.x, giant.y, a.x, a.y) - chebyshev(giant.x, giant.y, b.x, b.y));

        if (nearbyEnemies.length > 0) {
          const smashed = trySmashAdjacent();
          if (!smashed) {
            const target = nearbyEnemies[0];
            // Lumber 1-2 tiles toward the intruder while staying near its village/capital
            const stepPath = computeGiantPathToward(state, giant, target.x, target.y, 2).filter(
              (pt) => chebyshev(pt.x, pt.y, home.x, home.y) <= patrolRadius + 1
            );
            if (stepPath.length > 0) {
              const dest = stepPath[stepPath.length - 1];
              const mv = moveUnit(state, giant.id, dest.x, dest.y, { allowAutonomous: true });
              if (mv.ok) {
                movedThisTurn = true;
                actions.push({ type: 'giant_chase', giantId: giant.id, toX: dest.x, toY: dest.y });
              }
            }
            trySmashAdjacent();
          }
        } else {
          // Peaceful patrol: passive self-repair + mandatory active roaming around the assigned Capital/Village!
          if (giant.hp < giant.maxHp) {
            giant.hp = Math.min(giant.maxHp, giant.hp + 3);
          }
          const patrolSteps = nextRng(state) < 0.55 ? 2 : 1;
          const pick = pickWanderTile(patrolSteps) || pickWanderTile(1);
          if (pick) {
            const mv = moveUnit(state, giant.id, pick.x, pick.y, { allowAutonomous: true });
            if (mv.ok) {
              movedThisTurn = true;
              actions.push({ type: 'giant_wander', giantId: giant.id, toX: pick.x, toY: pick.y });
            }
          }
        }

        // Guarantee Giants NEVER just stand frozen: if they haven't moved yet this turn (e.g. after smashing an adjacent foe), take a 1-tile patrol step!
        if (!movedThisTurn && giant.hp > 0 && !state.winnerId && !giant.hasMoved) {
          const fallbackPick = pickWanderTile(1);
          if (fallbackPick) {
            const mv = moveUnit(state, giant.id, fallbackPick.x, fallbackPick.y, { allowAutonomous: true });
            if (mv.ok) {
              movedThisTurn = true;
              actions.push({ type: 'giant_wander', giantId: giant.id, toX: fallbackPick.x, toY: fallbackPick.y });
            }
          }
        }
      }

      if (movedThisTurn) {
        giant.lastPos = startPos;
      }

      giant.movesLeft = 0;
      giant.hasMoved = true;
      giant.hasActed = true;
    }

    return actions;
  }

  function tickTimedSupernaturalBuffs(state, playerId) {
    const expired = [];
    for (const u of state.units) {
      if (u.hp <= 0 || u.ownerId !== playerId || !Array.isArray(u.supernaturalBuffs) || u.supernaturalBuffs.length === 0) continue;
      const kept = [];
      for (const buff of u.supernaturalBuffs) {
        if (typeof buff.turnsRemaining === 'number') {
          buff.turnsRemaining -= 1;
          if (buff.turnsRemaining <= 0) {
            expired.push({ unitId: u.id, unitName: u.name, buffId: buff.id, buffName: buff.name });
            addLog(state, `🌾 ${buff.name} has ended for ${u.name} — full movement speed restored!`, 'objective');
            continue;
          }
        }
        kept.push(buff);
      }
      u.supernaturalBuffs = kept;
    }
    return expired;
  }

  // ==================== RANDOM BARBARIAN / HUN / MONGOL HORDE BLITZ RAID ====================

  function processNomadHordeRaid(state, forcedTribeId) {
    const tribes = DATA.NOMAD_HORDES || [];
    if (tribes.length === 0) return null;
    if (typeof state.hordeSeq !== 'number') state.hordeSeq = 0;

    const tribe = (forcedTribeId && tribes.find((t) => t.id === forcedTribeId))
      || tribes[Math.floor(nextRng(state) * tribes.length)];

    // Determine map sweep bounds (cover active overworld bounds)
    const minX = state.bounds ? state.bounds.minX : -(state.boundedHalf || 12);
    const maxX = state.bounds ? state.bounds.maxX : (state.boundedHalf || 12) - 1;
    const minY = state.bounds ? state.bounds.minY : -(state.boundedHalf || 12);
    const maxY = state.bounds ? state.bounds.maxY : (state.boundedHalf || 12) - 1;
    const spanX = Math.max(8, maxX - minX);
    const spanY = Math.max(8, maxY - minY);

    // 4 primary sweep axes (+reverse = 8 directions)
    const sweepDirs = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
      { dx: 1, dy: 1 },
      { dx: -1, dy: -1 },
      { dx: 1, dy: -1 },
      { dx: -1, dy: 1 },
    ];
    const dir = sweepDirs[Math.floor(nextRng(state) * sweepDirs.length)];
    const mag = Math.hypot(dir.dx, dir.dy);
    const ux = dir.dx / mag;
    const uy = dir.dy / mag;
    const px = -uy;
    const py = ux;

    // Anchor corridor near the active battlefield center (mean of living Overworld units + slight organic jitter)
    const activeLandUnits = state.units.filter(
      (u) => u.hp > 0 && !u.inShip && !isUnitInAnyCave(u)
    );
    let anchorX = (minX + maxX) * 0.5;
    let anchorY = (minY + maxY) * 0.5;
    if (activeLandUnits.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const u of activeLandUnits) { sx += u.x; sy += u.y; }
      anchorX = sx / activeLandUnits.length + (nextRng(state) - 0.5) * 4;
      anchorY = sy / activeLandUnits.length + (nextRng(state) - 0.5) * 4;
    }

    // Decent-sized fast raider wave: 5-8 swift mounted bands riding abreast across the entire map!
    const riderCount = state.mapMode === 'small'
      ? 5
      : state.mapMode === 'medium'
        ? 6
        : 7 + Math.floor(nextRng(state) * 2); // 7-8 on large/expanding
    const halfSweep = Math.ceil(Math.hypot(spanX, spanY) * 0.62);
    const laneSpacing = state.mapMode === 'small' ? 1.5 : 1.85;

    const riders = [];
    const hitCountByUnit = {};

    for (let i = 0; i < riderCount; i++) {
      const laneOffset = (i - (riderCount - 1) / 2) * laneSpacing + (nextRng(state) - 0.5) * 0.5;
      const startX = Math.round(anchorX - ux * halfSweep + px * laneOffset);
      const startY = Math.round(anchorY - uy * halfSweep + py * laneOffset);
      const endX = Math.round(anchorX + ux * halfSweep + px * laneOffset);
      const endY = Math.round(anchorY + uy * halfSweep + py * laneOffset);
      const weavePhase = nextRng(state) * Math.PI * 2;
      const steps = Math.max(10, Math.round(Math.hypot(endX - startX, endY - startY)));
      const pathTiles = new Set();

      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const weave = Math.sin(t * Math.PI * 3 + weavePhase) * 0.75;
        const rx = Math.round(startX + (endX - startX) * t + px * weave);
        const ry = Math.round(startY + (endY - startY) * t + py * weave);
        const tile = getTile(state, rx, ry, 'overworld');
        if (!tile || tile.terrain === 'ocean' || tile.terrain === 'volcano') continue;
        pathTiles.add(tileKey(rx, ry));
      }

      // Check every living Overworld land unit contacted by this fast rider band (direct tile or 1-tile flanking arrow/slash)
      for (const u of activeLandUnits) {
        if (u.hp <= 0) continue;
        let touched = pathTiles.has(tileKey(u.x, u.y));
        if (!touched) {
          for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (pathTiles.has(tileKey(u.x + ox, u.y + oy))) { touched = true; break; }
          }
        }
        if (touched) {
          hitCountByUnit[u.id] = (hitCountByUnit[u.id] || 0) + 1;
        }
      }

      riders.push({
        startX,
        startY,
        endX,
        endY,
        lane: i,
        delay: (i % 3) * 0.06 + nextRng(state) * 0.05,
      });
    }

    // Guarantee every living human with active land units has at least one unit caught in the raid so all humans defend individually
    for (const p of state.players) {
      if (!p || p.isBot || p.eliminated) continue;
      const pUnits = activeLandUnits.filter((u) => u.ownerId === p.id && u.hp > 0);
      if (pUnits.length === 0) continue;
      if (pUnits.some((u) => (hitCountByUnit[u.id] || 0) > 0)) continue;
      const nonKings = pUnits.filter((u) => !u.isKing);
      const pool = nonKings.length > 0 ? nonKings : pUnits;
      let closest = pool[0];
      let bestDist = Infinity;
      for (const u of pool) {
        const d = Math.hypot(u.x - anchorX, u.y - anchorY);
        if (d < bestDist) {
          bestDist = d;
          closest = u;
        }
      }
      if (closest) hitCountByUnit[closest.id] = 1;
    }

    // Apply moderate blitz damage to every contacted unit:
    // - Bot units take raid damage immediately.
    // - Human units enter pendingDefense so the player gets a Spacebar-Mash Shield-Wall defense minigame!
    const victims = [];
    for (const u of activeLandUnits) {
      const hits = hitCountByUnit[u.id] || 0;
      if (hits <= 0 || u.hp <= 0) continue;
      const owner = getPlayer(state, u.ownerId);
      const isHumanOwned = Boolean(owner && !owner.isBot && !owner.eliminated);
      const stats = getUnitStats(state, u);
      const baseStrike = 4 + Math.floor(nextRng(state) * 3); // 4..6 base
      const swarmBonus = hits >= 2 ? 2 : 0; // +2 if clipped by multiple rider bands
      const defMit = Math.floor((stats.defense || 0) * 0.25);
      const dmg = Math.max(3, Math.min(8, baseStrike + swarmBonus - defMit));
      const beforeHp = u.hp;
      // Never let neutral raiders soft-lock Regicide by capturing/killing a King with no captor — leave Kings battered at min 1 HP
      const floorHp = u.isKing ? 1 : 0;

      if (isHumanOwned) {
        victims.push({
          unitId: u.id,
          ownerId: u.ownerId,
          name: u.name,
          x: u.x,
          y: u.y,
          baseDamage: dmg,
          damage: dmg,
          blockedDamage: 0,
          beforeHp,
          afterHp: Math.max(floorHp, beforeHp - dmg),
          killed: Math.max(floorHp, beforeHp - dmg) <= 0,
          pendingDefense: true,
        });
      } else {
        u.hp = Math.max(floorHp, u.hp - dmg);
        const killed = u.hp <= 0;
        victims.push({
          unitId: u.id,
          ownerId: u.ownerId,
          name: u.name,
          x: u.x,
          y: u.y,
          baseDamage: dmg,
          damage: dmg,
          blockedDamage: 0,
          beforeHp,
          afterHp: u.hp,
          killed,
          pendingDefense: false,
        });

        pushEvent(state, {
          type: 'horde_hit',
          x: u.x,
          y: u.y,
          damage: dmg,
          text: killed ? `💀 -${dmg} ${tribe.icon}` : `${tribe.icon} -${dmg} RAID`,
        });

        if (killed && u.isGeneral) {
          recordGeneralDeath(state, u, { cause: `was trampled in a ${tribe.name} raid` });
        }
      }
    }

    const raidRecord = {
      id: `horde_${++state.hordeSeq}`,
      turn: state.turn,
      tribeId: tribe.id,
      tribeName: tribe.name,
      shortName: tribe.shortName,
      icon: tribe.icon,
      color: tribe.color,
      accent: tribe.accent,
      flavor: tribe.flavor,
      riderCount,
      riders,
      victims,
      centerX: Math.round(anchorX),
      centerY: Math.round(anchorY),
      seenByPlayer: {},
      defenseResolvedBy: {},
    };

    if (!Array.isArray(state.pendingHordeRaids)) state.pendingHordeRaids = [];
    // Queue popup for human players if any living human is in the match
    if (state.players.some((p) => !p.isBot && !p.eliminated)) {
      state.pendingHordeRaids.push(raidRecord);
    }

    pushEvent(state, {
      type: 'horde_raid',
      raidId: raidRecord.id,
      x: raidRecord.centerX,
      y: raidRecord.centerY,
      tribeId: tribe.id,
      tribeName: tribe.name,
      icon: tribe.icon,
      color: tribe.color,
      accent: tribe.accent,
      riders,
      text: `${tribe.icon} ${tribe.shortName.toUpperCase()}!`,
    });

    const hitSummary = victims.length > 0
      ? `${victims.length} platoon${victims.length > 1 ? 's' : ''} caught in the charge!`
      : 'They thundered across empty terrain and vanished into the horizon.';
    addLog(state, `${tribe.icon} ${tribe.name.toUpperCase()} RAID! ${riderCount} swift warbands swept across the realm — ${hitSummary}`, 'volcano');

    recomputeAllVisibility(state);
    return raidRecord;
  }

  function resolveHordeDefense(state, raidId, playerId, mashCount) {
    if (!state || !Array.isArray(state.pendingHordeRaids)) {
      return { ok: false, error: 'Horde raid not found' };
    }
    const raid = state.pendingHordeRaids.find((r) => r.id === raidId);
    if (!raid) return { ok: false, error: 'Horde raid not found' };
    if (!raid.defenseResolvedBy) raid.defenseResolvedBy = {};
    if (raid.defenseResolvedBy[playerId]) {
      return Object.assign({ ok: true, alreadyResolved: true }, raid.defenseResolvedBy[playerId]);
    }

    const taps = Math.max(0, Math.floor(Number(mashCount) || 0));
    const ratio = Math.min(1, taps / 27); // 27 mashes in 5 seconds = max 85% Shield-Wall reduction (+20% challenge!)
    const reduction = Math.round(ratio * 85) / 100;
    const reductionPct = Math.round(reduction * 100);
    const rank = taps >= 27
      ? '🏆 IMPENETRABLE SHIELD WALL!'
      : taps >= 21
        ? '🔥 IRON PHALANX!'
        : taps >= 13
          ? '⚔️ STRONG SHIELD WALL!'
          : taps >= 6
            ? '🛡️ BRACED FOR IMPACT'
            : '😬 CAUGHT OFF-GUARD';

    const myVictims = (raid.victims || []).filter((v) => v.ownerId === playerId && v.pendingDefense);
    let totalBlocked = 0;
    let totalDamage = 0;

    for (const v of myVictims) {
      const u = getUnit(state, v.unitId);
      const rawBase = v.baseDamage || v.damage;
      const finalDmg = Math.max(0, Math.round(rawBase * (1 - reduction)));
      const blocked = Math.max(0, rawBase - finalDmg);
      totalBlocked += blocked;
      totalDamage += finalDmg;

      v.damage = finalDmg;
      v.blockedDamage = blocked;
      v.pendingDefense = false;

      if (u && u.hp > 0) {
        const floorHp = u.isKing ? 1 : 0;
        v.beforeHp = u.hp;
        u.hp = Math.max(floorHp, u.hp - finalDmg);
        v.afterHp = u.hp;
        v.killed = u.hp <= 0;

        pushEvent(state, {
          type: 'horde_hit',
          x: u.x,
          y: u.y,
          damage: finalDmg,
          text: v.killed
            ? `💀 -${finalDmg} ${raid.icon || '🐎'}`
            : finalDmg === 0
              ? `🛡️ BLOCKED!`
              : blocked > 0
                ? `🛡️ -${finalDmg} (BLK ${blocked})`
                : `${raid.icon || '🐎'} -${finalDmg} RAID`,
        });

        if (v.killed && u.isGeneral) {
          recordGeneralDeath(state, u, { cause: `was trampled in a ${raid.tribeName} raid` });
        }
      } else {
        v.afterHp = 0;
        v.killed = true;
      }
    }

    const summary = {
      taps,
      reductionPct,
      rank,
      totalBlocked,
      totalDamage,
      victimsCount: myVictims.length,
    };
    raid.defenseResolvedBy[playerId] = summary;

    const player = getPlayer(state, playerId);
    if (player && myVictims.length > 0) {
      addLog(
        state,
        `🛡️ ${player.name} defended against ${raid.tribeName}: ${rank} (${taps} taps, -${reductionPct}% dmg · blocked ${totalBlocked} HP, took ${totalDamage} HP).`,
        'objective'
      );
    }

    checkWinCondition(state);
    recomputeAllVisibility(state);
    return Object.assign({ ok: true, victims: myVictims }, summary);
  }

  function consumeHordeRaid(state, raidId, playerId) {
    if (!state || !Array.isArray(state.pendingHordeRaids)) return false;
    const idx = state.pendingHordeRaids.findIndex((r) => r.id === raidId);
    if (idx === -1) return false;
    const raid = state.pendingHordeRaids[idx];
    if (playerId) {
      // Safety: if human closed/dismissed without defending, resolve with 0 mashes so full raid damage still applies
      const hasUnresolved = (raid.victims || []).some((v) => v.ownerId === playerId && v.pendingDefense);
      if (hasUnresolved) {
        resolveHordeDefense(state, raidId, playerId, 0);
      }
      if (!raid.seenByPlayer) raid.seenByPlayer = {};
      raid.seenByPlayer[playerId] = true;
      const aliveHumans = state.players.filter((p) => !p.isBot && !p.eliminated);
      if (aliveHumans.every((h) => raid.seenByPlayer[h.id])) {
        state.pendingHordeRaids.splice(idx, 1);
      }
    } else {
      // Resolve any remaining human victims with 0 mashes before clearing
      const pendingOwners = new Set((raid.victims || []).filter((v) => v.pendingDefense).map((v) => v.ownerId));
      for (const oid of pendingOwners) resolveHordeDefense(state, raidId, oid, 0);
      state.pendingHordeRaids.splice(idx, 1);
    }
    return true;
  }

  function forceEmergeBotUnitsFromCaves(state, playerId) {
    processCaveEmergences(state, playerId);
    let changed = false;
    for (const u of state.units) {
      if (u.hp <= 0 || u.ownerId !== playerId) continue;
      const wid = getUnitWorldId(u);
      if (wid !== 'overworld') {
        const uw = state.underworlds && state.underworlds[wid];
        const ent = uw ? (uw.entranceB || uw.entranceA) : null;
        if (ent) {
          if (state.mapMode === 'expanding') {
            MAP.ensureChunksAround(state, ent.x, ent.y, 6);
          }
          const dest = findOpenTileNear(state, ent.x, ent.y, 'overworld', true);
          u.worldId = 'overworld';
          u.x = dest.x;
          u.y = dest.y;
          u.caveEmerging = null;
          u.lastCaveTurn = state.turn;
          changed = true;
        }
      }
      if (u.inCave) {
        const cx = u.caveMining && u.caveMining.x !== undefined ? u.caveMining.x : u.x;
        const cy = u.caveMining && u.caveMining.y !== undefined ? u.caveMining.y : u.y;
        const exitPos = findCaveExitTile(state, cx, cy);
        u.x = exitPos.x;
        u.y = exitPos.y;
        u.inCave = false;
        u.caveMining = null;
        u.caveEmerging = null;
        u.caveRetryPending = null;
        changed = true;
      }
    }
    if (changed) {
      recomputeAllVisibility(state);
    }
  }

  function recordTimelapseFrame(state) {
    if (!state || !state.tiles || !state.players) return null;
    if (!Array.isArray(state.timelapseFrames)) state.timelapseFrames = [];

    const sites = [];
    for (const k in state.tiles) {
      const t = state.tiles[k];
      if (t && t.objective && t.ownerId) {
        sites.push([t.x, t.y, t.ownerId, t.objective]);
      }
    }

    const units = [];
    for (const u of state.units || []) {
      if (u && u.hp > 0 && !u.jailedByPlayerId && getUnitWorldId(u) === 'overworld') {
        const rank = u.isKing ? 2 : u.isGeneral ? 1 : (u.isGiant ? 3 : 0);
        units.push([u.id, u.x, u.y, u.ownerId, u.classId || 'vanguard', u.hp, u.maxHp || u.hp, rank, u.inShip ? 1 : 0]);
      }
    }

    const eliminated = state.players.filter((p) => p.eliminated).map((p) => p.id);
    const frame = {
      turn: state.turn || 1,
      sites,
      units,
      eliminated,
    };

    const frames = state.timelapseFrames;
    const last = frames.length > 0 ? frames[frames.length - 1] : null;
    if (last && last.turn === frame.turn && !state.winnerId) {
      frames[frames.length - 1] = frame;
    } else {
      frames.push(frame);
    }

    if (frames.length > 120) {
      // Keep first & last frames and thin interior frames
      const thinned = [frames[0]];
      for (let i = 1; i < frames.length - 1; i += 2) {
        thinned.push(frames[i]);
      }
      thinned.push(frames[frames.length - 1]);
      state.timelapseFrames = thinned;
    }
    return frame;
  }

  function endTurn(state) {
    if (state.setupPhase) return { ok: false, error: 'Finish Battle Setup before ending turn' };
    if (state.winnerId) return { ok: false, error: 'Game is already over' };

    // Run autonomous Guardian Giants & tick timed supernatural buffs (e.g. 3-turn Famine) for the player finishing their turn!
    const finishingPlayer = getCurrentPlayer(state);
    if (finishingPlayer && finishingPlayer.isBot) {
      forceEmergeBotUnitsFromCaves(state, finishingPlayer.id);
    }
    const giantActions = finishingPlayer ? runAutonomousGiants(state, finishingPlayer.id) : [];
    const expiredBuffs = finishingPlayer ? tickTimedSupernaturalBuffs(state, finishingPlayer.id) : [];
    if (state.winnerId) {
      return { ok: true, wrapped: false, eruptions: [], supernaturalEvent: null, hordeRaid: null, giantActions, expiredBuffs, nextPlayer: finishingPlayer };
    }

    const total = state.players.length;
    let nextIdx = state.currentPlayerIndex;
    let wrapped = false;

    for (let step = 0; step < total; step++) {
      nextIdx = (nextIdx + 1) % total;
      if (nextIdx === 0) wrapped = true;
      if (!state.players[nextIdx].eliminated) break;
    }

    let eruptions = [];
    let supernaturalEvent = null;
    let hordeRaid = null;
    if (wrapped) {
      state.turn += 1;
      tickTrucesOnRoundEnd(state);
      eruptions = processVolcanoEruptions(state);
      if (state.nextSupernaturalTurn && state.turn >= state.nextSupernaturalTurn) {
        supernaturalEvent = triggerSupernaturalEvent(state);
        state.nextSupernaturalTurn = state.turn + 2 + Math.floor(nextRng(state) * 2);
      }
      if (state.nextHordeTurn && state.turn >= state.nextHordeTurn) {
        hordeRaid = processNomadHordeRaid(state);
        state.nextHordeTurn = state.turn + 4 + Math.floor(nextRng(state) * 4); // Every 4-7 turns
      }
      recordTimelapseFrame(state);
    }
    checkWinCondition(state);

    state.currentPlayerIndex = nextIdx;
    if (!state.winnerId) {
      startPlayerTurn(state, state.players[nextIdx].id);
    }
    return { ok: true, wrapped, eruptions, supernaturalEvent, hordeRaid, giantActions, expiredBuffs, nextPlayer: state.players[nextIdx] };
  }

  // ==================== CUSTOM BATTLE SETUP (PLACE CAPITALS) ====================
  function restoreSetupTileSnapshot(state, snap) {
    if (!snap) return;
    const tile = getTile(state, snap.x, snap.y);
    if (!tile) return;
    tile.terrain = snap.terrain;
    tile.objective = snap.objective;
    tile.ownerId = snap.ownerId;
    tile.siteName = snap.siteName;
    if (snap.objective === 'cave') {
      if (!Array.isArray(state.caveCoords)) state.caveCoords = [];
      if (!state.caveCoords.some((c) => c.x === snap.x && c.y === snap.y)) {
        state.caveCoords.push({ x: snap.x, y: snap.y });
      }
      if (MAP.caveSectorKey) {
        if (!state.caveSectors) state.caveSectors = {};
        state.caveSectors[MAP.caveSectorKey(snap.x, snap.y)] = tileKey(snap.x, snap.y);
      }
    }
  }

  function placeSetupCapital(state, playerId, x, y) {
    if (!state || state.setupPhase !== 'placing_capitals') {
      return { ok: false, error: 'Battle Setup capital placement is not active' };
    }
    const player = getPlayer(state, playerId);
    if (!player) return { ok: false, error: 'Invalid player' };
    const tile = getTile(state, x, y);
    if (!tile) return { ok: false, error: 'Invalid tile coordinates' };

    if (tile.objective === 'capital' && tile.ownerId && tile.ownerId !== playerId) {
      return { ok: false, error: 'Another faction already placed a Capital on that tile!' };
    }

    if (player.capitalPos && player.capitalPos.x === x && player.capitalPos.y === y) {
      return {
        ok: true,
        unchanged: true,
        x,
        y,
        allPlaced: state.players.every((p) => Boolean(p.capitalPos)),
      };
    }

    if (!state.setupSnapshots) state.setupSnapshots = {};

    // Restore previous tile if repositioning this faction's Capital before starting
    if (state.setupSnapshots[playerId]) {
      restoreSetupTileSnapshot(state, state.setupSnapshots[playerId]);
      delete state.setupSnapshots[playerId];
    }

    // Save snapshot so user can undo or reposition cleanly during setup
    const prevObjective = tile.objective;
    const prevTerrain = tile.terrain;
    state.setupSnapshots[playerId] = {
      x: tile.x,
      y: tile.y,
      terrain: tile.terrain,
      objective: tile.objective,
      ownerId: tile.ownerId,
      siteName: tile.siteName || null,
    };

    // Overwrite existing terrain & features (e.g. cave, village, volcano, ocean -> Capital on plains)
    if (tile.objective === 'cave') {
      if (Array.isArray(state.caveCoords)) {
        state.caveCoords = state.caveCoords.filter((c) => !(c.x === x && c.y === y));
      }
      if (state.caveSectors && MAP.caveSectorKey) {
        const sk = MAP.caveSectorKey(x, y);
        if (state.caveSectors[sk] === tileKey(x, y)) delete state.caveSectors[sk];
      }
    }
    tile.terrain = 'plains';
    tile.objective = 'capital';
    tile.ownerId = player.id;
    tile.siteName = `${player.name}'s Capital`;
    player.capitalPos = { x, y };

    recomputeAllVisibility(state);
    return {
      ok: true,
      x,
      y,
      overwroteObjective: prevObjective,
      overwroteTerrain: prevTerrain,
      allPlaced: state.players.every((p) => Boolean(p.capitalPos)),
    };
  }

  function clearSetupCapital(state, playerId) {
    if (!state || state.setupPhase !== 'placing_capitals') {
      return { ok: false, error: 'Battle Setup capital placement is not active' };
    }
    const player = getPlayer(state, playerId);
    if (!player) return { ok: false, error: 'Invalid player' };
    if (state.setupSnapshots && state.setupSnapshots[playerId]) {
      restoreSetupTileSnapshot(state, state.setupSnapshots[playerId]);
      delete state.setupSnapshots[playerId];
    }
    player.capitalPos = null;
    recomputeAllVisibility(state);
    return { ok: true };
  }

  function finalizeBattleSetup(state, opts) {
    if (!state || state.setupPhase !== 'placing_capitals') {
      return { ok: false, error: 'Battle Setup is not active' };
    }
    const missing = state.players.find((p) => !p.capitalPos);
    if (missing) {
      return { ok: false, error: `Place ${missing.name}'s Capital before starting the battle!` };
    }

    if (opts && opts.noFog !== undefined) {
      state.noFog = Boolean(opts.noFog);
    }
    state.setupPhase = null;
    state.setupSnapshots = null;

    const kingQueue = [];
    const adjDirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

    state.players.forEach((player, idx) => {
      const faction = DATA.FACTIONS[player.factionId] || DATA.FACTIONS.denmark;
      const cap = player.capitalPos;

      // Ensure at least one walkable open land tile beside the Capital for the starting Vanguard Scout
      let scoutTile = null;
      for (const [dx, dy] of adjDirs) {
        const nt = getTile(state, cap.x + dx, cap.y + dy);
        if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && nt.objective !== 'capital' && !getUnitAt(state, nt.x, nt.y)) {
          scoutTile = nt;
          break;
        }
      }
      if (!scoutTile) {
        // If Capital was placed surrounded by ocean/volcanoes, carve a single adjacent landing tile
        for (const [dx, dy] of adjDirs) {
          const nt = getTile(state, cap.x + dx, cap.y + dy);
          if (nt && nt.objective !== 'capital' && !getUnitAt(state, nt.x, nt.y)) {
            if (nt.objective === 'cave' && Array.isArray(state.caveCoords)) {
              state.caveCoords = state.caveCoords.filter((c) => !(c.x === nt.x && c.y === nt.y));
            }
            nt.terrain = 'plains';
            nt.objective = null;
            nt.ownerId = null;
            scoutTile = nt;
            break;
          }
        }
      }

      const platX = scoutTile ? scoutTile.x : cap.x;
      const platY = scoutTile ? scoutTile.y : cap.y;
      const autoScoutName = faction.platoonNames[(idx + Math.abs(state.seed)) % faction.platoonNames.length];
      const unit = createUnitObject(state, player, {
        classId: 'vanguard',
        name: autoScoutName,
        x: platX,
        y: platY,
        officerBuff: 'sight',
        godId: 'apollo',
        readyImmediately: true,
      });
      state.units.push(unit);
      kingQueue.push({ player, faction, x: cap.x, y: cap.y });
    });

    for (const kq of kingQueue) {
      const kName = (kq.faction.kingNames && kq.faction.kingNames[0]) || `King of ${kq.faction.name}`;
      const king = createUnitObject(state, kq.player, {
        classId: 'king',
        name: kName,
        x: kq.x,
        y: kq.y,
        readyImmediately: true,
      });
      state.units.push(king);
    }

    // Reset explored fog from the setup preview so Fog of War starts fresh (or reveals all if noFog is true)
    for (const p of state.players) {
      state.explored[p.id] = {};
      state.visible[p.id] = {};
    }
    recomputeAllVisibility(state);

    addLog(
      state,
      `⚔️ Custom Battle Setup complete! (${state.noFog ? 'No Fog — Full Map Visible' : 'Fog of War Enabled'})`,
      'turn'
    );
    addLog(state, `--- ${state.players[0].name}'s Turn (Turn 1) ---`, 'turn');
    recordTimelapseFrame(state);
    return { ok: true, noFog: state.noFog };
  }

  function createGame(config) {
    const isBattleSetup = Boolean(config.customBattleSetup);
    let mapMode = config.mapMode || 'expanding';
    if (isBattleSetup && mapMode === 'expanding') {
      // Battle Setup is strictly for fixed-size maps
      mapMode = 'medium';
    }
    const terrainPref = config.terrainPref || 'balanced';
    const boundedHalf = mapMode === 'small' ? 8 : mapMode === 'medium' ? 12 : mapMode === 'large' ? 16 : 12;
    const seed = config.seed !== undefined ? config.seed : Math.floor(Math.random() * 1000000000);

    const state = {
      version: 1,
      seed,
      rngState: (seed ^ 0x9e3779b9) >>> 0,
      mapMode,
      terrainPref,
      boundedHalf,
      winCondition: config.winCondition || 'conquest',
      maxTurns: config.maxTurns || 25,
      customBattleSetup: isBattleSetup,
      setupPhase: isBattleSetup ? 'placing_capitals' : null,
      noFog: Boolean(config.noFog),
      setupSnapshots: isBattleSetup ? {} : null,
      turn: 1,
      currentPlayerIndex: 0,
      winnerId: null,
      winReason: '',
      allHumansDefeated: false,
      spectatorMode: false,
      unitSeq: 0,
      eventSeq: 0,
      historySeq: 0,
      encounterSeq: 0,
      supernaturalSeq: 0,
      hordeSeq: 0,
      caveRollSeq: 0,
      humanCaveMazeDone: false,
      truceSeq: 0,
      truces: [],
      truceProposals: [],
      truceBotCooldowns: {},
      nextSupernaturalTurn: 2,
      nextHordeTurn: 4,
      bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
      chunks: {},
      tiles: {},
      mountainRanges: [],
      underworlds: {},
      rangeTileIndex: {},
      mountainRangeSectors: {},
      caveCoords: [],
      caveSectors: {},
      players: [],
      units: [],
      explored: {},
      visible: {},
      logs: [],
      recentEvents: [],
      turnHistory: [],
      timelapseFrames: [],
      pendingEncounters: [],
      pendingSupernatural: [],
      pendingHordeRaids: [],
      pendingCaveRolls: [],
    };
    state.nextSupernaturalTurn = 2 + Math.floor(nextRng(state) * 2); // First event on Turn 2 or 3
    state.nextHordeTurn = 4 + Math.floor(nextRng(state) * 4);        // First Horde Raid on Turn 4-7

    const playerConfigs = config.players || [
      { name: 'Commander', factionId: 'denmark', isBot: false },
      { name: 'Bot Marcus', factionId: 'romans', isBot: true, botDifficulty: 'medium' },
    ];

    const spawns = isBattleSetup ? [] : MAP.computeSpawnPositions(playerConfigs.length, mapMode, boundedHalf);
    state.volcanoClusters = MAP.computeLimitedVolcanoClusters(seed, terrainPref, mapMode, boundedHalf, spawns);

    // Pre-generate central chunks
    if (mapMode === 'expanding') {
      MAP.ensureChunksAround(state, 0, 0, 10, spawns);
    } else {
      MAP.ensureChunksAround(state, 0, 0, boundedHalf + 2, spawns);
    }

    if (isBattleSetup) {
      playerConfigs.forEach((pc, idx) => {
        const faction = DATA.FACTIONS[pc.factionId] || DATA.FACTIONS.denmark;
        const diff = ['easy', 'medium', 'hard', 'super'].includes(pc.botDifficulty) ? pc.botDifficulty : 'medium';
        const player = {
          id: `p${idx + 1}`,
          name: (pc.name || `${faction.name} ${idx + 1}`).trim(),
          factionId: faction.id,
          teamId: pc.teamId ? String(pc.teamId) : null,
          isBot: Boolean(pc.isBot),
          botDifficulty: diff,
          gold: 8,
          platoonsBuilt: 1,
          generalCrafted: false,
          generalFallen: false,
          generalCooldown: 0,
          generalsCraftedCount: 0,
          usedNegativeEvents: [],
          consecutiveNegatives: 0,
          lastSupernaturalEventId: null,
          eliminated: false,
          eliminatedTurn: null,
          kills: 0,
          giantsSpawned: 0,
          tilesMoved: 0,
          kingsCaptured: 0,
          capitalsCaptured: 0,
          villagesCaptured: 0,
          goldEarned: 0,
          relicsClaimed: 0,
          capitalPos: null,
        };
        state.players.push(player);
        state.explored[player.id] = {};
        state.visible[player.id] = {};
      });

      assignPlayerPalettes(state.players);

      if (MAP.initWorldFeatures) {
        MAP.initWorldFeatures(state, []);
      }
      if (MAP.ensureStartingCaveNearMountains) {
        MAP.ensureStartingCaveNearMountains(state);
      }
      recomputeAllVisibility(state);
      addLog(state, `🎯 Battle Setup Mode: Click anywhere on the map to place each faction's starting Capital!`, 'turn');
      return state;
    }

    const kingQueue = [];

    playerConfigs.forEach((pc, idx) => {
      const faction = DATA.FACTIONS[pc.factionId] || DATA.FACTIONS.denmark;
      const diff = ['easy', 'medium', 'hard', 'super'].includes(pc.botDifficulty) ? pc.botDifficulty : 'medium';
      const player = {
        id: `p${idx + 1}`,
        name: (pc.name || `${faction.name} ${idx + 1}`).trim(),
        factionId: faction.id,
        teamId: pc.teamId ? String(pc.teamId) : null,
        isBot: Boolean(pc.isBot),
        botDifficulty: diff,
        gold: 8,
        platoonsBuilt: 1,
        generalCrafted: false,
        generalFallen: false,
        generalCooldown: 0,
        generalsCraftedCount: 0,
        usedNegativeEvents: [],
        consecutiveNegatives: 0,
        lastSupernaturalEventId: null,
        eliminated: false,
        eliminatedTurn: null,
        kills: 0,
        giantsSpawned: 0,
        tilesMoved: 0,
        kingsCaptured: 0,
        capitalsCaptured: 0,
        villagesCaptured: 0,
        goldEarned: 0,
        relicsClaimed: 0,
        capitalPos: { x: spawns[idx].x, y: spawns[idx].y },
      };
      state.players.push(player);
      state.explored[player.id] = {};
      state.visible[player.id] = {};

      MAP.carveStartingArea(state, spawns[idx].x, spawns[idx].y, player.id, player.factionId, player.isBot);
      const startCapTile = getTile(state, spawns[idx].x, spawns[idx].y);
      if (startCapTile) startCapTile.siteName = `${player.name}'s Capital`;

      // Place starting Vanguard Scout platoon on an open tile right beside the Capital (so the King can guard the Capital!)
      let platX = spawns[idx].x;
      let platY = spawns[idx].y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
        const nt = getTile(state, spawns[idx].x + dx, spawns[idx].y + dy);
        if (nt && nt.terrain !== 'ocean' && nt.terrain !== 'volcano' && !getUnitAt(state, nt.x, nt.y)) {
          platX = nt.x;
          platY = nt.y;
          break;
        }
      }

      const startClass = pc.startClassId && DATA.CLASSES[pc.startClassId] ? pc.startClassId : 'vanguard';
      const safeClass = (DATA.CLASSES[startClass].factionOnly && DATA.CLASSES[startClass].factionOnly !== player.factionId) || DATA.CLASSES[startClass].isKing || DATA.CLASSES[startClass].isGeneral
        ? 'vanguard'
        : startClass;

      const autoScoutName = faction.platoonNames[(idx + Math.abs(seed)) % faction.platoonNames.length];
      const unit = createUnitObject(state, player, {
        classId: safeClass,
        name: pc.startPlatoonName || autoScoutName,
        x: platX,
        y: platY,
        officerBuff: pc.startOfficerBuff || 'sight',
        godId: pc.startGodId || 'apollo',
        readyImmediately: true,
      });
      state.units.push(unit);

      kingQueue.push({ player, faction, x: spawns[idx].x, y: spawns[idx].y });
    });

    assignPlayerPalettes(state.players);

    // Spawn each faction's Royal King at their Capital!
    for (const kq of kingQueue) {
      const kName = (kq.faction.kingNames && kq.faction.kingNames[0]) || `King of ${kq.faction.name}`;
      const king = createUnitObject(state, kq.player, {
        classId: 'king',
        name: kName,
        x: kq.x,
        y: kq.y,
        readyImmediately: true,
      });
      state.units.push(king);
    }

    // Build structured Mountain Ranges (with Mount Olympus, Underworld Tunnels & embedded volcanoes), Gold Caves, and Whirlpools!
    if (MAP.initWorldFeatures) {
      MAP.initWorldFeatures(state, spawns);
    }
    if (MAP.ensureStartingCaveNearMountains) {
      MAP.ensureStartingCaveNearMountains(state);
    }

    recomputeAllVisibility(state);
    addLog(state, `Welcome to Realms of Command! Protect your King & conquer the frontier!`, 'turn');
    addLog(state, `--- ${state.players[0].name}'s Turn (Turn 1) ---`, 'turn');
    recordTimelapseFrame(state);

    return state;
  }

  function areAllies(state, playerAOrId, playerBOrId) {
    const pA = typeof playerAOrId === 'string' ? getPlayer(state, playerAOrId) : playerAOrId;
    const pB = typeof playerBOrId === 'string' ? getPlayer(state, playerBOrId) : playerBOrId;
    if (!pA || !pB) return false;
    if (pA.id === pB.id) return true;
    return Boolean(pA.teamId && pB.teamId && String(pA.teamId) === String(pB.teamId));
  }

  function areEnemies(state, playerAOrId, playerBOrId) {
    const pA = typeof playerAOrId === 'string' ? getPlayer(state, playerAOrId) : playerAOrId;
    const pB = typeof playerBOrId === 'string' ? getPlayer(state, playerBOrId) : playerBOrId;
    if (!pA || !pB) return false;
    return !areAllies(state, pA, pB);
  }

  function trucePairKey(idA, idB) {
    return String(idA) < String(idB) ? `${idA}|${idB}` : `${idB}|${idA}`;
  }

  function getActiveTruce(state, idA, idB) {
    if (!state || !Array.isArray(state.truces) || !idA || !idB || idA === idB) return null;
    const pk = trucePairKey(idA, idB);
    return state.truces.find((t) => t && t.turnsRemaining > 0 && t.pairKey === pk) || null;
  }

  function haveTruce(state, idA, idB) {
    return Boolean(getActiveTruce(state, idA, idB));
  }

  function getPlayerActiveTruces(state, playerId) {
    if (!state || !Array.isArray(state.truces) || !playerId) return [];
    return state.truces.filter((t) => t && t.turnsRemaining > 0 && (t.p1 === playerId || t.p2 === playerId));
  }

  function cannotAttackEachOther(state, idA, idB) {
    return areAllies(state, idA, idB) || haveTruce(state, idA, idB);
  }

  function evaluateBotTruceDecision(state, botPlayer, otherPlayer) {
    if (!state || !botPlayer || !otherPlayer) return false;
    const alive = state.players.filter((p) => !p.eliminated);
    const botUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === botPlayer.id);
    const otherUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === otherPlayer.id);

    // SUPER BOT uses ruthless realpolitik diplomacy:
    // Accepts when fighting multiple fronts or outnumbered (to farm +15% Trade Gold & isolate one foe);
    // Declines when winning a 1v1 or when the proposer's King/Capital is in striking distance!
    if (botPlayer.botDifficulty === 'super') {
      const enemyFactions = alive.filter(
        (p) => p.id !== botPlayer.id && !areAllies(state, p.id, botPlayer.id)
      );
      if (enemyFactions.length <= 1) {
        return botUnits.length + 2 < otherUnits.length;
      }
      const otherKing = otherUnits.find((u) => u.isKing);
      const nearKill = otherKing && botUnits.some((u) => chebyshev(u.x, u.y, otherKing.x, otherKing.y) <= 4);
      if (nearKill) return false;
      return enemyFactions.length >= 2 && botUnits.length <= otherUnits.length + 1;
    }

    let chance = alive.length >= 3 ? 0.6 : 0.3;
    if (botUnits.length < otherUnits.length) chance += 0.15;
    if (botUnits.length > otherUnits.length + 2 && alive.length <= 2) chance -= 0.25;
    return nextRng(state) < Math.max(0.1, Math.min(0.85, chance));
  }

  function canOfferTruce(state, fromId, toId) {
    if (!state || state.setupPhase || state.winnerId) return { ok: false, reason: 'Match not active' };
    const fromP = getPlayer(state, fromId);
    const toP = getPlayer(state, toId);
    if (!fromP || !toP || fromP.eliminated || toP.eliminated) return { ok: false, reason: 'Invalid faction' };
    if (fromId === toId) return { ok: false, reason: 'Cannot offer truce to yourself' };
    if (areAllies(state, fromId, toId)) return { ok: false, reason: 'Already allied teammates' };
    if (haveTruce(state, fromId, toId)) return { ok: false, reason: 'Truce already active' };
    const proposals = state.truceProposals || [];
    const pk = trucePairKey(fromId, toId);
    if (proposals.some((pr) => trucePairKey(pr.fromId, pr.toId) === pk)) {
      return { ok: false, reason: 'Truce offer already pending' };
    }
    if (fromP.isBot) {
      const cdKey = `${fromId}|${toId}`;
      const cdTurn = (state.truceBotCooldowns && state.truceBotCooldowns[cdKey]) || 0;
      if (state.turn < cdTurn) {
        return { ok: false, reason: `Bot truce cooldown (${cdTurn - state.turn}t remaining)` };
      }
    }
    return { ok: true };
  }

  function createTruceRecord(state, idA, idB) {
    if (!Array.isArray(state.truces)) state.truces = [];
    if (typeof state.truceSeq !== 'number') state.truceSeq = 0;
    const pA = getPlayer(state, idA);
    const pB = getPlayer(state, idB);
    const truce = {
      id: `truce_${++state.truceSeq}`,
      pairKey: trucePairKey(idA, idB),
      p1: idA,
      p2: idB,
      turnsRemaining: 5,
      startedTurn: state.turn || 1,
      renewBy: {},
      willExpire: false,
    };
    state.truces.push(truce);
    addLog(state, `🕊️ TRUCE SIGNED! ${pA ? pA.name : idA} & ${pB ? pB.name : idB} agreed to 5 turns of peace (+15% Trade Gold)!`, 'objective');
    return truce;
  }

  function offerTruce(state, fromId, toId) {
    const chk = canOfferTruce(state, fromId, toId);
    if (!chk.ok) return { ok: false, error: chk.reason };
    const fromP = getPlayer(state, fromId);
    const toP = getPlayer(state, toId);
    if (toP.isBot) {
      const accepted = evaluateBotTruceDecision(state, toP, fromP);
      if (accepted) {
        const truce = createTruceRecord(state, fromId, toId);
        return { ok: true, status: 'accepted', truce };
      }
      addLog(state, `⚔️ ${toP.name} declined ${fromP.name}'s truce offer.`, 'objective');
      return { ok: true, status: 'declined' };
    }
    if (!Array.isArray(state.truceProposals)) state.truceProposals = [];
    if (typeof state.truceSeq !== 'number') state.truceSeq = 0;
    const proposal = {
      id: `prop_${++state.truceSeq}`,
      fromId,
      toId,
      createdTurn: state.turn || 1,
    };
    state.truceProposals.push(proposal);
    addLog(state, `🕊️ ${fromP.name} offered a 5-turn Diplomatic Truce to ${toP.name}!`, 'objective');
    return { ok: true, status: 'pending', proposal };
  }

  function respondTruceProposal(state, proposalId, playerId, accept) {
    if (!state || !Array.isArray(state.truceProposals)) return { ok: false, error: 'Proposal not found' };
    const idx = state.truceProposals.findIndex((p) => p.id === proposalId);
    if (idx === -1) return { ok: false, error: 'Proposal not found' };
    const prop = state.truceProposals[idx];
    if (prop.toId !== playerId) return { ok: false, error: 'Not your proposal to answer' };
    state.truceProposals.splice(idx, 1);

    const fromP = getPlayer(state, prop.fromId);
    const toP = getPlayer(state, prop.toId);
    if (accept) {
      const truce = createTruceRecord(state, prop.fromId, prop.toId);
      return { ok: true, status: 'accepted', truce };
    }
    if (fromP && fromP.isBot) {
      if (!state.truceBotCooldowns) state.truceBotCooldowns = {};
      state.truceBotCooldowns[`${prop.fromId}|${prop.toId}`] = (state.turn || 1) + 5;
    }
    addLog(state, `⚔️ ${toP ? toP.name : playerId} declined ${fromP ? fromP.name : prop.fromId}'s truce offer.`, 'objective');
    return { ok: true, status: 'declined' };
  }

  function respondTruceRenewal(state, truceId, playerId, renew) {
    if (!state || !Array.isArray(state.truces)) return { ok: false, error: 'Truce not found' };
    const truce = state.truces.find((t) => t.id === truceId);
    if (!truce || truce.turnsRemaining !== 1) return { ok: false, error: 'Truce is not on its final turn' };
    if (truce.p1 !== playerId && truce.p2 !== playerId) return { ok: false, error: 'Not a party to this truce' };

    if (!truce.renewBy) truce.renewBy = {};
    truce.renewBy[playerId] = renew ? 'renew' : 'expire';

    const otherId = truce.p1 === playerId ? truce.p2 : truce.p1;
    const pSelf = getPlayer(state, playerId);
    const pOther = getPlayer(state, otherId);
    if (pOther && pOther.isBot && !truce.renewBy[otherId]) {
      const botRenew = evaluateBotTruceDecision(state, pOther, pSelf);
      truce.renewBy[otherId] = botRenew ? 'renew' : 'expire';
    }

    const d1 = truce.renewBy[truce.p1];
    const d2 = truce.renewBy[truce.p2];
    if (d1 === 'renew' && d2 === 'renew') {
      truce.turnsRemaining += 5;
      truce.renewBy = {};
      truce.willExpire = false;
      addLog(state, `🕊️ TRUCE RENEWED! ${pSelf ? pSelf.name : playerId} & ${pOther ? pOther.name : otherId} extended peace by 5 more turns!`, 'objective');
      return { ok: true, status: 'renewed', truce };
    }
    if (d1 === 'expire' || d2 === 'expire') {
      truce.willExpire = true;
      addLog(state, `⚔️ ${pSelf ? pSelf.name : playerId} & ${pOther ? pOther.name : otherId}'s truce will expire at the end of this turn.`, 'objective');
      return { ok: true, status: 'expiring', truce };
    }
    return { ok: true, status: 'waiting', truce };
  }

  function tickTrucesOnRoundEnd(state) {
    if (!state) return;
    if (Array.isArray(state.truceProposals)) {
      state.truceProposals = state.truceProposals.filter((pr) => {
        const a = getPlayer(state, pr.fromId);
        const b = getPlayer(state, pr.toId);
        return a && b && !a.eliminated && !b.eliminated;
      });
    }
    if (!Array.isArray(state.truces)) return;
    const kept = [];
    for (const t of state.truces) {
      const a = getPlayer(state, t.p1);
      const b = getPlayer(state, t.p2);
      if (!a || !b || a.eliminated || b.eliminated) continue;
      t.turnsRemaining -= 1;
      if (t.turnsRemaining > 0) {
        kept.push(t);
      } else {
        addLog(state, `⌛ Diplomatic truce between ${a.name} & ${b.name} has expired.`, 'objective');
      }
    }
    state.truces = kept;
  }

  function assignPlayerPalettes(players) {
    if (!Array.isArray(players) || players.length === 0) return;
    const altPool = Array.isArray(DATA.PLAYER_ALT_PALETTES) && DATA.PLAYER_ALT_PALETTES.length
      ? DATA.PLAYER_ALT_PALETTES
      : [
          { color: '#7c3aed', colorLight: '#a78bfa', colorDark: '#4c1d95' },
          { color: '#db2777', colorLight: '#f472b6', colorDark: '#831843' },
          { color: '#0891b2', colorLight: '#38bdf8', colorDark: '#164e63' },
          { color: '#65a30d', colorLight: '#a3e635', colorDark: '#365314' },
          { color: '#4338ca', colorLight: '#818cf8', colorDark: '#1e1b4b' },
          { color: '#0d9488', colorLight: '#2dd4bf', colorDark: '#134e4a' },
        ];
    const seenFactions = new Set();
    const usedColors = new Set();

    // Reserve canonical colors for each faction's first occurrence
    for (const p of players) {
      if (!p) continue;
      const base = DATA.FACTIONS[p.factionId] || DATA.FACTIONS.denmark;
      if (!seenFactions.has(base.id)) {
        seenFactions.add(base.id);
        usedColors.add(base.color.toLowerCase());
      }
    }

    const assignedFactions = new Set();
    let fallbackIdx = 0;
    for (const p of players) {
      if (!p) continue;
      const base = DATA.FACTIONS[p.factionId] || DATA.FACTIONS.denmark;
      if (!assignedFactions.has(base.id)) {
        assignedFactions.add(base.id);
        p.color = base.color;
        p.colorLight = base.colorLight;
        p.colorDark = base.colorDark;
      } else {
        let chosen = altPool.find((pal) => !usedColors.has(pal.color.toLowerCase()));
        if (!chosen) {
          chosen = altPool[fallbackIdx % altPool.length];
          fallbackIdx++;
        }
        usedColors.add(chosen.color.toLowerCase());
        p.color = chosen.color;
        p.colorLight = chosen.colorLight;
        p.colorDark = chosen.colorDark;
      }
    }
  }

  function getPlayerFactionTheme(state, playerOrId) {
    const player = typeof playerOrId === 'string' ? getPlayer(state, playerOrId) : playerOrId;
    const base = (player && DATA.FACTIONS[player.factionId]) || DATA.FACTIONS.denmark;
    if (!player) return base;
    if (!player.color && state && Array.isArray(state.players)) {
      assignPlayerPalettes(state.players);
    }
    if (player.color) {
      return Object.assign({}, base, {
        color: player.color,
        colorLight: player.colorLight || base.colorLight,
        colorDark: player.colorDark || base.colorDark,
      });
    }
    return base;
  }

  return {
    chebyshev,
    getPlayer,
    areAllies,
    areEnemies,
    getActiveTruce,
    haveTruce,
    getPlayerActiveTruces,
    cannotAttackEachOther,
    canOfferTruce,
    offerTruce,
    respondTruceProposal,
    respondTruceRenewal,
    getPlayerFactionTheme,
    getCurrentPlayer,
    getUnit,
    getUnitWorldId,
    isUnitInAnyCave,
    getWorldTiles,
    getWorldVisible,
    getWorldExplored,
    getUnitAt,
    getUnitsInCave,
    getTile,
    getPlayerGeneral,
    getGeneralPower,
    getPlayerOwnedObjectives,
    getPrimaryCapitalTile,
    getJailedKingsAt,
    computePlayerIncome,
    computePlayerScore,
    getRankings,
    enableSpectatorMode,
    getUnitStats,
    getTerrainMoveCost,
    getTerrainDefenseBonus,
    getShipCostForUnit,
    getAdjacentOceanTiles,
    canEmbarkShip,
    embarkShip,
    getReachableTiles,
    getActiveHumanCount,
    shouldUseCaveClimb,
    enterUnderworld,
    abortCavePassage,
    canExitUnderworld,
    exitUnderworld,
    completeCaveDungeon,
    processCaveEmergences,
    resolveBossTrial,
    getUnitTrialPower,
    canUseTrialPower,
    useTrialPower,
    getHadesDrainFootprint,
    canUseHadesPower,
    useHadesPower,
    moveUnit,
    canRecover,
    recoverUnit,
    canEnterCave,
    enterCave,
    resolveCaveRoll,
    recomputeVisibility,
    recomputeAllVisibility,
    canAttackTarget,
    previewCombat,
    attackUnit,
    spyAction,
    getSabotageTargets,
    sabotageAction,
    getHealTargets,
    healAction,
    canUseGodPower,
    useGodPower,
    getEnlistSpawnTiles,
    getBatchSpawnTiles,
    nameObjective,
    enlistPlatoon,
    canCraftGeneral,
    craftGeneral,
    processVolcanoEruptions,
    checkTerrainEncounters,
    resolveEncounter,
    triggerSupernaturalEvent,
    consumeSupernaturalEvent,
    consumeGeneralDeath,
    spawnGuardianGiant,
    reassignGiant,
    runAutonomousGiants,
    tickTimedSupernaturalBuffs,
    processNomadHordeRaid,
    resolveHordeDefense,
    consumeHordeRaid,
    placeSetupCapital,
    clearSetupCapital,
    finalizeBattleSetup,
    resignPlayer,
    endTurn,
    createGame,
    recordTimelapseFrame,
    getVisibleRecapEvents,
  };
});
