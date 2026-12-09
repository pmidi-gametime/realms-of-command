const test = require('node:test');
const assert = require('node:assert/strict');

const DATA = require('../public/engine/data.js');
const MAP = require('../public/engine/mapGen.js');
const ENGINE = require('../public/engine/gameEngine.js');
const AI = require('../public/engine/ai.js');

test('All 6 factions and 11 terrains (7 overworld + 4 underworld) are defined with expected traits', () => {
  assert.deepEqual(Object.keys(DATA.FACTIONS).sort(), [
    'denmark', 'druids', 'greeks', 'puebloans', 'romans', 'saxons',
  ]);
  assert.deepEqual(Object.keys(DATA.TERRAINS).sort(), [
    'cavern_chasm', 'cavern_floor', 'cavern_pillar', 'cavern_wall',
    'darklands', 'forest', 'mountain', 'ocean', 'plains', 'swamp', 'volcano',
  ]);
  assert.equal(DATA.FACTIONS.denmark.traits.swampMastery, true);
  assert.equal(DATA.FACTIONS.druids.traits.swampMastery, true);
  assert.equal(DATA.FACTIONS.druids.traits.druidWayfarers, true);
  assert.equal(DATA.FACTIONS.puebloans.traits.mountainMastery, true);
  assert.equal(DATA.FACTIONS.greeks.traits.godPowers, true);
});

test('Terrain movement rules: Puebloans master mountains, Denmark & Druids master swamps', () => {
  const state = ENGINE.createGame({
    seed: 42,
    players: [
      { name: 'Pueblo', factionId: 'puebloans', isBot: false },
      { name: 'Viking', factionId: 'denmark', isBot: false },
      { name: 'Roman', factionId: 'romans', isBot: false },
    ],
  });

  const puebloUnit = state.units[0];
  const vikingUnit = state.units[1];
  const romanUnit = state.units[2];

  const mtnTile = { terrain: 'mountain' };
  const swampTile = { terrain: 'swamp' };

  assert.equal(ENGINE.getTerrainMoveCost(state, puebloUnit, mtnTile), 1);
  assert.equal(ENGINE.getTerrainMoveCost(state, romanUnit, mtnTile), 3);

  assert.equal(ENGINE.getTerrainMoveCost(state, vikingUnit, swampTile), 1);
  assert.equal(ENGINE.getTerrainMoveCost(state, romanUnit, swampTile), 3);
});

test('Darklands always restrict vision to 1 tile ahead', () => {
  const state = ENGINE.createGame({
    seed: 99,
    mapMode: 'small',
    players: [{ name: 'Scout', factionId: 'romans', isBot: false, startClassId: 'outriders' }],
  });
  const u = state.units[0];
  // Place a strip of Darklands starting 2 tiles east
  state.tiles[MAP.tileKey(u.x + 1, u.y)].terrain = 'darklands';
  state.tiles[MAP.tileKey(u.x + 2, u.y)].terrain = 'darklands';
  ENGINE.recomputeVisibility(state, 'p1');

  const vis = state.visible.p1;
  assert.equal(Boolean(vis[MAP.tileKey(u.x + 1, u.y)]), true, '1 tile ahead in Darklands is visible');
  assert.equal(Boolean(vis[MAP.tileKey(u.x + 2, u.y)]), false, '2 tiles ahead in Darklands stays shrouded');
});

test('Ocean ships allow water transport with NO water combat', () => {
  const state = ENGINE.createGame({
    seed: 123,
    mapMode: 'small',
    players: [
      { name: 'P1', factionId: 'denmark', isBot: false },
      { name: 'P2', factionId: 'romans', isBot: false },
    ],
  });
  const u1 = state.units[0];
  const u2 = state.units[1];
  state.tiles[MAP.tileKey(u1.x + 1, u1.y)].terrain = 'ocean';
  state.tiles[MAP.tileKey(u1.x + 2, u1.y)].terrain = 'ocean';
  u2.x = u1.x + 2;
  u2.y = u1.y;
  u2.inShip = true;

  u1.movesLeft = 4;
  u1.hasActed = false;
  const res = ENGINE.embarkShip(state, u1.id, u1.x + 1, u1.y);
  assert.equal(res.ok, true);
  assert.equal(u1.inShip, true);
  assert.equal(u1.movesLeft, 0, 'Embarking onto water always ends the unit turn regardless of remaining moves');
  assert.equal(u1.hasMoved, true);
  assert.equal(u1.hasActed, true, 'Embarking marks the unit turn complete');
  assert.equal(ENGINE.canAttackTarget(state, u1, u2), false, 'No water combat on Ocean');
});

test('Stratego hidden units, Spy reveal, Sabotage, and Ambush work properly', () => {
  const state = ENGINE.createGame({
    seed: 77,
    mapMode: 'small',
    players: [
      { name: 'Saxon', factionId: 'saxons', isBot: false, startClassId: 'shadow_corps' },
      { name: 'Roman', factionId: 'romans', isBot: false, startClassId: 'vanguard' },
    ],
  });
  const s = state.units[0];
  const r = state.units[1];
  // Position units centrally so 3 tiles apart stays well inside small map bounds
  s.x = 0; s.y = 0;
  r.x = 3; r.y = 0;
  state.tiles[MAP.tileKey(r.x, r.y)].terrain = 'plains';
  ENGINE.recomputeAllVisibility(state);

  assert.equal(Boolean(r.revealedTo.p1), false, 'Distant enemy starts hidden (Stratego style)');
  const spyRes = ENGINE.spyAction(state, s.id);
  assert.equal(spyRes.ok, true);
  assert.equal(Boolean(r.revealedTo.p1), true, 'Spy unmasks hidden enemy from afar');

  // Test sabotage on next turn
  s.hasActed = false;
  r.x = s.x + 2;
  const sabRes = ENGINE.sabotageAction(state, s.id, r.id);
  assert.equal(sabRes.ok, true);
  assert.equal(r.sabotagedTurns, 2);
});

test('Enlisting 3 platoons unlocks Supreme General with army-wide command buff', () => {
  const state = ENGINE.createGame({
    seed: 55,
    mapMode: 'small',
    players: [
      { name: 'P1', factionId: 'denmark', isBot: false },
      { name: 'P2', factionId: 'romans', isBot: false },
    ],
  });
  const p1 = state.players[0];
  p1.gold = 50;
  assert.equal(ENGINE.canCraftGeneral(state, 'p1'), false);

  const baseAtkBefore = ENGINE.getUnitStats(state, state.units[0]).attack;

  assert.equal(ENGINE.enlistPlatoon(state, 'p1', { classId: 'marksmen', name: 'Fjord Bows', officerBuff: 'range' }).ok, true);
  assert.equal(ENGINE.enlistPlatoon(state, 'p1', { classId: 'outriders', name: 'Wolf Riders', officerBuff: 'speed' }).ok, true);
  assert.equal(p1.platoonsBuilt, 3);
  assert.equal(ENGINE.canCraftGeneral(state, 'p1'), true);

  const genRes = ENGINE.craftGeneral(state, 'p1', { name: 'Jarl Ragnar', commandBuff: 'attack' });
  assert.equal(genRes.ok, true);

  const baseAtkAfter = ENGINE.getUnitStats(state, state.units[0]).attack;
  assert.equal(baseAtkAfter, baseAtkBefore + 2, 'General boosts Attack of all friendly platoons');
});

test('Greeks patron gods are General-only (officers use standard buffs; Generals cast Zeus Thunderbolt & Apollo Solar Flare)', () => {
  const state = ENGINE.createGame({
    seed: 101,
    mapMode: 'small',
    players: [
      { name: 'Hellenes', factionId: 'greeks', isBot: false, startGodId: 'zeus' },
      { name: 'Target', factionId: 'romans', isBot: false },
    ],
  });
  const p1 = state.players[0];
  p1.gold = 60;
  const regularGreek = state.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  const e = state.units.find((u) => u.ownerId === 'p2' && !u.isKing);
  e.x = regularGreek.x + 2;
  e.y = regularGreek.y;
  state.tiles[MAP.tileKey(e.x, e.y)].terrain = 'plains';
  ENGINE.recomputeAllVisibility(state);

  // Regular Greek platoons no longer carry God powers
  assert.equal(regularGreek.godId, null, 'Regular Greek unit must not have a God power');
  assert.equal(ENGINE.canUseGodPower(state, regularGreek), false);
  assert.equal(ENGINE.useGodPower(state, regularGreek.id, e.x, e.y).ok, false);

  // Unlock and craft a Greek Supreme General with Zeus
  p1.platoonsBuilt = 3;
  const genRes = ENGINE.craftGeneral(state, 'p1', { name: 'Pericles', generalPowerId: 'zeus' });
  assert.equal(genRes.ok, true, genRes.error);
  const gen = genRes.unit;
  gen.hasActed = false;
  const dir = gen.x >= 0 ? -1 : 1;
  e.x = gen.x + 2 * dir;
  e.y = gen.y;
  e.inShip = false;
  state.tiles[MAP.tileKey(e.x, e.y)].terrain = 'plains';
  ENGINE.recomputeAllVisibility(state);

  const hpBefore = e.hp;
  const zRes = ENGINE.useGodPower(state, gen.id, e.x, e.y);
  assert.equal(zRes.ok, true, zRes.error);
  assert.equal(e.hp, hpBefore - 8, 'Zeus General Thunderbolt deals 8 piercing damage');
});

test('Druids exclusive Verdant Wayfarers can only be enlisted by Druids and self-heal', () => {
  const state = ENGINE.createGame({
    seed: 202,
    mapMode: 'small',
    players: [
      { name: 'Druid', factionId: 'druids', isBot: false },
      { name: 'Saxon', factionId: 'saxons', isBot: false },
    ],
  });
  state.players[0].gold = 20;
  state.players[1].gold = 20;

  const okDruid = ENGINE.enlistPlatoon(state, 'p1', { classId: 'wayfarers', name: 'Forest Striders', officerBuff: 'sight' });
  assert.equal(okDruid.ok, true);
  okDruid.unit.hp = 10;

  ENGINE.endTurn(state); // to p2
  const badSaxon = ENGINE.enlistPlatoon(state, 'p2', { classId: 'wayfarers', name: 'Copycats', officerBuff: 'sight' });
  assert.equal(badSaxon.ok, false);

  ENGINE.endTurn(state); // back to p1 -> self-supply heals +2 HP!
  assert.equal(okDruid.unit.hp, 12);
});

test('Expanding Frontier mode dynamically generates new chunks as units explore', () => {
  const state = ENGINE.createGame({
    seed: 303,
    mapMode: 'expanding',
    players: [{ name: 'Explorer', factionId: 'puebloans', isBot: false, startClassId: 'outriders' }],
  });
  const initialChunks = Object.keys(state.chunks).length;
  const u = state.units[0];
  u.x = state.bounds.maxX - 1;
  u.y = 0;
  u.movesLeft = 5;
  state.tiles[MAP.tileKey(u.x + 1, 0)] = { x: u.x + 1, y: 0, terrain: 'plains', objective: null, ownerId: null, revealedByFlare: 0 };

  const res = ENGINE.moveUnit(state, u.id, u.x + 1, 0);
  assert.equal(res.ok, true);
  assert.ok(Object.keys(state.chunks).length > initialChunks, 'New chunks generated on frontier push');
});

test('AI Bots complete turns cleanly without errors', () => {
  const state = ENGINE.createGame({
    seed: 404,
    mapMode: 'small',
    players: [
      { name: 'Bot Denmark', factionId: 'denmark', isBot: true },
      { name: 'Bot Greeks', factionId: 'greeks', isBot: true },
      { name: 'Bot Druids', factionId: 'druids', isBot: true },
    ],
  });
  for (let i = 0; i < 15 && !state.winnerId; i++) {
    AI.runBotTurn(state);
    ENGINE.endTurn(state);
  }
  assert.ok(state.turn >= 2);
});

test('Turn Recap filters by sight and preserves Stratego secrecy for unrevealed enemies', () => {
  const state = ENGINE.createGame({
    seed: 505,
    mapMode: 'small',
    players: [
      { name: 'Human', factionId: 'denmark', isBot: false },
      { name: 'Rival', factionId: 'romans', isBot: false, startPlatoonName: 'Secret Cohort' },
    ],
  });
  const p1Unit = state.units[0];
  const p2Unit = state.units[1];
  p1Unit.x = 0;
  p1Unit.y = 0;
  const startSeq = state.historySeq;

  // Move p2 in deep fog far away -> should NOT appear in p1's recap
  ENGINE.endTurn(state); // now p2's turn
  p2Unit.x = -7;
  p2Unit.y = -7;
  if (state.tiles[MAP.tileKey(p2Unit.x + 1, p2Unit.y)]) {
    state.tiles[MAP.tileKey(p2Unit.x + 1, p2Unit.y)].terrain = 'plains';
    ENGINE.recomputeAllVisibility(state);
    ENGINE.moveUnit(state, p2Unit.id, p2Unit.x + 1, p2Unit.y);
  }
  const hiddenRecap = ENGINE.getVisibleRecapEvents(state, 'p1', startSeq);
  assert.equal(hiddenRecap.length, 0, 'Enemy moves outside sight are hidden from recap');

  // Now move p2 within p1's sight (distance 2, unrevealed!) -> SHOULD appear, with masked Stratego name!
  const seq2 = state.historySeq;
  p2Unit.x = 3;
  p2Unit.y = 0;
  p2Unit.movesLeft = 3;
  p2Unit.revealedTo = { p2: true };
  state.tiles[MAP.tileKey(2, 0)].terrain = 'plains';
  state.tiles[MAP.tileKey(3, 0)].terrain = 'plains';
  ENGINE.recomputeAllVisibility(state);
  ENGINE.moveUnit(state, p2Unit.id, 2, 0);

  const visibleRecap = ENGINE.getVisibleRecapEvents(state, 'p1', seq2);
  assert.equal(visibleRecap.length, 1, 'Enemy move inside sight appears in recap');
  assert.equal(visibleRecap[0].isMasked, true, 'Unrevealed enemy name stays masked in recap');
  assert.equal(visibleRecap[0].displayUnitName, 'Unknown Romans Platoon');
});

test('Forest movement cost is 1.5 so Speed 3 platoons can traverse 2 forest tiles', () => {
  const state = ENGINE.createGame({
    seed: 606,
    mapMode: 'small',
    players: [{ name: 'P1', factionId: 'greeks', isBot: false, startClassId: 'vanguard', startGodId: 'zeus' }],
  });
  const u = state.units[0];
  assert.equal(DATA.TERRAINS.forest.moveCost, 1.5);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = 1; dx <= 2; dx++) {
      state.tiles[MAP.tileKey(u.x + dx, u.y + dy)].terrain = 'forest';
    }
  }
  u.movesLeft = 3;

  const reachable = ENGINE.getReachableTiles(state, u);
  assert.equal(reachable[MAP.tileKey(u.x + 1, u.y)], 1.5);
  assert.equal(reachable[MAP.tileKey(u.x + 2, u.y)], 3);
});

test('Victory Charge / Second Wind is removed: unit gets 1 attack per turn even after a kill', () => {
  const state = ENGINE.createGame({
    seed: 707,
    mapMode: 'small',
    players: [
      { name: 'Viking', factionId: 'denmark', isBot: false, startClassId: 'marksmen', startOfficerBuff: 'attack' },
      { name: 'Rival', factionId: 'romans', isBot: false },
    ],
  });
  const attacker = state.units[0];
  const e1 = state.units[1];
  attacker.x = 0; attacker.y = 0;
  e1.x = 2; e1.y = 0; e1.hp = 2;
  const e2 = Object.assign({}, e1, { id: 'u_extra', name: 'Target 2', x: 2, y: 1, hp: 2 });
  state.units.push(e2);
  state.tiles[MAP.tileKey(e1.x, e1.y)].terrain = 'plains';
  state.tiles[MAP.tileKey(e2.x, e2.y)].terrain = 'plains';
  ENGINE.recomputeAllVisibility(state);

  const res1 = ENGINE.attackUnit(state, attacker.id, e1.id);
  assert.equal(res1.ok, true);
  assert.equal(attacker.hasActed, true, 'Unit finishes acting after a kill (no Second Wind)');
  assert.equal(ENGINE.canAttackTarget(state, attacker, e2), false, 'Cannot chain-attack a second unit');
});

test('D20 neutral terrain encounters (Darklands 25%, Forest 10%, Mountain 10%) resolve win (3+) and loss (1-2)', () => {
  assert.equal(DATA.ENCOUNTERS.darklands.chance, 0.25);
  assert.equal(DATA.ENCOUNTERS.darklands.name, 'Shadow Cloak');
  assert.equal(DATA.ENCOUNTERS.forest.chance, 0.10);
  assert.equal(DATA.ENCOUNTERS.forest.name, 'Evil Sprite');
  assert.equal(DATA.ENCOUNTERS.mountain.chance, 0.10);
  assert.equal(DATA.ENCOUNTERS.mountain.name, 'Demon Eagle');

  const state = ENGINE.createGame({
    seed: 808,
    mapMode: 'small',
    players: [{ name: 'Hero', factionId: 'denmark', isBot: false }],
  });
  const u = state.units[0];
  const p = state.players[0];

  // Queue a Darklands Shadow Cloak encounter manually and test roll 3 (win), roll 20 (crit win), roll 2 (loss)
  state.pendingEncounters.push({
    id: 'enc_win', playerId: 'p1', factionId: 'denmark', unitId: u.id, unitName: u.name, classId: u.classId,
    x: u.x, y: u.y, terrain: 'darklands', enemyId: 'shadow_cloak', enemyName: 'Shadow Cloak', rollNeeded: 3,
  });
  const goldBefore = p.gold;
  const winRes = ENGINE.resolveEncounter(state, 'enc_win', 3);
  assert.equal(winRes.won, true);
  assert.equal(p.gold, goldBefore + 3);

  state.pendingEncounters.push({
    id: 'enc_loss', playerId: 'p1', factionId: 'denmark', unitId: u.id, unitName: u.name, classId: u.classId,
    x: u.x, y: u.y, terrain: 'mountain', enemyId: 'demon_eagle', enemyName: 'Demon Eagle', rollNeeded: 3,
  });
  const hpBefore = u.hp;
  const lossRes = ENGINE.resolveEncounter(state, 'enc_loss', 2);
  assert.equal(lossRes.won, false);
  assert.equal(u.hp, hpBefore - 5);

  state.pendingEncounters.push({
    id: 'enc_crit', playerId: 'p1', factionId: 'denmark', unitId: u.id, unitName: u.name, classId: u.classId,
    x: u.x, y: u.y, terrain: 'forest', enemyId: 'evil_sprite', enemyName: 'Evil Sprite', rollNeeded: 3,
  });
  const critRes = ENGINE.resolveEncounter(state, 'enc_crit', 20);
  assert.equal(critRes.critWin, true);
  assert.equal(critRes.healAmount, 4);
});

test('Easy and Hard AI bots both execute full turns cleanly', () => {
  const state = ENGINE.createGame({
    seed: 909,
    mapMode: 'small',
    players: [
      { name: 'Easy Bot', factionId: 'romans', isBot: true, botDifficulty: 'easy' },
      { name: 'Hard Bot', factionId: 'saxons', isBot: true, botDifficulty: 'hard' },
    ],
  });
  assert.equal(state.players[0].botDifficulty, 'easy');
  assert.equal(state.players[1].botDifficulty, 'hard');
  for (let i = 0; i < 12 && !state.winnerId; i++) {
    AI.runBotTurn(state);
    ENGINE.endTurn(state);
  }
  assert.ok(state.turn >= 2);
});

test('Human players never spawn in or within 3 tiles of Darklands across many seeds', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const state = ENGINE.createGame({
      seed: seed * 1337,
      mapMode: 'expanding',
      players: [
        { name: 'Human', factionId: 'denmark', isBot: false },
        { name: 'Bot', factionId: 'romans', isBot: true },
      ],
    });
    const cap = state.players[0].capitalPos;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const t = state.tiles[MAP.tileKey(cap.x + dx, cap.y + dy)];
        assert.ok(t, 'Starting homeland tile exists');
        assert.notEqual(t.terrain, 'darklands', `Seed ${seed}: no Darklands near human spawn (${dx},${dy})`);
      }
    }
  }
});

