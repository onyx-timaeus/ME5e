/**
 * Shared helpers for the n7.world → Foundry compendium converter.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import YAML from "js-yaml";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
export const DATA = path.join(ROOT, "utils/n7/data");
export const PACK_SRC = path.join(ROOT, "packs/_source");
export const SYSTEM = "me5e";
export const CORE_VERSION = "13.351";
export const SYSTEM_VERSION = "5.3.3";

/** Load a source JSON file. */
export const load = name => JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), "utf8"));

/* -------------------------------------------- */
/*  IDs & UUIDs                                 */
/* -------------------------------------------- */

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Deterministic 16-character Foundry ID, so UUIDs are stable across rebuilds.
 * @param {...string} parts
 * @returns {string}
 */
export function id(...parts) {
  const hash = crypto.createHash("sha256").update(parts.join("|")).digest();
  let out = "";
  for ( let i = 0; i < 16; i++ ) out += ALPHABET[hash[i] % ALPHABET.length];
  return out;
}

/** Compendium UUID for an item in one of our packs. */
export const uuid = (pack, docId, type="Item") => `Compendium.${SYSTEM}.${pack}.${type}.${docId}`;

/** A content link enricher. */
export const link = (pack, docId, name, type="Item") => `@UUID[${uuid(pack, docId, type)}]{${name}}`;

/* -------------------------------------------- */
/*  Units                                       */
/* -------------------------------------------- */

/** ME5e: 5 ft = 2 m. */
export const metres = ft => {
  if ( (ft === null) || (ft === undefined) || (ft === "") ) return null;
  const m = Number(ft) * 0.4;
  return Number.isInteger(m) ? m : Math.round(m * 10) / 10;
};

/** Pounds → kilograms (rounded to 0.1). */
export const kilograms = lb => Math.round((Number(lb) || 0) * 0.45 * 10) / 10;

/* -------------------------------------------- */
/*  HTML                                        */
/* -------------------------------------------- */

const CONDITION_NAMES = {
  primed: "primed", lifted: "lifted", frozen: "frozen", targeting: "targeting", prone: "prone",
  grappled: "grappled", restrained: "restrained", stunned: "stunned", paralyzed: "paralyzed",
  poisoned: "poisoned", blinded: "blinded", deafened: "deafened", charmed: "charmed",
  frightened: "frightened", incapacitated: "incapacitated", invisible: "invisible", unconscious: "unconscious",
  indoctrinated: "indoctrinated", exhaustion: "exhaustion"
};

/**
 * Convert n7.world Vue-flavoured HTML into plain Foundry HTML.
 *  - `<me-distance length="30"/>` → "12 m" (adj → "12-meter")
 *  - `<me-condition id="primed" sub="force"/>` → "primed (force)"
 *  - `<me-weight amount="20"/>` → "9 kg"
 *  - Vuetify wrappers are unwrapped, source references dropped.
 * @param {string} html
 * @returns {string}
 */
