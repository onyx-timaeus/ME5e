/**
 * Rebrand the upstream dnd5e code base into the standalone `me5e` system.
 *
 * Idempotent: run it after every upstream merge (`npm run rebrand`). It only rewrites
 * identity surfaces (system id, file paths, settings/flag namespaces, socket, compendium ids).
 * It deliberately leaves alone:
 *   - hook names (`dnd5e.preUseActivity` …) so third-party dnd5e modules keep listening,
 *   - the `CONFIG.DND5E` / `game.dnd5e` / `globalThis.dnd5e` namespaces (aliased to `me5e` in me5e.mjs),
 *   - CSS classes (`.dnd5e2`) and localization keys (`DND5E.*`).
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DIRS = ["module", "templates", "less", "lang", "json"];
const FILES = ["me5e.mjs"];
const EXT = new Set([".mjs", ".js", ".hbs", ".html", ".less", ".css", ".json"]);
const SKIP = [path.join("module", "me5e")]; // our own layer is already written for me5e

const RULES = [
  [/systems\/dnd5e\//g, "systems/me5e/"],
  [/(["'`])dnd5e\1/g, "$1me5e$1"],                // settings / flag scope / sheet & keybinding namespaces
  [/flags\.dnd5e(?=[.\[\s"'`}),])/g, "flags.me5e"],   // flag paths in strings & templates
  [/(["'`])system\.dnd5e\1/g, "$1system.me5e$1"],  // socket name
  [/Compendium\.dnd5e\./g, "Compendium.me5e."],     // compendium UUIDs
  [/ui\/official\//g, "ui/me5e/"]                   // WotC artwork is not licensed for forks → neutral ME5e art
];

/** Recursively collect files. */
function walk(dir, out=[]) {
  if ( !fs.existsSync(dir) ) return out;
  for ( const entry of fs.readdirSync(dir, { withFileTypes: true }) ) {
    const p = path.join(dir, entry.name);
    if ( SKIP.some(s => p.startsWith(path.join(ROOT, s))) ) continue;
    if ( entry.isDirectory() ) walk(p, out);
    else if ( EXT.has(path.extname(entry.name)) ) out.push(p);
  }
  return out;
}

const targets = [...DIRS.flatMap(d => walk(path.join(ROOT, d))), ...FILES.map(f => path.join(ROOT, f))];
let changedFiles = 0;
let changes = 0;
for ( const file of targets ) {
  if ( !fs.existsSync(file) ) continue;
  const before = fs.readFileSync(file, "utf8");
  let after = before;
  for ( const [re, rep] of RULES ) {
    changes += after.match(re)?.length ?? 0;
    after = after.replace(re, rep);
  }
  if ( after !== before ) {
    fs.writeFileSync(file, after);
    changedFiles++;
  }
}
console.log(`rebrand: ${changes} replacements in ${changedFiles} files`);
