/**
 * Mass Effect 5e configuration overlay.
 *
 * Everything here mutates the upstream `DND5E` config object during `init`, before the
 * system finishes registering. Keeping it in one place means an upstream dnd5e merge rarely
 * touches ME5e code: `module/config.mjs` stays (almost) identical to upstream.
 */

export const ME5E = {};

/** Metres per foot used by ME5e (5 ft square = 2 m). */
ME5E.METRES_PER_FOOT = 0.4;

/* -------------------------------------------- */
/*  Armor                                       */
/* -------------------------------------------- */

/** Armor placements. Body armor counts as chest + arms + legs. */
ME5E.armorPlacements = {
  head: { label: "ME5E.Armor.Placement.Head", slots: ["head"] },
  chest: { label: "ME5E.Armor.Placement.Chest", slots: ["chest"] },
  arms: { label: "ME5E.Armor.Placement.Arms", slots: ["arms"] },
  legs: { label: "ME5E.Armor.Placement.Legs", slots: ["legs"] },
  body: { label: "ME5E.Armor.Placement.Body", slots: ["chest", "arms", "legs"] }
};

/** AC bonus by armor type and slot (Player's Manual › Armor / AC table). */
ME5E.armorBonus = {
  light: { head: 0, chest: 1, arms: 0, legs: 0 },
  medium: { head: 0, chest: 2, arms: 1, legs: 1 },
  heavy: { head: 0, chest: 3, arms: 2, legs: 2 }
};

/** Strength requirements by number of medium / heavy pieces. */
ME5E.armorStrength = {
  heavy: { 1: 13, 2: 15, 3: 16 },
  medium: { 2: 12, 3: 13 }
};

/* -------------------------------------------- */
/*  Primers & Detonators                        */
/* -------------------------------------------- */

/**
 * Primed types and their detonation effects. Scaling steps apply at the primer's level 5/11/17.
 * `formula` entries use dnd5e enricher syntax so the chat card stays interactive.
 */
ME5E.primedTypes = {
  cold: {
    label: "ME5E.Primed.Cold", icon: "systems/me5e/icons/me5e/primed-cold.svg",
    radius: 4, save: { ability: "str", dc: [15, 16, 17, 18] }, condition: "frozen"
  },
  fire: {
    label: "ME5E.Primed.Fire", icon: "systems/me5e/icons/me5e/primed-fire.svg",
    radius: 4, damage: { type: "fire", dice: ["1d6", "2d6", "3d6", "4d6"] }, burning: true
  },
  force: {
    label: "ME5E.Primed.Force", icon: "systems/me5e/icons/me5e/primed-force.svg",
    radius: 0, damage: { type: "force", dice: ["2d6", "3d6", "4d6", "5d6"] }, knockback: 6, condition: "prone"
  },
  lightning: {
    label: "ME5E.Primed.Lightning", icon: "systems/me5e/icons/me5e/primed-lightning.svg",
    radius: 4, damage: { type: "lightning", dice: ["3d4", "4d4", "5d4", "6d4"] }
  },
  necrotic: {
    label: "ME5E.Primed.Necrotic", icon: "systems/me5e/icons/me5e/primed-necrotic.svg",
    radius: 0, damage: { type: "necrotic", dice: ["1d12", "1d12", "1d12", "1d12"] },
    save: { ability: "con", dc: [13, 13, 13, 13] }, condition: "stunned"
  },
  radiant: {
    label: "ME5E.Primed.Radiant", icon: "systems/me5e/icons/me5e/primed-radiant.svg",
    radius: 4, damage: { type: "radiant", dice: ["3d4", "3d4", "3d4", "3d4"] },
    save: { ability: "con", dc: [15, 15, 15, 15] }, condition: "poisoned", while: "poisoned"
  }
};

/** Scaling tier for a primer level: 0 (1–4), 1 (5–10), 2 (11–16), 3 (17+). */
ME5E.primedTier = level => (level >= 17) ? 3 : (level >= 11) ? 2 : (level >= 5) ? 1 : 0;

/* -------------------------------------------- */
/*  Powercasting tables                         */
/* -------------------------------------------- */

/** Multiclass tech table (Engineer progression) — [points, limit] by effective level. */
ME5E.techTable = [
  [2, 1], [4, 1], [5, 1], [7, 1], [11, 2], [13, 2], [15, 2], [17, 2], [20, 3], [23, 3],
  [26, 3], [26, 3], [30, 4], [30, 4], [34, 4], [34, 4], [39, 5], [42, 5], [45, 6], [50, 6]
];

