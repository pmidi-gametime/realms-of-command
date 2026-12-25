(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./data.js'), require('./mapGen.js'), require('./gameEngine.js'));
  } else {
    root.RoC = root.RoC || {};
    root.RoC.AI = factory(root.RoC.DATA, root.RoC.MAP, root.RoC.ENGINE);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA, MAP, ENGINE) {
  const { tileKey } = MAP;

  // ==================== SHARED TEAM & GEOMETRY HELPERS ====================

  function isTeammate(state, playerAId, playerBId) {
    return Boolean(playerAId && playerBId && playerAId !== playerBId && ENGINE.areAllies(state, playerAId, playerBId));
  }

  // Requirement 1: NEVER occupy any teammate's Capital or Frontier Village!
  function isTeammateSettlementTile(state, playerId, tile) {
    if (!tile || !tile.objective || !tile.ownerId) return false;
    if (tile.objective !== 'capital' && tile.objective !== 'village') return false;
    return isTeammate(state, tile.ownerId, playerId);
  }

  function getTeammateSettlements(state, playerId) {
    const out = [];
    for (const tk in state.tiles) {
      const t = state.tiles[tk];
      if (isTeammateSettlementTile(state, playerId, t)) out.push(t);
    }
    return out;
  }

  function getTeammateUnits(state, playerId, wid) {
    return state.units.filter(
      (u) =>
        u.hp > 0 &&
        !u.inCave &&
        isTeammate(state, u.ownerId, playerId) &&
        ENGINE.getUnitWorldId(u) === wid
    );
  }

  function getVisibleEnemies(state, playerId, wid) {
    const worldVis = ENGINE.getWorldVisible(state, playerId, wid);
    return state.units.filter(
      (e) =>
        e.hp > 0 &&
        !e.inCave &&
        !e.inShip &&
        !ENGINE.cannotAttackEachOther(state, e.ownerId, playerId) &&
        ENGINE.getUnitWorldId(e) === wid &&
        worldVis[tileKey(e.x, e.y)]
    );
  }

  // Health-ratio tier helper matching ENGINE.getHealthAttackMultiplier
  function hpTier(hp, maxHp) {
    const pct = hp / Math.max(1, maxHp);
    if (pct >= 0.75) return 3; // 100% ATK
    if (pct >= 0.50) return 2; // 75% ATK
    if (pct >= 0.20) return 1; // 60% ATK
    return 0;                  // 30% ATK
  }

  // Exact non-mutating combat simulation from a hypothetical attacker position (fromX, fromY)
  function simulateAttackFromTile(state, attacker, defender, fromX, fromY, wid) {
    if (!attacker || !defender || attacker.hp <= 0 || defender.hp <= 0) return null;
    if (attacker.inShip || defender.inShip || attacker.inCave || defender.inCave) return null;
    if (ENGINE.cannotAttackEachOther(state, attacker.ownerId, defender.ownerId)) return null;
    if (ENGINE.getUnitWorldId(defender) !== wid) return null;

    const aStats = ENGINE.getUnitStats(state, attacker);
    const dist = ENGINE.chebyshev(fromX, fromY, defender.x, defender.y);
    if (dist < 1 || dist > aStats.range) return null;

    const dStats = ENGINE.getUnitStats(state, defender);
    const aTile = ENGINE.getTile(state, fromX, fromY, wid);
    const dTile = ENGINE.getTile(state, defender.x, defender.y, wid);
    const aClass = DATA.CLASSES[attacker.classId];
    const dClass = DATA.CLASSES[defender.classId];
    const aPlayer = ENGINE.getPlayer(state, attacker.ownerId);
    const aFaction = DATA.FACTIONS[aPlayer.factionId];

    const terrainDef = ENGINE.getTerrainDefenseBonus(state, defender, dTile);
    const totalDef = dStats.defense + terrainDef;

    const fromCover = Boolean(aTile && DATA.TERRAINS[aTile.terrain] && DATA.TERRAINS[aTile.terrain].ambush);
    const isHiddenFromDefender = !(attacker.revealedTo && attacker.revealedTo[defender.ownerId]);
    const ambush = Boolean(fromCover || isHiddenFromDefender);
    const ambushMult = ambush ? (aStats.infiltration >= 3 || aFaction.traits.shadowDoctrine ? 1.35 : 1.2) : 1.0;

    const siegeBonus = Boolean(
      aClass.siegeBonus && (defender.classId === 'shieldwall' || (dTile && dTile.objective))
    );
    const siegeMult = siegeBonus ? 1.4 : 1.0;

    const atkPower = ENGINE.getGeneralPower(attacker);
    const chargeBonus = (atkPower && atkPower.chargeBonus) || 0;

    const isNormalBow =
      !attacker.isGeneral &&
      !attacker.isKing &&
      !attacker.isGiant &&
      attacker.classId !== 'siege' &&
      (aClass.isRanged || dist > 1);
    const bowMult = isNormalBow ? 0.8 : 1.0;

    const rawDamage = aStats.attack * 2.2 - totalDef * 0.72 + chargeBonus;
    const damage = Math.max(2, Math.round(rawDamage * ambushMult * siegeMult * bowMult));

    const canCounter = defender.hp > damage && dist <= dStats.range;
    let counterDamage = 0;
    if (canCounter) {
      const aTerrainDef = ENGINE.getTerrainDefenseBonus(state, attacker, aTile);
      // Include adjacent friendly/allied General auraDefense at hypothetical tile (fromX, fromY)
      let auraDef = 0;
      const ownGen = ENGINE.getPlayerGeneral(state, attacker.ownerId);
      if (ownGen && ownGen.id !== attacker.id && ENGINE.getUnitWorldId(ownGen) === wid) {
        const gp = ENGINE.getGeneralPower(ownGen);
        if (gp && gp.auraDefense && ENGINE.chebyshev(fromX, fromY, ownGen.x, ownGen.y) <= 1) {
          auraDef = gp.auraDefense;
        }
      }
      const aTotalDef = aStats.defense + aTerrainDef + auraDef;
      const isNormalBowCounter =
        !defender.isGeneral &&
        !defender.isKing &&
        !defender.isGiant &&
        defender.classId !== 'siege' &&
        (dClass.isRanged || dist > 1);
      const counterBowMult = isNormalBowCounter ? 0.8 : 1.0;
      const rawCounter = (dStats.attack * 1.7 - aTotalDef * 0.65) * 0.75;
      counterDamage = Math.max(1, Math.round(rawCounter * counterBowMult));
    }

    const oldTier = hpTier(defender.hp, defender.maxHp);
    const newTier = hpTier(Math.max(0, defender.hp - damage), defender.maxHp);

    return {
      damage,
      counterDamage,
      canCounter,
      ambush,
      siegeBonus,
      dist,
      killsDefender: defender.hp <= damage,
      killsAttacker: canCounter && attacker.hp <= counterDamage,
      droppedTier: Math.max(0, oldTier - newTier),
      capturesSettlementOnKill: Boolean(
        defender.hp <= damage &&
          dist === 1 &&
          dTile &&
          (dTile.objective === 'capital' || dTile.objective === 'village' || dTile.objective === 'forge') &&
          !(dTile.ownerId && ENGINE.cannotAttackEachOther(state, dTile.ownerId, attacker.ownerId))
      ),
    };
  }

  // Estimate worst-case incoming enemy damage next turn if `unit` stands on (x, y)
  function computeEnemyThreatAt(state, player, unit, x, y, wid, enemies) {
    const tile = ENGINE.getTile(state, x, y, wid);
    const uStats = ENGINE.getUnitStats(state, unit);
    const tDef = tile ? ENGINE.getTerrainDefenseBonus(state, unit, tile) : 0;
    const totalDef = uStats.defense + tDef;
    let totalThreat = 0;
    let threatCount = 0;

    for (const e of enemies) {
      const eStats = ENGINE.getUnitStats(state, e);
      const dist = ENGINE.chebyshev(x, y, e.x, e.y);
      const reach = eStats.speed + eStats.range;
      if (dist <= reach) {
        const eCls = DATA.CLASSES[e.classId];
        const isBow = !e.isGeneral && !e.isKing && !e.isGiant && e.classId !== 'siege' && eCls.isRanged;
        const mult = isBow ? 0.8 : 1.0;
        const est = Math.max(2, Math.round((eStats.attack * 2.2 - totalDef * 0.72) * mult));
        // Closer threats (already in attack range or 1 step away) weigh more heavily
        const proximityWeight = dist <= eStats.range ? 1.0 : dist <= eStats.range + 1 ? 0.85 : 0.65;
        totalThreat += est * proximityWeight;
        threatCount++;
      }
    }
    return { totalThreat, threatCount };
  }

  // Requirement 2: Allied Team Coordination Score (Anti-crowding, Flanking, Screening, Retreat-into-Ambush, Ally Capture Respect)
  function computeTeamSynergyScore(state, player, unit, cx, cy, tile, enemies, teammates, teammateSettlements, diff) {
    if (teammates.length === 0 && teammateSettlements.length === 0) return 0;
    const isSuper = diff === 'super';
    const isHard = diff === 'hard' || isSuper;
    const weight = isSuper ? 1.35 : isHard ? 1.0 : 0.75;
    const cls = DATA.CLASSES[unit.classId];
    let score = 0;

    // 1. Keep teammate Capital/Village 1-tile spawn rings clear unless actively defending them!
    for (const ts of teammateSettlements) {
      const d = ENGINE.chebyshev(cx, cy, ts.x, ts.y);
      if (d === 1) {
        const enemyThreateningSite = enemies.some((e) => ENGINE.chebyshev(e.x, e.y, ts.x, ts.y) <= 2);
        if (!enemyThreateningSite) {
          score -= 40 * weight;
        } else {
          // Defending a threatened teammate Capital/Village is heroic!
          score += 30 * weight;
        }
      }
    }

    // 2. Anti-crowding: don't bunch up on top of healthy teammates when marching across open space
    let adjTeammates = 0;
    for (const ally of teammates) {
      if (ENGINE.chebyshev(cx, cy, ally.x, ally.y) === 1) adjTeammates++;
    }
    const nearEnemy = enemies.some((e) => ENGINE.chebyshev(cx, cy, e.x, e.y) <= 2);
    if (adjTeammates > 0 && unit.classId !== 'medics' && unit.classId !== 'shieldwall' && !nearEnemy) {
      score -= adjTeammates * 14 * weight;
    }

    // 3. Pincer / Flanking Maneuvers: engage enemies from the OPPOSITE side of an engaged teammate!
    if (!unit.isKing && unit.classId !== 'medics') {
      for (const e of enemies) {
        const dBot = ENGINE.chebyshev(cx, cy, e.x, e.y);
        if (dBot < 1 || dBot > 3) continue;
        for (const ally of teammates) {
          const dAlly = ENGINE.chebyshev(ally.x, ally.y, e.x, e.y);
          if (dAlly < 1 || dAlly > 3) continue;
          const vbx = cx - e.x;
          const vby = cy - e.y;
          const vax = ally.x - e.x;
          const vay = ally.y - e.y;
          const mb = Math.hypot(vbx, vby);
          const ma = Math.hypot(vax, vay);
          if (mb > 0 && ma > 0) {
            const dot = (vbx * vax + vby * vay) / (mb * ma);
            if (dot <= -0.25) {
              // Opposite flank / pincer envelopment!
              score += 34 * weight;
              break;
            } else if (dot >= 0.75 && dBot === 1 && dAlly === 1) {
              // Stacking on the exact same side creates bottlenecks
              score -= 10 * weight;
            }
          }
        }
      }
    }

    // 4. Protective Screening / Decoy: high-DEF units step between an enemy and a vulnerable teammate (wounded / King / General / Ranged / Medic)
    if (unit.classId === 'shieldwall' || (unit.classId === 'vanguard' || unit.classId === 'elite_vanguard') && unit.hp >= unit.maxHp * 0.7) {
      for (const ally of teammates) {
        const allyValuable = ally.isKing || ally.isGeneral || ally.classId === 'siege' || ally.classId === 'medics' || ally.classId === 'marksmen' || ally.hp < ally.maxHp * 0.55;
        if (!allyValuable) continue;
        for (const e of enemies) {
          const dEA = ENGINE.chebyshev(e.x, e.y, ally.x, ally.y);
          if (dEA > 4 || dEA < 2) continue;
          const dEB = ENGINE.chebyshev(e.x, e.y, cx, cy);
          const dBA = ENGINE.chebyshev(cx, cy, ally.x, ally.y);
          if (dEB < dEA && dBA <= 2) {
            score += (ally.isKing || ally.isGeneral ? 44 : 28) * weight;
            break;
          }
        }
      }
    }

    // 5. Retreat-into-Waiting-Ambush: wounded bot withdraws into teammate's fire support / ambush trap!
    if (!unit.isKing && unit.hp < unit.maxHp * 0.55 && enemies.length > 0) {
      const closestEnemy = enemies.reduce((best, e) => {
        const d = ENGINE.chebyshev(cx, cy, e.x, e.y);
        return d < best.d ? { e, d } : best;
      }, { e: null, d: 99 });
      if (closestEnemy.d >= 2 && closestEnemy.d <= 4) {
        for (const ally of teammates) {
          if (ally.hp < ally.maxHp * 0.4) continue;
          const allyStats = ENGINE.getUnitStats(state, ally);
          const dAlly = ENGINE.chebyshev(cx, cy, ally.x, ally.y);
          if (dAlly <= allyStats.range + 1 && dAlly >= 1) {
            score += 30 * weight;
            if (tile && DATA.TERRAINS[tile.terrain] && DATA.TERRAINS[tile.terrain].ambush) {
              score += 14 * weight;
            }
            break;
          }
        }
      }
    }

    // 6. Allied Medic Positioning: stay 1 tile from the most injured teammate (or friendly) out of enemy reach!
    if (unit.classId === 'medics') {
      let bestHealPos = 0;
      for (const ally of teammates) {
        if (ally.hp < ally.maxHp && ENGINE.chebyshev(cx, cy, ally.x, ally.y) === 1) {
          const missing = ally.maxHp - ally.hp;
          const bonus = (ally.isGeneral || ally.isKing ? 28 : 16) + missing * 2.2;
          if (bonus > bestHealPos) bestHealPos = bonus;
        }
      }
      score += bestHealPos * weight;
    }

    // 7. Respect Ally Neutral Captures: don't crowd a neutral site a teammate is already stepping onto
    if (tile && tile.objective && !tile.ownerId && !cls.isGeneral) {
      const allyRightThere = teammates.some((a) => ENGINE.chebyshev(a.x, a.y, cx, cy) === 1);
      if (allyRightThere) score -= 32 * weight;
    }

    return score;
  }

  // ==================== RECRUITMENT, OFFICERS & GENERAL POWER ====================

  function pickBotClass(state, player, diff) {
    const isSuper = diff === 'super';
    const isHard = diff === 'hard' || isSuper;
    const isMed = diff === 'medium';
    const myUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === player.id && !u.isKing && !u.isGiant);
    const faction = DATA.FACTIONS[player.factionId];

    // Check if our Capital (or a teammate's Capital!) is threatened -> recruit Shieldwall!
    if ((isHard || isMed) && player.capitalPos && player.gold >= DATA.CLASSES.shieldwall.cost) {
      const threatNearCap = state.units.some(
        (e) =>
          e.hp > 0 &&
          !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) &&
          ENGINE.chebyshev(e.x, e.y, player.capitalPos.x, player.capitalPos.y) <= (isSuper ? 4 : isHard ? 3 : 2)
      );
      const guards = myUnits.filter((u) => u.classId === 'shieldwall').length;
      if (threatNearCap && guards < (isHard ? 2 : 1)) return 'shieldwall';
    }

    // SUPER BOT: Hyper-optimized economic opening + enemy-composition counter-building!
    if (isSuper) {
      const visEnemies = getVisibleEnemies(state, player.id, 'overworld');
      const enemyShields = visEnemies.filter((e) => e.classId === 'shieldwall').length;
      const enemyRanged = visEnemies.filter((e) => DATA.CLASSES[e.classId] && DATA.CLASSES[e.classId].isRanged).length;
      const mySiege = myUnits.filter((u) => u.classId === 'siege').length;
      const myMedics = myUnits.filter((u) => u.classId === 'medics').length;
      const myOutriders = myUnits.filter((u) => u.classId === 'outriders').length;
      const myElites = myUnits.filter((u) => u.classId === 'elite_vanguard').length;
      const myShadows = myUnits.filter((u) => u.classId === 'shadow_corps').length;
      const myWayfarers = myUnits.filter((u) => u.classId === 'wayfarers').length;

      // Opening General Rush: get to 3 platoons fast with 1 Outrider (scout/capture) + fast core units
      if ((player.platoonsBuilt || 0) < DATA.GENERAL_UNLOCK_PLATOONS) {
        if (myOutriders === 0 && player.gold >= DATA.CLASSES.outriders.cost) return 'outriders';
        if (faction.traits.shadowDoctrine && myShadows === 0 && player.gold >= DATA.CLASSES.shadow_corps.cost) return 'shadow_corps';
        if (player.gold >= DATA.CLASSES.vanguard.cost) return 'vanguard';
        return null;
      }

      // Counter-build Siege Catapults (immune to 0.8x bow nerf, +40% vs Shieldwalls & Capitals!)
      if (
        player.gold >= DATA.CLASSES.siege.cost &&
        mySiege < 3 &&
        (enemyShields > 0 || state.winCondition === 'capital' || myUnits.length >= 4)
      ) {
        return 'siege';
      }

      // Maintain 1 protected Medic once army >= 6 (or >= 4 in team play so we heal teammates too!)
      const hasTeammates = state.players.some((p) => !p.eliminated && isTeammate(state, p.id, player.id));
      if (myUnits.length >= (hasTeammates ? 4 : 6) && myMedics === 0 && player.gold >= DATA.CLASSES.medics.cost) {
        return 'medics';
      }

      // Faction signature power units
      if (faction.traits.druidWayfarers && myWayfarers < 2 && player.gold >= DATA.CLASSES.wayfarers.cost) {
        return 'wayfarers';
      }
      if (faction.traits.shadowDoctrine && myShadows < 2 && player.gold >= DATA.CLASSES.shadow_corps.cost) {
        return 'shadow_corps';
      }

      // Counter enemy ranged/siege with fast Outriders or Elite Vanguards
      if (enemyRanged >= 2 && myOutriders < 2 && player.gold >= DATA.CLASSES.outriders.cost) {
        return 'outriders';
      }
      if (player.gold >= DATA.CLASSES.elite_vanguard.cost && myElites < 5) {
        return 'elite_vanguard';
      }
      // Save 1 turn for Elite Vanguard or Siege if income is high and gold is close!
      if (myUnits.length >= 4 && player.gold >= 11 && player.gold < DATA.CLASSES.elite_vanguard.cost) {
        return null;
      }
      if (player.gold >= DATA.CLASSES.shieldwall.cost && myUnits.filter((u) => u.classId === 'shieldwall').length < 2) {
        return 'shieldwall';
      }
      if (player.gold >= DATA.CLASSES.vanguard.cost) return 'vanguard';
      return null;
    }

    // Standard Easy / Medium / Hard class selection
    if (faction.traits.druidWayfarers && player.gold >= DATA.CLASSES.wayfarers.cost && myUnits.length % 2 === 1) {
      return 'wayfarers';
    }
    if (isHard && faction.traits.shadowDoctrine && player.gold >= DATA.CLASSES.shadow_corps.cost && !myUnits.some((u) => u.classId === 'shadow_corps')) {
      return 'shadow_corps';
    }

    const pool = isHard
      ? ['vanguard', 'elite_vanguard', 'outriders', 'marksmen', 'shieldwall', 'shadow_corps', 'medics', 'siege']
      : isMed
      ? ['vanguard', 'elite_vanguard', 'outriders', 'marksmen', 'shieldwall', 'medics']
      : ['vanguard', 'outriders', 'marksmen', 'shieldwall'];
    const affordable = pool.filter((id) => player.gold >= DATA.CLASSES[id].cost);
    if (affordable.length === 0) return null;

    if (isHard) {
      if (myUnits.length < 2 && affordable.includes('outriders')) return 'outriders';
      if (myUnits.length === 2 && affordable.includes('marksmen')) return 'marksmen';
      if (myUnits.length >= 3 && affordable.includes('elite_vanguard') && !myUnits.some((u) => u.classId === 'elite_vanguard')) return 'elite_vanguard';
      if (myUnits.length >= 4 && affordable.includes('siege') && !myUnits.some((u) => u.classId === 'siege')) return 'siege';
      if (myUnits.length >= 3 && affordable.includes('medics') && !myUnits.some((u) => u.classId === 'medics')) return 'medics';
    } else if (isMed) {
      if (myUnits.length < 2 && affordable.includes('outriders')) return 'outriders';
      if (myUnits.length === 3 && affordable.includes('marksmen')) return 'marksmen';
      if (myUnits.length >= 4 && affordable.includes('medics') && !myUnits.some((u) => u.classId === 'medics')) return 'medics';
    }

    return affordable[(state.turn + myUnits.length) % affordable.length];
  }

  function pickBotOfficerOrGod(player, idx, diff, classId) {
    if (diff === 'super') {
      // Exact mathematical S-tier Officer pairing per platoon class!
      if (classId === 'siege') return { officerBuff: idx % 2 === 0 ? 'attack' : 'range' };
      if (classId === 'elite_vanguard' || classId === 'vanguard') return { officerBuff: idx % 3 === 0 ? 'speed' : 'attack' };
      if (classId === 'shieldwall') return { officerBuff: 'defense' };
      if (classId === 'outriders') return { officerBuff: 'speed' };
      if (classId === 'shadow_corps') return { officerBuff: idx % 2 === 0 ? 'infiltration' : 'attack' };
      if (classId === 'marksmen' || classId === 'wayfarers') return { officerBuff: idx % 2 === 0 ? 'range' : 'attack' };
      if (classId === 'medics') return { officerBuff: 'defense' };
      return { officerBuff: 'attack' };
    }
    const isHard = diff === 'hard';
    const buffs = isHard
      ? ['attack', 'range', 'speed', 'defense', 'infiltration', 'sight']
      : Object.keys(DATA.OFFICER_BUFFS);
    return { officerBuff: buffs[idx % buffs.length] };
  }

  function pickBotGeneralPower(state, player, idx, diff) {
    const list = (DATA.FACTION_GENERAL_POWERS && DATA.FACTION_GENERAL_POWERS[player.factionId]) || [];
    if (list.length === 0) return null;
    if (diff === 'super') {
      // On Archipelago, free ships + sea speed unlocks unmatched naval tempo
      if (state.terrainPref === 'archipelago') {
        const naval = list.find((p) => p.freeShips);
        if (naval) return naval.id;
      }
      // Otherwise prioritize Thunderbolt piercing strike (8 true dmg + Army +2 ATK / +1 ATK+RNG)!
      const strike = list.find((p) => p.active === 'thunderbolt');
      if (strike) return strike.id;
      const charge = list.find((p) => p.chargeBonus);
      if (charge) return charge.id;
      return list[0].id;
    }
    if (diff === 'hard') {
      const strike = list.find((p) => p.active === 'thunderbolt');
      if (strike && idx % 2 === 0) return strike.id;
    }
    return list[idx % list.length].id;
  }

  // Forward-deployment selector: Super Bot deploys right at the front-line Village (or threatened Capital)!
  function pickBestSpawnTile(state, player, spawns, classId) {
    if (!spawns || spawns.length === 0) return null;
    if (spawns.length === 1) return spawns[0];

    const enemies = getVisibleEnemies(state, player.id, 'overworld');
    const homeCap = ENGINE.getPrimaryCapitalTile(state, player.id);

    // If our Capital is under direct threat, deploy defenders right at home Capital!
    if (homeCap && (classId === 'shieldwall' || classId === 'vanguard' || classId === 'general')) {
      const threatNearHome = enemies.some((e) => ENGINE.chebyshev(e.x, e.y, homeCap.x, homeCap.y) <= 4);
      if (threatNearHome) {
        const homeSpawn = spawns.find((s) => s.baseKey === tileKey(homeCap.x, homeCap.y));
        if (homeSpawn) return homeSpawn;
      }
    }

    // Otherwise find anchor point: nearest visible enemy (or nearest enemy Capital in explored map)
    let anchor = null;
    if (enemies.length > 0) {
      let bestE = enemies[0];
      let bestScore = -999;
      for (const e of enemies) {
        const sc = (e.isKing ? 50 : e.isGeneral ? 35 : 10);
        if (sc > bestScore) { bestScore = sc; bestE = e; }
      }
      anchor = { x: bestE.x, y: bestE.y };
    } else {
      for (const tk in state.tiles) {
        const t = state.tiles[tk];
        if (t && t.objective === 'capital' && t.ownerId && !ENGINE.cannotAttackEachOther(state, t.ownerId, player.id)) {
          anchor = { x: t.x, y: t.y };
          break;
        }
      }
    }

    if (!anchor) return spawns[0];
    let bestSpawn = spawns[0];
    let bestDist = Infinity;
    for (const s of spawns) {
      const d = ENGINE.chebyshev(s.x, s.y, anchor.x, anchor.y);
      if (d < bestDist) {
        bestDist = d;
        bestSpawn = s;
      }
    }
    return bestSpawn;
  }

  function runRecruitmentPass(state, player, diff, actionsTaken, maxRecruit) {
    const isSuper = diff === 'super';
    const isHard = diff === 'hard' || isSuper;
    const isMed = diff === 'medium';
    const faction = DATA.FACTIONS[player.factionId];

    // 1. Craft Supreme General immediately when eligible!
    if (ENGINE.canCraftGeneral(state, player.id) && (isHard || (isMed && state.turn >= 4) || state.turn >= 7)) {
      const genPowerId = pickBotGeneralPower(state, player, state.turn, diff);
      const spawns = ENGINE.getEnlistSpawnTiles(state, player.id);
      const chosenSpawn = isSuper ? pickBestSpawnTile(state, player, spawns, 'general') : null;
      const res = ENGINE.craftGeneral(state, player.id, {
        name: faction.generalNames[0],
        generalPowerId: genPowerId,
        godId: player.factionId === 'greeks' ? genPowerId : undefined,
        x: chosenSpawn ? chosenSpawn.x : undefined,
        y: chosenSpawn ? chosenSpawn.y : undefined,
      });
      if (res.ok) actionsTaken.push('craft_general');
    }

    // 2. Enlist new platoons
    const maxUnits = isSuper ? 14 : isHard ? 8 : isMed ? 6 : 4;
    let safety = 0;
    while (safety++ < maxRecruit) {
      if (diff === 'easy' && state.turn % 2 === 0 && safety === 1) break;
      const myUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === player.id);
      if (myUnits.length >= maxUnits) break;
      const spawns = ENGINE.getEnlistSpawnTiles(state, player.id);
      if (spawns.length === 0) break;

      // Save for Supreme General once 3 platoons are built & General is not active or on long cooldown
      const hasGen = Boolean(ENGINE.getPlayerGeneral(state, player.id));
      if (
        (isHard || isMed) &&
        !hasGen &&
        (player.generalCooldown || 0) <= 1 &&
        (player.platoonsBuilt || 0) >= DATA.GENERAL_UNLOCK_PLATOONS &&
        player.gold < DATA.GENERAL_COST
      ) {
        break;
      }

      const clsId = pickBotClass(state, player, diff);
      if (!clsId) break;
      const choice = pickBotOfficerOrGod(player, (player.platoonsBuilt || 0) + 1, diff, clsId);
      const chosenSpawn = isSuper ? pickBestSpawnTile(state, player, spawns, clsId) : null;
      const name = faction.platoonNames[(player.platoonsBuilt || 0) % faction.platoonNames.length];
      const res = ENGINE.enlistPlatoon(state, player.id, {
        classId: clsId,
        name,
        officerBuff: choice.officerBuff,
        x: chosenSpawn ? chosenSpawn.x : undefined,
        y: chosenSpawn ? chosenSpawn.y : undefined,
      });
      if (!res.ok) break;
      actionsTaken.push('enlist');

      // Super Bot immediately crafts Supreme General on the exact turn the 3rd platoon finishes if gold >= 10g!
      if (isSuper && ENGINE.canCraftGeneral(state, player.id)) {
        const gSpawns = ENGINE.getEnlistSpawnTiles(state, player.id);
        const gPick = pickBestSpawnTile(state, player, gSpawns, 'general');
        const gPow = pickBotGeneralPower(state, player, state.turn, diff);
        const gRes = ENGINE.craftGeneral(state, player.id, {
          name: faction.generalNames[0],
          generalPowerId: gPow,
          godId: player.factionId === 'greeks' ? gPow : undefined,
          x: gPick ? gPick.x : undefined,
          y: gPick ? gPick.y : undefined,
        });
        if (gRes.ok) actionsTaken.push('craft_general');
      }
    }
  }

  // ==================== SUPER BOT GRANDMASTER TACTICAL ENGINE ====================

  function scoreEnemyValue(state, player, enemy, homeCap) {
    let v = 30;
    const winCond = state.winCondition || 'regicide';
    if (enemy.isKing) v += winCond === 'regicide' ? 320 : 140;
    if (enemy.isGeneral) v += 145;
    if (enemy.classId === 'siege') v += 75;
    if (enemy.classId === 'medics') v += 72; // 8 HP medics are easy, high-value snipes!
    if (enemy.classId === 'elite_vanguard') v += 50;
    const eTile = ENGINE.getTile(state, enemy.x, enemy.y, ENGINE.getUnitWorldId(enemy));
    if (eTile && eTile.objective === 'capital') v += winCond === 'capital' ? 160 : 95;
    else if (eTile && (eTile.objective === 'village' || eTile.objective === 'forge')) v += 55;
    if (homeCap && ENGINE.chebyshev(enemy.x, enemy.y, homeCap.x, homeCap.y) <= 3) v += 95;
    // Wounded enemies are closer to a zero-counter kill
    v += (1 - enemy.hp / Math.max(1, enemy.maxHp)) * 28;
    return v;
  }

  function reassignSuperBotGiants(state, player, actionsTaken) {
    if (!ENGINE.reassignGiant) return;
    const giants = state.units.filter((u) => u.hp > 0 && u.ownerId === player.id && u.isGiant && !u.inCave);
    if (giants.length === 0) return;

    const ownedBases = ENGINE.getPlayerOwnedObjectives(state, player.id).filter(
      (t) => t.objective === 'capital' || t.objective === 'village'
    );
    if (ownedBases.length <= 1) return;

    const enemies = getVisibleEnemies(state, player.id, 'overworld');
    const homeCap = ENGINE.getPrimaryCapitalTile(state, player.id);

    let bestSite = null;
    // If our Capital is threatened, pull Giant home immediately!
    if (homeCap && enemies.some((e) => ENGINE.chebyshev(e.x, e.y, homeCap.x, homeCap.y) <= 4)) {
      bestSite = homeCap;
    } else if (enemies.length > 0) {
      let bestD = Infinity;
      for (const b of ownedBases) {
        let minE = Infinity;
        for (const e of enemies) {
          const d = ENGINE.chebyshev(b.x, b.y, e.x, e.y);
          if (d < minE) minE = d;
        }
        if (minE < bestD) {
          bestD = minE;
          bestSite = b;
        }
      }
    }

    if (bestSite) {
      const sk = tileKey(bestSite.x, bestSite.y);
      for (const g of giants) {
        if (g.assignedSiteKey !== sk) {
          const res = ENGINE.reassignGiant(state, g.id, sk);
          if (res && res.ok) actionsTaken.push('reassign_giant');
        }
      }
    }
  }

  function runSuperBotTurn(state, player, actionsTaken) {
    // Phase 0: Pre-move General rush, Recruitment & Guardian Giant frontline deployment
    runRecruitmentPass(state, player, 'super', actionsTaken, 5);
    reassignSuperBotGiants(state, player, actionsTaken);

    const getReadyUnits = () =>
      state.units.filter(
        (u) => u.hp > 0 && u.ownerId === player.id && !u.isGiant && !u.autonomous && !u.inCave
      );

    // Phase 1: Breakpoint Medic Triage (heal injured friendly/teammate units across 75%/50% ATK thresholds BEFORE they attack!)
    const medics = getReadyUnits().filter((u) => u.classId === 'medics' && !u.hasActed);
    for (const med of medics) {
      if (med.hp <= 0 || state.winnerId) continue;
      const wid = ENGINE.getUnitWorldId(med);
      const enemies = getVisibleEnemies(state, player.id, wid);
      const teammates = getTeammateUnits(state, player.id, wid);
      const tmSettlements = getTeammateSettlements(state, player.id);

      const pickBestHealTarget = (targets) => {
        if (!targets || targets.length === 0) return null;
        return targets
          .slice()
          .sort((a, b) => {
            const gainA = hpTier(Math.min(a.maxHp, a.hp + 6), a.maxHp) - hpTier(a.hp, a.maxHp);
            const gainB = hpTier(Math.min(b.maxHp, b.hp + 6), b.maxHp) - hpTier(b.hp, b.maxHp);
            const valA = gainA * 45 + (a.isGeneral ? 40 : a.isKing ? 38 : a.classId === 'siege' ? 24 : 10) + (a.maxHp - a.hp) * 2 + (a.sabotagedTurns > 0 ? 18 : 0);
            const valB = gainB * 45 + (b.isGeneral ? 40 : b.isKing ? 38 : b.classId === 'siege' ? 24 : 10) + (b.maxHp - b.hp) * 2 + (b.sabotagedTurns > 0 ? 18 : 0);
            return valB - valA;
          })[0];
      };

      // Move Medic to the safest tile adjacent to the highest-priority injured ally/teammate!
      if (med.movesLeft > 0) {
        const reachable = ENGINE.getReachableTiles(state, med);
        const candidates = [{ x: med.x, y: med.y, stay: true }];
        for (const k in reachable) {
          const [x, y] = k.split(',').map(Number);
          const tile = ENGINE.getTile(state, x, y, wid);
          if (!tile || isTeammateSettlementTile(state, player.id, tile)) continue;
          candidates.push({ x, y, stay: false });
        }
        const injuredAllies = state.units.filter(
          (a) =>
            a.hp > 0 &&
            a.id !== med.id &&
            !a.inCave &&
            ENGINE.getUnitWorldId(a) === wid &&
            ENGINE.areAllies(state, a.ownerId, player.id) &&
            (a.hp < a.maxHp || a.sabotagedTurns > 0)
        );
        let bestPos = null;
        let bestSc = -9999;
        for (const c of candidates) {
          const tile = ENGINE.getTile(state, c.x, c.y, wid);
          let sc = computeTeamSynergyScore(state, player, med, c.x, c.y, tile, enemies, teammates, tmSettlements, 'super');
          const threat = computeEnemyThreatAt(state, player, med, c.x, c.y, wid, enemies);
          // 8 HP Medics are fragile — heavily avoid lethal threat!
          if (threat.totalThreat >= med.hp) sc -= 180;
          else sc -= threat.totalThreat * 7;

          let bestAdjHeal = 0;
          for (const a of injuredAllies) {
            const d = ENGINE.chebyshev(c.x, c.y, a.x, a.y);
            if (d === 1) {
              const tierGain = hpTier(Math.min(a.maxHp, a.hp + 6), a.maxHp) - hpTier(a.hp, a.maxHp);
              const hv = 70 + tierGain * 45 + (a.isGeneral || a.isKing ? 40 : 12) + (a.maxHp - a.hp) * 2.5;
              if (hv > bestAdjHeal) bestAdjHeal = hv;
            } else {
              sc -= d * 4;
            }
          }
          sc += bestAdjHeal;
          if (sc > bestSc) { bestSc = sc; bestPos = c; }
        }
        if (bestPos && !bestPos.stay) {
          ENGINE.moveUnit(state, med.id, bestPos.x, bestPos.y);
          actionsTaken.push('move');
        }
      }

      const healTargets = ENGINE.getHealTargets(state, med);
      const ht = pickBestHealTarget(healTargets);
      if (ht) {
        ENGINE.healAction(state, med.id, ht.id);
        actionsTaken.push('heal');
      }
    }

    // Phase 2: Supreme General Active Power & Trial Powers (Zero-Counter Piercing Damage & Unmasking!)
    for (const unit of getReadyUnits()) {
      if (unit.hp <= 0 || state.winnerId) continue;
      const wid = ENGINE.getUnitWorldId(unit);
      const vis = ENGINE.getWorldVisible(state, player.id, wid);
      const enemies = getVisibleEnemies(state, player.id, wid);
      const homeCap = ENGINE.getPrimaryCapitalTile(state, player.id);

      // Boss Trial Powers (Zeus 3x3, Kraken 3x3, Hades 4x4 Stygian Drain) if held
      if (!unit.hasActed && ENGINE.useTrialPower && (unit.zeusPower || unit.krakenPower || unit.hadesPower) && enemies.length > 0) {
        const range = 3;
        let bestCenter = null;
        let bestHits = 0;
        for (const e of enemies) {
          if (ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) > range) continue;
          const hits = enemies.filter((o) => ENGINE.chebyshev(e.x, e.y, o.x, o.y) <= 1).length;
          const val = hits * 35 + scoreEnemyValue(state, player, e, homeCap) * 0.25;
          if (val > bestHits) { bestHits = val; bestCenter = e; }
        }
        if (bestCenter && bestHits >= 55) {
          const tres = ENGINE.useTrialPower(state, unit.id, bestCenter.x, bestCenter.y);
          if (tres && tres.ok) actionsTaken.push('trial_power');
        }
      }

      // Supreme General Active Power (Thunderbolt piercing 8 dmg or Solar Flare)
      if (ENGINE.canUseGodPower(state, unit)) {
        const power = ENGINE.getGeneralPower(unit);
        if (power && power.active === 'thunderbolt') {
          const inRange = enemies.filter((e) => ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 3 && vis[tileKey(e.x, e.y)]);
          if (inRange.length > 0) {
            inRange.sort((a, b) => {
              const scoreT = (e) => {
                let s = scoreEnemyValue(state, player, e, homeCap);
                if (e.hp <= (power.activeDamage || 8)) s += 160; // Guaranteed zero-counter piercing kill!
                const drop = hpTier(e.hp, e.maxHp) - hpTier(Math.max(0, e.hp - (power.activeDamage || 8)), e.maxHp);
                s += drop * 40;
                return s;
              };
              return scoreT(b) - scoreT(a);
            });
            const gres = ENGINE.useGodPower(state, unit.id, inRange[0].x, inRange[0].y);
            if (gres && gres.ok) actionsTaken.push('thunderbolt');
          }
        } else if (power && power.active === 'solar_flare') {
          const hidden = state.units.filter(
            (e) =>
              e.hp > 0 &&
              !e.inCave &&
              !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) &&
              !(e.revealedTo && e.revealedTo[player.id]) &&
              ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 4
          );
          if (hidden.length > 0) {
            const h0 = hidden[0];
            const tx = Math.max(unit.x - 3, Math.min(unit.x + 3, h0.x));
            const ty = Math.max(unit.y - 3, Math.min(unit.y + 3, h0.y));
            const gres = ENGINE.useGodPower(state, unit.id, tx, ty);
            if (gres && gres.ok) actionsTaken.push('solar_flare');
          }
        }
      }
    }

    // Phase 3: Strict Military Execution Order
    // 1) Shadow Corps (Spy/Sabotage -2 DEF first, or 1.35x Ambush!)
    // 2) Siege Catapults (zero-counter +40% armor/capital smashers!)
    // 3) Marksmen & Wayfarers (zero-counter softening!)
    // 4) Supreme General & Heavy Melee (deliver zero-counter killing blows & capture settlements!)
    // 5) Outriders & Shieldwalls (capture objectives, flank, screen!)
    // 6) Royal King (last, strictly safe!)
    const rolePriority = (u) => {
      if (u.classId === 'shadow_corps') return 1;
      if (u.classId === 'siege') return 2;
      if (u.classId === 'marksmen' || u.classId === 'wayfarers') return 3;
      if (u.isGeneral) return 4;
      if (u.classId === 'elite_vanguard' || u.classId === 'vanguard') return 5;
      if (u.classId === 'outriders') return 6;
      if (u.classId === 'shieldwall') return 7;
      if (u.isKing) return 9;
      return 8;
    };

    const orderedUnits = getReadyUnits()
      .filter((u) => u.classId !== 'medics')
      .sort((a, b) => rolePriority(a) - rolePriority(b));

    // Exact Focus-Fire Kill Plan: compute which enemies can be guaranteed-killed this turn by combining ready units!
    const computeFocusKillSet = (wid) => {
      const enemies = getVisibleEnemies(state, player.id, wid);
      const ready = getReadyUnits().filter((u) => !u.hasActed && !u.isKing && ENGINE.getUnitWorldId(u) === wid);
      const killable = new Set();
      for (const e of enemies) {
        let potential = 0;
        for (const u of ready) {
          const st = ENGINE.getUnitStats(state, u);
          if (ENGINE.chebyshev(u.x, u.y, e.x, e.y) <= st.speed + st.range) {
            const clsU = DATA.CLASSES[u.classId];
            const bowM = !u.isGeneral && !u.isKing && !u.isGiant && u.classId !== 'siege' && clsU.isRanged ? 0.8 : 1.0;
            const siegeM = clsU.siegeBonus && e.classId === 'shieldwall' ? 1.4 : 1.0;
            const estDmg = Math.max(2, Math.round((st.attack * 2.2 - ENGINE.getUnitStats(state, e).defense * 0.72) * bowM * siegeM));
            potential += estDmg;
            if (u.isGeneral && ENGINE.canUseGodPower(state, u)) {
              const gp = ENGINE.getGeneralPower(u);
              if (gp && gp.active === 'thunderbolt' && ENGINE.chebyshev(u.x, u.y, e.x, e.y) <= st.speed + 3) {
                potential += gp.activeDamage || 8;
              }
            }
          }
        }
        if (potential >= e.hp) killable.add(e.id);
      }
      return killable;
    };

    // Royal Guard Alert: identify any enemy threatening our Royal King within 4 tiles!
    const myKingUnit = state.units.find((u) => u.hp > 0 && u.ownerId === player.id && u.isKing && !u.jailedByPlayerId);

    // Track objectives already claimed by an earlier unit this turn so units fan out cleanly
    const claimedObjectives = new Set();

    for (const unit of orderedUnits) {
      if (unit.hp <= 0 || state.winnerId) continue;
      const wid = ENGINE.getUnitWorldId(unit);
      const stats = ENGINE.getUnitStats(state, unit);
      const cls = DATA.CLASSES[unit.classId];
      const worldTiles = ENGINE.getWorldTiles(state, wid);
      const enemies = getVisibleEnemies(state, player.id, wid);
      const teammates = getTeammateUnits(state, player.id, wid);
      const tmSettlements = getTeammateSettlements(state, player.id);
      const homeCap = wid === 'overworld' ? ENGINE.getPrimaryCapitalTile(state, player.id) : null;
      const focusKillSet = computeFocusKillSet(wid);

      // Smart Breakpoint Recovery: Recover restores +50% maxHp (49 HP General heals +25 HP -> back to 100% ATK!)
      const recoverThreshold = unit.isKing ? 0.72 : unit.isGeneral ? 0.56 : 0.45;
      if (ENGINE.canRecover(state, unit) && unit.hp <= unit.maxHp * recoverThreshold) {
        const threatHere = computeEnemyThreatAt(state, player, unit, unit.x, unit.y, wid, enemies);
        const canSecureHighKill = enemies.some((e) => {
          const sim = simulateAttackFromTile(state, unit, e, unit.x, unit.y, wid);
          return sim && sim.killsDefender && (e.isKing || (e.isGeneral && !sim.killsAttacker) || (!unit.isGeneral && !sim.killsAttacker));
        });
        if (!canSecureHighKill && (unit.hp + Math.round(unit.maxHp * 0.5) > threatHere.totalThreat || unit.isKing || unit.isGeneral)) {
          ENGINE.recoverUnit(state, unit.id);
          actionsTaken.push('recover');
          continue;
        }
      }

      // Shadow Corps Sabotage Prep BEFORE moving if already adjacent to a high-DEF unsabotaged target!
      if (unit.classId === 'shadow_corps' && !unit.hasActed) {
        const sabTargets = ENGINE.getSabotageTargets(state, unit).filter(
          (e) => e.sabotagedTurns === 0 && (e.classId === 'shieldwall' || e.isGeneral || e.isKing)
        );
        if (sabTargets.length > 0 && enemies.some((e) => sabTargets.includes(e) && e.hp > 14)) {
          sabTargets.sort((a, b) => scoreEnemyValue(state, player, b, homeCap) - scoreEnemyValue(state, player, a, homeCap));
          ENGINE.sabotageAction(state, unit.id, sabTargets[0].id);
          actionsTaken.push('sabotage');
        }
      }

      // Build Objectives list (strictly excluding own & allied/truced settlements!)
      const objectives = [];
      for (const tk in worldTiles) {
        const t = worldTiles[tk];
        if (!t.objective) continue;
        if (t.ownerId && ENGINE.cannotAttackEachOther(state, t.ownerId, player.id)) continue;
        if (wid !== 'overworld' && t.objective === 'tunnel_exit') objectives.push(t);
        else if (wid === 'overworld' && t.objective !== 'cave' && t.objective !== 'tunnel_cave' && t.objective !== 'whirlpool') {
          objectives.push(t);
        }
      }

      // Check if our own Royal King is jailed in an enemy Capital -> Priority #1 Rescue Target!
      const myJailedKing = state.units.find((u) => u.ownerId === player.id && u.isKing && u.jailedByPlayerId && u.jailedAtKey);
      const jailCapTile = myJailedKing && state.tiles[myJailedKing.jailedAtKey] ? state.tiles[myJailedKing.jailedAtKey] : null;

      // Joint (MoveTile, AttackTarget) Optimization across stay + all reachable tiles!
      const reachable = unit.movesLeft > 0 ? ENGINE.getReachableTiles(state, unit) : {};
      const candidates = [{ x: unit.x, y: unit.y, stay: true }];
      for (const k in reachable) {
        const [x, y] = k.split(',').map(Number);
        const tile = ENGINE.getTile(state, x, y, wid);
        if (!tile) continue;
        // Requirement 1: NEVER occupy any teammate's Capital or Village!
        if (isTeammateSettlementTile(state, player.id, tile)) continue;
        candidates.push({ x, y, stay: false });
      }

      const exp = state.explored[player.id] || {};
      const winCond = state.winCondition || 'regicide';

      let bestPlan = null;
      let bestPlanScore = -1e9;

      for (const c of candidates) {
        const tile = ENGINE.getTile(state, c.x, c.y, wid);
        if (!tile) continue;
        let posScore = 0;

        // Cure Pooped Pants immediately if afflicted!
        if (wid === 'overworld' && unit.needsUnderwearChange && (tile.objective === 'village' || tile.objective === 'capital')) {
          posScore += 650;
        }

        // Immediate Objective Capture Value (weighted by win condition & Forge snowballing!)
        if (tile.objective && !(tile.ownerId && ENGINE.cannotAttackEachOther(state, tile.ownerId, player.id))) {
          const objKey = tileKey(c.x, c.y);
          const alreadyClaimed = claimedObjectives.has(objKey);
          let oVal = 0;
          if (tile.objective === 'capital') {
            oVal = jailCapTile && jailCapTile.x === c.x && jailCapTile.y === c.y ? 1200 : winCond === 'capital' ? 950 : 720;
          } else if (tile.objective === 'forge') {
            // Ancient Forges permanently buff +1 ATK on every future unit — huge snowball!
            oVal = state.turn <= 10 ? 390 : 280;
          } else if (tile.objective === 'native_camp') {
            oVal = 340;
          } else if (tile.objective === 'village') {
            oVal = winCond === 'score' && state.turn >= 18 ? 420 : 330;
          } else if (tile.objective === 'cache') {
            oVal = player.gold < DATA.GENERAL_COST ? 310 : 240;
          } else if (tile.objective === 'watchtower') {
            oVal = 230;
          } else if (tile.objective === 'olympus_peak' && !tile.titanDefeated) {
            oVal = 190;
          } else if (tile.objective === 'tunnel_exit') {
            oVal = 260;
          }
          if (alreadyClaimed) oVal *= 0.25;
          posScore += oVal;
        }

        // Strict Volcano Blast-Zone Avoidance on Overworld
        if (wid === 'overworld') {
          const vRad = DATA.VOLCANO_BLAST_RADIUS || 2;
          for (let vy = -vRad; vy <= vRad; vy++) {
            for (let vx = -vRad; vx <= vRad; vx++) {
              const nt = ENGINE.getTile(state, c.x + vx, c.y + vy, 'overworld');
              if (nt && nt.terrain === 'volcano') {
                const vd = Math.max(Math.abs(vx), Math.abs(vy));
                posScore -= vd <= 1 ? 130 : 52;
              }
            }
          }
        }

        // Terrain defense + Ambush cover + General Aura Defense bonus
        const tDef = ENGINE.getTerrainDefenseBonus(state, unit, tile);
        posScore += tDef * 6.5;
        if (DATA.TERRAINS[tile.terrain] && DATA.TERRAINS[tile.terrain].ambush) {
          posScore += cls.id === 'shadow_corps' || DATA.FACTIONS[player.factionId].traits.shadowDoctrine ? 34 : 20;
        }
        const ownGen = ENGINE.getPlayerGeneral(state, player.id);
        if (ownGen && ownGen.id !== unit.id && ENGINE.getUnitWorldId(ownGen) === wid) {
          const gp = ENGINE.getGeneralPower(ownGen);
          if (gp && gp.auraDefense && ENGINE.chebyshev(c.x, c.y, ownGen.x, ownGen.y) <= 1) {
            posScore += 18;
          }
        }

        // Enemy Threat Map evaluation (keep Kings, Generals, Siege, Marksmen, and wounded units alive!)
        const threat = computeEnemyThreatAt(state, player, unit, c.x, c.y, wid, enemies);
        if (unit.isKing) {
          // Royal Escape & Fortress Logic: cling to homeCap when safe, EVADE aggressively when enemies close in!
          let nearestThreatD = 99;
          for (const e of enemies) {
            const d = ENGINE.chebyshev(c.x, c.y, e.x, e.y);
            if (d < nearestThreatD) nearestThreatD = d;
          }
          if (homeCap && nearestThreatD > 3) {
            const capDist = ENGINE.chebyshev(c.x, c.y, homeCap.x, homeCap.y);
            posScore -= capDist * 24;
            if (capDist === 0) posScore += 46;
          } else if (nearestThreatD <= 4) {
            // Actively flee danger toward safety & friendly guards!
            posScore += nearestThreatD * 42;
            const nearbyGuards = state.units.filter(
              (a) => a.hp > 0 && a.id !== unit.id && ENGINE.areAllies(state, a.ownerId, player.id) && ENGINE.chebyshev(c.x, c.y, a.x, a.y) <= 2
            ).length;
            posScore += nearbyGuards * 24;
          }
          if (threat.totalThreat >= unit.hp) posScore -= 900;
          else posScore -= threat.totalThreat * 20;
        } else {
          if (threat.totalThreat >= unit.hp) {
            // Lethal exposure penalty (heaviest for General, Siege, Marksmen)
            posScore -= unit.isGeneral ? 260 : cls.isRanged ? 140 : 75;
          } else {
            posScore -= threat.totalThreat * (cls.isRanged ? 3.8 : unit.isGeneral ? 2.5 : 1.4);
          }

          // Ideal range positioning for Siege & Ranged units
          let minEnemyDist = 99;
          for (const e of enemies) {
            const d = ENGINE.chebyshev(c.x, c.y, e.x, e.y);
            if (d < minEnemyDist) minEnemyDist = d;
          }
          if (cls.isRanged && minEnemyDist < 99) {
            if (minEnemyDist >= 2 && minEnemyDist <= stats.range) posScore += 54;
            else if (minEnemyDist === 1) posScore -= 48;
          }

          // Strategic pull toward highest-priority targets (jailed King rescue, enemy King/Capital, Forges, Villages, enemies)
          let bestPull = 99;
          if (jailCapTile) {
            bestPull = Math.min(bestPull, ENGINE.chebyshev(c.x, c.y, jailCapTile.x, jailCapTile.y));
          }
          for (const e of enemies) {
            const d = ENGINE.chebyshev(c.x, c.y, e.x, e.y);
            const effD = e.isKing && winCond === 'regicide' ? d * 0.65 : e.isGeneral ? d * 0.8 : d;
            if (effD < bestPull) bestPull = effD;
          }
          for (const o of objectives) {
            const d = ENGINE.chebyshev(c.x, c.y, o.x, o.y);
            const effD = o.objective === 'capital' ? d * 0.72 : o.objective === 'forge' ? d * 0.82 : d;
            if (effD < bestPull) bestPull = effD;
          }
          if (bestPull < 99) posScore -= bestPull * 11;

          // Fog exploration bonus (especially for fast Outriders)
          let unexp = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nt = ENGINE.getTile(state, c.x + dx, c.y + dy, wid);
              if (nt && !exp[tileKey(nt.x, nt.y)]) unexp++;
            }
          }
          posScore += unexp * (unit.classId === 'outriders' ? 4.5 : 2.2);
        }

        // Team Synergy Score (flanking, screening, anti-crowding, retreat-into-ambush, respect ally spawns)
        posScore += computeTeamSynergyScore(state, player, unit, c.x, c.y, tile, enemies, teammates, tmSettlements, 'super');

        // Evaluate best possible attack from this candidate tile (if unit hasn't acted yet!)
        let bestAtkTarget = null;
        let bestAtkScore = 0;
        if (!unit.hasActed && !unit.inShip) {
          for (const e of enemies) {
            const sim = simulateAttackFromTile(state, unit, e, c.x, c.y, wid);
            if (!sim) continue;
            let aVal = sim.damage * 5.2 - sim.counterDamage * (unit.isKing ? 10 : unit.isGeneral ? 4.5 : 3.6);
            if (sim.killsDefender) {
              aVal += 85 + scoreEnemyValue(state, player, e, homeCap) * 0.65;
            } else {
              aVal += scoreEnemyValue(state, player, e, homeCap) * 0.14;
            }
            if (focusKillSet.has(e.id)) {
              aVal += e.isKing && winCond === 'regicide' ? 260 : e.isGeneral ? 140 : 85;
            }
            if (myKingUnit && ENGINE.chebyshev(e.x, e.y, myKingUnit.x, myKingUnit.y) <= 3) {
              aVal += 130; // Royal Guard intercept!
            }
            if (sim.droppedTier > 0) aVal += sim.droppedTier * 30; // Exploit HP-ratio attack cliff!
            if (sim.ambush) aVal += 22;
            if (sim.siegeBonus) aVal += 28;
            if (sim.capturesSettlementOnKill) aVal += 140; // Melee kill advances & captures settlement immediately!
            if (sim.killsAttacker) {
              // Never sacrifice King or General unless it literally wins Regicide!
              if (unit.isKing) aVal -= 600;
              else if (unit.isGeneral) aVal -= e.isKing && winCond === 'regicide' ? 0 : 280;
              else aVal -= sim.killsDefender && (e.isKing || e.isGeneral) ? 10 : 120;
            }
            // Don't take terrible negative-value suicide attacks
            const minReq = unit.isKing ? 35 : -5;
            if (aVal > minReq && aVal > bestAtkScore) {
              bestAtkScore = aVal;
              bestAtkTarget = e;
            }
          }
        }

        const totalScore = posScore + bestAtkScore;
        if (totalScore > bestPlanScore) {
          bestPlanScore = totalScore;
          bestPlan = { move: c, target: bestAtkTarget, atkScore: bestAtkScore };
        }
      }

      if (bestPlan) {
        if (bestPlan.move && !bestPlan.move.stay) {
          const mTile = ENGINE.getTile(state, bestPlan.move.x, bestPlan.move.y, wid);
          if (mTile && mTile.objective) claimedObjectives.add(tileKey(bestPlan.move.x, bestPlan.move.y));
          ENGINE.moveUnit(state, unit.id, bestPlan.move.x, bestPlan.move.y);
          actionsTaken.push('move');
        }
        if (state.winnerId || unit.hp <= 0) continue;

        // 7-Tile General Move + Piercing Thunderbolt Assassination Combo (if General just moved into range 3!)
        if (unit.isGeneral && ENGINE.canUseGodPower(state, unit)) {
          const gp = ENGINE.getGeneralPower(unit);
          const visNow = ENGINE.getWorldVisible(state, player.id, wid);
          const enemiesNow = getVisibleEnemies(state, player.id, wid);
          if (gp && gp.active === 'thunderbolt') {
            const inRange = enemiesNow.filter((e) => ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 3 && visNow[tileKey(e.x, e.y)]);
            if (inRange.length > 0) {
              inRange.sort((a, b) => {
                const sT = (e) => scoreEnemyValue(state, player, e, homeCap) + (e.hp <= (gp.activeDamage || 8) ? 180 : 0);
                return sT(b) - sT(a);
              });
              const gres = ENGINE.useGodPower(state, unit.id, inRange[0].x, inRange[0].y);
              if (gres && gres.ok) actionsTaken.push('thunderbolt');
            }
          }
        }
        if (state.winnerId || unit.hp <= 0) continue;

        if (bestPlan.target && !unit.hasActed && ENGINE.canAttackTarget(state, unit, bestPlan.target)) {
          ENGINE.attackUnit(state, unit.id, bestPlan.target.id);
          actionsTaken.push('attack');
        } else if (!unit.hasActed && !unit.inShip) {
          // Post-move Sabotage or Spy Recon if no attack was taken
          const sabTargets = ENGINE.getSabotageTargets(state, unit).filter((e) => e.sabotagedTurns === 0);
          if (sabTargets.length > 0) {
            sabTargets.sort((a, b) => scoreEnemyValue(state, player, b, homeCap) - scoreEnemyValue(state, player, a, homeCap));
            ENGINE.sabotageAction(state, unit.id, sabTargets[0].id);
            actionsTaken.push('sabotage');
          } else if (ENGINE.getUnitStats(state, unit).infiltration >= 2) {
            const nearbyHidden = state.units.some(
              (e) =>
                e.hp > 0 &&
                !e.inCave &&
                !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) &&
                !(e.revealedTo && e.revealedTo[player.id]) &&
                ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 1 + ENGINE.getUnitStats(state, unit).infiltration
            );
            if (nearbyHidden) {
              ENGINE.spyAction(state, unit.id);
              actionsTaken.push('spy');
            }
          }
        }
      }

      // Smart Naval Embark when landlocked with no reachable objectives/enemies
      if (
        unit.hp > 0 &&
        !state.winnerId &&
        !unit.isKing &&
        unit.movesLeft > 0 &&
        ENGINE.canEmbarkShip(state, unit) &&
        (player.gold >= 8 || (ENGINE.getPlayerGeneral(state, player.id) && (ENGINE.getGeneralPower(ENGINE.getPlayerGeneral(state, player.id)) || {}).freeShips))
      ) {
        const hasNearbyLandGoal =
          enemies.some((e) => ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 6) ||
          objectives.some((o) => ENGINE.chebyshev(unit.x, unit.y, o.x, o.y) <= 5);
        if (!hasNearbyLandGoal) {
          const oceans = ENGINE.getAdjacentOceanTiles(state, unit);
          if (oceans.length > 0) {
            ENGINE.embarkShip(state, unit.id, oceans[0].x, oceans[0].y);
            actionsTaken.push('embark');
          }
        }
      }
    }

    // Phase 4: Post-Move Recruitment Pass (spend Gold Bounties & +20g King Capture rewards immediately on newly captured forward Villages!)
    if (!state.winnerId) {
      runRecruitmentPass(state, player, 'super', actionsTaken, 3);
    }

    // Phase 5: Realpolitik Diplomacy (secure secondary flank for +15% Trade Gold during multi-front wars!)
    if (!state.winnerId) {
      const aliveEnemies = state.players.filter(
        (p) => !p.eliminated && p.id !== player.id && !ENGINE.areAllies(state, p.id, player.id)
      );
      if (ENGINE.getPlayerActiveTruces && ENGINE.respondTruceRenewal) {
        const myTruces = ENGINE.getPlayerActiveTruces(state, player.id);
        for (const tr of myTruces) {
          if (tr.turnsRemaining === 1 && !(tr.renewBy && tr.renewBy[player.id])) {
            const otherId = tr.p1 === player.id ? tr.p2 : tr.p1;
            const otherP = ENGINE.getPlayer(state, otherId);
            const wantRenew = aliveEnemies.length >= 2 && otherP && !otherP.eliminated;
            ENGINE.respondTruceRenewal(state, tr.id, player.id, wantRenew);
          }
        }
      }
      if (state.turn >= 3 && aliveEnemies.length >= 2 && ENGINE.canOfferTruce && ENGINE.offerTruce) {
        const homeCap = ENGINE.getPrimaryCapitalTile(state, player.id);
        const candidates = aliveEnemies
          .filter((other) => ENGINE.canOfferTruce(state, player.id, other.id).ok)
          .sort((a, b) => {
            // Prefer offering a truce to the FARTHER rival so we crush the closer rival 1v1 with +15% gold!
            const dA = homeCap && a.capitalPos ? ENGINE.chebyshev(homeCap.x, homeCap.y, a.capitalPos.x, a.capitalPos.y) : 0;
            const dB = homeCap && b.capitalPos ? ENGINE.chebyshev(homeCap.x, homeCap.y, b.capitalPos.x, b.capitalPos.y) : 0;
            return dB - dA;
          });
        if (candidates.length > 0 && Math.random() < 0.35) {
          ENGINE.offerTruce(state, player.id, candidates[0].id);
          actionsTaken.push('offer_truce');
        }
      }
    }

    return actionsTaken;
  }

  // ==================== MAIN ENTRY POINT ====================

  function runBotTurn(state) {
    const player = ENGINE.getCurrentPlayer(state);
    if (!player || !player.isBot || state.winnerId) return [];

    const diff = ['easy', 'medium', 'hard', 'super'].includes(player.botDifficulty)
      ? player.botDifficulty
      : 'medium';
    const actionsTaken = [];

    if (diff === 'super') {
      return runSuperBotTurn(state, player, actionsTaken);
    }

    const isHard = diff === 'hard';
    const isMed = diff === 'medium';

    // 1 & 2. Craft General + Enlist new platoons
    const maxRecruitPerTurn = isHard ? 3 : isMed ? 2 : 1;
    runRecruitmentPass(state, player, diff, actionsTaken, maxRecruitPerTurn);

    // 3. Move & act with each living unit (autonomous Guardian Giants act on their own at end of turn)
    const myUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === player.id && !u.isGiant && !u.autonomous && !u.inCave);

    for (const unit of myUnits) {
      if (unit.hp <= 0 || state.winnerId) continue;
      const vis = state.visible[player.id] || {};
      const stats = ENGINE.getUnitStats(state, unit);
      const cls = DATA.CLASSES[unit.classId];

      // Priority 0: Spend full turn to Recover Health if severely wounded and no easy kill in range
      const recoverThreshold = unit.isKing ? (isHard ? 0.65 : 0.55) : (isHard ? 0.45 : isMed ? 0.38 : 0.25);
      if (ENGINE.canRecover(state, unit) && unit.hp <= unit.maxHp * recoverThreshold) {
        const immediateKills = state.units.some((e) => {
          if (!ENGINE.canAttackTarget(state, unit, e)) return false;
          const p = ENGINE.previewCombat(state, unit.id, e.id);
          return p && p.killsDefender;
        });
        if (!immediateKills) {
          ENGINE.recoverUnit(state, unit.id);
          actionsTaken.push('recover');
          continue;
        }
      }

      // Priority A: Supreme General active power (available to ALL 6 factions' Generals!)
      if (ENGINE.canUseGodPower(state, unit) && (isHard || (isMed && state.turn % 2 === 0) || state.turn % 3 === 1)) {
        const power = ENGINE.getGeneralPower(unit);
        if (power && power.active === 'thunderbolt') {
          const targets = state.units.filter(
            (e) =>
              e.hp > 0 &&
              !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) &&
              !e.inShip &&
              !e.inCave &&
              vis[tileKey(e.x, e.y)] &&
              ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 3
          );
          if (targets.length > 0) {
            targets.sort((a, b) => (b.isKing ? 14 : b.isGeneral ? 10 : 0) - (a.isKing ? 14 : a.isGeneral ? 10 : 0) || a.hp - b.hp);
            ENGINE.useGodPower(state, unit.id, targets[0].x, targets[0].y);
            actionsTaken.push('thunderbolt');
          }
        } else if (power && power.active === 'solar_flare' && isHard) {
          const hidden = state.units.find(
            (e) =>
              e.hp > 0 &&
              !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) &&
              !e.revealedTo[player.id] &&
              ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 4
          );
          if (hidden) {
            const tx = Math.max(unit.x - 3, Math.min(unit.x + 3, hidden.x));
            const ty = Math.max(unit.y - 3, Math.min(unit.y + 3, hidden.y));
            ENGINE.useGodPower(state, unit.id, tx, ty);
            actionsTaken.push('solar_flare');
          }
        }
      }

      // Priority B: Medics heal nearby injured friendly or teammate unit
      const healTargets = ENGINE.getHealTargets(state, unit);
      if (healTargets.length > 0) {
        healTargets.sort((a, b) => {
          const prA = (a.isGeneral || a.isKing ? -0.25 : 0) + a.hp / a.maxHp;
          const prB = (b.isGeneral || b.isKing ? -0.25 : 0) + b.hp / b.maxHp;
          return prA - prB;
        });
        ENGINE.healAction(state, unit.id, healTargets[0].id);
        actionsTaken.push('heal');
      }

      // Priority C: Movement (with Requirement 1: Never occupy teammate Capitals/Villages, & Requirement 2: Team Coordination!)
      if (unit.movesLeft > 0) {
        const wid = ENGINE.getUnitWorldId(unit);
        const reachable = ENGINE.getReachableTiles(state, unit);
        const candidates = [];
        for (const k in reachable) {
          const [x, y] = k.split(',').map(Number);
          const tile = ENGINE.getTile(state, x, y, wid);
          if (!tile) continue;
          // Requirement 1: Strictly NEVER move onto a teammate's Capital or Frontier Village!
          if (isTeammateSettlementTile(state, player.id, tile)) continue;
          candidates.push({ x, y, cost: reachable[k] });
        }

        const worldTiles = ENGINE.getWorldTiles(state, wid);
        const enemies = getVisibleEnemies(state, player.id, wid);
        const teammates = getTeammateUnits(state, player.id, wid);
        const tmSettlements = getTeammateSettlements(state, player.id);
        const objectives = [];
        for (const tk in worldTiles) {
          const t = worldTiles[tk];
          if (t.objective && !(t.ownerId && ENGINE.cannotAttackEachOther(state, t.ownerId, player.id))) {
            if (wid !== 'overworld' && t.objective === 'tunnel_exit') objectives.push(t);
            else if (wid === 'overworld' && t.objective !== 'cave' && t.objective !== 'tunnel_cave' && t.objective !== 'whirlpool') {
              objectives.push(t);
            }
          }
        }
        const homeCap = wid === 'overworld' ? ENGINE.getPrimaryCapitalTile(state, player.id) : null;

        if (candidates.length > 0) {
          const scored = [];
          for (const c of candidates) {
            const tile = ENGINE.getTile(state, c.x, c.y, wid);
            if (!tile) continue;
            let score = 0;

            if (wid === 'overworld' && unit.needsUnderwearChange && (tile.objective === 'village' || tile.objective === 'capital')) {
              score += 520;
            }
            if (tile.objective && !(tile.ownerId && ENGINE.cannotAttackEachOther(state, tile.ownerId, player.id))) {
              score += tile.objective === 'capital'
                ? 600
                : tile.objective === 'native_camp'
                ? 280
                : tile.objective === 'cache'
                ? 210
                : tile.objective === 'tunnel_exit'
                ? 180
                : tile.objective === 'olympus_peak' && !tile.titanDefeated
                ? 160
                : tile.objective === 'tunnel_cave'
                ? (state.turn - (unit.lastCaveTurn || -99) <= 2 ? -120 : 0)
                : (tile.objective === 'cave' || tile.objective === 'whirlpool')
                ? 0
                : 240;
            }

            // Medium & Hard bots steer clear of lethal 2-tile Volcano blast zones on Overworld
            if (wid === 'overworld' && (isHard || isMed)) {
              const vRad = DATA.VOLCANO_BLAST_RADIUS || 2;
              for (let vy = -vRad; vy <= vRad; vy++) {
                for (let vx = -vRad; vx <= vRad; vx++) {
                  const nt = ENGINE.getTile(state, c.x + vx, c.y + vy, 'overworld');
                  if (nt && nt.terrain === 'volcano') {
                    const vd = Math.max(Math.abs(vx), Math.abs(vy));
                    if (vd <= 1) score -= isHard ? 55 : 36;
                    else score -= isHard ? 24 : 14;
                  }
                }
              }
            }

            if (DATA.TERRAINS[tile.terrain] && DATA.TERRAINS[tile.terrain].ambush) score += isHard ? 16 : isMed ? 11 : 6;
            score += ENGINE.getTerrainDefenseBonus(state, unit, tile) * (isHard ? 4 : isMed ? 2.8 : 1.5);

            // Team Coordination Synergy (anti-crowding, flanking, screening, retreat-into-ambush, respect ally spawns)
            score += computeTeamSynergyScore(state, player, unit, c.x, c.y, tile, enemies, teammates, tmSettlements, diff);

            let minEnemyDist = 99;
            for (const e of enemies) {
              const d = ENGINE.chebyshev(c.x, c.y, e.x, e.y);
              if (d < minEnemyDist) minEnemyDist = d;
            }

            if (unit.isKing) {
              if (homeCap) {
                const capDist = ENGINE.chebyshev(c.x, c.y, homeCap.x, homeCap.y);
                score -= capDist * (isHard ? 18 : isMed ? 14 : 10);
                if (capDist === 0) score += 28;
              }
              if (minEnemyDist <= 1) score -= isHard ? 60 : isMed ? 42 : 25;
              else if (minEnemyDist === 2) score -= isHard ? 20 : isMed ? 14 : 8;
            } else {
              if ((isHard || isMed) && cls.isRanged && minEnemyDist < 99) {
                if (minEnemyDist <= stats.range && minEnemyDist >= 2) score += isHard ? 45 : 30;
                else if (minEnemyDist === 1) score -= isHard ? 25 : 15;
              }

              let minTargetDist = minEnemyDist;
              for (const o of objectives) {
                const d = ENGINE.chebyshev(c.x, c.y, o.x, o.y);
                if (d < minTargetDist) minTargetDist = d;
              }
              if (minTargetDist < 99) {
                score -= minTargetDist * (isHard ? 9 : isMed ? 7.5 : 6);
              }

              let unexploredNearby = 0;
              const exp = state.explored[player.id] || {};
              for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                  const nt = ENGINE.getTile(state, c.x + dx, c.y + dy);
                  if (nt && !exp[tileKey(nt.x, nt.y)]) unexploredNearby++;
                }
              }
              score += unexploredNearby * (isHard ? 2.5 : isMed ? 3.0 : 3.5);
            }

            scored.push({ c, score });
          }

          scored.sort((a, b) => b.score - a.score);
          const pickIdx = isHard
            ? 0
            : isMed
            ? Math.min(scored.length - 1, ((state.turn + unit.x) % 3 === 0 ? 1 : 0))
            : Math.min(scored.length - 1, (state.turn + unit.x + unit.y) % 3);
          const chosen = scored[pickIdx];
          const stayThreshold = unit.isKing ? 10 : -60;
          if (chosen && chosen.score > stayThreshold) {
            ENGINE.moveUnit(state, unit.id, chosen.c.x, chosen.c.y);
            actionsTaken.push('move');
          }
        } else if ((isHard || (isMed && state.turn % 2 === 0)) && !unit.isKing && ENGINE.canEmbarkShip(state, unit) && player.gold >= 10) {
          const oceans = ENGINE.getAdjacentOceanTiles(state, unit);
          if (oceans.length > 0) {
            ENGINE.embarkShip(state, unit.id, oceans[0].x, oceans[0].y);
            actionsTaken.push('embark');
          }
        }
      }

      if (state.winnerId || unit.hp <= 0) continue;

      // Priority D: Single Attack per turn
      if (!unit.hasActed && !unit.inShip && unit.hp > 0 && !state.winnerId) {
        const attackables = state.units.filter((e) => ENGINE.canAttackTarget(state, unit, e));
        if (attackables.length > 0) {
          let bestTarget = null;
          let bestVal = -9999;
          for (const e of attackables) {
            const p = ENGINE.previewCombat(state, unit.id, e.id);
            if (!p) continue;
            let val = p.damage * 4 - p.counterDamage * (isHard ? 3.2 : isMed ? 2.3 : 1.5);
            if (p.killsDefender) val += isHard ? 45 : isMed ? 34 : 22;
            if (p.killsAttacker) val -= isHard ? (unit.isKing ? 140 : 60) : isMed ? (unit.isKing ? 100 : 40) : 25;
            if (e.isKing) val += isHard ? 75 : isMed ? 55 : 35;
            if (e.isGeneral) val += isHard ? 45 : isMed ? 30 : 15;
            if (p.ambush && (isHard || isMed)) val += isHard ? 12 : 8;
            if (val > bestVal) {
              bestVal = val;
              bestTarget = e;
            }
          }
          const minAttackVal = unit.isKing ? 5 : isHard ? -15 : isMed ? -25 : -40;
          if (bestTarget && bestVal > minAttackVal) {
            ENGINE.attackUnit(state, unit.id, bestTarget.id);
            actionsTaken.push('attack');
          }
        }
      }

      // Priority E: Hard bots use Sabotage & Spy Recon; Medium uses Sabotage occasionally
      if ((isHard || (isMed && state.turn % 2 === 1)) && !unit.hasActed && !unit.inShip && unit.hp > 0) {
        const sabTargets = ENGINE.getSabotageTargets(state, unit);
        const unsabotaged = sabTargets.filter((e) => e.sabotagedTurns === 0);
        if (unsabotaged.length > 0) {
          unsabotaged.sort((a, b) => (b.isGeneral ? 10 : 0) - (a.isGeneral ? 10 : 0) || b.hp - a.hp);
          ENGINE.sabotageAction(state, unit.id, unsabotaged[0].id);
          actionsTaken.push('sabotage');
        } else if (isHard && ENGINE.getUnitStats(state, unit).infiltration >= 2) {
          const nearbyHidden = state.units.some(
            (e) =>
              e.hp > 0 &&
              !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) &&
              !e.revealedTo[player.id] &&
              ENGINE.chebyshev(unit.x, unit.y, e.x, e.y) <= 1 + ENGINE.getUnitStats(state, unit).infiltration
          );
          if (nearbyHidden) {
            ENGINE.spyAction(state, unit.id);
            actionsTaken.push('spy');
          }
        }
      }
    }

    // Priority F: Bot Diplomacy — renew expiring truces or occasionally offer a truce (respects 5-turn declined cooldown)
    if (ENGINE.getPlayerActiveTruces && ENGINE.respondTruceRenewal) {
      const myTruces = ENGINE.getPlayerActiveTruces(state, player.id);
      for (const tr of myTruces) {
        if (tr.turnsRemaining === 1 && !(tr.renewBy && tr.renewBy[player.id])) {
          ENGINE.respondTruceRenewal(state, tr.id, player.id, Math.random() < 0.65);
        }
      }
    }
    if (state.turn >= 2 && ENGINE.canOfferTruce && ENGINE.offerTruce && Math.random() < 0.18) {
      const candidates = state.players.filter((other) => !other.eliminated && other.id !== player.id && ENGINE.canOfferTruce(state, player.id, other.id).ok);
      if (candidates.length > 0) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        ENGINE.offerTruce(state, player.id, pick.id);
        actionsTaken.push('offer_truce');
      }
    }

    return actionsTaken;
  }

  return { runBotTurn, isTeammateSettlementTile };
});
