# Realms of Command

A turn-based tactical strategy game blending **Polytopia**, **Stratego**, **Chess**, and **Minecraft-style expanding procedural chunks**. Built for PC, Mac, and Tablet browsers.

## Features
- **1–6 Players, Instant Online Rooms & 🔥 SUPER BOT AI** (Human or AI Bots: `Easy`, `Med`, `Hard`, and `🔥 SUPER BOT`) — Every launched campaign automatically creates a shareable Room Code & URL (`?room=CODE`, persisted on refresh and automatically cleared back to `/` when returning to the main menu to set up a new game) whenever the server is connected. Supports Solo vs. Bots, hybrid Pass-and-Play (host controls unclaimed human seats until a friend drops in), **active seat locking**, **auto-claim**, **drop-in Bot takeover**, monotonic state-version + serialized push sync, and live online player count.
- **Teams, Allied Bot Coordination & Distinct Mirror-Match Palettes**: Assign commanders to `Solo (FFA)`, `Team 1` 🔵, `Team 2` 🔴, or `Team 3` 🟡 in the War Council. Teammates share Fog of War and Stratego visibility, cannot attack/sabotage each other or steal each other's settlements, can heal each other with Medics, and share Team Victory. Allied bots **never occupy teammate Capitals or Frontier Villages** (keeping allied enlist rings open unless defending), avoid crowding, execute pincer flanking maneuvers, screen vulnerable/wounded teammates, and retreat into waiting allied ambushes. Duplicate factions (even on the same team) receive distinct high-contrast player palettes (`PLAYER_ALT_PALETTES`).
- **🔥 SUPER BOT Grandmaster AI**: Plays 100% fairly without cheating fog, using 5-phase military sequencing (Breakpoint Medics → Shadow Sabotage → Siege/Ranged zero-counter softening → General/Melee kills), joint `(Move, Attack)` exact combat simulation, HP-ratio threshold manipulation, 7-tile General Move + Thunderbolt combos, Siege Catapult bow-nerf bypass, class-matched Officers, forward deployment + post-combat recruitment, Guardian Giant frontline reassignment, Royal Guard/Escape AI, and Machiavellian realpolitik diplomacy.
- **Diplomatic Truces, HUD Countdown & Strategic Map Peek**: Humans can offer a 5-turn truce to any rival anytime from the **Empires** tab. Incoming offers & final-turn renewals open in a non-blocking bottom-left `#diplomacy-modal` with a **`🗺️ Peek Map`** toggle and **side-by-side Empire Comparison** (units, total HP, King status, settlements, gold) so you can evaluate the overworld before deciding. Active truces show an always-visible **`#hud-truce` countdown pill** in the top HUD (e.g., `🕊️ Truce (3t left)`), block attacks/sabotage/captures, grant **+15% Trade Gold** to both factions, display a **Gold** ring + `🕊️` on the map, and can be mutually renewed on the final turn (declined bot offers have a **5-turn cooldown**).
- **Streamlined Single-Row Top HUD, Win Conditions & Field Guide (`realms-of-command-field-guide-v5.html`)**: Compact auto-fit top HUD pills (with map-size pill removed and shortened `🟢 CODE · N` room pill) keep the command bar on a single clean row even when zoomed up. Click **🏆 Win Conditions** anytime for active Victory Decree rules and live progress. The Field Guide opens in a new browser tab from the Title Screen (`📖 Field Guide`), War Council header (`📖 Guide`), and top HUD (`📖 Guide`).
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
  - **Auto-Opening Craft Supreme General (`#general-modal`)**: Unlocks after 3 enlisted platoons (`10g`). Whenever `canCraftGeneral === true` on a human player's turn (waiting during bot turns, waiting until after any turn-start cave retries/replays finish, or triggering immediately mid-turn once `#enlist-modal` and cutscenes close), the **Craft Supreme General** modal opens automatically (won't re-open on the same turn if cancelled). Features an animated General showcase, live 6-axis SVG stat radar comparing Vanguard vs. General vs. Army Aura, and faction-specific Command Powers.
- **On-Map Overhead Unit Actions**: Clicking a friendly unit displays circular action icons directly above its head on the map (hidden unless that unit is selected).
- **Stratego Hidden Banners & Clandestine Ops**: Enemies appear as `?` banners until unmasked by adjacency, combat, **Spy Recon**, or active reveal powers. Use **Sabotage** and **Ambush** from Forests/Darklands/Fog.
- **Combat Balance, Health-Ratio Scaling & Recovery**:
  - **Health-Ratio Attack Scaling**: Unit attack power scales dynamically by remaining HP (`75–100%` → **100%**, `50–74%` → **75%**, `20–49%` → **60%**, `1–19%` → **30%**, shown live in the Unit Inspector).
  - **Ranged Bow Tuning**: Standard ranged bow attacks deal **20% less damage (`0.8×`)** (does not affect Siege Catapults or Supreme Generals).
  - **Unit Recovery & Economy**: Spending a turn to heal restores **50% of max HP** and clears Sabotage. Capitals and Frontier Villages each produce **`+3g/turn`** (with a live income breakdown tooltip in the top HUD), and reclaiming a rival-held original capital properly announces the reclaim rather than *"YOUR CAPITAL HAS FALLEN!"*.
  - **Supreme General & Medic Tuning**: Supreme Generals have **+75% HP (`49 HP`)**; Medics & Supply are tuned to **8 HP** (halved from 15 HP) so support positioning matters.
