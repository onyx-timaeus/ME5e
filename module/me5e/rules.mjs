/**
 * ME5e core rules that dnd5e has no equivalent for (Player's Manual: Armor, Weapon Properties, Shields).
 *
 * Armor (computed in armor.mjs `computeArmor`):
 *  - Strength column: speed − 4 m (10 ft) when Strength is below the requirement of the worn pieces.
 *  - Stealth column: 1+ heavy piece or 3+ medium pieces → disadvantage on Dexterity (Stealth).
 *  - 2+ pieces without proficiency → disadvantage on ability checks, saving throws and attack rolls with Str or Dex;
 *    4 pieces without proficiency → you cannot cast powers.
 * Weapons:
 *  - Heavy: Strength below 15 → disadvantage on attack rolls with the weapon.
 *  - Recoil: Strength or Dexterity for attack and damage (like Finesse) — weapon.mjs `availableAbilities`.
 *  - Double Tap: the bonus-action attack (flags.me5e.doubleTap) adds no positive ability modifier to damage.
 */
import AdvantageModeField from "../data/fields/advantage-mode-field.mjs";

/** Armor speed reduction in metres (10 ft). */
const SPEED_PENALTY = 4;

/**
 * Add a source of disadvantage to a roll mode field of prepared actor data.
 * @param {object} system   Actor system data.
 * @param {string} keyPath  e.g. "skills.ste.roll.mode".
 */
function addDisadvantage(system, keyPath) {
  if ( foundry.utils.getProperty(system, keyPath) === undefined ) return;
  const counts = AdvantageModeField.getCounts(system, keyPath);
  counts.disadvantages.count++;
  foundry.utils.setProperty(system, keyPath, AdvantageModeField.resolveMode(system, keyPath, counts));
}

/**
 * Apply the armor limitations to prepared actor data (called after ME5e armor is computed).
 * @param {object} system  Actor system data with `me5e.armor`.
 */
export function applyArmorRules(system) {
  const armor = system.me5e?.armor;
  if ( !armor ) return;
  if ( armor.stealthDisadvantage ) addDisadvantage(system, "skills.ste.roll.mode");
  if ( armor.nonProficient >= 2 ) {
    for ( const a of ["str", "dex"] ) {
      addDisadvantage(system, `abilities.${a}.check.roll.mode`);
      addDisadvantage(system, `abilities.${a}.save.roll.mode`);
    }
  }
}

/** Wrap dnd5e's movement preparation: heavy / medium armor without the Strength slows you by 4 m. */
export function registerArmorMovement(AttributesFields) {
  if ( AttributesFields.__me5eMovement ) return;
  AttributesFields.__me5eMovement = true;
  const original = AttributesFields.prepareMovement;
  AttributesFields.prepareMovement = function(...args) {
    original.apply(this, args);
    const armor = this.me5e?.armor;
    const str = this.abilities?.str?.value ?? 0;
    if ( !armor?.strength || (str >= armor.strength) ) return;
    // Krogan, Yahg, Power Armor Training: "ignore the Strength requirement of armor".
    if ( this.parent?.flags?.me5e?.ignoreArmorStrength ) return;
    let max = 0;
    for ( const type of Object.keys(CONFIG.DND5E.movementTypes) ) {
      const speed = this.attributes.movement[type];
      if ( speed ) this.attributes.movement[type] = Math.max(0, speed - SPEED_PENALTY);
      max = Math.max(max, this.attributes.movement[type] ?? 0);
    }
    this.attributes.movement.speed = this.attributes.movement.walk;
    this.attributes.movement.max = max;
    this.attributes.movement.armorPenalty = SPEED_PENALTY;
  };
}

/**
 * Attack roll: Heavy weapons below Str 15, Str/Dex attacks while wearing 2+ non-proficient pieces.
 * @param {object} config  AttackRollProcessConfiguration.
 */
export function onPreRollAttack(config) {
  const activity = config.subject;
  const item = activity?.item;
  const actor = activity?.actor;
  if ( !item || !actor?.system.me5e ) return;
  const reasons = [];
  if ( (item.type === "weapon") && item.system.properties?.has("hvy") && ((actor.system.abilities?.str?.value ?? 0) < 15) ) {
    reasons.push(game.i18n.localize("ME5E.Rules.HeavyWeapon"));
  }
  const ability = activity.ability ?? activity.attack?.ability;
  if ( ((actor.system.me5e.armor?.nonProficient ?? 0) >= 2) && ["str", "dex"].includes(ability) ) {
    reasons.push(game.i18n.localize("ME5E.Rules.ArmorNonProficient"));
  }
  if ( !reasons.length ) return;
  config.disadvantage = true;
  for ( const roll of config.rolls ?? [] ) {
    roll.options ??= {};
    roll.options.disadvantage = true;
  }
  ui.notifications.info(game.i18n.format("ME5E.Rules.Disadvantage", { name: item.name, reasons: reasons.join(", ") }));
}

/**
 * Damage roll: the Double Tap bonus attack adds no positive ability modifier.
 * @param {object} config  DamageRollProcessConfiguration.
 */
export function onPreRollDamage(config) {
  if ( !config.subject?.flags?.me5e?.doubleTap ) return;
  for ( const roll of config.rolls ?? [] ) {
    if ( (roll.data?.mod ?? 0) >= 0 ) roll.parts = roll.parts.filter(p => p.trim() !== "@mod");
  }
}

/**
 * Power use: 4 armor pieces without proficiency → no powers.
 * @param {Activity} activity
 * @returns {boolean|void}
 */
export function onPreUseActivity(activity) {
  if ( activity.item?.type !== "spell" ) return;
  if ( (activity.actor?.system.me5e?.armor?.nonProficient ?? 0) < 4 ) return;
  ui.notifications.warn(game.i18n.format("ME5E.Rules.NoPowersInArmor", { name: activity.actor.name }));
  return false;
}
