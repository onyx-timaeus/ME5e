/**
 * ME5e piece-based armor (Player's Manual › Armor / AC and Armor Bonuses & Limitations).
 */
import { ME5E } from "./config.mjs";
import { modShields } from "./mods.mjs";

/**
 * Compute ME5e armor AC & shields from equipped armor pieces.
 * @param {Actor5e} actor
 * @returns {object}
 */
export function computeArmor(actor) {
  const result = { ac: 0, dex: 0, pieces: 0, light: 0, medium: 0, heavy: 0, strength: 0, capacity: 0, regen: 0,
    nonProficient: 0, stealthDisadvantage: false };
  const filled = new Set();
  let generator = null;
  for ( const item of actor.items ) {
    if ( (item.type !== "equipment") || !item.system.equipped ) continue;
    const me5e = item.system.me5e;
    const installed = modShields(item);
    const capacity = (me5e?.shields?.capacity ?? 0) + installed.capacity;
    const regen = (me5e?.shields?.regen ?? 0) + installed.regen;
    if ( me5e?.shields?.additive === false ) {
      if ( !generator || (capacity > generator.capacity) || ((capacity === generator.capacity) && (regen > generator.regen)) ) {
        generator = { capacity, regen, name: item.name };
      }
    } else {
      result.capacity += capacity;
      result.regen += regen;
    }
    const placement = ME5E.armorPlacements[me5e?.placement];
    const type = item.system.type?.value;
    if ( !placement || !(type in ME5E.armorBonus) ) continue;
    for ( const slot of placement.slots ) {
      if ( filled.has(slot) ) continue;
      filled.add(slot);
      result.ac += ME5E.armorBonus[type][slot] ?? 0;
      if ( slot !== "head" ) {
        result.pieces++;
        result[type]++;
        // Armor proficiency: pieces the wearer is not proficient with (dnd5e armor proficiency of the type).
        if ( (item.system.prof?.multiplier ?? 1) < 1 ) result.nonProficient++;
      }
    }
  }
  // A personal shield generator replaces worn shields when it is better.
  if ( generator && ((generator.capacity > result.capacity)
    || ((generator.capacity === result.capacity) && (generator.regen > result.regen))) ) {
    result.capacity = generator.capacity;
    result.regen = generator.regen;
    result.shieldSource = generator.name;
  }
  const dexMod = actor.system.abilities?.dex?.mod ?? 0;
  if ( result.heavy ) result.dex = 0;
  else if ( result.medium ) result.dex = Math.min(dexMod, 2);
  else result.dex = dexMod;
  const heavyReq = ME5E.armorStrength.heavy[Math.min(result.heavy, 3)] ?? 0;
  const mediumReq = ME5E.armorStrength.medium[Math.min(result.medium, 3)] ?? 0;
  result.strength = Math.max(heavyReq, mediumReq);
  // Stealth column: 1+ heavy piece or 3+ medium pieces.
  result.stealthDisadvantage = (result.heavy >= 1) || (result.medium >= 3);
  return result;
}

/**
 * Pick the best armor class among ME5e armor and natural-armor alternatives, plus conditional bonuses.
 *
 * Items carry `flags.me5e.naturalArmor = { base, mod, unarmored }` (species traits compete with worn
 * armor — "if the armor you wear would leave you with a lower AC"; `unarmored` ones such as Nanite
 * Armor only work without armor pieces or a shield) and `flags.me5e.acBonus = { flat, mod, armor, barrier }`
 * (Void Body: + Wis in light armor; Improved Barrier: +2 while barrier is active).
 * @param {Actor5e} actor
 * @param {object} armor  Result of `computeArmor`.
 * @returns {{ value: number, source: string|null, bonus: number }}  `value` is the full base AC (10 + …).
 */
export function bestArmorClass(actor, armor) {
  const abilities = actor.system.abilities ?? {};
  const mod = key => abilities[key]?.mod ?? 0;
  const shieldEquipped = actor.items.some(i => (i.type === "equipment") && i.system.equipped && (i.system.type?.value === "shield"));
  const unarmored = (armor.pieces === 0) && !shieldEquipped;
  let best = { value: 10 + armor.ac + armor.dex, source: null };
  let bonus = 0;
  for ( const item of actor.items ) {
    const flags = item.flags?.me5e;
    if ( !flags ) continue;
    // Gear and armor only count while equipped.
    if ( ("equipped" in item.system) && !item.system.equipped ) continue;
    const natural = flags.naturalArmor;
    if ( natural && (!natural.unarmored || unarmored) ) {
      const value = Number(natural.base ?? 10) + (natural.mod ? mod(natural.mod) : 0);
      if ( value > best.value ) best = { value, source: item.name };
    }
    const b = flags.acBonus;
    if ( b ) {
      if ( b.armor && !((armor.pieces > 0) && (armor[b.armor] === armor.pieces)) ) continue;
      if ( b.barrier && !(actor.system.me5e?.barrier?.value > 0) ) continue;
      bonus += Number(b.flat ?? 0) + (b.mod ? mod(b.mod) : 0);
    }
  }
  return { ...best, bonus };
}

