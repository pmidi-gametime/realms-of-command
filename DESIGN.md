# Realms of Command — Game Design & Technical Reference

> **Genre:** Turn-Based Tactical Strategy (Polytopia × Stratego × Chess × Minecraft)  
> **Players:** 1–6 Players (Human & AI Bots)  
> **Platforms:** PC, Mac & Tablet (Responsive Web App)  
> **Modes:** Solo vs. Bots, Hybrid Pass-and-Play, Auto-Hosted Online Live & Async via Room Code (`?room=CODE`)  

---

## 1. Core Vision & Pillar Blend

| Inspiration | What We Take From It |
|---|---|
| **Polytopia** | Colorful 2:1 isometric square-grid map, fog of war, HP bars, attack/defense/counter-attack combat, neutral objectives, and escalating empire growth. |
| **Stratego** | **Hidden Unit Identity**: enemy platoons appear only as a faction-colored mystery banner (`?`) until scouted by Infiltration, revealed by a power, approached up close, or engaged in battle. |
| **Chess** | Deliberate tactical positioning, high-stakes piece roles, **Royal Kings** (Chess King + Capital Jail capture/transfer/rescue), and **Supreme Generals** (Chess Queen unlocked after 3 platoons). |
| **Minecraft** | **Expanding Frontier World**: seamless seeded `8×8` terrain chunks generated on demand as units push into the edge fog (plus Bounded & Archipelago map options). |

---

## 2. The 6 Playable Factions

| Faction | Archetype | Stat Modifiers | Signature Trait |
|---|---|---|---|
| **1. Denmark** *(Vikings)* | Heavy Raiders | **+2 Attack**, **-1 Speed**, **+1 Sight** | **Swamp Mastery**: moves through Swamps with no speed or defense penalty. |
| **2. Romans** *(Legions)* | Disciplined Phalanx | **+1 Sight**, **+1 Speed**, **+2 Defense**, **-1 Attack** | **Testudo Discipline**: elite battlefield defense & rapid marching. |
| **3. Greeks** *(Hellenic League)* | Blessed by Olympus | Balanced base stats | **Powers of the Gods**: Greek Supreme Generals choose an Olympian Patron God (Zeus, Athena, Ares, Hermes, Apollo, Poseidon). |
| **4. Saxons** *(Shadowborn)* | Clandestine Rangers | **+2 Infiltration**, **+1 Range**, **+1 Ranged Attack** | **Shadow Doctrine**: extended Spy radius, stronger Sabotage, and lethal Ambush strikes from Forests/Darklands/Fog. |
| **5. Druids** *(Verdant Circle)* | Wildland Scouts | **+1 Range**, **+1 Ranged Attack**, **-1 Defense** | **Swamp Mastery** + Exclusive **Verdant Wayfarers** platoon (long-range expedition unit with +2 HP/turn self-heal). |
| **6. Puebloans** *(Cliffwalkers)* | Mountain Guardians | **+2 Defense**, **+1 Speed**, **-1 Attack** | **Mountain Mastery**: traverses Mountains at cost `1` (instead of `3`) and gains `+3` Mountain defense. |

---

## 3. Terrains & World Rules

Playable in **Expanding Frontier Mode** (`8×8` chunks), **Bounded Mode** (Skirmish / Kingdom / Empire), **Archipelago** (island chains), or **Battle Setup** (place custom Capitals on a fixed map with optional **No Fog**).

| Terrain | Move Cost | Defense Bonus | Special Rules |
|---|---:|---:|---|
| **Plains** | `1` | `+0` | Open ground for fast advances and clear sightlines. |
| **Forests** | `1.5` | `+2` | Slows movement; boosts defense; grants **Ambush** bonus when striking from cover. |
| **Mountains** | `3` *(1 for Puebloans)* | `+2` *(+3 Puebloans)* | Slows everyone except Puebloans. Mountain ranges house opposing **Mountain Cave Entrances** and a central **Mount Olympus Spire**. |
| **Swamp** | `3` *(1 for Denmark & Druids)* | `-1` *(0 for Denmark/Druids)* | Mire bogs down troops unless they have Swamp Mastery. |
| **Darklands** | `1` | `+1` | **Always Fog** for all players — units can only see **1 tile ahead** in or into Darklands. Enables **Ambush** bonus. |
| **Ocean** | Impassable on foot (`1` by Ship) | `0` | Embark a **Ship** (`4g`, ends turn) on adjacent coastal water. **No water combat** — ships are pure transport. Large oceans can spawn **Abyssal Whirlpools** (strictly constrained to `ocean` tiles only). |
| **Volcano** | Impassable | — | Embedded in volcano-enabled realms (none in Balanced, Great Plains, or Deep Wilds). **1 in 30 chance** per round to erupt (18 dmg within 1 tile, 11 dmg at 2 tiles). |

