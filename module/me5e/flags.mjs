/**
 * Flag scopes.
 *
 * The dnd5e engine reads & writes its own data under `flags.dnd5e` (chat-card activity links, roll
 * types, advancement origins, riders, scaling, …). ME5e keeps that scope untouched — renaming it is
 * what broke chat buttons in v0.1.x — and registers "dnd5e" as a valid flag scope next to the
 * system id ("me5e"). ME5e's own data (n7 ids, primers, heat, shields) lives under `flags.me5e`.
 */

/** Keys that belong to the ME5e layer itself and stay under `flags.me5e`. */
export const OWN_KEYS = new Set([
  "n7", "manufacturer", "primes", "primers", "classes", "tags", "reload", "heat", "slots", "mod", "species",
  "galaxy", "group", "type", "damagedThisRound", "detonation", "initiativeDisadvantage", "naturalArmor", "acBonus", "modSlots", "installedMods", "installedMod", "setBonus", "n7Import", "n7Brew", "modSlotTypes", "weaponSlots",
  "situational", "ignoreArmorStrength", "burstFire", "burstHeat", "burstOnce", "doubleTap", "barrierRound", "techArmorRound"
]);

/** Allow `getFlag("dnd5e", …)` / `setFlag("dnd5e", …)` alongside the system scope. */
export function registerFlagScope() {
  const backend = CONFIG.DatabaseBackend;
  const original = backend.getFlagScopes;
  backend.getFlagScopes = function() {
    const scopes = original.call(this);
    if ( !scopes.includes("dnd5e") ) scopes.push("dnd5e");
    return scopes;
  };
}

/**
 * Move engine flags that v0.1.x wrote under `flags.me5e` back to `flags.dnd5e`.
 * @param {object} source  Document source data.
 * @returns {object|null}  Update data, or null when nothing has to move.
 */
export function migrateFlagsData(source) {
  const flags = source.flags?.me5e;
  if ( !flags || (typeof flags !== "object") ) return null;
  const update = {};
  for ( const [key, value] of Object.entries(flags) ) {
    if ( OWN_KEYS.has(key) ) continue;
    if ( foundry.utils.getProperty(source, `flags.dnd5e.${key}`) === undefined ) update[`flags.dnd5e.${key}`] = value;
    update[`flags.me5e.-=${key}`] = null;
  }
  return foundry.utils.isEmpty(update) ? null : update;
}

/** Collect updates for a parent document and its embedded collections. */
function embeddedUpdates(doc, names) {
  const out = {};
  for ( const name of names ) {
    const updates = [];
    for ( const child of doc[name] ?? [] ) {
      const u = migrateFlagsData(child._source);
      if ( u ) updates.push({ _id: child.id, ...u });
    }
    if ( updates.length ) out[name] = updates;
  }
  return out;
}

/** One-time world migration, run by the active GM on `ready`. */
export async function migrateWorldFlags({ force=false }={}) {
  if ( !game.user.isActiveGM ) return;
  if ( !force && game.settings.get("me5e", "flagScopeMigration") ) return;
  let count = 0;
  const run = async (doc, embedded=[]) => {
    const u = migrateFlagsData(doc._source);
    if ( u ) { await doc.update(u, { diff: false, render: false }); count++; }
    const children = embeddedUpdates(doc, embedded);
    for ( const [name, updates] of Object.entries(children) ) {
      const cls = name === "items" ? "Item" : name === "effects" ? "ActiveEffect" : null;
      if ( !cls ) continue;
      await doc.updateEmbeddedDocuments(cls, updates, { diff: false, render: false });
      count += updates.length;
      if ( name === "items" ) {
        for ( const item of doc.items ) {
          const eff = embeddedUpdates(item, ["effects"]).effects;
          if ( eff ) { await item.updateEmbeddedDocuments("ActiveEffect", eff, { diff: false, render: false }); count += eff.length; }
        }
      }
    }
  };
  try {
    for ( const actor of game.actors ) await run(actor, ["items", "effects"]);
    for ( const item of game.items ) await run(item, ["effects"]);
    for ( const message of game.messages ) await run(message);
    await game.settings.set("me5e", "flagScopeMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.Flags", { count }));
  } catch(err) {
    console.error("ME5e | flag scope migration failed", err);
  }
}

/**
 * v0.2.0 mods were equippable equipment. Replace them with the current (slot-based, loot) compendium
 * versions so they go into mod slots instead of the equipment list. Runs once, active GM only.
 */
