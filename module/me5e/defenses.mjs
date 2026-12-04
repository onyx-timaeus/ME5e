/**
 * ME5e layered defenses.
 *
 * Incoming damage is absorbed in this order before dnd5e applies resistance, temp HP and HP:
 *   1. Barrier     — prompted before damage is applied: spend ticks (1, or 0–N with Tactical Barrier),
 *                    each reduces the damage by `dice`×`die` + `bonus` (default 1d8). See `promptBarrier`.
 *   2. Tech Armor  — absorbs all remaining damage first.
 *   3. Shields     — absorb the rest, except damage that bypasses shields
 *                    (melee weapon attacks, `bypassShields` property, bleed / psychic / poison by default).
 * Because this runs in `dnd5e.preCalculateDamage`, resistances apply only to what reaches hit points
 * — matching ME5e's "resistance … to your hit points" wording.
 */

/**
 * Damage types that skip kinetic shields unless the source says otherwise. The Player's Manual: shields "do not
 * protect against extremes of temperature, toxins, or radiation" and stop "fast-moving projectiles"; only poison
 * (toxins) and ME5e bleed damage are treated as bypassing by default. Everything else needs the bypass property.
 */
export const SHIELD_BYPASS_TYPES = new Set(["bleed", "poison"]);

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

/** Damage types that never touch defensive layers. */
const NON_DAMAGE = new Set(["healing", "temphp", "shields"]);

/**
 * Damage parts that defensive layers can absorb. Untyped damage (token HP bar, plain numbers) counts.
 * @param {DamageDescription[]} damages
 * @returns {DamageDescription[]}
 */
function absorbable(damages) {
  return damages.filter(d => (d.value > 0) && !NON_DAMAGE.has(d.type)
    && (!d.type || (d.type in CONFIG.DND5E.damageTypes)));
}

/**
 * Absorb damage with tech armor and shields (barrier is resolved earlier, see `promptBarrier`).
 * Runs inside the synchronous `dnd5e.preCalculateDamage` hook, also for the damage preview.
 * @param {Actor5e} actor
 * @param {DamageDescription[]} damages
 * @param {object} options
 */
