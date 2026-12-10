# Realms of Command

A turn-based tactical strategy game blending **Polytopia**, **Stratego**, **Chess**, and **Minecraft-style expanding procedural chunks**. Built for PC, Mac, and Tablet browsers.

## Features
- **1–6 Players** (Human or AI Bots) — Solo vs. Bots, Pass-and-Play (with privacy curtain), and Online Live & Async Room Codes (`?room=CODE`).
- **6 Factions**: Denmark (Vikings), Romans, Greeks, Saxons, Druids (with exclusive Verdant Wayfarers), and Puebloans — each with distinct base stat modifiers, terrain masteries, and bespoke **Supreme General Powers**.
- **7 Overworld Terrains + Underworld**: Plains, Forests, Mountains, Swamp, Darklands (always 1-tile fog), Ocean (Ships for transport, no water combat), Volcanoes (1/30 eruption chance each round), and Mountain Cave Underworlds.
- **Map & Setup Modes**: Expanding Frontier (`8×8` seeded procedural chunks generated on demand), Bounded maps (Small, Medium, Large), Archipelago island chains, and **Battle Setup** (custom Capital placement with Fog or No-Fog toggle).
- **Victory Decrees** *(ordered in setup)*:
  1. **Regicide** *(default)* — Capture every rival Royal King (jailed in your Capital; rescued if your Capital is captured; transferred on 3rd-party conquest).
  2. **Capture the Flag / Capital** — Hold every enemy Capital.
  3. **Conquest** — Eliminate every rival unit on the board.
  4. **Empire Score (25 Turns)** — Highest score at Turn 25.
- **3-Step Guided Enlist Wizard & Option C2 Supreme General Modal**:
  - **Enlist New Platoon (`#enlist-modal`)**: Step 1 choose unit class (`4×2`, or `3×3` for Druids) → Step 2 large hero preview + choose 1 of 6 free Special Officer bonuses → Step 3 confirm & deploy (loops back to Step 1 if you have enough gold and spawn space for another unit, otherwise closes).
  - **Craft Supreme General (`#general-modal`) & Promotion Notice (`#promote-general-notice`)**: Unlocks after 3 enlisted platoons (`10g`). As soon as a human player becomes eligible (at turn start or mid-turn), a non-interactive `960px` **"👑 Promote a General!"** banner with faction-specific artwork appears for `3.0s` (or until clicked), guiding them to commission via the top HUD or an owned Capital/Village. The modal features an animated General showcase, live 6-axis SVG stat radar comparing Vanguard vs. General vs. Army Aura, and faction-specific Command Powers.
- **On-Map Overhead Unit Actions**: Clicking a friendly unit displays circular action icons directly above its head on the map (hidden unless that unit is selected).
- **Stratego Hidden Banners & Clandestine Ops**: Enemies appear as `?` banners until unmasked by adjacency, combat, **Spy Recon**, or active reveal powers. Use **Sabotage** and **Ambush** from Forests/Darklands/Fog.
- **Mountain Cave Progression, Crawler & Avalanche Pass (Boulder Dodge)**:
  - **Bots:** Pass through Mountain Caves behind the scenes in 1 turn and emerge on an adjacent tile on the far side next turn (never blocking the cave mouth) without affecting cave states or other games.
  - **Initial Human Runs & Hades Clear:** Humans play the real-time `15×11` **Cave Crawler** (`WASD` / Arrows / Click) with jumping magma blobs, crumbling floors, bats, permadeath, Cyan/Stygian pressure plates, and the **Hades** trial until **both** Hades is defeated and the main gate is solved for that specific cave *(Kings barred; cave vault gold removed)*.
  - **Boulder Dodge (Unlocked Cave):** Once a specific cave's Hades fight and main gate are cleared, subsequent human entries to that cave (including other human players) launch **Avalanche Pass**—a cave-collapse intro with `WASD` and Arrow key controls, faceted `+2g` Gold Nuggets, occasional `⚡ FAST` boulders, and a summit ascent. Reaching the 300m summit awards gold and queues far-side emergence on an adjacent tile next turn; running out of hearts returns the unit to an adjacent tile outside the entrance with **0 HP lost**. Also testable directly in the **War Lab** (`T` + `E`).
- **Timing-Then-Mash Trials & Nomad Horde Raids**: Mount Olympus **Titan**, Abyssal Whirlpool **Kraken**, Underworld **Hades**, and **Nomad Horde Blitz Raids** pair timing strikes with rapid-mash bursts; Boss Trials keep the target zone locked at `21%` width across all 5 strikes while escalating needle speed (`0.95 → 2.05`).
- **Guardian Giants, Gold Caves & Supernatural Events**: Autonomous Guardian Giants spawn every 10 victories, D6 Mountain Gold Caves offer locked-in 1–6 turn mining, D20 Wild Encounters trigger in rough terrain, and enlarged cinematic popups present relics and wild mishaps.
- **Pre-Ledger Outcome Cutscene & Royal Ledger Scorecard (Option A)**:
  - **Outcome Cutscene (`#outcome-cutscene-modal`)**: Generic pre-ledger **Victory** (`assets/events/victory_banner.jpg`) and **Defeat** (`assets/events/defeat_banner.jpg`) cinematic splash modal that auto-advances after `4.2s` or opens immediately via `📜 View Royal Ledger ▶` (with `assets/splash-bg.jpg` composite fallback until generated).
  - **Royal Ledger & Scorecard (`#victory-modal`)**: Sortable War-Council comparison table across all commanders/factions tracking **Score**, **Units Enlisted** (+ Supreme General status), **Units Killed**, **Tiles Moved**, **Kings Captured** (+ `⛓️ Jailed` badges), **Capitals & Villages Captured**, **Gold Earned**, **Mythic Relics Claimed**, and **Guardian Giants Summoned**, with `★` category-leader highlights, **War Council Honours** (*Warmaster*, *Pathfinder*, *Conqueror*, *Mythic Seeker*), and **Watch Bots Battle (No Fog)** spectator mode when eliminated.