export function cleanHTML(html="") {
  if ( !html ) return "";
  let s = String(html);
  s = s.replace(/<me-distance\b([^>]*?)\/?>(?:<\/me-distance>)?/g, (_, attrs) => {
    const a = parseAttrs(attrs);
    const len = Number(a.length ?? a[":length"] ?? 0);
    const large = "large" in a;
    const m = large ? Math.round(len * 1.6 * 10) / 10 : metres(len);
    const unit = large ? "km" : "m";
    if ( "override" in a ) return a.override.replace("{metric}", `${m} ${unit}`);
    if ( "numOnly" in a ) return `${m}`;
    if ( "adj" in a ) return `${m}-${large ? "kilometer" : "meter"}`;
    if ( "abbr" in a ) return `${m}${unit}`;
    return `${m} ${unit === "m" ? "meters" : "kilometers"}`.replace(/^1 meters/, "1 meter");
  });
  s = s.replace(/<me-condition\b([^>]*?)\/?>(?:<\/me-condition>)?/g, (_, attrs) => {
    const a = parseAttrs(attrs);
    const name = CONDITION_NAMES[a.id] ?? a.id;
    return `<em>${a.sub ? `${name} (${a.sub})` : name}</em>`;
  });
  s = s.replace(/<me-weight\b([^>]*?)\/?>(?:<\/me-weight>)?/g, (_, attrs) => `${kilograms(parseAttrs(attrs).amount)} kg`);
  s = s.replace(/<me-source-reference[^>]*>(<\/me-source-reference>)?/g, "");
  s = s.replace(/<v-alert[^>]*>/g, '<aside class="notable">').replace(/<\/v-alert>/g, "</aside>");
  s = s.replace(/<v-simple-table[^>]*>/g, "").replace(/<\/v-simple-table>/g, "");
  s = s.replace(/<template[^>]*>/g, "").replace(/<\/template>/g, "");
  s = s.replace(/<v-card[^>]*>/g, "<blockquote>").replace(/<\/v-card>/g, "</blockquote>");
  s = s.replace(/<\/?v-card-text[^>]*>/g, "");
  s = s.replace(/<\/?v-[a-z-]+[^>]*>/g, "");
  s = s.replace(/<a href="\/([^"]*)"/g, '<a href="https://n7.world/$1"');
  return s.trim();
}

/** Parse tag attributes (supports boolean attributes). */
function parseAttrs(str="") {
  const out = {};
  const re = /([:\w-]+)(?:\s*=\s*"([^"]*)"|\s*=\s*'([^']*)')?/g;
  let m;
  while ( (m = re.exec(str)) ) out[m[1]] = m[2] ?? m[3] ?? true;
  return out;
}

/** Plain text (for search & comparisons). */
export const text = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/* -------------------------------------------- */
/*  Document scaffolding                        */
/* -------------------------------------------- */

/** Standard `_stats` block. */
export const stats = () => ({
  coreVersion: CORE_VERSION, systemId: SYSTEM, systemVersion: SYSTEM_VERSION,
  createdTime: 1795651200000, modifiedTime: 1795651200000, lastModifiedBy: "me5ebuilder00000"
});

/** Source block (ME5e PM content is Open Game Content). */
export const source = (homebrew=false, author=null) => ({
  book: homebrew ? "ME5e HB" : "ME5e PM",
  page: "", custom: author ? `Homebrew by ${author}` : "",
  license: "OGL 1.0a", rules: "2014", revision: 1
});

/**
 * Item document shell.
 * @param {object} data
 * @returns {object}
 */
export function item({ _id, name, type, img, system, effects=[], flags={}, folder=null, sort=0 }) {
  return {
    _id, name, type, img: img ?? "icons/svg/item-bag.svg",
    system, effects, folder, sort, ownership: { default: 0 }, flags,
    _stats: stats(), _key: `!items!${_id}`
  };
}

/**
 * Active Effect shell for an item.
 * @param {string} itemId
 * @param {string} key
 * @param {object} data
 * @returns {object}
 */
export function effect(itemId, key, { name, img="icons/svg/aura.svg", changes=[], statuses=[], transfer=true, description="" }) {
  const _id = id("effect", itemId, key);
  return {
    _id, name, img, changes, statuses, transfer, disabled: false, description,
    duration: { startTime: null, seconds: null, combat: null, rounds: null, turns: null, startRound: null, startTurn: null },
    origin: null, tint: "#ffffff", type: "base", system: {}, flags: {}, sort: 0,
    _stats: stats(), _key: `!items.effects!${itemId}.${_id}`
  };
}

/* -------------------------------------------- */
/*  Writing                                     */
/* -------------------------------------------- */

/** Make a filesystem-safe slug. */
export const slug = str => String(str).toLowerCase().normalize("NFKD")
  .replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-");

/**
 * Write a document as YAML into `packs/_source/<pack>/<subdir>/<file>.yml`.
 * @param {string} pack
 * @param {object} doc
 * @param {string} [subdir]
 */