export async function migrateModItems() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "modItemMigration") ) return;
  const pack = game.packs.get("me5e.mods");
  if ( !pack ) return;
  const byN7 = new Map((await pack.getDocuments()).map(d => [d.flags.me5e?.n7, d]));
  let count = 0;
  const replace = async (collection, parent) => {
    const old = collection.filter(i => i.flags?.me5e?.mod && (i.type !== "loot") && byN7.has(i.flags.me5e.n7));
    if ( !old.length ) return;
    const data = old.map(i => {
      const d = game.items.fromCompendium(byN7.get(i.flags.me5e.n7));
      d.system.quantity = i.system.quantity ?? 1;
      d.folder = i.folder?.id ?? null;
      return d;
    });
    if ( parent ) {
      await parent.deleteEmbeddedDocuments("Item", old.map(i => i.id));
      await parent.createEmbeddedDocuments("Item", data);
    } else {
      await Item.deleteDocuments(old.map(i => i.id));
      await Item.createDocuments(data);
    }
    count += old.length;
  };
  try {
    for ( const actor of game.actors ) await replace(actor.items, actor);
    await replace(game.items, null);
    await game.settings.set("me5e", "modItemMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.Mods", { count }));
  } catch(err) {
    console.error("ME5e | mod item migration failed", err);
  }
}

/** Once: give effects on owned items their item's description (hover text in the Effects tab). */
export async function migrateEffectDescriptions() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "effectDescriptionMigration") ) return;
  try {
    for ( const actor of game.actors ) {
      for ( const item of actor.items ) {
        const text = item.system?.description?.value;
        if ( !text ) continue;
        const updates = item.effects.filter(e => !e.description).map(e => ({ _id: e.id, description: text }));
        if ( updates.length ) await item.updateEmbeddedDocuments("ActiveEffect", updates, { render: false });
      }
    }
    await game.settings.set("me5e", "effectDescriptionMigration", true);
  } catch(err) {
    console.error("ME5e | effect description migration failed", err);
  }
}

/** Once: add armor set bonus effects (v0.6.0) to owned armor pieces imported before they existed. */
export async function migrateSetBonuses() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "setBonusMigration") ) return;
  const pack = game.packs.get("me5e.armor");
  if ( !pack ) return;
  try {
    const byN7 = new Map((await pack.getDocuments()).map(d => [d.flags.me5e?.n7, d]));
    for ( const actor of game.actors ) {
      for ( const item of actor.items.filter(i => i.system.me5e?.set) ) {
        if ( item.effects.some(e => e.flags?.me5e?.setBonus) ) continue;
        const source = byN7.get(item.flags.me5e?.n7);
        const add = source?.effects.filter(e => e.flags?.me5e?.setBonus).map(e => {
          const d = e.toObject();
          delete d._id;
          return d;
        }) ?? [];
        if ( add.length ) await item.createEmbeddedDocuments("ActiveEffect", add, { render: false });
      }
    }
    await game.settings.set("me5e", "setBonusMigration", true);
  } catch(err) {
    console.error("ME5e | set bonus migration failed", err);
  }
}

/**
 * Once (v0.8.0): bring owned gear and armor in line with the compendium mechanics — shield data (personal shield
 * generators), passive effects (skill / save / attack / AC / ability bonuses), conditional AC flags and "Use"
 * activities — and refresh the effects of armor mods already installed in armor.
 */