test('Capturing a village allows naming it and lists that name in deploy spawn locations', () => {
  const state = ENGINE.createGame({
    seed: 1212,
    mapMode: 'small',
    players: [{ name: 'Alex', factionId: 'denmark', isBot: false }],
  });
  const u = state.units[0];
  const vx = u.x + 1;
  const vy = u.y;
  state.tiles[MAP.tileKey(vx, vy)].terrain = 'plains';
  state.tiles[MAP.tileKey(vx, vy)].objective = 'village';
  state.tiles[MAP.tileKey(vx, vy)].ownerId = null;

  const moveRes = ENGINE.moveUnit(state, u.id, vx, vy);
  assert.equal(moveRes.ok, true);
  assert.ok(moveRes.villageCapture, 'Moving onto neutral village triggers villageCapture');

  const nameRes = ENGINE.nameObjective(state, vx, vy, 'Dragonhold');
  assert.equal(nameRes.ok, true);
  assert.equal(state.tiles[MAP.tileKey(vx, vy)].siteName, 'Dragonhold');

  const spawns = ENGINE.getEnlistSpawnTiles(state, 'p1');
  const names = spawns.map((s) => s.siteName);
  assert.ok(names.includes("Alex's Capital"), 'Capital name appears in spawn list');
  assert.ok(names.includes('Dragonhold'), 'Custom village name appears in spawn list');
});

test('Royal King spawns at Capital, enters enemy Capital Jail on capture, transfers on 3rd-party conquest, and is rescued by own faction', () => {
  const state = ENGINE.createGame({
    seed: 1515,
    mapMode: 'medium',
    players: [
      { name: 'Vikings', factionId: 'denmark', isBot: false },
      { name: 'Romans', factionId: 'romans', isBot: false },
      { name: 'Greeks', factionId: 'greeks', isBot: false },
    ],
  });

  const p1King = state.units.find((u) => u.isKing && u.ownerId === 'p1');
  const p2King = state.units.find((u) => u.isKing && u.ownerId === 'p2');
  const p3King = state.units.find((u) => u.isKing && u.ownerId === 'p3');
  assert.ok(p1King && p2King && p3King, 'Every faction spawns with a Royal King');
  assert.equal(p1King.x, state.players[0].capitalPos.x);
  assert.equal(p1King.y, state.players[0].capitalPos.y);

  // 1. P1 captures P2's King -> locked in P1's Capital Jail AND +20 Gold bounty!
  const p1Unit = state.units[0];
  const p1GoldBefore = state.players[0].gold;
  p1Unit.x = 0; p1Unit.y = 0;
  p2King.x = 1; p2King.y = 0; p2King.hp = 2;
  state.tiles[MAP.tileKey(0, 0)].terrain = 'plains';
  state.tiles[MAP.tileKey(1, 0)].terrain = 'plains';
  ENGINE.recomputeAllVisibility(state);

  const atkRes = ENGINE.attackUnit(state, p1Unit.id, p2King.id);
  assert.equal(atkRes.ok, true);
  assert.equal(atkRes.kingEvents.length, 1);
  assert.equal(atkRes.kingEvents[0].type, 'jailed');
  assert.equal(atkRes.kingEvents[0].bountyGold, 20);
  assert.equal(state.players[0].gold, p1GoldBefore + 20, 'Capturing an enemy King awards +20 Gold');
  assert.equal(p2King.jailedByPlayerId, 'p1');
  const p1Cap = state.players[0].capitalPos;
  assert.equal(ENGINE.getJailedKingsAt(state, p1Cap.x, p1Cap.y).length, 1);

  // 2. P3 (third party!) captures P1's Capital -> P2's King is TRANSFERRED to P3's Capital Jail!
  p1King.x = p1Cap.x + 2; p1King.y = p1Cap.y; // move P1 king off capital so P3 can walk in
  const p3Unit = state.units[2];
  state.currentPlayerIndex = 2; // P3's turn
  p3Unit.x = p1Cap.x - 1; p3Unit.y = p1Cap.y; p3Unit.movesLeft = 4;
  state.tiles[MAP.tileKey(p3Unit.x, p3Unit.y)].terrain = 'plains';
  const transferMove = ENGINE.moveUnit(state, p3Unit.id, p1Cap.x, p1Cap.y);
  assert.equal(transferMove.ok, true);
  assert.equal(transferMove.kingEvents.length, 1);
  assert.equal(transferMove.kingEvents[0].type, 'transferred');
  assert.equal(p2King.jailedByPlayerId, 'p3', 'Captive King transfers to new conqueror Capital Jail');
  const p3Cap = state.players[2].capitalPos;
  assert.equal(ENGINE.getJailedKingsAt(state, p3Cap.x, p3Cap.y).length, 1);

  // 3. P2 captures P3's Capital -> P2's King is RESCUED at full HP!
  p3King.x = p3Cap.x + 2; p3King.y = p3Cap.y; // clear tile
  const p2Unit = state.units[1];
  state.currentPlayerIndex = 1; // P2's turn
  p2Unit.x = p3Cap.x - 1; p2Unit.y = p3Cap.y; p2Unit.movesLeft = 4;
  state.tiles[MAP.tileKey(p2Unit.x, p2Unit.y)].terrain = 'plains';
  const rescueMove = ENGINE.moveUnit(state, p2Unit.id, p3Cap.x, p3Cap.y);
  assert.equal(rescueMove.ok, true);
  assert.equal(rescueMove.kingEvents.length, 1);
  assert.equal(rescueMove.kingEvents[0].type, 'rescued');
  assert.equal(p2King.jailedByPlayerId, null);
  assert.equal(p2King.hp, p2King.maxHp, 'Rescued King returns at full HP');
});

test('Elite Vanguard has higher attack and slight speed buff for more gold, and King cannot be enlisted', () => {
  const v = DATA.CLASSES.vanguard;
  const ev = DATA.CLASSES.elite_vanguard;
  assert.equal(ev.maxHp, v.maxHp);
  assert.equal(ev.defense, v.defense);
  assert.equal(ev.sight, v.sight);
  assert.equal(ev.range, v.range);
  assert.equal(ev.infiltration, v.infiltration);
  assert.ok(ev.attack > v.attack, 'Elite Vanguard has higher attack');
  assert.ok(ev.speed > v.speed, 'Elite Vanguard has movement buff');
  assert.ok(ev.cost > v.cost, 'Elite Vanguard costs more gold');

  const state = ENGINE.createGame({
    seed: 1616,
    mapMode: 'small',
    players: [{ name: 'P1', factionId: 'denmark', isBot: false }],
  });
  state.players[0].gold = 25;
  const okEv = ENGINE.enlistPlatoon(state, 'p1', { classId: 'elite_vanguard', name: 'Royal Huskarls', officerBuff: 'attack' });
  assert.equal(okEv.ok, true);
  const badKing = ENGINE.enlistPlatoon(state, 'p1', { classId: 'king', name: 'Fake King' });
  assert.equal(badKing.ok, false, 'Cannot enlist extra Kings');
});

test('Terrain Preferences shape world biome generation distinctly', () => {
  const countTerrain = (pref, target) => {
    const st = ENGINE.createGame({
      seed: 98765,
      mapMode: 'medium',
      terrainPref: pref,
      players: [{ name: 'Tester', factionId: 'denmark', isBot: true }],
    });
    return Object.values(st.tiles).filter((t) => t.terrain === target).length;
  };
  assert.ok(countTerrain('plains', 'plains') > countTerrain('peaks', 'plains'), 'Plains preference produces more plains');
  assert.ok(countTerrain('peaks', 'mountain') > countTerrain('plains', 'mountain'), 'Peaks preference produces more mountains');
  assert.ok(countTerrain('archipelago', 'ocean') > countTerrain('balanced', 'ocean'), 'Archipelago preference produces more oceans');
  assert.ok(countTerrain('wilds', 'forest') > countTerrain('plains', 'forest'), 'Wilds preference produces more forests');
});

test('Recover Health forfeits full turn to restore full HP and clears Sabotage, blocked after moving', () => {
  const state = ENGINE.createGame({
    seed: 1717,
    mapMode: 'small',
    players: [{ name: 'P1', factionId: 'denmark', isBot: false }],
  });
  const u = state.units[0];
  u.hp = 4;
  u.sabotagedTurns = 2;
  assert.equal(ENGINE.canRecover(state, u), true);

  const rec = ENGINE.recoverUnit(state, u.id);
  assert.equal(rec.ok, true);
  assert.equal(rec.healed, u.maxHp - 4);
  assert.equal(u.hp, u.maxHp, 'Unit should restore health to full HP');
  assert.equal(u.sabotagedTurns, 0);
  assert.equal(u.movesLeft, 0);
  assert.equal(u.hasActed, true);

  // Next turn: move first -> cannot recover!
  ENGINE.endTurn(state);
  u.hp = 8;
  state.tiles[MAP.tileKey(u.x + 1, u.y)].terrain = 'plains';
  ENGINE.moveUnit(state, u.id, u.x + 1, u.y);
  assert.equal(ENGINE.canRecover(state, u), false, 'Cannot recover after moving');
  assert.equal(ENGINE.recoverUnit(state, u.id).ok, false);
});

test('Human defeat immediately ends game with ranked standings and supports fog-free Spectator Mode', () => {
  const state = ENGINE.createGame({
    seed: 1818,
    mapMode: 'small',
    winCondition: 'conquest',
    players: [
      { name: 'Human', factionId: 'denmark', isBot: false },
      { name: 'Bot Alpha', factionId: 'romans', isBot: true },
      { name: 'Bot Beta', factionId: 'greeks', isBot: true },
    ],
  });

  // Wipe out Human capital and units so Human is eliminated while 2 bots remain alive
  const hCap = state.players[0].capitalPos;
  state.tiles[MAP.tileKey(hCap.x, hCap.y)].ownerId = 'p2';
  for (const u of state.units) {
    if (u.ownerId === 'p1') u.hp = 0;
  }

  // Trigger win condition check via endTurn
  ENGINE.endTurn(state);
  assert.equal(state.allHumansDefeated, true, 'All humans defeated flag set');
  assert.ok(state.winnerId, 'Game ended immediately with a declared winner');

  const rankings = ENGINE.getRankings(state);
  assert.equal(rankings.length, 3);
  assert.equal(rankings[0].player.id, state.winnerId);
  assert.equal(rankings[2].player.id, 'p1', 'Eliminated human ranked last');

  // Enable Spectator Mode -> clears winnerId so bots can continue battling!
  ENGINE.enableSpectatorMode(state);
  assert.equal(state.spectatorMode, true);
  assert.equal(state.winnerId, null);
  for (let i = 0; i < 6 && !state.winnerId; i++) {
    AI.runBotTurn(state);
    ENGINE.endTurn(state);
  }
  assert.ok(state.turn >= 2, 'Bots keep battling cleanly in Spectator Mode');
});

test('Supernatural events trigger every 2-3 turns and grant permanent buffs (Excalibur, Alien Tech, etc.)', () => {
  const state = ENGINE.createGame({
    seed: 1919,
    mapMode: 'small',
    players: [
      { name: 'Hero', factionId: 'denmark', isBot: false },
      { name: 'Rival', factionId: 'romans', isBot: true },
    ],
  });
  assert.ok(state.nextSupernaturalTurn === 2 || state.nextSupernaturalTurn === 3, 'First supernatural event scheduled on Turn 2 or 3');

  const u = state.units[0];
  const atkBefore = ENGINE.getUnitStats(state, u).attack;
  const rngBefore = ENGINE.getUnitStats(state, u).range;
  const sightBefore = ENGINE.getUnitStats(state, u).sight;

  const exEv = ENGINE.triggerSupernaturalEvent(state, 'p1', 'excalibur');
  assert.ok(exEv);
  assert.equal(exEv.eventId, 'excalibur');
  assert.equal(ENGINE.getUnitStats(state, u).attack, atkBefore + 2, 'Excalibur adds +2 Attack');
  assert.equal(state.pendingSupernatural.length, 1, 'Queued cutscene for human player');
  assert.equal(ENGINE.consumeSupernaturalEvent(state, exEv.id), true);
  assert.equal(state.pendingSupernatural.length, 0);

  const alienEv = ENGINE.triggerSupernaturalEvent(state, 'p1', 'alien_tech');
  assert.ok(alienEv);
  assert.equal(ENGINE.getUnitStats(state, u).range, rngBefore + 1, 'Alien tech adds +1 Range');
  assert.equal(ENGINE.getUnitStats(state, u).sight, sightBefore + 1, 'Alien tech adds +1 Sight');

  // Verify automatic round-wrap scheduling fires on Turn 2-3 and reschedules 2-3 turns later
  const targetTurn = state.nextSupernaturalTurn;
  let fired = null;
  while (state.turn < targetTurn) {
    const r1 = ENGINE.endTurn(state);
    if (r1.supernaturalEvent) fired = r1.supernaturalEvent;
  }
  assert.ok(fired, 'Supernatural event fired automatically on scheduled turn');
  const nextDelta = state.nextSupernaturalTurn - state.turn;
  assert.ok(nextDelta === 2 || nextDelta === 3, `Next supernatural event scheduled 2-3 turns later (got ${nextDelta})`);
});

test('Volcano rules: 0 volcanoes in Balanced/Great Plains/Deep Wilds, volcanoes embedded in Mountain Ranges for volcano-enabled realms', () => {
  const counts = { plains: 0, forest: 0, ocean: 0, darklands: 0, mountain: 0, swamp: 0, volcano: 0 };
  let total = 0;
  for (let s = 1; s <= 6; s++) {
    const seed = s * 12345;
    for (let y = -35; y < 35; y++) {
      for (let x = -35; x < 35; x++) {
        counts[MAP.pickTerrain(seed, x, y, 'balanced')]++;
        total++;
      }
    }
  }
  const pct = (k) => (counts[k] / total) * 100;
  assert.ok(Math.abs(pct('plains') - 50) <= 3.0, `Plains ~50% base biome before mountain ranges (got ${pct('plains').toFixed(1)}%)`);
  assert.ok(Math.abs(pct('forest') - 20) <= 3.0, `Forest ~20% (got ${pct('forest').toFixed(1)}%)`);
  assert.ok(Math.abs(pct('ocean') - 10) <= 2.5, `Ocean ~10% (got ${pct('ocean').toFixed(1)}%)`);
  assert.ok(Math.abs(pct('darklands') - 10) <= 2.5, `Darklands ~10% (got ${pct('darklands').toFixed(1)}%)`);
  assert.ok(Math.abs(pct('swamp') - 10) <= 2.5, `Swamp ~10% (got ${pct('swamp').toFixed(1)}%)`);
  assert.equal(counts.mountain, 0, 'Base biome generator must not scatter random mountains outside Mountain Ranges');
  assert.equal(counts.volcano, 0, 'Balanced mode must have 0 volcanoes');

  const countVolcanoClusters = (st) => {
    const seen = new Set();
    let clusters = 0;
    for (const k in st.tiles) {
      if (st.tiles[k].terrain !== 'volcano' || seen.has(k)) continue;
      clusters++;
      const stack = [k];
      seen.add(k);
      while (stack.length) {
        const [cx, cy] = stack.pop().split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = `${cx + dx},${cy + dy}`;
          if (!seen.has(nk) && st.tiles[nk] && st.tiles[nk].terrain === 'volcano') {
            seen.add(nk);
            stack.push(nk);
          }
        }
      }
    }
    return clusters;
  };

  // Balanced, Great Plains & Deep Wilds: strictly 0 volcanoes across 25 seeds; Great Plains also has 0 mountains & 0 darklands!
  for (const pref of ['balanced', 'plains', 'wilds']) {
    for (let s = 1; s <= 25; s++) {
      const st = ENGINE.createGame({
        seed: s * 7919 + 13,
        mapMode: 'small',
        terrainPref: pref,
        players: [
          { name: 'A', factionId: 'romans', isBot: false },
          { name: 'B', factionId: 'greeks', isBot: true },
        ],
      });
      assert.equal(countVolcanoClusters(st), 0, `${pref} seed ${s} must have 0 volcano clusters`);
      if (pref === 'plains') {
        const tiles = Object.values(st.tiles);
        assert.equal(tiles.filter((t) => t.terrain === 'mountain').length, 0, `Great Plains seed ${s} must have 0 mountains`);
        assert.equal(tiles.filter((t) => t.terrain === 'darklands').length, 0, `Great Plains seed ${s} must have 0 darklands`);
        const plainsShare = tiles.filter((t) => t.terrain === 'plains').length / tiles.length;
        assert.ok(plainsShare >= 0.55, `Great Plains seed ${s} should be primarily open plains (got ${(plainsShare * 100).toFixed(1)}%)`);
      }
    }
  }

  // Archipelago & Shadow Realm: strictly 1 to 3 volcano clusters across 20 seeds each
  for (const pref of ['archipelago', 'darklands']) {
    for (let s = 1; s <= 20; s++) {
      const st = ENGINE.createGame({
        seed: s * 7919 + 17,
        mapMode: s % 2 === 0 ? 'small' : 'large',
        terrainPref: pref,
        players: [
          { name: 'A', factionId: 'romans', isBot: false },
          { name: 'B', factionId: 'greeks', isBot: true },
        ],
      });
      const c = countVolcanoClusters(st);
      assert.ok(c >= 1 && c <= 3, `${pref} seed ${s} must have 1-3 volcano clusters (got ${c})`);
    }
  }

  // High Peaks: pared-back volcanoes (still present, but <10% impassable tiles) with plenty of open plains (>=25%)
  const peakState = ENGINE.createGame({
    seed: 12345,
    mapMode: 'large',
    terrainPref: 'peaks',
    players: [
      { name: 'A', factionId: 'puebloans', isBot: false },
      { name: 'B', factionId: 'denmark', isBot: true },
    ],
  });
  const peakTiles = Object.values(peakState.tiles);
  const peakVolcPct = (peakTiles.filter((t) => t.terrain === 'volcano').length / peakTiles.length) * 100;
  const peakPlainsPct = (peakTiles.filter((t) => t.terrain === 'plains').length / peakTiles.length) * 100;
  assert.ok(countVolcanoClusters(peakState) >= 1, 'High Peaks large map should still have volcanic peaks');
  assert.ok(peakVolcPct < 10, `High Peaks volcanoes should be pared back (<10%, got ${peakVolcPct.toFixed(1)}%)`);
  assert.ok(peakPlainsPct >= 25, `High Peaks should have plenty of open plains (>=25%, got ${peakPlainsPct.toFixed(1)}%)`);

  // Verify large cohesive biomes (at least 85% of tiles match >=2 orthogonal neighbors -> not splotchy!)
  let cohesive = 0;
  let checked = 0;
  for (let y = -20; y <= 20; y++) {
    for (let x = -20; x <= 20; x++) {
      const t = MAP.pickTerrain(12345, x, y, 'balanced');
      let same = 0;
      if (MAP.pickTerrain(12345, x + 1, y, 'balanced') === t) same++;
      if (MAP.pickTerrain(12345, x - 1, y, 'balanced') === t) same++;
      if (MAP.pickTerrain(12345, x, y + 1, 'balanced') === t) same++;
      if (MAP.pickTerrain(12345, x, y - 1, 'balanced') === t) same++;
      if (same >= 2) cohesive++;
      checked++;
    }
  }
  const cohesionPct = (cohesive / checked) * 100;
  assert.ok(cohesionPct >= 85, `Large biomes should be cohesive (>=85%, got ${cohesionPct.toFixed(1)}%)`);
});

test('Bots default to Medium difficulty and Easy/Medium/Hard bots all play cleanly', () => {
  const state = ENGINE.createGame({
    seed: 2020,
    mapMode: 'small',
    players: [
      { name: 'Default Bot', factionId: 'denmark', isBot: true },
      { name: 'Easy Bot', factionId: 'romans', isBot: true, botDifficulty: 'easy' },
      { name: 'Hard Bot', factionId: 'greeks', isBot: true, botDifficulty: 'hard' },
    ],
  });
  assert.equal(state.players[0].botDifficulty, 'medium', 'Bot difficulty defaults to medium');
  assert.equal(state.players[1].botDifficulty, 'easy');
  assert.equal(state.players[2].botDifficulty, 'hard');
  for (let i = 0; i < 15 && !state.winnerId; i++) {
    AI.runBotTurn(state);
    ENGINE.endTurn(state);
  }
  assert.ok(state.turn >= 2);
});

