/**
 * ME5e mod slots (Player's Manual › Equipment › Mods, Custom Armor).
 *
 * Mods are not equipped. They are installed into a slot of a weapon or an armor piece:
 *   - Weapons: ranged slots Magazine / Body / Ammo / Barrel, melee slots Grip / Strike, one mod per slot,
 *     `flags.me5e.modSlots` mods in total (n7 weapon "slots"), never on weapons with the Special property,
 *     limited to the weapon types a mod lists.
 *   - Armor: only customizable armor has slots (chest 2 / max 3, head 1 / 3, arms & legs 0 / 2). The mod's
 *     placement must match the piece (body armor covers chest, arms and legs).
 * Installing copies the mod's effects onto the host item — weapon mods as enchantments of the weapon, armor
 * mods as effects the armor passes to its wearer while equipped — records the mod in
 * `flags.me5e.installedMods` and removes the mod item from the inventory. Uninstalling reverses all of it.
 */

import { setBonusTooltip } from "./armor.mjs";
import { applyAdvancementDamage, primesOf } from "./advancements.mjs";

export const WEAPON_SLOTS = {
  ranged: ["magazine", "body", "ammo", "barrel"],
  melee: ["grip", "strike"]
};

/** Default / maximum mod slots of customizable armor by placement. */
export const ARMOR_SLOTS = {
  chest: { base: 2, max: 3 }, head: { base: 1, max: 3 }, arms: { base: 0, max: 2 }, legs: { base: 0, max: 2 },
  body: { base: 2, max: 3 }
};

const BODY_COVERS = new Set(["chest", "arms", "legs"]);

/**
 * Mod data of an item (`flags.me5e.mod`), or null when it isn't a weapon / armor mod.
 * @param {Item5e} item
 * @returns {{ type: string, placement: string, availability: string[]|null }|null}
 */
export function modData(item) {
  const mod = item?.flags?.me5e?.mod;
  return mod && ["armor", "weapon"].includes(mod.type) ? mod : null;
}

/**
 * What kind of mod host an item is.
 * @param {Item5e} item
 * @returns {"weapon"|"armor"|null}
 */
export function hostKind(item) {
  if ( !item ) return null;
  if ( item.type === "weapon" ) return "weapon";
  if ( (item.type === "equipment") && item.system.me5e?.placement ) return "armor";
  return null;
}

/**
 * Slot information of a host item.
 * @param {Item5e} host
 * @returns {{ installed: object[], total: number, free: number, max: number|null }}
 */
export function slots(host) {
  const installed = host.flags?.me5e?.installedMods ?? [];
  const total = Number(host.flags?.me5e?.modSlots ?? 0);
  const max = hostKind(host) === "armor" ? (ARMOR_SLOTS[host.system.me5e?.placement]?.max ?? null) : null;
  return { installed, total, free: Math.max(total - installed.length, 0), max, types: slotTypes(host) };
}

/**
 * Which weapon slot types a weapon accepts. Defaults by melee / ranged, overridable per weapon
 * (`flags.me5e.modSlotTypes`) for homebrew weapons.
 * @param {Item5e} host
 * @returns {string[]|null}  Null for armor.
 */
export function slotTypes(host) {
  if ( hostKind(host) !== "weapon" ) return null;
  const custom = host.flags?.me5e?.modSlotTypes;
  if ( Array.isArray(custom) && custom.length ) return custom;
  return host.system.type?.value === "melee" ? WEAPON_SLOTS.melee : WEAPON_SLOTS.ranged;
}

/** n7 weapon category of a weapon item (for mod availability). */
function weaponCategory(host) {
  return host.system.type?.value;
}

/**
 * Check whether a mod can be installed into a host.
 * @param {Item5e} host
 * @param {Item5e} mod
 * @returns {{ ok: boolean, reason?: string }}
 */