---

## Event & Cutscene Artwork Status (17 Remaining Needed)
All event/outcome paintings are `768px`-wide `16:9` JPEGs in `public/assets/events/` (prompts ready in `scripts/generate-remaining-30-art.mjs`; visual checklist in `_context/popup-art-audit.html`):
- **23 Already Present & Wired**: `excalibur_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `alien_tech.jpg`, `phoenix_feather.jpg`, `fae_relic.jpg`, `capital_capture.jpg`, `village_captured.jpg`, `king_jailed.jpg`, `king_transferred.jpg`, `starfall_meteor.jpg`, `chrono_portal.jpg`, `pooped_{denmark,romans}.jpg`, `rebellion_{denmark,romans,greeks,saxons,druids}.jpg`, and `drunk_denmark.jpg`.
- **17 Remaining Paintings to Generate** *(23 present + 17 remaining = 40 total)*:
  - **Pre-Ledger Match Outcome (2 — Generic / Non-Faction-Specific, already wired in `playOutcomeCutscene()` with `splash-bg.jpg` fallback)**:
    1. `victory_banner.jpg` — Generic Match Victory splash preceding the Royal Ledger.
    2. `defeat_banner.jpg` — Generic Match Defeat splash preceding the Royal Ledger.
  - **Milestones, Grim Disasters & Nomad Raids (5 — Universal)**:
    3. `king_rescued.jpg` — Wire in `playKingCutscene()` (`ev.type === 'rescued'`, replacing inline SVG).
    4. `general_dead.jpg` — Wire in `playGeneralDeathCutscene()` (replacing inline SVG).
    5. `plague.jpg` — Wire in `UNIVERSAL_EVENT_ART.plague` inside `renderSupernaturalArt()`.
    6. `famine.jpg` — Wire in `UNIVERSAL_EVENT_ART.famine` inside `renderSupernaturalArt()`.
    7. `horde_raid.jpg` — Wire in `openHordeRaidModal()` (replacing `'assets/splash-bg.jpg'`).
  - **Faction-Bespoke Funny Mishaps (10 — wire in `BESPOKE_EVENT_ART` inside `renderSupernaturalArt()`)**:
    8–11. `pooped_greeks.jpg`, `pooped_saxons.jpg`, `pooped_druids.jpg`, `pooped_puebloans.jpg` *(keys: `pooped_pants_<faction>`)*.
    12. `rebellion_puebloans.jpg` *(key: `unit_rebellion_puebloans`)*.
    13–17. `drunk_romans.jpg`, `drunk_greeks.jpg`, `drunk_saxons.jpg`, `drunk_druids.jpg`, `drunk_puebloans.jpg` *(keys: `got_drunk_<faction>`)*.

---

## Development Workflow & Rules
- **Always edit modular source files directly** in `public/` and `server/` (never generate standalone test HTML files).
- **Test locally using the real Node server** so you are testing the exact build Render serves:
  ```bash
  node server/server.js
  # or: npm start
  ```
  Then open `http://localhost:3000`.
- **Do not commit or push to `main`** until local testing on `localhost:3000` is complete and approved, as pushes to `main` trigger Render auto-deploy.
- Keep `_context/` out of the live app bundle (reference only).

## Run Tests
```bash
npm test
# runs: node --test tests/engine.test.js
```

## Live Hosting (Render)
Deployed as a **Render Web Service** (Free tier) with auto-deploy enabled on pushes to `main`:
- **Build Command:** `npm install` *(zero runtime dependencies)*
- **Start Command:** `node server/server.js`
- **Constraints:** `server/server.js` binds to `process.env.PORT` and exposes `/api/health`, `/api/rooms`, and SSE `/api/rooms/:code/events`. Note that the Render Free tier sleeps after 15 minutes of inactivity, which clears in-memory SSE subscriptions (room files reside under `data/rooms/`).

- **Batch Enlist & Radial Settlement Deployment**: Step 3 of the Enlist Platoon wizard (`#enlist-modal`) offers `1×`, `2×`, and `3×` batch recruitment options when treasury gold and open land tiles allow. Units always remain anchored to the player's chosen Capital or Village—never jumping to another settlement—and automatically expand outward ring-by-ring by closest Euclidean distance as surrounding tiles fill.