export async function migrateItemMechanics({ force=false }={}) {
  if ( !game.user.isActiveGM ) return;
  if ( !force && game.settings.get("me5e", "itemMechanicsMigration") ) return;
  try {
    const sources = new Map();
    for ( const name of ["me5e.gear", "me5e.armor", "me5e.mods"] ) {
      for ( const d of await game.packs.get(name)?.getDocuments() ?? [] ) {
        if ( d.flags.me5e?.n7 ) sources.set(`${name}:${d.flags.me5e.n7}`, d);
      }
    }
    let count = 0;
    for ( const actor of game.actors ) {
      for ( const item of actor.items ) {
        const n7 = item.flags?.me5e?.n7;
        if ( !n7 || (item.type !== "equipment") ) continue;
        const source = sources.get(`me5e.gear:${n7}`) ?? sources.get(`me5e.armor:${n7}`);
        if ( !source ) continue;
        const update = {};
        if ( source.system.me5e?.shields ) update["system.me5e.shields"] = { ...source.system.me5e.shields };
        if ( source.flags.me5e.acBonus ) update["flags.me5e.acBonus"] = source.flags.me5e.acBonus;
        if ( !item.system.activities?.size && source.system.activities?.size ) {
          update["system.activities"] = source.toObject().system.activities;
          if ( !item.system.uses?.max ) update["system.uses"] = source.toObject().system.uses;
        }
        if ( !foundry.utils.isEmpty(update) ) await item.update(update, { render: false });
        // Passive effects (set bonuses and installed mods are handled separately).
        for ( const e of source.effects.filter(x => !x.flags?.me5e?.setBonus) ) {
          const existing = item.effects.get(e.id) ?? item.effects.find(x => (x.name === e.name) && !x.flags?.me5e?.installedMod && !x.flags?.me5e?.setBonus);
          const data = e.toObject();
          if ( existing ) await existing.update({ changes: data.changes, img: data.img }, { render: false });
          else await item.createEmbeddedDocuments("ActiveEffect", [data], { keepId: !item.effects.has(e.id), render: false });
        }
        // Installed armor mods.
        const installed = item.flags.me5e?.installedMods ?? [];
        for ( const record of installed ) {
          const mod = sources.get(`me5e.mods:${record.source?.flags?.me5e?.n7}`);
          if ( !mod ) continue;
          const old = item.effects.filter(x => x.flags?.me5e?.installedMod === record.id).map(x => x.id);
          if ( old.length ) await item.deleteEmbeddedDocuments("ActiveEffect", old, { render: false });
          const fresh = mod.effects.map(x => {
            const d = x.toObject();
            delete d._id;
            return foundry.utils.mergeObject(d, { name: `${mod.name} (${game.i18n.localize("ME5E.Mods.Mod")})`,
              type: "base", transfer: true, disabled: false, origin: item.uuid, "flags.me5e.installedMod": record.id });
          });
          if ( fresh.length ) await item.createEmbeddedDocuments("ActiveEffect", fresh, { render: false });
        }
        count++;
      }
    }
    await game.settings.set("me5e", "itemMechanicsMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.Mechanics", { count }));
  } catch(err) {
    console.error("ME5e | item mechanics migration failed", err);
  }
}

/** Default icons of ME5e ≤ 0.7 that v0.8.0 replaces (icons a user picked are left alone). */
const OLD_ICONS = new Set([
  "icons/magic/control/silhouette-hold-change-blue.webp", "icons/tools/hand/wrench-steel-grey.webp",
  "icons/tools/navigation/map-chart-tan.webp", "icons/magic/perception/silhouette-stealth-shadow.webp",
  "icons/equipment/shield/heater-crystal-blue.webp", "icons/weapons/guns/rifle-brown.webp",
  "icons/magic/movement/trail-streak-impact-blue.webp", "icons/magic/control/energy-stream-link-blue.webp",
  "icons/magic/lightning/bolt-strike-blue.webp", "icons/skills/ranged/target-bullseye-arrow-blue.webp",
  "icons/weapons/guns/gun-pistol-flintlock-metal.webp", "icons/weapons/swords/greatsword-crossguard-blue.webp",
  "icons/equipment/head/helm-barbute-steel.webp", "icons/equipment/chest/breastplate-banded-steel.webp",
  "icons/equipment/hand/gauntlet-armored-grey.webp", "icons/equipment/feet/boots-armored-steel.webp",
  "icons/equipment/chest/breastplate-banded-blue.webp", "icons/commodities/tech/blueprint.webp",
  "icons/commodities/tech/cog-brass.webp", "icons/commodities/tech/cylinder-blue.webp",
  "icons/weapons/thrown/grenade-round.webp", "icons/consumables/potions/vial-cork-empty.webp"
]);

/** Once (v0.8.0): give owned ME5e items (and world items) the new ME5e icons. */
export async function migrateIcons() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "iconMigration") ) return;
  try {
    const byKey = new Map();
    for ( const pack of game.packs.filter(p => (p.metadata.packageName === "me5e") && (p.documentName === "Item")) ) {
      for ( const entry of await pack.getIndex({ fields: ["flags.me5e.n7", "img", "type"] }) ) {
        const n7 = entry.flags?.me5e?.n7;
        if ( n7 && entry.img?.startsWith("systems/me5e/icons/me5e/") ) byKey.set(`${entry.type}:${n7}`, entry.img);
      }
    }
    const fix = item => {
      if ( !OLD_ICONS.has(item.img) ) return null;
      const img = byKey.get(`${item.type}:${item.flags?.me5e?.n7}`);
      return img ? { _id: item.id, img } : null;
    };
    for ( const actor of game.actors ) {
      const updates = actor.items.map(fix).filter(Boolean);
      if ( updates.length ) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
    }
    const world = game.items.map(fix).filter(Boolean);
    if ( world.length ) await Item.updateDocuments(world);
    await game.settings.set("me5e", "iconMigration", true);
  } catch(err) {
    console.error("ME5e | icon migration failed", err);
  }
}

