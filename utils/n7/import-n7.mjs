/**
 * n7.world (Mass Effect 5e v1.4.4) → Foundry compendium source converter.
 *
 * Reads `utils/n7/data/*.json` and writes YAML into `packs/_source/<pack>/` plus the generated
 * powercasting tables `module/me5e/tables.mjs`. Run with `npm run build:n7`, then `npm run build:db`.
 *
 * Content is converted for play: advancement (hit points, proficiencies, features, subclasses,
 * ASIs, scale values, powercasting), power activities (attacks, saves, damage, healing, scaling),
 * uses & recovery, weapon heat, armor placement & shields, simple trait effects. Feature text that
 * the n7 data only describes in prose stays as description — nothing is invented.
 */
import fs from "node:fs";
import path from "node:path";
import {
  ABILITY, ACTIVATION, ARMOR_PROF, DAMAGE_TYPE, DURATION, RARITY, RECOVERY, ROOT, SKILL, TEMPLATE, TOOL,
  WEAPON_PROF, WEAPON_PROPERTY, WEAPON_TYPE, cleanHTML, effect, id, item, kilograms, link, load, metres,
  resetPack, slug, source, stats, text, uuid, write
} from "./lib.mjs";
import { BURST_TYPES, burstActivityData, doubleTapActivityData } from "../../module/me5e/burst-fire.mjs";

const PACKS = ["classes", "subclasses", "classfeatures", "species", "speciestraits", "powers", "feats",
  "backgrounds", "weapons", "armor", "gear", "mods", "rules"];

const DATA = {
  classes: load("classes"), subclasses: load("subclasses"), features: load("class-features"),
  species: load("species"), traits: load("traits"), powers: load("powers"), feats: load("feats"),
  backgrounds: load("backgrounds"), weapons: load("weapons"), armor: load("armor"), mods: load("mods"),
  gear: load("gear"), conditions: load("conditions"), manual: load("manual"), manualIndex: load("manual-index"),
  weaponProperties: load("weapon-properties"), progression: load("character-progression"),
  supplement: load("supplement"), setBonuses: load("set-bonuses")
};
const TOOL_PROFS = load("tool-profs");

const report = { counts: {}, warnings: [] };
const warn = msg => report.warnings.push(msg);
const count = pack => report.counts[pack] = (report.counts[pack] ?? 0) + 1;
const emit = (pack, doc, subdir) => {
  // Effects show the feature's description on hover (Effects tab) unless they have their own.
  for ( const e of doc.effects ?? [] ) if ( !e.description ) e.description = doc.system?.description?.value ?? "";
  write(pack, doc, subdir); count(pack); return doc;
};
const ordinal = n => `${n}${["th", "st", "nd", "rd"][((n % 100) - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th"}`;
const capital = s => s ? s[0].toUpperCase() + s.slice(1) : s;

const IMG = {
  adept: "systems/me5e/icons/me5e/class-adept.svg",
  engineer: "systems/me5e/icons/me5e/class-engineer.svg",
  experiment: "icons/magic/life/heart-cross-strong-flame-purple-orange.webp",
  explorer: "systems/me5e/icons/me5e/class-explorer.svg",
  infiltrator: "systems/me5e/icons/me5e/class-infiltrator.svg",
  musician: "icons/tools/instruments/harp-yellow-teal.webp",
  sentinel: "systems/me5e/icons/me5e/class-sentinel.svg",
  soldier: "systems/me5e/icons/me5e/class-soldier.svg",
  tracker: "icons/creatures/mammals/wolf-howl-moon-black.webp",
  vanguard: "systems/me5e/icons/me5e/class-vanguard.svg",
  feature: "icons/sundries/documents/document-sealed-signatures-red.webp",
  species: "icons/environment/people/group.webp",
  trait: "icons/magic/symbols/runes-star-pentagon-blue.webp",
  biotic: "systems/me5e/icons/me5e/power-biotic.svg",
  tech: "systems/me5e/icons/me5e/power-tech.svg",
  combat: "systems/me5e/icons/me5e/power-combat.svg",
  feat: "icons/sundries/books/book-red-exclamation.webp",
  background: "icons/environment/settlement/city-night.webp",
  weapon: "systems/me5e/icons/me5e/heavy-pistol.svg",
  weaponType: { heavy_pistol: "systems/me5e/icons/me5e/heavy-pistol.svg", smg: "systems/me5e/icons/me5e/smg.svg", assault_rifle: "systems/me5e/icons/me5e/assault-rifle.svg",
    sniper_rifle: "systems/me5e/icons/me5e/sniper-rifle.svg", shotgun: "systems/me5e/icons/me5e/shotgun.svg", melee: "systems/me5e/icons/me5e/melee.svg", heavy_weapon: "systems/me5e/icons/me5e/heavy-weapon.svg" },
  melee: "systems/me5e/icons/me5e/melee.svg",
  armor: { head: "systems/me5e/icons/me5e/armor-head.svg", chest: "systems/me5e/icons/me5e/armor-chest.svg", arms: "systems/me5e/icons/me5e/armor-arms.svg", legs: "systems/me5e/icons/me5e/armor-legs.svg",
    body: "systems/me5e/icons/me5e/armor-body.svg" },
  mod: "systems/me5e/icons/me5e/mod-armor.svg",
  modWeapon: "systems/me5e/icons/me5e/mod-weapon.svg",
  gear: "systems/me5e/icons/me5e/device.svg",
  gearType: { omni_tool_program: "systems/me5e/icons/me5e/omni-program.svg", device: "systems/me5e/icons/me5e/shield-generator.svg", shield: "systems/me5e/icons/me5e/riot-shield.svg", tool: "systems/me5e/icons/me5e/tool.svg" },
  clip: "systems/me5e/icons/me5e/thermal-clip.svg",
  grenade: "systems/me5e/icons/me5e/grenade.svg",
  medigel: "systems/me5e/icons/me5e/medi-gel.svg",
  omnigel: "systems/me5e/icons/me5e/omni-gel.svg",
  ammo: "systems/me5e/icons/me5e/ammo.svg",
  rules: "icons/sundries/books/book-embossed-blue.webp"
};

/* -------------------------------------------- */
/*  Shared builders                             */
/* -------------------------------------------- */

/** A blank-ish activity of the given type. */
function activity(type, key, data={}) {
  const _id = id("activity", key, type).slice(0, 16);
  return {
    _id, type, name: data.name ?? "", img: data.img ?? "", sort: data.sort ?? 0,
    activation: { type: data.activation ?? "", value: data.activationValue ?? null, condition: data.condition ?? "", override: false },
    consumption: { targets: data.consume ?? [], scaling: { allowed: data.scaling ?? false, max: "" }, spellSlot: data.spellSlot ?? true },
    description: { chatFlavor: "" },
    duration: { units: "inst", concentration: false, override: false },
    effects: data.effects ?? [],
    range: { override: false },
    target: { prompt: true, override: false, template: { contiguous: false, units: "m" }, affects: { choice: false } },
    uses: { spent: 0, recovery: [], max: "" },
    visibility: { level: { min: null, max: null } },
    flags: data.flags ?? {},
    ...data.extra
  };
}

/** Item uses from an n7 resource definition. */
function uses(resource, { scale }={}) {
  if ( !resource ) return { max: "", spent: 0, recovery: [] };
  const recovery = [];
  const period = RECOVERY[resource.reset];
  if ( period ) recovery.push({ period, type: "recoverAll" });
  const m = resource.max;
  let max = "1";
  if ( scale ) max = scale;
  else if ( !m ) max = "1";
  else if ( m.type === "flat" ) max = String(m.value);
  else if ( m.type === "proficiency" ) max = "@prof";
  else if ( m.type === "mod" ) max = `max(@abilities.${m.value}.mod, ${m.min ?? 1})`;
  else if ( m.type === "powercastingMod" ) max = "max(@attributes.spell.mod, 1)";
  else if ( m.type === "level" ) max = `max(floor(@classes.${m.value}.levels * ${m.multiplier ?? 1}), ${m.min ?? 1})`;
  else if ( m.type === "progressive" ) max = `@scale.${m.limit}.${slug(resource.id)}`;
  else max = "1";
  return { max, spent: 0, recovery };
}

/** Activation type for a feature mechanic. */
const featureActivation = type => ({ action: "action", "bonus-action": "bonus", reaction: "reaction" }[type] ?? "");

/* -------------------------------------------- */
/*  Class features                              */
/* -------------------------------------------- */

const featureIds = {};

/**
 * Natural-armor alternatives and conditional AC bonuses, read by the ME5e AC calc (module/me5e/armor.mjs).
 * @param {object[]} mechanics
 * @param {string} html  Feature text: species natural armor competes with worn armor, class versions need no armor.
 * @returns {object}     Flags to merge into `flags.me5e`.
 */
function acFlags(mechanics=[], html="") {
  const out = {};
  for ( const m of mechanics ) {
    if ( m.type === "natural-armor" ) {
      const competes = /would leave you with a lower AC/i.test(text(html));
      out.naturalArmor = { base: m.base ?? 10, mod: m.mod ?? null, unarmored: !competes };
    } else if ( (m.type === "ac") && (m.condition || m.limit) ) {
      out.acBonus = {
        flat: m.bonus?.type === "flat" ? m.bonus.value : 0,
        mod: m.bonus?.type === "mod" ? m.bonus.value : null,
        armor: Array.isArray(m.limit) ? m.limit[0] : null,
        barrier: m.condition === "barrier-active"
      };
    }
  }
  return out;
}

/** Class features that change how barrier ticks work (Active Effects on `system.me5e.barrier`). */
const BARRIER_EFFECTS = {
  "heavy-barrier": [{ key: "system.me5e.barrier.dice", mode: 4, value: "2" }],
  "ultimate-barrier": [{ key: "system.me5e.barrier.dice", mode: 4, value: "3" }],
  "improved-barrier-1": [{ key: "system.me5e.barrier.die", mode: 5, value: "d10", priority: 20 }],
  "improved-barrier-2": [{ key: "system.me5e.barrier.die", mode: 5, value: "d12", priority: 30 }],
  "tactical-barrier": [{ key: "system.me5e.barrier.tactical", mode: 5, value: "true" }]
};

/**
 * Convert a class or subclass feature.
 * @param {object} f
 * @returns {object}
 */