test('Conquering an enemy Capital allows renaming it and updates deploy locations', () => {
  const state = ENGINE.createGame({
    seed: 2121,
    mapMode: 'medium',
    players: [
      { name: 'Vikings', factionId: 'denmark', isBot: false },
      { name: 'Romans', factionId: 'romans', isBot: true },
      { name: 'Greeks', factionId: 'greeks', isBot: true },
    ],
  });

  const p1Unit = state.units[0];
  const p2Cap = state.players[1].capitalPos;
  // Clear P2's King off P2's Capital so P1 can conquer it
  const p2King = state.units.find((u) => u.isKing && u.ownerId === 'p2');
  p2King.x = p2Cap.x + 2;
  p2King.y = p2Cap.y;

  p1Unit.x = p2Cap.x - 1;
  p1Unit.y = p2Cap.y;
  p1Unit.movesLeft = 4;
  state.tiles[MAP.tileKey(p1Unit.x, p1Unit.y)].terrain = 'plains';

  const capMove = ENGINE.moveUnit(state, p1Unit.id, p2Cap.x, p2Cap.y);
  assert.equal(capMove.ok, true);
  assert.ok(capMove.capitalCapture, 'Capturing enemy Capital returns capitalCapture');
  assert.equal(capMove.capitalCapture.objective, 'capital');

  const renameRes = ENGINE.nameObjective(state, p2Cap.x, p2Cap.y, 'Valhalla Keep');
  assert.equal(renameRes.ok, true);
  assert.equal(state.tiles[MAP.tileKey(p2Cap.x, p2Cap.y)].siteName, 'Valhalla Keep');

  const spawns = ENGINE.getEnlistSpawnTiles(state, 'p1');
  assert.ok(spawns.some((s) => s.siteName === 'Valhalla Keep'), 'Renamed Capital appears in deploy locations');
});

test('Map generates abundant Gold Bounties (+3-6g) and Native Peoples Camps that convert into new platoons', () => {
  const state = ENGINE.createGame({
    seed: 2222,
    mapMode: 'medium',
    players: [{ name: 'Scout', factionId: 'denmark', isBot: false }],
  });

  const caches = Object.values(state.tiles).filter((t) => t.objective === 'cache');
  const camps = Object.values(state.tiles).filter((t) => t.objective === 'native_camp');
  assert.ok(caches.length >= 6, `Abundant Gold Bounties spawned (got ${caches.length})`);
  assert.ok(camps.length >= 3, `Multiple Native Peoples Camps spawned (got ${camps.length})`);

  // Test claiming a Gold Bounty (+3 to +6 Gold)
  const u = state.units[0];
  u.x = 0; u.y = 0; u.movesLeft = 4;
  state.tiles[MAP.tileKey(1, 0)].terrain = 'plains';
  state.tiles[MAP.tileKey(1, 0)].objective = 'cache';
  state.tiles[MAP.tileKey(1, 0)].ownerId = null;

  const goldBefore = state.players[0].gold;
  const bountyMove = ENGINE.moveUnit(state, u.id, 1, 0);
  assert.equal(bountyMove.ok, true);
  assert.ok(bountyMove.goldBounty >= 3 && bountyMove.goldBounty <= 6, `Gold bounty between 3 and 6 (got ${bountyMove.goldBounty})`);
  assert.equal(state.players[0].gold, goldBefore + bountyMove.goldBounty);
  assert.equal(state.tiles[MAP.tileKey(1, 0)].objective, null);

  // Test converting a Native Peoples Camp into a brand-new friendly platoon!
  state.tiles[MAP.tileKey(2, 0)].terrain = 'plains';
  state.tiles[MAP.tileKey(2, 0)].objective = 'native_camp';
  state.tiles[MAP.tileKey(2, 0)].ownerId = null;
  state.tiles[MAP.tileKey(3, 0)].terrain = 'plains';
  const unitsBefore = state.units.length;
  const builtBefore = state.players[0].platoonsBuilt;

  const campMove = ENGINE.moveUnit(state, u.id, 2, 0);
  assert.equal(campMove.ok, true);
  assert.ok(campMove.nativeRecruit, 'Native Peoples Camp converts into a new platoon');
  assert.equal(campMove.nativeRecruit.ownerId, 'p1');
  assert.equal(state.units.length, unitsBefore + 1);
  assert.equal(state.players[0].platoonsBuilt, builtBefore + 1);
  assert.equal(state.tiles[MAP.tileKey(2, 0)].objective, null);
});

// 28. Powerful volcano eruptions deal 18 dmg at distance 1 and 11 dmg at distance 2
test('Volcano eruptions deal heavy damage (18 inner ring, 11 outer ring, 0 beyond radius)', () => {
  const state = ENGINE.createGame({
    mapMode: 'small',
    seed: 9101,
    players: [
      { name: 'Alice', factionId: 'romans', startClass: 'vanguard' },
      { name: 'Bob', factionId: 'denmark', startClass: 'shieldwall', isBot: true },
    ],
  });

  // Ensure tiles around (0, 0) exist and place a single controlled volcano at (0, 0)
  for (const k in state.tiles) {
    if (state.tiles[k].terrain === 'volcano') state.tiles[k].terrain = 'plains';
  }
  const vTile = state.tiles[MAP.tileKey(0, 0)];
  vTile.terrain = 'volcano';

  const uInner = state.units[0]; // Vanguard (18 HP) -> adjacent should be incinerated (18 dmg)
  const uOuter = state.units[1]; // Shieldwall (24 HP) -> dist 2 should take 11 dmg (24 -> 13 HP)
  const uSafe = state.units.find((u) => u.isKing && u.ownerId === state.players[0].id);

  uInner.x = 1; uInner.y = 0; uInner.hp = 18;
  uOuter.x = 2; uOuter.y = 0; uOuter.hp = 24;
  uSafe.x = 3; uSafe.y = 0; uSafe.hp = 22;

  // Run eruptions until our single volcano triggers
  let eruptions = [];
  for (let tries = 0; tries < 500 && eruptions.length === 0; tries++) {
    eruptions = ENGINE.processVolcanoEruptions(state);
  }
  assert.equal(eruptions.length, 1, 'Controlled volcano should erupt');
  assert.equal(DATA.VOLCANO_DAMAGE_INNER, 18);
  assert.equal(DATA.VOLCANO_DAMAGE_OUTER, 11);
  assert.equal(uInner.hp, 0, 'Adjacent 18 HP Vanguard should be incinerated by 18 lava damage');
  assert.equal(uOuter.hp, 13, 'Distance-2 24 HP Shieldwall should drop to 13 HP (11 lava damage)');
  assert.equal(uSafe.hp, 22, 'Distance-3 unit outside blast radius should be unharmed');
  assert.equal(eruptions[0].victims.length, 2);
});

// 29. Resign option ends match with rankings when last human resigns, and continues cleanly in multi-human games
test('Resigning surrenders empire, frees jailed kings, ends solo-vs-bots match with rankings, and advances multi-human games', () => {
  // Case A: 1 Human vs 2 Bots -> resigning ends match immediately with rankings & allows Spectator Mode
  const soloState = ENGINE.createGame({
    mapMode: 'small',
    seed: 4412,
    players: [
      { name: 'Alice', factionId: 'romans', startClass: 'vanguard' },
      { name: 'Bot1', factionId: 'denmark', startClass: 'vanguard', isBot: true },
      { name: 'Bot2', factionId: 'greeks', startClass: 'vanguard', isBot: true },
    ],
  });
  const resSolo = ENGINE.resignPlayer(soloState, 'p1');
  assert.equal(resSolo.ok, true);
  assert.equal(soloState.players[0].eliminated, true);
  assert.equal(soloState.players[0].resigned, true);
  assert.equal(soloState.allHumansDefeated, true);
  assert.ok(soloState.winnerId, 'Leading bot should be declared winner on human resignation');
  assert.equal(soloState.units.filter((u) => u.ownerId === 'p1' && u.hp > 0).length, 0);

  // Case B: 2 Humans + 1 Bot -> 1st human resigns, match continues and turn advances to 2nd human
  const multiState = ENGINE.createGame({
    mapMode: 'small',
    seed: 4413,
    players: [
      { name: 'Dad', factionId: 'romans', startClass: 'vanguard' },
      { name: 'Son', factionId: 'denmark', startClass: 'vanguard' },
      { name: 'Bot', factionId: 'greeks', startClass: 'vanguard', isBot: true },
    ],
  });
  // Jail Son's King in Dad's Capital first to ensure resignation frees him
  const sonKing = multiState.units.find((u) => u.isKing && u.ownerId === 'p2');
  const dadCap = ENGINE.getPlayerOwnedObjectives(multiState, 'p1').find((t) => t.objective === 'capital');
  sonKing.hp = 0;
  sonKing.jailedByPlayerId = 'p1';
  sonKing.jailedAtKey = MAP.tileKey(dadCap.x, dadCap.y);

  const resMulti = ENGINE.resignPlayer(multiState, 'p1');
  assert.equal(resMulti.ok, true);
  assert.equal(resMulti.advancedTurn, true, 'Turn should advance away from resigning active player');
  assert.equal(multiState.winnerId, null, 'Match should continue while another human & bot remain');
  assert.equal(ENGINE.getCurrentPlayer(multiState).id, 'p2');
  assert.equal(sonKing.jailedByPlayerId, null, 'Enemy King jailed by resigning player should be freed');
  assert.equal(sonKing.hp, sonKing.maxHp, 'Freed King should return at full HP');
});

// 30. All 5 negative Supernatural / Wild Fate events work as designed
test('Negative supernatural events: Pooped Pants, Famine, Hawaii AWOL Rebellion, Plague (-10 HP), and Got Drunk (lose turn)', () => {
  const state = ENGINE.createGame({
    mapMode: 'small',
    seed: 5511,
    players: [
      { name: 'Alice', factionId: 'romans', startClass: 'vanguard' },
      { name: 'Bob', factionId: 'denmark', startClass: 'vanguard', isBot: true },
    ],
  });

  // Set up clean central plains + a Village at (2, 0)
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 3; x++) {
      const t = state.tiles[MAP.tileKey(x, y)];
      if (t) { t.terrain = 'plains'; t.objective = null; t.ownerId = null; }
    }
  }
  state.tiles[MAP.tileKey(2, 0)].objective = 'village';

  const u1 = state.units[0]; // Alice's Vanguard (18 HP, SPD 3)
  const enemy = state.units[1]; // Bob's Vanguard
  u1.x = 0; u1.y = 0; u1.hp = 18; u1.hasMoved = false; u1.hasActed = false;
  enemy.x = 1; enemy.y = 0; enemy.hp = 18;
  ENGINE.recomputeAllVisibility(state);

  // 1) Pooped Pants: cannot attack until visiting Village/Capital to change underwear
  assert.equal(ENGINE.canAttackTarget(state, u1, enemy), true, 'Unit can attack normally before mishap');
  const poopRec = ENGINE.triggerSupernaturalEvent(state, 'p1', 'pooped_pants');
  assert.equal(poopRec.isNegative, true);
  assert.equal(u1.needsUnderwearChange, true);
  assert.equal(ENGINE.canAttackTarget(state, u1, enemy), false, 'Cannot attack while needing underwear change!');

  // Move to Village at (2, 0) via (0, 1) -> (1, 1) -> (2, 0) or just put enemy at (0, -1) and march straight to (2, 0)
  enemy.x = 2; enemy.y = 1;
  ENGINE.recomputeAllVisibility(state);
  u1.movesLeft = 4;
  const moveToVillage = ENGINE.moveUnit(state, u1.id, 2, 0);
  assert.equal(moveToVillage.ok, true);
  assert.equal(moveToVillage.underwearChanged, true, 'Visiting a Village changes underwear!');
  assert.equal(u1.needsUnderwearChange, false);
  assert.equal(ENGINE.canAttackTarget(state, u1, enemy), true, 'Can attack again after changing underwear!');

  // 2) Famine: movement speed slowed (-1 SPD)
  const speedBefore = ENGINE.getUnitStats(state, u1).speed;
  ENGINE.triggerSupernaturalEvent(state, 'p1', 'famine');
  const speedAfter = ENGINE.getUnitStats(state, u1).speed;
  assert.equal(speedAfter, Math.max(1, speedBefore - 1), 'Famine slows movement speed by 1');

  // 3) Plague: -10 Health
  u1.hp = 18;
  ENGINE.triggerSupernaturalEvent(state, 'p1', 'plague');
  assert.equal(u1.hp, 8, 'Plague deals 10 HP damage (18 -> 8)');

  // 4) Got Drunk: loses turn (0 moves, cannot act, stays locked across startPlayerTurn!)
  u1.hasMoved = false; u1.hasActed = false; u1.movesLeft = 3;
  ENGINE.triggerSupernaturalEvent(state, 'p1', 'got_drunk');
  assert.equal(u1.movesLeft, 0);
  assert.equal(u1.hasActed, true);
  assert.equal(u1.drunkSkipTurns, 1);
  // Advance a full round -> when p1's next turn starts, drunkSkipTurns consumes and keeps unit locked!
  ENGINE.endTurn(state); // to Bob
  ENGINE.endTurn(state); // back to Alice (triggers startPlayerTurn -> consumes drunkSkipTurns)
  assert.equal(u1.movesLeft, 0, 'Drunk unit still has 0 moves on their lost turn');
  assert.equal(u1.hasActed, true, 'Drunk unit cannot act on their lost turn');
  assert.equal(u1.isDrunkThisTurn, true);
  // Next turn after that, unit sobers up!
  ENGINE.endTurn(state);
  ENGINE.endTurn(state);
  assert.equal(u1.isDrunkThisTurn, false, 'Unit sobers up on the following turn');
  assert.ok(u1.movesLeft >= 1, 'Sober unit regains movement');

  // 5) Unit Rebellion (AWOL to Hawaii): removes afflicted unit from battlefield
  const awolRec = ENGINE.triggerSupernaturalEvent(state, 'p1', 'unit_rebellion');
  assert.equal(awolRec.eventId, 'unit_rebellion');
  assert.equal(ENGINE.getUnit(state, awolRec.unitId), null, 'AWOL unit is no longer active on the board');
  const awolUnit = state.units.find((u) => u.id === awolRec.unitId);
  assert.equal(awolUnit.hp, 0, 'Rebellious unit goes AWOL (0 HP / removed from battlefield)');
  assert.equal(awolUnit.wentAwol, true);
});

// 31. Units standing on a Capital tile receive a +2 Defense buff
test('Units standing on a Capital tile receive a +2 Defense buff in terrain defense and combat', () => {
  const state = ENGINE.createGame({
    mapMode: 'small',
    seed: 6161,
    players: [
      { name: 'Alice', factionId: 'romans', startClass: 'vanguard' },
      { name: 'Bob', factionId: 'denmark', startClass: 'vanguard', isBot: true },
    ],
  });
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      const t = state.tiles[MAP.tileKey(x, y)];
      if (t) { t.terrain = 'plains'; t.objective = null; t.ownerId = null; }
    }
  }
  const attacker = state.units[0];
  const defender = state.units[1];
  attacker.x = 0; attacker.y = 0; attacker.hp = 18;
  defender.x = 1; defender.y = 0; defender.hp = 18;
  ENGINE.recomputeAllVisibility(state);

  const plainTile = state.tiles[MAP.tileKey(1, 0)];
  assert.equal(ENGINE.getTerrainDefenseBonus(state, defender, plainTile), 0);
  const plainPrev = ENGINE.previewCombat(state, attacker.id, defender.id);
  assert.equal(plainPrev.capitalDef, false);

  // Place Capital on defender's tile -> should grant +2 Defense and reduce incoming damage
  plainTile.objective = 'capital';
  plainTile.ownerId = 'p2';
  assert.equal(ENGINE.getTerrainDefenseBonus(state, defender, plainTile), 2, 'Capital tile grants +2 Defense');
  const capPrev = ENGINE.previewCombat(state, attacker.id, defender.id);
  assert.equal(capPrev.capitalDef, true);
  assert.equal(capPrev.terrainDef, 2);
  assert.ok(capPrev.damage < plainPrev.damage, `Capital +2 DEF should reduce damage (${capPrev.damage} < ${plainPrev.damage})`);
});

// 32. Creating a unit remembers the last used deploy location and defaults to it next time
test('Enlisting and crafting remember the last used deploy site and default to it', () => {
  const state = ENGINE.createGame({
    mapMode: 'small',
    seed: 7272,
    players: [
      { name: 'Alice', factionId: 'romans', startClass: 'vanguard' },
      { name: 'Bob', factionId: 'denmark', startClass: 'vanguard', isBot: true },
    ],
  });
  const p1 = state.players[0];
  p1.gold = 40;

  // Place a frontier Village owned by p1 at (2, 0) surrounded by open plains
  for (let y = -1; y <= 1; y++) {
    for (let x = 1; x <= 3; x++) {
      const t = state.tiles[MAP.tileKey(x, y)];
      if (t) { t.terrain = 'plains'; t.objective = null; t.ownerId = null; }
    }
  }
  const vTile = state.tiles[MAP.tileKey(2, 0)];
  vTile.objective = 'village';
  vTile.ownerId = 'p1';
  vTile.siteName = 'Ironhold';

  const spawns1 = ENGINE.getEnlistSpawnTiles(state, 'p1');
  const ironholdSpawn = spawns1.find((s) => s.siteName === 'Ironhold');
  assert.ok(ironholdSpawn && ironholdSpawn.baseKey === MAP.tileKey(2, 0));

  // Enlist first unit at Ironhold
  const e1 = ENGINE.enlistPlatoon(state, 'p1', {
    classId: 'vanguard',
    name: 'First Guard',
    officerBuff: 'attack',
    x: ironholdSpawn.x,
    y: ironholdSpawn.y,
  });
  assert.equal(e1.ok, true);
  assert.equal(p1.lastDeploySiteKey, MAP.tileKey(2, 0), 'Should remember Ironhold as last deploy site');

  // Even after Ironhold center tile is occupied, next spawn list still tags its adjacent open tile with baseKey='2,0'
  const spawns2 = ENGINE.getEnlistSpawnTiles(state, 'p1');
  const matchedIdx = spawns2.findIndex((s) => s.baseKey === p1.lastDeploySiteKey);
  assert.ok(matchedIdx >= 0, 'Last used site should still be matched in deploy options');
  assert.equal(spawns2[matchedIdx].siteName, 'Ironhold');

  // Enlisting without explicit x/y defaults to the remembered Ironhold site!
  const e2 = ENGINE.enlistPlatoon(state, 'p1', {
    classId: 'vanguard',
    name: 'Second Guard',
    officerBuff: 'defense',
  });
  assert.equal(e2.ok, true);
  assert.ok(ENGINE.chebyshev(e2.unit.x, e2.unit.y, 2, 0) <= 1, 'Second unit should default to Ironhold deploy area');
});





