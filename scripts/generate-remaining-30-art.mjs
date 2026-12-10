#!/usr/bin/env node
/**
 * Realms of Command — Batch Image Generator & Prompt Exporter (Remaining Art Queue)
 * Zero external dependencies (Node.js 18+).
 *
 * Usage:
 *   1) Print all copy-paste prompts (for Midjourney, Flux, Leonardo, ChatGPT, etc.):
 *        node scripts/generate-remaining-30-art.mjs --provider=print
 *        node scripts/generate-remaining-30-art.mjs --provider=json > prompts_30.json
 *
 *   2) Generate directly via OpenAI Images API (gpt-image-1):
 *        OPENAI_API_KEY=sk-... node scripts/generate-remaining-30-art.mjs --provider=openai
 *
 *   3) Generate directly via Google AI Studio / Gemini API (Imagen 3 or Gemini Flash Image):
 *        GEMINI_API_KEY=AIza... node scripts/generate-remaining-30-art.mjs --provider=gemini
 *        GEMINI_API_KEY=AIza... node scripts/generate-remaining-30-art.mjs --provider=imagen
 *
 * Options:
 *   --out=public/assets/events   Output directory (default: public/assets/events)
 *   --only=horde_raid,plague     Generate only specific image IDs (comma-separated)
 *   --force                      Overwrite existing files instead of skipping them
 *   --model=...                  Override provider model name
 *   --delay=1500                 Delay in ms between API calls (default: 1500)
 */

import fs from 'node:fs';
import path from 'node:path';