export function canInstall(host, mod) {
  const data = modData(mod);
  const kind = hostKind(host);
  const fail = (key, fmt={}) => ({ ok: false, reason: game.i18n.format(`ME5E.Mods.Error.${key}`, { mod: mod.name, host: host.name, ...fmt }) });
  if ( !data ) return fail("NotAMod");
  if ( !kind || (data.type !== kind) ) return fail("WrongHost", { type: game.i18n.localize(`ME5E.Mods.Type.${data.type}`) });
  const { installed, free } = slots(host);
  if ( free <= 0 ) return fail("NoSlots");
  if ( kind === "weapon" ) {
    if ( host.system.properties?.has("spc") ) return fail("Special");
    if ( !slotTypes(host).includes(data.placement) ) return fail("WrongSlot", { slot: data.placement });
    const types = data.weaponTypes ?? [];
    if ( types.length && !types.includes(weaponCategory(host)) ) return fail("WeaponType");
    if ( installed.some(m => m.slot === data.placement) ) return fail("SlotTaken", { slot: data.placement });
  } else {
    const placement = host.system.me5e.placement;
    const fits = (data.placement === placement) || ((placement === "body") && BODY_COVERS.has(data.placement));
    if ( !fits ) return fail("WrongPiece", { slot: data.placement });
    const types = data.availability ?? [];
    if ( types.length && !types.includes(host.system.type?.value) ) return fail("ArmorType");
  }
  return { ok: true };
}

/**
 * Install a mod into a host item.
 * @param {Item5e} host
 * @param {Item5e} mod   The mod item (owned items are consumed, compendium/world items are copied).
 * @returns {Promise<boolean>}
 */
export async function install(host, mod) {
  const check = canInstall(host, mod);
  if ( !check.ok ) {
    ui.notifications.warn(check.reason);
    return false;
  }
  const data = modData(mod);
  const id = foundry.utils.randomID();
  const source = mod.toObject();
  delete source._id;
  source.system.quantity = 1;
  const record = {
    id, slot: data.placement, name: mod.name, img: mod.img, n7: mod.flags.me5e?.n7 ?? null,
    shields: foundry.utils.deepClone(data.shields ?? { capacity: 0, regen: 0 }),
    source
  };
  const weapon = hostKind(host) === "weapon";
  record.mechanics = foundry.utils.deepClone(data.mechanics ?? []);
  record.toggle = !!data.toggle;
  record.active = !data.toggle;
  let effects;
  if ( weapon ) {
    // Static weapon changes are computed against this weapon (heat, range) and applied as one enchantment.
    const changes = weaponChanges(record.mechanics, host, { toggle: record.toggle });
    effects = changes.length ? [{
      name: `${mod.name} (${game.i18n.localize("ME5E.Mods.Mod")})`, img: mod.img, type: "enchantment",
      changes, transfer: false, disabled: false,
      // dnd5e only applies an enchantment whose origin is another document → point at the mod's source.
      origin: mod._stats?.compendiumSource ?? mod.uuid, flags: { me5e: { installedMod: id } }
    }] : [];
    const wielder = wielderChanges(record.mechanics);
    if ( wielder.length ) effects.push({
      name: `${mod.name} (${game.i18n.localize("ME5E.Mods.Mod")})`, img: mod.img, type: "base",
      changes: wielder, transfer: true, disabled: false, origin: host.uuid, flags: { me5e: { installedMod: id } }
    });
  } else {
    effects = mod.effects.map(e => {
      const d = e.toObject();
      delete d._id;
      return foundry.utils.mergeObject(d, {
        name: `${mod.name} (${game.i18n.localize("ME5E.Mods.Mod")})`,
        type: "base", transfer: true, disabled: false, origin: host.uuid, "flags.me5e.installedMod": id
      });
    });
  }
  if ( effects.length ) await host.createEmbeddedDocuments("ActiveEffect", effects);
  await host.update({ "flags.me5e.installedMods": [...slots(host).installed, record] });
  if ( mod.isEmbedded && (mod.parent === host.parent) ) {
    const qty = mod.system.quantity ?? 1;
    if ( qty > 1 ) await mod.update({ "system.quantity": qty - 1 });
    else await mod.delete();
  }
  ui.notifications.info(game.i18n.format("ME5E.Mods.Installed", { mod: mod.name, host: host.name }));
  return true;
}

/**
 * Remove an installed mod. The mod returns to the owner's inventory.
 * @param {Item5e} host
 * @param {string} id     Installed mod record id.
 * @returns {Promise<void>}
 */
export async function uninstall(host, id) {
  const { installed } = slots(host);
  const record = installed.find(m => m.id === id);
  if ( !record ) return;
  const effects = host.effects.filter(e => e.flags?.me5e?.installedMod === id).map(e => e.id);
  if ( effects.length ) await host.deleteEmbeddedDocuments("ActiveEffect", effects);
  await host.update({ "flags.me5e.installedMods": installed.filter(m => m.id !== id) });
  if ( host.actor && record.source ) await host.actor.createEmbeddedDocuments("Item", [record.source]);
  ui.notifications.info(game.i18n.format("ME5E.Mods.Removed", { mod: record.name, host: host.name }));
}