/** Effect change keys of ME5e ≤ 0.8.6 that dnd5e never reads (it has no power attack / damage bonus). */
const POWER_KEY_MAP = {
  "system.bonuses.spell.attack": ["system.bonuses.msak.attack", "system.bonuses.rsak.attack"],
  "system.bonuses.spell.damage": ["system.me5e.powers.damage"]
};

/** Rewrite power bonus keys in a list of effect changes; returns null when nothing changed. */
function remapPowerChanges(changes=[]) {
  let changed = false;
  const out = [];
  for ( const c of changes ) {
    const to = POWER_KEY_MAP[c.key];
    if ( !to ) { out.push(c); continue; }
    changed = true;
    for ( const key of to ) out.push({ ...c, key });
  }
  return changed ? out : null;
}

/**
 * Once (v0.9.0): power attack / damage bonuses from gear, armor and mods now use keys dnd5e and ME5e apply
 * (msak / rsak attack, ME5e power damage), and owned gear / armor / mods get the new power reroll effects.
 */
export async function migratePowerBonuses() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "powerBonusMigration") ) return;
  try {
    const fixEffects = async parent => {
      const updates = parent.effects.map(e => {
        const changes = remapPowerChanges(e.changes);
        return changes ? { _id: e.id, changes } : null;
      }).filter(Boolean);
      if ( updates.length ) await parent.updateEmbeddedDocuments("ActiveEffect", updates, { render: false });
    };
    for ( const actor of game.actors ) {
      await fixEffects(actor);
      for ( const item of actor.items ) await fixEffects(item);
    }
    for ( const item of game.items ) await fixEffects(item);
    await migrateItemMechanics({ force: true });
    await game.settings.set("me5e", "powerBonusMigration", true);
  } catch(err) {
    console.error("ME5e | power bonus migration failed", err);
  }
}

/**
 * Once (v0.9.0): give owned powers their advancements (from the compendium) and take over the advancement n7
 * encoded in the name ("Biotic Slash (Improved Damage)" → Biotic Slash with Improved Damage chosen).
 */
export async function migratePowerAdvancements() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "powerAdvancementMigration") ) return;
  try {
    const pack = game.packs.get("me5e.powers");
    const byN7 = new Map((await pack?.getDocuments() ?? []).map(d => [d.flags.me5e?.n7, d]));
    const norm = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    let count = 0;
    const fix = item => {
      if ( item.type !== "spell" ) return null;
      const source = byN7.get(item.flags?.me5e?.n7) ?? [...byN7.values()].find(d => norm(item.name).startsWith(norm(d.name)));
      const advancements = source?.flags.me5e?.advancements;
      if ( !advancements?.length ) return null;
      const update = { _id: item.id };
      if ( !item.flags?.me5e?.advancements?.length ) update["flags.me5e.advancements"] = advancements;
      const m = item.name.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      if ( m && (item.flags?.me5e?.advancement === undefined) ) {
        const names = m[2].split(/\s*(?:\+|&|,| and )\s*/).map(norm);
        const hits = advancements.filter(a => names.includes(norm(a.name)));
        if ( hits.length ) {
          update["flags.me5e.advancement"] = hits.length > 1 ? "both" : hits[0].id;
          update.name = m[1];
        }
      }
      if ( Object.keys(update).length === 1 ) return null;
      count++;
      return update;
    };
    for ( const actor of game.actors ) {
      const updates = actor.items.map(fix).filter(Boolean);
      if ( updates.length ) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
    }
    const world = game.items.map(fix).filter(Boolean);
    if ( world.length ) await Item.updateDocuments(world);
    await game.settings.set("me5e", "powerAdvancementMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.Advancements", { count }));
  } catch(err) {
    console.error("ME5e | power advancement migration failed", err);
  }
}

