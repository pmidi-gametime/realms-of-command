# Realms of Command

A turn-based tactical strategy game blending **Polytopia**, **Stratego**, **Chess**, and **Minecraft-style expanding procedural chunks**. Built for PC, Mac, and Tablet browsers.

## Features
- **1–6 Players & Instant Online Rooms** (Human or AI Bots) — Every launched campaign automatically creates a shareable Room Code & URL (`?room=CODE`, persisted in the address bar on refresh) whenever the server is connected. Supports Solo vs. Bots, hybrid Pass-and-Play (host controls unclaimed human seats until a friend drops in), **active seat locking** (joining players cannot hijack an active human), **auto-claim** when 1 open seat exists, **drop-in Bot takeover**, and live online player count.
- **Teams & Distinct Mirror-Match Palettes**: Assign commanders to `Solo (FFA)`, `Team 1` 🔵, `Team 2` 🔴, or `Team 3` 🟡 in the War Council. Teammates share Fog of War and Stratego visibility, cannot attack/sabotage each other or steal each other's settlements, can heal each other with Medics, and share Team Victory. Duplicate factions (even on the same team) automatically receive distinct high-contrast player color palettes (`PLAYER_ALT_PALETTES`) across troops, shields, banners, and territories.
- **Diplomatic Truces & Trade Pacts**: Humans can offer a 5-turn truce to any rival anytime from the **Empires** tab (`#diplomacy-modal` for incoming offers & final-turn renewals). Bots may also propose truces (with a **5-turn cooldown** if declined). Active truces block attacks, sabotage, and settlement captures, grant **+15% Trade Gold** to both factions, show a **Gold** ring + `🕊️` on the map, and can be mutually renewed on the final turn for 5 more turns.
- **Field Guide (`realms-of-command-field-guide-v5.html`)**: Opens in a new browser tab from the Title Screen (`📖 Field Guide`), War Council header (`📖 Guide`), and in-game top HUD (`📖 Guide`).
- **6 Factions**: Denmark (Vikings), Romans, Greeks, Saxons, Druids (with exclusive Verdant Wayfarers), and Puebloans — each with distinct base stat modifiers, terrain masteries, and bespoke **Supreme General Powers**.
- **7 Overworld Terrains + Underworld**: Plains, Forests, Mountains, Swamp, Darklands (always 1-tile fog), Ocean (Ships for transport, no water combat), Volcanoes (1/30 eruption chance each round), and Mountain Cave Underworlds.
- **Map & Setup Modes**: Expanding Frontier (`8×8` seeded procedural chunks generated on demand), Bounded maps (Small, Medium, Large), Archipelago island chains, and **Battle Setup** (custom Capital placement with Fog or No-Fog toggle).
- **Victory Decrees** *(ordered in setup)*:
  1. **Regicide** *(default)* — Capture every rival Royal King (jailed in your Capital; rescued if your Capital is captured; transferred on 3rd-party conquest).
  2. **Capture the Flag / Capital** — Hold every enemy Capital.
  3. **Conquest** — Eliminate every rival unit on the board.
  4. **Empire Score (25 Turns)** — Highest score at Turn 25.
- **3-Step Guided Enlist Wizard & Option C2 Supreme General Modal**:
  - **Enlist New Platoon (`#enlist-modal`)**: Step 1 choose unit class (`4×2`, or `3×3` for Druids) → Step 2 large hero preview + choose 1 of 6 free Special Officer bonuses → Step 3 confirm & deploy with **`1×` / `2×` / `3×` batch enlistment**. Spawned units remain anchored to the chosen Capital or Village and expand outward ring-by-ring by closest Euclidean distance as surrounding tiles fill (looping back to Step 1 if gold and open tiles remain). Top HUD and Inspector Enlist buttons automatically disable with a tooltip when treasury gold (`< 9g`, starting gold `8g`) or deployment tiles are insufficient. Clicking an empty owned Capital/Village (including its raised roof hit-box) opens Enlist directly (or shows a gold-needed toast); clicking an occupied owned settlement selects the unit on 1st click and opens Enlist on 2nd click.
  - **Craft Supreme General (`#general-modal`) & Promotion Notice (`#promote-general-notice`)**: Unlocks after 3 enlisted platoons (`10g`). As soon as a human player becomes eligible (at turn start or mid-turn, waiting until `#enlist-modal` and cutscenes are closed), a non-interactive `960px` **"👑 Promote a General!"** banner with faction-specific artwork appears for `3.0s` (or until clicked), guiding them to commission via the top HUD or an owned Capital/Village. The modal features an animated General showcase, live 6-axis SVG stat radar comparing Vanguard vs. General vs. Army Aura, and faction-specific Command Powers.