export const PROMPTS = [
  // ==================== SECTION 3: MAJOR MILESTONE CUTSCENES & END-OF-MATCH (8) ====================
  {
    id: 'capital_capture',
    filename: 'capital_capture.jpg',
    category: 'Section 3 — Major Milestone',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic historical cinematic oil painting of a grand medieval stone fortress citadel being captured at dusk, triumphant crimson and gold war banners unfurling from smoking castle battlements, armored medieval knights cheering on the stone bridge below, warm golden torchlight piercing dark battle smoke and dramatic storm clouds, painterly realism, masterpiece, zero text, no words, no letters.',
  },
  {
    id: 'king_jailed',
    filename: 'king_jailed.jpg',
    category: 'Section 3 — Major Milestone',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic cinematic oil painting of a solemn crowned medieval royal king wearing tattered velvet robes and a battered gold crown seated on a stone bench inside a dim torchlit castle dungeon cell behind heavy forged iron prison bars, dramatic Rembrandt chiaroscuro lighting, flickering warm wall torch shadows, painterly historical realism, zero text, no words, no letters.',
  },
  {
    id: 'king_transferred',
    filename: 'king_transferred.jpg',
    category: 'Section 3 — Major Milestone',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic cinematic historical oil painting of a captive crowned medieval royal king in heavy iron wrist chains being marched under armed guard across a rain-swept torchlit stone fortress courtyard at night toward a towering rival keep, wet cobblestones reflecting orange torch flames, moody atmospheric oil painting, zero text, no words, no letters.',
  },
  {
    id: 'king_rescued',
    filename: 'king_rescued.jpg',
    category: 'Section 3 — Major Milestone',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic epic oil painting of a liberated crowned medieval royal king stepping triumphantly through shattered iron dungeon gates into blazing golden sunlight, broken shackles falling to the stone floor while cheering armored knights raise swords in salute, heroic golden sunbeams piercing dark dungeon shadows, painterly realism, zero text, no words, no letters.',
  },
  {
    id: 'general_dead',
    filename: 'general_dead.jpg',
    category: 'Section 3 — Major Milestone',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic solemn dramatic oil painting of a fallen medieval supreme general’s battered gilded steel helmet, snapped tattered war banner, and notched broadsword planted upright in dark mud on a rain-swept smoky battlefield at twilight, glowing embers drifting in cold mist, somber heroic mood, zero text, no words, no letters.',
  },
  {
    id: 'victory_banner',
    filename: 'victory_banner.jpg',
    category: 'Section 3 — Major Milestone (Pre-Ledger Victory, Universal)',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic grand historical oil painting with NO people, NO humans, NO silhouettes, and NO specific faction markings, heraldry, or insignia — completely universal across all civilizations: a magnificent royal victory treasure hoard overflowing with gleaming gold coins, jeweled golden chalices, ruby-and-emerald encrusted ornaments, and a radiant golden imperial crown resting atop an ornate gilded chest on sunlit marble steps inside a grand stone mountain citadel overlook, warm golden-hour sunbeams streaming through parted storm clouds and tall stone arches, dramatic painterly realism, zero text, no words, no letters.',
  },
  {
    id: 'defeat_banner',
    filename: 'defeat_banner.jpg',
    category: 'Section 3 — Major Milestone (Pre-Ledger Defeat, Universal)',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic solemn dramatic historical oil painting (no specific faction markings, heraldry, or insignia — universal across all factions) of a shattered battered gold royal crown and fallen tattered generic war standards lying on rain-slicked stone citadel steps before smoking ruined fortress battlements at dusk, glowing embers drifting through cold storm mist, dramatic chiaroscuro stormlight, epic painterly realism, zero text, no words, no letters.',
  },
  {
    id: 'village_captured',
    filename: 'village_captured.jpg',
    category: 'Section 3 — Major Milestone',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic atmospheric historical oil painting of a picturesque medieval timber-and-stone hillside village welcoming liberating knights at golden afternoon, fluttering festive banners over cobbled streets, warm glowing cottage windows, stone archway bridge and lush rolling hills behind, rich painterly detail, zero text, no words, no letters.',
  },

  // ==================== SECTION 4: REMAINING UNIVERSAL POSITIVE EVENTS (2) ====================
  {
    id: 'starfall_meteor',
    filename: 'starfall_meteor.jpg',
    category: 'Section 4 — Positive Event (Universal)',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic dramatic fantasy oil painting (no soldiers or faction markings) of a blazing celestial starfall meteorite embedded in a smoking stone crater on a misty moonlit highland plain, glowing molten cyan and gold starmetal veins pulsing with cosmic arcane energy, drifting sparks and starry night sky, masterpiece painterly realism, zero text, no words, no letters.',
  },
  {
    id: 'chrono_portal',
    filename: 'chrono_portal.jpg',
    category: 'Section 4 — Positive Event (Universal)',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic cinematic fantasy oil painting (no soldiers or faction markings) of an ancient weathered mossy stone archway in a misty twilight valley erupting with a swirling golden and cobalt rift of warped time, floating luminous clockwork shards and shimmering temporal distortion ripples, awe-inspiring atmospheric realism, zero text, no words, no letters.',
  },

  // ==================== SECTION 5A: UNIVERSAL GRIM DARK DISASTERS (2) ====================
  {
    id: 'plague',
    filename: 'plague.jpg',
    category: 'Section 5 — Negative Event (Universal, Grim Dark)',
    aspectRatio: '16:9',
    prompt:
      'Ultra-dark harrowing hyper-realistic historical oil painting in the bleak style of Pieter Bruegel and Francisco Goya (no specific faction markings), a plague-ravaged medieval muddy encampment under a sickly greenish-black storm sky, piles of shrouded corpses loaded onto rotting wooden plague carts, dead bloated black rats scattered across wet mud and cobblestones, thick foul emerald pestilence miasma fog, eerie dim lantern glow, grim terrifying realism, NOT funny, zero text, no words, no letters.',
  },
  {
    id: 'famine',
    filename: 'famine.jpg',
    category: 'Section 5 — Negative Event (Universal, Grim Dark)',
    aspectRatio: '16:9',
    prompt:
      'Ultra-dark bleak hyper-realistic historical oil painting in the grim style of Francisco Goya (no specific faction markings), a desolate cracked-earth drought wasteland battlefield under an oppressive ash-gray sky, overturned empty splintered wooden ration wagons, dead withered black crops, gaunt black crows scavenging around skeletal remains, piles of starved corpses in shadowed trenches, and dead rats in parched mud, grim harrowing realism, NOT funny, zero text, no words, no letters.',
  },

  // ==================== SECTION 5B: FUNNY FACTION-BESPOKE — POOPED YOUR PANTS (6) ====================
  {
    id: 'pooped_denmark',
    filename: 'pooped_denmark.jpg',
    category: 'Section 5 — Pooped Your Pants (Funny, Denmark)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic Renaissance oil painting of a burly fair-skinned bearded Viking Norse warrior in chainmail, fur cloak, and horned steel helmet clutching his stomach in panicked wide-eyed horror beside an overturned bubbling cauldron of questionable green camp stew, awkwardly waddling stiff-legged with knees squeezed together toward the bushes while two Viking comrades pinch their noses and burst out laughing behind him, rich warm campfire lighting, painterly comedic masterpiece, zero text, no words, no letters.',
  },
  {
    id: 'pooped_romans',
    filename: 'pooped_romans.jpg',
    category: 'Section 5 — Pooped Your Pants (Funny, Romans)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic oil painting of a Roman legionary centurion with medium-dark olive-brown skin wearing polished lorica segmentata armor and a tall crimson-plumed bronze helmet clutching his belly in mortified wide-eyed panic, awkwardly waddling stiff-legged behind a marble column away from a smoking mess-tent stew cauldron while fellow medium-dark-skinned Roman legionaries hold their noses in horrified disbelief and laughter, rich dramatic Mediterranean sunlight, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'pooped_greeks',
    filename: 'pooped_greeks.jpg',
    category: 'Section 5 — Pooped Your Pants (Funny, Greeks)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic oil painting of an ancient Greek hoplite soldier in a crested Corinthian bronze helmet, muscle cuirass, and cobalt-blue cloak sweating profusely and clutching his stomach in comical wide-eyed dread, awkwardly crab-walking stiff-legged toward an olive grove away from a tipped terracotta amphora of bad camp stew while two fellow Greek hoplites wave their round bronze shields to fan the smell away while laughing, sunlit Aegean camp, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'pooped_saxons',
    filename: 'pooped_saxons.jpg',
    category: 'Section 5 — Pooped Your Pants (Funny, Saxons)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic medieval oil painting of an English Saxon swordsman in a forest-green surcoat, chainmail, and iron helmet wide-eyed in mortified panic clutching his stomach and awkwardly sprinting stiff-legged with knees clenched toward a wooden camp outhouse while fellow Saxon archers pinch their noses and point laughing beside a spilled iron stew kettle, warm golden woodland camp light, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'pooped_druids',
    filename: 'pooped_druids.jpg',
    category: 'Section 5 — Pooped Your Pants (Funny, Druids)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic oil painting of a hooded emerald-robed Celtic Druid warrior with wooden antler staff clutching his belly in panicked embarrassment beside a violently bubbling mossy cauldron of suspect glowing forest mushrooms, awkwardly shuffling stiff-legged into the giant ferns while a bewildered woodland stag and two fellow hooded Druids hold their noses laughing, dappled sunlit ancient forest, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'pooped_puebloans',
    filename: 'pooped_puebloans.jpg',
    category: 'Section 5 — Pooped Your Pants (Funny, Puebloans)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic oil painting of a Puebloan desert warrior with very dark deep brown skin wearing turquoise bead necklaces, feathered headband, and terracotta-patterned woven tunic clutching his stomach in comical wide-eyed panic, awkwardly waddling stiff-legged toward a sunlit adobe pueblo doorway away from a steaming fiery red-chili clay cooking pot while two fellow very-dark-skinned Puebloan warriors pinch their noses and laugh, warm southwestern canyon golden hour light, painterly comedy, zero text, no words, no letters.',
  },

  // ==================== SECTION 5C: FUNNY FACTION-BESPOKE — AWOL IN HAWAII (6) ====================
  {
    id: 'rebellion_denmark',
    filename: 'rebellion_denmark.jpg',
    category: 'Section 5 — AWOL in Hawaii (Funny, Denmark)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic sunlit oil painting of two burly bearded Viking Norse warriors wearing bright tropical Hawaiian flower leis over their chainmail and horned helmets, lounging blissfully in beach chairs on a sunny white-sand Waikiki beach sipping carved coconut cocktails with tiny paper umbrellas, battle-axes stuck casually in the sand beside a Viking dragon longship pulled onto turquoise surf and palm trees, joyful painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'rebellion_romans',
    filename: 'rebellion_romans.jpg',
    category: 'Section 5 — AWOL in Hawaii (Funny, Romans)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic sunlit oil painting of Roman legionaries with medium-dark olive-brown skin wearing colorful Hawaiian hibiscus flower garlands over their crimson-plumed bronze helmets and breastplates, relaxing in woven beach hammocks under swaying palm trees sipping pineapple cocktails on a tropical Hawaiian shore while their tall rectangular red scutum shields are propped up as beach umbrellas beside turquoise ocean waves, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'rebellion_greeks',
    filename: 'rebellion_greeks.jpg',
    category: 'Section 5 — AWOL in Hawaii (Funny, Greeks)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic sunlit oil painting of ancient Greek hoplites in crested Corinthian bronze helmets, cobalt cloaks, and bright tropical flower leis riding a wooden surfboard and lounging on a golden Hawaiian beach with tropical fruit drinks, round bronze hoplite shields propped up as sun-loungers beside crystal turquoise surf, palm trees, and a distant green volcanic island, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'rebellion_saxons',
    filename: 'rebellion_saxons.jpg',
    category: 'Section 5 — AWOL in Hawaii (Funny, Saxons)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic sunlit oil painting of medieval English Saxon knights in forest-green tunics, iron helmets, and colorful Hawaiian flower leis roasting pineapples over a tropical beach luau bonfire and sipping coconut drinks on sunny golden sand under swaying palm trees with English longbows abandoned leaning against a tiki hut by turquoise waves, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'rebellion_druids',
    filename: 'rebellion_druids.jpg',
    category: 'Section 5 — AWOL in Hawaii (Funny, Druids)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic sunlit oil painting of emerald-cloaked Celtic Druid warriors wearing vibrant tropical hibiscus leis over their hooded robes, happily strumming wooden ukuleles and sipping coconut drinks on a sunny Hawaiian beach beside carved mossy wooden surfboards and swaying palm trees overlooking turquoise Pacific surf, joyful painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'rebellion_puebloans',
    filename: 'rebellion_puebloans.jpg',
    category: 'Section 5 — AWOL in Hawaii (Funny, Puebloans)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic sunlit oil painting of Puebloan warriors with very dark deep brown skin wearing turquoise jewelry, terracotta-patterned woven sashes, feathered headbands, and bright Hawaiian flower leis, joyfully lounging in tropical beach chairs sipping fresh pineapple drinks and tossing a beach ball on a sunlit Hawaiian shore with swaying palm trees and turquoise ocean surf, painterly comedy, zero text, no words, no letters.',
  },

  // ==================== SECTION 5D: FUNNY FACTION-BESPOKE — PLATOON GOT DRUNK (6) ====================
  {
    id: 'drunk_denmark',
    filename: 'drunk_denmark.jpg',
    category: 'Section 5 — Platoon Got Drunk (Funny, Denmark)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic warm candlelight oil painting of riotously tipsy fair-skinned bearded Viking Norse warriors wearing crooked horned helmets singing arms-around-shoulders atop overflowing oak mead barrels in a chaotic campfire camp, sloshing wooden tankards of foamy spiced mead into the air while one snoring Viking sleeps hugging his battle-axe upside down, rich Rembrandt tavern lighting, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'drunk_romans',
    filename: 'drunk_romans.jpg',
    category: 'Section 5 — Platoon Got Drunk (Funny, Romans)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic torchlit oil painting of hilariously tipsy Roman legionaries with medium-dark olive-brown skin wearing lopsided crimson-plumed bronze helmets and crooked laurel wreaths, raising overflowing golden wine goblets atop smashed Roman amphorae of red wine while one dizzy centurion tries to salute a wooden barrel and march in the wrong direction, rich warm firelight, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'drunk_greeks',
    filename: 'drunk_greeks.jpg',
    category: 'Section 5 — Platoon Got Drunk (Funny, Greeks)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic golden-torchlight oil painting of hilariously drunk ancient Greek hoplites in cobalt tunics wearing their crested bronze helmets backwards, dancing clumsily in a circle balancing giant painted wine amphorae on their heads while one giggling hoplite snores slumped upside-down inside his own round bronze shield, rich warm nocturnal camp light, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'drunk_saxons',
    filename: 'drunk_saxons.jpg',
    category: 'Section 5 — Platoon Got Drunk (Funny, Saxons)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic warm tavern-firelight oil painting of hilariously tipsy English Saxon knights in forest-green surcoats clinking oversized foaming ale flagons around a tapped giant tavern keg in camp, one red-cheeked knight trying to put his iron helmet on a bewildered camp hound while another dances awkwardly atop a wooden supply crate, rich cozy golden firelight, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'drunk_druids',
    filename: 'drunk_druids.jpg',
    category: 'Section 5 — Platoon Got Drunk (Funny, Druids)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic moonlit-campfire oil painting of hilariously tipsy emerald-cloaked Celtic Druids giggling and swaying with glowing spiced berry-wine gourds around an overflowing mossy cider vat in a forest glade, one druid wearing a flower wreath crooked over one eye while trying to toast a deeply unimpressed forest owl perched on his gnarled wooden staff, rich magical firelight, painterly comedy, zero text, no words, no letters.',
  },
  {
    id: 'drunk_puebloans',
    filename: 'drunk_puebloans.jpg',
    category: 'Section 5 — Platoon Got Drunk (Funny, Puebloans)',
    aspectRatio: '16:9',
    prompt:
      'Hilarious hyper-realistic desert-night bonfire oil painting of hilariously tipsy Puebloan warriors with very dark deep brown skin wearing turquoise ornaments, feathered headbands, and terracotta-patterned woven robes cheerfully swaying and laughing around giant painted clay agave-brew jugs by a glowing adobe campfire, one grinning warrior balancing a clay mug on his head while his comrades double over laughing, rich warm starlit desert firelight, painterly comedy, zero text, no words, no letters.',
  },

  // ==================== SECTION 7: NOMAD HORDE BLITZ RAID (1) ====================
  {
    id: 'horde_raid',
    filename: 'horde_raid.jpg',
    category: 'Section 7 — Nomad Horde Blitz Raid (Universal)',
    aspectRatio: '16:9',
    prompt:
      'Hyper-realistic epic cinematic historical oil painting of a thundering horde of Mongol and Hunnic mounted horse-archers and barbarian cavalry charging across a misty golden-hour grassland plain, armored warhorses kicking up huge billowing dust clouds, curved recurve bows drawn and crimson horse-tail war standards streaming in the wind, dramatic sunset storm clouds, masterpiece painterly realism, zero text, no words, no letters.',
  },
];