/**
 * Shield capacity / regen contributed by mods installed in an item.
 * @param {Item5e} item
 * @returns {{ capacity: number, regen: number }}
 */
export function modShields(item) {
  const out = { capacity: 0, regen: 0 };
  for ( const m of item.flags?.me5e?.installedMods ?? [] ) {
    out.capacity += Number(m.shields?.capacity ?? 0);
    out.regen += Number(m.shields?.regen ?? 0);
  }
  return out;
}

/* -------------------------------------------- */
/*  UI                                          */
/* -------------------------------------------- */

/**
 * Ask which item of the actor a mod should be installed in, then install it.
 * @param {Item5e} mod  An owned mod item.
 */
export async function promptInstall(mod) {
  const actor = mod.actor;
  if ( !actor ) return;
  const hosts = actor.items.filter(i => hostKind(i) === modData(mod)?.type);
  const options = hosts.map(h => {
    const c = canInstall(h, mod);
    const { installed, total } = slots(h);
    return `<option value="${h.id}" ${c.ok ? "" : "disabled"}>${h.name} (${installed.length}/${total})${c.ok ? "" : ` — ${c.reason}`}</option>`;
  });
  if ( !hosts.some(h => canInstall(h, mod).ok) ) {
    ui.notifications.warn(game.i18n.format("ME5E.Mods.Error.NoHost", { mod: mod.name }));
    return;
  }
  const hostId = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.format("ME5E.Mods.InstallTitle", { mod: mod.name }), icon: "fa-solid fa-microchip" },
    content: `<div class="form-group"><label>${game.i18n.localize("ME5E.Mods.Into")}</label>
      <div class="form-fields"><select name="host">${options.join("")}</select></div></div>`,
    ok: { label: game.i18n.localize("ME5E.Mods.Install"), icon: "fa-solid fa-screwdriver-wrench",
      callback: (event, button) => button.form.elements.host.value },
    rejectClose: false
  });
  const host = hostId ? actor.items.get(hostId) : null;
  if ( host ) await install(host, mod);
}

/**
 * Render the mod slot panel on a weapon / armor sheet.
 * @param {ItemSheet5e} app
 * @param {HTMLElement} root
 */
