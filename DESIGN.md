# Realms of Command — Game Design Document & Execution Plan

> **Genre:** Turn-Based Tactical Strategy (Polytopia × Stratego × Chess)  
> **Players:** 1–6 Players (Human & AI Bots)  
> **Platforms:** PC, Mac & Tablet (Responsive Web App)  
> **Modes:** Solo vs. Bots (Instant Public Link), Pass-and-Play, Online Live & Async via Room Code  

---

## 1. Core Vision & Pillar Blend

| Inspiration | What We Take From It |
|---|---|
| **Polytopia** | Colorful readable square-grid map, fog of war, HP bars, attack/defense/counter-attack combat, neutral objectives, and escalating empire growth. |
| **Stratego** | **Hidden Unit Identity**: enemy platoons appear only as a faction-colored mystery banner (`?`) until scouted by Infiltration, revealed by a power, approached up close, or engaged in battle. |
| **Chess** | Deliberate tactical positioning, high-stakes piece roles (Shieldwall vs. Siege vs. Outriders), and optional **Regicide** (hunt the enemy General). |
| **Minecraft** | **Expanding Frontier World**: the map is built from seamless seeded `8×8` terrain chunks. Pushing platoons into the fog at the edge of the known world generates brand-new lands, oceans, volcanoes, and neutral objectives on demand! |

---

## 2. The 6 Playable Factions

Every faction has distinct base stat modifiers and signature terrain or tactical traits:

| Faction | Archetype | Stat Modifiers | Signature Trait |
|---|---|---|---|
| **1. Denmark** *(Vikings)* | Heavy Raiders | **+2 Attack**, **-1 Speed**, **+1 Sight** | **Swamp Mastery**: moves through Swamps with no speed or defense penalty. |
| **2. Romans** *(Legions)* | Disciplined Phalanx | **+1 Sight**, **+1 Speed**, **+2 Defense**, **-1 Attack** | **Testudo Discipline**: elite battlefield defense & rapid marching. |
| **3. Greeks** *(Hellenic League)* | Blessed by Olympus | Balanced base stats | **Powers of the Gods**: Greek Officers & Generals choose a Patron God (Zeus, Athena, Ares, Hermes, Apollo, Poseidon) granting unique active or passive blessings. |
| **4. Saxons** *(Shadowborn)* | Clandestine Rangers | **+2 Infiltration**, **+1 Range**, **+1 Ranged Attack** | **Shadow Doctrine**: extended Spy radius, stronger Sabotage, and lethal Ambush strikes from Forests/Darklands/Fog. |
| **5. Druids** *(Verdant Circle)* | Wildland Scouts | **+1 Range**, **+1 Ranged Attack**, **-1 Defense** | **Swamp Mastery** + Exclusive **Verdant Wayfarers** platoon (long-range expedition force with high speed, long reach, and self-supplied regeneration, but low defense). |
| **6. Puebloans** *(Cliffwalkers)* | Mountain Guardians | **+2 Defense**, **+1 Speed**, **-1 Attack** | **Mountain Mastery**: traverses Mountains at full speed (1 move cost instead of 3) and gains extra fortification defense in Mountains. |

---

## 3. The 7 Terrains & World Rules

The map can be played in **Expanding Frontier Mode** (Minecraft-style infinite chunk expansion as units explore the edges) or **Bounded Mode** (Small `16×16`, Medium `24×24`, Large `32×32`).

| Terrain | Move Cost | Defense Bonus | Special Rules |
|---|---:|---:|---|
| **Plains** | `1` | `+0` | Open ground for fast advances and clear sightlines. |
| **Forests** | `2` | `+2` | Slows movement; boosts defense; grants **Ambush** bonus when striking from cover. |
| **Mountains** | `3` *(1 for Puebloans)* | `+2` *(+3 Puebloans)* | Harsh cold terrain slows everyone except Puebloans. |
| **Swamp** | `3` *(1 for Denmark & Druids)* | `-1` *(0 for Denmark/Druids)* | Mire bogs down troops unless they have Swamp Mastery. |
| **Darklands** | `1` | `+1` | **Always Fog** for all players — units can only see **1 tile ahead** in or into Darklands. Enables **Ambush** bonus! |
| **Ocean** | Impassable on foot (`1` by Ship) | `0` | Must build/embark a **Ship** (4 Gold) on a coastal tile to cross. **No water combat** — ships are pure transport and cannot attack or be attacked while at sea. |
| **Volcano** | Impassable | — | Every round, each Volcano has a **1 in 30 chance** to erupt, spewing molten lava onto all units within 2 tiles (heavy damage adjacent, moderate damage 2 tiles away). |

