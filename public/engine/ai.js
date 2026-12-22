(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./data.js'), require('./mapGen.js'), require('./gameEngine.js'));
  } else {
    root.RoC = root.RoC || {};
    root.RoC.AI = factory(root.RoC.DATA, root.RoC.MAP, root.RoC.ENGINE);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DATA, MAP, ENGINE) {
  const { tileKey } = MAP;

  function pickBotClass(state, player, diff) {
    const isHard = diff === 'hard';
    const isMed = diff === 'medium';
    const myUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === player.id);
    const faction = DATA.FACTIONS[player.factionId];

    // Check if our Capital is threatened on Medium/Hard -> recruit Shieldwall!
    if ((isHard || isMed) && player.capitalPos && player.gold >= DATA.CLASSES.shieldwall.cost) {
      const threatNearCap = state.units.some(
        (e) => e.hp > 0 && !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) && ENGINE.chebyshev(e.x, e.y, player.capitalPos.x, player.capitalPos.y) <= (isHard ? 3 : 2)
      );
      const guards = myUnits.filter((u) => u.classId === 'shieldwall').length;
      if (threatNearCap && guards < (isHard ? 2 : 1)) return 'shieldwall';
    }

    // Druids love their signature Wayfarers!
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

  function pickBotOfficerOrGod(player, idx, diff) {
    const isHard = diff === 'hard';
    const buffs = isHard
      ? ['attack', 'range', 'speed', 'defense', 'infiltration', 'sight']
      : Object.keys(DATA.OFFICER_BUFFS);
    return { officerBuff: buffs[idx % buffs.length] };
  }

  function pickBotGeneralPower(player, idx, diff) {
    const list = (DATA.FACTION_GENERAL_POWERS && DATA.FACTION_GENERAL_POWERS[player.factionId]) || [];
    if (list.length === 0) return null;
    if (diff === 'hard') {
      const strike = list.find((p) => p.active === 'thunderbolt');
      if (strike && idx % 2 === 0) return strike.id;
    }
    return list[idx % list.length].id;
  }

  function runBotTurn(state) {
    const player = ENGINE.getCurrentPlayer(state);
    if (!player || !player.isBot || state.winnerId) return [];

    const diff = player.botDifficulty === 'easy' ? 'easy' : player.botDifficulty === 'hard' ? 'hard' : 'medium';
    const isHard = diff === 'hard';
    const isMed = diff === 'medium';
    const actionsTaken = [];
    const faction = DATA.FACTIONS[player.factionId];

    // 1. Craft General (Hard: immediately; Medium: turn 4+; Easy: turn 7+)
    if (ENGINE.canCraftGeneral(state, player.id) && (isHard || (isMed && state.turn >= 4) || state.turn >= 7)) {
      const genPowerId = pickBotGeneralPower(player, state.turn, diff);
      const res = ENGINE.craftGeneral(state, player.id, {
        name: faction.generalNames[0],
        generalPowerId: genPowerId,
        godId: player.factionId === 'greeks' ? genPowerId : undefined,
      });
      if (res.ok) actionsTaken.push('craft_general');
    }

    // 2. Enlist new platoons (Easy: cap 4 & skips even turns; Medium: cap 6 & 1-2/turn; Hard: cap 8 & 3/turn)
    const maxUnits = isHard ? 8 : isMed ? 6 : 4;
    const maxRecruitPerTurn = isHard ? 3 : isMed ? 2 : 1;
    let safety = 0;
    while (safety++ < maxRecruitPerTurn) {
      if (diff === 'easy' && state.turn % 2 === 0 && safety === 1) break;
      const myUnits = state.units.filter((u) => u.hp > 0 && u.ownerId === player.id);
      if (myUnits.length >= maxUnits) break;
      const spawns = ENGINE.getEnlistSpawnTiles(state, player.id);
      if (spawns.length === 0) break;
      // Medium & Hard bots save for General once 3 platoons are built
      if ((isHard || isMed) && !player.generalCrafted && player.platoonsBuilt >= DATA.GENERAL_UNLOCK_PLATOONS && player.gold < DATA.GENERAL_COST) {
        break;
      }
      const clsId = pickBotClass(state, player, diff);
      if (!clsId) break;
      const choice = pickBotOfficerOrGod(player, player.platoonsBuilt + 1, diff);
      const name = faction.platoonNames[player.platoonsBuilt % faction.platoonNames.length];
      const res = ENGINE.enlistPlatoon(state, player.id, {
        classId: clsId,
        name,
        officerBuff: choice.officerBuff,
      });
      if (!res.ok) break;
      actionsTaken.push('enlist');
    }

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

      // Priority B: Medics heal nearby injured ally
      const healTargets = ENGINE.getHealTargets(state, unit);
      if (healTargets.length > 0) {
        healTargets.sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
        ENGINE.healAction(state, unit.id, healTargets[0].id);
        actionsTaken.push('heal');
      }

      // Priority C: Movement (and Smart Ship Embark on Medium/Hard)
      if (unit.movesLeft > 0) {
        const wid = ENGINE.getUnitWorldId(unit);
        const reachable = ENGINE.getReachableTiles(state, unit);
        const candidates = Object.keys(reachable).map((k) => {
          const [x, y] = k.split(',').map(Number);
          return { x, y, cost: reachable[k] };
        });

        const worldTiles = ENGINE.getWorldTiles(state, wid);
        const worldVis = ENGINE.getWorldVisible(state, player.id, wid);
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
        const enemies = state.units.filter(
          (e) => e.hp > 0 && !ENGINE.cannotAttackEachOther(state, e.ownerId, player.id) && !e.inShip && ENGINE.getUnitWorldId(e) === wid && worldVis[tileKey(e.x, e.y)]
        );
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
              // Ranged units on Medium/Hard prefer ideal attack range (2-3)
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

              // Explore fog bonus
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
          // Hard picks optimal #0; Medium picks #0 most turns and #1 occasionally; Easy picks among top 3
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

  return { runBotTurn };
});