// ==================== CLI RUNNER ====================
function parseArgs(argv) {
  const args = { provider: 'print', out: 'public/assets/events', force: false, delay: 1500, only: null, model: null };
  for (const a of argv) {
    if (a.startsWith('--provider=')) args.provider = a.slice('--provider='.length).toLowerCase();
    else if (a.startsWith('--out=')) args.out = a.slice('--out='.length);
    else if (a.startsWith('--only=')) args.only = new Set(a.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean));
    else if (a.startsWith('--model=')) args.model = a.slice('--model='.length);
    else if (a.startsWith('--delay=')) args.delay = Number(a.slice('--delay='.length)) || 1500;
    else if (a === '--force') args.force = true;
  }
  return args;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateOpenAI(item, model) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('Missing OPENAI_API_KEY environment variable');
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: model || 'gpt-image-1',
      prompt: item.prompt,
      size: '1536x1024',
      quality: 'high',
      output_format: 'jpeg',
      output_compression: 88,
    }),
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI response missing b64_json');
  return Buffer.from(b64, 'base64');
}

async function generateGemini(item, model) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY environment variable');
  const mdl = model || 'gemini-2.5-flash-image-preview';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${mdl}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: item.prompt }] }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: item.aspectRatio || '16:9' },
      },
    }),
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p.inlineData?.data);
  if (!imgPart) throw new Error('Gemini response contained no inline image data');
  return Buffer.from(imgPart.inlineData.data, 'base64');
}

