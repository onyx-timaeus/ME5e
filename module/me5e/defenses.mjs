/**
 * ME5e layered defenses.
 *
 * Incoming damage is absorbed in this order before dnd5e applies resistance, temp HP and HP:
 *   1. Barrier     — spend 1 tick, reduce the damage instance by the barrier die (default 1d8).
 *   2. Tech Armor  — absorbs all remaining damage first.
 *   3. Shields     — absorb the rest, except damage that bypasses shields
 *                    (melee weapon attacks, `bypassShields` property, bleed / psychic / poison by default).
 * Because this runs in `dnd5e.preCalculateDamage`, resistances apply only to what reaches hit points
 * — matching ME5e's "resistance … to your hit points" wording.
 */

/** Damage types that skip kinetic shields unless the source says otherwise. */
export const SHIELD_BYPASS_TYPES = new Set(["bleed", "psychic", "poison"]);

/**
 * Determine whether a damage instance originates from a melee weapon attack.
 * @param {object} options  calculateDamage options.
 * @returns {boolean}
 */
function isMeleeWeaponAttack(options) {
  const message = options.originatingMessage;
  const activity = message?.getAssociatedActivity?.();
  if ( !activity || (activity.type !== "attack") ) return false;
  const { value, classification } = activity.attack?.type ?? {};
  const isWeapon = (classification === "weapon") || (activity.item?.type === "weapon");
  return (value === "melee") && isWeapon;
}

/**
 * Absorb damage with barrier, tech armor and shields.
 * @param {Actor5e} actor
 * @param {DamageDescription[]} damages
 * @param {object} options
 */
export function onPreCalculateDamage(actor, damages, options) {
  const me5e = actor.system.me5e;
  if ( !me5e || (options.me5e?.skip === true) ) return;
  const parts = damages.filter(d => (d.value > 0) && (d.type in CONFIG.DND5E.damageTypes));
  if ( !parts.length ) return;

  const melee = isMeleeWeaponAttack(options);
  const state = options.me5e ??= {};
  state.updates ??= {};
  state.log = [];

  // 1. Barrier
  let ticks = me5e.barrier.value;
  const barrierable = parts.filter(d => !d.properties?.has?.("bypassBarrier"));
  if ( ticks > 0 && barrierable.length ) {
    const roll = new Roll(`1${me5e.barrier.die || "d8"}`).evaluateSync({ strict: false });
    let soak = roll.total;
    for ( const d of barrierable ) {
      const used = Math.min(d.value, soak);
      d.value -= used;
      soak -= used;
      if ( soak <= 0 ) break;
    }
    ticks -= 1;
    state.updates["system.me5e.barrier.value"] = ticks;
    state.log.push({ layer: "barrier", amount: roll.total - soak, roll: roll.total });
  }

  // 2. Tech Armor
  let techArmor = me5e.techArmor.value;
  if ( techArmor > 0 ) {
    let absorbed = 0;
    for ( const d of parts ) {
      const used = Math.min(d.value, techArmor);
      d.value -= used;
      techArmor -= used;
      absorbed += used;
      if ( techArmor <= 0 ) break;
    }
    if ( absorbed ) {
      state.updates["system.me5e.techArmor.value"] = techArmor;
      state.log.push({ layer: "techArmor", amount: absorbed });
    }
  }

  // 3. Shields
  let shields = me5e.shields.value;
  if ( (shields > 0) && !melee ) {
    let absorbed = 0;
    for ( const d of parts ) {
      if ( d.properties?.has?.("bypassShields") || SHIELD_BYPASS_TYPES.has(d.type) ) continue;
      const used = Math.min(d.value, shields);
      d.value -= used;
      shields -= used;
      absorbed += used;
      if ( shields <= 0 ) break;
    }
    if ( absorbed ) {
      state.updates["system.me5e.shields.value"] = shields;
      state.log.push({ layer: "shields", amount: absorbed });
    }
  }

  // Any damage taken stops shield regeneration.
  if ( parts.length ) state.damaged = true;
}

/**
 * Write the absorbed layers alongside the HP update.
 * @param {Actor5e} actor
 * @param {number} amount
 * @param {object} updates
 * @param {object} options
 */
export function onPreApplyDamage(actor, amount, updates, options) {
  const state = options.me5e;
  if ( !state ) return;
  Object.assign(updates, state.updates ?? {});
  if ( state.damaged ) {
    updates["flags.me5e.damagedThisRound"] = true;
    // Taking damage ends in-combat regeneration.
    if ( actor.statuses.has("shieldRegen") ) state.endRegen = true;
  }
  if ( (updates["system.me5e.barrier.value"] === 0) && actor.statuses.has("barrier") ) state.endBarrier = true;
}

/**
 * Post-damage cleanup: toggle off statuses and post a short absorption summary.
 * @param {Actor5e} actor
 * @param {number} amount
 * @param {object} options
 */