export function write(pack, doc, subdir="") {
  const dir = path.join(PACK_SRC, pack, subdir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(doc.name)}-${doc._id.slice(0, 4).toLowerCase()}.yml`);
  fs.writeFileSync(file, YAML.dump(doc, { lineWidth: 120, noRefs: true, sortKeys: false }));
}

/** Delete a pack source folder. */
export function resetPack(pack) {
  fs.rmSync(path.join(PACK_SRC, pack), { recursive: true, force: true });
}

/* -------------------------------------------- */
/*  Mappings                                    */
/* -------------------------------------------- */

export const ABILITY = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha" };

export const SKILL = {
  acrobatics: "acr", athletics: "ath", deception: "dec", electronics: "ele", engineering: "eng", history: "his",
  insight: "ins", intimidation: "itm", investigation: "inv", medicine: "med", perception: "prc",
  performance: "prf", persuasion: "per", science: "sci", "sleight-of-hand": "slt", stealth: "ste",
  survival: "sur", "vehicle-handling": "veh"
};

export const TOOL = {
  "armorsmiths-workbench": "armorsmith", "brewers-supplies": "brewer", "chemists-supplies": "chemist",
  "cooks-utensils": "cook", "disguise-kit": "disguise", "gaming-set": "gaming", "hacking-tools": "hacking",
  "medical-kit": "medical", "musical-instrument": "music", "painters-supplies": "painter",
  "starship-system-drive": "shipDrive", "starship-system-ews": "shipEws", "starship-system-helm": "shipHelm",
  "starship-system-navigation": "shipNav", "starship-system-ssc": "shipSsc", "starship-system-weapons": "shipWeapons",
  "tailors-tools": "tailor", "thieves-tools": "thief", "tinkers-tools": "tinker", vehicles: "vehicle",
  "weaponsmiths-workbench": "weaponsmith"
};

export const WEAPON_TYPE = {
  assault_rifle: "assaultRifle", heavy_pistol: "heavyPistol", shotgun: "shotgun", smg: "smg",
  sniper_rifle: "sniperRifle", melee: "melee", heavy_weapon: "heavyWeapon"
};

export const WEAPON_PROF = {
  assault_rifle: "ar", heavy_pistol: "hp", shotgun: "sg", smg: "smg", sniper_rifle: "sr", melee: "mel", heavy_weapon: "hw"
};

export const ARMOR_PROF = { light: "lgt", medium: "med", heavy: "hvy", shield: "shl" };

export const WEAPON_PROPERTY = {
  arc: "arc", "burst-fire": "burstFire", "double-tap": "doubleTap", finesse: "fin", heavy: "hvy",
  "hip-fire": "hipFire", light: "lgt", reach: "rch", recoil: "recoil", silent: "silent", special: "spc",
  thrown: "thr", "two-handed": "two", vented: "vented", versatile: "ver"
};

export const RARITY = {
  // ME5e rarity tiers (Player's Manual): common, uncommon, rare, spectre; "varies" for gear with variants.
  common: "common", uncommon: "uncommon", rare: "rare", spectre: "spectre", "very-rare": "spectre", very_rare: "spectre",
  varies: "varies"
};

export const DAMAGE_TYPE = t => ({ bleeding: "bleed", bleed: "bleed", hp: "healing", temp: "temphp" }[t] ?? t);

export const ACTIVATION = {
  action: "action", bonus_action: "bonus", "bonus-action": "bonus", reaction: "reaction",
  attack: "action", minute: "minute", hour: "hour", other: "special", special: "special", free: "special"
};

export const DURATION = { instant: "inst", round: "round", minute: "minute", hour: "hour", turn: "turn", day: "day" };

export const TEMPLATE = { sphere: "sphere", cone: "cone", cube: "cube", line: "line", cylinder: "cylinder", square: "square" };

export const RECOVERY = { short: "sr", long: "lr", day: "day" };