function convertFeature(f) {
  const _id = id("classfeature", f.id);
  featureIds[f.id] = { _id, name: f.name, level: f.level };
  const klass = DATA.classes.find(c => c.id === f.klass);
  const subclass = f.subclass ? DATA.subclasses.find(s => s.id === f.subclass) : null;
  const isBarrier = f.id.startsWith("barrier-");
  const identifier = isBarrier ? "barrier" : f.id;

  const mechanics = f.mechanics ?? [];
  const usable = mechanics.find(m => ["action", "bonus-action", "reaction"].includes(m.type) || m.resource);
  let itemUses = uses(usable?.resource);
  const activities = {};
  let effects = [];

  if ( isBarrier ) {
    itemUses = { max: `@scale.${f.klass}.barrier-uses`, spent: 0, recovery: [{ period: "sr", type: "recoverAll" }] };
    const a = activity("utility", f.id, {
      name: "Raise Barrier", activation: "bonus", condition: "or action",
      consume: [{ type: "itemUses", target: "", value: "1", scaling: {} }]
    });
    // Manual roll of one tick's damage reduction (incoming damage also prompts automatically).
    const t = activity("utility", `${f.id}-tick`, {
      name: "Barrier Tick", activation: "special", condition: "when you take damage", sort: 1, spellSlot: false,
      consume: [{ type: "attribute", target: "me5e.barrier.value", value: "1", scaling: {} }],
      extra: { roll: { formula: "@me5e.barrier.formula", name: "Barrier reduction", prompt: false, visible: true } }
    });
    activities[a._id] = a;
    activities[t._id] = t;
  } else if ( f.id === "tech-armor" ) {
    itemUses = { max: "2", spent: 0, recovery: [{ period: "lr", type: "recoverAll" }] };
    const a = activity("utility", f.id, {
      name: "Activate Tech Armor", activation: "bonus", condition: "or reaction to taking damage",
      consume: [{ type: "itemUses", target: "", value: "1", scaling: {} }]
    });
    const o = activity("save", `${f.id}-overload`, {
      name: "Overload Tech Armor", activation: "action", sort: 1,
      extra: {
        damage: { onSave: "half", parts: [{ custom: { enabled: true, formula: "@me5e.techArmor.value" }, types: ["force"], number: null, denomination: null, bonus: "", scaling: { mode: "" } }] },
        save: { ability: ["con"], dc: { calculation: "spellcasting", formula: "" } },
        target: { prompt: true, override: true, template: { type: "radius", size: "4", units: "m", contiguous: false }, affects: { type: "creature", choice: false } }
      }
    });
    activities[a._id] = a;
    activities[o._id] = o;
  } else if ( usable && (featureActivation(usable.type) || usable.resource) ) {
    const hasUses = itemUses.max && usable.resource;
    const a = activity("utility", f.id, {
      name: usable.name ?? f.name, activation: featureActivation(usable.type) || "action",
      consume: hasUses ? [{ type: "itemUses", target: "", value: "1", scaling: {} }] : []
    });
    activities[a._id] = a;
  }

  // Simple passive mechanics as Active Effects. Class features also grant armor / weapon proficiencies this way
  // (traits and feats use Trait advancements).
  effects = traitEffects(_id, f.name, mechanics);
  const profChanges = mechanics.flatMap(m => (m.type === "armor") && ARMOR_PROF[m.value]
    ? [{ key: "system.traits.armorProf.value", mode: 2, value: ARMOR_PROF[m.value] }]
    : (m.type === "weapon") && WEAPON_PROF[m.value] ? [{ key: "system.traits.weaponProf.value", mode: 2, value: WEAPON_PROF[m.value] }] : []);
  if ( profChanges.length ) {
    if ( effects.length ) effects[0].changes.push(...profChanges);
    else effects.push(effect(_id, "passive", { name: f.name, img: IMG.feature, changes: profChanges, transfer: true }));
  }
  if ( BARRIER_EFFECTS[f.id] ) effects.push(effect(_id, "barrier", { name: f.name, img: IMG.feature, changes: BARRIER_EFFECTS[f.id], transfer: true }));

  const requirements = subclass ? `${subclass.name} ${f.level}` : `${klass?.name ?? capital(f.klass)} ${f.level}`;
  const doc = item({
    _id, name: f.name, type: "feat", img: IMG.feature, effects,
    flags: { me5e: { n7: f.id, ...acFlags(mechanics, f.html), ...sitFlag(mechanics) } },
    system: {
      description: { value: cleanHTML(f.html), chat: "" },
      source: source(!!(subclass?.author || klass?.homebrew), subclass?.author ?? klass?.author),
      identifier, requirements,
      type: { value: "class", subtype: f.id.startsWith("fighting-style") ? "fightingStyle" : "" },
      uses: itemUses, activities, properties: [], advancement: [],
      prerequisites: { level: f.level, items: [], repeatable: false }
    }
  });
  if ( !isBarrier ) addBarrierCost(doc.system.activities, f.html);
  return emit("classfeatures", doc, subclass ? `${f.klass}/${f.subclass}` : f.klass);
}

/**
 * Fighting styles (and Path of War's improved styles) as one feat per option, so the chosen style can be added to a
 * character with its effect. n7 lists all options inside the class feature's text.
 */
const FIGHTING_STYLE_CHANGES = {
  "assault": [{ key: "system.me5e.burst.dc", mode: 2, value: "+ 2" }],
  "improved-assault": [{ key: "system.me5e.burst.perTarget", mode: 2, value: "1" }],
  "brawler": [{ key: "system.bonuses.mwak.damage", mode: 2, value: "+ @prof" }],
  "defense": [{ key: "system.attributes.ac.bonus", mode: 2, value: "+ 1" }],
  "improved-defense": [{ key: "system.attributes.ac.bonus", mode: 2, value: "+ 1" }]
};
function convertFightingStyles() {
  const seen = new Map();
  for ( const f of DATA.features ) {
    if ( !f.id.startsWith("fighting-style") && (f.id !== "improved-style") ) continue;
    const improved = f.id === "improved-style";
    for ( const m of String(f.html).matchAll(/<p><strong>(.*?)<\/strong>\s*:?\s*([\s\S]*?)<\/p>/g) ) {
      const name = m[1].trim().replace(/[.:]$/, "");
      const key = slug(name).replace(/^the-/, "");
      const entry = seen.get(key) ?? { name, html: `<p>${m[2].trim()}</p>`, improved, sources: [] };
      entry.sources.push(f.subclass ? `${capital(f.klass)} (${f.subclass})` : capital(f.klass));
      seen.set(key, entry);
    }
  }
  for ( const [key, s] of seen ) {
    const _id = id("fightingstyle", key);
    const label = `${s.improved ? "Improved Style" : "Fighting Style"}: ${s.name.replace(/^Improved /, "")}`;
    const changes = FIGHTING_STYLE_CHANGES[key] ?? [];
    const doc = item({
      _id, name: label, type: "feat", img: IMG.feature,
      effects: changes.length ? [effect(_id, "style", { name: label, img: IMG.feature, changes, transfer: true })] : [],
      flags: { me5e: { n7: `fighting-style-option-${key}` } },
      system: {
        description: { value: cleanHTML(s.html), chat: "" }, source: source(), identifier: `fighting-style-${key}`,
        requirements: s.sources.join(", "),
        type: { value: "class", subtype: "fightingStyle" }, uses: { max: "", spent: 0, recovery: [] }, activities: {},
        properties: [], advancement: [], prerequisites: { level: null, items: [], repeatable: false }
      }
    });
    emit("classfeatures", doc, "fighting-styles");
  }
}

/* -------------------------------------------- */
/*  Trait / mechanic effects                    */
/* -------------------------------------------- */

/**
 * Turn simple n7 mechanics into Active Effect changes.
 * @param {string} itemId
 * @param {string} name
 * @param {object[]} mechanics
 * @returns {object[]}
 */
const ABILITY_KEY = v => ({ ...ABILITY, str: "str", dex: "dex", con: "con", int: "int", wis: "wis", cha: "cha" })[v] ?? null;

/**
 * Situational advantage / disadvantage the sheet shows next to the roll without applying it (dnd5e cannot know
 * whether a check "relies on sight"). [{ key: "skills.prc" | "abilities.con.save" | "saves" | "init", mode, note }]
 * @param {object[]} mechanics
 * @returns {object[]}
 */
function situational(mechanics=[]) {
  const out = [];
  const clean = n => text(String(n ?? "")).replace(/\s+/g, " ").trim();
  for ( const m of mechanics ) {
    const e = m.effect ?? {};
    if ( !["advantage", "disadvantage"].includes(e.type) ) continue;
    const mode = e.type === "advantage" ? 1 : -1;
    if ( m.type === "skill-check" && e.note ) {
      const skills = [].concat(m.value ?? []).map(v => SKILL[v]).filter(Boolean);
      if ( skills.length ) for ( const k of skills ) out.push({ key: `skills.${k}`, mode, note: clean(e.note) });
      else out.push({ key: "checks", mode, note: clean(e.note) });
    } else if ( m.type === "saving-throw" && (e.note || m.against || m.note) ) {
      const against = [].concat(m.against ?? []).map(c => game_condition(c)).join(", ");
      const note = clean(e.note || m.note || (against ? `against ${against}` : ""));
      const abilities = [].concat(m.value ?? []).map(ABILITY_KEY).filter(Boolean);
      if ( abilities.length ) for ( const a of abilities ) out.push({ key: `abilities.${a}.save`, mode, note });
      else out.push({ key: "saves", mode, note });
    }
  }
  return out;
}
const game_condition = c => capital(String(c));
const sitFlag = mechanics => { const s = situational(mechanics); return s.length ? { situational: s } : {}; };

function traitEffects(itemId, name, mechanics=[]) {
  const changes = [];
  const ADD = 2;
  const UPGRADE = 4;
  for ( const m of mechanics ) {
    const note = m.note ?? "";
    switch ( m.type ) {
      case "resistance":
        if ( m.value && (m.value !== "fall") ) changes.push({ key: "system.traits.dr.value", mode: ADD, value: DAMAGE_TYPE(m.value) });
        break;
      case "immunity":
        changes.push({ key: "system.traits.di.value", mode: ADD, value: DAMAGE_TYPE(m.value) });
        break;
      case "vulnerability":
        changes.push({ key: "system.traits.dv.value", mode: ADD, value: DAMAGE_TYPE(m.value) });
        break;
      case "condition-immunity":
        if ( m.value && (m.value !== "disease") ) changes.push({ key: "system.traits.ci.value", mode: ADD, value: m.value });
        break;
      case "sense":
        for ( const sense of [].concat(m.sense ?? []) ) {
          if ( m.distance && ["darkvision", "blindsight", "tremorsense", "truesight"].includes(sense) ) {
            changes.push({ key: `system.attributes.senses.ranges.${sense}`, mode: UPGRADE, value: String(metres(m.distance)) });
          }
        }
        break;
      case "ac":
        // Conditional bonuses (armor type, active barrier) are evaluated by the ME5e AC calc via `acFlags`.
        if ( (m.bonus?.type === "flat") && !m.condition && !m.limit ) changes.push({ key: "system.attributes.ac.bonus", mode: ADD, value: `+${m.bonus.value}` });
        break;
      case "hp":
        // + n HP per character level, or per level in one class ("value": "adept").
        if ( (m.bonus?.type === "level") && m.bonus.value ) changes.push({ key: "system.attributes.hp.bonuses.overall", mode: ADD, value: `+ ${m.bonus.multiplier ?? 1} * @classes.${m.bonus.value}.levels` });
        else if ( m.bonus?.type === "level" ) changes.push({ key: "system.attributes.hp.bonuses.level", mode: ADD, value: String(m.bonus.multiplier ?? 1) });
        break;
      case "initiative":
        {
          const b = m.effect?.bonus ?? m.effect?.value;
          if ( (m.effect?.type === "bonus") && (b?.type === "proficiency") ) changes.push({ key: "system.attributes.init.bonus", mode: ADD, value: "+ @prof" });
          else if ( (m.effect?.type === "bonus") && (b?.type === "flat") ) changes.push({ key: "system.attributes.init.bonus", mode: ADD, value: `+ ${b.value}` });
          else if ( (m.effect?.type === "bonus") && (b?.type === "mod") && ABILITY_KEY(b.value) ) changes.push({ key: "system.attributes.init.bonus", mode: ADD, value: `+ @abilities.${ABILITY_KEY(b.value)}.mod` });
          else if ( m.effect?.type === "advantage" ) changes.push({ key: "system.attributes.init.roll.mode", mode: ADD, value: "1" });
          else if ( m.effect?.type === "disadvantage" ) changes.push({ key: "system.attributes.init.roll.mode", mode: ADD, value: "-1" });
        }
        break;
      case "speed-bonus":
        for ( const v of m.value ?? [] ) {
          if ( m.bonus?.type === "flat" ) changes.push({ key: `system.attributes.movement.${v}`, mode: ADD, value: String(metres(m.bonus.value)) });
        }
        break;
      // Advantage / disadvantage that always applies becomes a roll mode; situational ones ("on checks that rely
      // on sight", "against being blinded") are listed in flags.me5e.situational instead (see `situational`).
      case "skill-check": {
        const skills = [].concat(m.value ?? []).map(v => SKILL[v]).filter(Boolean);
        const e = m.effect ?? {};
        if ( ["advantage", "disadvantage"].includes(e.type) && !e.note ) {
          for ( const k of skills ) changes.push({ key: `system.skills.${k}.roll.mode`, mode: ADD, value: e.type === "advantage" ? "1" : "-1" });
        } else if ( (e.type === "bonus") && (e.bonus?.type === "mod") && ABILITY_KEY(e.bonus.value) ) {
          for ( const k of skills ) changes.push({ key: `system.skills.${k}.bonuses.check`, mode: ADD, value: `+ @abilities.${ABILITY_KEY(e.bonus.value)}.mod` });
        }
        break;
      }
      case "saving-throw": {
        const e = m.effect ?? {};
        const abilities = [].concat(m.value ?? []).map(ABILITY_KEY).filter(Boolean);
        if ( ["advantage", "disadvantage"].includes(e.type) && !e.note && !m.against && !m.note ) {
          for ( const a of abilities ) changes.push({ key: `system.abilities.${a}.save.roll.mode`, mode: ADD, value: e.type === "advantage" ? "1" : "-1" });
        }
        break;
      }
      case "passive":
        for ( const v of [].concat(m.value ?? []) ) {
          if ( SKILL[v] && (m.bonus?.type === "flat") ) changes.push({ key: `system.skills.${SKILL[v]}.bonuses.passive`, mode: ADD, value: `+ ${m.bonus.value}` });
        }
        break;
      case "half-proficiency":
        changes.push({ key: "flags.dnd5e.jackOfAllTrades", mode: 5, value: "true" });
        break;
      case "nullify-armor-str-restriction":
        changes.push({ key: "flags.me5e.ignoreArmorStrength", mode: 5, value: "true" });
        break;
      default:
        break;
    }
    void note;
  }
  if ( !changes.length ) return [];
  return [effect(itemId, "passive", { name, img: IMG.trait, changes, transfer: true })];
}

