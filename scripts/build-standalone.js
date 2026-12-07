const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const outDir = path.join(__dirname, '..', 'dist');
fs.mkdirSync(outDir, { recursive: true });

let html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
let css = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');

const scripts = [
  'engine/data.js',
  'engine/mapGen.js',
  'engine/gameEngine.js',
  'engine/ai.js',
  'ui/audio.js',
  'ui/renderer.js',
  'ui/network.js',
  'ui/app.js',
];

let bundledJs = scripts
  .map((rel) => `/* === ${rel} === */\n` + fs.readFileSync(path.join(publicDir, rel), 'utf8'))
  .join('\n\n');

// Inline all JPEG artwork (splash, factions, encounters, events) so standalone HTML works 100% offline
function inlineJpegsInDir(relDir) {
  const fullDir = path.join(publicDir, relDir);
  if (!fs.existsSync(fullDir)) return;
  for (const entry of fs.readdirSync(fullDir)) {
    if (!entry.endsWith('.jpg') && !entry.endsWith('.jpeg')) continue;
    const relPath = `${relDir}/${entry}`;
    const b64 = fs.readFileSync(path.join(fullDir, entry)).toString('base64');
    const dataUri = `data:image/jpeg;base64,${b64}`;
    html = html.split(relPath).join(dataUri);
    css = css.split(relPath).join(dataUri);
    bundledJs = bundledJs.split(relPath).join(dataUri);
  }
}

inlineJpegsInDir('assets');
inlineJpegsInDir('assets/factions');
inlineJpegsInDir('assets/encounters');
inlineJpegsInDir('assets/events');

// Inline public-domain orchestral MP3 tracks so the standalone HTML works 100% offline
const audioFiles = [
  'assets/audio/swan-lake-act1.mp3',
  'assets/audio/dance-of-the-knights.mp3',
  'assets/audio/mozart-symphony-25-mvt1.mp3',
];
for (const relAudio of audioFiles) {
  const audioPath = path.join(publicDir, relAudio);
  if (fs.existsSync(audioPath)) {
    const b64 = fs.readFileSync(audioPath).toString('base64');
    const dataUri = `data:audio/mpeg;base64,${b64}`;
    bundledJs = bundledJs.split(relAudio).join(dataUri);
  }
}

html = html.replace('<link rel="stylesheet" href="styles.css" />', () => `<style>\n${css}\n</style>`);
for (const rel of scripts) {
  html = html.replace(`<script src="${rel}"></script>`, '');
}
html = html.replace('</body>', () => `<script>\n${bundledJs}\n</script>\n</body>`);

const outPath = path.join(outDir, 'realms-of-command-standalone.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`Built standalone HTML: ${outPath} (${(html.length / 1024).toFixed(1)} KB)`);