// 33. "The General is Dead!" cutscene queue: combat kill, Zeus Thunderbolt kill, and volcano kill
test('General deaths are queued for "The General is Dead!" cutscene (combat, Zeus, volcano) and consumable', () => {
  const mk = (seed) => {
    const st = ENGINE.createGame({
      seed,
      mapMode: 'small',
      players: [
        { name: 'Hellenes', factionId: 'greeks', isBot: false, startGodId: 'zeus' },
        { name: 'Legion', factionId: 'romans', isBot: false },
      ],
    });
    const a = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
    const g = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
    for (let dx = -3; dx <= 3; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        const t = st.tiles[MAP.tileKey(a.x + dx, a.y + dy)];
        if (t) { t.terrain = 'plains'; t.objective = null; }
      }
    }
    g.isGeneral = true;
    g.name = 'Marcus Maximus';
    return { st, a, g };
  };

  // A) Melee/ranged combat kill
  {
    const { st, a, g } = mk(3301);
    g.x = a.x + 1; g.y = a.y; g.hp = 1;
    g.revealedTo.p1 = true;
    ENGINE.recomputeAllVisibility(st);
    const res = ENGINE.attackUnit(st, a.id, g.id);
    assert.equal(res.ok, true, res.error);
    assert.equal(res.battleReport.killsDefender, true);
    assert.equal(res.generalDeaths.length, 1);
    assert.equal(st.pendingGeneralDeaths.length, 1);
    const ev = st.pendingGeneralDeaths[0];
    assert.equal(ev.generalName, 'Marcus Maximus');
    assert.equal(ev.ownerId, 'p2');
    assert.equal(ev.killerPlayerId, 'p1');
    assert.ok(/slain/.test(ev.cause));
    assert.equal(ENGINE.consumeGeneralDeath(st, ev.id), true);
    assert.equal(st.pendingGeneralDeaths.length, 0);
    assert.equal(ENGINE.consumeGeneralDeath(st, ev.id), false, 'Consuming twice is a no-op');
  }

  // B) Zeus Thunderbolt kill (General-only power)
  {
    const { st, a, g } = mk(3302);
    a.isGeneral = true;
    a.generalPowerId = 'zeus';
    a.godId = 'zeus';
    g.x = a.x + 2; g.y = a.y; g.hp = 3;
    ENGINE.recomputeAllVisibility(st);
    const res = ENGINE.useGodPower(st, a.id, g.x, g.y);
    assert.equal(res.ok, true, res.error);
    assert.equal(g.hp, 0);
    assert.equal(res.generalDeaths.length, 1);
    assert.equal(st.pendingGeneralDeaths.length, 1);
  }

  // C) Volcano eruption kill
  {
    const { st, a, g } = mk(3303);
    for (const k in st.tiles) if (st.tiles[k].terrain === 'volcano') st.tiles[k].terrain = 'plains';
    const dir = a.x > 0 ? -1 : 1;
    const vx = a.x + 3 * dir;
    const vy = a.y;
    MAP.ensureChunksAround(st, vx, vy, 3);
    st.tiles[MAP.tileKey(vx, vy)].terrain = 'volcano';
    g.x = vx + dir; g.y = vy; g.hp = 5;
    let eruptions = [];
    for (let i = 0; i < 500 && eruptions.length === 0; i++) eruptions = ENGINE.processVolcanoEruptions(st);
    assert.equal(g.hp, 0, 'General incinerated by lava');
    assert.equal(st.pendingGeneralDeaths.length, 1);
    assert.equal(st.pendingGeneralDeaths[0].ownerId, 'p2');
  }
});

// 34. Players automatically start with an auto-named Vanguard Scout
test('Players automatically start with a Vanguard Scout (Eagle Scout) with an auto-generated faction name', () => {
  const st = ENGINE.createGame({
    seed: 3401,
    mapMode: 'small',
    players: [
      { name: 'Commander', factionId: 'denmark', isBot: false },
      { name: 'Bot Marcus', factionId: 'romans', isBot: true },
      { name: 'Bot Athena', factionId: 'greeks', isBot: true },
    ],
  });
  const p1Unit = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  const p2Unit = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
  const p3Unit = st.units.find((u) => u.ownerId === 'p3' && !u.isKing);

  assert.equal(p1Unit.classId, 'vanguard');
  assert.equal(p1Unit.officerBuff, 'sight', 'Denmark starting Vanguard should have Eagle Scout (+2 Sight)');
  assert.ok(DATA.FACTIONS.denmark.platoonNames.includes(p1Unit.name), 'Denmark starting unit has auto faction name');

  assert.equal(p2Unit.classId, 'vanguard');
  assert.equal(p2Unit.officerBuff, 'sight', 'Roman starting Vanguard should have Eagle Scout (+2 Sight)');
  assert.ok(DATA.FACTIONS.romans.platoonNames.includes(p2Unit.name), 'Roman starting unit has auto faction name');

  assert.equal(p3Unit.classId, 'vanguard');
  assert.equal(p3Unit.officerBuff, 'sight', 'Greek starting Vanguard should have standard Eagle Scout (+2 Sight)');
  assert.equal(p3Unit.godId, null, 'Greek starting Vanguard must not carry a God power');
  assert.ok(DATA.FACTIONS.greeks.platoonNames.includes(p3Unit.name), 'Greek starting unit has auto faction name');
});

// 35. Mountain Gold Caves: 1 per set-size map, >= 40 tiles apart in Expanding Frontier, multi-faction entry, locked-in D6 mining, and 15% +5g exit bonus for 2+ turns
test('Gold Caves spawn near mountains (1 per set-size map, >=40 tiles apart in Expanding Frontier), allow shared multi-faction mining, lock units in for N D6 rolls, and give 15% +5g bonus on 2+ turns', () => {
  // A1) Set map sizes (small, medium, large): strictly at most 1 cave per entire map, always adjacent to a Mountain
  let setMapsWithCave = 0;
  const setModes = ['small', 'medium', 'large'];
  for (let s = 1; s <= 24; s++) {
    const mode = setModes[s % setModes.length];
    const st = ENGINE.createGame({
      seed: s * 5113 + 7,
      mapMode: mode,
      terrainPref: 'balanced',
      players: [
        { name: 'A', factionId: 'romans', isBot: false },
        { name: 'B', factionId: 'greeks', isBot: true },
      ],
    });
    const caves = Object.values(st.tiles).filter((t) => t.objective === 'cave');
    assert.ok(caves.length <= 1, `${mode} map on seed ${s} must have at most 1 cave (got ${caves.length})`);
    if (caves.length === 1) {
      setMapsWithCave++;
      const c = caves[0];
      let nearMtn = false;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nt = st.tiles[MAP.tileKey(c.x + ox, c.y + oy)];
          if (nt && nt.terrain === 'mountain') nearMtn = true;
        }
      }
      assert.equal(nearMtn, true, `Cave at (${c.x},${c.y}) must be adjacent to a Mountain`);
    }
  }
  assert.ok(setMapsWithCave >= 16, `Set-size maps should spawn 1 cave when mountains exist (got ${setMapsWithCave}/24)`);

  // A2) Expanding Frontier: across huge expanded worlds, EVERY pair of caves is strictly >= 40 tiles apart!
  let expandingCavesTotal = 0;
  for (let s = 1; s <= 8; s++) {
    const st = ENGINE.createGame({
      seed: s * 8191 + 13,
      mapMode: 'expanding',
      terrainPref: 'balanced',
      players: [
        { name: 'A', factionId: 'romans', isBot: false },
        { name: 'B', factionId: 'greeks', isBot: true },
      ],
    });
    MAP.ensureChunksAround(st, 0, 0, 58);
    const caves = Object.values(st.tiles).filter((t) => t.objective === 'cave');
    expandingCavesTotal += caves.length;
    for (let i = 0; i < caves.length; i++) {
      let nearMtn = false;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nt = st.tiles[MAP.tileKey(caves[i].x + ox, caves[i].y + oy)];
          if (nt && nt.terrain === 'mountain') nearMtn = true;
        }
      }
      assert.equal(nearMtn, true, `Expanding cave at (${caves[i].x},${caves[i].y}) must be adjacent to a Mountain`);
      for (let j = i + 1; j < caves.length; j++) {
        const dist = ENGINE.chebyshev(caves[i].x, caves[i].y, caves[j].x, caves[j].y);
        assert.ok(
          dist >= 40,
          `Expanding caves (${caves[i].x},${caves[i].y}) and (${caves[j].x},${caves[j].y}) on seed ${s} must be >= 40 tiles apart (got ${dist})`
        );
      }
    }
  }
  assert.ok(expandingCavesTotal >= 16, `Expanding Frontier should spawn multiple spaced-out caves (found ${expandingCavesTotal} across 8 huge maps)`);

  // B) Locked-in 4-turn mining + simultaneous multi-faction cave entry
  const st = ENGINE.createGame({
    seed: 3501,
    mapMode: 'small',
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bob', factionId: 'romans', isBot: false },
    ],
  });
  const u1 = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  const u2 = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
  const caveX = u1.x + 1;
  const caveY = u1.y;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nt = st.tiles[MAP.tileKey(caveX + dx, caveY + dy)];
      if (nt) { nt.terrain = 'plains'; nt.objective = null; nt.ownerId = null; }
    }
  }
  st.tiles[MAP.tileKey(caveX, caveY)].objective = 'cave';

  // Alice moves onto cave & enters for 4 turns
  const mv1 = ENGINE.moveUnit(st, u1.id, caveX, caveY);
  assert.equal(mv1.ok, true);
  assert.equal(mv1.landedOnCave, true);
  assert.equal(st.tiles[MAP.tileKey(caveX, caveY)].ownerId, null, 'Cave remains neutral');

  const ent1 = ENGINE.enterCave(st, u1.id, 4);
  assert.equal(ent1.ok, true);
  assert.equal(u1.inCave, true);
  assert.deepEqual(ENGINE.getReachableTiles(st, u1), {}, 'Locked-in miner cannot move out early');
  assert.equal(ENGINE.getUnitAt(st, caveX, caveY), null, 'Underground miner does not block cave entrance');

  // Roll 1 of 4
  const gBefore1 = st.players[0].gold;
  const r1 = ENGINE.resolveCaveRoll(st, ent1.rollJob.id);
  assert.equal(r1.ok, true);
  assert.ok(r1.roll >= 1 && r1.roll <= 6);
  assert.equal(r1.exited, false);
  assert.equal(st.players[0].gold, gBefore1 + r1.roll);

  // End Alice's turn -> Bob's turn: Bob walks into the SAME cave while Alice is still inside!
  ENGINE.endTurn(st);
  u2.x = caveX - 1;
  u2.y = caveY;
  const mv2 = ENGINE.moveUnit(st, u2.id, caveX, caveY);
  assert.equal(mv2.ok, true, 'Enemy faction unit can walk onto occupied cave');
  const ent2 = ENGINE.enterCave(st, u2.id, 2);
  assert.equal(ent2.ok, true, 'Enemy faction unit can enter cave while Alice is already inside');
  assert.equal(ENGINE.getUnitsInCave(st, caveX, caveY).length, 2, 'Both factions are mining inside the cave simultaneously');
  ENGINE.resolveCaveRoll(st, ent2.rollJob.id);

  // Advance Alice through Shifts 2, 3, and 4 -> still locked on 2 & 3, exits on Shift 4!
  for (let shift = 2; shift <= 4; shift++) {
    ENGINE.endTurn(st); // Back to Alice
    assert.equal(u1.inCave, true, `Alice locked in on shift ${shift}`);
    assert.deepEqual(ENGINE.getReachableTiles(st, u1), {}, `Cannot leave early on shift ${shift}`);
    const job = st.pendingCaveRolls.find((j) => j.unitId === u1.id);
    assert.ok(job, `Shift ${shift} D6 roll should be queued for Alice`);
    assert.equal(job.turnNumber, shift);
    const res = ENGINE.resolveCaveRoll(st, job.id);
    assert.equal(res.ok, true);
    assert.ok(res.roll >= 1 && res.roll <= 6);
    if (shift < 4) {
      assert.equal(res.exited, false);
      assert.equal(u1.inCave, true);
      ENGINE.endTurn(st); // Bob's turn
      const bJob = st.pendingCaveRolls.find((j) => j.unitId === u2.id);
      if (bJob) ENGINE.resolveCaveRoll(st, bJob.id);
    } else {
      assert.equal(res.exited, true, 'Exits after 4th turn roll');
      assert.equal(u1.inCave, false);
      assert.equal(u1.caveMining, null);
    }
  }

  // C) Verify 15% +5g bonus ("Gold prices are up!"): 0% for 1-turn mining, ~15% for 2+ turns
  let oneTurnBonuses = 0;
  let multiTurnBonuses = 0;
  for (let trial = 0; trial < 200; trial++) {
    const s1 = ENGINE.createGame({ seed: 7000 + trial, mapMode: 'small', players: [{ name: 'Miner', factionId: 'romans', isBot: false }] });
    const m1 = s1.units.find((u) => !u.isKing);
    s1.tiles[MAP.tileKey(m1.x, m1.y)].objective = 'cave';
    const e1 = ENGINE.enterCave(s1, m1.id, 1);
    const res1 = ENGINE.resolveCaveRoll(s1, e1.rollJob.id);
    if (res1.priceBonus > 0) oneTurnBonuses++;

    const s2 = ENGINE.createGame({ seed: 9000 + trial, mapMode: 'small', players: [{ name: 'Miner', factionId: 'romans', isBot: false }] });
    const m2 = s2.units.find((u) => !u.isKing);
    s2.tiles[MAP.tileKey(m2.x, m2.y)].objective = 'cave';
    const e2 = ENGINE.enterCave(s2, m2.id, 2);
    ENGINE.resolveCaveRoll(s2, e2.rollJob.id);
    ENGINE.endTurn(s2);
    const res2 = ENGINE.resolveCaveRoll(s2, s2.pendingCaveRolls[0].id);
    if (res2.priceBonus === 5) multiTurnBonuses++;
  }
  assert.equal(oneTurnBonuses, 0, '1-turn cave mining must never grant the 2+ turn bonus');
  assert.ok(multiTurnBonuses >= 16 && multiTurnBonuses <= 48, `2+ turn mining should trigger +5g bonus ~15% of the time (got ${multiTurnBonuses}/200)`);

  // D) Kings and Supreme Generals cannot work in the mines!
  {
    const sRoy = ENGINE.createGame({
      seed: 3599,
      mapMode: 'small',
      players: [
        { name: 'Monarch', factionId: 'denmark', isBot: false },
        { name: 'Rival', factionId: 'romans', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(sRoy, 'p1');
    p1.gold = 50;
    p1.platoonsBuilt = 3;
    const genRes = ENGINE.craftGeneral(sRoy, 'p1', { name: 'High Jarl', generalPowerId: 'thor' });
    assert.equal(genRes.ok, true, genRes.error);
    const king = sRoy.units.find((u) => u.ownerId === 'p1' && u.isKing);
    const general = genRes.unit;
    general.hasActed = false;
    king.hasActed = false;

    // Place both on Gold Cave tiles
    sRoy.tiles[MAP.tileKey(king.x, king.y)].objective = 'cave';
    sRoy.tiles[MAP.tileKey(general.x, general.y)].objective = 'cave';

    assert.equal(ENGINE.canEnterCave(sRoy, king), false, 'Royal King cannot enter Gold Cave');
    assert.equal(ENGINE.enterCave(sRoy, king.id, 2).ok, false, 'enterCave must reject Royal King');
    assert.equal(ENGINE.canEnterCave(sRoy, general), false, 'Supreme General cannot enter Gold Cave');
    assert.equal(ENGINE.enterCave(sRoy, general.id, 2).ok, false, 'enterCave must reject Supreme General');
  }
});

// 36. Guardian Giants (Super Units): spawn at every 10 victories near Capital, autonomous Iron-Golem defense, and 3 tiles/turn reassignment
test('Guardian Giants auto-spawn near Capital every 10 victories, reject manual control, autonomously smash nearby foes, and march 3 tiles/turn when reassigned', () => {
  const st = ENGINE.createGame({
    seed: 3601,
    mapMode: 'medium',
    terrainPref: 'plains',
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bob', factionId: 'romans', isBot: false },
    ],
  });
  st.nextSupernaturalTurn = 999; // Isolate Giant mechanics from random Turn 2-3 supernatural mishaps
  const p1 = ENGINE.getPlayer(st, 'p1');
  const p2 = ENGINE.getPlayer(st, 'p2');
  const u1 = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  const u2 = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);

  // Clear plains corridor inward from p1's capital so spawn & marching stay well inside the bounded map
  const dir = p1.capitalPos.x >= 0 ? -1 : 1;
  for (let dy = -6; dy <= 6; dy++) {
    for (let step = -2; step <= 11; step++) {
      const tk = MAP.tileKey(p1.capitalPos.x + step * dir, p1.capitalPos.y + dy);
      if (st.tiles[tk]) st.tiles[tk].terrain = 'plains';
    }
  }

  // Cannot manually enlist a Guardian Giant
  p1.gold = 100;
  const badEnlist = ENGINE.enlistPlatoon(st, 'p1', { classId: 'giant', name: 'Illegal Giant' });
  assert.equal(badEnlist.ok, false, 'Players cannot manually enlist a Guardian Giant');

  // Set p1 to 9 victories -> 10th victory in combat triggers auto-spawn of Guardian Giant #1 near Capital!
  p1.kills = 9;
  u1.x = p1.capitalPos.x + 3 * dir;
  u1.y = p1.capitalPos.y;
  u2.x = u1.x + dir;
  u2.y = u1.y;
  u2.hp = 1;
  ENGINE.recomputeAllVisibility(st);

  const atk10 = ENGINE.attackUnit(st, u1.id, u2.id);
  assert.equal(atk10.ok, true, atk10.error);
  assert.equal(p1.kills, 10);
  assert.equal(p1.giantsSpawned, 1);
  assert.equal(atk10.spawnedGiants.length, 1, '10th victory must auto-spawn 1 Guardian Giant');

  const giant = atk10.spawnedGiants[0];
  assert.equal(giant.classId, 'giant');
  assert.equal(giant.isGiant, true);
  assert.equal(giant.autonomous, true);
  assert.equal(giant.maxHp, 48, 'Guardian Giant has massive health');
  assert.equal(DATA.CLASSES.giant.attack, 19, 'Guardian Giant base attack is buffed to 19');
  assert.ok(ENGINE.getUnitStats(st, giant).attack >= 13, 'Guardian Giant has super powerful effective attack');
  assert.ok(ENGINE.chebyshev(giant.x, giant.y, p1.capitalPos.x, p1.capitalPos.y) <= 4, 'Giant spawns near Capital');

  // Player cannot manually move, attack, recover, or spy with the autonomous Giant
  const badMove = ENGINE.moveUnit(st, giant.id, giant.x + dir, giant.y);
  assert.equal(badMove.ok, false, 'Player cannot manually move Guardian Giant');
  const badSpy = ENGINE.spyAction(st, giant.id);
  assert.equal(badSpy.ok, false, 'Player cannot manually spy with Guardian Giant');

  // Place an enemy intruder right next to the Giant & end Alice's turn -> Giant autonomously smashes it!
  const bobFoe = {
    id: 'u_foe_test',
    ownerId: 'p2',
    factionId: 'romans',
    classId: 'vanguard',
    name: 'Raider',
    x: giant.x + dir,
    y: giant.y,
    hp: 15,
    maxHp: 15,
    attack: 6,
    defense: 3,
    speed: 3,
    sight: 3,
    range: 1,
    infiltration: 1,
    movesLeft: 3,
    hasMoved: false,
    hasActed: false,
    revealedTo: { p1: true, p2: true },
    inShip: false,
    sabotagedTurns: 0,
    supernaturalBuffs: [],
  };
  st.units.push(bobFoe);
  ENGINE.recomputeAllVisibility(st);
  const badManualAtk = ENGINE.attackUnit(st, giant.id, bobFoe.id);
  assert.equal(badManualAtk.ok, false, 'Player cannot manually command Giant to attack');

  const end1 = ENGINE.endTurn(st);
  assert.equal(end1.ok, true);
  assert.ok(bobFoe.hp < 15, `Guardian Giant must autonomously attack nearby enemies (foe HP now ${bobFoe.hp})`);
  assert.ok(end1.giantActions.some((a) => a.type === 'giant_attack' && a.giantId === giant.id), 'Giant attack recorded');

  // Finish Bob's turn to return to Alice
  ENGINE.endTurn(st);

  // Remove intruder so Giant is free to relocate; give Alice an owned Village 9 tiles inward from her Capital
  bobFoe.hp = 0;
  const vilX = p1.capitalPos.x + 9 * dir;
  const vilY = p1.capitalPos.y;
  MAP.ensureChunksAround(st, vilX, vilY, 3);
  for (let x = Math.min(giant.x, vilX); x <= Math.max(giant.x, vilX); x++) {
    for (let y = vilY - 2; y <= vilY + 2; y++) {
      const t = st.tiles[MAP.tileKey(x, y)];
      if (t) t.terrain = 'plains';
    }
  }
  const vilKey = MAP.tileKey(vilX, vilY);
  st.tiles[vilKey].objective = 'village';
  st.tiles[vilKey].ownerId = 'p1';
  st.tiles[vilKey].siteName = 'Eastwatch';

  // Move u1 out of the way so path is completely clear
  u1.x = p1.capitalPos.x;
  u1.y = p1.capitalPos.y + 4;

  const reass = ENGINE.reassignGiant(st, giant.id, vilKey);
  assert.equal(reass.ok, true, reass.error);
  assert.equal(giant.assignedSiteName, 'Eastwatch');

  const startDist = ENGINE.chebyshev(giant.x, giant.y, vilX, vilY);
  const endMarch = ENGINE.endTurn(st);
  assert.equal(endMarch.ok, true);
  const marchAct = endMarch.giantActions.find((a) => a.type === 'giant_march' && a.giantId === giant.id);
  assert.ok(marchAct, 'Giant should march toward reassigned Village');
  assert.equal(marchAct.steps, 3, 'Reassigned Giant must march exactly 3 tiles per turn');
  assert.equal(ENGINE.chebyshev(giant.x, giant.y, vilX, vilY), startDist - 3, 'Distance decreased by 3 tiles');

  // Verify 20th victory spawns a 2nd Guardian Giant!
  ENGINE.endTurn(st); // back to p1
  p1.kills = 19;
  const foe2 = {
    ...bobFoe,
    id: 'u_foe_20',
    x: u1.x + dir,
    y: u1.y,
    hp: 1,
    maxHp: 15,
  };
  st.units.push(foe2);
  u1.hasActed = false;
  u1.movesLeft = 3;
  ENGINE.recomputeAllVisibility(st);
  const atk20 = ENGINE.attackUnit(st, u1.id, foe2.id);
  assert.equal(atk20.ok, true, atk20.error);
  assert.equal(p1.kills, 20);
  assert.equal(p1.giantsSpawned, 2, '20th victory must auto-spawn a 2nd Guardian Giant');
  assert.equal(atk20.spawnedGiants.length, 1);
});

