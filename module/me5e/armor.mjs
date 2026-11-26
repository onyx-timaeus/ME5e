/**
 * ME5e piece-based armor (Player's Manual › Armor / AC and Armor Bonuses & Limitations).
 */
import { ME5E } from "./config.mjs";

/**
 * Compute ME5e armor AC & shields from equipped armor pieces.
 * @param {Actor5e} actor
 * @returns {object}
 */
export function computeArmor(actor) {
  const result = { ac: 0, dex: 0, pieces: 0, light: 0, medium: 0, heavy: 0, strength: 0, capacity: 0, regen: 0 };
  const filled = new Set();
  for ( const item of actor.items ) {
    if ( (item.type !== "equipment") || !item.system.equipped ) continue;
    const me5e = item.system.me5e;
    result.capacity += me5e?.shields?.capacity ?? 0;
    result.regen += me5e?.shields?.regen ?? 0;
    const placement = ME5E.armorPlacements[me5e?.placement];
    const type = item.system.type?.value;
    if ( !placement || !(type in ME5E.armorBonus) ) continue;
    for ( const slot of placement.slots ) {
      if ( filled.has(slot) ) continue;
      filled.add(slot);
      result.ac += ME5E.armorBonus[type][slot] ?? 0;
      if ( slot !== "head" ) {
        result.pieces++;
        result[type]++;
      }
    }
  }
  const dexMod = actor.system.abilities?.dex?.mod ?? 0;
  if ( result.heavy ) result.dex = 0;
  else if ( result.medium ) result.dex = Math.min(dexMod, 2);
  else result.dex = dexMod;
  const heavyReq = ME5E.armorStrength.heavy[Math.min(result.heavy, 3)] ?? 0;
  const mediumReq = ME5E.armorStrength.medium[Math.min(result.medium, 3)] ?? 0;
  result.strength = Math.max(heavyReq, mediumReq);
  return result;
}