/** Multiclass biotic slot table (Adept progression), capped at 5th level. */
ME5E.bioticTable = [
  [2], [4], [6], [7], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6, 1], [7, 6, 2],
  [7, 6, 3], [7, 6, 3], [7, 6, 3, 1], [7, 6, 3, 1], [7, 6, 3, 2], [7, 6, 3, 2],
  [7, 6, 3, 2, 1], [7, 6, 4, 2, 1], [7, 6, 5, 2, 1], [7, 6, 5, 3, 1]
];

/* -------------------------------------------- */
/*  Apply                                       */
/* -------------------------------------------- */

/**
 * Mutate the dnd5e configuration object into the ME5e ruleset.
 * @param {object} DND5E  The upstream config (`CONFIG.DND5E`).
 */
export function applyConfig(DND5E) {
  DND5E.ME5E = ME5E;
  DND5E.ASCII = `
  __  __ ___ ___ ___
 |  \\/  | __| __| __|  Mass Effect 5e for Foundry VTT
 | |\\/| | _||__ \\ _|   built on the dnd5e system
 |_|  |_|___|___/___|`;

  /* ---- Item rarity: ME5e tiers (common, uncommon, rare, spectre) ---- */
  DND5E.itemRarity = {
    common: "ME5E.Rarity.Common",
    uncommon: "ME5E.Rarity.Uncommon",
    rare: "ME5E.Rarity.Rare",
    spectre: "ME5E.Rarity.Spectre",
    varies: "ME5E.Rarity.Varies"
  };

  /* ---- Skills: drop fantasy skills, add Electronics / Engineering / Science / Vehicle Handling ---- */
  for ( const key of ["arc", "ani", "nat", "rel"] ) delete DND5E.skills[key];
  Object.assign(DND5E.skills, {
    ele: { label: "ME5E.Skill.Electronics", ability: "int", fullKey: "electronics", icon: "icons/tools/scribal/lens-blue.webp" },
    eng: { label: "ME5E.Skill.Engineering", ability: "int", fullKey: "engineering", icon: "icons/tools/smithing/hammer-sledge-steel-grey.webp" },
    sci: { label: "ME5E.Skill.Science", ability: "int", fullKey: "science", icon: "icons/tools/laboratory/vials-blue-pink.webp" },
    veh: { label: "ME5E.Skill.VehicleHandling", ability: "dex", fullKey: "vehicleHandling", icon: "icons/tools/navigation/compass-plain-blue.webp" }
  });
  for ( const skill of Object.values(DND5E.skills) ) delete skill.reference;

  /* ---- Weapons ---- */
  DND5E.weaponTypes = {
    assaultRifle: "ME5E.Weapon.Type.AssaultRifle",
    heavyPistol: "ME5E.Weapon.Type.HeavyPistol",
    shotgun: "ME5E.Weapon.Type.Shotgun",
    smg: "ME5E.Weapon.Type.SMG",
    sniperRifle: "ME5E.Weapon.Type.SniperRifle",
    melee: "ME5E.Weapon.Type.Melee",
    heavyWeapon: "ME5E.Weapon.Type.HeavyWeapon",
    natural: "DND5E.WeaponNatural",
    improv: "DND5E.WeaponImprov"
  };
  DND5E.weaponProficiencies = {
    ar: "ME5E.Weapon.Prof.AssaultRifle",
    hp: "ME5E.Weapon.Prof.HeavyPistol",
    sg: "ME5E.Weapon.Prof.Shotgun",
    smg: "ME5E.Weapon.Prof.SMG",
    sr: "ME5E.Weapon.Prof.SniperRifle",
    mel: "ME5E.Weapon.Prof.Melee",
    hw: "ME5E.Weapon.Prof.HeavyWeapon"
  };
  DND5E.weaponProficienciesMap = {
    assaultRifle: "ar", heavyPistol: "hp", shotgun: "sg", smg: "smg",
    sniperRifle: "sr", melee: "mel", heavyWeapon: "hw", natural: true
  };
  DND5E.weaponTypeMap = {
    assaultRifle: "ranged", heavyPistol: "ranged", shotgun: "ranged", smg: "ranged",
    sniperRifle: "ranged", heavyWeapon: "ranged", melee: "melee"
  };
  DND5E.weaponIds = {};
  DND5E.ammoIds = {};
  DND5E.weaponMasteries = {};

  /* ---- Item properties (weapon properties from the PM appendix) ---- */
  const props = {
    arc: "ME5E.Property.Arc", burstFire: "ME5E.Property.BurstFire", doubleTap: "ME5E.Property.DoubleTap",
    hipFire: "ME5E.Property.HipFire", recoil: "ME5E.Property.Recoil", silent: "ME5E.Property.Silent",
    vented: "ME5E.Property.Vented", unique: "ME5E.Property.Unique",
    bypassShields: "ME5E.Property.BypassShields", bypassBarrier: "ME5E.Property.BypassBarrier",
    detonates: "ME5E.Property.Detonates", primes: "ME5E.Property.Primes"
  };
  for ( const [key, label] of Object.entries(props) ) {
    DND5E.itemProperties[key] = { label, isPhysical: false };
  }
  DND5E.validProperties.weapon = new Set([
    "fin", "hvy", "lgt", "rch", "thr", "two", "ver", "spc",
    "arc", "burstFire", "doubleTap", "hipFire", "recoil", "silent", "vented", "unique",
    "bypassShields", "bypassBarrier", "detonates"
  ]);
  DND5E.validProperties.spell = new Set(["concentration", "detonates", "primes", "bypassShields", "bypassBarrier"]);
  DND5E.validProperties.feat = new Set([...(DND5E.validProperties.feat ?? []), "detonates", "bypassShields"]);

  /* ---- Armor ---- */
  DND5E.armorClasses.me5e = {
    label: "ME5E.Armor.ACCalc",
    formula: "10 + @attributes.ac.me5e"
  };
  DND5E.armorIds = {};
  DND5E.shieldIds = {};

  /* ---- Tools (ME5e tool & kit list) ---- */
  DND5E.toolTypes = { art: "DND5E.ToolArtisans", kit: "ME5E.Tool.Kits", starship: "ME5E.Tool.Starship" };
  DND5E.toolProficiencies = { ...DND5E.toolTypes };
  // Tool names (dnd5e resolves tool labels through trait "children" maps when no base item exists).
  DND5E.me5eToolLabels = {"armorsmith": "Armorsmith's Workbench", "brewer": "Brewer's Supplies", "chemist": "Chemist's Supplies", "cook": "Cook's Utensils", "disguise": "Disguise Kit", "gaming": "Gaming Set", "hacking": "Hacking Tools", "medical": "Medical Kit", "music": "Musical Instrument", "painter": "Painter's Supplies", "shipDrive": "Starship System (Drive)", "shipEws": "Starship System (EWS)", "shipHelm": "Starship System (Helm)", "shipNav": "Starship System (Navigation)", "shipSsc": "Starship System (SSC)", "shipWeapons": "Starship System (Weapons)", "tailor": "Tailor's Tools", "thief": "Thieves' tools", "tinker": "Tinker's Tools", "vehicle": "Vehicles", "weaponsmith": "Weaponsmith's Workbench"};
  DND5E.traits.tool.children = { ...(DND5E.traits.tool.children ?? {}), me5e: "me5eToolLabels" };
  DND5E.tools = {
    armorsmith: { ability: "int", id: "" }, brewer: { ability: "int", id: "" }, chemist: { ability: "int", id: "" },
    cook: { ability: "wis", id: "" }, disguise: { ability: "cha", id: "" }, gaming: { ability: "wis", id: "" },
    hacking: { ability: "int", id: "" }, medical: { ability: "wis", id: "" }, music: { ability: "cha", id: "" },
    painter: { ability: "wis", id: "" }, tailor: { ability: "dex", id: "" }, thief: { ability: "dex", id: "" },
    tinker: { ability: "int", id: "" }, vehicle: { ability: "dex", id: "" }, weaponsmith: { ability: "int", id: "" },
    shipDrive: { ability: "int", id: "" }, shipEws: { ability: "int", id: "" }, shipHelm: { ability: "dex", id: "" },
    shipNav: { ability: "int", id: "" }, shipSsc: { ability: "wis", id: "" }, shipWeapons: { ability: "dex", id: "" }
  };

  /* ---- Damage & healing ---- */
  DND5E.damageTypes.bleed = {
    label: "ME5E.Damage.Bleed", icon: "systems/me5e/icons/svg/damage/piercing.svg",
    color: new Color(0x8B0000), isPhysical: false
  };
  DND5E.healingTypes.shields = {
    label: "ME5E.Healing.Shields", icon: "systems/me5e/icons/svg/damage/force.svg",
    color: new Color(0x3DA9FC)
  };

  /* ---- Conditions ---- */
  delete DND5E.conditionTypes.petrified;
  for ( const c of Object.values(DND5E.conditionTypes) ) delete c.reference;
  Object.assign(DND5E.conditionTypes, {
    frozen: {
      name: "ME5E.Condition.Frozen", img: "systems/me5e/icons/me5e/frozen.svg",
      statuses: ["incapacitated"], riders: ["primedCold"]
    },
    lifted: {
      name: "ME5E.Condition.Lifted", img: "systems/me5e/icons/me5e/lifted.svg",
      statuses: ["restrained"], riders: ["primedForce"]
    },
    targeting: { name: "ME5E.Condition.Targeting", img: "systems/me5e/icons/me5e/targeting.svg" },
    indoctrinated: { name: "ME5E.Condition.Indoctrinated", img: "systems/me5e/icons/me5e/indoctrinated.svg", levels: 6 }
  });
  for ( const [key, cfg] of Object.entries(ME5E.primedTypes) ) {
    const id = `primed${key.capitalize()}`;
    DND5E.conditionTypes[id] = { name: cfg.label, img: cfg.icon, pseudo: false };
  }
  DND5E.statusEffects.shieldRegen = {
    name: "ME5E.Status.ShieldRegen", img: "systems/me5e/icons/me5e/shield-regen.svg", order: 99
  };
  DND5E.statusEffects.barrier = {
    name: "ME5E.Status.Barrier", img: "systems/me5e/icons/me5e/barrier.svg", order: 98
  };

  /* ---- Powers (spell schools → power types) ---- */
  DND5E.spellSchools = {
    bio: { label: "ME5E.Power.Type.Biotic", icon: "systems/me5e/icons/me5e/biotic.svg", fullKey: "biotic" },
    tec: { label: "ME5E.Power.Type.Tech", icon: "systems/me5e/icons/me5e/tech.svg", fullKey: "tech" },
    cbt: { label: "ME5E.Power.Type.Combat", icon: "systems/me5e/icons/me5e/combat.svg", fullKey: "combat" }
  };
  // Powers have no vocal/somatic/material components; keep concentration.
  for ( const key of ["vocal", "somatic", "material", "ritual"] ) DND5E.validProperties.spell?.delete?.(key);
  DND5E.SPELL_LISTS = [];
  DND5E.spellScrollIds = {};

  /* ---- Currency: Credits ---- */
  DND5E.currencies = {
    cr: { label: "ME5E.Currency.Credits", abbreviation: "ME5E.Currency.Abbr", conversion: 1,
      icon: "systems/me5e/icons/me5e/credits.svg" }
  };
  DND5E.defaultCurrency = "cr";

  /* ---- Units: ME5e plays in metres ---- */
  DND5E.defaultUnits.length = { imperial: "m", metric: "m" };

  /* ---- Creature types ---- */
  DND5E.creatureTypes.synthetic = {
    label: "ME5E.Creature.Synthetic", plural: "ME5E.Creature.SyntheticPl",
    icon: "icons/svg/circle.svg", detectAlignment: false
  };

  /* ---- Languages ---- */
  DND5E.languages = {
    standard: {
      label: "DND5E.Language.Category.Standard",
      children: {
        common: "ME5E.Language.GalacticCommon", asari: "ME5E.Language.Asari", batarian: "ME5E.Language.Batarian",
        drell: "ME5E.Language.Drell", elcor: "ME5E.Language.Elcor", hanar: "ME5E.Language.Hanar",
        khelish: "ME5E.Language.Khelish", krogan: "ME5E.Language.Krogan", salarian: "ME5E.Language.Salarian",
        turian: "ME5E.Language.Turian", volus: "ME5E.Language.Volus", vorcha: "ME5E.Language.Vorcha",
        yahg: "ME5E.Language.Yahg", shelesh: "ME5E.Language.Shelesh", kett: "ME5E.Language.Kett",
        prothean: "ME5E.Language.Prothean", collector: "ME5E.Language.Collector", binary: "ME5E.Language.Binary"
      }
    }
  };

  /* ---- Source books ---- */
  DND5E.sourceBooks = {
    "ME5e PM": "ME5E.Source.PlayersManual",
    "ME5e HB": "ME5E.Source.Homebrew"
  };

  /* ---- Remove SRD compendium wiring ---- */
  DND5E.sourcePacks = { BACKGROUNDS: "me5e.backgrounds", CLASSES: "me5e.classes", ITEMS: "me5e.items", RACES: "me5e.species" };
  for ( const key of Object.keys(DND5E.rules ?? {}) ) delete DND5E.rules[key];
}