export function renderModPanel(app, root) {
  const host = app.document;
  const kind = hostKind(host);
  if ( !kind ) return;
  root.querySelector(".me5e-mod-slots")?.remove();
  const details = root.querySelector('.tab[data-tab="details"]');
  if ( !details ) return;
  const { installed, total, max } = slots(host);
  const editable = host.isOwner;
  const slotNames = slotTypes(host);
  const typeBoxes = kind === "weapon" ? `
      <div class="form-group">
        <label>${game.i18n.localize("ME5E.Mods.SlotTypes")}</label>
        <div class="form-fields me5e-slot-types">${[...WEAPON_SLOTS.ranged, ...WEAPON_SLOTS.melee].map(t => `
          <label class="checkbox"><input type="checkbox" data-me5e-slot-type="${t}" ${slotNames.includes(t) ? "checked" : ""} ${editable ? "" : "disabled"}>
          ${game.i18n.localize(`ME5E.Mods.Slot.${t}`)}</label>`).join("")}</div>
      </div>` : "";
  const rows = installed.map(m => `
    <li class="me5e-mod" data-mod-id="${m.id}">
      <img src="${m.img}" alt="" width="24" height="24">
      <span class="name">${m.name}</span>
      <span class="slot">${game.i18n.localize(`ME5E.Mods.Slot.${m.slot}`)}</span>
      ${m.toggle ? `<label class="toggle" data-tooltip="ME5E.Mods.ToggleHint"><input type="checkbox" data-me5e-mod-toggle="${m.id}"
        ${m.active ? "checked" : ""} ${editable ? "" : "disabled"}> ${game.i18n.localize("ME5E.Mods.On")}</label>` : ""}
      ${editable ? `<button type="button" class="unbutton" data-me5e-mod-action="remove" data-tooltip="ME5E.Mods.Remove"
        aria-label="${game.i18n.localize("ME5E.Mods.Remove")}"><i class="fa-solid fa-xmark" inert></i></button>` : ""}
    </li>`).join("");
  const empty = Array.fromRange(Math.max(total - installed.length, 0))
    .map(() => `<li class="me5e-mod empty"><i class="fa-solid fa-plug" inert></i><span class="name">${game.i18n.localize("ME5E.Mods.EmptySlot")}</span></li>`).join("");
  const html = `
    <fieldset class="me5e-mod-slots">
      <legend>${game.i18n.localize("ME5E.Mods.Legend")} <span class="counter">${installed.length}/${total}</span></legend>
      <div class="form-group">
        <label>${game.i18n.localize("ME5E.Mods.Slots")}</label>
        <div class="form-fields">
          <input type="number" data-me5e-mod-slots value="${total}" min="${installed.length}" ${max !== null ? `max="${max}"` : ""} step="1" ${editable ? "" : "disabled"}>
        </div>
        <p class="hint">${kind === "weapon" ? game.i18n.format("ME5E.Mods.WeaponHint", { slots: slotNames.map(s => game.i18n.localize(`ME5E.Mods.Slot.${s}`)).join(", ") })
          : game.i18n.format("ME5E.Mods.ArmorHint", { max: max ?? "—" })}</p>
      </div>
      ${typeBoxes}
      <ul class="me5e-mod-list unlist">${rows}${empty}</ul>
      <p class="hint">${game.i18n.localize("ME5E.Mods.DropHint")}</p>
    </fieldset>`;
  details.insertAdjacentHTML("beforeend", html);
  const panel = details.querySelector(".me5e-mod-slots");
  panel.querySelectorAll('[data-me5e-mod-action="remove"]').forEach(b => b.addEventListener("click", async event => {
    event.preventDefault();
    const id = event.currentTarget.closest("[data-mod-id]").dataset.modId;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("ME5E.Mods.Remove") },
      content: `<p>${game.i18n.localize("ME5E.Mods.RemoveWarning")}</p>`
    });
    if ( ok ) await uninstall(host, id);
  }));
  panel.querySelectorAll("[data-me5e-mod-toggle]").forEach(cb => cb.addEventListener("change", event => {
    event.stopPropagation();
    setActive(host, event.currentTarget.dataset.me5eModToggle, event.currentTarget.checked);
  }));
  panel.querySelectorAll("[data-me5e-slot-type]").forEach(cb => cb.addEventListener("change", event => {
    event.stopPropagation();
    const chosen = [...panel.querySelectorAll("[data-me5e-slot-type]:checked")].map(c => c.dataset.me5eSlotType);
    host.update({ "flags.me5e.modSlotTypes": chosen });
  }));
  const input = panel.querySelector("input[data-me5e-mod-slots]");
  input?.addEventListener("change", event => {
    event.stopPropagation();
    const value = Math.clamp(Number(event.currentTarget.value) || 0, installed.length, max ?? 99);
    host.update({ "flags.me5e.modSlots": value });
  });
}

/**
 * Handle a mod dropped onto a weapon / armor sheet.
 * @param {Item5e} host
 * @param {object} data   Drop data.
 * @returns {boolean|void} False when handled.
 */
export function onDropItemSheetData(host, sheet, data) {
  if ( (data.type !== "Item") || !hostKind(host) ) return;
  const mod = fromUuidSync(data.uuid);
  if ( !modData(mod) ) return;
  (async () => {
    const doc = mod.pack ? await fromUuid(data.uuid) : mod;
    await install(host, doc);
  })();
  return false;
}

/**
 * Context menu entry on mods in an actor inventory.
 * @param {Item5e} item
 * @param {object[]} options
 */
export function onGetItemContextOptions(item, options) {
  if ( !modData(item) || !item.actor || !item.isOwner ) return;
  options.unshift({
    name: "ME5E.Mods.InstallContext",
    icon: '<i class="fa-solid fa-screwdriver-wrench fa-fw"></i>',
    callback: () => promptInstall(item)
  });
}

/* -------------------------------------------- */
/*  Weapon mod mechanics                        */
/* -------------------------------------------- */

const DIE_STEPS = [2, 4, 6, 8, 10, 12];