---

## 4. Platoon Classes, Special Officers & Supreme Generals

### Platoon Roster (`DATA.CLASSES`)

| Class | Cost | HP | ATK | DEF | SPD | SIGHT | RNG | INFIL | Role |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Vanguard** | 9g | 18 | 6 | 4 | 3 | 3 | 1 | 1 | Reliable front-line melee fighters (players start with an Eagle Scout). |
| **Elite Vanguard** | 14g | 20 | 8 | 4 | 3 | 3 | 1 | 1 | Upgraded heavy vanguard with higher attack and speed. |
| **Shieldwall** | 11g | 24 | 5 | 7 | 2 | 2 | 1 | 0 | Tough defensive wall; anchors capitals & passes. |
| **Marksmen** | 11g | 13 | 5 | 2 | 3 | 3 | 2 | 1 | Ranged archers who strike without taking melee counter-attacks. |
| **Outriders** | 11g | 15 | 3 | 3 | 4 | 4 | 1 | 2 | High-speed cavalry scouts ideal for expanding the frontier and capturing objectives. |
| **Shadow Corps** | 12g | 14 | 5 | 3 | 3 | 3 | 1 | 4 | Masters of **Spy**, **Ambush**, and **Sabotage**. |
| **Siege / Catapult** | 15g | 14 | 10 | 2 | 2 | 2 | 3 | 0 | Slow, heavy artillery (+40% dmg vs Shieldwalls, Capitals, and Outposts). |
| **Medics / Supply** | 11g | 8 | 2 | 4 | 3 | 3 | 1 | 1 | Heals adjacent friendly platoons (+6 HP) and clears Sabotage. |
| **Verdant Wayfarers** *(Druids Only)* | 14g | 14 | 4 | 1 | 4 | 4 | 3 | 2 | Long-range expedition unit that self-heals +2 HP every turn. |
| **Supreme General** | 10g | 49 | 9 | 6 | 4 | 4 | 1 | 2 | Unlocked after 3 enlisted platoons; 2-turn respawn cooldown if slain. |
| **Royal King** | — | 22 | 4 | 6 | 2 | 3 | 1 | 1 | Chess King present from Turn 1; captured into enemy Capital Jail (`+20g`). |
| **Guardian Giant** | Auto | 48 | 19 | 7 | 3 | 3 | 1 | 0 | Auto-summoned every **10 victories**; patrols assigned Capital/Village autonomously. |

### Combat Balance, Health-Ratio Scaling & Recovery (`public/engine/gameEngine.js`)
- **Health-Ratio Attack Scaling**: Every unit's effective attack scales with its remaining HP percentage (displayed live in the Unit Inspector):
  - `75–100% HP` → **100%** attack power
  - `50–74% HP` → **75%** attack power
  - `20–49% HP` → **60%** attack power
  - `1–19% HP` → **30%** attack power
- **Normal Ranged Bow Adjustment**: Standard ranged bow attacks (`Marksmen`, `Verdant Wayfarers`, etc.) apply a **`0.8×` (-20%)** damage modifier; `Siege Catapults` and `Supreme Generals` are unaffected.
- **Recover Health (Skip Turn)**: Restores **50% of Max HP** (capped at `maxHp`) and clears Sabotage.

### Free Special Officers (`DATA.OFFICER_BUFFS`, Standard Platoons)
Every enlisted platoon attaches **1 free Special Officer** (`+2 ATK`, `+2 DEF`, `+1 SPD`, `+2 SIGHT`, `+1 RNG`, or `+2 INFIL`).

