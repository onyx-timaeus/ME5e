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
  "galaxy", "group", "type", "damagedThisRound", "detonation", "initiativeDisadvantage", "naturalArmor", "acBonus"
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
