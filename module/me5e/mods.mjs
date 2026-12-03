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
  return { installed, total, free: Math.max(total - installed.length, 0), max };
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
    const melee = weaponCategory(host) === "melee";
    if ( !(melee ? WEAPON_SLOTS.melee : WEAPON_SLOTS.ranged).includes(data.placement) ) return fail("WrongSlot", { slot: data.placement });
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
  const effects = mod.effects.map(e => {
    const d = e.toObject();
    delete d._id;
    return foundry.utils.mergeObject(d, {
      name: `${mod.name} (${game.i18n.localize("ME5E.Mods.Mod")})`,
      type: weapon ? "enchantment" : "base", transfer: !weapon ? true : d.transfer, disabled: false,
      // dnd5e only applies an enchantment whose origin is another document → point at the mod's source.
      origin: weapon ? (mod._stats?.compendiumSource ?? mod.uuid) : host.uuid, "flags.me5e.installedMod": id
    });
  });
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
  const slotNames = kind === "weapon"
    ? (host.system.type?.value === "melee" ? WEAPON_SLOTS.melee : WEAPON_SLOTS.ranged)
    : null;
  const rows = installed.map(m => `
    <li class="me5e-mod" data-mod-id="${m.id}">
      <img src="${m.img}" alt="" width="24" height="24">
      <span class="name">${m.name}</span>
      <span class="slot">${game.i18n.localize(`ME5E.Mods.Slot.${m.slot}`)}</span>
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
          <input type="number" name="flags.me5e.modSlots" value="${total}" min="${installed.length}" ${max !== null ? `max="${max}"` : ""} step="1" ${editable ? "" : "disabled"}>
        </div>
        <p class="hint">${kind === "weapon" ? game.i18n.format("ME5E.Mods.WeaponHint", { slots: slotNames.map(s => game.i18n.localize(`ME5E.Mods.Slot.${s}`)).join(", ") })
          : game.i18n.format("ME5E.Mods.ArmorHint", { max: max ?? "—" })}</p>
      </div>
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
  const input = panel.querySelector('input[name="flags.me5e.modSlots"]');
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