/* -------------------------------------------- */
/*  Powers                                      */
/* -------------------------------------------- */

const powerIds = {};
const POWER_SCHOOL = { biotic: "bio", tech: "tec", combat: "cbt" };
const POWER_METHOD = { biotic: "spell", tech: "tech", combat: "atwill" };

/** Damage part from an n7 damage entry. */
function damagePart(d, { scaleNumber=0, scaleMode="" }={}) {
  const type = DAMAGE_TYPE(d.type);
  const bonus = [];
  if ( d.mod === "pc" ) bonus.push("@mod");
  else if ( d.mod ) bonus.push(`@abilities.${d.mod}.mod`);
  if ( d.bonus?.type === "flat" ) bonus.push(String(d.bonus.value));
  if ( typeof d.dieCount === "object" ) {
    // Barrier-tick based dice (Nova): formula driven.
    // X = barrier ticks spent by this use (recorded at consumption time, see module/me5e/defenses.mjs).
    return { custom: { enabled: true, formula: `(@me5e.barrier.spent)${d.dieType ? `d${d.dieType}` : "d8"}` }, types: [type], number: null, denomination: null, bonus: "",
      scaling: { mode: "whole", number: null, formula: `1d${d.dieType ?? 8}` } };
  }
  if ( !d.dieCount ) {
    return { custom: { enabled: true, formula: bonus.join(" + ") || "0" }, types: [type], number: null, denomination: null, bonus: "", scaling: { mode: "" } };
  }
  return {
    number: d.dieCount, denomination: d.dieType, bonus: bonus.join(" + "), types: [type],
    custom: { enabled: false, formula: "" },
    scaling: scaleNumber ? { mode: scaleMode || "whole", number: scaleNumber, formula: "" } : { mode: "", number: null, formula: "" }
  };
}

/**
 * Convert a power.
 * @param {object} p
 * @returns {object}
 */
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, a: 1, an: 1 };

/**
 * Barrier tick cost stated in a feature / power text, as a dnd5e consumption target on the actor attribute.
 * "Expend all of your remaining barrier ticks" → all; "expend up to 3 barrier ticks" → 1, scalable to 3;
 * "spend 2 barrier ticks" / "remove 1 barrier tick" → that many.
 * @param {string} html
 * @returns {{ target: object, scaling: object|null }|null}
 */
function barrierTickCost(html) {
  const t = text(html).toLowerCase();
  if ( /(expend|consum|spend|use)\w* (all of )?your remaining barrier ticks|spend all barrier ticks/.test(t) ) {
    return { target: { type: "attribute", target: "me5e.barrier.value", value: "@me5e.barrier.value", scaling: {} }, scaling: null };
  }
  const upTo = t.match(/(?:expend|spend|use) up to (\d+|one|two|three|four|five) barrier ticks?/);
  if ( upTo ) {
    const n = Number(upTo[1]) || NUMBER_WORDS[upTo[1]] || 1;
    return { target: { type: "attribute", target: "me5e.barrier.value", value: "1", scaling: { mode: "amount", formula: "1" } }, scaling: { allowed: true, max: String(n) } };
  }
  const m = t.match(/(?:expend|spend|use|remove) ([1-9]|one|two|three|four|five|a|an) barrier ticks?/);
  if ( !m ) return null;
  const n = Number(m[1]) || NUMBER_WORDS[m[1]] || 1;
  return { target: { type: "attribute", target: "me5e.barrier.value", value: String(n), scaling: {} }, scaling: null };
}

/** Add the barrier tick cost to the first activity of an item (features & powers). */
function addBarrierCost(activities, html) {
  const cost = barrierTickCost(html);
  const first = Object.values(activities)[0];
  if ( !cost || !first ) return;
  first.consumption ??= { targets: [], scaling: { allowed: false, max: "" }, spellSlot: true };
  first.consumption.targets = [...(first.consumption.targets ?? []), cost.target];
  if ( cost.scaling ) first.consumption.scaling = cost.scaling;
}

/** Advancements whose effect is only text but maps onto structured changes. */
const ADV_EXTRA = {
  "annihilation-field/phasic": { bypassShields: true },
  "barrier-detonation/shaped-lift": { shapes: ["sphere", "cone", "cube", "cylinder", "line"] },
  "phase-disruptor/improved-damage": { dieType: 6 },
  "guidance/improved-tap": { dieType: 10 }
};

/** n7 advancement text with distance / weight tags turned into plain text. */
function cleanAdvText(t) {
  return String(t)
    .replace(/<me-distance length="(\d+)"[^>]*\/>/g, (m, ft) => `${metres(ft)} m`)
    .replace(/<me-weight amount="(\d+)"[^>]*\/>/g, (m, lb) => `${kilograms(lb)} kg`)
    .replace(/<me-condition id="([^"]+)"\s*\/>/g, "$1")
    .replace(/<[^>]+>/g, "").trim();
}

/**
 * Structured changes of a power advancement (applied to the power while the advancement is learned, editable in
 * the power's Advancement tab): range, area (type, size, choosable shapes), duration, save, concentration,
 * conditions, primes, bypasses, uses, alternative casting time, die size and notes. Damage per part stays in
 * `mechanics[0].damage`.
 */
function advancementChanges(p, a) {
  const m = a.mechanics?.[0] ?? {};
  const base = p.mechanics?.[0] ?? {};
  const c = {};
  if ( m.range?.short ) c.range = metres(m.range.short);
  if ( m.range?.aoe ) {
    const type = TEMPLATE[m.range.aoe.type ?? base.range?.aoe?.type] ?? "";
    c.area = { type, size: m.range.aoe.size ? metres(m.range.aoe.size) : null };
  }
  if ( m.duration ) c.duration = { value: m.duration.length ?? null, units: m.duration.unit ? (DURATION[m.duration.unit] ?? "") : "" };
  if ( m.dc?.save ) c.save = m.dc.save;
  if ( m.concentration !== undefined ) c.concentration = !!m.concentration;
  const conditions = (m.conditions ?? []).filter(x => typeof x === "string").map(x => x === "cold" ? "frozen" : x);
  if ( conditions.length ) c.conditions = conditions;
  if ( m.primes ) c.primes = m.primes;
  if ( m.resource?.max?.value ) c.uses = m.resource.max.value;
  const alt = m.altCasting?.[0];
  if ( alt ) c.activation = { type: ACTIVATION[alt.unit] ?? alt.unit, condition: alt.reaction ?? "" };
  if ( m.dieType ) c.dieType = Number(String(m.dieType).replace(/^d/, ""));
  const notes = [].concat(m.notes ?? []).filter(n => typeof n === "string");
  if ( notes.length ) c.notes = notes.join("; ");
  return { ...c, ...(ADV_EXTRA[`${p.id}/${a.id}`] ?? {}) };
}

/**
 * Powers whose effect on the caster is only text: their buff as an effect the chat card can apply.
 * (Values are functions of the power's base mechanics where the number comes from the data.)
 */
const SELF_BUFFS = {
  "defense-matrix": { changes: [{ key: "system.attributes.ac.bonus", mode: 2, value: "+2" }] },
  "blade-armor": { changes: [
    { key: "system.attributes.ac.bonus", mode: 2, value: "+2" },
    { key: "system.abilities.dex.save.roll.mode", mode: 2, value: "-1" }
  ] },
  "fly": { changes: [{ key: "system.attributes.movement.fly", mode: 4, value: () => String(metres(60)) }] },
  // Until the end of your turn: a held ranged weapon gains Burst Fire, Burst Fire costs 1 heat less.
  "turbocharge": { duration: { turns: 1 }, changes: [
    { key: "system.me5e.burst.granted", mode: 5, value: "true" },
    { key: "system.me5e.burst.heat", mode: 2, value: "- 1" }
  ] }
};

