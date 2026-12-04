/**
 * ME5e Burst Fire (weapon property).
 *
 * Rules (Player's Manual, weapon properties): instead of a single-target attack the weapon targets a 4 m (10 ft) cube
 * within its normal range. Each creature in the area makes a Dexterity saving throw or takes the weapon's normal
 * damage. DC = 8 + your Dexterity modifier (+ your proficiency bonus if you are proficient with the weapon).
 * The action uses 3 heat.
 *
 * Everything that changes it is applied here, live:
 *  - the weapon's Burst Fire property, also when a mod adds it (Burst Fire System) or removes it (Single Fire System)
 *  - Turbocharge (combat power): any ranged weapon gains Burst Fire until the end of the turn, 1 heat less
 *  - Fighting Style "Assault": DC + 2; Path of War "Improved Assault": DC + 1 per targeted creature
 *  - Rally Point (Exaltation Anointed trait): DC + proficiency bonus for the next Burst Fire this turn
 * Actor fields (set by Active Effects): system.me5e.burst { dc, heat, perTarget, granted }.
 * Weapon flag: flags.me5e.burstHeat overrides the base heat cost (M-7 Lancer: 2).
 *
 * Every gun gets a Burst Fire activity (flags.me5e.burstFire). It is only offered while the weapon has Burst Fire.
 */

/** Weapon types that can Burst Fire (guns; melee and heavy weapons cannot). */
export const BURST_TYPES = new Set(["assaultRifle", "heavyPistol", "shotgun", "smg", "sniperRifle"]);
const BASE_HEAT = 3;

/** Is this a Burst Fire activity? */
export const isBurst = activity => !!activity?.flags?.me5e?.burstFire;

/**
 * Whether the weapon can Burst Fire right now: it has the property (own, mod or effect) or Turbocharge grants it.
 * @param {Item5e} item
 * @returns {boolean}
 */
export function canBurst(item) {
  if ( item?.type !== "weapon" ) return false;
  if ( item.system.properties?.has("burstFire") ) return true;
  return !!item.actor?.system.me5e?.burst?.granted && BURST_TYPES.has(item.system.type?.value);
}

/** Evaluate a bonus formula from an Active Effect field ("+ 2 + @prof") to a number. */
function bonus(formula, rollData) {
  if ( !formula ) return 0;
  try {
    const f = Roll.replaceFormulaData(String(formula), rollData, { missing: "0" });
    return Number(Roll.safeEval(f)) || 0;
  } catch(err) {
    return 0;
  }
}

/**
 * Burst Fire numbers for a weapon.
 * @param {Item5e} item
 * @param {object} [options]
 * @param {number} [options.targets]  Targeted creatures (Improved Assault). Defaults to the user's current targets.
 * @returns {{ dc: number, heat: number, proficient: boolean, parts: string[] }}
 */
export function burstNumbers(item, { targets }={}) {
  const actor = item.actor;
  const rollData = actor?.getRollData?.({ deterministic: true }) ?? {};
  const dex = actor?.system.abilities?.dex?.mod ?? 0;
  const prof = actor?.system.attributes?.prof ?? 0;
  const proficient = (item.system.prof?.multiplier ?? (item.system.proficient ? 1 : 0)) >= 1;
  const b = actor?.system.me5e?.burst ?? {};
  const parts = [`8`, `${dex} Dex`];
  let dc = 8 + dex;
  if ( proficient ) { dc += prof; parts.push(`${prof} Prof`); }
  const extra = bonus(b.dc, rollData);
  if ( extra ) { dc += extra; parts.push(`${extra} ${game.i18n.localize("ME5E.Burst.Bonus")}`); }
  const per = Number(b.perTarget) || 0;
  const n = targets ?? (game.user?.targets?.size ?? 0);
  if ( per && n ) { dc += per * n; parts.push(`${per * n} (${n}×)`); }
  const base = Number(item.flags?.me5e?.burstHeat) || BASE_HEAT;
  const heat = Math.max(0, base + bonus(b.heat, rollData));
  return { dc, heat, proficient, parts };
}

/**
 * Activity data for a weapon's Burst Fire. Damage is the weapon's base damage, filled in live.
 * @param {string} id  Activity id.
 * @returns {object}
 */
export function burstActivityData(id) {
  return {
    _id: id, type: "save", name: "Burst Fire", sort: 1, img: "",
    activation: { type: "action", value: 1, condition: "", override: false },
    consumption: { targets: [{ type: "itemUses", target: "", value: String(BASE_HEAT), scaling: {} }], scaling: { allowed: false, max: "" }, spellSlot: false },
    description: { chatFlavor: "" },
    duration: { units: "inst", concentration: false, override: false },
    effects: [],
    range: { override: false },
    target: { prompt: true, override: true, template: { type: "cube", size: "4", units: "m", contiguous: false, count: "", stationary: false, width: "", height: "" },
      affects: { type: "creature", count: "", choice: false, special: "" } },
    uses: { spent: 0, recovery: [], max: "" },
    visibility: { level: { min: null, max: null } },
    damage: { onSave: "none", parts: [{ number: 1, denomination: 8, bonus: "", types: ["piercing"], custom: { enabled: false, formula: "" }, scaling: { mode: "", number: null, formula: "" } }] },
    save: { ability: ["dex"], dc: { calculation: "", formula: "8 + @abilities.dex.mod" } },
    flags: { me5e: { burstFire: true } }
  };
}