### Bespoke Faction Supreme Generals (`DATA.FACTION_GENERAL_POWERS`)
Every faction has 4–6 unique **Supreme General Powers** granting an **army-wide passive buff** to all friendly units while alive plus a signature bonus (`thunderbolt` piercing strike, `solar_flare` reveal, adjacent `auraDefense`, `chargeBonus`, `freeShips` + sea speed, or `forestStrider`):
- **Greeks (6):** Zeus, Athena, Ares, Hermes, Apollo, Poseidon
- **Denmark (4):** Thor's Hammer, Odin's Fury, Valkyrie Wall, Longship Fleet
- **Romans (4):** Ballista Barrage, Praetorian Testudo, Aquila Standard, Imperial Roads
- **Saxons (4):** Longbow Storm, Phantom Blade, Raven Eyes, Mist Stride
- **Druids (4):** Wrath of Thorns, Living Bark, Wild Hunt, Solstice Sight
- **Puebloans (4):** Sun Spear, Obsidian Bastion, Canyon Fury, Sky Hawk

---

## 5. UI Flows & Overworld Controls

### 3-Step Guided Enlist Platoon Wizard (`#enlist-modal`)
- **Step 1 — Choose Unit**: Displays only the soldier class cards (`4×2` standard, `3×3` `.is-nine` for Druids' 9 classes — zero dead space). Clicking an affordable unit advances to Step 2.
- **Step 2 — Special Officer**: Left column shows a large animated `2×` DPR hero canvas of the chosen unit (`drawEnlistHeroPreview`) + live stat grid (with hover preview); right column shows the `2×3` Special Officer cards. Clicking an Officer advances to Step 3.
- **Step 3 — Confirm, Batch & Deploy**: Left column shows the finalized unit with aura & embers; right column shows final combined stats, **`1×` / `2×` / `3×` batch quantity buttons** (enabled based on treasury gold and available land tiles), Platoon Name (`🎲`), Deploy Location, treasury summary, and a **fixed-position Confirm & Enlist footer** (locked horizontally so switching quantities never shifts the button).
- **Radial Settlement Deployment**: Units always remain anchored to the chosen Capital or Village (`findClosestSpawnTilesAround` / `getBatchSpawnTiles` in `public/engine/gameEngine.js`) and expand outward ring-by-ring by closest Euclidean distance as surrounding tiles fill.
- **Map & HUD Entry Points**: Players start with `8g` (`minCost = 9g`); `canPlayerEnlistAny` gates both the top HUD `#btn-enlist` and Inspector `#act-tile-enlist` buttons with explanatory tooltips. Clicking an empty owned Capital/Village (including its raised roof hit-box) opens `#enlist-modal` (or shows a toast if gold/tiles are insufficient); clicking an occupied owned settlement selects the unit on 1st click and opens `#enlist-modal` on 2nd click.
- **Repeat / Close Behavior**: After enlisting, if `player.gold >= minCost` and open spawn tiles exist, the modal loops back to **Step 1** with updated gold and a confirmation banner; otherwise it closes.

### Auto-Opening Craft Supreme General Modal (`#general-modal`)
- **Automatic Turn-Aware Trigger (`maybeAutoOpenGeneralModal`)**: Whenever `ENGINE.canCraftGeneral(state, curr.id) === true` on a human player's controllable turn, `#general-modal` opens automatically:
  - Strictly waits during bot turns, recaps, cutscenes, and any other open modal (`#enlist-modal`, diplomacy, encounters, etc.).
  - At turn start, runs **right after** `checkPendingCaveRetries()` so any cave unit replays happen first, then pops `#general-modal` open immediately.
  - Triggers immediately **mid-turn** via `updateAllHUD()` once eligibility is reached (e.g., after enlisting a 3rd platoon or collecting gold to reach `10g`).
  - Tracked once per turn (`_lastAutoGeneralKey`) so cancelling/closing `#general-modal` won't re-pop on the same turn, and closing/confirming seamlessly continues `checkPendingEncounters()`.

- **Top Showcase**: Large animated General hero canvas (`#general-hero-canvas` using `drawGeneral3D` with power-matched aura & rising embers) on the left; faction pill, active power title, and **6-axis SVG Tactical Stat Radar** (`#general-radar-svg` comparing Vanguard vs. General vs. selected Army Aura) on the right.
- **Middle Commission Row**: General Name input (`🎲` randomizer) and Deploy Location selector.
- **Bottom Doctrine Cards**: 2-column grid (3-column `.is-six` for Greeks), each showing an emerald **Army-Wide Buff** tile and an amber **Signature Power** tile.

### Instant Online Rooms, Seat Locking & Drop-In (`server/server.js`, `public/ui/network.js`)
- **Auto-Room on Launch & Clean URL Exit:** Clicking **Launch Campaign** automatically creates an online room whenever the server is connected, claims the host's seat with a per-tab `sessionStorage` `clientId`, and updates the browser URL (`history.replaceState`) to `?room=CODE` so refreshes reconnect automatically. Returning to the War Council setup menu (`openSetupModal`) cleanly disconnects from the prior room and strips `?room=...` via `clearRoomUrl()` back to `/`.
- **Seat Locking, Monotonic Sync & Live SSE Presence:** `server/server.js` tracks `seats`, monotonic state `version` numbers, `senderClientId` self-echo suppression, and live SSE connections (`GET /api/rooms/:code/events?clientId=...`). `public/ui/network.js` serializes outbound `pushState` requests in a FIFO queue so rapid moves/attacks never race or reset. `POST /api/rooms/:code/claim-seat` rejects attempts to claim a seat actively held by another connected `clientId` (`409 Conflict`), and `PUT /api/rooms/:code/state` preserves any bot→human seat takeover (`isBot = false`) and `humanCaveMazeDone` against stale client pushes.
- **Streamlined Joining & Single-Row Top HUD (`#seat-modal`, `#hud`):** Automatically reclaims your seat on refresh or auto-claims if only 1 open human seat exists; otherwise lets joiners pick an open/offline human seat, **take over any Bot** mid-campaign (`takeOverBot: true`), or join as a Spectator. The top HUD uses compact auto-fit `.hud-pill` widths (map-size pill removed, shortened `🟢 CODE · N` room pill) so all controls stay cleanly on 1 row even under browser zoom, alongside **`#hud-truce`**, **🏆 Win Conditions**, and `⏳ Waiting...` on remote turns.
### Overworld Overhead Unit Actions, Diplomatic Visuals & Field Guide (`#unit-map-actions`)
- **Field Guide (`realms-of-command-field-guide-v5.html`)**: Opened in a new browser tab from the Title Screen (`#btn-splash-guide`), War Council header (`#btn-setup-guide`), and in-game top HUD (`#btn-rules`).
- **Distinct Mirror-Match Palettes & Diplomatic Indicators**: Duplicate factions (including same-team mirror matches) receive distinct high-contrast palettes from `DATA.PLAYER_ALT_PALETTES` via `ENGINE.getPlayerFactionTheme(state, player)` across unit sprites, shields, headgear, territory borders, and UI swatches. On the overworld, units display diplomatic ground rings and HP bar outlines (**Emerald** = Friendly/Allied, **Gold** + `🕊️` = Diplomatic Truce, **Crimson** = Enemy), plus compact `T1`/`T2`/`T3` team badges.
- Clicking a controllable unit floats a compact circular icon toolbar **directly above that unit's head** on the map (hidden whenever no unit is selected or during cutscenes/pass-curtain/spectator mode):
  - `☀️` Surface from Underworld, `⛺` Recover 50% Max HP, `🛡️` Enlist at Base, `👑` Craft General at Base, `⛏️` Enter Gold Cave, `🕵️` Spy Recon, `💣` Sabotage, `➕` Heal Ally, Trial Powers (`⚡`/`🔱`), `💀` Stygian Drain `4×4`, General Active God/Faction Powers, and `🗿` Guardian Giant Reassign site popover.
- The sidebar Inspector displays unit stats, HP, buffs/debuffs, and terrain info without duplicating unit power buttons.

### Enlarged Popup Modals, Widened Gold Cave Modal, 4× Overworld Time-Lapse, Outcome Cutscene & Royal Ledger (`public/styles.css`)
All modals and `16:9` event artwork frames are scaled up to occupy generous screen space (`max-height: 94vh`, `640px–1120px` cards, `560px–660px` `.popup-art-frame` / `.sup-art-frame`, widened 2-column `.cave-main-split` Gold Cave modal `min(94vw, 960px)` with pinned `.modal-foot` so Continue/Enter buttons never clip under zoom, and near-fullscreen Nomad Horde Raid defense modal). All cutscene scene containers (`.sup-scene`, `.cc-scene`, `.kc-scene`, `.gd-scene`) use `height: auto !important`, and cutscene modals (`#capital-cutscene-modal`, `#king-cutscene-modal`, `#general-death-modal`, `#supernatural-modal`, `#outcome-cutscene-modal`) are click-to-continue with a 250ms backdrop-click guard.
- **🏆 Win Conditions Modal (`#win-conditions-modal`)**: Accessible anytime from the top HUD bar, detailing the active Victory Decree rules and live per-commander progress toward every win condition.
- **4× Fog-Free Overworld Campaign Time-Lapse**: Recorded via compact turn snapshots (`state.turnSnapshots`), played directly on the real Overworld canvas before the Royal Ledger with capture/unit-fall VFX flashes and smooth smart camera panning for large/expanding maps (skipping minigames).
- **Pre-Ledger Outcome Cutscene (`#outcome-cutscene-modal`)**: Displays generic non-faction Victory (`assets/events/victory_banner.jpg`, universal people-free royal treasure hoard) or Defeat (`assets/events/defeat_banner.jpg`) art before opening the Royal Ledger.
- **Original Capital Ownership Tracking**: `tile.originalOwnerId` distinguishes reclaiming your own lost capital from losing your home capital (`isReclaimedOwnCapital`), ensuring accurate battle banners and logs.
- **Option A Royal Ledger & Scorecard (`#victory-modal`)**: Sortable War-Council table comparing all commanders across Score, Enlisted (+ General), Kills, Tiles Moved, Kings Captured, Capitals/Villages Captured, Gold Earned, Mythic Relics Claimed, and Guardian Giants Summoned, paired with `★` leader highlights and a 4-card *War Council Honours* strip.

---

## 6. Victory Decrees, Economy, Caves, Bosses & Events

### Victory Decrees *(Setup Order)*
1. **Regicide** *(Default)* — Capture every rival Royal King (`+20g` bounty per capture, locked in capturer's Capital Jail; transferred if a 3rd empire captures that Capital; rescued if own empire recaptures that Capital).
2. **Capture the Flag / Capital** — Capture all enemy Capitals.
3. **Conquest** — Eliminate every rival unit on the board.
4. **Empire Score (25 Turns)** — Highest empire score at Turn 25.

### Mountain Cave — Crystal Aquifer Labyrinth (Tileset v2) & Avalanche Pass (`mapGen.js`, `app.js`, `gameEngine.js`)
- Every mountain range features 2 opposing Cave Entrances linked to a per-cave **procedural `31×19` modular painted-tile Crystal Aquifer Labyrinth** (`buildCaveDungeonLayout` in `public/engine/mapGen.js`, `drawCaveDungeonCanvas` & `caveScreenToGrid` in `public/ui/app.js`, **18 bespoke `256×256` v2 sprites** in `public/assets/caves/tiles/*.png?v=2`) and an **Avalanche Pass (Boulder Dodge)** hill-climb (`openBoulderDodge` + `abortCavePassage`).
- **Human Cave Passage Criteria (`ENGINE.shouldUseCaveClimb`, `state.humanCaveMazeDone`)**:
  - **Solo Human (1 active human):** The **1st completed human cave passage** plays the full `31×19` **Cave Maze** (Hades optional). Exiting sets `state.humanCaveMazeDone = true` (bot passages and failed/reset maze runs never flip this flag), so the **2nd and all subsequent cave passages** across any mountain range launch **Avalanche Pass** regardless of whether Hades was fought or defeated.
  - **Multiple Humans (2+ active humans):** Whenever `ENGINE.getActiveHumanCount(state) >= 2` (local hot-seat, online multi-human setup, or mid-game online join / bot takeover via `claim-seat` + `shouldUseCaveClimbNow()`), **all** cave passages immediately use **Avalanche Pass** (no Cave Maze) to keep multiplayer turns brisk—including converting any queued `caveRetryPending` retry on the next turn.
- **100% Grid-Locked Modular Tileset v2 & Larger Rooms**: Every rendered mossy basalt flagstone (`floor_1`–`3`), seamless dark obsidian ceiling (`wall_top`), chiseled 3/4 cliff face (`wall_south`), outer corner (`wall_corner_sw` / `wall_corner_se`), luminous turquoise aquifer pool (`water_1`–`2` with recessed stone shoreline lips), timber/stone bridge (`bridge_h` / `bridge_v`), stepping stone (`step_1`), archway (`exit_a` / `exit_b` / `hades_arch`), and alpha-transparent wall crystal (`crystal_cyan` / `crystal_amber`) is drawn directly from `grid[y][x]`. Each generated cavern mixes **5–6 larger vaulted halls** (`5×4`, `5×3`, `4×4`, `3×4`) with twisting corridors, 4 opposite edge/corner exit layouts, 4 dead-end `+5g` treasure chests (including flooded stepping-stone alcoves), 1 optional mossy boulder + cyan rune (`+4g`), and the subtle hidden **Hades Sanctum** in the deepest dead-end alcove behind cyan crystals *(strictly 3 portals total; Kings barred)*.
- **Disguised 1.5s Cracking Breakaway Floors (Guaranteed Non-Isolating)**: Breakaway floor tiles are placed only in multi-lane spaces (`>= 2` neighbors) verified via full-map simultaneous-collapse BFS so 100% of remaining walkable tiles stay connected. Untouched false floors look **100% identical** to normal flagstones; once stepped on, `crackingTimers` trembles the slab and cross-fades painted `cracked_floor.png` fissures over **1.5 seconds** before collapsing. Falling into a collapsed floor ends that unit's turn and queues `caveRetryPending` (no instant mid-turn respawn).
- **True Pitch-Black Fog, 13° Tilt & Fixed Minimap**: Wall-blocked LOS torchlight keeps unexplored tiles solid `#03050a` with zero enemy/landing-box leaks; `#cd-canvas` applies a subtle `perspective: 1100px` / `rotateX(13deg)` tilt while the explored minimap renders on a separate fixed `#cd-minimap` canvas in the bottom-left so it is never clipped.
- **Spacebar Sword Combat & Doubled Bats (`performCaveSwordAttack`)**: Pressing **Spacebar** or clicking the footer **⚔️ Attack [Space]** button (also shown in the bottom-right `⚔️ SPACE` badge) triggers a flashy multi-layer crescent sword slash & gleaming blade sprite animation (`0.26s` cooldown, smart auto-aim within `1.65` tiles; `E`/`Enter` remain Interact & Exit Cave). **1 hit kills patrolling bats** (doubled to **10 wall-free bats per cavern**), and **2 hits kill magma blobs** (1st hit flashes white, staggers contact cooldown, and displays 2-pip wounded HP dots).
- **Next-Turn Auto-Retry (No Cave Permadeath) & Full Underground Immunity**:
  - Falling into a collapsed floor, dropping to `0 HP` inside the cave (including vs. Hades), or clicking **🔄 Reset (Retry Next Turn)** keeps the unit alive at the entrance with its `entryHp` restored, ends that unit's turn, sets `unit.caveRetryPending`, and automatically opens the cave as the **very first action** at the start of the player's next turn (`checkPendingCaveRetries()` at the top of `checkPendingEncounters()`).
  - `ENGINE.isUnitInAnyCave(unit)` makes all underground units (Gold Cave, Mountain Cave active, `caveRetryPending`, and `caveEmerging`) **100% immune** to both negative and positive Overworld effects (`got_drunk`, Plague, Famine, Pooped Pants, positive relics, volcanoes, wild encounters, and horde raids) until they emerge onto the Overworld.
- **Bot Pass-Through & Emergence Guarantee**: Bots always emerge onto an adjacent Overworld tile so bot units can never hide indefinitely inside caves on human turns (`forceEmergeBotUnitsFromCaves`).
- **Near-Fullscreen Avalanche Pass (`drawBoulderDodgeArena`)**: Upgraded **near-fullscreen Crystal Aquifer Avalanche Pass** (`width: min(96vw, 1380px)`, `height: min(94vh, 880px)`, `1100×680` @ `2×` DPR, `rotateX(9deg)` tilt) powered by the v2 tileset: **5 wide scrolling wet basalt flagstone lanes** (`140px` each), world-locked turquoise aquifer rapids & seamless basalt cliff walls, true alpha-transparent glowing crystals & torches, 3D-shaded faceted boulders, full-height pulsing lane warning beams, painted emerald summit archway with god-rays at `300m`, and the entering unit's **real 3D faction soldier sprite** (`RENDERER.BoardRenderer`, stride bob + dodge lean; `0 HP` lost if hearts run out). Both encounters are testable directly in the **War Lab** (`T` + `E`).

### AI Architecture, Team Synergy & 🔥 SUPER BOT (`public/engine/ai.js`)
- **4 Bot Tiers (`easy`, `medium`, `hard`, `super`)**: Selectable per commander in the War Council dropdown (`🔥 SUPER BOT`).
- **Allied Settlement Protection & Team Coordination (All Tiers)**:
  - `isTeammateSettlementTile()` hard-excludes teammate Capitals and Frontier Villages from every bot's move candidates so bots never occupy allied cities/villages, and keeps 1-tile allied enlist spawn rings open unless actively defending a nearby threat.
  - `computeTeamSynergyScore()` coordinates with human & bot teammates via anti-crowding, **pincer flanking** (opposite-side vector bonus `dot <= -0.25`), **protective screening** of wounded allies / Kings / Generals / ranged units, **retreat-into-waiting-ambush** (withdrawing wounded bots into teammate fire range & cover), neutral-capture respect, and allied Medic triage.
- **🔥 SUPER BOT Grandmaster Engine (`runSuperBotTurn`)**: 100% fair-play (never cheats fog), combining 5-phase execution (**Phase 0:** General rush, forward-village deployment & Guardian Giant frontline reassignment via `reassignGiant` → **Phase 1:** Breakpoint Medic healing across `75%/50%` HP thresholds → **Phase 2:** General `thunderbolt`/Trial AoE powers → **Phase 3:** Strict military ordering `Shadow Corps → Siege → Ranged → General → Heavy Melee → Outriders → Shieldwalls → King` with exact joint `(MoveTile, AttackTarget)` simulation via `simulateAttackFromTile`, multi-unit focus-fire kill sets, 7-tile General Move + Thunderbolt combos, Siege Catapult bow-nerf bypass, class-matched Officers, Ancient Forge snowballing, and Royal Guard / King Escape threat-map evasion → **Phase 4:** Post-combat double recruitment → **Phase 5:** Machiavellian realpolitik truce diplomacy).

### Boss Trials & Near-Fullscreen Nomad Horde Blitz Defense (Timing-Then-Mash)
- **Boss Trials** (`titan` on Mount Olympus → *Wrath of Zeus*; `kraken` in Whirlpool → *Poseidon's Tempest*; `hades` in Cave → single-use `4×4` *Stygian Drain*):
  - Phase 1 runs a rapid-mash barrage burst, followed by Phase 2 where the target zone stays locked at **21% width** across all 5 strikes while needle speed ramps across stages (`0.95 → 1.18 → 1.42 → 1.68 → 2.05`). Missing deals `0` boss damage and `18` shield damage to your unit.
- **Nomad Horde Blitz Raids** (every 4–7 turns):
  - Plays the overworld rider sweep animation once, then immediately opens the **near-fullscreen** shield-parry defense modal (`85%` max damage mitigation via `ENGINE.resolveHordeDefense`) before bot turns execute. Every living human player with active Overworld land units is guaranteed at least one `pendingDefense` target so all humans defend individually (and concurrently in online rooms via `POST /api/rooms/:code/horde-defense` with non-interrupting SSE sync).

### Teams & Diplomatic Truces (`DATA.TEAMS`, `#diplomacy-modal`, `#hud-truce`)
- **Teams (`1`, `2`, `3`):** Assigned per commander in `#setup-modal`. `ENGINE.areAllies(state, a, b)` enforces no friendly fire, no allied settlement captures, Medic healing across teammates, shared Fog of War & Stratego visibility, and shared Team Victory (`state.winningTeamId`).
- **Diplomatic Truces, HUD Countdown & Strategic Map Peek:** Humans can offer a 5-turn truce anytime via the **Empires** tab (`ENGINE.offerTruce`, `respondTruceProposal`, `respondTruceRenewal`). Active truces display an always-visible **`#hud-truce` countdown pill** in the top HUD, block attacks/sabotage/captures (`ENGINE.cannotAttackEachOther`), and grant **+15% Trade Gold** to both factions in `computePlayerIncome`. Incoming offers and final-turn (`turnsRemaining === 1`) renewals open in a non-blocking bottom-left `#diplomacy-modal` featuring a **`🗺️ Peek Map`** toggle and side-by-side Empire Comparison metrics (units, HP, King status, settlements, gold). Declined bot offers enforce a **5-turn cooldown** (`state.truceBotCooldowns`).

### Overworld Objectives & Random Events
- **Neutral Sites**: Capitals (`+3g/t`, deploy site), Villages (`+3g/t`, deploy site), Ancient Forges (`+2g/t`, `+1 ATK` on enlist), Watchtowers (`+2g/t`, 4-tile vision), Gold Bounties (`+3–6g`), Native Peoples Camps (convert to unit), and **D6 Mountain Gold Caves** (1–6 locked-in turns, D6 Gold/turn, 15% `+5g` bonus on 2+ turns; Kings & Generals barred).
- **Wild D20 Encounters**: Darklands (25% Shadow Cloak), Forests (10% Evil Sprite), Mountains (10% Demon Eagle) — roll `3+` on D20 (`Nat 20` heals + bonus gold).
- **Supernatural Boons & Wild Mishaps** (every 2–3 turns; negative events never repeat per player except `got_drunk`, 2 negatives guarantee a positive next; all underground cave units are immune until emerging):
  - Boons: Excalibur, Alien Tech, Phoenix Feather, Starfall Meteor, Chrono-Portal, Fairy Charm.
  - Mishaps: Pooped Your Pants (visit Village/Capital to battle again), Famine (`-1 SPD` for 3 turns, protected first 3 turns), Unit Rebellion — AWOL in Hawaii, Plague (`-10 HP`, protected first 3 turns), Platoon Got Drunk (lose turn, `3×` event weight).

---

## 7. Event Artwork Status (`public/assets/events/`)

All **40 / 40** event and outcome paintings are `1344×756` `16:9` JPEGs present in `public/assets/events/` and wired in `public/ui/app.js` (prompts in `scripts/generate-remaining-30-art.mjs`):
- **Pre-Ledger Outcome (2 — Universal):** `victory_banner.jpg` *(people-free royal treasure hoard)*, `defeat_banner.jpg`
- **Milestones, Disasters & Raids (11 — Universal):** `capital_capture.jpg`, `village_captured.jpg`, `king_jailed.jpg`, `king_transferred.jpg`, `king_rescued.jpg`, `general_dead.jpg`, `starfall_meteor.jpg`, `chrono_portal.jpg`, `plague.jpg`, `famine.jpg`, `horde_raid.jpg`
- **Mythic Relics (3 — Universal):** `alien_tech.jpg`, `phoenix_feather.jpg`, `fae_relic.jpg`
- **Faction-Bespoke (24 — All 6 Factions):** `excalibur_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `pooped_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `rebellion_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `drunk_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`

---

## 8. Technical Architecture & File Map

```
realms-of-command/
├── public/
│   ├── index.html          # Main UI, setup screen, HUD, overhead map bar, diplomacy & modals
│   ├── realms-of-command-field-guide-v5.html # Interactive Field Guide (opens in new tab)
│   ├── styles.css          # War Council UI, enlarged modals, 3-step enlist, Option C2 general, cave HUD
│   ├── engine/
│   │   ├── data.js         # Factions, alt palettes, teams, classes, terrains, general powers, decrees, events
│   │   ├── mapGen.js       # Seeded 8×8 chunk gen, mountain ranges, procedural 31×19 Crystal Aquifer caves
│   │   ├── gameEngine.js   # Deterministic state, teams, truces, combat, HP scaling, fog, caves, trials, horde
│   │   └── ai.js           # Easy / Medium / Hard / SUPER BOT AI + allied team coordination & realpolitik diplomacy
│   ├── ui/
│   │   ├── renderer.js     # 2:1 isometric HTML5 Canvas renderer & 3D unit sprites
│   │   ├── audio.js        # Web Audio SFX & orchestral track player
│   │   ├── network.js      # Room-code REST + SSE client (serialized push queue + atomic horde-defense sync)
│   │   └── app.js          # Main controller, modals, modular painted cave renderer, time-lapse, minigames
│   └── assets/             # splash-bg.jpg, factions/, encounters/, events/, caves/tiles/, audio/
├── server/
│   └── server.js           # Zero-dep Node HTTP/SSE multiplayer + atomic /horde-defense + static server
├── tests/
│   └── engine.test.js      # 50 deterministic engine & AI unit tests
├── scripts/
│   └── generate-remaining-30-art.mjs
└── _context/               # Reference mockups & prior artifacts (NEVER bundle into live app)
```
