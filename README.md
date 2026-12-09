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
  - **Craft Supreme General (`#general-modal`)**: Unlocks after 3 enlisted platoons (`10g`). Features an animated General showcase, live 6-axis SVG stat radar comparing Vanguard vs. General vs. Army Aura, and faction-specific Command Powers.
- **On-Map Overhead Unit Actions**: Clicking a friendly unit displays circular action icons directly above its head on the map (hidden unless that unit is selected).
- **Stratego Hidden Banners & Clandestine Ops**: Enemies appear as `?` banners until unmasked by adjacency, combat, **Spy Recon**, or active reveal powers. Use **Sabotage** and **Ambush** from Forests/Darklands/Fog.
- **Mountain Cave Dungeon Crawler (3/4 Perspective Stage)**: Real-time `15×11` perspective puzzle cavern (`WASD` / Arrows / Click) with jumping magma blobs, crumbling floors, bats, permadeath, a Cyan Plate unlocking the Main Gate, and a Stygian Plate unlocking the 2nd Gate to battle **Hades** *(Kings barred; cave vault gold removed)*.
- **Timing-Then-Mash Trials & Nomad Horde Raids**: Mount Olympus **Titan**, Abyssal Whirlpool **Kraken**, Underworld **Hades**, and **Nomad Horde Blitz Raids** use a thin center timing zone followed by short rapid-mash bursts.
- **Guardian Giants, Gold Caves & Supernatural Events**: Autonomous Guardian Giants spawn every 10 victories, D6 Mountain Gold Caves offer locked-in 1–6 turn mining, D20 Wild Encounters trigger in rough terrain, and enlarged cinematic popups present relics and wild mishaps.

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