/** n7 weapon property names → ME5e property keys. */
const WEAPON_PROPERTY = {
  arc: "arc", "burst-fire": "burstFire", "double-tap": "doubleTap", finesse: "fin", heavy: "hvy",
  "hip-fire": "hipFire", light: "lgt", reach: "rch", recoil: "recoil", silent: "silent", special: "spc",
  thrown: "thr", "two-handed": "two", vented: "vented", versatile: "ver"
};

/**
 * Wielder-level changes of a weapon mod (apply while the weapon is equipped).
 * @param {object[]} mechanics
 * @returns {object[]}
 */
export function wielderChanges(mechanics) {
  const changes = [];
  for ( const m of mechanics ) {
    if ( (m.type === "initiative") && (m.effect?.type === "advantage") ) changes.push({ key: "system.attributes.init.roll.mode", mode: 2, value: "1" });
    if ( m.type === "power-damage" ) changes.push({ key: "system.me5e.powers.damage", mode: 2, value: `+${m.value}` });
  }
  return changes;
}
const metres = ft => Math.round(Number(ft) * 0.4 * 10) / 10;

/**
 * Static changes a weapon mod makes to the weapon it is installed in (enchantment changes).
 * Toggle mods have none — they act when rolling (see `onPreRollAttack` / `onPreRollDamage`).
 * @param {object[]} mechanics
 * @param {Item5e} host
 * @param {object} [options]
 * @param {boolean} [options.toggle]
 * @returns {object[]}
 */
export function weaponChanges(mechanics, host, { toggle=false }={}) {
  const ADD = 2, DOWNGRADE = 3, OVERRIDE = 5, CUSTOM = 0;
  const changes = [];
  if ( toggle ) return changes;
  const P = WEAPON_PROPERTY;
  for ( const m of mechanics ) {
    if ( (m.type === "attack-augment") && (m.bonus?.type === "flat") ) {
      if ( m.augmentTypes?.includes("hit") ) changes.push({ key: "activities[attack].attack.bonus", mode: ADD, value: `+ ${m.bonus.value}` });
      if ( m.augmentTypes?.includes("damage") ) changes.push({ key: "system.damage.base.bonus", mode: ADD, value: `+ ${m.bonus.value}` });
    }
    if ( (m.type === "attack-augment") && m.crit && !m.conditional ) {
      changes.push({ key: "system.critical.threshold", mode: DOWNGRADE, value: String(m.crit) });
    }
    if ( (m.type === "weapon-augment") && m.hitBonus ) {
      changes.push({ key: "activities[attack].attack.bonus", mode: ADD, value: `+ ${m.hitBonus}` });
    }
    if ( m.type === "adjust-weapon-props" ) {
      for ( const p of m.add ?? [] ) if ( P[p] ) changes.push({ key: "system.properties", mode: ADD, value: P[p] });
      for ( const p of m.remove ?? [] ) if ( P[p] ) changes.push({ key: "system.properties", mode: CUSTOM, value: `-${P[p]}` });
    }
    if ( m.type === "weapon-heat-increase" ) {
      const base = Number(host.flags?.me5e?.heat ?? host.system.uses?.max ?? 0);
      const extra = m.value ?? Math.floor(base * (m.multiplier ?? 0));
      if ( extra ) changes.push({ key: "system.uses.max", mode: ADD, value: ` + ${extra}` });
    }
    if ( m.type === "weapon-augment" ) {
      const range = host.system.range ?? {};
      let short = Number(range.value) || 0, long = Number(range.long) || 0;
      if ( m.shortRangeMultiplier ) short *= m.shortRangeMultiplier;
      if ( m.longRangeMultiplier ) long *= m.longRangeMultiplier;
      if ( m.shortRangeMax ) short = Math.min(short, metres(m.shortRangeMax));
      if ( m.longRangeMax ) long = Math.min(long, metres(m.longRangeMax));
      if ( short !== (Number(range.value) || 0) ) changes.push({ key: "system.range.value", mode: OVERRIDE, value: String(short) });
      if ( long !== (Number(range.long) || 0) ) changes.push({ key: "system.range.long", mode: OVERRIDE, value: String(long) });
    }
  }
  return changes;
}

/** Remove a weapon property through a CUSTOM-mode enchantment change (`-prop`). */
export function onApplyActiveEffect(doc, change) {
  if ( (change.key !== "system.properties") || !String(change.value).startsWith("-") ) return;
  doc.system.properties?.delete?.(String(change.value).slice(1));
}

