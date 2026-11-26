/**
 * Build `lang/en-me5e.json`: ME5e strings plus terminology overrides of upstream dnd5e strings
 * (Spell → Power, Spellcasting → Powercasting, Race → Species, Gold → Credits …).
 * Loaded after `lang/en.json`, so these values win. Re-run after upstream merges.
 */
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./lib.mjs";

const en = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/en.json"), "utf8"));
const me5e = JSON.parse(fs.readFileSync(path.join(ROOT, "utils/n7/lang-me5e.json"), "utf8"));

const TERMS = [
  [/\bSpellcasting\b/g, "Powercasting"], [/\bspellcasting\b/g, "powercasting"],
  [/\bSpellbook\b/g, "Powers"], [/\bspellbook\b/g, "powers"],
  [/\bSpells\b/g, "Powers"], [/\bspells\b/g, "powers"],
  [/\bSpell\b/g, "Power"], [/\bspell\b/g, "power"],
  [/\bSpellcaster\b/g, "Powercaster"], [/\bspellcaster\b/g, "powercaster"],
  [/\bRaces\b/g, "Species"], [/\bRace\b/g, "Species"], [/\bRacial\b/g, "Species"]
];

/** Recursively rewrite string values; returns only changed entries. */
function rewrite(obj) {
  const out = {};
  for ( const [k, v] of Object.entries(obj) ) {
    if ( typeof v === "string" ) {
      let n = v;
      for ( const [re, rep] of TERMS ) n = n.replace(re, rep);
      if ( n !== v ) out[k] = n;
    } else if ( v && typeof v === "object" ) {
      const sub = rewrite(v);
      if ( Object.keys(sub).length ) out[k] = sub;
    }
  }
  return out;
}

/** Deep merge b into a. */
function merge(a, b) {
  for ( const [k, v] of Object.entries(b) ) {
    if ( v && typeof v === "object" && !Array.isArray(v) ) a[k] = merge(a[k] ?? {}, v);
    else a[k] = v;
  }
  return a;
}

const overrides = rewrite(en);
const result = merge(overrides, me5e);
fs.writeFileSync(path.join(ROOT, "lang/en-me5e.json"), `${JSON.stringify(result, null, 2)}\n`);
const n = JSON.stringify(overrides).match(/":"/g)?.length ?? 0;
console.log(`lang: ${n} terminology overrides + ME5e strings → lang/en-me5e.json`);
