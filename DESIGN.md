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
| **Medics / Supply** | 11g | 15 | 2 | 4 | 3 | 3 | 1 | 1 | Heals adjacent friendly platoons (+6 HP) and clears Sabotage. |
| **Verdant Wayfarers** *(Druids Only)* | 14g | 14 | 4 | 1 | 4 | 4 | 3 | 2 | Long-range expedition unit that self-heals +2 HP every turn. |
| **Supreme General** | 10g | 49 | 9 | 6 | 4 | 4 | 1 | 2 | Unlocked after 3 enlisted platoons; 2-turn respawn cooldown if slain. |
| **Royal King** | — | 22 | 4 | 6 | 2 | 3 | 1 | 1 | Chess King present from Turn 1; captured into enemy Capital Jail (`+20g`). |
| **Guardian Giant** | Auto | 48 | 19 | 7 | 3 | 3 | 1 | 0 | Auto-summoned every **10 victories**; patrols assigned Capital/Village autonomously. |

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
- **Step 3 — Confirm, Batch & Deploy**: Left column shows the finalized unit with aura & embers; right column shows final combined stats, **`1×` / `2×` / `3×` batch quantity buttons** (enabled based on treasury gold and available land tiles), Platoon Name (`🎲`), Deploy Location, treasury summary, and **Confirm & Enlist**.
- **Radial Settlement Deployment**: Units always remain anchored to the chosen Capital or Village (`findClosestSpawnTilesAround` / `getBatchSpawnTiles` in `public/engine/gameEngine.js`) and expand outward ring-by-ring by closest Euclidean distance as surrounding tiles fill.
- **Map & HUD Entry Points**: Players start with `8g` (`minCost = 9g`); `canPlayerEnlistAny` gates both the top HUD `#btn-enlist` and Inspector `#act-tile-enlist` buttons with explanatory tooltips. Clicking an empty owned Capital/Village (including its raised roof hit-box) opens `#enlist-modal` (or shows a toast if gold/tiles are insufficient); clicking an occupied owned settlement selects the unit on 1st click and opens `#enlist-modal` on 2nd click.
- **Repeat / Close Behavior**: After enlisting, if `player.gold >= minCost` and open spawn tiles exist, the modal loops back to **Step 1** with updated gold and a confirmation banner; otherwise it closes.

### Supreme General Promotion Notice (`#promote-general-notice`) & Creation Modal (`#general-modal`)
- **Automatic Promotion Notice (`#promote-general-notice`)**: Whenever a human player becomes eligible to commission a Supreme General (`ENGINE.canCraftGeneral() === true`, either at turn start or mid-turn, waiting until `#enlist-modal` and cutscenes are closed), a `960px` non-interactive banner with faction-specific artwork (`assets/factions/<faction>.jpg`) displays for `3.0s` (or until clicked), reminding them to commission via the top HUD or an owned Capital/Village.

- **Top Showcase**: Large animated General hero canvas (`#general-hero-canvas` using `drawGeneral3D` with power-matched aura & rising embers) on the left; faction pill, active power title, and **6-axis SVG Tactical Stat Radar** (`#general-radar-svg` comparing Vanguard vs. General vs. selected Army Aura) on the right.
- **Middle Commission Row**: General Name input (`🎲` randomizer) and Deploy Location selector.
- **Bottom Doctrine Cards**: 2-column grid (3-column `.is-six` for Greeks), each showing an emerald **Army-Wide Buff** tile and an amber **Signature Power** tile.