/**
 * Installed mods whose roll-time mechanics are active on a weapon: toggle mods while switched on,
 * plus the roll-time parts of permanent mods.
 * @param {Item5e} item
 * @returns {{ record: object, mechanic: object, toggle: boolean }[]}
 */
export function rollMechanics(item) {
  if ( item?.type !== "weapon" ) return [];
  const out = [];
  for ( const record of item.flags?.me5e?.installedMods ?? [] ) {
    if ( record.toggle && !record.active ) continue;
    for ( const mechanic of record.mechanics ?? [] ) out.push({ record, mechanic, toggle: !!record.toggle });
  }
  return out;
}

/** Step a die formula's faces up / down (d4 → d6 / d2). A d12 stepped up becomes d12 + 1. */
function stepDice(formula, steps) {
  let extra = 0;
  const out = formula.replace(/(\d*)d(\d+)/g, (match, n, faces) => {
    let i = DIE_STEPS.indexOf(Number(faces));
    if ( i < 0 ) return match;
    i += steps;
    if ( i >= DIE_STEPS.length ) { extra += Number(n || 1); i = DIE_STEPS.length - 1; }
    return `${n}d${DIE_STEPS[Math.max(i, 0)]}`;
  });
  return extra ? `${out} + ${extra}` : out;
}

/**
 * Attack roll: toggle mods' to-hit changes and conditional critical ranges.
 * @param {object} config  BasicRollProcessConfiguration (`subject` = activity).
 */
export function onPreRollAttack(config) {
  const item = config.subject?.item;
  const roll = config.rolls?.[0];
  if ( !roll ) return;
  for ( const { mechanic: m, toggle } of rollMechanics(item) ) {
    if ( toggle && (m.type === "weapon-augment") && m.hitBonus ) roll.parts.push(String(m.hitBonus));
    // Toggle mods are not baked into the weapon: add their flat hit bonus at roll time.
    if ( toggle && (m.type === "attack-augment") && (m.bonus?.type === "flat") && m.augmentTypes?.includes("hit") ) roll.parts.push(String(m.bonus.value));
    if ( (m.type === "attack-augment") && m.crit && (toggle || m.conditional) ) {
      roll.options ??= {};
      roll.options.criticalSuccess = Math.min(roll.options.criticalSuccess ?? 20, m.crit);
    }
  }
}

/**
 * Damage roll: damage type changes, extra dice, rerolls, die steps, crit dice, bypasses and notes.
 * Also forwards the weapon / power's own bypass properties (dnd5e only forwards "physical" ones).
 * @param {object} config   DamageRollProcessConfiguration (`subject` = activity).
 * @param {object} dialog
 * @param {object} message  Message configuration.
 */