export function onPreCalculateDamage(actor, damages, options) {
  const me5e = actor.system.me5e;
  if ( !me5e || (options.me5e?.skip === true) ) return;
  const state = options.me5e ??= {};
  state.updates ??= {};
  state.log = state.barrier ? [{ layer: "barrier", amount: state.barrier.absorbed, roll: state.barrier.total, ticks: state.barrier.ticks }] : [];
  if ( state.barrier ) {
    state.updates["system.me5e.barrier.value"] = state.barrier.remaining;
    state.damaged = true;
  }
  // Remember source properties (primes:x, detonates, barrierStrip:n) for primers & barrier stripping.
  state.props = new Set(damages.flatMap(d => [...(d.properties ?? [])]));
  const strip = [...state.props].find(p => String(p).startsWith("barrierStrip:"));
  if ( strip && (me5e.barrier.value > 0) ) {
    const left = Math.max((state.barrier?.remaining ?? me5e.barrier.value) - Number(strip.split(":")[1]), 0);
    state.updates["system.me5e.barrier.value"] = left;
    state.log.push({ layer: "barrierStrip", amount: Number(strip.split(":")[1]) });
  }
  const parts = absorbable(damages);
  if ( !parts.length ) return;
  const melee = isMeleeWeaponAttack(options);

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

  // 3. Shields. Lightning damage is doubled against shields; if it breaks them, the rest is halved again for HP
  // (Player's Manual, Shields: double, subtract the shield points, halve the remainder).
  let shields = me5e.shields.value;
  if ( (shields > 0) && !melee ) {
    let absorbed = 0;
    for ( const d of parts ) {
      if ( d.properties?.has?.("bypassShields") || SHIELD_BYPASS_TYPES.has(d.type) ) continue;
      if ( d.type === "lightning" ) {
        const doubled = d.value * 2;
        const used = Math.min(doubled, shields);
        d.value = Math.floor((doubled - used) / 2);
        shields -= used;
        absorbed += used;
      } else {
        const used = Math.min(d.value, shields);
        d.value -= used;
        shields -= used;
        absorbed += used;
      }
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
  await expireOneMinute(actor, combat);
  const damaged = actor.getFlag("me5e", "damagedThisRound");
  const regen = actor.statuses.has("shieldRegen") && !damaged && (shields.value < shields.max);
  const updates = { "flags.me5e.damagedThisRound": false };
  if ( regen ) updates["system.me5e.shields.value"] = Math.min(shields.max, shields.value + shields.regen);
  await actor.update(updates);
  if ( regen && ((shields.value + shields.regen) >= shields.max) ) {
    await actor.toggleStatusEffect("shieldRegen", { active: false });
  }
}

/**
 * Barrier and Tech Armor last 1 minute (10 rounds): at the start of the actor's turn 10 rounds after they were raised
 * (round stored in flags.me5e.barrierRound / techArmorRound), they end.
 * @param {Actor5e} actor
 * @param {Combat} combat
 */
async function expireOneMinute(actor, combat) {
  const me5e = actor.system.me5e;
  const updates = {};
  for ( const [key, path] of [["barrierRound", "system.me5e.barrier.value"], ["techArmorRound", "system.me5e.techArmor.value"]] ) {
    const start = actor.getFlag("me5e", key);
    const value = foundry.utils.getProperty(actor, path);
    if ( !value || !Number.isFinite(start) || ((combat.round - start) < 10) ) continue;
    updates[path] = 0;
    updates[`flags.me5e.${key}`] = null;
  }
  if ( foundry.utils.isEmpty(updates) ) return;
  await actor.update(updates);
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${game.i18n.format("ME5E.Rules.Expired", { name: actor.name })}</p>` });
  if ( me5e.barrier.value && ("system.me5e.barrier.value" in updates) ) await syncBarrierStatus(actor);
}

/**
 * Combat ends: shields restore ("combat has ended for at least 1 minute"); barrier and tech armor (1 minute) end.
 */
export async function onDeleteCombat(combat) {
  if ( !game.users.activeGM?.isSelf ) return;
  for ( const combatant of combat.combatants ) {
    const actor = combatant.actor;
    const me5e = actor?.system.me5e;
    if ( !me5e?.shields ) continue;
    await actor.update({ "system.me5e.shields.value": me5e.shields.max, "flags.me5e.damagedThisRound": false,
      "system.me5e.barrier.value": 0, "system.me5e.techArmor.value": 0,
      "flags.me5e.barrierRound": null, "flags.me5e.techArmorRound": null });
    await syncBarrierStatus(actor);
  }
}

/** Shields regenerate fully on a short or long rest; barrier and tech armor drop. */
export function onPreRestCompleted(actor, result) {
  const me5e = actor.system.me5e;
  if ( !me5e ) return;
  Object.assign(result.updateData, {
    "system.me5e.shields.value": me5e.shields.max,
    "system.me5e.barrier.value": 0,
    // Configured (actor-tracked) barrier charges recover like the Barrier feature: on a short or long rest.
    "system.me5e.barrier.charges.spent": 0,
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
  const override = actor.system.me5e?.barrier?.ticksMax;
  if ( Number.isFinite(override) && (override !== null) ) return override;
  const scale = actor.system.scale ?? {};
  return Object.values(scale).reduce((max, s) => Math.max(max, Number(s["barrier-ticks"]?.value ?? 0)), 0);
}

/**
 * Barrier charges of an actor. Charges live on the Barrier feature's uses, unless the sheet configuration sets a
 * charge count (or there is no Barrier feature): then they are tracked on the actor (`system.me5e.barrier.charges`).
 * @param {Actor5e} actor
 * @returns {{ value: number, max: number, item: Item5e|null, manual: boolean }}
 */
export function barrierCharges(actor) {
  const b = actor.system.me5e?.barrier;
  const item = actor.items.find(i => i.system.identifier === "barrier") ?? null;
  const override = b?.charges?.max;
  if ( item && ((override === null) || (override === undefined)) ) {
    return { value: Number(item.system.uses?.value ?? 0), max: Number(item.system.uses?.max ?? 0), item, manual: false };
  }
  const max = Number(override ?? 0);
  return { value: Math.max(max - Number(b?.charges?.spent ?? 0), 0), max, item, manual: true };
}

/**
 * Set the number of available barrier charges.
 * @param {Actor5e} actor
 * @param {number} value
 */
export async function setBarrierCharges(actor, value) {
  const c = barrierCharges(actor);
  const spent = Math.clamp(c.max - value, 0, c.max);
  if ( c.manual ) return actor.update({ "system.me5e.barrier.charges.spent": spent });
  return c.item?.update({ "system.uses.spent": spent });
}

/**
 * Raise a barrier: spend a charge and gain the barrier ticks.
 * Uses the Barrier feature when it holds the charges, otherwise the actor's configured charges.
 * @param {Actor5e} actor
 */
export async function activateBarrier(actor) {
  const c = barrierCharges(actor);
  if ( c.value <= 0 ) return;
  if ( !c.manual ) {
    const activity = c.item.system.activities?.find(a => !a.roll?.formula && (a.type === "utility"));
    if ( activity ) return activity.use({}, { configure: false }, {});
  }
  const ticks = barrierTicks(actor);
  await actor.update({
    "system.me5e.barrier.charges.spent": Math.min(Number(actor.system.me5e.barrier.charges.spent) + 1, c.max),
    "system.me5e.barrier.value": ticks,
    "flags.me5e.barrierRound": game.combat?.combatants.some(c => c.actor === actor) ? game.combat.round : null
  });
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${game.i18n.format("ME5E.Barrier.Raised", { ticks, charges: c.value - 1, max: c.max })}</p>`
  });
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
  const round = game.combat?.combatants.some(c => c.actor === actor) ? game.combat.round : null;
  if ( (id === "barrier") && !activity.roll?.formula ) {
    const ticks = barrierTicks(actor);
    if ( !ticks ) return;
    await actor.update({ "system.me5e.barrier.value": ticks, "flags.me5e.barrierRound": round });
    await syncBarrierStatus(actor);
  } else if ( (id === "tech-armor") && (activity.type === "save") ) {
    // Overload: the explosion uses up the tech armor.
    await actor.update({ "system.me5e.techArmor.value": 0, "flags.me5e.techArmorRound": null });
  } else if ( id === "tech-armor" ) {
    const level = actor.classes?.sentinel?.system.levels ?? actor.system.details.level ?? 0;
    const mod = actor.system.attributes.spell?.mod ?? actor.system.abilities.wis.mod;
    const value = (level + mod) * 2;
    await actor.update({ "system.me5e.techArmor.value": value, "system.me5e.techArmor.max": value, "flags.me5e.techArmorRound": round });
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

/* -------------------------------------------- */
/*  Barrier prompt                              */
/* -------------------------------------------- */

/**
 * Ask whether (and how many) barrier ticks to spend against incoming damage, roll the reduction and
 * subtract it from the damage before dnd5e calculates the rest. Called from the `applyDamage` wrapper.
 * @param {Actor5e} actor
 * @param {DamageDescription[]} damages  Mutated in place.
 * @param {object} options               Damage application options.
 */
export async function promptBarrier(actor, damages, options) {
  const barrier = actor.system.me5e?.barrier;
  if ( !barrier || (barrier.value <= 0) || options.me5e?.barrier || (options.me5e?.skip === true) ) return;
  const parts = absorbable(damages).filter(d => !d.properties?.has?.("bypassBarrier"));
  if ( !parts.length ) return;
  const incoming = parts.reduce((t, d) => t + d.value, 0);
  const max = barrier.tactical ? barrier.value : 1;
  const perTick = barrier.formula;

  let ticks = 1;
  if ( options.me5e?.barrierTicks !== undefined ) ticks = Math.clamp(Number(options.me5e.barrierTicks), 0, max);
  else if ( options.prompt !== false ) {
    const content = `
      <p>${game.i18n.format("ME5E.Barrier.Prompt", { name: actor.name, damage: incoming, ticks: barrier.value, formula: perTick })}</p>
      ${barrier.tactical ? `<div class="form-group"><label>${game.i18n.localize("ME5E.Barrier.Ticks")}</label>
        <div class="form-fields"><input type="number" name="ticks" value="1" min="0" max="${max}" step="1" autofocus></div></div>`
        : `<p class="hint">${game.i18n.localize("ME5E.Barrier.OneTick")}</p>`}`;
    const result = await foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.format("ME5E.Barrier.Title", { name: actor.name }), icon: "fa-solid fa-shield-halved" },
      content,
      buttons: [
        { action: "use", label: game.i18n.localize("ME5E.Barrier.Use"), icon: "fa-solid fa-shield-halved", default: true,
          callback: (event, button) => Number(button.form.elements.ticks?.value ?? 1) },
        { action: "skip", label: game.i18n.localize("ME5E.Barrier.Skip"), icon: "fa-solid fa-xmark", callback: () => 0 }
      ],
      rejectClose: false
    });
    ticks = Math.clamp(Number(result ?? 0) || 0, 0, max);
  }
  if ( !ticks ) return;

  const formula = `${ticks * barrier.dice}${barrier.die}${barrier.bonus ? ` + ${ticks * barrier.bonus}` : ""}`;
  const roll = await new Roll(formula).evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: game.i18n.format("ME5E.Barrier.RollFlavor", { ticks })
  });
  let soak = roll.total;
  for ( const d of parts ) {
    const used = Math.min(d.value, soak);
    d.value -= used;
    soak -= used;
    if ( soak <= 0 ) break;
  }
  options.me5e ??= {};
  options.me5e.barrier = { ticks, total: roll.total, absorbed: roll.total - Math.max(soak, 0), remaining: barrier.value - ticks };
}