### Instant Online Rooms, Seat Locking & Drop-In (`server/server.js`, `public/ui/network.js`)
- **Auto-Room on Launch:** Clicking **Launch Campaign** automatically creates an online room whenever the server is connected, claims the host's seat with a per-tab `sessionStorage` `clientId`, and updates the browser URL (`history.replaceState`) to `?room=CODE` so refreshes reconnect automatically.
- **Seat Locking & Live SSE Presence:** `server/server.js` tracks `seats` and live SSE connections (`GET /api/rooms/:code/events?clientId=...`). `POST /api/rooms/:code/claim-seat` rejects attempts to claim a seat actively held by another connected `clientId` (`409 Conflict`).
- **Streamlined Joining (`#seat-modal`):** Automatically reclaims your seat on refresh or auto-claims if only 1 open human seat exists; otherwise lets joiners pick an open/offline human seat, **take over any Bot** mid-campaign (`takeOverBot: true`), or join as a Spectator. The HUD displays live online count (`🟢 Room: CODE · N Online`) and `⏳ Waiting...` on remote turns.
### Overworld Overhead Unit Actions, Diplomatic Visuals & Field Guide (`#unit-map-actions`)
- **Field Guide (`realms-of-command-field-guide-v5.html`)**: Opened in a new browser tab from the Title Screen (`#btn-splash-guide`), War Council header (`#btn-setup-guide`), and in-game top HUD (`#btn-rules`).
- **Distinct Mirror-Match Palettes & Diplomatic Indicators**: Duplicate factions (including same-team mirror matches) receive distinct high-contrast palettes from `DATA.PLAYER_ALT_PALETTES` via `ENGINE.getPlayerFactionTheme(state, player)` across unit sprites, shields, headgear, territory borders, and UI swatches. On the overworld, units display diplomatic ground rings and HP bar outlines (**Emerald** = Friendly/Allied, **Gold** + `🕊️` = Diplomatic Truce, **Crimson** = Enemy), plus compact `T1`/`T2`/`T3` team badges.
- Clicking a controllable unit floats a compact circular icon toolbar **directly above that unit's head** on the map (hidden whenever no unit is selected or during cutscenes/pass-curtain/spectator mode):
  - `☀️` Surface from Underworld, `⛺` Recover 50% Max HP, `🛡️` Enlist at Base, `👑` Craft General at Base, `⛏️` Enter Gold Cave, `🕵️` Spy Recon, `💣` Sabotage, `➕` Heal Ally, Trial Powers (`⚡`/`🔱`), `💀` Stygian Drain `4×4`, General Active God/Faction Powers, and `🗿` Guardian Giant Reassign site popover.
- The sidebar Inspector displays unit stats, HP, buffs/debuffs, and terrain info without duplicating unit power buttons.

### Enlarged Popup Modals, Pre-Ledger Outcome Cutscene & Royal Ledger (`public/styles.css`)
All modals and `16:9` event artwork frames are scaled up to occupy generous screen space (`max-height: 94vh`, `640px–1120px` cards, `560px–660px` `.popup-art-frame` / `.sup-art-frame`). All cutscene scene containers (`.sup-scene`, `.cc-scene`, `.kc-scene`, `.gd-scene`) use `height: auto !important`, and cutscene modals (`#capital-cutscene-modal`, `#king-cutscene-modal`, `#general-death-modal`, `#supernatural-modal`, `#outcome-cutscene-modal`) are click-to-continue with a 250ms backdrop-click guard.
- **Pre-Ledger Outcome Cutscene (`#outcome-cutscene-modal`)**: Displays generic non-faction Victory (`assets/events/victory_banner.jpg`, universal people-free royal treasure hoard) or Defeat (`assets/events/defeat_banner.jpg`) art before opening the Royal Ledger.
- **Option A Royal Ledger & Scorecard (`#victory-modal`)**: Sortable War-Council table comparing all commanders across Score, Enlisted (+ General), Kills, Tiles Moved, Kings Captured, Capitals/Villages Captured, Gold Earned, Mythic Relics Claimed, and Guardian Giants Summoned, paired with `★` leader highlights and a 4-card *War Council Honours* strip.

---

## 6. Victory Decrees, Economy, Caves, Bosses & Events

