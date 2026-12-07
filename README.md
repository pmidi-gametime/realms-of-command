# Realms of Command

A turn-based tactical strategy game blending **Polytopia**, **Stratego**, **Chess**, and **Minecraft-style expanding procedural chunks**. Built for PC, Mac, and Tablet browsers.

## Features
- **1–6 Players** (Human or AI Bots) — Solo vs. Bots, Pass-and-Play (with privacy curtain), and Online Live & Async Room Codes.
- **6 Factions**: Denmark (Vikings), Romans, Greeks (Powers of the Gods), Saxons, Druids (with exclusive Verdant Wayfarers), and Puebloans.
- **7 Terrains**: Plains, Forests, Mountains, Swamp, Darklands (always 1-tile fog), Ocean (Ships for transport, no water combat), and Volcanoes (1/30 eruption chance each round!).
- **Expanding Frontier World**: Procedural `8×8` seeded chunks expand seamlessly as your scouts explore into the fog (or choose Bounded Small/Medium/Large maps).
- **Custom Platoons, Officers & Supreme Generals**: Enlist 7 core classes (+ Druid Wayfarers), name every platoon, choose each Officer's specialization (or Greek Patron God), and unlock your Supreme General after 3 platoons.
- **Stratego Hidden Banners & Clandestine Ops**: Enemies appear as mystery `?` banners until unmasked by adjacency, combat, **Spy Recon**, or Apollo's **Solar Flare**. Use **Ambush** and **Sabotage** to outmaneuver rivals!

## Run Locally
```bash
npm start
```
Then open `http://localhost:3000`.

## Run Tests
```bash
npm test
```

## Deploy Your Public Link (Free Hosting)
### Option A: Full Online Multiplayer (Live + Async Room Codes + Solo vs. Bots)
Deploy this repository to **Render.com**, **Railway**, or **Fly.io** as a Node.js Web Service:
- **Build Command**: *(none needed — zero dependencies!)*
- **Start Command**: `npm start`
- **Public Link**: Anyone can play solo vs. bots immediately, or click **Host Online Room** to generate a shareable Room Code link (`?room=WOLF42`) for live or async turn-by-turn matches!

### Option B: Instant Static Hosting (Solo vs. Bots & Pass-and-Play)
Upload the `public/` folder (or the bundled standalone HTML created by `npm run build:standalone`) to **Cloudflare Pages**, **Netlify**, or **GitHub Pages**.