/**
 * Wrap `Actor5e#applyDamage` so the barrier prompt can run (asynchronously) before dnd5e's
 * synchronous damage calculation.
 * @param {typeof Actor} cls
 */
export function wrapApplyDamage(cls) {
  const original = cls.prototype.applyDamage;
  cls.prototype.applyDamage = async function(damages, options={}) {
    if ( this.system.me5e?.barrier?.value > 0 ) {
      if ( Number.isNumeric(damages) ) {
        if ( Number(damages) > 0 ) { damages = [{ value: Number(damages) }]; options.ignore ??= true; }
      }
      if ( Array.isArray(damages) ) {
        damages = foundry.utils.deepClone(damages);
        await promptBarrier(this, damages, options);
      }
    }
    return original.call(this, damages, options);
  };
}

/**
 * Remember how many barrier ticks an activity spent (dnd5e consumes before damage is rolled; powers like Nova
 * deal X d8 where X is the number of ticks spent → `@me5e.barrier.spent`).
 * @param {Activity} activity
 * @param {object} usageConfig
 * @param {object} messageConfig
 * @param {object} updates
 */
export function onBarrierConsumption(activity, usageConfig, messageConfig, updates) {
  const actor = activity.actor;
  const key = "system.me5e.barrier.value";
  if ( !actor?.system.me5e || !(key in (updates.actor ?? {})) ) return;
  const spent = Math.max(Number(actor.system.me5e.barrier.value) - Number(updates.actor[key]), 0);
  updates.actor["system.me5e.barrier.spent"] = spent;
}