// 37. Custom Battle Setup mode: fixed-size maps only, place Capitals anywhere overwriting terrain/caves, Fog of War or No Fog option
test('Battle Setup mode restricts to fixed-size maps, overwrites terrain/caves on Capital placement, supports undo, and plays with Fog of War or No Fog', () => {
  // A) Expanding map requested with customBattleSetup clamps to fixed-size medium
  const st = ENGINE.createGame({
    seed: 3701,
    mapMode: 'expanding',
    terrainPref: 'balanced',
    customBattleSetup: true,
    noFog: false,
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bob', factionId: 'greeks', isBot: true },
    ],
  });
  assert.equal(st.mapMode, 'medium', 'Battle Setup must clamp expanding to a fixed-size map');
  assert.equal(st.setupPhase, 'placing_capitals');
  assert.equal(st.units.length, 0, 'No units spawned until all Capitals are placed');
  assert.equal(ENGINE.endTurn(st).ok, false, 'Cannot end turn during Battle Setup');

  // All tiles are visible during placement so player can inspect the entire map
  const allKeys = Object.keys(st.tiles);
  assert.equal(Object.keys(st.visible.p1).length, allKeys.length, 'Full map visible during setup placement');

  // Ensure a cave exists on the map to verify placing a Capital on top of a cave overwrites & removes it
  let caveTile = Object.values(st.tiles).find((t) => t.objective === 'cave');
  if (!caveTile) {
    caveTile = st.tiles[MAP.tileKey(2, 2)];
    caveTile.terrain = 'mountain';
    caveTile.objective = 'cave';
    st.caveCoords.push({ x: 2, y: 2 });
  }
  const cx = caveTile.x;
  const cy = caveTile.y;

  // Place Alice's Capital right on top of the Cave!
  const p1Res = ENGINE.placeSetupCapital(st, 'p1', cx, cy);
  assert.equal(p1Res.ok, true, p1Res.error);
  assert.equal(p1Res.overwroteObjective, 'cave');
  assert.equal(caveTile.objective, 'capital', 'Cave tile becomes a Capital');
  assert.equal(caveTile.terrain, 'plains', 'Capital tile terrain becomes plains');
  assert.equal(caveTile.ownerId, 'p1');
  assert.equal(st.caveCoords.some((c) => c.x === cx && c.y === cy), false, 'Overwritten cave removed from caveCoords');

  // Cannot place Bob's Capital on Alice's Capital
  const collide = ENGINE.placeSetupCapital(st, 'p2', cx, cy);
  assert.equal(collide.ok, false, 'Cannot place second Capital on top of an already-placed Capital');

  // Cannot finalize before all factions have placed Capitals
  assert.equal(ENGINE.finalizeBattleSetup(st, { noFog: false }).ok, false, 'Must place all Capitals first');

  // Test Undo restores the cave cleanly during setup, then place again permanently
  assert.equal(ENGINE.clearSetupCapital(st, 'p1').ok, true);
  assert.equal(caveTile.objective, 'cave', 'Undo restores overwritten cave during setup');
  assert.equal(st.caveCoords.some((c) => c.x === cx && c.y === cy), true);
  assert.equal(ENGINE.placeSetupCapital(st, 'p1', cx, cy).ok, true);
  assert.equal(caveTile.objective, 'capital');
  assert.equal(st.caveCoords.some((c) => c.x === cx && c.y === cy), false);

  // Place Bob's Capital on an ocean-surrounded tile to verify Scout still gets a walkable adjacent tile
  const bx = -6;
  const by = -6;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nt = st.tiles[MAP.tileKey(bx + dx, by + dy)];
      if (nt) { nt.terrain = 'ocean'; nt.objective = null; }
    }
  }
  const p2Res = ENGINE.placeSetupCapital(st, 'p2', bx, by);
  assert.equal(p2Res.ok, true, p2Res.error);
  assert.equal(p2Res.allPlaced, true);

  // B) Finalize with Fog of War ON (noFog: false) -> resets fog to local vision around placed Capitals!
  const finFog = ENGINE.finalizeBattleSetup(st, { noFog: false });
  assert.equal(finFog.ok, true, finFog.error);
  assert.equal(st.setupPhase, null);
  assert.equal(st.noFog, false);
  assert.equal(st.units.length, 4, '2 Kings + 2 starting Vanguard Scouts spawned');
  const p1King = st.units.find((u) => u.ownerId === 'p1' && u.isKing);
  const p2Scout = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
  assert.equal(p1King.x, cx);
  assert.equal(p1King.y, cy);
  assert.equal(st.tiles[MAP.tileKey(p2Scout.x, p2Scout.y)].terrain, 'plains', 'Ocean-placed Capital carves 1 adjacent tile for Scout');
  assert.ok(
    Object.keys(st.explored.p1).length < allKeys.length,
    'With Fog of War enabled, unexplored tiles reset to hidden fog when Battle Setup finishes'
  );

  // C) Finalize another Battle Setup with No Fog (noFog: true) -> entire map stays visible during gameplay!
  const stNoFog = ENGINE.createGame({
    seed: 3702,
    mapMode: 'small',
    terrainPref: 'balanced',
    customBattleSetup: true,
    noFog: true,
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bob', factionId: 'romans', isBot: true },
    ],
  });
  assert.equal(ENGINE.placeSetupCapital(stNoFog, 'p1', -4, -4).ok, true);
  assert.equal(ENGINE.placeSetupCapital(stNoFog, 'p2', 4, 4).ok, true);
  const finNoFog = ENGINE.finalizeBattleSetup(stNoFog, { noFog: true });
  assert.equal(finNoFog.ok, true, finNoFog.error);
  assert.equal(stNoFog.noFog, true);
  const totalSmall = Object.keys(stNoFog.tiles).length;
  assert.equal(Object.keys(stNoFog.visible.p1).length, totalSmall, 'No Fog keeps every tile visible on Turn 1');
  assert.equal(Object.keys(stNoFog.explored.p1).length, totalSmall, 'No Fog keeps every tile explored on Turn 1');
  // Even after ending turn, No Fog keeps full map visible
  assert.equal(ENGINE.endTurn(stNoFog).ok, true);
  assert.equal(Object.keys(stNoFog.visible.p1).length, totalSmall, 'No Fog persists across turns');
});