export async function onApplyDamage(actor, amount, options) {
  const state = options.me5e;
  if ( !state ) return;
  if ( state.endRegen ) await actor.toggleStatusEffect("shieldRegen", { active: false });
  if ( state.endBarrier ) await actor.toggleStatusEffect("barrier", { active: false });
  if ( state.log?.length && game.settings.get("me5e", "defenseChatSummary") ) {
    const lines = state.log.map(l => game.i18n.format(`ME5E.Defense.Log.${l.layer}`, l));
    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="me5e-defense-log"><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`,
      whisper: game.users.filter(u => actor.testUserPermission(u, "OWNER")).map(u => u.id)
    });
  }
}

/* -------------------------------------------- */
/*  Shield regeneration                         */
/* -------------------------------------------- */

/**
 * At the start of a combatant's turn, regenerate shields if they qualified (shieldRegen status)
 * and took no damage since. Runs on the active GM only.
 * @param {Combat} combat
 * @param {object} prior
 * @param {object} current
 */
export async function onCombatTurnChange(combat, prior, current) {
  if ( !game.users.activeGM?.isSelf ) return;
  const combatant = combat.combatants.get(current.combatantId);
  const actor = combatant?.actor;
  const shields = actor?.system.me5e?.shields;
  if ( !shields ) return;
  const damaged = actor.getFlag("me5e", "damagedThisRound");
  const regen = actor.statuses.has("shieldRegen") && !damaged && (shields.value < shields.max);
  const updates = { "flags.me5e.damagedThisRound": false };
  if ( regen ) updates["system.me5e.shields.value"] = Math.min(shields.max, shields.value + shields.regen);
  await actor.update(updates);
  if ( regen && ((shields.value + shields.regen) >= shields.max) ) {
    await actor.toggleStatusEffect("shieldRegen", { active: false });
  }
}

/** Restore all shields when combat ends ("combat has ended for at least 1 minute"). */
export async function onDeleteCombat(combat) {
  if ( !game.users.activeGM?.isSelf ) return;
  for ( const combatant of combat.combatants ) {
    const actor = combatant.actor;
    const shields = actor?.system.me5e?.shields;
    if ( !shields ) continue;
    await actor.update({ "system.me5e.shields.value": shields.max, "flags.me5e.damagedThisRound": false });
  }
}

/** Shields regenerate fully on a short or long rest; barrier and tech armor drop. */
export function onPreRestCompleted(actor, result) {
  const me5e = actor.system.me5e;
  if ( !me5e ) return;
  Object.assign(result.updateData, {
    "system.me5e.shields.value": me5e.shields.max,
    "system.me5e.barrier.value": 0,
    "system.me5e.techArmor.value": 0
  });
}

/* -------------------------------------------- */
/*  Barrier & Tech Armor activation              */
/* -------------------------------------------- */

/**
 * Resolve the barrier ticks an actor gains: the highest `barrier-ticks` scale value among its classes.
 * @param {Actor5e} actor
 * @returns {number}
 */
export function barrierTicks(actor) {
  const scale = actor.system.scale ?? {};
  return Object.values(scale).reduce((max, s) => Math.max(max, Number(s["barrier-ticks"]?.value ?? 0)), 0);
}

/**
 * Activate Barrier / Tech Armor when the matching feature is used.
 * @param {Activity} activity
 */
export async function onPostUseActivity(activity) {
  const item = activity.item;
  const actor = activity.actor;
  if ( !actor?.system.me5e ) return;
  const id = item.system.identifier;
  if ( id === "barrier" ) {
    const ticks = barrierTicks(actor);
    if ( !ticks ) return;
    await actor.update({ "system.me5e.barrier.value": ticks });
    await actor.toggleStatusEffect("barrier", { active: true });
  } else if ( id === "tech-armor" ) {
    const level = actor.classes?.sentinel?.system.levels ?? actor.system.details.level ?? 0;
    const mod = actor.system.attributes.spell?.mod ?? actor.system.abilities.wis.mod;
    const value = (level + mod) * 2;
    await actor.update({ "system.me5e.techArmor.value": value, "system.me5e.techArmor.max": value });
  }
}

/* -------------------------------------------- */
/*  Shield restoration ("shields" healing type)  */
/* -------------------------------------------- */

/**
 * Route `shields` healing to shield points instead of hit points.
 * @param {Actor5e} actor
 * @param {DamageDescription[]} damages
 * @param {object} options
 */
export function onPreCalculateHealing(actor, damages, options) {
  const shields = actor.system.me5e?.shields;
  if ( !shields ) return;
  const restore = damages.filter(d => d.type === "shields");
  if ( !restore.length ) return;
  const total = restore.reduce((t, d) => t + Math.abs(d.value), 0);
  restore.forEach(d => d.value = 0);
  const state = options.me5e ??= {};
  state.updates ??= {};
  state.updates["system.me5e.shields.value"] = Math.min(shields.max, shields.value + total);
}
