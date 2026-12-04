/**
 * Mass Effect 5e layer for the dnd5e engine.
 *
 * All ME5e behaviour lives in this folder and is attached through three entry points called from
 * `me5e.mjs`, plus dnd5e hooks. Upstream dnd5e files are left untouched except for a few one-line
 * insertions (marked "ME5e:") so `git merge upstream/release-x.y.z` stays easy.
 */
import { applyConfig, ME5E } from "./config.mjs";
import { configureSpellcasting, onActivityConsumption, onPreRestCompleted as onTechRest } from "./spellcasting.mjs";
import { registerDataModels } from "./data.mjs";
import * as defenses from "./defenses.mjs";
import * as heat from "./heat.mjs";
import * as primers from "./primers.mjs";
import * as mods from "./mods.mjs";
import { importN7Character, onRenderActorDirectory } from "./n7-character.mjs";
import { onDefenseAction, registerHelpers } from "./sheet.mjs";
import { hideDuplicateSetBonuses, registerSetBonuses } from "./armor.mjs";
import { activateModTab } from "./mod-editor.mjs";
import { activateAdvancementTab, chooseAdvancement, decoratePowerRows, registerAdvancementOverlay, registerAdvancementTooltip, syncAdvancementEffects } from "./advancements.mjs";
import { decoratePowerCounts, powerBudget } from "./power-counts.mjs";
import * as burst from "./burst-fire.mjs";
import * as rules from "./rules.mjs";
import { decorateRollModes } from "./roll-modes.mjs";
import { overrideSettingDefaults, registerSettings } from "./settings.mjs";
import { migrateEffectDescriptions, migrateModItems, migrateSetBonuses, migrateItemMechanics, migrateIcons, migratePowerBonuses, migratePowerAdvancements, migrateAdvancementChanges, migrateRarity, migrateBurstFire, migrateDoubleTap, migrateTraitEffects, migrateWorldFlags, registerFlagScope } from "./flags.mjs";

export { ME5E, defenses, heat, mods, primers };

/**
 * Called in `init` right after `CONFIG.DND5E` is assigned and before settings are registered.
 */
export function preInit() {
  overrideSettingDefaults();
  registerFlagScope();
  registerHelpers();
}

/**
 * Called in `init` after dnd5e has applied (or skipped) its legacy-rule adjustments, so the ME5e
 * configuration always has the last word.
 * @param {object} DND5E
 */
export function configure(DND5E) {
  applyConfig(DND5E);
  configureSpellcasting(DND5E);
}

/** Called in `init` after dnd5e registers settings. */
export function postSettings() {
  registerSettings();
}

/** Called in `init` right after dnd5e assigns its data models. */
export function postDataModels() {
  registerDataModels();
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => {
  defenses.onPreCalculateHealing(actor, damages, options);
  defenses.onPreCalculateDamage(actor, damages, options);
});
Hooks.on("dnd5e.preApplyDamage", defenses.onPreApplyDamage);
Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
  defenses.onApplyDamage(actor, amount, options);
  primers.onApplyDamage(actor, amount, options);
});
Hooks.on("dnd5e.activityConsumption", (...args) => {
  onActivityConsumption(...args);
  mods.onActivityConsumption(...args);
  defenses.onBarrierConsumption(...args);
});
Hooks.on("dnd5e.preRollAttackV2", config => {
  mods.onPreRollAttack(config);
  rules.onPreRollAttack(config);
});
Hooks.on("dnd5e.preRollDamageV2", (config, dialog, message) => {
  rules.onPreRollDamage(config);
  mods.onPreRollDamage(config, dialog, message);
});
Hooks.on("applyActiveEffect", (doc, change) => mods.onApplyActiveEffect(doc, change));
Hooks.on("dnd5e.renderChatMessage", (message, html) => mods.onRenderChatMessage(message, html));
Hooks.on("dnd5e.preUseActivity", activity => {
  if ( rules.onPreUseActivity(activity) === false ) return false;
  return burst.onPreUseActivity(activity);
});
Hooks.on("dnd5e.postUseActivity", activity => {
  burst.onPostUseActivity(activity);
  defenses.onPostUseActivity(activity);
  heat.onPostUseActivity(activity);
});
Hooks.on("dnd5e.preRestCompleted", (actor, result, config) => {
  onTechRest(actor, result);
  defenses.onPreRestCompleted(actor, result);
  heat.onPreRestCompleted(actor, result, config);
});
Hooks.on("combatTurnChange", defenses.onCombatTurnChange);
// Set bonus suppression must be in place before world documents are prepared (that happens before "setup").
Hooks.once("i18nInit", () => {
  registerSetBonuses();
  registerAdvancementOverlay();
  registerAdvancementTooltip();
  burst.registerBurstFire();
  burst.registerDoubleTap();
});
Hooks.once("setup", () => {
  defenses.wrapApplyDamage(CONFIG.Actor.documentClass);
  mods.registerTooltips();
});
Hooks.on("deleteCombat", defenses.onDeleteCombat);
Hooks.on("updateActor", defenses.onUpdateActor);
Hooks.on("preUpdateCombatant", defenses.onPreUpdateCombatant);
Hooks.on("updateCombatant", defenses.onUpdateCombatant);
Hooks.on("createCombatant", defenses.onCreateCombatant);

/* -------------------------------------------- */
/*  Normalize upstream defaults on new items     */
/* -------------------------------------------- */

// Effects without their own text show their item's description on hover.
Hooks.on("preCreateActiveEffect", (effect, data) => {
  if ( !effect.description && (effect.parent?.documentName === "Item") && effect.parent.system?.description?.value ) {
    effect.updateSource({ description: effect.parent.system.description.value });
  }
});