/**
 * Whether an armor set bonus effect must be suppressed: it applies only from the first equipped piece of its
 * set, and only while at least `threshold` pieces of the set are equipped.
 * @param {ActiveEffect} effect
 * @returns {boolean|null}  Null when the effect is not a set bonus.
 */
export function setBonusSuppressed(effect) {
  const flag = effect.flags?.me5e?.setBonus;
  if ( !flag ) return null;
  const item = effect.parent;
  const actor = item?.parent;
  if ( !actor || (actor.documentName !== "Actor") ) return true;
  const pieces = actor.items
    .filter(i => (i.type === "equipment") && i.system.equipped && (i.system.me5e?.set === flag.set))
    .sort((a, b) => a.id.localeCompare(b.id));
  if ( pieces.length < flag.threshold ) return true;
  return pieces[0] !== item;
}

/** Make dnd5e's effect suppression respect armor set bonuses. */
export function registerSetBonuses() {
  const proto = CONFIG.ActiveEffect.documentClass.prototype;
  if ( proto.__me5eSetBonus ) return;
  proto.__me5eSetBonus = true;
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(proto), "isSuppressed")
    ?? Object.getOwnPropertyDescriptor(proto, "isSuppressed");
  const own = Object.getOwnPropertyDescriptor(proto, "isSuppressed") ?? descriptor;
  Object.defineProperty(proto, "isSuppressed", {
    configurable: true,
    get() {
      if ( own.get.call(this) ) return true;
      return setBonusSuppressed(this) === true;
    }
  });
}

/**
 * The piece that carries a set's bonuses for an actor: the first equipped piece (by id) or, with none equipped,
 * the first owned piece. Its set bonus effects are the ones shown and applied.
 * @param {Actor5e} actor
 * @param {string} set
 * @returns {Item5e|null}
 */
export function setCarrier(actor, set) {
  const owned = actor.items.filter(i => (i.type === "equipment") && (i.system.me5e?.set === set)).sort((a, b) => a.id.localeCompare(b.id));
  return owned.find(i => i.system.equipped) ?? owned[0] ?? null;
}

/**
 * Hide the duplicate copies of set bonus effects (every piece carries them) from an actor sheet's effects lists.
 * @param {Actor5e} actor
 * @param {HTMLElement} root
 */
export function hideDuplicateSetBonuses(actor, root) {
  for ( const li of root.querySelectorAll("li[data-effect-id][data-parent-id]") ) {
    const item = actor.items.get(li.dataset.parentId);
    const effect = item?.effects.get(li.dataset.effectId);
    const flag = effect?.flags?.me5e?.setBonus;
    if ( !flag ) continue;
    if ( setCarrier(actor, flag.set) !== item ) li.remove();
  }
}

/**
 * Set bonus section for an armor piece's tooltip: every threshold, the active ones highlighted.
 * @param {Item5e} item
 * @returns {string}  HTML, empty when the item is not part of a set.
 */
export function setBonusTooltip(item) {
  const set = item.system.me5e?.set;
  if ( !set ) return "";
  const effects = item.effects.filter(e => e.flags?.me5e?.setBonus?.set === set)
    .sort((a, b) => a.flags.me5e.setBonus.threshold - b.flags.me5e.setBonus.threshold);
  if ( !effects.length ) return "";
  const actor = item.actor;
  const equipped = actor ? actor.items.filter(i => (i.type === "equipment") && i.system.equipped && (i.system.me5e?.set === set)).length : 0;
  const name = effects[0].name.replace(/\s*\(\d+\/\d+\)$/, "");
  const max = effects[0].name.match(/\/(\d+)\)$/)?.[1] ?? "";
  const rows = effects.map(e => {
    const t = e.flags.me5e.setBonus.threshold;
    const active = !!actor && (equipped >= t);
    const text = (e.description ?? "").replace(/<p><em>Applied as a reminder[\s\S]*?<\/p>/, "").replace(/<\/?p>/g, " ").trim();
    return `<li class="${active ? "active" : "inactive"}"><span class="threshold">${t}</span> ${text}</li>`;
  }).join("");
  const count = actor ? `${equipped}/${max}` : `–/${max}`;
  return `<section class="me5e-tooltip-set"><h4>${name} <span class="count">${count}</span></h4><ul class="unlist">${rows}</ul></section>`;
}