async function generateImagen(item, model) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY environment variable');
  const mdl = model || 'imagen-3.0-generate-002';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${mdl}:predict?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      instances: [{ prompt: item.prompt }],
      parameters: { sampleCount: 1, aspectRatio: item.aspectRatio || '16:9', outputMimeType: 'image/jpeg' },
    }),
  });
  if (!res.ok) throw new Error(`Imagen HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) throw new Error('Imagen response missing bytesBase64Encoded');
  return Buffer.from(b64, 'base64');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const list = args.only ? PROMPTS.filter((p) => args.only.has(p.id) || args.only.has(p.filename)) : PROMPTS;

  if (args.provider === 'json') {
    console.log(JSON.stringify(list, null, 2));
    return;
  }

  if (args.provider === 'print') {
    console.log(`=== Realms of Command — ${list.length} Image Generation Prompts (16:9) ===\n`);
    list.forEach((item, idx) => {
      console.log(`[${String(idx + 1).padStart(2, '0')}/${list.length}] ${item.filename}  (${item.category})`);
      console.log(`Prompt: ${item.prompt}\n`);
    });
    return;
  }

  fs.mkdirSync(args.out, { recursive: true });
  const genFn =
    args.provider === 'openai' ? generateOpenAI :
    args.provider === 'gemini' ? generateGemini :
    args.provider === 'imagen' ? generateImagen :
    null;

  if (!genFn) {
    throw new Error(`Unknown --provider=${args.provider}. Use print, json, openai, gemini, or imagen.`);
  }

  let done = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const dest = path.join(args.out, item.filename);
    if (!args.force && fs.existsSync(dest)) {
      console.log(`[${i + 1}/${list.length}] SKIP (exists): ${dest}`);
      skipped++;
      continue;
    }

    let ok = false;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      try {
        console.log(`[${i + 1}/${list.length}] Generating ${item.filename} (${args.provider}, try ${attempt})...`);
        const buf = await genFn(item, args.model);
        fs.writeFileSync(dest, buf);
        console.log(`   -> Saved ${dest} (${(buf.length / 1024).toFixed(1)} KB)`);
        done++;
        ok = true;
      } catch (err) {
        console.error(`   !! Attempt ${attempt} failed for ${item.filename}: ${err.message}`);
        if (attempt < 3) await sleep(3000 * attempt);
      }
    }
    if (!ok) failed++;
    if (i < list.length - 1) await sleep(args.delay);
  }

  console.log(`\nFinished! Generated: ${done}, Skipped: ${skipped}, Failed: ${failed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
