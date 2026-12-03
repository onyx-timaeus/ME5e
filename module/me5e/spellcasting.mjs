/**
 * ME5e powercasting.
 *
 *  - `spell`  → **Biotic power slots** (Adept, Vanguard, Explorer). Multi-level slots, long rest.
 *               Single-classed casters use their own class table; multiclass uses the Adept table
 *               (Adept + ½ Vanguard + ½ Explorer, rounded down), as in the Player's Manual.
 *  - `pact`   → **Sentinel power slots**. All slots share one level, recover on a short rest.
 *               Sentinels cast biotic *and* tech powers with these slots.
 *  - `tech`   → **Tech points** (Engineer, Infiltrator, Musician, Tracker). A point pool; casting a
 *               power costs points equal to its level, capped by the Tech Point Limit. Long rest.
 */
import { MultiLevelSpellcasting, SingleLevelSpellcasting, SlotSpellcasting, SpellcastingModel }
  from "../data/spellcasting/spellcasting-model.mjs";
import { ME5E } from "./config.mjs";
import TABLES from "./tables.mjs";

/* -------------------------------------------- */
/*  Biotic slots                                */
/* -------------------------------------------- */

export class BioticSpellcasting extends MultiLevelSpellcasting {
  /** @override */
  prepareSlots(spells, actor, progression) {
    const classes = actor.itemTypes.class.filter(c => c.spellcasting?.type === this.key);
    let slots;
    if ( classes.length === 1 ) {
      const cls = classes[0];
      const table = TABLES.biotic[cls.identifier] ?? ME5E.bioticTable;
      slots = table[Math.clamp(cls.system.levels, 1, table.length) - 1] ?? [];
    } else {
      const level = progression[this.key] ?? 0;
      slots = level ? ME5E.bioticTable[Math.min(level, ME5E.bioticTable.length) - 1] : [];
    }
    for ( const level of Array.fromRange(Object.keys(CONFIG.DND5E.spellLevels).length - 1, 1) ) {
      const slot = spells[this.getSpellSlotKey(level)] ??= { value: 0 };
      slot.label = this.getLabel({ level });
      slot.level = level;
      slot.max = Number.isNumeric(slot.override) ? Math.max(parseInt(slot.override), 0) : slots[level - 1] ?? 0;
      slot.value = Math.clamp(slot.value ?? 0, 0, slot.max);
      slot.type = this.key;
    }
  }

  /** @override */
  computeProgression(progression, actor, cls, spellcasting, count) {
    const prog = this.progression?.[spellcasting?.progression];
    if ( !prog ) return;
    progression[this.key] += Math.floor(spellcasting.levels / (prog.divisor ?? 1));
  }
}

/* -------------------------------------------- */
/*  Sentinel slots                              */
/* -------------------------------------------- */

export class SentinelSpellcasting extends SingleLevelSpellcasting {
  /** @override */
  computeProgression(progression, actor, cls, spellcasting) {
    progression[this.key] += spellcasting.levels;
  }
}

/* -------------------------------------------- */
/*  Tech points                                 */
/* -------------------------------------------- */

export class TechPointSpellcasting extends SlotSpellcasting {
  static get TYPE() {
    return "points";
  }

  /** @override */
  get isPoints() {
    return true;
  }

  /** @override */
  getSpellSlotKey(level) {
    if ( level === 0 ) return "spell0";
    return `${this.key}${level}`;
  }

  /** Key of the stored point pool. */
  get poolKey() {
    return this.key;
  }

  /** @override */
  getLabel({ level }={}) {
    if ( !level ) return game.i18n.localize("ME5E.Tech.Points");
    return game.i18n.format("ME5E.Tech.LevelLabel", { level });
  }

  /** @override */
  getAvailableLevels(actor) {
    const pool = actor.system.spells?.[this.poolKey];
    if ( !pool?.max ) return [];
    return Array.fromRange(pool.limit ?? 0, 1).filter(l => pool.value >= l);
  }

  /** @override */
  computeProgression(progression, actor, cls, spellcasting) {
    const prog = this.progression?.[spellcasting?.progression];
    if ( !prog ) return;
    progression[this.key] += Math.floor(spellcasting.levels / (prog.divisor ?? 1));
  }

  /**
   * Resolve tech points and the tech point limit.
   * @param {Actor5e} actor
   * @param {object} progression
   * @returns {{ points: number, limit: number }}
   */
  resolvePool(actor, progression) {
    const classes = actor.itemTypes.class.filter(c => c.spellcasting?.type === this.key);
    if ( classes.length === 1 ) {
      const cls = classes[0];
      const table = TABLES.tech[cls.identifier] ?? ME5E.techTable;
      const [points=0, limit=0] = table[Math.clamp(cls.system.levels, 1, table.length) - 1] ?? [];
      return { points, limit };
    }
    const level = progression[this.key] ?? 0;
    if ( !level ) return { points: 0, limit: 0 };
    const [points, limit] = ME5E.techTable[Math.min(level, ME5E.techTable.length) - 1];
    return { points, limit };
  }

