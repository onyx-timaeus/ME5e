/**
 * ME5e Primers & Detonators.
 *
 *  - Powers / weapons carry `system.properties` `primes` and/or `detonates`, and the primed type in
 *    `flags.me5e.primes` (cold | fire | force | lightning | necrotic | radiant).
 *  - When damage from such a source is applied to a creature:
 *      1. existing primed conditions on the target detonate (if the source detonates), then
 *      2. the target becomes primed by the source (if it primes).
 *  - Detonation posts one chat card. All explosions resolve together; the card lists them in a random
 *    order (Conditions › Primed), which the GM may resolve in any order (Manual › Primers and Detonators).
 *  - Lifted counts as primed (force) and Frozen as primed (cold); detonating ends those conditions too.
 *  - The game setting "Primers and Detonators" turns the whole mechanic off (optional rule).
 */
import { primesOf } from "./advancements.mjs";
import { ME5E } from "./config.mjs";

const statusId = type => `primed${type.capitalize()}`;

/**
 * Resolve the activity & item that caused a damage application.
 * @param {object} options
 * @returns {{ activity: Activity|null, item: Item5e|null, source: Actor5e|null }}
 */
function resolveSource(options) {
  const message = options.originatingMessage;
  const activity = message?.getAssociatedActivity?.() ?? null;
  const item = activity?.item ?? message?.getAssociatedItem?.() ?? null;
  return { activity, item, source: item?.actor ?? message?.getAssociatedActor?.() ?? null };
}

/**
 * The level that scales a primer's detonation effect.
 * @param {Actor5e} actor
 * @returns {number}
 */
export function primerLevel(actor) {
  if ( !actor ) return 1;
  return actor.system.details?.level || Math.max(1, Math.floor(actor.system.details?.cr ?? 1)) || 1;
}

/**
 * Primed types currently on an actor (explicit statuses plus Lifted / Frozen).
 * @param {Actor5e} actor
 * @returns {string[]}
 */
export function primedTypes(actor) {
  const types = new Set();
  for ( const type of Object.keys(ME5E.primedTypes) ) {
    if ( actor.statuses.has(statusId(type)) ) types.add(type);
  }
  if ( actor.statuses.has("lifted") ) types.add("force");
  if ( actor.statuses.has("frozen") ) types.add("cold");
  return [...types];
}

/**
 * Prime an actor.
 * @param {Actor5e} actor
 * @param {string} type
 * @param {number} level  Level of the creature that primed it.
 */
export async function prime(actor, type, level) {
  if ( !(type in ME5E.primedTypes) ) return;
  await actor.toggleStatusEffect(statusId(type), { active: true });
  await actor.setFlag("me5e", `primers.${type}`, level);
  if ( (type === "radiant") && !actor.statuses.has("poisoned") ) {
    await actor.toggleStatusEffect("poisoned", { active: true });
  }
}

/**
 * Build the enriched description of one detonation.
 * @param {string} type
 * @param {number} level
 * @returns {string}
 */
function describe(type, level) {
  const cfg = ME5E.primedTypes[type];
  const tier = ME5E.primedTier(level);
  const parts = [];
  if ( cfg.radius ) parts.push(game.i18n.format("ME5E.Primed.Area", { radius: cfg.radius }));
  if ( cfg.damage ) parts.push(`[[/damage ${cfg.damage.dice[tier]} ${cfg.damage.type}]]`);
  if ( cfg.save ) parts.push(`[[/save ${cfg.save.ability} ${cfg.save.dc[tier]}]]`);
  parts.push(game.i18n.localize(`ME5E.Primed.Effect.${type.capitalize()}`));
  return parts.join(" ");
}

/**
 * Detonate every primed condition on an actor.
 * @param {Actor5e} actor
 * @param {object} [options]
 * @param {Item5e} [options.item]  The detonating source.
 * @returns {Promise<ChatMessage|void>}
 */
export async function detonate(actor, { item }={}) {
  const types = primedTypes(actor);
  if ( !types.length ) return;
  const levels = actor.getFlag("me5e", "primers") ?? {};
  const order = types.map(t => ({ t, r: Math.random() })).sort((a, b) => a.r - b.r).map(o => o.t);
  const rows = order.map(type => {
    const level = levels[type] ?? 1;
    const cfg = ME5E.primedTypes[type];
    return `<li><img src="${cfg.icon}" width="20" height="20"> <strong>${game.i18n.localize(cfg.label)}</strong>
      <span class="hint">(${game.i18n.format("ME5E.Primed.Level", { level })})</span><br>${describe(type, level)}</li>`;
  });
  const content = `<div class="me5e-detonation">
    <h3>${game.i18n.format("ME5E.Primed.Detonation", { name: actor.name })}</h3>
    ${item ? `<p class="hint">${game.i18n.format("ME5E.Primed.DetonatedBy", { name: item.name })}</p>` : ""}
    <ol>${rows.join("")}</ol>
    <p class="hint">${game.i18n.localize("ME5E.Primed.OrderHint")}</p>
  </div>`;

  // Remove the primed conditions (and Lifted / Frozen, which end on detonation).
  for ( const type of types ) {
    if ( actor.statuses.has(statusId(type)) ) await actor.toggleStatusEffect(statusId(type), { active: false });
  }
  for ( const condition of ["lifted", "frozen"] ) {
    if ( actor.statuses.has(condition) ) await actor.toggleStatusEffect(condition, { active: false });
  }
  await actor.unsetFlag("me5e", "primers");

  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    flags: { me5e: { detonation: { actor: actor.uuid, types: order } } }
  });
}

/**
 * After damage is applied, detonate and/or prime based on the source.
 * @param {Actor5e} actor
 * @param {number} amount
 * @param {object} options
 */
export async function onApplyDamage(actor, amount, options) {
  if ( !game.settings.get("me5e", "primersAndDetonators") ) return;
  if ( options.me5e?.fromDetonation ) return;
  const { item, source } = resolveSource(options);
  // Damage carries `detonates` / `primes:<type>` (set when rolling, incl. toggled ammo mods); fall back to the item.
  const damageProps = [...(options.me5e?.props ?? [])].map(String);
  const props = item?.system.properties;
  const detonates = damageProps.includes("detonates") || props?.has("detonates");
  const primes = damageProps.find(p => p.startsWith("primes:"))?.split(":")[1]
    ?? (props?.has("primes") ? ((item?.type === "spell") ? primesOf(item) : item?.getFlag("me5e", "primes")) : null);
  if ( !item && !damageProps.length ) return;
  if ( detonates ) await detonate(actor, { item });
  if ( primes ) await prime(actor, primes, primerLevel(source));
}

/** Expose a token-HUD friendly API: `game.me5e.detonate(token.actor)`. */
export const api = { prime, detonate, primedTypes, primerLevel };
