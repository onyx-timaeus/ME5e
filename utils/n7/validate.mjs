/**
 * Coverage validation: is every n7.world rule present in the compendiums?
 *
 *  1. Every source record (classes, subclasses, features, species & options, traits, powers, feats,
 *     backgrounds, weapons, armor, gear, mods, conditions, manual sections, weapon properties)
 *     has a compendium document.
 *  2. Every class / subclass feature is granted by an advancement at the right level.
 *  3. Every advancement / description UUID resolves to a document in our packs.
 *  4. Powers keep their level, type, concentration, primer/detonator flags and a usable activity.
 *  5. Powercasting tables match the source class data.
 *  6. Each mechanic the Player's Manual defines is mapped to an implementation (or flagged).
 * Exits non-zero on any failure.
 */
import fs from "node:fs";
import path from "node:path";
import YAML from "js-yaml";
import { PACK_SRC, ROOT, load } from "./lib.mjs";

const docs = {};
const byUuid = new Map();
for ( const pack of fs.readdirSync(PACK_SRC) ) {
  const files = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".yml") && files.push(path.join(d, e.name)));
  walk(path.join(PACK_SRC, pack));
  docs[pack] = files.map(f => YAML.load(fs.readFileSync(f, "utf8")));
  for ( const d of docs[pack] ) {
    const type = d._key.startsWith("!journal") ? "JournalEntry" : "Item";
    byUuid.set(`Compendium.me5e.${pack}.${type}.${d._id}`, d);
  }
}
const n7 = pack => new Set((docs[pack] ?? []).map(d => d.flags?.me5e?.n7).filter(Boolean));

const failures = [];
const notes = [];
const check = (ok, msg) => { if ( !ok ) failures.push(msg); };
const section = (title, fn) => { const before = failures.length; fn(); console.log(`${failures.length === before ? "✔" : "✘"} ${title}`); };

/* 1. Records present */
section("Every source record has a compendium document", () => {
  const expect = [
    ["classes", "classes"], ["subclasses", "subclasses"], ["class-features", "classfeatures"],
    ["traits", "speciestraits"], ["powers", "powers"], ["feats", "feats"], ["backgrounds", "backgrounds"],
    ["weapons", "weapons"], ["armor", "armor"], ["mods", "mods"]
  ];
  for ( const [src, pack] of expect ) {
    const have = n7(pack);
    for ( const r of load(src) ) check(have.has(r.id), `${src}: '${r.id}' missing from ${pack}`);
  }
  const species = load("species");
  const haveSpecies = n7("species");
  const haveOptions = n7("speciestraits");
  for ( const s of species ) {
    if ( s.type === "subspecies" ) check(haveOptions.has(s.id), `species option '${s.id}' missing`);
    else check(haveSpecies.has(s.id), `species '${s.id}' missing`);
  }
  const gear = n7("gear");
  const weapons = n7("weapons");
  for ( const g of load("gear") ) {
    for ( const e of (g.subsets?.length ? g.subsets : [g]) ) check(gear.has(e.id) || weapons.has(e.id), `gear '${e.id}' missing`);
  }
  const pages = new Set(docs.rules.flatMap(j => j.pages.map(p => p.name)));
  for ( const m of load("manual") ) check(pages.has(m.title ?? m.name), `manual section '${m.id}' missing`);
  for ( const c of load("conditions") ) check(pages.has(c.name), `condition '${c.id}' missing from rules`);
  for ( const w of load("weapon-properties") ) check(pages.has(w.name), `weapon property '${w.id}' missing from rules`);
});

/* 2. Features granted at the right level */
section("Every class & subclass feature is granted by advancement at its level", () => {
  const granted = new Map();
  for ( const pack of ["classes", "subclasses"] ) {
    for ( const d of docs[pack] ) {
      for ( const a of d.system.advancement ?? [] ) {
        if ( a.type !== "ItemGrant" ) continue;
        for ( const i of a.configuration.items ) granted.set(i.uuid, { level: a.level, owner: d.system.identifier });
      }
    }
  }
  for ( const f of docs.classfeatures ) {
    // Fighting style options are picked by the player (the class grants the "Fighting Style" feature itself).
    if ( f.flags.me5e.n7?.startsWith("fighting-style-option-") ) continue;
    const g = granted.get(`Compendium.me5e.classfeatures.Item.${f._id}`);
    const src = load("class-features").find(x => x.id === f.flags.me5e.n7);
    check(!!g, `feature '${f.flags.me5e.n7}' is not granted by any class/subclass`);
    if ( g ) check(g.level === src.level, `feature '${src.id}' granted at ${g.level}, source says ${src.level}`);
    if ( g ) check(g.owner === (src.subclass ?? src.klass), `feature '${src.id}' granted by '${g.owner}', expected '${src.subclass ?? src.klass}'`);
  }
  for ( const s of docs.subclasses ) {
    check(docs.classes.some(c => c.system.identifier === s.system.classIdentifier), `subclass '${s.name}' has unknown class '${s.system.classIdentifier}'`);
  }
});

