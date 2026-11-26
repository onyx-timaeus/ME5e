/**
 * ME5e weapon heat & thermal clips.
 *
 *  - A weapon's Heat is stored as item uses (`system.uses.max = heat`). Each attack spends 1 heat;
 *    Burst Fire spends 3. When no heat is left the attack is refused (the weapon has overheated).
 *  - The weapon's "Reload" activity (flagged `flags.me5e.reload`) resets heat and spends one
 *    Thermal Clip from the actor's inventory. Weapons with the Vented property need no clip.
 */

/**
 * Find a thermal clip stack on an actor.
 * @param {Actor5e} actor
 * @returns {Item5e|undefined}
 */
export function findThermalClip(actor) {
  return actor.items.find(i => (i.system.identifier === "thermal-clip") && ((i.system.quantity ?? 0) > 0));
}

/**
 * Reload a weapon.
 * @param {Item5e} item
 * @param {object} [options]
 * @param {boolean} [options.free=false]  Skip spending a thermal clip.
 * @returns {Promise<boolean>}  Whether the weapon was reloaded.
 */
export async function reload(item, { free=false }={}) {
  const actor = item.actor;
  if ( !actor || !item.system.uses?.max ) return false;
  if ( !item.system.uses.spent ) {
    ui.notifications.info(game.i18n.format("ME5E.Heat.AlreadyCool", { name: item.name }));
    return false;
  }
  const vented = item.system.properties?.has("vented");
  if ( !vented && !free ) {
    const clip = findThermalClip(actor);
    if ( !clip ) {
      ui.notifications.warn(game.i18n.format("ME5E.Heat.NoClips", { name: actor.name }));
      return false;
    }
    await clip.update({ "system.quantity": clip.system.quantity - 1 });
  }
  await item.update({ "system.uses.spent": 0 });
  ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${game.i18n.format(vented ? "ME5E.Heat.Vented" : "ME5E.Heat.Reloaded", { name: item.name })}</p>`
  });
  return true;
}

/**
 * Run the reload when a reload activity is used.
 * @param {Activity} activity
 */
export async function onPostUseActivity(activity) {
  if ( activity.flags?.me5e?.reload ) await reload(activity.item);
}

/** Thermal clips refill on a long rest only if the GM allows it (off by default). */
export function onPreRestCompleted(actor, result, config) {
  if ( !config?.type || (config.type !== "long") ) return;
  if ( !game.settings.get("me5e", "coolWeaponsOnRest") ) return;
  for ( const item of actor.items ) {
    if ( (item.type === "weapon") && item.system.uses?.spent ) {
      result.updateItems.push({ _id: item.id, "system.uses.spent": 0 });
    }
  }
}
