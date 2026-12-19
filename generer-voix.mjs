#!/usr/bin/env node
// Génère la voix de Loupiot (ElevenLabs) pour toutes les répliques de index.html.
// À lancer dans le dossier du projet (celui qui contient index.html). Node 18 ou plus récent.
//
//   node generer-voix.mjs --voix           liste tes voix (identifiant + nom) pour trouver celle de Loupiot
//   node generer-voix.mjs --dry            compte les phrases et les crédits, sans rien appeler
//   node generer-voix.mjs --premiers 1     génère seulement la 1re phrase manquante (test de la voix)
//   node generer-voix.mjs                  génère toutes les phrases manquantes
//   node generer-voix.mjs --seulement "Entre|quatorze"   regénère uniquement ces textes (test à moindre coût)
//   node generer-voix.mjs --refaire-clips  regénère tous les petits clips (heure, météo), avec leur contexte
//
// Variables d'environnement : ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID,
// et facultativement ELEVENLABS_MODEL (par défaut eleven_multilingual_v2).
// Les fichiers vont dans voix/ ; une phrase déjà générée n'est jamais refacturée.
import { readFile, writeFile, mkdir, readdir, access } from "node:fs/promises";

const KEY = process.env.ELEVENLABS_API_KEY;
const VOICE = process.env.ELEVENLABS_VOICE_ID;
const MODEL = process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2";
const LANGUE = process.env.ELEVENLABS_LANGUE;   // facultatif, ex. fr : seulement pour les modèles qui l'acceptent (Flash)
const API = "https://api.elevenlabs.io/v1";
const args = process.argv.slice(2);
const has = f => args.includes(f);
const first = has("--premiers") ? parseInt(args[args.indexOf("--premiers") + 1], 10) : Infinity;

function fail(m) { console.error(m); process.exit(1); }
function h32(s) {   // même fonction que dans index.html : le nom du fichier dépend du texte
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
const exists = p => access(p).then(() => true, () => false);

if (has("--voix")) {
  if (!KEY) fail("Il manque ELEVENLABS_API_KEY.");
  const r = await fetch(API + "/voices", { headers: { "xi-api-key": KEY } });
  if (!r.ok) fail("Erreur " + r.status + " : " + (await r.text()));
  for (const v of (await r.json()).voices) console.log(v.voice_id + "  " + v.name);
  process.exit(0);
}

const html = await readFile("index.html", "utf8");
const block = html.match(/  const LINES = \{[\s\S]*?\n  \};\n/);
const name = html.match(/const NAME = "([^"]+)"/);
if (!block || !name) fail("Impossible de lire les répliques : lance le script dans le dossier qui contient index.html.");
const LINES = new Function("NAME", block[0].replace("const LINES =", "return"))(name[1]);

const texts = [];   // la 1re phrase de « poke » vient en premier : c'est celle du bouton « Tester la voix »
const walk = l => { if (typeof l[1] === "string") { if (!texts.includes(l[1])) texts.push(l[1]); if (l[2]) walk(l[2]); } else l.forEach(walk); };
for (const k of ["poke", ...Object.keys(LINES).filter(k => k !== "poke")]) walk(LINES[k]);

// + les petits clips de l'heure et de la météo (chiffres, heures, états du ciel...)
const wx = html.match(/const WX = \[[\s\S]*?\]\];\n/);
const cb = html.match(/\/\*CLIPS\*\/([\s\S]*?)\/\*END-CLIPS\*\//);
if (!wx || !cb) fail("Impossible de lire les clips (heure et météo) dans index.html.");
const ctx = new Map();   // contexte français autour de chaque clip (previous_text / next_text)
for (const [t, before, after] of new Function(wx[0] + cb[1] + "\nreturn allClips();")()) { ctx.set(t, { previous_text: before, next_text: after }); if (!texts.includes(t)) texts.push(t); }
const context = t => Object.fromEntries(Object.entries(ctx.get(t) || {}).filter(([, v]) => v));
const only = has("--seulement") ? args[args.indexOf("--seulement") + 1].split("|") : null;

await mkdir("voix", { recursive: true });
const todo = [];
for (const t of texts) {
  const forced = only ? only.includes(t) : has("--refaire-clips") && ctx.has(t);
  if (only ? forced : forced || !(await exists(`voix/${h32(t)}.mp3`))) todo.push(t);
}
const batch = todo.slice(0, first);
const chars = batch.reduce((n, t) => n + t.length, 0);
console.log(`${texts.length} phrases au total, ${todo.length} à générer, ${batch.length} cette fois : ${chars} caractères (environ ${chars} crédits avec un modèle standard).`);

if (has("--dry")) { for (const t of batch) console.log(h32(t) + "  " + t + (ctx.has(t) ? "   " + JSON.stringify(context(t)) : "")); process.exit(0); }
if (batch.length && (!KEY || !VOICE)) fail("Il manque ELEVENLABS_API_KEY ou ELEVENLABS_VOICE_ID (voir --voix).");

for (const [i, t] of batch.entries()) {
  const r = await fetch(`${API}/text-to-speech/${VOICE}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text: t, model_id: MODEL, ...context(t), ...(LANGUE ? { language_code: LANGUE } : {}) }),
  });
  if (!r.ok) fail(`Erreur ${r.status} sur « ${t} » : ${await r.text()}`);
  await writeFile(`voix/${h32(t)}.mp3`, Buffer.from(await r.arrayBuffer()));
  console.log(`${i + 1}/${batch.length}  ${t}`);
  await new Promise(done => setTimeout(done, 400));
}

const keys = (await readdir("voix")).filter(f => f.endsWith(".mp3")).map(f => f.slice(0, -4));
await writeFile("voix/manifest.js", "window.VOIX = " + JSON.stringify(Object.fromEntries(keys.map(k => [k, 1]))) + ";\n");
console.log(`manifest.js à jour : ${keys.length} fichier(s) audio.`);