/** Once (v0.9.2): dnd5e rarities without an ME5e tier (very rare, legendary, artifact) become Spectre. */
export async function migrateRarity() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "rarityMigration") ) return;
  const OLD = new Set(["veryRare", "legendary", "artifact"]);
  let count = 0;
  const fix = i => {
    if ( !OLD.has(i.system?._source?.rarity ?? i.system?.rarity) ) return null;
    count++;
    return { _id: i.id, "system.rarity": "spectre" };
  };
  try {
    for ( const actor of game.actors ) {
      const updates = actor.items.map(fix).filter(Boolean);
      if ( updates.length ) await actor.updateEmbeddedDocuments("Item", updates, { render: false });
    }
    const world = game.items.map(fix).filter(Boolean);
    if ( world.length ) await Item.updateDocuments(world);
    await game.settings.set("me5e", "rarityMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.Rarity", { count }));
  } catch(err) {
    console.error("ME5e | rarity migration failed", err);
  }
}

/**
 * Once (v0.9.3): give owned powers the structured advancement changes (range, area, shapes, duration, save,
 * conditions …) from the compendium, keeping the learned choice, and create the advancement condition effects.
 */
export async function migrateAdvancementChanges() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "advancementChangesMigration") ) return;
  try {
    const { syncAdvancementEffects } = await import("./advancements.mjs");
    const pack = game.packs.get("me5e.powers");
    const byN7 = new Map((await pack?.getDocuments() ?? []).map(d => [d.flags.me5e?.n7, d]));
    for ( const actor of game.actors ) {
      for ( const item of actor.items.filter(i => i.type === "spell") ) {
        const source = byN7.get(item.flags?.me5e?.n7);
        const fresh = source?.flags.me5e?.advancements;
        if ( !fresh?.length ) continue;
        if ( (item.flags.me5e?.advancements ?? []).every(a => a.changes) && item.flags.me5e?.advancements?.length ) continue;
        await item.update({ "flags.me5e.advancements": fresh }, { render: false });
        if ( item.flags.me5e?.advancement ) await syncAdvancementEffects(item);
      }
    }
    await game.settings.set("me5e", "advancementChangesMigration", true);
  } catch(err) {
    console.error("ME5e | advancement changes migration failed", err);
  }
}

/**
 * Once (v0.9.5): Burst Fire for owned weapons and the features that change it.
 *  - every gun gets the flagged Burst Fire activity (existing ones are flagged and get live DC / damage / heat)
 *  - Turbocharge, Rally Point and fighting-style feats get their effects from the compendium
 */
export async function migrateBurstFire() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "burstFireMigration") ) return;
  try {
    const { BURST_TYPES, burstActivityData } = await import("./burst-fire.mjs");
    const sources = new Map();
    for ( const name of ["powers", "speciestraits", "classfeatures", "weapons"] ) {
      for ( const d of await game.packs.get(`me5e.${name}`)?.getDocuments() ?? [] ) {
        if ( d.flags?.me5e?.n7 ) sources.set(d.flags.me5e.n7, d);
        if ( d.system?.type?.subtype === "fightingStyle" ) sources.set(`name:${d.name}`, d);
      }
    }
    const EFFECT_SOURCES = new Set(["turbocharge", "rally-point"]);
    let count = 0;
    const fixWeapon = async item => {
      if ( (item.type !== "weapon") || !BURST_TYPES.has(item.system.type?.value) ) return;
      if ( !item.system.activities?.some(a => a.type === "attack") ) return;
      const updates = {};
      const existing = item.system.activities.find(a => (a.type === "save") && (a.flags?.me5e?.burstFire || (a.name === "Burst Fire")));
      if ( existing ) {
        if ( existing.flags?.me5e?.burstFire ) return;
        updates[`system.activities.${existing.id}.flags.me5e.burstFire`] = true;
        updates[`system.activities.${existing.id}.save.dc.formula`] = "8 + @abilities.dex.mod";
      } else {
        const data = burstActivityData(foundry.utils.randomID());
        const base = item.system._source?.damage?.base ?? {};
        data.damage.parts[0] = { ...data.damage.parts[0], number: base.number ?? 1, denomination: base.denomination ?? 8, types: base.types ?? ["piercing"] };
        updates[`system.activities.${data._id}`] = data;
      }
      const src = sources.get(item.flags?.me5e?.n7);
      if ( src?.flags?.me5e?.burstHeat ) updates["flags.me5e.burstHeat"] = src.flags.me5e.burstHeat;
      await item.update(updates, { render: false });
      count++;
    };
    const fixEffects = async item => {
      const key = item.flags?.me5e?.n7;
      const src = EFFECT_SOURCES.has(key) ? sources.get(key)
        : (item.system?.type?.subtype === "fightingStyle") && !item.effects.size ? sources.get(`name:${item.name}`) : null;
      if ( !src?.effects.size ) return;
      const have = new Set(item.effects.map(e => e.name));
      const create = src.effects.filter(e => !have.has(e.name)).map(e => e.toObject());
      if ( !create.length ) return;
      await item.createEmbeddedDocuments("ActiveEffect", create, { keepId: true, render: false });
      // Powers apply their self-buff from the chat card: link it to the main activity.
      const main = item.system.activities?.contents?.[0];
      if ( (item.type === "spell") && main ) {
        const links = [...(main._source?.effects ?? []), ...create.filter(e => !e.transfer).map(e => ({ _id: e._id }))];
        await item.update({ [`system.activities.${main.id}.effects`]: links }, { render: false });
      }
      count++;
    };
    for ( const actor of game.actors ) {
      for ( const item of actor.items ) {
        await fixWeapon(item);
        await fixEffects(item);
      }
    }
    for ( const item of game.items ) await fixWeapon(item);
    await game.settings.set("me5e", "burstFireMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.Burst", { count }));
  } catch(err) {
    console.error("ME5e | burst fire migration failed", err);
  }
}