### Victory Decrees *(Setup Order)*
1. **Regicide** *(Default)* — Capture every rival Royal King (`+20g` bounty per capture, locked in capturer's Capital Jail; transferred if a 3rd empire captures that Capital; rescued if own empire recaptures that Capital).
2. **Capture the Flag / Capital** — Capture all enemy Capitals.
3. **Conquest** — Eliminate every rival unit on the board.
4. **Empire Score (25 Turns)** — Highest empire score at Turn 25.

### Mountain Cave Progression, Dungeon Crawler & Avalanche Pass
- Every mountain range features 2 opposing Cave Entrances linked to a per-cave `15×11` **3/4 perspective Dungeon Crawler** (`drawCaveDungeonCanvas` & `caveScreenToGrid` in `public/ui/app.js`) and an **Avalanche Pass (Boulder Dodge)** hill-climb (`openBoulderDodge` in `public/ui/app.js` + `abortCavePassage` in `public/engine/gameEngine.js`).
- **Bot Pass-Through**: Bots entering a cave transit behind the scenes in 1 turn and emerge on an adjacent tile on the far side next turn (leaving the cave entrance open) without modifying `hadesDefeated`, `gatesSolved`, or human cave states.
- **Per-Cave Crawler -> Boulder Dodge Unlock**: Humans enter the **Cave Crawler** and face **Hades** until **both** `uw.dungeon.hadesDefeated` and `uw.dungeon.gatesSolved` are true for that specific cave. Once unlocked for that cave, all subsequent human entries to that cave (including other human players) launch **Boulder Dodge** (cave-collapse intro, `WASD` + Arrow key controls with `keyup`/`blur` reset, `+2g` Gold Nuggets, `⚡ FAST` boulders, and summit exit ascent). Reaching the 300m summit awards gold and queues far-side emergence on an adjacent tile next turn; losing all hearts returns the unit to an adjacent tile outside the entrance with **0 HP lost**. Both encounters can also be launched directly from the **War Lab** (`T` + `E`).
- **Crawler Mechanics**: Push boulders onto the **Cyan Plate** to open the mandatory **Main Gate**, and onto the **Stygian Plate** to open the **2nd Gate** guarding the Obsidian Stele (**Hades** battle). *Cave vault gold has been removed from the puzzle cavern; Kings cannot enter.*

### Boss Trials & Nomad Horde Blitz Defense (Timing-Then-Mash)
- **Boss Trials** (`titan` on Mount Olympus → *Wrath of Zeus*; `kraken` in Whirlpool → *Poseidon's Tempest*; `hades` in Cave → single-use `4×4` *Stygian Drain*):
  - Phase 1 runs a rapid-mash barrage burst, followed by Phase 2 where the target zone stays locked at **21% width** across all 5 strikes while needle speed ramps across stages (`0.95 → 1.18 → 1.42 → 1.68 → 2.05`). Missing deals `0` boss damage and `18` shield damage to your unit.
- **Nomad Horde Blitz Raids** (every 4–7 turns):
  - Uses the **Timing-Then-Mash / 14-Wave Charge Parry** mechanic (`85%` max damage mitigation via `ENGINE.resolveHordeDefense`). Every living human player with active land units is guaranteed at least one `pendingDefense` target so all humans defend and take damage individually. In online rooms, players defend concurrently via `POST /api/rooms/:code/horde-defense` (`OnlineClient.submitHordeDefense`) with non-interrupting SSE sync (`_deferredOnlineState`).

### Teams & Diplomatic Truces (`DATA.TEAMS`, `#diplomacy-modal`)
- **Teams (`1`, `2`, `3`):** Assigned per commander in `#setup-modal`. `ENGINE.areAllies(state, a, b)` enforces no friendly fire, no allied settlement captures, Medic healing across teammates, shared Fog of War & Stratego visibility, and shared Team Victory (`state.winningTeamId`).
- **Diplomatic Truces & Trade Pacts:** Humans can offer a 5-turn truce anytime via the **Empires** tab (`ENGINE.offerTruce`, `respondTruceProposal`, `respondTruceRenewal`). Active truces block attacks/sabotage/captures (`ENGINE.cannotAttackEachOther`), grant **+15% Trade Gold** to both factions in `computePlayerIncome`, and trigger `#diplomacy-modal` on incoming proposals and final-turn (`turnsRemaining === 1`) mutual renewals. Declined bot offers enforce a **5-turn cooldown** (`state.truceBotCooldowns`).

### Overworld Objectives & Random Events
- **Neutral Sites**: Villages (`+3g/t`, deploy site), Ancient Forges (`+2g/t`, `+1 ATK` on enlist), Watchtowers (`+2g/t`, 4-tile vision), Gold Bounties (`+3–6g`), Native Peoples Camps (convert to unit), and **D6 Mountain Gold Caves** (1–6 locked-in turns, D6 Gold/turn, 15% `+5g` bonus on 2+ turns; Kings & Generals barred).
- **Wild D20 Encounters**: Darklands (25% Shadow Cloak), Forests (10% Evil Sprite), Mountains (10% Demon Eagle) — roll `3+` on D20 (`Nat 20` heals + bonus gold).
- **Supernatural Boons & Wild Mishaps** (every 2–3 turns; negative events never repeat per player, 2 negatives guarantee a positive next):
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
│   │   ├── mapGen.js       # Seeded 8×8 chunk gen, mountain ranges, 15×11 cave dungeon templates
│   │   ├── gameEngine.js   # Deterministic state, teams, truces, combat, fog, caves, trials, horde, win conditions
│   │   └── ai.js           # Easy / Medium / Hard tactical AI bots + truce diplomacy
│   ├── ui/
│   │   ├── renderer.js     # 2:1 isometric HTML5 Canvas renderer & 3D unit sprites
│   │   ├── audio.js        # Web Audio SFX & orchestral track player
│   │   ├── network.js      # Room-code REST + SSE client (incl. atomic horde-defense sync)
│   │   └── app.js          # Main controller, modals, cave Option B renderer, timing-mash minigames
│   └── assets/             # splash-bg.jpg, factions/, encounters/, events/, audio/
├── server/
│   └── server.js           # Zero-dep Node HTTP/SSE multiplayer + atomic /horde-defense + static server
├── tests/
│   └── engine.test.js      # 50 deterministic engine & AI unit tests
├── scripts/
│   └── generate-remaining-30-art.mjs
└── _context/               # Reference mockups & prior artifacts (NEVER bundle into live app)
```