/* -------------------------------------------- */
/*  Barrier status & initiative                 */
/* -------------------------------------------- */

const syncing = new Set();

/**
 * Keep the Barrier status in line with the ticks: on while the actor has ticks, off at 0 (last tick spent by a
 * roll, a power, damage, the sheet or the token bar).
 * @param {Actor5e} actor
 */
export async function syncBarrierStatus(actor) {
  if ( !actor?.system?.me5e || syncing.has(actor.uuid) ) return;
  const want = actor.system.me5e.barrier.value > 0;
  if ( want === actor.statuses.has("barrier") ) return;
  syncing.add(actor.uuid);
  try {
    await actor.toggleStatusEffect("barrier", { active: want });
  } finally {
    syncing.delete(actor.uuid);
  }
}

/** `updateActor`: sync the Barrier status when ticks change (on the client that made the change). */
export function onUpdateActor(actor, change, options, userId) {
  if ( userId !== game.user.id ) return;
  // Barrier ends early when you are knocked unconscious (0 hit points).
  const hp = foundry.utils.getProperty(change, "system.attributes.hp.value");
  if ( (hp === 0) && (actor.system.me5e?.barrier?.value > 0) ) {
    actor.update({ "system.me5e.barrier.value": 0, "flags.me5e.barrierRound": null });
    return;
  }
  if ( foundry.utils.getProperty(change, "system.me5e.barrier.value") === undefined ) return;
  syncBarrierStatus(actor);
}

/**
 * Raise the barrier automatically when a combatant's initiative is first rolled (setting "barrierOnInitiative"):
 * spends a charge and fills the ticks, unless the barrier is already up or no charge is left.
 * @param {Combatant} combatant
 */
export async function onInitiativeRolled(combatant) {
  if ( !game.settings.get("me5e", "barrierOnInitiative") ) return;
  const actor = combatant.actor;
  const b = actor?.system?.me5e?.barrier;
  if ( !b || (b.value > 0) || !actor.isOwner ) return;
  const hasBarrier = actor.items.some(i => i.system.identifier === "barrier") || b.enabled;
  if ( !hasBarrier || (barrierCharges(actor).value <= 0) || !barrierTicks(actor) ) return;
  await activateBarrier(actor);
}

/** `preUpdateCombatant`: remember whether this update sets the first initiative. */
export function onPreUpdateCombatant(combatant, change, options) {
  if ( ("initiative" in change) && (change.initiative !== null) && (combatant.initiative === null) ) options.me5eFirstInitiative = true;
}

/** `updateCombatant` / `createCombatant` handlers (run on the client that rolled). */
export function onUpdateCombatant(combatant, change, options, userId) {
  if ( (userId === game.user.id) && options.me5eFirstInitiative ) onInitiativeRolled(combatant);
}
export function onCreateCombatant(combatant, options, userId) {
  if ( (userId === game.user.id) && (combatant.initiative !== null) && (combatant.initiative !== undefined) ) onInitiativeRolled(combatant);
}