/** Once (v0.9.6): owned weapons with Double Tap get the bonus-action Double Tap attack. */
export async function migrateDoubleTap() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "doubleTapMigration") ) return;
  try {
    const { doubleTapActivityData } = await import("./burst-fire.mjs");
    let count = 0;
    const fix = async item => {
      if ( item.type !== "weapon" ) return;
      const props = item.system._source?.properties ?? [];
      if ( !props.includes("doubleTap") || (item.system.type?.value === "melee") ) return;
      if ( item.system.activities?.some(a => a.flags?.me5e?.doubleTap) ) return;
      if ( !item.system.activities?.some(a => a.type === "attack") ) return;
      const data = doubleTapActivityData(foundry.utils.randomID());
      data.sort = 2;
      await item.update({ [`system.activities.${data._id}`]: data }, { render: false });
      count++;
    };
    for ( const actor of game.actors ) for ( const item of actor.items ) await fix(item);
    for ( const item of game.items ) await fix(item);
    await game.settings.set("me5e", "doubleTapMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.DoubleTap", { count }));
  } catch(err) {
    console.error("ME5e | double tap migration failed", err);
  }
}

/**
 * Once (v0.9.7): owned species, traits, class features and feats get the effects and situational notes the
 * compendium has now (advantage, initiative, passive bonuses, proficiencies, Jack of All Trades, armor Strength).
 * Effects that came from the compendium (same id) take the new changes; missing ones are created.
 */
export async function migrateTraitEffects() {
  if ( !game.user.isActiveGM || game.settings.get("me5e", "traitEffectsMigration") ) return;
  try {
    const sources = new Map();
    for ( const name of ["species", "speciestraits", "classfeatures", "feats"] ) {
      for ( const d of await game.packs.get(`me5e.${name}`)?.getDocuments() ?? [] ) {
        const key = `${d.type}:${d.flags?.me5e?.n7}`;
        if ( d.flags?.me5e?.n7 && !sources.has(key) ) sources.set(key, d);
      }
    }
    let count = 0;
    const fix = async item => {
      const src = sources.get(`${item.type}:${item.flags?.me5e?.n7}`);
      if ( !src ) return;
      let changed = false;
      const sit = src.flags.me5e.situational;
      if ( sit?.length && !foundry.utils.objectsEqual(sit, item.flags.me5e.situational ?? []) ) {
        await item.setFlag("me5e", "situational", sit);
        changed = true;
      }
      const create = [];
      for ( const e of src.effects ) {
        const own = item.effects.get(e.id) ?? item.effects.find(x => x.name === e.name);
        if ( !own ) { create.push(e.toObject()); continue; }
        const a = JSON.stringify(own.changes.map(c => [c.key, c.mode, c.value]));
        const b = JSON.stringify(e.changes.map(c => [c.key, c.mode, c.value]));
        if ( a !== b ) { await own.update({ changes: e.toObject().changes }); changed = true; }
      }
      if ( create.length ) { await item.createEmbeddedDocuments("ActiveEffect", create, { keepId: true }); changed = true; }
      if ( changed ) count++;
    };
    for ( const actor of game.actors ) for ( const item of actor.items ) await fix(item);
    await game.settings.set("me5e", "traitEffectsMigration", true);
    if ( count ) ui.notifications.info(game.i18n.format("ME5E.Migration.TraitEffects", { count }));
  } catch(err) {
    console.error("ME5e | trait effect migration failed", err);
  }
}