---

## 4. Platoon Classes, Special Officers & Generals

### Enlisting & Naming Platoons
- Each player starts with their **Capital (Flag)** and **1 customized starting Platoon** (named by the player, with their first Special Officer).
- Players enlist additional platoons at their Capital or captured Outposts using **Gold**.
- Every platoon can be given a custom name (e.g., *Iron Wolves*, *Athena's Vanguard*) or a fun generated callsign.

### Platoon Roster

| Class | Cost | HP | ATK | DEF | SPD | SIGHT | RNG | INFIL | Role |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Vanguard** | 6g | 18 | 6 | 4 | 3 | 3 | 1 | 1 | Reliable front-line melee fighters. |
| **Shieldwall** | 7g | 24 | 4 | 7 | 2 | 2 | 1 | 0 | Tough defensive wall; anchors capitals & passes. |
| **Marksmen** | 7g | 13 | 6 | 2 | 3 | 3 | 2 | 1 | Ranged archers who strike without taking melee counter-attacks. |
| **Outriders** | 7g | 15 | 5 | 3 | 5 | 4 | 1 | 2 | High-speed cavalry scouts ideal for expanding the frontier and capturing objectives. |
| **Shadow Corps** | 8g | 14 | 5 | 3 | 4 | 3 | 1 | 4 | Masters of **Spy**, **Ambush**, and **Sabotage**. |
| **Siege / Catapult** | 10g | 14 | 9 | 2 | 2 | 2 | 3 | 0 | Slow, heavy artillery; deals bonus damage against Capitals, Outposts, and Shieldwalls. |
| **Medics / Supply** | 7g | 15 | 2 | 4 | 3 | 3 | 1 | 1 | Heals adjacent friendly platoons (+6 HP) and clears Sabotage each turn. |
| **Verdant Wayfarers** *(Druids Only)* | 9g | 14 | 6 | 1 | 5 | 4 | 3 | 2 | Long-range expedition unit: travels far, strikes from afar, and self-heals +2 HP every turn! |

### Special Officers (Chosen at Platoon Creation)
When enlisting any platoon, the player chooses **1 Officer Specialization** to permanently boost that platoon:
- **Attack Officer** (+2 Attack)
- **Defense Officer** (+2 Defense)
- **Speed Officer** (+1 Speed)
- **Sight Officer** (+2 Sight)
- **Range Officer** (+1 Attack Range)
- **Infiltration Officer** (+2 Infiltration)

### Greek Patron Gods (Greeks Exclusive)
Instead of a standard stat bump, Greek Officers & Generals choose a **Patron God**:
- **Zeus** (*Thunderbolt*): Active ability (3-turn cooldown) — call down lightning on any visible enemy within 3 tiles for direct defense-piercing damage!
- **Athena** (*Aegis Aura*): Passive +2 Defense to this platoon and +1 Defense to adjacent friendly platoons.
- **Ares** (*Battle Rage*): Passive +2 Attack and +2 bonus damage when initiating combat.
- **Hermes** (*Winged Sandals*): +2 Speed and ignores Forest slowdown.
- **Apollo** (*Solar Flare*): +2 Sight and active ability (3-turn cooldown) revealing all hidden units & fog within 3 tiles (even peeking 2 tiles into Darklands!).
- **Poseidon** (*Tidecaller*): Free Ship embarkation and +2 Speed while sailing across Ocean tiles.

### Crafting the General
- Once a player has built **3 or more platoons** (counting their starting platoon), they unlock **Craft General** (10 Gold, 1 per empire).
- The player names their **General** and chooses a **Supreme Command Buff** (e.g., **+2 Attack**, **+2 Defense**, **+1 Speed**, **+1 Sight**, **+1 Range**, or **+2 Infiltration** — or a **Supreme God Blessing** for Greeks).
- While the General lives on the battlefield, **every friendly platoon on the map** receives that army-wide command bonus! The General deploys as an elite high-HP Command Platoon.

---

## 5. Stratego Hidden Info, Fog & Infiltration

1. **Fog of War**: Unexplored tiles are hidden under fog. Explored tiles out of sight show terrain memory only. **Darklands** always restrict vision to **1 tile ahead**.
2. **Mystery Banners (Stratego Rule)**: Enemy platoons within your sightline appear as a faction banner with a `?` icon until revealed. You see *someone* is there, not whether it's a Siege Catapult, Shadow Corps, or the enemy General!
3. **Unmasking Enemies**: Moving adjacent (1 tile away), engaging in combat, using **Spy**, or triggering **Apollo's Solar Flare** permanently reveals that platoon's class, name, officer, and stats to you.
4. **Clandestine Operations**:
   - **Spy (Recon)**: Unmask all hidden enemy platoons within `1 + Infiltration` tiles.
   - **Sabotage**: Debuff an enemy platoon within `1 + floor(Infiltration / 2)` tiles for 2 turns (`-2 Defense`, `-1 Speed`).
   - **Ambush (Passive)**: Attacking from a **Forest**, **Darklands**, or while **Hidden** from the defender deals bonus Ambush damage (`+20%` standard, `+35%` for high Infiltration).

---

## 6. Economy, Neutral Objectives & Win Conditions

### Economy
- **Steady Base Income**: Every player earns **+6 Gold** each turn automatically.
- **Neutral Objectives** (found in the central frontier and inside newly expanded chunks):
  - **Village**: +3 Gold/turn when captured; lets you enlist new platoons right on the frontier!
  - **Ancient Forge**: +2 Gold/turn and +1 Attack to newly enlisted units.
  - **Watchtower**: +2 Gold/turn and permanent 4-tile vision around the tower.
  - **Supply Cache**: One-time +10 Gold treasure when claimed.

### Selectable Win Conditions (Chosen at Match Setup)
- **Conquest (Capital & Armies)**: Capture all enemy Capitals OR eliminate all enemy units.
- **Capture the Flag / Capital**: Capture all enemy Capitals (Stratego / Polytopia style).
- **Regicide (General's Fall)**: Eliminate every enemy General (or Capital if they haven't forged one yet).
- **Score Victory (25 Turns)**: Highest empire score from objectives, territory explored, and battles won at Turn 25.

---

## 7. Technical Architecture & Execution Plan

```mermaid
flowchart LR
    UI["Responsive Web UI\n(HTML5 Canvas + Controls)\nPC / Mac / Tablet"] --> Engine["Deterministic Game Engine\n(Factions, Terrains, Chunks,\nCombat, Fog, AI Bots)"]
    Engine --> Local["Local Play\nSolo vs Bots & Pass-and-Play"]
    Engine --> Net["Multiplayer Client\n(Room Codes + Live SSE + Async)"]
    Net --> Server["Lightweight Node.js Server\n(REST Turn API + SSE Push +\nJSON Disk Persistence)"]
```

### Execution Milestones

| Phase | Deliverables | Status |
|---|---|---|
| **Phase 1: Core Engine & Procedural Chunks** | Factions, 7 terrains, 8×8 seeded Minecraft-style chunk expansion, Stratego hidden banners, Darklands fog, Ships, Volcano 1/30 eruptions, Platoons, Officers, Generals, Greek Gods, Neutral Objectives, Combat & Infiltration. | **Building Now** |
| **Phase 2: Tactical AI Bots** | Bot players that explore fog, expand chunks, capture objectives, enlist platoons & Generals, cross oceans by ship, use God powers & sabotage, and contest Capitals. | **Building Now** |
| **Phase 3: Tabletop 2D Canvas UI** | High-DPI illustrated square-grid renderer with pan/zoom (mouse + tablet touch), animated combat/lava/lightning effects, custom Platoon & General creation modals, Fog & Mystery Banner visuals. | **Building Now** |
| **Phase 4: Online Live & Async Multiplayer Server** | Zero-dependency Node.js server with 6-character Room Codes (`?room=CODE`), real-time SSE turn updates, and persistent disk saves so friends can play live OR asynchronously over days. | **Building Now** |
| **Phase 5: Public Hosting & Playtesting** | Deploy to a free public URL (Render / Fly.io / Railway for full Online + Solo, or GitHub Pages / Cloudflare Pages for Solo vs Bots). Tune balance together after your first family matches! | **Ready to Deploy** |

### Hosting Options for Your Public Link
1. **All-in-One Free Online Play (Live + Async + Solo vs Bots)**: Deploy `/home/antigravity/realms-of-command` directly to **Render.com** (free Web Service) or **Fly.io** — `npm start` serves both the game UI and the Room Code multiplayer server on one public HTTPS URL!
2. **Instant Static Public Link (Solo vs Bots + Pass-and-Play)**: Drop the `public/` folder onto **Cloudflare Pages**, **Netlify**, or **GitHub Pages** for instant global hosting with zero server required.
