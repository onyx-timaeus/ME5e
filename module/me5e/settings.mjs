/**
 * ME5e settings & default overrides.
 */

/** Defaults that differ from upstream dnd5e. ME5e is built on the 2014 rules and plays in metres. */
const DEFAULT_OVERRIDES = {
  rulesVersion: "legacy",
  metricLengthUnits: true,
  metricWeightUnits: true,
  honorScore: false,
  sanityScore: false,
  currencyWeight: false // credits are digital: no weight
};

/**
 * Wrap `game.settings.register` so upstream registrations pick up ME5e defaults.
 * Must run before dnd5e's `registerSystemSettings()`.
 */
export function overrideSettingDefaults() {
  const register = game.settings.register.bind(game.settings);
  game.settings.register = function(namespace, key, data) {
    if ( (namespace === "me5e") && (key in DEFAULT_OVERRIDES) ) data = { ...data, default: DEFAULT_OVERRIDES[key] };
    return register(namespace, key, data);
  };
}

/** Register ME5e-only settings. */
export function registerSettings() {
  game.settings.register("me5e", "primersAndDetonators", {
    name: "ME5E.Settings.Primers.Name",
    hint: "ME5E.Settings.Primers.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register("me5e", "defenseChatSummary", {
    name: "ME5E.Settings.DefenseSummary.Name",
    hint: "ME5E.Settings.DefenseSummary.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register("me5e", "barrierOnInitiative", {
    name: "ME5E.Settings.BarrierOnInitiative.Name",
    hint: "ME5E.Settings.BarrierOnInitiative.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register("me5e", "flagScopeMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "setBonusMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "itemMechanicsMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "iconMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "powerBonusMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "powerAdvancementMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "traitEffectsMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "doubleTapMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "burstFireMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "rarityMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "advancementChangesMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "effectDescriptionMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "modItemMigration", {
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register("me5e", "coolWeaponsOnRest", {
    name: "ME5E.Settings.CoolWeapons.Name",
    hint: "ME5E.Settings.CoolWeapons.Hint",
    scope: "world", config: true, type: Boolean, default: false
  });
}