  /** @override */
  prepareSlots(spells, actor, progression) {
    let { points, limit } = this.resolvePool(actor, progression);
    const pool = spells[this.poolKey] ??= { value: 0 };
    if ( Number.isNumeric(pool.override) ) points = Math.max(parseInt(pool.override), 0);
    if ( !points && !pool.max ) {
      // No tech points: still provide empty per-level entries, so a tech power on the sheet never breaks the
      // spellbook (dnd5e looks the entry up for every power level it lists).
      for ( let level = 1; level <= 9; level++ ) {
        spells[this.getSpellSlotKey(level)] ??= { type: this.key, level, label: this.getLabel({ level }), max: 0, value: 0, derived: true };
      }
      return;
    }
    pool.type = this.key;
    pool.label = this.getLabel();
    pool.max = points;
    pool.level = 0; // keeps the pool itself out of the slot picker; levels come from the derived entries
    pool.limit = limit;
    pool.value = Math.clamp(pool.value ?? 0, 0, pool.max);
    pool.isPool = true;

    // Derived per-level "slots" so the usage dialog and spellbook can offer a level to spend.
    for ( let level = 1; level <= 9; level++ ) {
      const key = this.getSpellSlotKey(level);
      const usable = level <= limit;
      spells[key] = {
        type: this.key, level, label: this.getLabel({ level }),
        max: usable ? Math.floor(pool.max / level) : 0, value: usable ? Math.floor(pool.value / level) : 0, derived: true
      };
    }
  }
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/**
 * Replace the dnd5e spellcasting methods with the ME5e ones. Runs in `init`, before
 * `SpellcastingModel.fromConfig()` instantiates them.
 * @param {object} DND5E
 */
export function configureSpellcasting(DND5E) {
  // Register the new model types.
  const types = SpellcastingModel.TYPES;
  types[TechPointSpellcasting.TYPE] = TechPointSpellcasting;
  types.multi = BioticSpellcasting;
  types.single = SentinelSpellcasting;

  const sentinelTable = Object.fromEntries((TABLES.sentinel ?? []).map(([slots, level], i) => [i + 1, { slots, level }]));

  DND5E.spellcasting = {
    atwill: { label: "ME5E.Power.Method.AtWill", order: -30 },
    innate: { label: "ME5E.Power.Method.Innate", order: -20 },
    spell: {
      label: "ME5E.Power.Method.Biotic",
      type: "multi",
      cantrips: true,
      prepares: true,
      order: 10,
      img: "systems/me5e/icons/me5e/biotic.svg",
      table: ME5E.bioticTable,
      progression: {
        adept: { label: "ME5E.Power.Progression.Adept", divisor: 1 },
        vanguard: { label: "ME5E.Power.Progression.Vanguard", divisor: 2 },
        explorer: { label: "ME5E.Power.Progression.Explorer", divisor: 2 }
      }
    },
    pact: {
      label: "ME5E.Power.Method.Sentinel",
      type: "single",
      cantrips: true,
      prepares: true,
      order: 20,
      img: "systems/me5e/icons/me5e/sentinel.svg",
      table: sentinelTable,
      progression: {
        sentinel: { label: "ME5E.Power.Progression.Sentinel", divisor: 1 }
      }
    },
    tech: {
      label: "ME5E.Power.Method.Tech",
      type: "points",
      cantrips: true,
      prepares: true,
      order: 30,
      img: "systems/me5e/icons/me5e/tech.svg",
      exclusive: { slots: true, spells: true },
      progression: {
        engineer: { label: "ME5E.Power.Progression.Engineer", divisor: 1 },
        musician: { label: "ME5E.Power.Progression.Musician", divisor: 1 },
        infiltrator: { label: "ME5E.Power.Progression.Infiltrator", divisor: 2 },
        tracker: { label: "ME5E.Power.Progression.Tracker", divisor: 2 }
      }
    }
  };

  // Tech points & biotic slots return on a long rest; Sentinel slots on a short rest too.
  DND5E.restTypes.short.recoverSpellSlotTypes = new Set(["pact"]);
  DND5E.restTypes.long.recoverSpellSlotTypes = new Set(["spell", "pact", "tech"]);
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/**
 * Convert a derived `techN` slot spend into an N-point spend from the pool.
 * @param {Activity} activity
 * @param {object} usageConfig
 * @param {object} messageConfig
 * @param {object} updates
 */
export function onActivityConsumption(activity, usageConfig, messageConfig, updates) {
  const model = CONFIG.DND5E.spellcasting[activity.item?.system.method];
  if ( !(model instanceof TechPointSpellcasting) ) return;
  const actor = activity.actor;
  const spells = actor.system.spells;
  for ( const key of Object.keys(updates.actor ?? {}) ) {
    const match = key.match(/^system\.spells\.([a-z]+)(\d)\.value$/);
    if ( !match || (match[1] !== model.key) ) continue;
    const level = Number(match[2]);
    delete updates.actor[key];
    const pool = spells[model.poolKey];
    updates.actor[`system.spells.${model.poolKey}.value`] = Math.max((pool?.value ?? 0) - level, 0);
  }
}

/** Remove derived tech slots from rest updates so they never reach the source data. */
export function onPreRestCompleted(actor, result) {
  for ( const key of Object.keys(result.updateData ?? {}) ) {
    if ( /^system\.spells\.tech\d\.value$/.test(key) ) delete result.updateData[key];
  }
}
