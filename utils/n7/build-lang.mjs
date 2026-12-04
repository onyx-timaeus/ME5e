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
  [/\bRaces\b/g, "Species"], [/\bRace\b/g, "Species"], [/\bRacial\b/g, "Species"],
  // ME5e: "pact" casting is the Sentinel / Vanguard power slot track; there is no magic in ME5e.
  [/\bPact Magic\b/g, "Power Slots"], [/\bPact Slots\b/g, "Power Slots"], [/\bPact Slot\b/g, "Power Slot"],
  [/\bLeveled Magic\b/g, "Leveled Powers"], [/\bMagical Bonus\b/g, "Enhancement Bonus"]
];

/** Strings rewritten by key (where a generic rule would be wrong). */
const KEYS = {
  "DND5E.SPELLCASTING.METHODS.Pact.abbr": "Slots",
  "DND5E.ITEM.Property.Magical": "Enhanced",
  "DND5E.ACTIVITY.FIELDS.visibility.requireMagic.label": "Require Powers",
  "DND5E.ACTIVITY.FIELDS.visibility.requireMagic.hint": "Activity will not be usable if powers aren't available.",
  "DND5E.CostGP": "Cost (Credits)",
  "DND5E.StartingEquipment.Wealth.Hint": "Formula in credits that can be used in place of starting equipment."
};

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

/** Turn dotted keys ("DND5E.SpellDC") into nested objects, so a later nested block can't replace them. */
function expand(obj) {
  const out = {};
  for ( const [k, v] of Object.entries(obj) ) {
    const value = (v && typeof v === "object" && !Array.isArray(v)) ? expand(v) : v;
    const parts = k.split(".");
    let target = out;
    for ( const part of parts.slice(0, -1) ) target = (target[part] && typeof target[part] === "object") ? target[part] : (target[part] = {});
    const last = parts.at(-1);
    if ( value && typeof value === "object" && target[last] && typeof target[last] === "object" ) merge(target[last], value);
    else target[last] = value;
  }
  return out;
}

const overrides = expand(rewrite(en));
for ( const [k, v] of Object.entries(KEYS) ) merge(overrides, expand({ [k]: v }));
const result = merge(overrides, expand(me5e));
fs.writeFileSync(path.join(ROOT, "lang/en-me5e.json"), `${JSON.stringify(result, null, 2)}\n`);
const n = JSON.stringify(overrides).match(/":"/g)?.length ?? 0;
console.log(`lang: ${n} terminology overrides + ME5e strings → lang/en-me5e.json`);
