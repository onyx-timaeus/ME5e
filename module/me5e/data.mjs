/**
 * ME5e data model extensions.
 *
 * Adds a `system.me5e` namespace to characters, NPCs and equipment instead of editing the upstream
 * schemas, so dnd5e merges stay conflict-free.
 *
 *   Actor  system.me5e.shields     { value, max, regen, bonus, regenBonus }  kinetic barriers
 *          system.me5e.barrier     { value, die }                          biotic barrier ticks
 *          system.me5e.techArmor   { value, max }                          Sentinel tech armor
 *          system.me5e.armor       derived { ac, dex, pieces, heavy, medium, strength }
 *   Item   system.me5e.placement   head | chest | arms | legs | body
 *          system.me5e.shields     { capacity, regen }
 *          system.me5e.set         armor set identifier (set bonuses as Active Effects)
 */
import { bestArmorClass, computeArmor } from "./armor.mjs";
import AttributesFields from "../data/actor/templates/attributes.mjs";

const { BooleanField, NumberField, SchemaField, StringField } = foundry.data.fields;

/** Schema for the actor-side ME5e defenses. */
function actorSchema() {
  const int = (initial=0, extra={}) => new NumberField({ required: true, nullable: false, integer: true, min: 0, initial, ...extra });
  return new SchemaField({
    shields: new SchemaField({
      value: int(0),
      max: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      regen: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      bonus: new NumberField({ integer: true, nullable: false, initial: 0 }),
      regenBonus: new NumberField({ integer: true, nullable: false, initial: 0 })
    }),
    barrier: new SchemaField({
      value: int(0),
      // Per tick: `dice` × `die` + `bonus`. Class features change these with Active Effects
      // (Heavy Barrier dice = 2, Ultimate Barrier dice = 3, Improved Barrier die = d10 / d12).
      die: new StringField({ required: true, initial: "d8" }),
      dice: int(1, { min: 1 }),
      bonus: new NumberField({ required: true, nullable: false, integer: true, initial: 0 }),
      // Tactical Barrier: choose how many ticks to spend (0+) instead of exactly one.
      tactical: new BooleanField({ required: true, initial: false })
    }),
    techArmor: new SchemaField({
      value: int(0),
      max: int(0)
    })
  });
}

/** Schema for item-side ME5e armor data. */
function equipmentSchema() {
  return new SchemaField({
    placement: new StringField({ required: true, blank: true, initial: "" }),
    shields: new SchemaField({
      capacity: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      regen: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 })
    }),
    set: new StringField({ required: true, blank: true, initial: "" })
  });
}

/* -------------------------------------------- */

/* -------------------------------------------- */

/**
 * Build an actor data model subclass that carries the ME5e namespace.
 * @param {typeof TypeDataModel} Base
 * @returns {typeof TypeDataModel}
 */
function extendActor(Base) {
  return class extends Base {
    static defineSchema() {
      const schema = super.defineSchema();
      schema.me5e = actorSchema();
      // New actors use piece-based ME5e armor class.
      const calc = schema.attributes?.fields?.ac?.fields?.calc;
      if ( calc ) calc.initial = "me5e";
      return schema;
    }

    /** @override */
    prepareDerivedData() {
      super.prepareDerivedData();
      const me5e = this.me5e;
      if ( !me5e ) return;
      const armor = me5e.armor ??= computeArmor(this.parent);
      const shields = me5e.shields;
      const baseMax = shields.max ?? armor.capacity;
      const baseRegen = shields.regen ?? armor.regen;
      shields.max = Math.max(baseMax + (shields.bonus ?? 0), 0);
      shields.regen = Math.max(baseRegen + (shields.regenBonus ?? 0), 0);
      shields.value = Math.clamp(shields.value, 0, shields.max);
      shields.pct = shields.max ? Math.round((shields.value / shields.max) * 100) : 0;
      me5e.techArmor.value = Math.min(me5e.techArmor.value, Math.max(me5e.techArmor.max, me5e.techArmor.value));
      const b = me5e.barrier;
      b.die = /^d\d+$/.test(b.die) ? b.die : "d8";
      b.formula = `${b.dice}${b.die}${b.bonus ? ` + ${b.bonus}` : ""}`;
    }
  };
}

/**
 * Build the equipment data model subclass.
 * @param {typeof TypeDataModel} Base
 * @returns {typeof TypeDataModel}
 */
function extendEquipment(Base) {
  return class extends Base {
    static defineSchema() {
      const schema = super.defineSchema();
      schema.me5e = equipmentSchema();
      return schema;
    }
  };
}

/* -------------------------------------------- */

/**
 * Swap in the extended data models. Called right after dnd5e assigns its own in `init`.
 */
export function registerDataModels() {
  const actors = CONFIG.Actor.dataModels;
  for ( const type of ["character", "npc"] ) {
    const cls = extendActor(actors[type]);
    Object.defineProperty(cls, "name", { value: `ME5e${actors[type].name}` });
    actors[type] = cls;
  }
  const Equipment = extendEquipment(CONFIG.Item.dataModels.equipment);
  Object.defineProperty(Equipment, "name", { value: "ME5eEquipmentData" });
  CONFIG.Item.dataModels.equipment = Equipment;

  // Piece-based ME5e armor class.
  const prepareArmorClass = AttributesFields.prepareArmorClass;
  AttributesFields.prepareArmorClass = function(rollData) {
    const ac = this.attributes.ac;
    // dnd5e's "default" calc reads armor.value, which ME5e armor pieces don't use → treat it as ME5e armor.
    if ( this.me5e && (ac.calc === "default") ) ac.calc = "me5e";
    let best;
    if ( this.me5e ) {
      const armor = this.me5e.armor = computeArmor(this.parent);
      best = bestArmorClass(this.parent, armor);
      // Highest of worn armor and natural-armor alternatives, plus conditional bonuses (formula: 10 + @…me5e).
      ac.me5e = best.value - 10 + best.bonus;
    }
    prepareArmorClass.call(this, rollData);
    if ( (ac.calc === "me5e") && this.me5e ) {
      ac.dex = this.me5e.armor.dex;
      if ( best?.source ) ac.label = best.source;
      const warn = game.i18n.localize("DND5E.WarnMultipleArmor");
      this.parent._preparationWarnings = this.parent._preparationWarnings.filter(w => w.message !== warn);
    }
  };

  // Token bars & consumable resources.
  CONFIG.DND5E.consumableResources.push("me5e.barrier.value", "me5e.shields.value", "me5e.techArmor.value");
  Hooks.once("setup", () => {
    for ( const type of ["character", "npc"] ) {
      const t = CONFIG.Actor.trackableAttributes[type];
      if ( !t ) continue;
      t.bar.push("me5e.shields", "spells.tech");
      t.value.push("me5e.barrier.value", "me5e.techArmor.value");
    }
  });
}