/**
 * Wrap the save activity so Burst Fire uses live numbers and is only usable while the weapon can Burst Fire.
 */
export function registerBurstFire() {
  const Save = CONFIG.DND5E.activityTypes?.save?.documentClass;
  if ( !Save || Save.prototype.__me5eBurst ) return;
  Save.prototype.__me5eBurst = true;

  const final = Save.prototype.prepareFinalData;
  Save.prototype.prepareFinalData = function(...args) {
    if ( isBurst(this) && (this.item?.type === "weapon") ) {
      // The weapon's normal damage: its dice, damage bonus (mods / effects) and type, no ability modifier.
      const base = this.item.system.damage?.base;
      const part = this.damage.parts?.[0];
      if ( base && part ) {
        part.number = base.number;
        part.denomination = base.denomination;
        part.bonus = String(base.bonus ?? "").trim().replace(/^\+\s*/, "");
        part.types = new Set(base.types ?? []);
        if ( base.custom && part.custom ) {
          part.custom.enabled = base.custom.enabled;
          part.custom.formula = base.custom.formula;
        }
      }
    }
    final.apply(this, args);
    if ( !isBurst(this) || !this.item ) return;
    const { dc, heat } = burstNumbers(this.item);
    this.save.dc.value = dc;
    this.labels.save = game.i18n.format("DND5E.SaveDC", { dc, ability: CONFIG.DND5E.abilities.dex?.label ?? "" });
    const target = this.consumption.targets?.find(t => t.type === "itemUses");
    if ( target ) target.value = String(heat);
  };

  let proto = Save.prototype;
  let original = null;
  while ( proto && !original ) {
    original = Object.getOwnPropertyDescriptor(proto, "canUse")?.get;
    proto = Object.getPrototypeOf(proto);
  }
  Object.defineProperty(Save.prototype, "canUse", {
    configurable: true,
    get() {
      const ok = original ? original.call(this) : true;
      if ( !ok || !isBurst(this) ) return ok;
      return canBurst(this.item);
    }
  });
}

/** Double Tap needs the weapon's Double Tap property (Single Fire System removes it). */
export function registerDoubleTap() {
  const Attack = CONFIG.DND5E.activityTypes?.attack?.documentClass;
  if ( !Attack || Attack.prototype.__me5eDoubleTap ) return;
  Attack.prototype.__me5eDoubleTap = true;
  let proto = Attack.prototype;
  let original = null;
  while ( proto && !original ) {
    original = Object.getOwnPropertyDescriptor(proto, "canUse")?.get;
    proto = Object.getPrototypeOf(proto);
  }
  Object.defineProperty(Attack.prototype, "canUse", {
    configurable: true,
    get() {
      const ok = original ? original.call(this) : true;
      if ( !ok || !this.flags?.me5e?.doubleTap ) return ok;
      return !!this.item?.system.properties?.has("doubleTap");
    }
  });
}

/**
 * Before a Burst Fire: refuse when the weapon cannot Burst Fire; freeze the DC (Improved Assault counts the targets now).
 * @param {Activity} activity
 * @returns {boolean|void}
 */
export function onPreUseActivity(activity) {
  if ( !isBurst(activity) ) return;
  if ( !canBurst(activity.item) ) {
    ui.notifications.warn(game.i18n.format("ME5E.Burst.NotAvailable", { name: activity.item.name }));
    return false;
  }
}

/**
 * After a Burst Fire: one-shot effects (Rally Point) end, and the DC breakdown goes to chat.
 * @param {Activity} activity
 */
export async function onPostUseActivity(activity) {
  if ( !isBurst(activity) ) return;
  const actor = activity.actor;
  const once = actor?.appliedEffects?.filter(e => e.flags?.me5e?.burstOnce) ?? [];
  for ( const e of once ) {
    if ( e.parent?.isEmbedded || (e.parent === actor) ) await e.update({ disabled: true });
  }
}

/**
 * Turn the Burst Fire DC breakdown into a tooltip on the chat card's save button.
 * @param {Item5e} item
 * @returns {string}
 */
export function burstTooltip(item) {
  const { dc, heat, parts } = burstNumbers(item);
  return game.i18n.format("ME5E.Burst.Tooltip", { dc, parts: parts.join(" + "), heat });
}

/* Double Tap (weapon property), defined here because the n7 importer (Node) needs it too; rules.mjs drops the
   positive ability modifier from its damage. */
/**
 * Double Tap activity data: a ranged attack as a bonus action that spends 1 heat.
 * @param {string} id
 * @returns {object}
 */
export function doubleTapActivityData(id) {
  return {
    _id: id, type: "attack", name: "Double Tap", sort: 1, img: "",
    activation: { type: "bonus", value: 1, condition: "after a ranged attack with this weapon", override: false },
    consumption: { targets: [{ type: "itemUses", target: "", value: "1", scaling: {} }], scaling: { allowed: false, max: "" }, spellSlot: false },
    description: { chatFlavor: "" },
    duration: { units: "inst", concentration: false, override: false },
    effects: [],
    range: { override: false },
    target: { prompt: true, override: false, template: { contiguous: false, units: "m" }, affects: { choice: false } },
    uses: { spent: 0, recovery: [], max: "" },
    visibility: { level: { min: null, max: null } },
    attack: { ability: "", bonus: "", critical: { threshold: null }, flat: false, type: { value: "ranged", classification: "weapon" } },
    damage: { critical: { bonus: "" }, includeBase: true, parts: [] },
    flags: { me5e: { doubleTap: true } }
  };
}