export function onPreRollDamage(config, dialog, message) {
  const activity = config.subject;
  const item = activity?.item;
  const rolls = config.rolls ?? [];
  if ( !item || !rolls.length ) return;
  const addProps = new Set();
  for ( const p of ["bypassShields", "bypassBarrier", "detonates"] ) if ( item.system.properties?.has?.(p) ) addProps.add(p);
  const primes = (item.type === "spell") ? primesOf(item) : item.getFlag?.("me5e", "primes");
  if ( primes && item.system.properties?.has?.("primes") ) addProps.add(`primes:${primes}`);

  const notes = [];
  const base = rolls[0];
  const extra = [];
  if ( item.type === "spell" ) {
    applyAdvancementDamage(item, activity, rolls, message);
    applyPowerBonuses(item, rolls);
  }
  // Burst Fire deals the weapon's normal damage, so damage mods apply to it as well.
  const isWeaponAttack = (item.type === "weapon") && ((activity.type === "attack") || !!activity.flags?.me5e?.burstFire);
  if ( isWeaponAttack ) {
    for ( const { record, mechanic: m, toggle } of rollMechanics(item) ) {
      if ( toggle && (m.type === "attack-augment") && (m.bonus?.type === "flat") && m.augmentTypes?.includes("damage") ) {
        base.parts.push(String(m.bonus.value));
      }
      if ( m.type === "weapon-augment" ) {
        if ( m.damageType && (m.damageType in CONFIG.DND5E.damageTypes) ) {
          base.options.type = m.damageType;
          base.options.types = [m.damageType];
        }
        if ( m.damageMultiplier ) base.parts[0] = base.parts[0]?.replace(/(\d*)d(\d+)/g, (x, n, f) => `${Number(n || 1) * m.damageMultiplier}d${f}`);
        for ( const d of m.addDamage ?? [] ) extra.push({ formula: d.dieType ? `${d.dieCount ?? 1}d${d.dieType}` : String(d.value ?? d.dieCount ?? 0), type: d.type });
        if ( m.flatDamage ) extra.push({ formula: String(m.flatDamage.value), type: m.flatDamage.type });
        if ( m.bypassShields ) addProps.add("bypassShields");
        if ( m.bypassBarrier ) addProps.add("bypassBarrier");
        if ( m.barrierStrip ) addProps.add(`barrierStrip:${m.barrierStrip}`);
        if ( m.primes ) addProps.add(`primes:${m.primes}`);
        if ( m.detonates ) addProps.add("detonates");
      }
      if ( m.type === "attack-augment" ) {
        if ( m.rerollIfLessThan ) base.parts = base.parts.map(p => p.replace(/(\d*d\d+)(?![\dr])/g, `$1r<${m.rerollIfLessThan}`));
        if ( m.dieIncrease ) base.parts[0] = stepDice(base.parts[0] ?? "", m.dieIncrease);
        if ( m.addCritDie ) {
          base.options.critical ??= {};
          base.options.critical.bonusDice = (base.options.critical.bonusDice ?? 0) + m.addCritDie;
        }
        if ( m.heatBelowHalf ) {
          const uses = item.system.uses;
          if ( uses?.max && ((uses.max - uses.value) < (uses.max / 2)) ) base.parts.push(String(m.heatBelowHalf));
        }
      }
      for ( const n of m.notes ?? [] ) notes.push(`${record.name}: ${n.tooltipText ?? n.text}`);
    }
  }
  for ( const e of extra ) {
    const type = e.type || base.options.type;
    rolls.push({ data: base.data, parts: [e.formula], options: { type, types: [type], properties: [...(base.options.properties ?? [])] } });
  }
  if ( addProps.size ) for ( const r of rolls ) {
    r.options ??= {};
    r.options.properties = [...new Set([...(r.options.properties ?? []), ...addProps])];
  }
  if ( notes.length && message?.data ) {
    message.data.flavor = [message.data.flavor, ...notes].filter(Boolean).join(" — ");
  }
}

/** Power schools → ME5e power types (reroll bonuses). */
const POWER_TYPES = { bio: "biotic", tec: "tech", cbt: "combat" };

/**
 * Power damage: ME5e power damage bonus (gear, armor, mods) and damage die rerolls by power type.
 * Healing rolls are left alone.
 * @param {Item5e} item     The power.
 * @param {object[]} rolls  Damage roll configurations.
 */
export function applyPowerBonuses(item, rolls) {
  const powers = item.actor?.system?.me5e?.powers;
  if ( !powers ) return;
  const healing = CONFIG.DND5E.healingTypes ?? {};
  const damageRolls = rolls.filter(r => !(r.options?.type in healing));
  if ( !damageRolls.length ) return;
  const bonus = String(powers.damage ?? "").trim();
  if ( bonus && (bonus !== "0") ) damageRolls[0].parts.push(bonus.replace(/^\+\s*/, ""));
  const reroll = Number(powers.reroll?.[POWER_TYPES[item.system.school]] ?? 0);
  if ( reroll > 1 ) {
    for ( const r of damageRolls ) r.parts = r.parts.map(p => p.replace(/(\d*d\d+)(?![\dr])/g, `$1r<${reroll}`));
  }
}

/**
 * Extra heat drained by toggled ammo (e.g. Explosive Ammo: each attack drains 2 heat).
 * @param {Activity} activity
 * @param {object} usageConfig
 * @param {object} messageConfig
 * @param {object} updates
 */
export function onActivityConsumption(activity, usageConfig, messageConfig, updates) {
  const item = activity.item;
  if ( (item?.type !== "weapon") || (activity.type !== "attack") ) return;
  const drain = rollMechanics(item).reduce((max, { mechanic: m }) => Math.max(max, m.heatConsumption ?? 0), 0);
  if ( drain <= 1 ) return;
  const u = updates.item?.find(i => i._id === item.id);
  if ( !u || (u["system.uses.spent"] === undefined) ) return;
  const extra = drain - 1;
  u["system.uses.spent"] = Math.min(Number(u["system.uses.spent"]) + extra, Number(item.system.uses.max) || Infinity);
}