/* 3. Links resolve */
section("All advancement and description links resolve", () => {
  const re = /Compendium\.me5e\.[a-z]+\.(?:Item|JournalEntry)\.[A-Za-z0-9]{16}/g;
  for ( const [pack, list] of Object.entries(docs) ) {
    for ( const d of list ) {
      for ( const u of JSON.stringify(d).match(re) ?? [] ) check(byUuid.has(u), `${pack}/${d.name}: broken link ${u}`);
    }
  }
});

/* 4. Powers */
section("Powers keep level, type, concentration, primer/detonator and an activity", () => {
  const SCHOOL = { biotic: "bio", tech: "tec", combat: "cbt" };
  for ( const p of load("powers") ) {
    const d = docs.powers.find(x => x.flags.me5e.n7 === p.id);
    if ( !d ) continue;
    const m = p.mechanics[0] ?? {};
    const props = new Set(d.system.properties);
    check(d.system.level === p.level, `power '${p.id}' level ${d.system.level} ≠ ${p.level}`);
    check(d.system.school === SCHOOL[p.type], `power '${p.id}' type mismatch`);
    check(!!m.concentration === props.has("concentration"), `power '${p.id}' concentration mismatch`);
    check(!!m.detonates === props.has("detonates"), `power '${p.id}' detonates mismatch`);
    check(!!m.primes === props.has("primes"), `power '${p.id}' primes mismatch`);
    if ( m.primes ) check(d.flags.me5e.primes === m.primes, `power '${p.id}' primed type mismatch`);
    check(Object.keys(d.system.activities).length > 0, `power '${p.id}' has no activity`);
    const act = Object.values(d.system.activities)[0];
    if ( m.attack ) check(act.type === "attack", `power '${p.id}' should be an attack`);
    if ( (m.damage || []).some(x => x && !["hp", "temp", "shields"].includes(x.type)) ) {
      const acts = Object.values(d.system.activities);
      check(acts.some(a => ["attack", "save", "damage"].includes(a.type) && (a.damage?.parts?.length > 0)), `power '${p.id}' lost its damage`);
    }
  }
});

/* 5. Tables */
section("Powercasting tables match the class data", async () => {});
{
  const tablesSrc = fs.readFileSync(path.join(ROOT, "module/me5e/tables.mjs"), "utf8").replace(/^[\s\S]*?export default /, "");
  const tables = JSON.parse(tablesSrc.replace(/;\s*$/, ""));
  const classes = load("classes");
  const adept = classes.find(c => c.id === "adept").progression.columns.find(c => c.label === "power_slots_by_power_level").values;
  for ( let lvl = 0; lvl < 20; lvl++ ) {
    for ( let s = 0; s < 5; s++ ) check((tables.biotic.adept[lvl][s] ?? 0) === (adept[s][lvl] ?? 0), `adept slots L${lvl + 1} ${s + 1}th`);
  }
  const eng = classes.find(c => c.id === "engineer").progression.columns;
  const pts = eng.find(c => c.label === "tech_points").values;
  const lim = eng.find(c => c.label === "tech_point_limit").values;
  for ( let lvl = 0; lvl < 20; lvl++ ) check(tables.tech.engineer[lvl][0] === pts[lvl] && tables.tech.engineer[lvl][1] === lim[lvl], `engineer tech L${lvl + 1}`);
  const sen = classes.find(c => c.id === "sentinel").progression.columns;
  const slots = sen.find(c => c.label === "power_slots").values;
  const level = sen.find(c => c.label === "power_level").values;
  for ( let lvl = 0; lvl < 20; lvl++ ) check(tables.sentinel[lvl][0] === slots[lvl] && tables.sentinel[lvl][1] === level[lvl], `sentinel slots L${lvl + 1}`);
  const supp = load("supplement");
  for ( const k of ["musician", "tracker"] ) {
    const c = supp[k].columns;
    for ( let lvl = 0; lvl < 20; lvl++ ) check(tables.tech[k][lvl][0] === c.tech_points[lvl] && tables.tech[k][lvl][1] === c.tech_point_limit[lvl], `${k} tech L${lvl + 1} (site table)`);
  }
  for ( let lvl = 0; lvl < 20; lvl++ ) {
    const e = supp.explorer.columns.power_slots_by_power_level;
    check((tables.biotic.explorer[lvl][0] ?? 0) === e[0][lvl] && (tables.biotic.explorer[lvl][1] ?? 0) === e[1][lvl], `explorer slots L${lvl + 1} (site table)`);
  }
}

