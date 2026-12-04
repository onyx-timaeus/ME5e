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
import { applyArmorRules, registerArmorMovement } from "./rules.mjs";
import AttributesFields from "../data/actor/templates/attributes.mjs";

const { BooleanField, NumberField, SchemaField, StringField } = foundry.data.fields;

/** Schema for the actor-side ME5e defenses. */
function actorSchema() {
  const int = (initial=0, extra={}) => new NumberField({ required: true, nullable: false, integer: true, min: 0, initial, ...extra });
  return new SchemaField({
    shields: new SchemaField({
      value: int(0, { label: "ME5E.Defense.Shields" }),
      max: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      regen: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      bonus: new NumberField({ integer: true, nullable: false, initial: 0 }),
      regenBonus: new NumberField({ integer: true, nullable: false, initial: 0 })
    }),
    barrier: new SchemaField({
      value: int(0, { label: "ME5E.Barrier.Ticks" }),
      // Per tick: `dice` × `die` + `bonus`. Class features change these with Active Effects
      // (Heavy Barrier dice = 2, Ultimate Barrier dice = 3, Improved Barrier die = d10 / d12).
      die: new StringField({ required: true, initial: "d8" }),
      dice: int(1, { min: 1 }),
      bonus: new NumberField({ required: true, nullable: false, integer: true, initial: 0 }),
      // Tactical Barrier: choose how many ticks to spend (0+) instead of exactly one.
      tactical: new BooleanField({ required: true, initial: false }),
      // Ticks spent by the last power / feature use (Nova: X d8 where X = ticks spent).
      spent: int(0),
      // Sheet configuration: show the barrier panel without a Barrier feature, and override ticks / charges.
      enabled: new BooleanField({ required: true, initial: false }),
      ticksMax: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      charges: new SchemaField({
        max: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
        spent: int(0, { label: "ME5E.Barrier.Charges" })
      })
    }),
    techArmor: new SchemaField({
      value: int(0, { label: "ME5E.Defense.TechArmor" }),
      max: int(0)
    }),
    // Power bonuses from gear, armor and mods (dnd5e has no power damage bonus for save / damage powers).
    // damage: formula added to every power damage roll. reroll.<type>: reroll power damage dice below this number.
    powers: new SchemaField({
      damage: new StringField({ required: true, blank: true, initial: "" }),
      reroll: new SchemaField({ biotic: int(0), tech: int(0), combat: int(0) })
    }),
    // Burst Fire (burst-fire.mjs), set by Active Effects: dc = DC bonus formula (Assault "+ 2", Rally Point
    // "+ @prof"), heat = heat cost change (Turbocharge "- 1"), perTarget = DC per targeted creature (Improved
    // Assault), granted = every gun can Burst Fire (Turbocharge).
    burst: new SchemaField({
      dc: new StringField({ required: true, blank: true, initial: "" }),
      heat: new StringField({ required: true, blank: true, initial: "" }),
      perTarget: int(0),
      granted: new BooleanField({ required: true, initial: false })
    })
  });
}

/** Schema for item-side ME5e armor data. */
function equipmentSchema() {
  return new SchemaField({
    placement: new StringField({ required: true, blank: true, initial: "" }),
    shields: new SchemaField({
      capacity: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      regen: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      // Personal shield generators are not additive: they compete with worn armor shields (the higher applies).
      additive: new BooleanField({ required: true, initial: true })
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

  // ME5e carrying capacity (Player's Manual › Using Ability Scores › Lifting and Carrying):
  //   Strength × 5 kg, × 10 kg while wearing armor (servos); push / drag / lift twice that. Weapons in your
  //   4 weapon slots (+ holster mods / Scavenger armor; two-handed = 2 slots) and the armor you wear don't count. Credits weigh nothing.
  //   Variant encumbrance (dnd5e "variant" setting): only weapons & armor count, encumbered above Str × 2.5 kg,
  //   heavily encumbered above Str × 5 kg.
  const prepareEncumbrance = AttributesFields.prepareEncumbrance;
  AttributesFields.prepareEncumbrance = function(rollData, options={}) {
    if ( !this.me5e || this.isVehicle ) return prepareEncumbrance.call(this, rollData, options);
    const variant = game.settings.get("me5e", "encumbrance") === "variant";
    const items = this.parent.items;
    const isArmor = i => (i.type === "equipment") && i.system.me5e?.placement;
    let slots = 4 + (Number(this.parent.flags?.me5e?.weaponSlots) || 0);
    const slotted = new Set();
    for ( const w of items.filter(i => (i.type === "weapon") && i.system.equipped) ) {
      const need = w.system.properties?.has("two") ? 2 : 1;
      if ( need <= slots ) { slotted.add(w.id); slots -= need; }
    }
    const validate = variant
      ? (i => (i.type === "weapon") || isArmor(i))
      : (i => !(isArmor(i) && i.system.equipped) && !slotted.has(i.id));
    prepareEncumbrance.call(this, rollData, { ...options, validateItem: i => validate(i) && (options.validateItem?.(i) ?? true) });
    const enc = this.attributes.encumbrance;
    const metric = game.settings.get("me5e", "metricWeightUnits");
    const str = this.abilities.str?.value ?? 10;
    const keys = Object.keys(CONFIG.DND5E.actorSizes);
    const sizeConfig = CONFIG.DND5E.actorSizes[keys[keys.indexOf(this.traits.size)]];
    const sizeMod = sizeConfig?.capacityMultiplier ?? 1;
    const unit = metric ? 1 : 3; // ME5e gives kg; imperial values are 3× (5 → 15, 10 → 30)
    const wearing = items.some(i => isArmor(i) && i.system.equipped);
    const t = enc.thresholds;
    if ( variant ) {
      t.encumbered = (str * 2.5 * unit * sizeMod).toNearest(0.1);
      t.heavilyEncumbered = (str * 5 * unit * sizeMod).toNearest(0.1);
      t.maximum = (str * (wearing ? 10 : 5) * unit * sizeMod * 2).toNearest(0.1);
    } else {
      t.maximum = (str * (wearing ? 10 : 5) * unit * sizeMod).toNearest(0.1);
      t.encumbered = t.maximum;
      t.heavilyEncumbered = t.maximum;
    }
    enc.max = t.maximum;
    enc.mod = sizeMod;
    enc.stops = {
      encumbered: Math.clamp((t.encumbered * 100) / enc.max, 0, 100),
      heavilyEncumbered: Math.clamp((t.heavilyEncumbered * 100) / enc.max, 0, 100)
    };
    enc.pct = Math.clamp((enc.value * 100) / enc.max, 0, 100);
    enc.encumbered = enc.value > t.heavilyEncumbered;
  };

  // Piece-based ME5e armor class.
  const prepareArmorClass = AttributesFields.prepareArmorClass;
  AttributesFields.prepareArmorClass = function(rollData) {
    const ac = this.attributes.ac;
    // dnd5e's "default" calc reads armor.value, which ME5e armor pieces don't use → treat it as ME5e armor.
    if ( this.me5e && (ac.calc === "default") ) ac.calc = "me5e";
    let best;
    if ( this.me5e ) {
      const armor = this.me5e.armor = computeArmor(this.parent);
      applyArmorRules(this);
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

  registerArmorMovement(AttributesFields);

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