- **On-Map Overhead Unit Actions**: Clicking a friendly unit displays circular action icons directly above its head on the map (hidden unless that unit is selected).
- **Stratego Hidden Banners & Clandestine Ops**: Enemies appear as `?` banners until unmasked by adjacency, combat, **Spy Recon**, or active reveal powers. Use **Sabotage** and **Ambush** from Forests/Darklands/Fog.
- **Mountain Cave Progression, Crawler & Avalanche Pass (Boulder Dodge)**:
  - **Bots:** Pass through Mountain Caves behind the scenes in 1 turn and emerge on an adjacent tile on the far side next turn (never blocking the cave mouth) without affecting cave states or other games.
  - **Initial Human Runs & Hades Clear:** Humans play the real-time `15×11` **Cave Crawler** (`WASD` / Arrows / Click) with jumping magma blobs, crumbling floors, bats, permadeath, Cyan/Stygian pressure plates, and the **Hades** trial until **both** Hades is defeated and the main gate is solved for that specific cave *(Kings barred; cave vault gold removed)*.
  - **Boulder Dodge (Unlocked Cave):** Once a specific cave's Hades fight and main gate are cleared, subsequent human entries to that cave (including other human players) launch **Avalanche Pass**—a cave-collapse intro with `WASD` and Arrow key controls, faceted `+2g` Gold Nuggets, occasional `⚡ FAST` boulders, and a summit ascent. Reaching the 300m summit awards gold and queues far-side emergence on an adjacent tile next turn; running out of hearts returns the unit to an adjacent tile outside the entrance with **0 HP lost**. Also testable directly in the **War Lab** (`T` + `E`).
- **Timing-Then-Mash Trials & Simultaneous Nomad Horde Raids**: Mount Olympus **Titan**, Abyssal Whirlpool **Kraken**, Underworld **Hades**, and **Nomad Horde Blitz Raids** pair timing strikes with rapid-mash bursts; Boss Trials keep the target zone locked at `21%` width across all 5 strikes while escalating needle speed (`0.95 → 2.05`). In multi-human matches, every living human player defends their own units individually (and simultaneously in online rooms via `POST /api/rooms/:code/horde-defense`).
- **Guardian Giants, Gold Caves & Supernatural Events**: Autonomous Guardian Giants spawn every 10 victories, D6 Mountain Gold Caves offer locked-in 1–6 turn mining, D20 Wild Encounters trigger in rough terrain, and enlarged cinematic popups present relics and wild mishaps.
- **Pre-Ledger Outcome Cutscene & Royal Ledger Scorecard (Option A)**:
  - **Outcome Cutscene (`#outcome-cutscene-modal`)**: Generic pre-ledger **Victory** (`assets/events/victory_banner.jpg`, universal people-free royal treasure hoard) and **Defeat** (`assets/events/defeat_banner.jpg`) cinematic splash modal that waits for click-to-continue (`📜 View Royal Ledger ▶`, with a 250ms backdrop-click guard).
  - **Royal Ledger & Scorecard (`#victory-modal`)**: Sortable War-Council comparison table across all commanders/factions tracking **Score**, **Units Enlisted** (+ Supreme General status), **Units Killed**, **Tiles Moved**, **Kings Captured** (+ `⛓️ Jailed` badges), **Capitals & Villages Captured**, **Gold Earned**, **Mythic Relics Claimed**, and **Guardian Giants Summoned**, with `★` category-leader highlights, **War Council Honours** (*Warmaster*, *Pathfinder*, *Conqueror*, *Mythic Seeker*), and **Watch Bots Battle (No Fog)** spectator mode when eliminated.

---

## Event & Cutscene Artwork Status (40 / 40 Complete & Wired)
All 40 event and outcome paintings are `16:9` JPEGs (`1344×756`) in `public/assets/events/` (prompts in `scripts/generate-remaining-30-art.mjs`; visual checklist in `_context/popup-art-audit.html`):
- **Pre-Ledger Match Outcome (2 — Universal)**: `victory_banner.jpg` (people-free royal treasure hoard), `defeat_banner.jpg`.
- **Milestones, Disasters & Raids (11 — Universal)**: `capital_capture.jpg`, `village_captured.jpg`, `king_jailed.jpg`, `king_transferred.jpg`, `king_rescued.jpg`, `general_dead.jpg`, `starfall_meteor.jpg`, `chrono_portal.jpg`, `plague.jpg`, `famine.jpg`, `horde_raid.jpg`.
- **Mythic Relics (3 — Universal)**: `alien_tech.jpg`, `phoenix_feather.jpg`, `fae_relic.jpg`.
- **Faction-Bespoke (24 — All 6 Factions)**: `excalibur_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `pooped_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `rebellion_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`, `drunk_{denmark,romans,greeks,saxons,druids,puebloans}.jpg`.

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