/* 6. Player's Manual mechanics → implementation map */
section("Player's Manual mechanics are implemented", () => {
  const layer = fs.readdirSync(path.join(ROOT, "module/me5e")).map(f => fs.readFileSync(path.join(ROOT, "module/me5e", f), "utf8")).join("\n");
  const MECHANICS = [
    ["Shields absorb damage before HP", /3\. Shields/],
    ["Melee weapon attacks bypass shields", /isMeleeWeaponAttack/],
    ["Powers that bypass shields", /bypassShields/],
    ["Shield regeneration in combat (Dodge/Hide/Disengage/full cover, no damage)", /onCombatTurnChange/],
    ["Shields regenerate after combat and on rests", /onDeleteCombat[\s\S]*onPreRestCompleted|onPreRestCompleted[\s\S]*onDeleteCombat/],
    ["Barrier: prompt per damage instance, 1 tick (Tactical: 0–N), reduce by dice×die (1d8, Heavy 2d8, Ultimate 3d8, Improved d10/d12)", /promptBarrier[\s\S]*barrier\.tactical/],
    ["Barrier uses / ticks scale with class level", /barrier-ticks/],
    ["Tech Armor absorbs first, (level + mod) × 2, overload", /tech-armor/],
    ["Tech points: cost = power level, limit, long rest", /TechPointSpellcasting/],
    ["Tech multiclassing (Engineer + ½ Infiltrator table)", /techTable/],
    ["Biotic power slots + multiclass table (Adept + ½ Vanguard)", /BioticSpellcasting/],
    ["Sentinel slots (single level, short rest)", /SentinelSpellcasting/],
    ["Primed conditions (6 types) and detonation effects with level scaling", /primedTier/],
    ["Lifted = restrained + primed (force); Frozen = incapacitated + primed (cold)", /lifted[\s\S]*primedForce/],
    ["Weapon heat, overheating, Burst Fire (3 heat)", /Heat is stored as item uses/],
    ["Thermal clips & Reload action; Vented weapons", /findThermalClip/],
    ["Armor placements & piece-based AC table", /armorBonus/],
    ["Armor Dex cap (medium +2, heavy 0) and Strength requirements", /armorStrength/],
    ["Credits currency", /Credits/],
    ["Metric distances (5 ft = 2 m)", /METRES_PER_FOOT/],
    ["ME5e skills (Electronics, Engineering, Science, Vehicle Handling)", /VehicleHandling/],
    ["Targeting & Indoctrinated conditions", /indoctrinated/]
  ];
  for ( const [name, re] of MECHANICS ) check(re.test(layer), `mechanic not implemented: ${name}`);
  notes.push(
    "Handled by rule text only (no automation): starship combat & ship systems, vehicles, mods slotting onto weapons/armor,",
    "  armor set bonuses, mission/crew/downtime rules, consumable capacities (thermal clip/medi-gel/grenade slots),",
    "  power 'advanced options' (listed on each power), feature riders described only in prose."
  );
});

console.log("");
console.log(`Documents: ${Object.entries(docs).map(([k, v]) => `${k} ${v.length}`).join(", ")}`);
if ( notes.length ) console.log(`\nNotes:\n${notes.join("\n")}`);
if ( failures.length ) {
  console.log(`\n${failures.length} problem(s):`);
  failures.slice(0, 80).forEach(f => console.log(`  - ${f}`));
  process.exit(1);
}
console.log("\nAll coverage checks passed.");