- **Mountain Cave — Crystal Aquifer Labyrinth (Tileset v2), Sword Combat & Near-Fullscreen Avalanche Pass**:
  - **Human Cave Passage Criteria (`ENGINE.shouldUseCaveClimb`):**
    - **Solo Human (1 active human):** Your **1st completed cave passage** launches the full `31×19` **Cave Maze** (Hades optional); from your **2nd cave passage onward** (across any mountain range, regardless of whether Hades was fought or defeated), every passage launches the fast near-fullscreen **Avalanche Pass** 5-lane hill climb.
    - **Multiple Humans (2+ active humans):** **All** cave passages use **Avalanche Pass** (no Cave Maze) to keep multiplayer turns brisk—automatically updating mid-campaign anytime a 2nd human joins an online room and takes over a bot (including any queued cave retry).
  - **Bots:** Always emerge onto the Overworld after cave transit so bot units are never hiding underground and remain attackable on human turns (bot transits never consume the solo human's 1st Cave Maze).
  - **Modular Painted-Tile `31×19` Procedural Labyrinth (`public/assets/caves/tiles/` v2):** 18 bespoke seamless `256×256` painted tiles with `wall_corner_sw`/`wall_corner_se` auto-tiling, recessed water shoreline lips, and true alpha-transparent glowing cyan & amber crystals. Explored via a zoomed scrolling Crystal Aquifer cavern with 13° backward tilt (`rotateX(13deg)`), **100% grid-locked** basalt flagstones, 5–6 larger vaulted halls (`5×4`, `5×3`, `4×4`, `3×4`), varied non-middle `EXIT A` / `EXIT B` placements, 4 rewarded dead-end `+5g` treasure chests (including flooded stepping-stone alcoves), 1 optional mossy boulder + cyan rune (`+4g`), pitch-black LOS torchlight fog (zero enemy leaks), an unclipped fixed bottom-left `#cd-minimap`, and a hidden **Hades Sanctum** tucked into the deepest dead-end alcove behind cyan crystals *(Kings barred)*.
  - **Disguised 1.5s Cracking False Floors & Next-Turn Cave Retry:** Non-isolating breakaway floor tiles look **100% identical** to normal flagstones until stepped on, then tremble and cross-fade painted `cracked_floor.png` fissures over **1.5 seconds** before collapsing. Falling into a collapsed floor, dropping to `0 HP` (including vs. Hades), or clicking **🔄 Reset (Retry Next Turn)** keeps the unit alive at the entrance with entry HP restored, ends that unit's turn, and launches you **straight back into the cave as the first action of your next turn**. All underground cave units (Gold Cave, active Mountain Cave, pending retry, or emerging) are **100% immune** to both negative and positive Overworld effects (`got_drunk`, Plague, Famine, Pooped Pants, positive relics, volcanoes, wild encounters, and horde raids) until they emerge.
  - **Spacebar Sword Attacks & Doubled Bats:** Press **Spacebar** (or click **⚔️ Attack [Space]**) to unleash a flashy animated crescent sword swipe & blade sprite — **1 hit kills patrolling bats** (doubled to **10 per cavern**), and **2 hits kill leaping magma blobs** (with wounded HP pips). `E` / `Enter` remain Interact & Exit Cave.
  - **Near-Fullscreen Avalanche Pass (Boulder Dodge):** Launches in a near-fullscreen Crystal Aquifer arena (`96vw × 94vh`) using the v2 tileset—**5 wide scrolling wet basalt lanes**, world-locked turquoise aquifer rapids & cliff walls, alpha-transparent crystals & torches, 3D-shaded faceted boulders, lane warning beams, a sunlit emerald summit archway, and your unit's **real 3D faction soldier sprite** climbing to the `300m` summit (`WASD`/Arrows, `+2g` Gold Nuggets, `0 HP` lost if knocked back). Also testable directly in the **War Lab** (`T` + `E`).
- **Timing-Then-Mash Trials & Near-Fullscreen Nomad Horde Raids**: Mount Olympus **Titan**, Abyssal Whirlpool **Kraken**, Underworld **Hades**, and **Nomad Horde Blitz Raids** pair timing strikes with rapid-mash bursts; Boss Trials keep the target zone locked at `21%` width across all 5 strikes while escalating needle speed (`0.95 → 2.05`). Nomad Horde overworld animations play once and launch the **near-fullscreen** shield-parry defense immediately before bot turns; in multi-human matches, every living human defends individually (and simultaneously in online rooms via `POST /api/rooms/:code/horde-defense`).
- **Guardian Giants, Widened Gold Caves & Supernatural Events**: Autonomous Guardian Giants spawn every 10 victories, D6 Mountain Gold Caves offer locked-in 1–6 turn mining in a widened 2-column modal (`min(94vw, 960px)` with pinned footer so buttons never clip when zoomed), D20 Wild Encounters trigger in rough terrain, and enlarged cinematic popups present relics and wild mishaps.
- **4× Overworld Campaign Time-Lapse, Outcome Cutscene & Royal Ledger (Option A)**:
  - **Campaign Time-Lapse Replay**: At match end (before the Royal Ledger), plays a 4× fog-free turn-snapshot replay directly on the live Overworld canvas with capture/unit-fall VFX flashes and smooth smart camera panning on large/expanding maps.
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