function convertPower(p) {
  const _id = id("power", p.id);
  powerIds[p.id] = { _id, name: p.name };
  const base = p.mechanics?.[0] ?? {};
  const second = p.mechanics?.[1];
  const html = cleanHTML(p.html);
  const plain = text(html).toLowerCase();

  const properties = new Set();
  if ( base.concentration ) properties.add("concentration");
  if ( base.detonates ) properties.add("detonates");
  if ( base.primes ) properties.add("primes");
  if ( /bypass(es)? (your |its |their |the target's )?shields|damage bypasses shields/.test(plain) ) properties.add("bypassShields");

  const cast = base.castingTime ?? {};
  const activation = { type: ACTIVATION[cast.unit] ?? "action", value: cast.length ?? 1, condition: cast.reaction ?? (cast.unit === "attack" ? "Replaces one attack" : "") };
  const duration = base.duration ?? {};
  const range = base.range ?? {};
  const aoe = range.aoe && range.aoe.type ? range.aoe : null;
  const target = aoe
    ? { template: { type: TEMPLATE[aoe.type] ?? "sphere", size: String(metres(aoe.size)), units: "m", contiguous: false }, affects: { type: "creature", count: "", choice: false } }
    : { template: { type: "", size: "", units: "m", contiguous: false }, affects: { type: "creature", count: "1", choice: false } };

  // Scaling: damage increment between the first two mechanic levels.
  const parts = (base.damage || []).filter(Boolean);
  const nextParts = second?.damage ?? [];
  const isCantrip = p.level === 0;
  const scaled = parts.map((d, i) => {
    const next = nextParts[i];
    const delta = (next?.dieCount && (typeof d.dieCount === "number")) ? next.dieCount - d.dieCount : 0;
    return damagePart(d, { scaleNumber: delta > 0 ? delta : (isCantrip && delta === 0 ? 0 : 0), scaleMode: "whole" });
  });
  const healing = scaled.filter(d => ["healing", "temphp"].includes(d.types[0]));
  const shields = scaled.filter(d => d.types[0] === "shields");
  const damage = scaled.filter(d => !["healing", "temphp", "shields"].includes(d.types[0]));

  // Conditions applied by the power → status effects the activity can apply.
  const conditions = (base.conditions || []).filter(c => typeof c === "string");
  const effects = [];
  const effectRefs = [];
  for ( const condition of conditions ) {
    const status = condition === "cold" ? "frozen" : condition;
    const e = effect(_id, `status-${status}`, { name: `${p.name}: ${capital(status)}`, statuses: [status], transfer: false });
    effects.push(e);
    effectRefs.push({ _id: e._id });
  }
  // Self buffs only described in the text (applied from the chat card to the caster).
  const buff = SELF_BUFFS[p.id];
  if ( buff ) {
    const changes = buff.changes.map(c => ({ ...c, value: typeof c.value === "function" ? c.value(base, p) : c.value }));
    const e = effect(_id, "self-buff", { name: p.name, changes, transfer: false, img: IMG[p.type] ?? IMG.biotic,
      duration: buff.duration ?? {}, description: buff.description ?? "" });
    if ( buff.duration ) Object.assign(e.duration, buff.duration);
    effects.push(e);
    effectRefs.push({ _id: e._id });
  }
  if ( base.primes ) {
    const status = `primed${capital(base.primes)}`;
    const e = effect(_id, `primed-${base.primes}`, {
      name: `Primed (${capital(base.primes)})`, statuses: [status], transfer: false,
      img: `systems/me5e/icons/me5e/primed-${base.primes}.svg`
    });
    effects.push(e);
    effectRefs.push({ _id: e._id });
  }

  // Resource (combat powers & similar) → item uses.
  const itemUses = base.resource && base.resource.reset && !["cast"].includes(base.resource.reset)
    ? uses(base.resource) : { max: "", spent: 0, recovery: [] };
  const consume = itemUses.max ? [{ type: "itemUses", target: "", value: "1", scaling: {} }] : [];
  const spellSlot = p.type !== "combat";

  let act;
  const common = {
    name: "", activation: activation.type, activationValue: activation.value, condition: activation.condition,
    consume, spellSlot, effects: effectRefs
  };
  const extraTarget = { target: { prompt: true, override: false, template: { contiguous: false, units: "m" }, affects: { choice: false } } };
  if ( base.attack ) {
    const atk = base.attack;
    act = activity("attack", p.id, {
      ...common,
      extra: {
        attack: {
          ability: atk.mod ?? "", bonus: "", critical: { threshold: null }, flat: false,
          type: { value: atk.type === "melee" ? "melee" : "ranged", classification: atk.wp === "weapon" ? "weapon" : "spell" }
        },
        damage: { critical: { bonus: "" }, includeBase: false, parts: damage },
        ...extraTarget
      }
    });
  } else if ( base.dc && base.dc.save && (base.dc.save !== "Special") ) {
    const calc = base.dc.mod ? base.dc.mod : "spellcasting";
    act = activity("save", p.id, {
      ...common,
      extra: {
        damage: { onSave: damage.length ? "half" : "none", parts: damage },
        save: { ability: [base.dc.save], dc: { calculation: calc, formula: base.dc.base && !base.dc.proficient ? String(base.dc.base) : "" } },
        ...extraTarget
      }
    });
  } else if ( healing.length || shields.length ) {
    const part = (healing[0] ?? shields[0]);
    act = activity("heal", p.id, {
      ...common,
      extra: { healing: { ...part, types: [shields.length ? "shields" : part.types[0]] }, ...extraTarget }
    });
  } else if ( damage.length ) {
    act = activity("damage", p.id, { ...common, extra: { damage: { critical: { allow: false }, parts: damage }, ...extraTarget } });
  } else {
    act = activity("utility", p.id, { ...common, extra: extraTarget });
  }
  act.name = "Cast";
  const activities = { [act._id]: act };
  // Powers that both protect and hurt (e.g. B.E.C. Field) get a second, damage-only activity.
  if ( (act.type === "heal") && damage.length ) {
    const extra = activity("damage", `${p.id}-damage`, {
      name: "Damage", activation: "special", spellSlot: false, sort: 1,
      extra: { damage: { critical: { allow: false }, parts: damage }, ...extraTarget }
    });
    activities[extra._id] = extra;
  }

  const doc = item({
    _id, name: p.name, type: "spell", img: IMG[p.type] ?? IMG.biotic, effects,
    flags: { me5e: { n7: p.id, primes: base.primes || undefined, classes: p.classes ?? [], tags: p.tags ?? [],
      advancements: (p.advancements ?? []).map(a => ({ id: a.id, name: a.name, text: cleanAdvText(a.text ?? ""),
        mechanics: a.mechanics ?? [], changes: advancementChanges(p, a) })) } },
    system: {
      description: { value: html + advancementsHTML(p), chat: "" },
      source: source(!!p.author, p.author),
      identifier: p.id,
      activation,
      duration: { value: duration.length ? String(duration.length) : "", units: DURATION[duration.unit] ?? "inst", concentration: !!base.concentration },
      range: (range.short === 0) ? { value: null, units: "self", special: "" }
        : (range.short === 1 || range.short === 5) ? { value: null, units: "touch", special: "" }
          : { value: String(metres(range.short)), units: "m", special: "" },
      target,
      uses: itemUses,
      level: p.level,
      school: POWER_SCHOOL[p.type] ?? "bio",
      method: POWER_METHOD[p.type] ?? "spell",
      prepared: 0,
      materials: { value: "", consumed: false, cost: 0, supply: 0 },
      properties: [...properties],
      activities
    }
  });
  if ( !doc.flags.me5e.primes ) delete doc.flags.me5e.primes;
  addBarrierCost(doc.system.activities, p.html);
  return emit("powers", doc, p.level === 0 ? "cantrips" : `level-${p.level}`);
}

/** Advanced options of a power as a description section. */
function advancementsHTML(p) {
  if ( !p.advancements?.length ) return "";
  const rows = p.advancements.map(a => `<li><strong>${a.name}.</strong> ${cleanHTML(a.text)}</li>`).join("");
  return `<h3>Advanced Options</h3><p><em>When you learn this power you may instead learn one advanced version.</em></p><ul>${rows}</ul>`;
}

/* -------------------------------------------- */
/*  Weapons                                     */
/* -------------------------------------------- */

const itemIds = {};

function convertWeapon(w) {
  const _id = id("weapon", w.id);
  itemIds[w.id] = { _id, pack: "weapons", name: w.name };
  const type = WEAPON_TYPE[w.type] ?? "melee";
  const ranged = type !== "melee";
  const props = new Set((w.properties ?? []).map(p => WEAPON_PROPERTY[p]).filter(Boolean));
  const html = cleanHTML(w.html);
  if ( /bypass(es)? shields/i.test(text(html)) ) props.add("bypassShields");
  if ( /cannot be reduced by using barrier ticks/i.test(text(html)) ) props.add("bypassBarrier");
  const heat = Number(w.heat) || 0;
  const charges = Number(w.charges) || 0;
  const consume = (heat || charges) ? [{ type: "itemUses", target: "", value: "1", scaling: {} }] : [];

  const activities = {};
  // Heavy weapons: a save against an area (DC from n7) or an attack, each shot spends a charge.
  if ( charges && w.dc ) {
    const aoe = w.range?.aoe;
    const shot = activity("save", w.id, {
      name: "Fire", activation: "action", consume, spellSlot: false,
      extra: {
        damage: { onSave: "half", parts: [{ number: w.damage?.dieCount ?? 1, denomination: w.damage?.dieType ?? 6, bonus: "", types: [DAMAGE_TYPE(w.damage?.type ?? "thunder")], custom: { enabled: false, formula: "" }, scaling: { mode: "" } }] },
        save: { ability: [w.dc.save ?? "dex"], dc: { calculation: "", formula: String(w.dc.base ?? 13) } },
        range: (w.range?.short ? { value: String(metres(w.range.short)), units: "m", special: "", override: true } : { value: null, units: "self", special: "", override: true }),
        target: { prompt: true, override: true,
          template: aoe?.type ? { type: TEMPLATE[aoe.type] ?? "sphere", size: String(metres(aoe.size)), count: "", units: "m", contiguous: false, stationary: false, width: "", height: "" } : { contiguous: false, units: "m" },
          affects: { type: "creature", count: aoe?.type ? "" : "1", choice: false, special: "" } }
      }
    });
    activities[shot._id] = shot;
  }
  const attack = (charges && w.dc) ? null : activity("attack", w.id, {
    name: "Attack", activation: "action", consume, spellSlot: false,
    extra: {
      attack: { ability: "", bonus: "", critical: { threshold: null }, flat: false, type: { value: ranged ? "ranged" : "melee", classification: "weapon" } },
      damage: { critical: { bonus: "" }, includeBase: true, parts: [] }
    }
  });
  if ( attack ) activities[attack._id] = attack;
  // Burst Fire: every gun gets the activity; it is only offered while the weapon has the property
  // (own, Burst Fire System mod, Turbocharge). Damage, DC and heat are filled in live (burst-fire.mjs).
  if ( attack && ranged && BURST_TYPES.has(type) ) {
    const burst = burstActivityData(id("activity", `${w.id}-burst`, "save").slice(0, 16));
    burst.damage.parts[0] = { ...burst.damage.parts[0], number: w.damage?.dieCount ?? 1, denomination: w.damage?.dieType ?? 6, types: [DAMAGE_TYPE(w.damage?.type ?? "piercing")] };
    activities[burst._id] = burst;
  }
  // Double Tap: a second ranged attack as a bonus action, without a positive ability modifier on damage.
  if ( attack && ranged && props.has("doubleTap") ) {
    const tap = doubleTapActivityData(id("activity", `${w.id}-doubletap`, "attack").slice(0, 16));
    tap.sort = 2;
    activities[tap._id] = tap;
  }
  if ( heat && !props.has("vented") ) {
    const reload = activity("utility", `${w.id}-reload`, {
      name: "Reload", activation: "action", sort: 2, spellSlot: false, img: IMG.clip,
      flags: { me5e: { reload: true } }
    });
    activities[reload._id] = reload;
  }

  const doc = item({
    _id, name: w.name, type: "weapon", img: IMG.weaponType[w.type] ?? (ranged ? IMG.weapon : IMG.melee),
    flags: { me5e: { n7: w.id, heat, ...(/burst fire attack, spin down the die by 2/i.test(text(html)) ? { burstHeat: 2 } : {}), slots: w.slots ?? null, modSlots: props.has("spc") ? 0 : Number(w.slots ?? 0), manufacturer: w.manufacturer ?? null } },
    system: {
      description: { value: html, chat: "" },
      source: source(), identifier: w.id,
      quantity: 1, weight: { value: kilograms(w.weight ?? 0), units: "kg" },
      price: { value: Number.isFinite(Number(w.cost)) ? Number(w.cost) : 0, denomination: "cr" },
      rarity: RARITY[w.rarity] ?? "common",
      type: { value: type, baseItem: "" },
      damage: {
        base: { number: w.damage?.dieCount ?? 1, denomination: w.damage?.dieType ?? 6, bonus: "", types: [DAMAGE_TYPE(w.damage?.type ?? "piercing")], custom: { enabled: false, formula: "" }, scaling: { mode: "", number: null, formula: "" } },
        versatile: { number: null, denomination: null, bonus: "", types: [], custom: { enabled: false, formula: "" }, scaling: { mode: "", number: null, formula: "" } }
      },
      range: ranged ? { value: metres(w.range?.short), long: metres(w.range?.long), reach: null, units: "m" } : { value: null, long: null, reach: props.has("rch") ? 4 : null, units: "m" },
      uses: heat ? { max: String(heat), spent: 0, recovery: [] } : charges ? { max: String(charges), spent: 0, recovery: [] } : { max: "", spent: 0, recovery: [] },
      properties: [...props], proficient: null, equipped: false, identified: true, attunement: "",
      activities
    }
  });
  return emit("weapons", doc, w.type);
}

/* -------------------------------------------- */
/*  Armor                                       */
/* -------------------------------------------- */

const PLACEMENT = { head: "head", chest: "chest", arms: "arms", legs: "legs", body_armor: "body" };

/** Customizable armor (Player's Manual › Custom Armor): mod slots and prices per piece. */
const ARMOR_MOD_SLOTS = { chest: { base: 2, max: 3 }, arms: { base: 0, max: 2 }, legs: { base: 0, max: 2 }, head: { base: 1, max: 3 } };
const CUSTOM_ARMOR_COST = {
  chest: { light: 8000, medium: 10000, heavy: 12000 }, arms: { light: 2000, medium: 3000, heavy: 4000 },
  legs: { light: 2000, medium: 3000, heavy: 4000 }, head: { light: 5000, medium: 5000, heavy: 5000 }
};
const CUSTOM_ARMOR_TIME = { chest: "24 hours & 10 omni-gel", arms: "8 hours & 2 omni-gel", legs: "8 hours & 2 omni-gel", head: "16 hours & 5 omni-gel" };

/** Generate the customizable armor pieces that accept armor mods. */
function customArmor() {
  for ( const placement of Object.keys(CUSTOM_ARMOR_COST) ) {
    for ( const type of ["light", "medium", "heavy"] ) {
      const slots = ARMOR_MOD_SLOTS[placement];
      convertArmor({
        id: `customizable-${type}-${placement}`, custom: true, placement, type, rarity: "common",
        name: `Customizable ${capital(type)} ${placement === "head" ? "Helmet" : capital(placement)}`,
        cost: CUSTOM_ARMOR_COST[placement][type], mechanics: [],
        html: `<p>Customizable armor piece. It has <strong>${slots.base}</strong> mod slot(s) and can be upgraded to `
          + `<strong>${slots.max}</strong> (20,000 credits or 8 hours &amp; 10 omni-gel per extra slot). `
          + `Crafting: ${CUSTOM_ARMOR_TIME[placement]} with Armorsmith's or Tailor's tools.</p>`
          + "<p>Install armor mods with a matching placement in the item's <em>Mods</em> section.</p>"
      });
    }
  }
}

const setName = id => id.split("-").map(w => (w === "n" ? "N" : capital(w))).join(" ").replace("N 7", "N7");

/**
 * Armor set bonus effects, carried by every piece of the set. module/me5e/armor.mjs lets only the first equipped
 * piece apply them, and only while enough pieces of the set are equipped (`flags.me5e.setBonus`).
 * @param {string} itemId
 * @param {object} set   n7 set-bonus entry.
 * @returns {object[]}
 */
function setBonusEffects(itemId, set) {
  const ADD = 2, UPGRADE = 4;
  return set.bonuses.map(b => {
    const changes = [];
    for ( const m of b.mechanics ?? [] ) {
      switch ( m.type ) {
        case "ac": if ( m.bonus?.type === "flat" ) changes.push({ key: "system.attributes.ac.bonus", mode: ADD, value: `+${m.bonus.value}` }); break;
        case "resistance": changes.push({ key: "system.traits.dr.value", mode: ADD, value: DAMAGE_TYPE(m.value) }); break;
        case "condition-immunity": changes.push({ key: "system.traits.ci.value", mode: ADD, value: m.value }); break;
        case "asi-minimum": changes.push({ key: `system.abilities.${ABILITY[m.ability] ?? m.ability}.value`, mode: UPGRADE, value: String(m.minimum) }); break;
        case "hp": if ( m.bonus?.type === "level" ) changes.push({ key: "system.attributes.hp.bonuses.level", mode: ADD, value: "+1" }); break;
        case "initiative": if ( m.bonus?.type === "flat" ) changes.push({ key: "system.attributes.init.bonus", mode: ADD, value: `+${m.bonus.value}` }); break;
        case "shields":
          if ( m.regen?.type === "flat" ) changes.push({ key: "system.me5e.shields.regenBonus", mode: ADD, value: String(m.regen.value) });
          if ( m.capacity?.type === "flat" ) changes.push({ key: "system.me5e.shields.bonus", mode: ADD, value: String(m.capacity.value) });
          break;
        default: break;
      }
    }
    const e = effect(itemId, `set-${set.id}-${b.threshold}`, {
      name: `${setName(set.id)} Set (${b.threshold}/${set.max})`, img: "icons/svg/upgrade.svg", changes, transfer: true
    });
    e.description = `<p>${b.text}</p>${changes.length ? "" : "<p><em>Applied as a reminder (no automatic effect).</em></p>"}`;
    e.flags = { ...(e.flags ?? {}), me5e: { setBonus: { set: set.id, threshold: b.threshold } } };
    return e;
  });
}

function convertArmor(a) {
  const _id = id("armor", a.id);
  itemIds[a.id] = { _id, pack: "armor", name: a.name };
  const placement = PLACEMENT[a.placement] ?? "";
  const mech = a.mechanics ?? [];
  const shields = { capacity: 0, regen: 0 };
  const effects = wearerEffects(_id, a.name, mech, IMG.armor[placement] ?? IMG.armor.body, shields);
  const caps = mech.filter(m => /-capacity$/.test(m.type)).map(m => `${m.type.replace("-capacity", "").replace("-", " ")} +${m.value}`);
  let html = cleanHTML(a.html);
  if ( a.flavor ) html = `<p><em>${a.flavor}</em></p>${html}`;
  if ( caps.length ) html += `<p><strong>Capacity:</strong> ${caps.join(", ")}</p>`;
  if ( a.set ) {
    const set = DATA.setBonuses.find(b => b.id === a.set);
    html += `<p><strong>Armor set:</strong> ${setName(a.set)}</p>`;
    if ( set ) {
      html += `<ul>${set.bonuses.map(b => `<li><strong>${b.threshold} pieces:</strong> ${b.text}</li>`).join("")}</ul>`;
      effects.push(...setBonusEffects(_id, set));
    }
  }
  const doc = item({
    _id, name: a.name, type: "equipment", img: IMG.armor[placement] ?? IMG.armor.body, effects,
    flags: { me5e: { n7: a.id, manufacturer: a.manufacturer ?? null, modSlots: a.custom ? (ARMOR_MOD_SLOTS[placement]?.base ?? 0) : 0, ...acFlags(mech, a.html) } },
    system: {
      description: { value: html, chat: "" },
      source: source(), identifier: a.id, quantity: 1, weight: { value: 0, units: "kg" },
      price: { value: Number.isFinite(Number(a.cost)) ? Number(a.cost) : 0, denomination: "cr" }, rarity: RARITY[a.rarity] ?? "common",
      type: { value: a.type, baseItem: "" },
      armor: { value: null, dex: null, magicalBonus: null },
      equipped: false, identified: true, attunement: "", proficient: null, properties: [],
      strength: null, uses: { max: "", spent: 0, recovery: [] }, activities: {},
      me5e: { placement, shields: { capacity: shields.capacity, regen: shields.regen, additive: shields.additive !== false }, set: a.set || "" }
    }
  });
  usableActivity(doc, mech);
  return emit("armor", doc, `${a.type}/${placement}`);
}

/* -------------------------------------------- */
/*  Gear & mods                                 */
/* -------------------------------------------- */

function convertGearEntry(g, parent=null) {
  const _id = id("gear", g.id);
  itemIds[g.id] = { _id, pack: "gear", name: g.name };
  const type = g.type ?? parent?.type;
  const html = cleanHTML(g.html);
  const mech = (g.mechanics ?? [])[0];
  const common = {
    description: { value: html, chat: "" }, source: source(), identifier: g.id, quantity: 1,
    weight: { value: kilograms(g.weight ?? 0), units: "kg" }, price: { value: Number.isFinite(Number(g.cost)) ? Number(g.cost) : 0, denomination: "cr" },
    rarity: RARITY[g.rarity ?? parent?.rarity] ?? "common", identified: true, properties: []
  };
  let doc;
  if ( ["ammo", "grenade", "medi_gel", "omni_gel"].includes(type) ) {
    const activities = {};
    if ( type === "grenade" && mech ) {
      const dmg = (mech.damage ?? []).map(d => damagePart(d));
      const dc = Number(mech.dc?.base ?? text(html).match(/DC (\d+)/)?.[1] ?? 12);
      const save = mech.dc?.save ?? text(html).match(/DC \d+ (\w+) saving/)?.[1]?.toLowerCase();
      const aoe = mech.range?.aoe;
      const a = activity("save", g.id, {
        name: "Throw", activation: "action", spellSlot: false,
        consume: [{ type: "itemUses", target: "", value: "1", scaling: {} }],
        extra: {
          damage: { onSave: "half", parts: dmg },
          save: { ability: [ABILITY[save] ?? save ?? "dex"], dc: { calculation: "", formula: String(dc) } },
          range: mech.range?.short ? { value: String(metres(mech.range.short)), units: "m", special: "", override: true } : { override: false },
          target: {
            prompt: true, override: true,
            template: aoe?.type
              ? { type: TEMPLATE[aoe.type] ?? "sphere", size: String(metres(aoe.size)), count: "", units: "m", contiguous: false, stationary: false, width: "", height: "" }
              : { contiguous: false, units: "m" },
            affects: { type: "creature", count: "", choice: false, special: "" }
          }
        }
      });
      activities[a._id] = a;
    } else if ( type === "medi_gel" ) {
      const a = activity("heal", g.id, {
        name: "Apply", activation: "action", spellSlot: false,
        consume: [{ type: "itemUses", target: "", value: "1", scaling: {} }],
        extra: { healing: { number: 1, denomination: 4, bonus: "", types: ["healing"], custom: { enabled: false, formula: "" }, scaling: { mode: "" } } }
      });
      activities[a._id] = a;
    }
    doc = item({
      _id, name: g.name, type: "consumable",
      img: type === "ammo" ? (/clip/i.test(g.name) ? IMG.clip : IMG.ammo) : type === "grenade" ? IMG.grenade : type === "omni_gel" ? IMG.omnigel : IMG.medigel,
      flags: { me5e: { n7: g.id } },
      system: { ...common, type: { value: type === "ammo" ? "ammo" : "trinket", subtype: "" },
        uses: { max: "1", spent: 0, recovery: [], autoDestroy: true }, activities }
    });
  } else if ( type === "tool" ) {
    doc = item({ _id, name: g.name, type: "tool", img: IMG.gearType.tool, flags: { me5e: { n7: g.id } },
      system: { ...common, type: { value: "kit", baseItem: TOOL[g.id] ?? "" }, ability: "int", proficient: null, activities: {} } });
  } else if ( type === "heavy_weapon" ) {
    const dmg = (mech?.damage ?? [])[0];
    const w = { id: g.id, name: g.name, type: "heavy_weapon", html: g.html, cost: g.cost, weight: g.weight, rarity: g.rarity,
      damage: dmg ?? { dieCount: 1, dieType: 10, type: "fire" }, range: mech?.range ?? { short: 150, long: 0 }, heat: null, properties: ["two-handed"],
      charges: Number(g.charges ?? mech?.resource?.max?.value ?? 0) || null, dc: mech?.dc ?? null };
    return convertWeapon(w);
  } else {
    const mechanics = g.mechanics ?? [];
    const shields = { capacity: 0, regen: 0 };
    const effects = wearerEffects(_id, g.name, mechanics, IMG.gearType[type] ?? IMG.gear, shields);
    doc = item({ _id, name: g.name, type: "equipment", img: IMG.gearType[type] ?? IMG.gear, effects,
      flags: { me5e: { n7: g.id, type, ...acFlags(mechanics, g.html) } },
      system: { ...common, type: { value: "trinket", baseItem: "" }, armor: { value: null, dex: null, magicalBonus: null },
        equipped: false, attunement: "", uses: { max: "", spent: 0, recovery: [] }, activities: {},
        me5e: { placement: "", shields: { capacity: shields.capacity, regen: shields.regen, additive: shields.additive !== false }, set: "" } } });
    usableActivity(doc, mechanics);
  }
  return emit("gear", doc, type ?? "misc");
}

function convertGear(g) {
  if ( g.subsets?.length ) return g.subsets.forEach(s => convertGearEntry({ ...s, type: g.type }, g));
  return convertGearEntry(g);
}

function convertMod(m) {
  const _id = id("mod", m.id);
  let html = cleanHTML(m.html);
  if ( m.flavor ) html = `<p><em>${m.flavor}</em></p>${html}`;
  const where = [m.type === "armor" ? `Armor (${m.placement ?? "any"})` : `Weapon${m.availability ? ` (${[].concat(m.availability).join(", ")})` : ""}`];
  html += `<p><strong>Mod slot:</strong> ${where.join(", ")}</p>`;
  const mechanics = m.mechanics ?? [];
  const effects = [];
  const shields = { capacity: 0, regen: 0 };
  if ( m.type === "armor" ) {
    // Applied to the wearer by the armor piece the mod is installed in (see module/me5e/mods.mjs).
    effects.push(...wearerEffects(_id, m.name, mechanics, IMG.mod, shields));
  }
  // Template effects stay off while the mod sits in an inventory; installing copies them enabled.
  effects.forEach(e => e.disabled = true);
  const weaponTypes = m.type === "weapon" ? [].concat(m.availability ?? []).map(t => WEAPON_TYPE[t]).filter(Boolean) : [];
  const weapon = m.type === "weapon" ? weaponModMechanics(m) : { mechanics: undefined, toggle: undefined };

  const doc = item({
    _id, name: m.name, type: "loot", img: m.type === "weapon" ? IMG.modWeapon : IMG.mod, effects,
    flags: { me5e: { n7: m.id, mod: { type: m.type, placement: m.placement ?? null, availability: m.type === "armor" ? [].concat(m.availability ?? []) : null, weaponTypes, shields, mechanics: weapon.mechanics, toggle: weapon.toggle } } },
    system: {
      description: { value: html, chat: "" }, source: source(), identifier: m.id, quantity: 1,
      weight: { value: 0, units: "kg" }, price: { value: Number.isFinite(Number(m.cost)) ? Number(m.cost) : 0, denomination: "cr" },
      rarity: RARITY[m.rarity] ?? "common", identified: true, properties: [], type: { value: "gear", subtype: "" }
    }
  });
  emit("mods", doc, m.type);
}

/**
 * Normalize a weapon mod's n7 mechanics for the roll-time engine (module/me5e/mods.mjs).
 * Conditional mods ("if you reduce your speed to 0", "you may …") become toggles you switch on.
 * @param {object} m  n7 mod.
 * @returns {{ mechanics: object[], toggle: boolean }}
 */
function weaponModMechanics(m) {
  const html = text(m.html);
  const mechanics = foundry_clone(m.mechanics ?? []).filter(x => x.type !== "other").map(x => { delete x.moreInfo; return x; });
  let toggle = mechanics.some(x => x.toggle);
  const aug = mechanics.find(x => x.type === "weapon-augment");
  const typeFromText = html.match(/damage type becomes (\w+)/i)?.[1]?.toLowerCase();
  if ( typeFromText && !mechanics.some(x => x.damageType) ) mechanics.push({ type: "weapon-augment", damageType: typeFromText });
  switch ( m.id ) {
    case "concentration-mod": toggle = true; mechanics.forEach(x => { if ( x.crit ) x.conditional = true; }); break;
    case "energy-channel": toggle = true; mechanics.push({ type: "weapon-augment", flatDamage: { value: 5, type: "lightning" },
      notes: [{ text: "regain 5 shield points (requires at least 1 shield point)" }] }); break;
    case "rebalanced-field-coils": mechanics.push({ type: "attack-augment", heatBelowHalf: 1 }); break;
    case "power-magnifier": mechanics.push({ type: "power-damage", value: 1 }); break;
    case "phasic-ammo": if ( aug ) aug.bypassShields = true; break;
    case "warp-ammo": if ( aug ) { aug.bypassBarrier = true; aug.barrierStrip = 2; } break;
    case "disruptor-ammo": if ( aug && !aug.damageType ) aug.damageType = "lightning"; break;
    default: break;
  }
  return { mechanics, toggle };
}
const foundry_clone = o => JSON.parse(JSON.stringify(o));

/**
 * Wearer-level changes of armor mods beyond the shared trait mechanics.
 * @param {object[]} mechanics
 * @param {{capacity: number, regen: number}} shields  Filled with shield capacity / regen bonuses.
 * @returns {object[]}
 */
function modActorChanges(mechanics, shields) {
  const ADD = 2;
  const UPGRADE = 4;
  const changes = [];
  const skills = v => [].concat(v ?? []).map(k => SKILL[k]).filter(Boolean);
  for ( const m of mechanics ) {
    switch ( m.type ) {
      case "shields":
        if ( m.capacity?.type === "flat" ) shields.capacity += m.capacity.value;
        if ( m.regen?.type === "flat" ) shields.regen += m.regen.value;
        if ( m.additive === false ) shields.additive = false;
        break;
      case "skill-check":
        // Situational advantage ("when …", `effect.note`) stays in the description.
        for ( const skill of skills(m.value) ) {
          if ( m.effect?.type === "bonus" && (m.effect.bonus?.type === "flat") ) {
            changes.push({ key: `system.skills.${skill}.bonuses.check`, mode: ADD, value: `+${m.effect.bonus.value}` });
          } else if ( (m.effect?.type === "advantage") && !m.effect.note ) {
            changes.push({ key: `system.skills.${skill}.roll.mode`, mode: ADD, value: "1" });
          }
        }
        break;
      case "saving-throw":
        // Saves against specific conditions (`against`) are situational.
        if ( m.against ) break;
        for ( const ab of [].concat(m.value ?? []).map(v => ABILITY[v] ?? v) ) {
          if ( m.effect?.type === "bonus" && (m.effect.bonus?.type === "flat") ) {
            changes.push({ key: `system.abilities.${ab}.bonuses.save`, mode: ADD, value: `+${m.effect.bonus.value}` });
          } else if ( m.effect?.type === "advantage" ) {
            changes.push({ key: `system.abilities.${ab}.save.roll.mode`, mode: ADD, value: "1" });
          }
        }
        break;
      case "asi-minimum":
        changes.push({ key: `system.abilities.${ABILITY[m.ability] ?? m.ability}.value`, mode: UPGRADE, value: String(m.minimum) });
        break;
      case "attack-augment": {
        const lim = m.attackLimit ?? {};
        const isPower = [].concat(lim.model ?? lim.models ?? []).includes("power");
        // Power damage rerolls (Savant Biotic Amp, Umbra AI, Mnemonic Visor…): by power type.
        if ( isPower && m.rerollIfLessThan ) {
          const types = [].concat(lim.modelTypes ?? []).filter(t => ["biotic", "tech", "combat"].includes(t));
          for ( const t of (types.length ? types : ["biotic", "tech", "combat"]) ) {
            changes.push({ key: `system.me5e.powers.reroll.${t}`, mode: UPGRADE, value: String(m.rerollIfLessThan) });
          }
        }
        if ( m.bonus?.type !== "flat" ) break;
        // Limits to one weapon type (e.g. sniper rifles) can't be expressed as a global bonus.
        const typed = [].concat(lim.modelTypes ?? lim.weaponTypes ?? []).filter(t => !["melee", "biotic", "tech"].includes(t));
        if ( typed.length ) break;
        const models = [].concat(lim.model ?? lim.models ?? []);
        const melee = (lim.type === "melee") || [].concat(lim.modelTypes ?? lim.weaponTypes ?? []).includes("melee");
        // Powers: attack rolls are melee / ranged spell attacks (msak / rsak), damage goes to ME5e's power damage
        // bonus (applies to save and damage powers too), DC to the spell DC bonus.
        const keys = models.includes("power") ? ["msak", "rsak"]
          : melee ? ["mwak"] : (lim.type === "ranged") ? ["rwak"]
          : models.includes("weapon") ? ["mwak", "rwak"] : ["mwak", "rwak", "msak", "rsak"];
        const powers = keys.includes("msak");
        const v = `${m.bonus.value >= 0 ? "+" : ""}${m.bonus.value}`;
        for ( const k of keys ) {
          if ( m.augmentTypes?.includes("hit") ) changes.push({ key: `system.bonuses.${k}.attack`, mode: ADD, value: v });
          if ( m.augmentTypes?.includes("damage") && !["msak", "rsak"].includes(k) ) {
            changes.push({ key: `system.bonuses.${k}.damage`, mode: ADD, value: v });
          }
        }
        if ( powers && m.augmentTypes?.includes("damage") ) changes.push({ key: "system.me5e.powers.damage", mode: ADD, value: v });
        if ( powers && m.augmentTypes?.includes("dc") ) changes.push({ key: "system.bonuses.spell.dc", mode: ADD, value: v });
        break;
      }
      case "initiative":
        if ( m.effect?.type === "advantage" ) changes.push({ key: "system.attributes.init.roll.mode", mode: ADD, value: "1" });
        break;
      case "weapon-slots":
        changes.push({ key: "flags.me5e.weaponSlots", mode: ADD, value: String(m.value) });
        break;
      default:
        break;
    }
  }
  return changes;
}

/**
 * Passive wearer effects of a gear, armor or armor-mod item (one effect, transferred to the actor).
 * @param {string} itemId
 * @param {string} name
 * @param {object[]} mechanics
 * @param {string} img
 * @param {object} shields  Filled with shield capacity / regen (and `additive`).
 * @returns {object[]}
 */
function wearerEffects(itemId, name, mechanics, img, shields) {
  const passive = traitEffects(itemId, name, mechanics);
  const extra = modActorChanges(mechanics, shields);
  if ( passive.length ) {
    const have = new Set(passive[0].changes.map(c => `${c.key}|${c.value}`));
    passive[0].changes.push(...extra.filter(c => !have.has(`${c.key}|${c.value}`)));
    passive[0].img = img;
  } else if ( extra.length ) passive.push(effect(itemId, "passive", { name, img, changes: extra, transfer: true }));
  return passive;
}

/**
 * A "Use" activity for an item mechanic that is an action, bonus action or reaction (with its own uses).
 * @param {object} doc        Item data (system.activities / system.uses are filled).
 * @param {object[]} mechanics
 */
function usableActivity(doc, mechanics) {
  const usable = mechanics.find(m => ["action", "bonus-action", "reaction"].includes(m.type));
  if ( !usable ) return;
  const itemUses = uses(usable.resource);
  const hasUses = !!usable.resource;
  if ( hasUses ) doc.system.uses = itemUses;
  const a = activity("utility", `${doc.system.identifier}-use`, {
    name: usable.name?.replace(/\s*\(mod\)$/, "") ?? doc.name, activation: featureActivation(usable.type) || "action",
    consume: hasUses ? [{ type: "itemUses", target: "", value: "1", scaling: {} }] : []
  });
  doc.system.activities = { ...(doc.system.activities ?? {}), [a._id]: a };
}


/* -------------------------------------------- */
/*  Species                                     */
/* -------------------------------------------- */

const traitIds = {};

/** Trait advancement from proficiency mechanics. */
function proficiencyAdvancements(key, mechanics=[]) {
  mechanics = mechanics.map(m => ({ ...m, limit: Array.isArray(m.limit) ? m.limit : (typeof m.limit === "string" ? [m.limit] : null) }));
  const adv = [];
  const grants = [];
  const choices = [];
  for ( const m of mechanics ) {
    if ( m.type === "skill" && SKILL[m.value] ) grants.push(`skills:${SKILL[m.value]}`);
    else if ( m.type === "tool" && TOOL[m.value] ) grants.push(`tool:${TOOL[m.value]}`);
    else if ( m.type === "armor" && ARMOR_PROF[m.value] ) grants.push(`armor:${ARMOR_PROF[m.value]}`);
    else if ( m.type === "weapon" && WEAPON_PROF[m.value] ) grants.push(`weapon:${WEAPON_PROF[m.value]}`);
    else if ( m.type === "skill-choice" || (m.type === "prof-choice" && (!m.profType || m.profType === "skill")) ) {
      const pool = m.limit ? m.limit.map(s => SKILL[s]).filter(Boolean).map(s => `skills:${s}`) : ["skills:*"];
      choices.push({ count: m.selections ?? 1, pool });
    } else if ( m.type === "tool-choice" ) {
      // Limits are tool ids or tool categories ("starship", "artisan") → expand categories to their tools.
      const expand = t => TOOL[t] ? [TOOL[t]] : TOOL_PROFS.filter(x => x.type === t).map(x => TOOL[x.id]).filter(Boolean);
      const pool = m.limit ? [...new Set(m.limit.flatMap(expand))].map(t => `tool:${t}`) : ["tool:*"];
      choices.push({ count: m.selections ?? 1, pool });
    } else if ( m.type === "weapon-choice" ) {
      choices.push({ count: m.selections ?? 1, pool: ["weapon:*"] });
    } else if ( m.type === "expertise-choice" ) {
      const pool = m.limit ? m.limit.map(s => SKILL[s]).filter(Boolean).map(s => `skills:${s}`) : ["skills:*"];
      adv.push({ _id: id("adv", key, "expertise", adv.length).slice(0, 16), type: "Trait", level: 0, title: "Expertise",
        configuration: { mode: "expertise", allowReplacements: false, grants: [], choices: [{ count: m.selections ?? 1, pool }] }, value: { chosen: [] } });
    }
  }
  if ( grants.length || choices.length ) {
    adv.push({ _id: id("adv", key, "trait").slice(0, 16), type: "Trait", level: 0, title: "",
      configuration: { mode: "default", allowReplacements: false, grants, choices }, value: { chosen: [] } });
  }
  return adv;
}

/** Ability score advancement from asi mechanics. */
function asiAdvancement(key, mechanics=[]) {
  const fixed = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  let points = 0;
  let cap = 1;
  let locked = [];
  let any = false;
  for ( const m of mechanics ) {
    if ( m.type === "asi" && m.ability in fixed ) { fixed[m.ability] += m.amount ?? 1; any = true; }
    else if ( m.type === "asi-choice" ) {
      points += m.total ?? 1;
      cap = m.max ?? 1;
      if ( Array.isArray(m.limit) ) locked = Object.keys(fixed).filter(k => !m.limit.includes(k));
      any = true;
    }
  }
  if ( !any ) return [];
  return [{ _id: id("adv", key, "asi").slice(0, 16), type: "AbilityScoreImprovement", level: 0, title: "",
    configuration: { points, fixed, cap, locked }, value: {} }];
}

/** Convert a species trait (shared across species). */
/**
 * Trait effects that n7 has as text only.
 * Rally Point: reduce your speed to 0 at the start of your turn, the next Burst Fire this turn gets + proficiency
 * bonus to its DC. A disabled effect: switch it on in the Effects tab, it switches off after the Burst Fire.
 */
function traitExtraEffects(itemId, t) {
  if ( t.id !== "rally-point" ) return [];
  const e = effect(itemId, "rally-point", { name: t.name, img: IMG.trait, transfer: true,
    changes: [{ key: "system.me5e.burst.dc", mode: 2, value: "+ @prof" }, { key: "system.attributes.movement.walk", mode: 5, value: "0" }] });
  e.disabled = true;
  e.flags = { me5e: { burstOnce: true } };
  return [e];
}

function convertTrait(t) {
  const _id = id("speciestrait", t.id);
  traitIds[t.id] = { _id, name: t.name };
  const advancement = [...proficiencyAdvancements(t.id, t.mechanics), ...asiAdvancement(t.id, t.mechanics)];
  const doc = item({
    _id, name: t.name, type: "feat", img: IMG.trait, effects: [...traitEffects(_id, t.name, t.mechanics), ...traitExtraEffects(_id, t)],
    flags: { me5e: { n7: t.id, ...sitFlag(t.mechanics), species: t.species ?? [], ...acFlags(t.mechanics, t.html) } },
    system: {
      description: { value: cleanHTML(t.html), chat: "" }, source: source(), identifier: t.id,
      requirements: (t.species ?? []).map(s => DATA.species.find(x => x.id === s)?.name ?? s).join(", "),
      type: { value: "race", subtype: "" }, uses: uses(t.mechanics?.find(m => m.resource)?.resource), activities: {},
      advancement, properties: []
    }
  });
  if ( !doc.system.uses.max || !t.mechanics?.some(m => m.resource) ) doc.system.uses = { max: "", spent: 0, recovery: [] };
  emit("speciestraits", doc, "traits");
}

/** ItemGrant advancement for traits linked to a species/subspecies id. */
function traitGrant(key, speciesId) {
  const traits = DATA.traits.filter(t => t.species?.includes(speciesId));
  if ( !traits.length ) return [];
  return [{ _id: id("adv", key, "grant").slice(0, 16), type: "ItemGrant", level: 0, title: "Traits",
    configuration: { items: traits.map(t => ({ uuid: uuid("speciestraits", traitIds[t.id]._id), optional: false })), optional: false,
      spell: { ability: [], preparation: "", uses: { max: "", per: "" } } }, value: {} }];
}

/** Movement from speed mechanics (ft → m). */
function movement(mechanics=[]) {
  const mv = { walk: null, swim: null, climb: null, fly: null, burrow: null, units: "m", hover: false };
  for ( const m of mechanics ) {
    if ( m.type === "speed" && (m.speed in mv) ) mv[m.speed] = metres(m.distance);
  }
  return mv;
}

/** Subspecies / variant options as race-type features that carry their own advancement. */
function convertSubspecies(s) {
  const _id = id("subspecies", s.id);
  traitIds[s.id] = { _id, name: s.name };
  const advancement = [...asiAdvancement(s.id, s.mechanics), ...proficiencyAdvancements(s.id, s.mechanics), ...traitGrant(s.id, s.id)];
  const parent = DATA.species.find(x => x.id === s.species);
  const doc = item({
    _id, name: s.name, type: "feat", img: IMG.trait, effects: traitEffects(_id, s.name, s.mechanics),
    flags: { me5e: { n7: s.id, species: s.species, ...sitFlag(s.mechanics) } },
    system: {
      description: { value: cleanHTML(s.html), chat: "" }, source: source(), identifier: s.id,
      requirements: parent?.name ?? s.species, type: { value: "race", subtype: "" },
      uses: { max: "", spent: 0, recovery: [] }, activities: {}, advancement, properties: []
    }
  });
  emit("speciestraits", doc, `options/${s.species}`);
}

/** Convert a species (or a full variant like Lystheni / Behemoth). */
function convertSpecies(sp) {
  const _id = id("species", sp.id);
  const sizeText = text(sp.size ?? "");
  const size = /Your size is Small/i.test(sizeText) ? "sm" : /Your size is Large/i.test(sizeText) ? "lg" : "med";
  const parent = sp.species ? DATA.species.find(x => x.id === sp.species) : null;
  const options = DATA.species.filter(x => (x.type === "subspecies") && (x.species === sp.id));
  const advancement = [
    ...asiAdvancement(sp.id, sp.mechanics),
    { _id: id("adv", sp.id, "size").slice(0, 16), type: "Size", level: 0, title: "", configuration: { sizes: [size] }, value: { size: "" }, hint: sizeText },
    ...proficiencyAdvancements(sp.id, sp.mechanics),
    ...traitGrant(sp.id, sp.id),
    ...(parent ? traitGrant(sp.id + "-parent", parent.id).map(a => ({ ...a, title: `${parent.name} Traits` })) : [])
  ];
  const lang = languages(sp.language ?? parent?.language);
  if ( lang.length ) advancement.push({ _id: id("adv", sp.id, "lang").slice(0, 16), type: "Trait", level: 0, title: "Languages",
    configuration: { mode: "default", allowReplacements: false, grants: lang, choices: [] }, value: { chosen: [] } });
  if ( options.length ) {
    advancement.push({ _id: id("adv", sp.id, "subspecies").slice(0, 16), type: "ItemChoice", level: 0,
      title: sp.subspecies?.name ?? "Options",
      configuration: { choices: { 0: { count: 1, replacement: false } }, allowDrops: false, type: "feat",
        pool: options.map(o => ({ uuid: uuid("speciestraits", traitIds[o.id]._id) })),
        spell: { ability: [], preparation: "", uses: { max: "", per: "" } }, restriction: { type: "race", subtype: "" } },
      value: { added: {}, replaced: {} } });
  }
  const synthetic = ["geth", "unshackled-ai"].includes(sp.id) || ["geth", "unshackled-ai"].includes(sp.species);
  let html = cleanHTML(sp.html);
  const info = [["Homeworld", sp.homeworld], ["Biotic Potential", sp.bioticPotential], ["Age", sp.age], ["Alignment", sp.alignment],
    ["Size", sp.size], ["Speed", sp.speedColor], ["Skin", sp.skinColor], ["Eyes", sp.eyeColor]].filter(([, v]) => v);
  if ( info.length ) html = `<dl class="me5e-species-info">${info.map(([k, v]) => `<dt>${k}</dt><dd>${cleanHTML(v)}</dd>`).join("")}</dl>${html}`;
  if ( sp.subspecies?.html ) html += `<h3>${sp.subspecies.name}</h3>${cleanHTML(sp.subspecies.html)}`;
  if ( parent ) html = `<p><em>Variant of @UUID[${uuid("species", id("species", parent.id))}]{${parent.name}}.</em></p>${html}`;

  const doc = item({
    _id, name: parent ? `${parent.name}: ${sp.name}` : sp.name, type: "race", img: IMG.species,
    effects: traitEffects(_id, sp.name, sp.mechanics?.length ? sp.mechanics : parent?.mechanics),
    flags: { me5e: { n7: sp.id, galaxy: sp.galaxy ?? null, group: sp.group ?? null, ...sitFlag(sp.mechanics?.length ? sp.mechanics : parent?.mechanics) } },
    system: {
      description: { value: html, chat: "" }, source: source(), identifier: sp.id,
      advancement, movement: movement(sp.mechanics?.length ? sp.mechanics : parent?.mechanics),
      senses: { darkvision: null, blindsight: null, tremorsense: null, truesight: null, units: "m", special: "" },
      type: { value: synthetic ? "synthetic" : "humanoid", subtype: "", custom: "" }
    }
  });
  emit("species", doc, parent ? "variants" : "");
}

/** Map a species' language line to config keys. */
function languages(str="") {
  const s = text(str).toLowerCase();
  const out = ["languages:standard:common"];
  const map = { "as": "asari", "asá": "asari", bat: "batarian", drell: "drell", elcor: "elcor", hanar: "hanar", khel: "khelish",
    krog: "krogan", salar: "salarian", turian: "turian", volus: "volus", vorcha: "vorcha", yahg: "yahg", shelesh: "shelesh",
    kett: "kett", tch: "collector", prothean: "prothean" };
  for ( const [k, v] of Object.entries(map) ) if ( s.startsWith(k) || s.includes(` ${k}`) ) out.push(`languages:standard:${v}`);
  return [...new Set(out)];
}

/* -------------------------------------------- */
/*  Subclasses                                  */
/* -------------------------------------------- */

const subclassIds = {};

function convertSubclass(sc) {
  const _id = id("subclass", sc.id);
  subclassIds[sc.id] = { _id, name: sc.name };
  const features = DATA.features.filter(f => f.subclass === sc.id).sort((a, b) => a.level - b.level);
  const byLevel = Object.groupBy(features, f => f.level);
  const advancement = Object.entries(byLevel).map(([level, fs]) => ({
    _id: id("adv", sc.id, "grant", level).slice(0, 16), type: "ItemGrant", level: Number(level), title: "Features",
    configuration: { items: fs.map(f => ({ uuid: uuid("classfeatures", featureIds[f.id]._id), optional: false })), optional: false,
      spell: { ability: [], preparation: "", uses: { max: "", per: "" } } }, value: {}
  }));
  const list = features.map(f => `<li>${ordinal(f.level)}: ${link("classfeatures", featureIds[f.id]._id, f.name)}</li>`).join("");
  const doc = item({
    _id, name: sc.name, type: "subclass", img: IMG[sc.klass] ?? IMG.feature,
    flags: { me5e: { n7: sc.id } },
    system: {
      description: { value: `${cleanHTML(sc.html)}${list ? `<h3>Features</h3><ul>${list}</ul>` : ""}`, chat: "" },
      source: source(!!sc.author, sc.author), identifier: sc.id, classIdentifier: sc.klass, advancement,
      spellcasting: { progression: "none", ability: "", preparation: {} }
    }
  });
  emit("subclasses", doc, sc.klass);
}

/* -------------------------------------------- */
/*  Classes                                     */
/* -------------------------------------------- */

const tables = { biotic: {}, tech: {}, sentinel: [] };

/** Collect powercasting tables from the class's powercasting feature. */
function powercasting(klass) {
  const f = DATA.features.find(x => x.klass === klass.id && !x.subclass && x.id === `powercasting-${klass.id}`);
  const m = f?.mechanics?.find(x => String(x.type).startsWith("powercasting-"));
  if ( !m ) return null;
  const ability = Array.isArray(m.mod) ? m.mod[0] : (m.mod ?? klass.primaryAbility?.[0] ?? "");
  if ( m.type === "powercasting-slots" ) {
    const levels = Object.keys(m.slots).sort();
    tables.biotic[klass.id] = Array.from({ length: 20 }, (_, i) => {
      const row = levels.map(l => m.slots[l][i] ?? 0);
      while ( row.length && !row.at(-1) ) row.pop();
      return row;
    });
    return { progression: klass.id, ability };
  }
  if ( m.type === "powercasting-points" ) {
    tables.tech[klass.id] = Array.from({ length: 20 }, (_, i) => [m.points[i] ?? 0, m.limit[i] ?? 0]);
    return { progression: klass.id, ability };
  }
  if ( m.type === "powercasting-pact" ) {
    const slots = klass.progression.columns?.find(c => c.label === "power_slots")?.values ?? m.numSlots;
    tables.sentinel = Array.from({ length: 20 }, (_, i) => [slots[i] ?? 0, m.slotLevel[i] ?? 1]);
    return { progression: klass.id, ability };
  }
  return null;
}

/** Scale value advancements from class table columns. */
function scaleValues(klass) {
  const columns = [...(klass.progression?.columns ?? [])];
  const supp = DATA.supplement[klass.id]?.columns ?? {};
  for ( const [label, values] of Object.entries(supp) ) {
    if ( !columns.some(c => c.label === label) ) columns.push({ label, values });
  }
  const SKIP = new Set(["features", "power_slots_by_power_level", "power_slots", "power_level"]);
  const out = [];
  for ( const col of columns ) {
    if ( SKIP.has(col.label) || !Array.isArray(col.values) ) continue;
    const identifier = col.label.replace(/_/g, "-");
    const isDice = col.values.some(v => typeof v === "string" && /^\d*d\d+$/.test(v));
    const scale = {};
    let prev;
    col.values.slice(0, 20).forEach((v, i) => {
      const key = JSON.stringify(v);
      if ( key === prev ) return;
      prev = key;
      if ( isDice ) {
        if ( !v ) return;
        const [n, d] = v.split("d");
        scale[i + 1] = { number: Number(n) || 1, faces: Number(d) };
      } else scale[i + 1] = { value: Number(v) || 0 };
    });
    out.push({
      _id: id("adv", klass.id, "scale", identifier).slice(0, 16), type: "ScaleValue", title: capital(col.label.replace(/_/g, " ")),
      configuration: { identifier, type: isDice ? "dice" : "number", scale, distance: { units: "" } }, value: {}
    });
  }
  return out;
}

/** Build the class progression table for the description. */
function classTable(klass, features) {
  const headers = ["Level", "Prof", "Features"];
  const cols = (klass.progression?.columns ?? []).filter(c => c.label !== "features" && Array.isArray(c.values) && !Array.isArray(c.values[0]));
  for ( const [label, values] of Object.entries(DATA.supplement[klass.id]?.columns ?? {}) ) {
    if ( !cols.some(c => c.label === label) && !Array.isArray(values[0]) ) cols.push({ label, values });
  }
  headers.push(...cols.map(c => capital(c.label.replace(/_/g, " "))));
  const rows = [];
  for ( let lvl = 1; lvl <= 20; lvl++ ) {
    const prof = DATA.progression.find(p => p.level === lvl)?.profBonus ?? 2;
    const names = features.filter(f => f.level === lvl).map(f => link("classfeatures", featureIds[f.id]._id, f.name));
    if ( klass.progression?.subclass?.includes(lvl) ) names.push("Subclass feature");
    if ( klass.progression?.abi?.includes(lvl) ) names.push("Ability Score Improvement");
    rows.push(`<tr><td>${ordinal(lvl)}</td><td>+${prof}</td><td>${names.join(", ") || "—"}</td>${cols.map(c => `<td>${c.values[lvl - 1] || "—"}</td>`).join("")}</tr>`);
  }
  return `<table><thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function convertClass(klass) {
  const _id = id("class", klass.id);
  const features = DATA.features.filter(f => (f.klass === klass.id) && !f.subclass).sort((a, b) => a.level - b.level);
  const profs = klass.profs ?? {};
  const adv = [];
  const A = (type, level, configuration, extra={}) => adv.push({
    _id: id("adv", klass.id, type, level, adv.length).slice(0, 16), type, level, title: extra.title ?? "",
    configuration, value: extra.value ?? {}, ...(extra.classRestriction ? { classRestriction: extra.classRestriction } : {})
  });
  adv.push({ _id: id("adv", klass.id, "hp").slice(0, 16), type: "HitPoints", configuration: {}, value: {}, title: "Hit Points" });

  const trait = (grants, choices, title, restriction="primary") => A("Trait", 1,
    { mode: "default", allowReplacements: false, grants, choices }, { title, value: { chosen: [] }, classRestriction: restriction });
  trait((profs["saving-throw"]?.has ?? []).map(s => `saves:${s}`), [], "Saving Throws");
  const armor = (profs.armor?.has ?? []).map(a => `armor:${ARMOR_PROF[a]}`).filter(a => !a.endsWith("undefined"));
  if ( armor.length ) trait(armor, [], "Armor");
  const wGrants = (profs.weapon?.has ?? []).map(w => `weapon:${WEAPON_PROF[w]}`);
  const wChoices = profs.weapon?.choices ? [{ count: profs.weapon.choices.count, pool: profs.weapon.choices.items.map(w => `weapon:${WEAPON_PROF[w]}`) }] : [];
  if ( wGrants.length || wChoices.length ) trait(wGrants, wChoices, "Weapons");
  const tGrants = (profs.tool?.has ?? []).map(t => `tool:${TOOL[t]}`).filter(t => !t.endsWith("undefined"));
  const tChoices = profs.tool?.choices ? [{ count: profs.tool.choices.count, pool: profs.tool.choices.items.map(t => `tool:${TOOL[t]}`).filter(t => !t.endsWith("undefined")) }] : [];
  if ( tGrants.length || tChoices.length ) trait(tGrants, tChoices, "Tools");
  const sGrants = (profs.skill?.has ?? []).map(s => `skills:${SKILL[s]}`);
  const sPool = (profs.skill?.choices?.items ?? []).filter(Boolean).map(s => SKILL[s]).filter(Boolean).map(s => `skills:${s}`);
  trait(sGrants, sPool.length ? [{ count: profs.skill.choices.count, pool: sPool }] : [], "Skills");

  const byLevel = Object.groupBy(features, f => f.level);
  for ( const [level, fs] of Object.entries(byLevel) ) {
    A("ItemGrant", Number(level), {
      items: fs.map(f => ({ uuid: uuid("classfeatures", featureIds[f.id]._id), optional: false })), optional: false,
      spell: { ability: [], preparation: "", uses: { max: "", per: "" } }
    }, { title: "Features" });
  }
  adv.push(...scaleValues(klass));
  const subclassLevel = klass.progression?.subclass?.[0] ?? 3;
  A("Subclass", subclassLevel, {}, { title: "Subclass" });
  for ( const level of klass.progression?.abi ?? [] ) {
    A("AbilityScoreImprovement", level, { points: 2, fixed: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, cap: 2, locked: [] });
  }

  const casting = powercasting(klass);
  const subclasses = DATA.subclasses.filter(s => s.klass === klass.id);
  const prof = (k, label) => profs[k]?.text ? `<p><strong>${label}:</strong> ${profs[k].text}</p>` : "";
  const equip = (klass.startingEquipment ?? []).map(e => `<li>${e.text}</li>`).join("");
  const html = [
    klass.homebrew ? `<aside class="notable"><p><strong>Homebrew</strong> class by ${klass.author}.</p></aside>` : "",
    `<p><em>${klass.snippet ?? ""}</em></p>`, cleanHTML(klass.html),
    `<h3>Hit Points</h3><p><strong>Hit Dice:</strong> 1d${klass.hitDie} per ${klass.name.toLowerCase()} level<br><strong>Hit Points at 1st Level:</strong> ${klass.hitDie} + your Constitution modifier<br><strong>Hit Points at Higher Levels:</strong> 1d${klass.hitDie} (or ${klass.hitDie / 2 + 1}) + your Constitution modifier per level after 1st</p>`,
    `<h3>Proficiencies</h3>${prof("armor", "Armor")}${prof("weapon", "Weapons")}${prof("tool", "Tools")}${prof("saving-throw", "Saving Throws")}${prof("skill", "Skills")}`,
    equip ? `<h3>Starting Equipment</h3><ul>${equip}</ul>` : "",
    `<h2>${klass.name} Progression</h2>`, classTable(klass, features),
    subclasses.length ? `<h2>Subclasses</h2><ul>${subclasses.map(s => `<li>${link("subclasses", subclassIds[s.id]._id, s.name)}${s.author ? ` <em>(homebrew, ${s.author})</em>` : ""}</li>`).join("")}</ul>` : ""
  ].join("");

  const doc = item({
    _id, name: klass.name, type: "class", img: IMG[klass.id] ?? IMG.feature,
    flags: { me5e: { n7: klass.id } },
    system: {
      description: { value: html, chat: "" }, source: source(!!klass.homebrew, klass.author), identifier: klass.id,
      levels: 1, hd: { denomination: `d${klass.hitDie}`, spent: 0, additional: "" }, advancement: adv,
      spellcasting: casting ? { progression: casting.progression, ability: casting.ability, preparation: { formula: "" } } : { progression: "none", ability: "", preparation: {} },
      primaryAbility: { value: klass.primaryAbility ?? [], all: false },
      startingEquipment: [], wealth: ""
    }
  });
  emit("classes", doc);
}

/* -------------------------------------------- */
/*  Feats & backgrounds                         */
/* -------------------------------------------- */

function convertFeat(f) {
  const _id = id("feat", f.id);
  const advancement = [...asiAdvancement(f.id, f.mechanics), ...proficiencyAdvancements(f.id, f.mechanics)];
  for ( const m of f.mechanics ?? [] ) {
    if ( (m.type !== "model-choice") || (m.model !== "species") ) continue;
    const species = [].concat(m.limits?.find(l => l.attr === "species")?.value ?? []);
    const options = DATA.species.filter(x => (x.type === "subspecies") && species.includes(x.species) && traitIds[x.id]);
    if ( !options.length ) continue;
    advancement.push({ _id: id("adv", f.id, "species-choice").slice(0, 16), type: "ItemChoice", level: 0,
      title: m.label ?? "Choose an option",
      configuration: { choices: { 0: { count: m.selections ?? 1, replacement: false } }, allowDrops: false, type: "feat",
        pool: options.map(o => ({ uuid: uuid("speciestraits", traitIds[o.id]._id) })),
        spell: { ability: [], preparation: "", uses: { max: "", per: "" } }, restriction: { type: "race", subtype: "" } },
      value: { added: {}, replaced: {} } });
  }
  const prereq = f.prerequisite ?? f.prereq;
  let html = cleanHTML(f.html);
  if ( f.note ) html = `<p><em>${f.note}</em></p>${html}`;
  const doc = item({
    _id, name: f.name, type: "feat", img: IMG.feat, effects: traitEffects(_id, f.name, f.mechanics),
    flags: { me5e: { n7: f.id, ...sitFlag(f.mechanics) } },
    system: {
      description: { value: html, chat: "" }, source: source(), identifier: f.id,
      requirements: typeof prereq === "string" ? text(prereq) : "", type: { value: "feat", subtype: "" },
      uses: { max: "", spent: 0, recovery: [] }, activities: {}, advancement, properties: [],
      prerequisites: { level: null, items: [], repeatable: false }
    }
  });
  emit("feats", doc);
}

function convertBackground(b) {
  const _id = id("background", b.id);
  const advancement = proficiencyAdvancements(b.id, b.mechanics).map(a => ({ ...a, level: 0 }));
  const doc = item({
    _id, name: b.name, type: "background", img: IMG.background, flags: { me5e: { n7: b.id } },
    system: {
      description: { value: cleanHTML(b.html), chat: "" }, source: source(), identifier: b.id, advancement,
      startingEquipment: [], wealth: b.startingCredits ? String(b.startingCredits) : ""
    }
  });
  emit("backgrounds", doc);
}

/* -------------------------------------------- */
/*  Rules journal                               */
/* -------------------------------------------- */

function convertRules() {
  const index = DATA.manualIndex;
  const pages = id("journal", "manual");
  const byId = Object.fromEntries(DATA.manual.map(m => [m.id, m]));
  const order = [];
  const walk = node => {
    if ( Array.isArray(node) ) return node.forEach(walk);
    if ( node && typeof node === "object" ) {
      if ( node.id && byId[node.id] && !order.includes(node.id) ) order.push(node.id);
      Object.values(node).forEach(walk);
    } else if ( typeof node === "string" && byId[node] && !order.includes(node) ) order.push(node);
  };
  walk(index);
  for ( const m of DATA.manual ) if ( !order.includes(m.id) ) order.push(m.id);
  const journal = (key, name, entries) => {
    const _id = id("journal", key);
    return {
      _id, name, img: IMG.rules, folder: null, sort: 0, ownership: { default: 0 }, flags: {}, categories: [],
      pages: entries.map((e, i) => {
        const pid = id("page", key, e.id);
        return {
          _id: pid, name: e.title ?? e.name, type: "text", sort: (i + 1) * 100000, ownership: { default: -1 }, flags: {},
          title: { show: true, level: 1 }, text: { format: 1, content: cleanHTML(e.html) }, system: {}, image: {}, video: { controls: true, volume: 0.5 },
          src: null, category: null, _stats: stats(), _key: `!journal.pages!${_id}.${pid}`
        };
      }),
      _stats: stats(), _key: `!journal!${_id}`
    };
  };
  void pages;
  const manual = journal("manual", "Mass Effect 5e — Player's Manual", order.map(k => byId[k]));
  emit("rules", manual);
  const conditions = journal("conditions", "Conditions", DATA.conditions.map(c => ({ ...c, title: c.name })));
  emit("rules", conditions);
  const props = journal("weapon-properties", "Weapon Properties", DATA.weaponProperties.map(c => ({ ...c, title: c.name })));
  emit("rules", props);
  const license = journal("license", "License & Credits", [{
    id: "credits", title: "License & Credits",
    html: fs.readFileSync(path.join(ROOT, "utils/n7/credits.html"), "utf8")
  }]);
  emit("rules", license);
}

/* -------------------------------------------- */
/*  Run                                         */
/* -------------------------------------------- */

PACKS.forEach(resetPack);

// Order matters: features & items first so classes / species can link to them.
DATA.features.forEach(convertFeature);
convertFightingStyles();
DATA.powers.forEach(convertPower);
DATA.weapons.forEach(convertWeapon);
DATA.armor.forEach(convertArmor);
customArmor();
DATA.gear.forEach(convertGear);
DATA.mods.forEach(convertMod);
DATA.traits.forEach(convertTrait);
DATA.species.filter(s => s.type === "subspecies").forEach(convertSubspecies);
DATA.species.filter(s => s.type !== "subspecies").forEach(convertSpecies);
DATA.subclasses.forEach(convertSubclass);
DATA.classes.forEach(convertClass);
DATA.feats.forEach(convertFeat);
DATA.backgrounds.forEach(convertBackground);
convertRules();

// Generated powercasting tables consumed by module/me5e/spellcasting.mjs.
const tablesFile = path.join(ROOT, "module/me5e/tables.mjs");
fs.writeFileSync(tablesFile, `/**
 * GENERATED by utils/n7/import-n7.mjs from the n7.world class data — do not edit by hand.
 *   biotic:   class identifier → [level 1..20] → slots per power level (1st, 2nd, …)
 *   tech:     class identifier → [level 1..20] → [tech points, tech point limit]
 *   sentinel: [level 1..20] → [number of slots, slot level]
 */
export default ${JSON.stringify(tables, null, 2)};
`);

const reportFile = path.join(ROOT, "utils/n7/import-report.json");
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
console.log("n7 import:", report.counts);
if ( report.warnings.length ) console.log(`${report.warnings.length} warnings → utils/n7/import-report.json`);