// 38. Balanced Faction Supreme General Powers (all 6 factions) & Greek Officer rebalance
test('All 6 factions have bespoke Supreme General powers, Greeks have no Officer God powers, and Generals never double-dip stats', () => {
  // A) Greek regular platoon cannot receive a God power; Greek General does NOT double-dip Ares +2 ATK and Apollo only buffs ranged units' range
  {
    const st = ENGINE.createGame({
      seed: 3801,
      mapMode: 'small',
      players: [
        { name: 'Athena', factionId: 'greeks', isBot: false },
        { name: 'Foe', factionId: 'romans', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(st, 'p1');
    p1.gold = 100;
    const enlisted = ENGINE.enlistPlatoon(st, 'p1', {
      classId: 'vanguard',
      name: 'Hoplites',
      officerBuff: 'attack',
      godId: 'zeus', // should be ignored for non-Generals!
    });
    assert.equal(enlisted.ok, true, enlisted.error);
    assert.equal(enlisted.unit.godId, null, 'Enlisted Greek platoon must have godId: null');
    assert.equal(enlisted.unit.officerBuff, 'attack', 'Enlisted Greek platoon uses standard officerBuff');
    assert.equal(ENGINE.canUseGodPower(st, enlisted.unit), false);

    // Enlist a ranged Marksmen unit to test Apollo's ranged-only +1 Range
    const bowRes = ENGINE.enlistPlatoon(st, 'p1', { classId: 'marksmen', name: 'Cretan Bows', officerBuff: 'sight' });
    assert.equal(bowRes.ok, true, bowRes.error);
    assert.equal(p1.platoonsBuilt, 3);

    // Craft Ares General -> check NO double-dip: General base ATK (8) + Ares army buff (2) = 10 (NOT 12!)
    const aresRes = ENGINE.craftGeneral(st, 'p1', { name: 'Leonidas', generalPowerId: 'ares' });
    assert.equal(aresRes.ok, true, aresRes.error);
    const aresGen = aresRes.unit;
    assert.equal(ENGINE.getUnitStats(st, aresGen).attack, DATA.CLASSES.general.attack + 2, 'Ares General applies +2 ATK once (no double-dip)');

    // Swap General power to Apollo -> Marksmen gets +1 Range (3), melee Vanguard stays at Range 1!
    aresGen.generalPowerId = 'apollo';
    aresGen.godId = 'apollo';
    assert.equal(ENGINE.getUnitStats(st, enlisted.unit).range, 1, 'Apollo General must NOT grant +1 Range to melee Vanguard');
    assert.equal(ENGINE.getUnitStats(st, bowRes.unit).range, DATA.CLASSES.marksmen.range + 1, 'Apollo General grants +1 Range to ranged Marksmen');
  }

  // B) Denmark (Thor's Hammer active + Longship Fleet free ships)
  {
    const st = ENGINE.createGame({
      seed: 3802,
      mapMode: 'small',
      players: [
        { name: 'Viking', factionId: 'denmark', isBot: false },
        { name: 'Target', factionId: 'romans', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(st, 'p1');
    p1.gold = 50;
    p1.platoonsBuilt = 3;
    const genRes = ENGINE.craftGeneral(st, 'p1', { name: 'Jarl Thorsson', generalPowerId: 'thor' });
    assert.equal(genRes.ok, true, genRes.error);
    const gen = genRes.unit;
    gen.hasActed = false;
    const dir = gen.x >= 0 ? -1 : 1;
    const foe = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
    foe.x = gen.x + 2 * dir;
    foe.y = gen.y;
    foe.inShip = false;
    st.tiles[MAP.tileKey(foe.x, foe.y)].terrain = 'plains';
    ENGINE.recomputeAllVisibility(st);
    const hp0 = foe.hp;
    const strike = ENGINE.useGodPower(st, gen.id, foe.x, foe.y);
    assert.equal(strike.ok, true, strike.error);
    assert.equal(foe.hp, hp0 - 8, 'Denmark Thor General Mjölnir Strike deals 8 piercing damage');
    assert.ok(strike.powerName === 'Mjölnir Strike' || /Mjölnir/i.test(JSON.stringify(strike)), 'Uses Denmark power name');
  }

  // C) Romans (Praetorian Testudo +2 DEF aura to adjacent ally)
  {
    const st = ENGINE.createGame({
      seed: 3803,
      mapMode: 'small',
      players: [
        { name: 'Consul', factionId: 'romans', isBot: false },
        { name: 'Foe', factionId: 'saxons', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(st, 'p1');
    p1.gold = 50;
    p1.platoonsBuilt = 3;
    const scout = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
    const genRes = ENGINE.craftGeneral(st, 'p1', { name: 'Scipio', generalPowerId: 'testudo' });
    assert.equal(genRes.ok, true, genRes.error);
    const gen = genRes.unit;
    const dir = gen.x >= 0 ? -1 : 1;
    // Far from general: gets army buff (+2 DEF) but NOT aura
    scout.x = gen.x + 4 * dir;
    scout.y = gen.y;
    const defFar = ENGINE.getUnitStats(st, scout).defense;
    // Adjacent to general: gets +2 DEF Testudo Aura on top!
    scout.x = gen.x + dir;
    scout.y = gen.y;
    const defAdj = ENGINE.getUnitStats(st, scout).defense;
    assert.equal(defAdj, defFar + 2, 'Roman Testudo General grants +2 DEF aura to adjacent allies');
  }

  // D) Saxons (Raven Watch active unmasks hidden enemy within 3 tiles)
  {
    const st = ENGINE.createGame({
      seed: 3804,
      mapMode: 'small',
      players: [
        { name: 'Earl', factionId: 'saxons', isBot: false },
        { name: 'Foe', factionId: 'denmark', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(st, 'p1');
    p1.gold = 50;
    p1.platoonsBuilt = 3;
    const genRes = ENGINE.craftGeneral(st, 'p1', { name: 'Alfred', generalPowerId: 'raven_watch' });
    assert.equal(genRes.ok, true, genRes.error);
    const gen = genRes.unit;
    gen.hasActed = false;
    const dir = gen.x >= 0 ? -1 : 1;
    const foe = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
    foe.x = gen.x + 2 * dir;
    foe.y = gen.y;
    foe.inShip = false;
    st.tiles[MAP.tileKey(foe.x, foe.y)].terrain = 'plains';
    foe.revealedTo = { p2: true };
    const flare = ENGINE.useGodPower(st, gen.id, foe.x, foe.y);
    assert.equal(flare.ok, true, flare.error);
    assert.equal(Boolean(foe.revealedTo.p1), true, 'Saxon Raven Watch unmasks enemy within 3 tiles');
  }

  // E) Druids (Wild Hunt forestStrider enters Forest at movement cost 1)
  {
    const st = ENGINE.createGame({
      seed: 3805,
      mapMode: 'small',
      players: [
        { name: 'Archdruid', factionId: 'druids', isBot: false },
        { name: 'Foe', factionId: 'romans', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(st, 'p1');
    p1.gold = 50;
    p1.platoonsBuilt = 3;
    const genRes = ENGINE.craftGeneral(st, 'p1', { name: 'Cernunnos', generalPowerId: 'wild_hunt' });
    assert.equal(genRes.ok, true, genRes.error);
    const gen = genRes.unit;
    const dir = gen.x >= 0 ? -1 : 1;
    // Move any unit occupying the target tile out of the way
    const fx = gen.x + dir;
    const fy = gen.y;
    for (const u of st.units) {
      if (u.id !== gen.id && u.x === fx && u.y === fy) { u.x = fx + 2 * dir; u.y = fy + 2; }
    }
    st.tiles[MAP.tileKey(fx, fy)].terrain = 'forest';
    st.tiles[MAP.tileKey(fx, fy)].objective = null;
    gen.movesLeft = 4;
    const mv = ENGINE.moveUnit(st, gen.id, fx, fy);
    assert.equal(mv.ok, true, mv.error);
    assert.equal(gen.movesLeft, 3, 'Druids Wild Hunt General enters Forest at movement cost 1');
  }

  // F) Puebloans (Sun Spear active deals 8 piercing damage)
  {
    const st = ENGINE.createGame({
      seed: 3806,
      mapMode: 'small',
      players: [
        { name: 'SunChief', factionId: 'puebloans', isBot: false },
        { name: 'Foe', factionId: 'greeks', isBot: false },
      ],
    });
    const p1 = ENGINE.getPlayer(st, 'p1');
    p1.gold = 50;
    p1.platoonsBuilt = 3;
    const genRes = ENGINE.craftGeneral(st, 'p1', { name: 'Popé', generalPowerId: 'sun_spear' });
    assert.equal(genRes.ok, true, genRes.error);
    const gen = genRes.unit;
    gen.hasActed = false;
    const dir = gen.x >= 0 ? -1 : 1;
    const foe = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
    foe.x = gen.x + 2 * dir;
    foe.y = gen.y;
    foe.inShip = false;
    st.tiles[MAP.tileKey(foe.x, foe.y)].terrain = 'plains';
    ENGINE.recomputeAllVisibility(st);
    const hp0 = foe.hp;
    const spear = ENGINE.useGodPower(st, gen.id, foe.x, foe.y);
    assert.equal(spear.ok, true, spear.error);
    assert.equal(foe.hp, hp0 - 8, 'Puebloan Sun Spear Solar Lance deals 8 piercing damage');
  }
});

// 39. Conquest (kill every rival unit on board) & Regicide (capture the King only; Generals do not matter)
test('Conquest requires zero rival units left on board (Capitals alone do not win) and Regicide wins solely on capturing the King', () => {
  // A) CONQUEST: Capturing enemy Capital while enemy units survive does NOT win; eliminating all rival on-board units DOES win
  {
    const st = ENGINE.createGame({
      seed: 3901,
      mapMode: 'small',
      winCondition: 'conquest',
      players: [
        { name: 'Vikings', factionId: 'denmark', isBot: false },
        { name: 'Romans', factionId: 'romans', isBot: false },
      ],
    });
    st.nextSupernaturalTurn = 999;

    const p2Cap = st.players[1].capitalPos;
    st.tiles[MAP.tileKey(p2Cap.x, p2Cap.y)].ownerId = 'p1'; // P1 holds ALL Capitals
    ENGINE.endTurn(st);
    assert.equal(st.winnerId, null, 'Holding all Capitals alone must NOT win Conquest while rival units remain on board');
    assert.equal(st.players[1].eliminated, false);

    // Now capture P2's King (jailed -> off board) and kill P2's last active unit -> P1 wins Conquest even if P2 still owns a Capital!
    st.tiles[MAP.tileKey(p2Cap.x, p2Cap.y)].ownerId = 'p2';
    const p2King = st.units.find((u) => u.ownerId === 'p2' && u.isKing);
    p2King.jailedByPlayerId = 'p1';
    for (const u of st.units) {
      if (u.ownerId === 'p2' && !u.isKing) u.hp = 0;
    }
    ENGINE.endTurn(st);
    assert.equal(st.players[1].eliminated, true, 'Player with 0 active units on board is eliminated in Conquest');
    assert.equal(st.winnerId, 'p1', 'Last player with units on board wins Conquest');
  }

  // B) REGICIDE: Killing enemy General does NOT eliminate/win; capturing the enemy Royal King immediately wins
  {
    const st = ENGINE.createGame({
      seed: 3902,
      mapMode: 'small',
      winCondition: 'regicide',
      players: [
        { name: 'Greeks', factionId: 'greeks', isBot: false },
        { name: 'Saxons', factionId: 'saxons', isBot: false },
      ],
    });
    st.nextSupernaturalTurn = 999;

    // Craft & slay P2's Supreme General -> must NOT eliminate P2 in Regicide
    const p2 = ENGINE.getPlayer(st, 'p2');
    p2.gold = 50;
    p2.platoonsBuilt = 3;
    st.currentPlayerIndex = 1;
    const genRes = ENGINE.craftGeneral(st, 'p2', { name: 'Alfred', generalPowerId: 'shadow_doctrine' });
    assert.equal(genRes.ok, true, genRes.error);
    genRes.unit.hp = 0;
    p2.generalFallen = true;
    ENGINE.endTurn(st);
    assert.equal(p2.eliminated, false, 'Losing Supreme General must NOT defeat a player in Regicide');
    assert.equal(st.winnerId, null, 'Game continues in Regicide while both Royal Kings remain free');

    // Now P1 captures P2's Royal King -> P2 is immediately defeated and P1 wins!
    const p1Unit = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
    const p2King = st.units.find((u) => u.ownerId === 'p2' && u.isKing);
    p1Unit.x = 0; p1Unit.y = 0; p1Unit.hasActed = false; p1Unit.inShip = false;
    p2King.x = 1; p2King.y = 0; p2King.hp = 1; p2King.inShip = false;
    st.tiles[MAP.tileKey(0, 0)].terrain = 'plains';
    st.tiles[MAP.tileKey(1, 0)].terrain = 'plains';
    ENGINE.recomputeAllVisibility(st);

    const cap = ENGINE.attackUnit(st, p1Unit.id, p2King.id);
    assert.equal(cap.ok, true, cap.error);
    assert.equal(p2King.jailedByPlayerId, 'p1');
    assert.equal(p2.eliminated, true, 'Capturing rival Royal King immediately defeats them in Regicide');
    assert.equal(st.winnerId, 'p1', 'Capturing rival Royal King immediately wins Regicide');
  }
});





// 40. Mountain Range generation rules: 1 range per fixed map, >= 50 tiles apart on expanding maps, central Mount Olympus, 2 opposing Tunnel Caves, volcanoes embedded in volcano-enabled realms
test('Mountain Ranges: strictly 1 per fixed map, >=50 tiles apart on expanding maps, with Mount Olympus Spire and 2 opposing Tunnel Caves', () => {
  const countMtnComponents = (st) => {
    const seen = new Set();
    let comps = 0;
    for (const k in st.tiles) {
      const t = st.tiles[k];
      if ((t.terrain !== 'mountain' && t.terrain !== 'volcano') || seen.has(k)) continue;
      comps++;
      const stack = [k];
      seen.add(k);
      while (stack.length) {
        const [cx, cy] = stack.pop().split(',').map(Number);
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nk = `${cx + ox},${cy + oy}`;
            const nt = st.tiles[nk];
            if (!seen.has(nk) && nt && (nt.terrain === 'mountain' || nt.terrain === 'volcano')) {
              seen.add(nk);
              stack.push(nk);
            }
          }
        }
      }
    }
    return comps;
  };

  // Fixed maps (small, medium, large) across mountain-bearing realms -> strictly 1 mountain range!
  for (const mode of ['small', 'medium', 'large']) {
    for (const pref of ['balanced', 'peaks', 'darklands']) {
      const st = ENGINE.createGame({
        seed: 4001 + mode.length * 97 + pref.length * 31,
        mapMode: mode,
        terrainPref: pref,
        players: [
          { name: 'A', factionId: 'denmark', isBot: false },
          { name: 'B', factionId: 'romans', isBot: true },
        ],
      });
      assert.equal(st.mountainRanges.length, 1, `${mode}/${pref} fixed map must have strictly 1 mountainRange`);
      assert.equal(countMtnComponents(st), 1, `${mode}/${pref} fixed map must have strictly 1 connected mountain/volcano range component`);
      const range = st.mountainRanges[0];
      const olympus = ENGINE.getTile(st, range.olympusPos.x, range.olympusPos.y, 'overworld');
      assert.equal(olympus.objective, 'olympus_peak', `${mode}/${pref} mountain range center must be Mount Olympus Spire`);
      const entA = ENGINE.getTile(st, range.entranceA.x, range.entranceA.y, 'overworld');
      const entB = ENGINE.getTile(st, range.entranceB.x, range.entranceB.y, 'overworld');
      assert.equal(entA.objective, 'tunnel_cave', `${mode}/${pref} range must have opposing Tunnel Cave Gate A`);
      assert.equal(entB.objective, 'tunnel_cave', `${mode}/${pref} range must have opposing Tunnel Cave Gate B`);
      assert.equal(entA.tunnelSide, 'A');
      assert.equal(entB.tunnelSide, 'B');
      assert.ok(st.underworlds[range.id], `${mode}/${pref} range must build a linked Underworld sub-world`);

      // Volcanoes on volcano-enabled realms must be embedded inside that mountain range!
      const volcs = Object.values(st.tiles).filter((t) => t.terrain === 'volcano');
      if (pref === 'balanced') {
        assert.equal(volcs.length, 0);
      } else {
        assert.ok(volcs.length >= 1, `${mode}/${pref} must embed volcanoes in its mountain range`);
        for (const v of volcs) {
          assert.equal(v.mountainRangeId, range.id, `Volcano at (${v.x},${v.y}) must belong to the mountain range`);
        }
      }
    }
  }

  // Expanding Frontier: every pair of Mountain Ranges across a massive frontier is strictly >= 50 tiles apart!
  const expSt = ENGINE.createGame({
    seed: 4099,
    mapMode: 'expanding',
    terrainPref: 'balanced',
    players: [
      { name: 'Explorer', factionId: 'greeks', isBot: false },
      { name: 'Bot', factionId: 'saxons', isBot: true },
    ],
  });
  MAP.ensureChunksAround(expSt, 0, 0, 75);
  assert.ok(expSt.mountainRanges.length >= 3, `Expanding frontier should generate multiple spaced mountain ranges (got ${expSt.mountainRanges.length})`);
  for (let i = 0; i < expSt.mountainRanges.length; i++) {
    for (let j = i + 1; j < expSt.mountainRanges.length; j++) {
      const a = expSt.mountainRanges[i];
      const b = expSt.mountainRanges[j];
      const cheb = ENGINE.chebyshev(a.cx, a.cy, b.cx, b.cy);
      const eucl = Math.hypot(a.cx - b.cx, a.cy - b.cy);
      assert.ok(cheb >= 50 && eucl >= 50, `Expanding mountain ranges (${a.cx},${a.cy}) and (${b.cx},${b.cy}) must be >= 50 tiles apart (got cheb=${cheb}, eucl=${eucl.toFixed(1)})`);
    }
  }
});

// 41. Playable Underworld Sub-World: entering Tunnel Cave Gate A -> battling underground -> exiting Gate B on opposing side of mountain range
test('Underworld Sub-World links opposing Tunnel Cave Entrances, allows underground combat, and returns units to the far side of the mountain range', () => {
  const st = ENGINE.createGame({
    seed: 4101,
    mapMode: 'medium',
    terrainPref: 'balanced',
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bob', factionId: 'romans', isBot: false },
    ],
  });
  st.nextSupernaturalTurn = 999;

  const range = st.mountainRanges[0];
  const uw = st.underworlds[range.id];
  assert.ok(uw, 'Linked underworld sub-world exists');

  const u1 = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  const u2 = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);

  // Place Alice's unit adjacent to Gate A and walk into Tunnel Cave Gate A!
  const stepA = Object.values(st.tiles).find(
    (t) =>
      ENGINE.chebyshev(t.x, t.y, range.entranceA.x, range.entranceA.y) === 1 &&
      t.terrain !== 'ocean' &&
      t.terrain !== 'volcano' &&
      !ENGINE.getUnitAt(st, t.x, t.y, 'overworld')
  );
  u1.x = stepA.x;
  u1.y = stepA.y;
  u1.movesLeft = 4;
  ENGINE.recomputeAllVisibility(st);

  const enterRes = ENGINE.moveUnit(st, u1.id, range.entranceA.x, range.entranceA.y);
  assert.equal(enterRes.ok, true, enterRes.error);
  assert.ok(enterRes.enteredUnderworld, 'Stepping onto Tunnel Cave enters the Underworld');
  assert.equal(u1.worldId, uw.id, 'Unit is now inside the linked Underworld');
  assert.equal(u1.x, uw.portalA.x);
  assert.equal(u1.y, uw.portalA.y);

  // Confirm overworld units cannot attack underground units across dimensions
  const p2King = st.units.find((u) => u.ownerId === 'p2' && u.isKing);
  p2King.x = uw.portalA.x + 1;
  p2King.y = uw.portalA.y;
  assert.equal(ENGINE.canAttackTarget(st, u1, p2King), false, 'Underground unit cannot attack an Overworld unit');

  // Put Bob's unit inside the SAME Underworld right next to Alice's unit -> underground battle works!
  u2.worldId = uw.id;
  u2.x = uw.portalA.x + 1;
  u2.y = uw.portalA.y;
  u2.hp = 18;
  u1.hasActed = false;
  ENGINE.recomputeAllVisibility(st);

  assert.equal(ENGINE.canAttackTarget(st, u1, u2), true, 'Units in the same Underworld can battle each other');
  const clash = ENGINE.attackUnit(st, u1.id, u2.id);
  assert.equal(clash.ok, true, clash.error);
  assert.ok(u2.hp < 18, 'Underground battle deals combat damage');

  // Traverse to the opposite Exit Portal B (9, 3) -> emerges on the Overworld at Gate B!
  u1.x = uw.portalB.x - 1;
  u1.y = uw.portalB.y;
  u1.movesLeft = 3;
  u1.hasActed = false;
  uw.tiles[MAP.tileKey(u1.x, u1.y)].terrain = 'cavern_floor';
  const exitRes = ENGINE.moveUnit(st, u1.id, uw.portalB.x, uw.portalB.y);
  assert.equal(exitRes.ok, true, exitRes.error);
  assert.ok(exitRes.exitedUnderworld, 'Stepping onto Exit Portal B returns to the Overworld');
  assert.equal(u1.worldId, 'overworld', 'Unit returned to the Overworld');
  assert.ok(
    ENGINE.chebyshev(u1.x, u1.y, range.entranceB.x, range.entranceB.y) <= 1,
    `Unit emerged at opposing Gate B (${range.entranceB.x},${range.entranceB.y}), got (${u1.x},${u1.y})`
  );
});

// 42. Mount Olympus (Titan -> Wrath of Zeus) & Abyssal Whirlpool (Kraken -> Poseidon's Tempest)
test('Mount Olympus Titan trial awards Wrath of Zeus power, and large oceans spawn Whirlpools with Kraken trial awarding Poseidon’s Tempest', () => {
  const st = ENGINE.createGame({
    seed: 4202,
    mapMode: 'large',
    terrainPref: 'balanced',
    players: [
      { name: 'ZeusHero', factionId: 'greeks', isBot: false },
      { name: 'Rival', factionId: 'denmark', isBot: false },
    ],
  });
  st.nextSupernaturalTurn = 999;

  // A) Mount Olympus Titan trial
  const range = st.mountainRanges[0];
  const oly = range.olympusPos;
  const u1 = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  const rival = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);

  // Move u1 adjacent to Mount Olympus Spire and step onto it
  const adjOly = Object.values(st.tiles).find(
    (t) => ENGINE.chebyshev(t.x, t.y, oly.x, oly.y) === 1 && t.terrain !== 'ocean' && t.terrain !== 'volcano' && !ENGINE.getUnitAt(st, t.x, t.y)
  );
  u1.x = adjOly.x;
  u1.y = adjOly.y;
  u1.movesLeft = 4;
  const atkBefore = ENGINE.getUnitStats(st, u1).attack;

  const olyMove = ENGINE.moveUnit(st, u1.id, oly.x, oly.y);
  assert.equal(olyMove.ok, true, olyMove.error);
  assert.ok(olyMove.bossTrial, 'Reaching Mount Olympus Spire triggers Titan trial');
  assert.equal(olyMove.bossTrial.type, 'titan');

  // Test defeat first (non-lethal knockback), then victory!
  u1.hp = 12;
  const loseRes = ENGINE.resolveBossTrial(st, u1.id, 'titan', false, oly.x, oly.y);
  assert.equal(loseRes.ok, true);
  assert.equal(loseRes.won, false);
  assert.equal(u1.hp, 7, 'Titan defeat deals 5 HP knockback');
  assert.equal(u1.zeusPower, null);

  const goldBefore = st.players[0].gold;
  const winTitan = ENGINE.resolveBossTrial(st, u1.id, 'titan', true, oly.x, oly.y);
  assert.equal(winTitan.ok, true);
  assert.equal(winTitan.won, true);
  assert.ok(u1.zeusPower, 'Beating Titan grants permanent Zeus power');
  assert.equal(ENGINE.getUnitStats(st, u1).attack, atkBefore + 2, 'Wrath of Zeus grants +2 ATK permanently');
  assert.equal(u1.hp, u1.maxHp, 'Beating Titan restores full HP');
  assert.equal(st.players[0].gold, goldBefore + 6, 'Beating Titan grants +6 Gold tribute');

  // Test active ⚡ Zeus Thunderbolt strike on a visible enemy within 3 tiles!
  u1.hasActed = false;
  u1.trialCooldown = 0;
  rival.x = u1.x + 2;
  rival.y = u1.y;
  rival.hp = 18;
  rival.inShip = false;
  ENGINE.recomputeAllVisibility(st);
  assert.equal(ENGINE.canUseTrialPower(st, u1), true);
  const zStrike = ENGINE.useTrialPower(st, u1.id, rival.x, rival.y);
  assert.equal(zStrike.ok, true, zStrike.error);
  assert.equal(rival.hp, 8, 'Zeus Thunderbolt deals 10 piercing damage');

  // B) Whirlpool in large bodies of water (Archipelago) -> Sail ship into it -> Kraken trial!
  const seaSt = ENGINE.createGame({
    seed: 4202,
    mapMode: 'large',
    terrainPref: 'archipelago',
    players: [
      { name: 'ZeusHero', factionId: 'greeks', isBot: false },
      { name: 'Rival', factionId: 'denmark', isBot: false },
    ],
  });
  seaSt.nextSupernaturalTurn = 999;
  const whirlpools = Object.values(seaSt.tiles).filter((t) => t.objective === 'whirlpool');
  assert.ok(whirlpools.length >= 1, 'Archipelago large bodies of water must spawn at least 1 Whirlpool');
  const wp = whirlpools[0];
  const adjSea = Object.values(seaSt.tiles).find(
    (t) => ENGINE.chebyshev(t.x, t.y, wp.x, wp.y) === 1 && t.terrain === 'ocean' && !ENGINE.getUnitAt(seaSt, t.x, t.y)
  );
  assert.ok(adjSea, 'Whirlpool is surrounded by open ocean');

  // Sail a ship into the Whirlpool!
  const sailor = seaSt.units.find((u) => u.ownerId === 'p1' && u.isKing);
  sailor.inShip = true;
  sailor.x = adjSea.x;
  sailor.y = adjSea.y;
  sailor.movesLeft = 3;
  sailor.hasActed = false;
  const defBefore = ENGINE.getUnitStats(seaSt, sailor).defense;
  const spdBefore = ENGINE.getUnitStats(seaSt, sailor).speed;

  const sailRes = ENGINE.moveUnit(seaSt, sailor.id, wp.x, wp.y);
  assert.equal(sailRes.ok, true, sailRes.error);
  assert.ok(sailRes.bossTrial, 'Sailing a ship into a Whirlpool triggers the Kraken trial');
  assert.equal(sailRes.bossTrial.type, 'kraken');

  const winKraken = ENGINE.resolveBossTrial(seaSt, sailor.id, 'kraken', true, wp.x, wp.y);
  assert.equal(winKraken.ok, true);
  assert.equal(winKraken.won, true);
  assert.ok(sailor.krakenPower, 'Slaying the Kraken grants Poseidon’s Tempest power');
  assert.equal(ENGINE.getUnitStats(seaSt, sailor).defense, defBefore + 2, 'Poseidon’s Tempest grants +2 DEF');
  assert.equal(ENGINE.getUnitStats(seaSt, sailor).speed, spdBefore + 1, 'Poseidon’s Tempest grants +1 SPD');
});

// 43. Underworld orientation matches Overworld cave direction + Mountain Range sizes scaled up (High Peaks = massive, Balanced/Shadow Realm = small-large) + off-center placement variety
test('Underworld tunnel matches Overworld orientation, Mountain Ranges are scaled up (High Peaks massive), and placement varies off-center', () => {
  // A) Orientation & proportional distance across 16 seeds
  for (let s = 1; s <= 16; s++) {
    const st = ENGINE.createGame({
      seed: 4300 + s * 137,
      mapMode: s % 2 === 0 ? 'large' : 'medium',
      terrainPref: s % 3 === 0 ? 'peaks' : 'balanced',
      players: [
        { name: 'A', factionId: 'denmark', isBot: false },
        { name: 'B', factionId: 'romans', isBot: true },
      ],
    });
    const range = st.mountainRanges[0];
    const uw = st.underworlds[range.id];

    const ovDx = range.entranceB.x - range.entranceA.x;
    const ovDy = range.entranceB.y - range.entranceA.y;
    const uwDx = uw.portalB.x - uw.portalA.x;
    const uwDy = uw.portalB.y - uw.portalA.y;

    // Compare isometric screen-space vectors: screenX = dx - dy, screenY = dx + dy
    const ovSx = ovDx - ovDy;
    const ovSy = ovDx + ovDy;
    const uwSx = uwDx - uwDy;
    const uwSy = uwDx + uwDy;
    const dot = ovSx * uwSx + ovSy * uwSy;
    const mag = Math.hypot(ovSx, ovSy) * Math.hypot(uwSx, uwSy);
    const cosSim = dot / Math.max(0.0001, mag);
    assert.ok(cosSim >= 0.90, `Seed ${s} Underworld direction must match Overworld cave direction (cosSim=${cosSim.toFixed(3)})`);

    const ovLen = Math.hypot(ovDx, ovDy);
    const uwLen = Math.hypot(uwDx, uwDy);
    assert.ok(uwLen >= 3.5 && uwLen <= 17.0, `Underworld tunnel length should be compact & proportional (got ${uwLen.toFixed(1)}, ov=${ovLen.toFixed(1)})`);
    assert.ok(Math.abs(uwLen - ovLen) <= Math.max(4.5, ovLen * 0.65), `Underworld length (${uwLen.toFixed(1)}) should be similar to Overworld distance (${ovLen.toFixed(1)})`);
  }

  // B) Mountain range size scaling & off-center placement variety across 20 seeds
  const sampleRanges = (pref) => {
    const sizes = [];
    const centers = new Set();
    let offCenterCount = 0;
    for (let s = 1; s <= 20; s++) {
      const st = ENGINE.createGame({
        seed: 4400 + s * 251,
        mapMode: 'large',
        terrainPref: pref,
        players: [
          { name: 'A', factionId: 'puebloans', isBot: false },
          { name: 'B', factionId: 'greeks', isBot: true },
        ],
      });
      const r = st.mountainRanges[0];
      sizes.push(r.tileCount);
      centers.add(`${r.cx},${r.cy}`);
      if (Math.hypot(r.cx, r.cy) >= 3) offCenterCount++;
    }
    const min = Math.min(...sizes);
    const max = Math.max(...sizes);
    const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
    return { min, max, avg, uniqueCenters: centers.size, offCenterCount };
  };

  const peaksStats = sampleRanges('peaks');
  const balStats = sampleRanges('balanced');
  const darkStats = sampleRanges('darklands');

  // Colossal doubled High Peaks & scaled-up Balanced / Shadow Realm
  assert.ok(peaksStats.avg >= 200, `High Peaks ranges must be colossal (~2x previous) on large maps (avg=${peaksStats.avg.toFixed(1)}, min=${peaksStats.min}, max=${peaksStats.max})`);
  assert.ok(balStats.avg >= 55, `Balanced ranges must be scaled up on large maps (avg=${balStats.avg.toFixed(1)}, min=${balStats.min}, max=${balStats.max})`);
  assert.ok(darkStats.avg >= 55, `Shadow Realm ranges must be scaled up on large maps (avg=${darkStats.avg.toFixed(1)}, min=${darkStats.min}, max=${darkStats.max})`);
  assert.ok(peaksStats.avg > balStats.avg * 3.0, `High Peaks ranges (avg ${peaksStats.avg.toFixed(1)}) must tower far above Balanced (avg ${balStats.avg.toFixed(1)})`);
  assert.ok(peaksStats.avg > darkStats.avg * 3.0, `High Peaks ranges (avg ${peaksStats.avg.toFixed(1)}) must tower far above Shadow Realm (avg ${darkStats.avg.toFixed(1)})`);
  assert.ok(peaksStats.max - peaksStats.min >= 50, `High Peaks ranges should vary meaningfully across XL-XXXL (min=${peaksStats.min}, max=${peaksStats.max})`);
  assert.ok(balStats.max - balStats.min >= 25, `Balanced ranges should vary meaningfully from Small to Large (min=${balStats.min}, max=${balStats.max})`);
  assert.ok(darkStats.max - darkStats.min >= 25, `Shadow Realm ranges should vary meaningfully from Small to Large (min=${darkStats.min}, max=${darkStats.max})`);

  // Off-center variety: ranges must not be locked to (0, 0)
  assert.ok(balStats.uniqueCenters >= 14, `Mountain range centers should vary widely across seeds (got ${balStats.uniqueCenters}/20 unique)`);
  assert.ok(balStats.offCenterCount >= 14, `Most mountain ranges should spawn organically off-center (got ${balStats.offCenterCount}/20 with dist>=3)`);
  assert.ok(peaksStats.offCenterCount >= 14, `High Peaks mountain ranges should also spawn organically off-center (got ${peaksStats.offCenterCount}/20 with dist>=3)`);
});

// 44. Reworked Archipelago: Hawaii / Japan / Aleutian island chains — mostly ocean, multiple distinct small islands, 0 mountain ranges/tunnel caves, island volcanoes & Kraken whirlpools
test('Archipelago generates Hawaii/Japan/Aleutian island chains (ocean-dominant, multiple distinct islands, 0 mountain ranges/caves, volcanic peaks)', () => {
  const countIslands = (st) => {
    const seen = new Set();
    const comps = [];
    for (const tk in st.tiles) {
      const t = st.tiles[tk];
      if (!t || t.terrain === 'ocean' || seen.has(tk)) continue;
      let size = 0;
      const stack = [t];
      seen.add(tk);
      while (stack.length) {
        const cur = stack.pop();
        size++;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = `${cur.x + dx},${cur.y + dy}`;
          const nt = st.tiles[nk];
          if (!seen.has(nk) && nt && nt.terrain !== 'ocean') {
            seen.add(nk);
            stack.push(nt);
          }
        }
      }
      comps.push(size);
    }
    return comps;
  };

  for (let s = 1; s <= 12; s++) {
    const st = ENGINE.createGame({
      seed: 4500 + s * 179,
      mapMode: 'large',
      terrainPref: 'archipelago',
      players: [
        { name: 'Captain A', factionId: 'denmark', isBot: false },
        { name: 'Captain B', factionId: 'greeks', isBot: true },
      ],
    });
    const tiles = Object.values(st.tiles);
    const oceanPct = (tiles.filter((t) => t.terrain === 'ocean').length / tiles.length) * 100;
    const islands = countIslands(st);
    const tunnelCaves = tiles.filter((t) => t.objective === 'tunnel_cave');
    const volcs = tiles.filter((t) => t.terrain === 'volcano');
    const whirlpools = tiles.filter((t) => t.objective === 'whirlpool');

    assert.equal(st.mountainRanges.length, 0, `Archipelago seed ${s} should have 0 mountain ranges`);
    assert.equal(tunnelCaves.length, 0, `Archipelago seed ${s} should have 0 mountain tunnel caves`);
    assert.ok(oceanPct >= 62, `Archipelago seed ${s} should be primarily open ocean (>=62%, got ${oceanPct.toFixed(1)}%)`);
    assert.ok(islands.length >= 5, `Archipelago seed ${s} should feature multiple distinct islands (>=5, got ${islands.length})`);
    assert.ok(volcs.length >= 1 && volcs.length <= 3, `Archipelago seed ${s} should have 1-3 volcanic island peaks (got ${volcs.length})`);
    assert.ok(whirlpools.length >= 1, `Archipelago seed ${s} should spawn at least 1 Kraken Whirlpool in the open sea`);
  }
});

// 45. Buffed & actively wandering Giants, 3-turn Famine expiration, 2-turn General respawn cooldown, Darklands watchtowers, and 4-7 turn Nomad Horde blitz raids
test('Giants have buffed ATK & wander >=1 tile every turn, Famine expires after 3 turns, General respawns after 2 turns, and Nomad Hordes blitz every 4-7 turns', () => {
  // 1) Giant ATK buff + mandatory wandering every single turn
  assert.ok(DATA.CLASSES.giant.attack >= 18, `Guardian Giant attack should be buffed (>=18, got ${DATA.CLASSES.giant.attack})`);

  const st = ENGINE.createGame({
    seed: 4501,
    mapMode: 'medium',
    terrainPref: 'plains',
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bob', factionId: 'romans', isBot: false },
    ],
  });
  st.nextSupernaturalTurn = 999;
  st.nextHordeTurn = 999;
  const p1 = ENGINE.getPlayer(st, 'p1');
  const giant = ENGINE.spawnGuardianGiant(st, p1);
  assert.ok(giant, 'Guardian Giant spawns near Capital');

  for (let round = 0; round < 5; round++) {
    const prevX = giant.x;
    const prevY = giant.y;
    ENGINE.endTurn(st); // p1 ends -> giant runs autonomous patrol!
    assert.ok(giant.x !== prevX || giant.y !== prevY, `Turn ${round + 1}: Guardian Giant must move at least 1 tile each turn (stayed at ${prevX},${prevY})`);
    ENGINE.endTurn(st); // p2 ends -> back to p1
  }

  // 2) Famine slows speed by 1 for exactly 3 turns, then automatically ends!
  const scout = st.units.find((u) => u.ownerId === 'p1' && !u.isKing && !u.isGiant);
  const baseSpd = ENGINE.getUnitStats(st, scout).speed;
  ENGINE.triggerSupernaturalEvent(st, 'p1', 'famine');
  assert.equal(ENGINE.getUnitStats(st, scout).speed, Math.max(1, baseSpd - 1), 'Turn 1 of Famine: speed slowed by 1');

  ENGINE.endTurn(st); ENGINE.endTurn(st); // End turn 1 -> 2 turns left
  assert.equal(ENGINE.getUnitStats(st, scout).speed, Math.max(1, baseSpd - 1), 'Turn 2 of Famine: still slowed');

  ENGINE.endTurn(st); ENGINE.endTurn(st); // End turn 2 -> 1 turn left
  assert.equal(ENGINE.getUnitStats(st, scout).speed, Math.max(1, baseSpd - 1), 'Turn 3 of Famine: still slowed on 3rd turn');

  ENGINE.endTurn(st); ENGINE.endTurn(st); // End turn 3 -> Famine expires!
  assert.equal(ENGINE.getUnitStats(st, scout).speed, baseSpd, 'After 3 turns, Famine must expire and restore full movement speed');
  assert.equal((scout.supernaturalBuffs || []).some((b) => b.id === 'famine'), false, 'Famine badge removed after expiring');

  // 3) When General dies, player cannot immediately replace them, waits 2 turns, then CAN craft another General!
  p1.gold = 100;
  p1.platoonsBuilt = 3;
  const g1Res = ENGINE.craftGeneral(st, 'p1', { name: 'Ragnar', generalPowerId: 'valhalla_surge' });
  assert.equal(g1Res.ok, true, g1Res.error);
  assert.equal(ENGINE.canCraftGeneral(st, 'p1'), false, 'Cannot craft second General while one is alive');

  // Slay General in combat via enemy unit
  const foe = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
  g1Res.unit.hp = 1;
  foe.x = g1Res.unit.x + 1;
  foe.y = g1Res.unit.y;
  foe.hp = 20;
  st.currentPlayerIndex = 1;
  foe.hasActed = false;
  ENGINE.recomputeAllVisibility(st);
  const killRes = ENGINE.attackUnit(st, foe.id, g1Res.unit.id);
  assert.equal(killRes.ok, true, killRes.error);
  assert.equal(p1.generalCooldown, 2, 'General death sets 2-turn replacement cooldown');
  assert.equal(ENGINE.canCraftGeneral(st, 'p1'), false, 'Cannot craft replacement General on cooldown=2');

  // End p2's turn -> p1 starts turn (+1 turn elapsed): cooldown ticks 2 -> 1 (still blocked!)
  ENGINE.endTurn(st);
  assert.equal(p1.generalCooldown, 1, 'After 1 turn, General cooldown ticks to 1');
  assert.equal(ENGINE.canCraftGeneral(st, 'p1'), false, 'Still cannot craft replacement General after only 1 turn');

  // Complete another full round -> p1 starts 2nd turn after death: cooldown ticks 1 -> 0 (UNLOCKED!)
  ENGINE.endTurn(st);
  ENGINE.endTurn(st);
  assert.equal(p1.generalCooldown, 0, 'After 2 turns, General cooldown reaches 0');
  assert.equal(ENGINE.canCraftGeneral(st, 'p1'), true, 'Player can craft a new General 2 turns after death');
  const g2Res = ENGINE.craftGeneral(st, 'p1', { name: 'Bjorn Ironside', generalPowerId: 'valhalla_surge' });
  assert.equal(g2Res.ok, true, g2Res.error);
  assert.ok(ENGINE.getPlayerGeneral(st, 'p1'), 'New replacement General is active on the board');

  // 4) Nomad Horde (Barbarians/Huns/Mongols) scheduled every 4-7 turns, sweeps & damages contacted units in 1 turn, then is completely gone
  const hSt = ENGINE.createGame({
    seed: 4599,
    mapMode: 'medium',
    terrainPref: 'plains',
    players: [
      { name: 'Empire A', factionId: 'greeks', isBot: false },
      { name: 'Empire B', factionId: 'saxons', isBot: false },
    ],
  });
  assert.ok(hSt.nextHordeTurn >= 4 && hSt.nextHordeTurn <= 7, `First Horde Raid scheduled on turn 4-7 (got ${hSt.nextHordeTurn})`);
  const unitsBeforeCount = hSt.units.length;
  // Cluster units near center so raid contacts them reliably
  hSt.units.forEach((u, idx) => {
    u.x = -1 + (idx % 3);
    u.y = -1 + Math.floor(idx / 3);
    u.hp = 20;
    u.maxHp = 20;
  });
  const raid = ENGINE.processNomadHordeRaid(hSt, 'mongols');
  assert.ok(raid, 'Horde raid executed');
  assert.equal(raid.tribeId, 'mongols');
  assert.ok(raid.riderCount >= 5 && raid.riderCount <= 8, `Horde spawns decent numbers of fast warbands (got ${raid.riderCount})`);
  assert.ok(raid.victims.length >= 1, 'Horde raid damages units it contacts along its sweep');
  for (const v of raid.victims) {
    assert.ok(v.damage >= 3 && v.damage <= 8, `Horde raid deals moderate per-unit damage (got ${v.damage})`);
  }
  assert.equal(hSt.units.length, unitsBeforeCount, 'Horde leaves ZERO lingering units on the board after its 1-turn blitz');
  assert.ok(
    hSt.turnHistory.some((h) => h.type === 'horde_raid'),
    'Horde raid is recorded in turnHistory for Turn Recap playback'
  );
  assert.equal(hSt.pendingHordeRaids.length, 1, 'Horde raid queues explanatory popup for human players');
  ENGINE.consumeHordeRaid(hSt, raid.id, 'p1');
  assert.equal(hSt.pendingHordeRaids.length, 1, 'Pass-and-play: popup remains queued until second human sees it');
  ENGINE.consumeHordeRaid(hSt, raid.id, 'p2');
  assert.equal(hSt.pendingHordeRaids.length, 0, 'Horde raid popup clears once all living humans have viewed it');
});

// 46. Supernatural event fairness: negative events (e.g. Hawaii AWOL) NEVER repeat twice for a player, and 2 negative events in a row guarantee the next is positive!
test('Negative supernatural events never repeat twice for a player, and 2 negatives in a row guarantee a positive next event', () => {
  const st = ENGINE.createGame({
    seed: 4601,
    mapMode: 'large',
    terrainPref: 'plains',
    players: [
      { name: 'Alice', factionId: 'denmark', isBot: false },
      { name: 'Bot', factionId: 'romans', isBot: true },
    ],
  });
  const p1 = ENGINE.getPlayer(st, 'p1');

  // Give Alice plenty of combat units so unit_rebellion (Hawaii AWOL) is always eligible
  p1.gold = 200;
  for (let i = 0; i < 6; i++) {
    st.units.push({
      ...st.units.find((u) => u.ownerId === 'p1' && !u.isKing),
      id: `u_extra_${i}`,
      name: `Huskarl ${i + 1}`,
      x: p1.capitalPos.x + (i % 3) - 1,
      y: p1.capitalPos.y + Math.floor(i / 3) + 2,
      hp: 20,
      maxHp: 20,
      supernaturalBuffs: [],
      needsUnderwearChange: false,
    });
  }

  // Run 30 natural supernatural events for p1 and verify:
  // (a) NO negative event ID ever appears more than once!
  // (b) Never 3 negatives in a row!
  const negSeen = new Set();
  let negRun = 0;
  for (let i = 0; i < 30; i++) {
    const ev = ENGINE.triggerSupernaturalEvent(st, 'p1');
    assert.ok(ev, `Event ${i + 1} generated`);
    if (ev.isNegative) {
      assert.equal(negSeen.has(ev.eventId), false, `Negative event "${ev.eventId}" must NEVER repeat twice for the same player!`);
      negSeen.add(ev.eventId);
      negRun++;
      assert.ok(negRun <= 2, `Must never get >2 negative events in a row (got ${negRun})`);
    } else {
      negRun = 0;
    }
  }

  // Deterministic check: explicitly force 2 negatives in a row on a fresh game -> next natural event MUST be positive!
  const st2 = ENGINE.createGame({
    seed: 4602,
    mapMode: 'medium',
    terrainPref: 'plains',
    players: [
      { name: 'Tester', factionId: 'greeks', isBot: false },
      { name: 'Bot', factionId: 'saxons', isBot: true },
    ],
  });
  const tPlayer = ENGINE.getPlayer(st2, 'p1');
  const e1 = ENGINE.triggerSupernaturalEvent(st2, 'p1', 'famine');
  const e2 = ENGINE.triggerSupernaturalEvent(st2, 'p1', 'plague');
  assert.equal(e1.isNegative, true);
  assert.equal(e2.isNegative, true);
  assert.equal(tPlayer.consecutiveNegatives, 2);

  // Run 10 different seeds from this 2-negative state -> EVERY SINGLE ONE must give a positive event next!
  for (let s = 1; s <= 10; s++) {
    const snap = JSON.parse(JSON.stringify(st2));
    snap.rngState = 9000 + s * 733;
    const nextEv = ENGINE.triggerSupernaturalEvent(snap, 'p1');
    assert.equal(nextEv.isNegative, false, `After 2 consecutive negative events (seed ${s}), next event MUST be positive (got ${nextEv.eventId})`);
    assert.equal(ENGINE.getPlayer(snap, 'p1').consecutiveNegatives, 0, 'Positive event resets consecutive negative streak to 0');
  }
});

// 47. Horde Blitz Spacebar-Mash Defense: human units await defense resolution; more mashing = up to 85% less damage!
test('Horde Blitz Spacebar-Mash Defense mitigates damage proportionally to mash count (up to 85% blocked)', () => {
  const st = ENGINE.createGame({
    seed: 4701,
    mapMode: 'medium',
    terrainPref: 'plains',
    players: [
      { name: 'Defender A', factionId: 'denmark', isBot: false },
      { name: 'Defender B', factionId: 'romans', isBot: false },
      { name: 'Bot C', factionId: 'greeks', isBot: true },
    ],
  });
  // Cluster all units tightly near (0, 0) so the Horde Raid contacts every faction!
  st.units.forEach((u, idx) => {
    u.x = -1 + (idx % 3);
    u.y = -1 + Math.floor(idx / 3);
    u.hp = 20;
    u.maxHp = 20;
  });

  const raid = ENGINE.processNomadHordeRaid(st, 'huns');
  assert.ok(raid, 'Horde raid triggered');

  const p1Victims = raid.victims.filter((v) => v.ownerId === 'p1');
  const p2Victims = raid.victims.filter((v) => v.ownerId === 'p2');
  const botVictims = raid.victims.filter((v) => v.ownerId === 'p3');

  assert.ok(p1Victims.length >= 1, 'Human P1 units contacted');
  assert.ok(p2Victims.length >= 1, 'Human P2 units contacted');
  assert.ok(botVictims.length >= 1, 'Bot P3 units contacted');

  // Human units must defer HP loss until Spacebar Mash Defense resolves; Bot units take damage immediately!
  assert.equal(p1Victims.every((v) => v.pendingDefense === true), true, 'P1 victims await Spacebar Mash Defense');
  assert.equal(ENGINE.getUnit(st, p1Victims[0].unitId).hp, 20, 'P1 unit HP untouched before Spacebar Mash Defense');
  assert.equal(botVictims.every((v) => v.pendingDefense === false), true, 'Bot victims take raid damage immediately');
  assert.ok(ENGINE.getUnit(st, botVictims[0].unitId).hp < 20, 'Bot unit took immediate raid damage');

  // P1 mashes Spacebar 27 times -> 85% Shield-Wall reduction!
  const p1BaseTotal = p1Victims.reduce((s, v) => s + v.baseDamage, 0);
  const defHigh = ENGINE.resolveHordeDefense(st, raid.id, 'p1', 27);
  assert.equal(defHigh.ok, true);
  assert.equal(defHigh.reductionPct, 85, '27 mashes grants maximum 85% damage mitigation');
  assert.ok(defHigh.totalBlocked > defHigh.totalDamage, `High mashing blocks most damage (blocked=${defHigh.totalBlocked}, took=${defHigh.totalDamage})`);
  assert.ok(defHigh.totalDamage < p1BaseTotal, 'High mashing takes strictly less damage than unmitigated raid');

  // P2 mashes 0 times -> takes full unmitigated base damage!
  const p2BaseTotal = p2Victims.reduce((s, v) => s + v.baseDamage, 0);
  const defZero = ENGINE.resolveHordeDefense(st, raid.id, 'p2', 0);
  assert.equal(defZero.ok, true);
  assert.equal(defZero.reductionPct, 0, '0 mashes grants 0% mitigation');
  assert.equal(defZero.totalDamage, p2BaseTotal, '0 mashes takes full base damage');
  assert.equal(defZero.totalBlocked, 0);
});

// 48. Mountain Cave Dungeon Crawler: persistent 15x11 layouts, Kings blocked, exit ends turn & emerges next turn, and permadeath
test('Mountain Cave Dungeon: persistent 15x11 layout, Kings blocked, exit ends turn & emerges next turn, and permadeath', () => {
  // Find a seed with at least one mountain range tunnel cave
  let st = null;
  let rangeId = null;
  for (let s = 4801; s <= 4840; s++) {
    const candidate = ENGINE.createGame({
      seed: s,
      mapMode: 'large',
      terrainPref: 'peaks',
      players: [
        { name: 'Explorer', factionId: 'greeks', isBot: false },
        { name: 'Rival', factionId: 'romans', isBot: true },
      ],
    });
    const rids = Object.keys(candidate.underworlds || {});
    if (rids.length > 0) {
      st = candidate;
      rangeId = rids[0];
      break;
    }
  }
  assert.ok(st && rangeId, 'Peaks map generates at least one Mountain Cave underworld');
  const uw = st.underworlds[rangeId];
  assert.ok(uw.dungeon, 'Underworld includes persistent dungeon crawler layout');
  assert.equal(uw.dungeon.width, 15, 'Dungeon layout is 15 tiles wide');
  assert.equal(uw.dungeon.height, 11, 'Dungeon layout is 11 tiles tall');
  assert.ok(uw.dungeon.portalA && uw.dungeon.portalB, 'Dungeon has both Portal A and Portal B');
  assert.ok(uw.dungeon.boulders.length >= 2, 'Dungeon has pushable boulders for Main & Hades gates');
  assert.ok(uw.dungeon.plates.some((p) => p.kind === 'main'), 'Dungeon has Cyan Main Gate plate');
  assert.ok(uw.dungeon.plates.some((p) => p.kind === 'hades'), 'Dungeon has Stygian Hades Gate plate');
  assert.ok(uw.dungeon.gates.some((g) => g.kind === 'main'), 'Dungeon has mandatory Main Stone Gate');
  assert.ok(uw.dungeon.gates.some((g) => g.kind === 'hades'), 'Dungeon has optional Stygian Hades Gate');
  assert.equal(uw.dungeon.vaultGold, null, 'Dungeon has no Vault Gold (2nd gate unlocks Hades fight)');
  assert.ok(uw.dungeon.cracked.length >= 1, 'Dungeon has crumbling/falling floor tiles');
  assert.ok(uw.dungeon.blobs.length >= 2, 'Dungeon has jumping Magma Blobs');
  assert.ok(uw.dungeon.bats.length >= 1, 'Dungeon has patrolling cave bats');
  assert.ok(uw.dungeon.shrine, 'Dungeon has a hidden Obsidian Stele shrine');
  assert.equal(uw.dungeon.gatesSolved, false, 'Main Gate starts locked');
  assert.equal(uw.dungeon.hadesGateSolved, false, 'Hades Gate starts sealed');
  assert.equal(uw.dungeon.hadesDefeated, false, 'Hades starts undefeated');

  // Verify Main Gate CANNOT be bypassed by walking around it, and Hades Shrine is sealed behind the 2nd Gate!
  const caveBfs = (start, openMain, openHades) => {
    const d = uw.dungeon;
    const seen = new Set([`${start.x},${start.y}`]);
    const q = [start];
    while (q.length) {
      const c = q.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = c.x + dx;
        const ny = c.y + dy;
        if (nx < 0 || ny < 0 || nx >= d.width || ny >= d.height) continue;
        if (d.grid[ny][nx] === 'wall') continue;
        const g = d.gates.find((gt) => gt.x === nx && gt.y === ny);
        if (g && g.kind === 'main' && !openMain) continue;
        if (g && (g.kind === 'hades' || g.kind === 'vault') && !openHades) continue;
        const k = `${nx},${ny}`;
        if (!seen.has(k)) {
          seen.add(k);
          q.push({ x: nx, y: ny });
        }
      }
    }
    return seen;
  };
  const reachClosed = caveBfs(uw.dungeon.portalA, false, false);
  assert.equal(reachClosed.has(`${uw.dungeon.portalB.x},${uw.dungeon.portalB.y}`), false, 'Portal B MUST NOT be reachable without unlocking Main Gate');
  const reachMainOpen = caveBfs(uw.dungeon.portalA, true, false);
  assert.equal(reachMainOpen.has(`${uw.dungeon.portalB.x},${uw.dungeon.portalB.y}`), true, 'Portal B is reachable once Main Gate is unlocked');
  assert.equal(reachMainOpen.has(`${uw.dungeon.shrine.x},${uw.dungeon.shrine.y}`), false, 'Hades Obsidian Stele is sealed until Hades Gate is unlocked');
  const reachAll = caveBfs(uw.dungeon.portalA, true, true);
  assert.equal(reachAll.has(`${uw.dungeon.shrine.x},${uw.dungeon.shrine.y}`), true, 'Hades Obsidian Stele is reachable once Hades Gate is unlocked');

  // A) Royal Kings are strictly barred from entering Mountain Caves!
  const king = st.units.find((u) => u.ownerId === 'p1' && u.isKing);
  const entA = uw.entranceA;
  const adjTile = [
    [entA.x - 1, entA.y],
    [entA.x + 1, entA.y],
    [entA.x, entA.y - 1],
    [entA.x, entA.y + 1],
  ].find(([x, y]) => st.tiles[MAP.tileKey(x, y)]);
  assert.ok(adjTile, 'Adjacent tile to Cave Entrance A exists');
  st.tiles[MAP.tileKey(adjTile[0], adjTile[1])].terrain = 'plains';
  king.x = adjTile[0];
  king.y = adjTile[1];
  king.movesLeft = 4;
  ENGINE.recomputeAllVisibility(st);

  const kingMove = ENGINE.moveUnit(st, king.id, entA.x, entA.y);
  assert.equal(kingMove.ok, true, 'King can stand on entrance tile without descending');
  assert.equal(kingMove.caveBlockedKing, true, 'Moving King onto cave entrance flags caveBlockedKing');
  assert.equal(kingMove.enteredUnderworld, null, 'King does not enter underworld');
  assert.equal(king.worldId, 'overworld', 'King remains on Overworld');
  const directKingEnter = ENGINE.enterUnderworld(st, king.id);
  assert.equal(directKingEnter.ok, false, 'Direct enterUnderworld strictly rejects Kings');

  // Move King off entrance so Vanguard can enter
  king.x = adjTile[0];
  king.y = adjTile[1];

  // B) Regular platoon enters cave, solves gates + unlocks Hades sanctum, exits Portal B -> turn ends, emerges next turn!
  const p1Before = ENGINE.getPlayer(st, 'p1').gold;
  const scout = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  scout.x = adjTile[0];
  scout.y = adjTile[1];
  scout.movesLeft = 4;
  scout.hasActed = false;
  scout.hp = scout.maxHp;
  ENGINE.recomputeAllVisibility(st);

  const scoutMove = ENGINE.moveUnit(st, scout.id, entA.x, entA.y);
  assert.equal(scoutMove.ok, true);
  assert.ok(scoutMove.enteredUnderworld, 'Regular unit enters the Mountain Cave');
  assert.equal(scout.worldId, rangeId, 'Unit worldId moves inside the Mountain Cave');

  const exitRes = ENGINE.completeCaveDungeon(st, scout.id, {
    tunnelRangeId: rangeId,
    outcome: 'exit',
    exitSide: 'B',
    finalHp: scout.maxHp - 3,
    gatesSolved: true,
    hadesGateSolved: true,
    shrineDiscovered: true,
  });
  assert.equal(exitRes.ok, true);
  assert.equal(exitRes.outcome, 'exit');
  assert.equal(exitRes.vaultGoldAwarded, 0, 'Cave no longer awards Vault Gold');
  assert.equal(ENGINE.getPlayer(st, 'p1').gold, p1Before, 'Player treasury unchanged from cave exit');
  assert.equal(uw.dungeon.gatesSolved, true, 'Solved stone gates persist on this mountain range');
  assert.equal(uw.dungeon.hadesGateSolved, true, 'Solved Hades gate persists');
  assert.equal(uw.dungeon.shrine.discovered, true, 'Shrine discovery persists');
  assert.equal(scout.hp, scout.maxHp - 3, 'Cave damage persists onto Overworld HP');
  assert.equal(scout.movesLeft, 0, 'Exiting cave ends the unit turn');
  assert.equal(scout.hasActed, true, 'Exiting cave marks unit as having acted');
  assert.ok(scout.caveEmerging && scout.caveEmerging.exitSide === 'B', 'Unit queued to emerge from Portal B next turn');
  assert.equal(scout.worldId, rangeId, 'Unit stays inside cave until start of owner next turn');

  // End P1 turn -> Rival turn -> back to P1 turn -> scout pops out at Portal B ready to act!
  st.nextSupernaturalTurn = 999;
  ENGINE.endTurn(st); // to p2
  ENGINE.endTurn(st); // back to p1 -> triggers processCaveEmergences!
  assert.equal(scout.worldId, 'overworld', 'Unit pops out onto Overworld at start of next turn');
  assert.equal(scout.caveEmerging, null, 'caveEmerging cleared after emergence');
  assert.ok(
    ENGINE.chebyshev(scout.x, scout.y, uw.entranceB.x, uw.entranceB.y) <= 2,
    'Unit emerges at or adjacent to Exit B mouth'
  );
  assert.ok(scout.movesLeft >= 1, 'Emerged unit starts next turn with fresh movement');
  assert.equal(scout.hasActed, false, 'Emerged unit can act normally on the Overworld');

  // C) Permadeath inside the cave removes the unit permanently (and queues General death if General)
  const p1 = ENGINE.getPlayer(st, 'p1');
  p1.gold = 60;
  p1.platoonsBuilt = 3;
  const genCraft = ENGINE.craftGeneral(st, 'p1', { name: 'Orpheus', generalPowerId: 'zeus' });
  assert.equal(genCraft.ok, true, genCraft.error);
  const doomedGen = genCraft.unit;
  doomedGen.worldId = rangeId;
  const countBefore = st.units.length;
  const dieRes = ENGINE.completeCaveDungeon(st, doomedGen.id, {
    tunnelRangeId: rangeId,
    outcome: 'died',
    finalHp: 0,
    cause: 'collapsed into an abyssal chasm',
  });
  assert.equal(dieRes.ok, true);
  assert.equal(dieRes.outcome, 'died');
  assert.equal(st.units.length, countBefore - 1, 'Permadeath permanently removes unit from state.units');
  assert.equal(ENGINE.getUnit(st, doomedGen.id), null, 'Dead cave unit no longer exists');
  assert.equal(dieRes.generalDeaths.length, 1, 'Cave permadeath triggers General death cutscene queue');
});

// 49. Hades Underworld Boss Trial & 1-Use 4x4 Stygian HP Drain Power
test('Hades Underworld Boss Trial grants 1-use 4x4 Stygian HP Drain on victory and causes permadeath on lethal defeat', () => {
  let st = null;
  let rangeId = null;
  for (let s = 4901; s <= 4940; s++) {
    const candidate = ENGINE.createGame({
      seed: s,
      mapMode: 'large',
      terrainPref: 'peaks',
      players: [
        { name: 'Hero', factionId: 'greeks', isBot: false },
        { name: 'Foe', factionId: 'romans', isBot: true },
      ],
    });
    const rids = Object.keys(candidate.underworlds || {});
    if (rids.length > 0) {
      st = candidate;
      rangeId = rids[0];
      break;
    }
  }
  assert.ok(st && rangeId, 'Found map with mountain cave underworld');
  const uw = st.underworlds[rangeId];
  const p1 = ENGINE.getPlayer(st, 'p1');
  const hero = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);

  // Move hero into cave and injure slightly so we verify Full Heal
  hero.worldId = rangeId;
  hero.hp = 6;
  const atkBefore = ENGINE.getUnitStats(st, hero).attack;
  const goldBefore = p1.gold;

  // A) Defeat Hades -> +1 ATK, Full Heal, +6g, uw.dungeon.hadesDefeated = true, 1-use Hades' Soul Harvest!
  const winRes = ENGINE.resolveBossTrial(st, hero.id, 'hades', true, hero.x, hero.y, { tunnelRangeId: rangeId });
  assert.equal(winRes.ok, true);
  assert.equal(winRes.won, true);
  assert.equal(uw.dungeon.hadesDefeated, true, 'Hades marked permanently defeated for this mountain cave');
  assert.equal(hero.hp, hero.maxHp, 'Defeating Hades grants Full Heal');
  assert.equal(p1.gold, goldBefore + 6, 'Defeating Hades grants +6 Gold');
  assert.equal(ENGINE.getUnitStats(st, hero).attack, atkBefore + 1, 'Defeating Hades grants +1 ATK');
  assert.ok(hero.hadesPower && hero.hadesPower.usesLeft === 1, 'Grants single-use Hades Soul Harvest');

  // Return hero to Overworld and test 4x4 Stygian HP Drain (16 tiles: [cx-1..cx+2] x [cy-1..cy+2])
  hero.worldId = 'overworld';
  hero.x = 0;
  hero.y = 0;
  hero.hp = 9; // Missing 9 HP so we can verify life drain healing!
  hero.hasActed = false;
  assert.equal(ENGINE.canUseHadesPower(st, hero), true, 'Hero can cast 1-use Hades power on Overworld');
  const fp = ENGINE.getHadesDrainFootprint(2, 0);
  assert.equal(fp.length, 16, '4x4 footprint covers exactly 16 tiles');

  // Place 2 enemy units INSIDE 4x4 around (2,0) => x in [1..4], y in [-1..2], and 1 enemy OUTSIDE at (5,0)
  const foeBase = st.units.find((u) => u.ownerId === 'p2' && !u.isKing);
  foeBase.x = 1;
  foeBase.y = -1; // top-left corner of 4x4
  foeBase.hp = 16;
  foeBase.maxHp = 16;
  const foeInside2 = {
    ...JSON.parse(JSON.stringify(foeBase)),
    id: 'u_hades_in2',
    name: 'Cohort Inside',
    x: 4,
    y: 2, // bottom-right corner of 4x4
    hp: 6, // Should be killed by 8 drain dmg!
    maxHp: 16,
  };
  const foeOutside = {
    ...JSON.parse(JSON.stringify(foeBase)),
    id: 'u_hades_out',
    name: 'Cohort Outside',
    x: 5,
    y: 0, // Strictly outside 4x4!
    hp: 16,
    maxHp: 16,
  };
  st.units.push(foeInside2, foeOutside);

  const castRes = ENGINE.useHadesPower(st, hero.id, 2, 0);
  assert.equal(castRes.ok, true, castRes.error);
  assert.equal(castRes.hitCount, 2, 'Exactly 2 enemies inside the 4x4 square were drained');
  assert.equal(castRes.kills, 1, '6-HP enemy inside 4x4 was slain');
  assert.equal(foeBase.hp, 8, '16-HP enemy at top-left of 4x4 took 8 piercing drain damage');
  assert.equal(foeInside2.hp, 0, '6-HP enemy at bottom-right of 4x4 was reduced to 0 HP');
  assert.equal(foeOutside.hp, 16, 'Enemy outside 4x4 square took 0 damage');
  assert.equal(castRes.healed, 8, 'Caster healed +4 HP per foe drained (2 foes = +8 HP)');
  assert.equal(hero.hp, 17, 'Hero HP rose from 9 -> 17');
  assert.equal(hero.hadesPower.usesLeft, 0, 'Single-use Hades power is now spent');
  assert.equal(hero.hasActed, true);

  // Even on a fresh turn, cannot cast a second time!
  hero.hasActed = false;
  assert.equal(ENGINE.canUseHadesPower(st, hero), false, 'Spent Hades power cannot be reused');
  const secondCast = ENGINE.useHadesPower(st, hero.id, 2, 0);
  assert.equal(secondCast.ok, false, 'useHadesPower rejects second cast');

  // B) Lethal defeat vs Hades (-8 HP when unit has <= 8 HP) triggers permadeath!
  hero.worldId = rangeId;
  hero.hp = 7;
  const loseRes = ENGINE.resolveBossTrial(st, hero.id, 'hades', false, hero.x, hero.y, { tunnelRangeId: rangeId });
  assert.equal(loseRes.ok, true);
  assert.equal(loseRes.won, false);
  assert.equal(loseRes.died, true, 'Losing to Hades at 7 HP triggers lethal permadeath');
  assert.equal(ENGINE.getUnit(st, hero.id), null, 'Unit claimed by Hades is permanently removed');
});

test('Match stats (tilesMoved, kingsCaptured, capitalsCaptured, villagesCaptured, goldEarned, relicsClaimed) are tracked and exposed by getRankings()', () => {
  const st = ENGINE.createGame({
    seed: 707,
    mapMode: 'small',
    noFog: true,
    winCondition: 'conquest',
    players: [
      { name: 'Commander', factionId: 'denmark', isBot: false },
      { name: 'Rival', factionId: 'romans', isBot: true },
    ],
  });

  const p1 = ENGINE.getPlayer(st, 'p1');
  const p2 = ENGINE.getPlayer(st, 'p2');
  const p1Unit = st.units.find((u) => u.ownerId === 'p1' && !u.isKing);
  assert.ok(p1Unit);

  // 1) moveUnit tracks tilesMoved + capturing village/cache tracks villagesCaptured & goldEarned
  const destTile = ENGINE.getTile(st, p1Unit.x + 1, p1Unit.y);
  assert.ok(destTile);
  destTile.terrain = 'plains';
  destTile.objective = 'village';
  destTile.ownerId = null;
  p1Unit.movesLeft = 4;

  const mvRes = ENGINE.moveUnit(st, p1Unit.id, destTile.x, destTile.y);
  assert.equal(mvRes.ok, true);
  assert.equal(p1.tilesMoved, 1, 'moveUnit increments tilesMoved by step distance');
  assert.equal(p1.villagesCaptured, 1, 'Capturing a village increments villagesCaptured');

  // Capture a gold cache
  const cacheTile = ENGINE.getTile(st, p1Unit.x + 1, p1Unit.y);
  assert.ok(cacheTile);
  cacheTile.terrain = 'plains';
  cacheTile.objective = 'cache';
  cacheTile.ownerId = null;
  p1Unit.movesLeft = 4;
  const mvCache = ENGINE.moveUnit(st, p1Unit.id, cacheTile.x, cacheTile.y);
  assert.equal(mvCache.ok, true);
  assert.equal(p1.tilesMoved, 2, 'tilesMoved accumulates across moves');
  assert.ok(p1.goldEarned >= 3, 'Gold cache bounty increments goldEarned');
  const goldAfterCache = p1.goldEarned;

  // 2) Attack & melee advance onto enemy King captures King (+kingsCaptured, +goldEarned, +tilesMoved)
  const p2King = st.units.find((u) => u.ownerId === 'p2' && u.isKing);
  assert.ok(p2King);
  const atkTile = ENGINE.getTile(st, p2King.x - 1, p2King.y);
  atkTile.terrain = 'plains';
  atkTile.objective = null;
  const p2KingTile = ENGINE.getTile(st, p2King.x, p2King.y);
  p2KingTile.terrain = 'plains';
  p1Unit.x = atkTile.x;
  p1Unit.y = atkTile.y;
  p1Unit.hasActed = false;
  p2King.hp = 1;
  // Remove any other p2 units so p1Unit can advance cleanly onto p2KingTile
  const atkKingRes = ENGINE.attackUnit(st, p1Unit.id, p2King.id);
  assert.equal(atkKingRes.ok, true);
  assert.equal(p1.kingsCaptured, 1, 'Jailing enemy King increments kingsCaptured');
  assert.equal(p1.capitalsCaptured, 1, 'Advancing onto enemy Capital increments capitalsCaptured');
  assert.equal(p1.tilesMoved, 3, 'Melee advance after combat increments tilesMoved');
  assert.equal(p1.goldEarned, goldAfterCache + (DATA.KING_CAPTURE_GOLD || 20), 'King capture bounty increments goldEarned');

  // 3) Boss Trial victory & positive supernatural event increment relicsClaimed (negative mishap does not)
  const goldBeforeBoss = p1.goldEarned;
  const trialRes = ENGINE.resolveBossTrial(st, p1Unit.id, 'titan', true, p1Unit.x, p1Unit.y);
  assert.equal(trialRes.ok, true);
  assert.equal(p1.relicsClaimed, 1, 'Boss trial victory increments relicsClaimed');
  assert.ok(p1.goldEarned > goldBeforeBoss, 'Boss trial reward increments goldEarned');

  ENGINE.triggerSupernaturalEvent(st, 'p1', 'excalibur');
  assert.equal(p1.relicsClaimed, 2, 'Positive supernatural boon increments relicsClaimed');

  ENGINE.triggerSupernaturalEvent(st, 'p1', 'plague');
  assert.equal(p1.relicsClaimed, 2, 'Negative mishap does NOT increment relicsClaimed');

  // 4) Turn income increments goldEarned for next player on endTurn -> startTurn
  const p2GoldEarnedBefore = p2.goldEarned;
  ENGINE.endTurn(st);
  assert.ok(p2.goldEarned > p2GoldEarnedBefore, 'Turn income increments goldEarned');

  // 5) getRankings exposes all Royal Ledger fields
  const rankings = ENGINE.getRankings(st);
  const p1Rank = rankings.find((r) => r.player.id === 'p1');
  assert.ok(p1Rank);
  assert.equal(p1Rank.tilesMoved, p1.tilesMoved);
  assert.equal(p1Rank.kingsCaptured, 1);
  assert.equal(p1Rank.capitalsCaptured, 1);
  assert.equal(p1Rank.villagesCaptured, 1);
  assert.equal(p1Rank.goldEarned, p1.goldEarned);
  assert.equal(p1Rank.relicsClaimed, 2);
  assert.equal(p1Rank.platoonsBuilt, p1.platoonsBuilt);
  assert.equal(p1Rank.giantsSpawned, p1.giantsSpawned);
});