/**
 * Switch a toggle mod on / off.
 * @param {Item5e} host
 * @param {string} id
 * @param {boolean} [active]
 */
export async function setActive(host, id, active) {
  const installed = foundry.utils.deepClone(slots(host).installed);
  const record = installed.find(m => m.id === id);
  if ( !record?.toggle ) return;
  record.active = active ?? !record.active;
  await host.update({ "flags.me5e.installedMods": installed });
}

/**
 * Toggle switches for a weapon's toggle mods on its chat card (so ammo can be switched before rolling damage).
 * @param {ChatMessage5e} message
 * @param {HTMLElement} html
 */
export function onRenderChatMessage(message, html) {
  const item = message.getAssociatedItem?.();
  if ( (item?.type !== "weapon") || !item.isOwner ) return;
  const toggles = slots(item).installed.filter(m => m.toggle);
  if ( !toggles.length || html.querySelector(".me5e-mod-toggles") ) return;
  const anchor = html.querySelector(".card-buttons") ?? html.querySelector(".message-content");
  if ( !anchor ) return;
  anchor.insertAdjacentHTML("beforebegin", `<div class="me5e-mod-toggles">${toggles.map(m => `
    <label class="checkbox"><input type="checkbox" data-me5e-mod-toggle="${m.id}" ${m.active ? "checked" : ""}> ${m.name}</label>`).join("")}</div>`);
  html.querySelectorAll("[data-me5e-mod-toggle]").forEach(cb => cb.addEventListener("change", event => {
    setActive(item, event.currentTarget.dataset.me5eModToggle, event.currentTarget.checked);
  }));
}

/* -------------------------------------------- */
/*  Tooltips                                    */
/* -------------------------------------------- */

/**
 * List installed mods in the item hover tooltip of weapons and armor.
 * Wraps `richTooltip` of the weapon / equipment data models.
 */
/**
 * A mod's effect text for tooltips: its description without the flavor line and the "Mod slot" note.
 * @param {object} record  Installed mod record.
 * @returns {string}       HTML (empty when the mod has no description).
 */
function modEffectText(record) {
  let html = record.source?.system?.description?.value ?? "";
  html = html.replace(/<p><em>[\s\S]*?<\/em><\/p>/, "").replace(/<p><strong>Mod slot:<\/strong>[\s\S]*?<\/p>/, "").trim();
  return html ? `<div class="effect">${html}</div>` : "";
}

export function registerTooltips() {
  for ( const type of ["weapon", "equipment"] ) {
    const cls = CONFIG.Item.dataModels[type];
    if ( !cls || cls.prototype.__me5eTooltip ) continue;
    const original = cls.prototype.richTooltip;
    cls.prototype.richTooltip = async function(...args) {
      const result = await original.apply(this, args);
      const item = this.parent;
      const setHtml = setBonusTooltip(item);
      if ( setHtml ) {
        result.content = result.content.replace(/(<\/div>\s*)$/, `${setHtml}$1`);
        if ( !result.content.includes("me5e-tooltip-set") ) result.content += setHtml;
      }
      if ( !hostKind(item) ) return result;
      const { installed, total } = slots(item);
      if ( !installed.length && !total ) return result;
      const rows = installed.map(m => `<li><div class="head"><img src="${m.img}" alt="" width="16" height="16"> <strong>${m.name}</strong>
        <span class="slot">${game.i18n.localize(`ME5E.Mods.Slot.${m.slot}`)}</span>${m.toggle
          ? ` <span class="state ${m.active ? "on" : "off"}">${game.i18n.localize(m.active ? "ME5E.Mods.On" : "ME5E.Mods.Off")}</span>` : ""}</div>
        ${modEffectText(m)}</li>`).join("");
      const html = `<section class="me5e-tooltip-mods"><h4>${game.i18n.localize("ME5E.Mods.Legend")} ${installed.length}/${total}</h4>
        ${rows ? `<ul class="unlist">${rows}</ul>` : `<p class="empty">${game.i18n.localize("ME5E.Mods.None")}</p>`}</section>`;
      result.content = result.content.replace(/(<\/div>\s*)$/, `${html}$1`);
      if ( !result.content.includes("me5e-tooltip-mods") ) result.content += html;
      return result;
    };
    cls.prototype.__me5eTooltip = true;
  }
}