Hooks.on("preCreateItem", (item, data) => {
  const updates = {};
  const denomination = foundry.utils.getProperty(data, "system.price.denomination") ?? item.system.price?.denomination;
  if ( denomination && !(denomination in CONFIG.DND5E.currencies) ) updates["system.price.denomination"] = CONFIG.DND5E.defaultCurrency;
  if ( item.type === "weapon" ) {
    const type = foundry.utils.getProperty(data, "system.type.value") ?? item.system.type?.value;
    if ( !(type in CONFIG.DND5E.weaponTypes) ) updates["system.type.value"] = "melee";
    // Homebrew weapons: 2 mod slots (the most common n7 value), editable on the item sheet.
    if ( foundry.utils.getProperty(data, "flags.me5e.modSlots") === undefined ) updates["flags.me5e.modSlots"] = 2;
  }
  if ( !foundry.utils.isEmpty(updates) ) item.updateSource(updates);
});

/* -------------------------------------------- */
/*  Item sheet: ME5e armor fields                */
/* -------------------------------------------- */

Hooks.on("renderActorDirectory", onRenderActorDirectory);
Hooks.on("dnd5e.dropItemSheetData", mods.onDropItemSheetData);
Hooks.on("dnd5e.getItemContextOptions", mods.onGetItemContextOptions);
Hooks.on("renderItemSheet5e", (app, html) => {
  const root = app.element ?? (html instanceof HTMLElement ? html : html[0]);
  if ( root ) activateModTab(app, root);
  if ( root ) activateAdvancementTab(app, root);
});
Hooks.on("renderItemSheet5e", (app, html) => {
  const root = app.element ?? (html instanceof HTMLElement ? html : html[0]);
  if ( root ) mods.renderModPanel(app, root);
});

Hooks.on("renderItemSheet5e", (app, html) => {
  const item = app.document;
  if ( (item.type !== "equipment") || !item.system.me5e ) return;
  const root = html instanceof HTMLElement ? html : html[0];
  const details = root.querySelector('.tab[data-tab="details"] fieldset, .tab.details fieldset');
  if ( !details || root.querySelector(".me5e-armor-fields") ) return;
  const { placement, shields } = item.system.me5e;
  const options = Object.entries(ME5E.armorPlacements)
    .map(([k, v]) => `<option value="${k}" ${k === placement ? "selected" : ""}>${game.i18n.localize(v.label)}</option>`)
    .join("");
  const disabled = app.isEditable ? "" : "disabled";
  details.insertAdjacentHTML("afterend", `
    <fieldset class="me5e-armor-fields">
      <legend>${game.i18n.localize("ME5E.Armor.Legend")}</legend>
      <div class="form-group"><label>${game.i18n.localize("ME5E.Armor.Placement.Label")}</label>
        <div class="form-fields"><select name="system.me5e.placement" ${disabled}>
          <option value="">—</option>${options}</select></div></div>
      <div class="form-group"><label>${game.i18n.localize("ME5E.Defense.Shields")}</label>
        <div class="form-fields"><input type="number" name="system.me5e.shields.capacity" value="${shields.capacity}" min="0" ${disabled}></div></div>
      <div class="form-group"><label>${game.i18n.localize("ME5E.Defense.Regen")}</label>
        <div class="form-fields"><input type="number" name="system.me5e.shields.regen" value="${shields.regen}" min="0" ${disabled}></div></div>
    </fieldset>`);
});

/* -------------------------------------------- */
/*  Actor sheets: defenses panel buttons         */
/* -------------------------------------------- */

// Core's ActorSheetV2 hook name is stable; bundled dnd5e class names (and their hooks) may be mangled.
for ( const hook of ["renderActorSheetV2"] ) {
  Hooks.on(hook, (app, html) => {
    if ( !app.document?.system?.me5e ) return;
    const root = app.element ?? (html instanceof HTMLElement ? html : html[0]);
    if ( root ) hideDuplicateSetBonuses(app.document, root);
    if ( root ) decoratePowerRows(app.document, root);
    if ( root ) decoratePowerCounts(app.document, root);
    if ( root ) decorateRollModes(app.document, root);
    if ( !root || root.dataset.me5eDefenses ) return;
    root.dataset.me5eDefenses = "true";
    root.addEventListener("click", event => {
      const button = event.target.closest("[data-me5e-action]");
      if ( !button || button.disabled ) return;
      event.preventDefault();
      event.stopPropagation();
      onDefenseAction(app.document, button.dataset.me5eAction, { ...button.dataset });
    });
  });
}

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

Hooks.once("ready", async () => {
  // Safety net: re-prepare actors that wear set pieces, so set bonuses are counted once per set.
  for ( const actor of game.actors ) {
    if ( actor.items.some(i => i.system.me5e?.set) ) actor.reset();
  }
  await migrateWorldFlags();
  await migrateModItems();
  await migrateEffectDescriptions();
  await migrateSetBonuses();
  await migrateItemMechanics();
  await migrateIcons();
  await migratePowerBonuses();
  await migratePowerAdvancements();
  await migrateRarity();
  await migrateAdvancementChanges();
  await migrateBurstFire();
  await migrateDoubleTap();
  await migrateTraitEffects();
  game.me5e = Object.assign(game.dnd5e, {
    me5e: { config: ME5E, reload: heat.reload, migrateFlags: migrateWorldFlags, migrateMods: migrateModItems, migrateMechanics: migrateItemMechanics, migrateIcons, chooseAdvancement, syncAdvancementEffects, powerBudget, burst, mods, importN7: importN7Character, ...primers.api }
  });
});
