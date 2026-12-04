/**
 * ME5e "Mod" tab on item sheets: edit what a mod is (weapon / armor), where it fits and what it does, without macros.
 *
 * Weapon mods store their effects as n7-style mechanics in `flags.me5e.mod.mechanics` (read by mods.mjs at install
 * and roll time). The tab shows them as simple rows (hit +2, damage +1d6 fire, crit 19, …). Mechanics the tab can't
 * express (range changes, warp barrier stripping, property changes) are kept untouched and listed as "other".
 * Armor mods keep their wearer bonuses as Active Effects (Effects tab) plus shield capacity / regen here.
 */
import { WEAPON_SLOTS } from "./mods.mjs";

/** Row kinds of weapon mod effects and their fields. */
export const KINDS = {
  hit: ["value"], damage: ["value"], dice: ["count", "die", "type"], damageType: ["type"], crit: ["value"],
  reroll: ["value"], dieStep: ["value"], critDie: ["value"], bypassShields: [], bypassBarrier: [], heat: ["value"],
  note: ["text"], powerDamage: ["value"]
};

const ARMOR_SLOTS = ["head", "chest", "arms", "legs"];
const ARMOR_TYPES = ["light", "medium", "heavy"];
const DICE = ["d4", "d6", "d8", "d10", "d12"];
const META = new Set(["type", "attackLimit", "augmentTypes", "moreInfo", "label", "toggle", "name", "shortDesc"]);

/**
 * Split weapon mod mechanics into editable rows; anything left over is kept as "other".
 * @param {object[]} mechanics
 * @returns {{ rows: object[], other: object[] }}
 */
export function parseMechanics(mechanics=[]) {
  const rows = [];
  const other = [];
  for ( const source of mechanics ) {
    const m = foundry.utils.deepClone(source);
    if ( m.type === "attack-augment" ) {
      const types = new Set(m.augmentTypes ?? []);
      if ( m.bonus?.type === "flat" ) {
        if ( types.delete("hit") ) rows.push({ kind: "hit", value: m.bonus.value });
        if ( types.delete("damage") ) rows.push({ kind: "damage", value: m.bonus.value });
        if ( !types.has("dc") ) delete m.bonus;
      }
      if ( m.crit && !m.conditional ) { rows.push({ kind: "crit", value: m.crit }); delete m.crit; }
      if ( m.rerollIfLessThan ) { rows.push({ kind: "reroll", value: m.rerollIfLessThan }); delete m.rerollIfLessThan; }
      if ( m.dieIncrease ) { rows.push({ kind: "dieStep", value: m.dieIncrease }); delete m.dieIncrease; }
      if ( m.addCritDie ) { rows.push({ kind: "critDie", value: m.addCritDie }); delete m.addCritDie; }
      for ( const n of m.notes ?? [] ) rows.push({ kind: "note", text: n.tooltipText ?? n.text ?? "" });
      delete m.notes;
      types.delete("notes");
      m.augmentTypes = [...types];
    } else if ( m.type === "weapon-augment" ) {
      for ( const d of m.addDamage ?? [] ) {
        rows.push(d.dieType ? { kind: "dice", count: d.dieCount ?? 1, die: `d${d.dieType}`, type: d.type ?? "" }
          : { kind: "dice", count: d.value ?? d.dieCount ?? 0, die: "", type: d.type ?? "" });
      }
      delete m.addDamage;
      if ( m.flatDamage ) { rows.push({ kind: "dice", count: m.flatDamage.value, die: "", type: m.flatDamage.type ?? "" }); delete m.flatDamage; }
      if ( m.damageType ) { rows.push({ kind: "damageType", type: m.damageType }); delete m.damageType; }
      if ( m.hitBonus ) { rows.push({ kind: "hit", value: m.hitBonus }); delete m.hitBonus; }
      if ( m.bypassShields ) { rows.push({ kind: "bypassShields" }); delete m.bypassShields; }
      if ( m.bypassBarrier && !m.barrierStrip ) { rows.push({ kind: "bypassBarrier" }); delete m.bypassBarrier; }
    } else if ( m.type === "power-damage" ) {
      rows.push({ kind: "powerDamage", value: m.value });
      continue;
    } else if ( (m.type === "weapon-heat-increase") && Number.isFinite(m.value) && !m.multiplier ) {
      rows.push({ kind: "heat", value: m.value });
      continue;
    } else if ( m.type !== "other" ) {
      other.push(source);
      continue;
    } else continue;
    const left = Object.keys(m).filter(k => !META.has(k) || ((k === "augmentTypes") && m.augmentTypes.length));
    if ( left.length ) other.push(m);
  }
  return { rows, other };
}

/**
 * Turn editable rows back into mechanics.
 * @param {object[]} rows
 * @returns {object[]}
 */
export function buildMechanics(rows) {
  const n = v => Number(v) || 0;
  const aa = (types, extra) => ({ type: "attack-augment", attackLimit: { model: "weapon" }, augmentTypes: types, ...extra });
  return rows.map(r => {
    switch ( r.kind ) {
      case "hit": return aa(["hit"], { bonus: { type: "flat", value: n(r.value) } });
      case "damage": return aa(["damage"], { bonus: { type: "flat", value: n(r.value) } });
      case "dice": return { type: "weapon-augment", addDamage: [r.die
        ? { dieCount: Math.max(n(r.count), 1), dieType: Number(String(r.die).slice(1)), type: r.type || undefined }
        : { value: n(r.count), type: r.type || undefined }] };
      case "damageType": return r.type ? { type: "weapon-augment", damageType: r.type } : null;
      case "crit": return aa(["hit"], { crit: Math.clamp(n(r.value) || 20, 2, 20) });
      case "reroll": return aa(["damage"], { rerollIfLessThan: Math.max(n(r.value), 2) });
      case "dieStep": return aa(["damage"], { dieIncrease: n(r.value) || 1 });
      case "critDie": return aa(["damage"], { addCritDie: Math.max(n(r.value), 1) });
      case "bypassShields": return { type: "weapon-augment", bypassShields: true };
      case "bypassBarrier": return { type: "weapon-augment", bypassBarrier: true };
      case "heat": return { type: "weapon-heat-increase", value: n(r.value) };
      case "note": return r.text ? aa(["notes"], { notes: [{ type: "text", text: String(r.text) }] }) : null;
      case "powerDamage": return { type: "power-damage", value: n(r.value) };
      default: return null;
    }
  }).filter(Boolean);
}

/** Short, readable summary of a kept ("other") mechanic. */
function describeOther(m) {
  const keys = Object.keys(m).filter(k => !META.has(k));
  return `${m.type}${keys.length ? `: ${keys.join(", ")}` : ""}`;
}

/**
 * Whether an item gets the Mod tab: existing mods, and loot items (which can be turned into mods).
 * @param {Item5e} item
 * @returns {boolean}
 */
export function hasModTab(item) {
  return !!item?.flags?.me5e?.mod || (item?.type === "loot");
}

/**
 * Rendering context of the Mod tab.
 * @param {Item5e} item
 * @param {boolean} editable
 * @returns {object}
 */
export function modTabContext(item, editable) {
  const mod = item.flags?.me5e?.mod ?? null;
  const type = mod?.type ?? "";
  const L = k => game.i18n.localize(k);
  const ctx = { editable, type, isWeapon: type === "weapon", isArmor: type === "armor",
    typeOptions: [["", "ME5E.ModTab.TypeNone"], ["weapon", "ME5E.ModTab.TypeWeapon"], ["armor", "ME5E.ModTab.TypeArmor"]]
      .map(([value, label]) => ({ value, label: L(label), selected: value === type })) };
  if ( !mod ) return ctx;
  const slotKeys = type === "weapon" ? [...WEAPON_SLOTS.ranged, ...WEAPON_SLOTS.melee] : ARMOR_SLOTS;
  ctx.slots = slotKeys.map(s => ({ value: s, label: L(`ME5E.Mods.Slot.${s}`), selected: s === mod.placement,
    group: type === "weapon" ? (WEAPON_SLOTS.melee.includes(s) ? L("ME5E.ModTab.Melee") : L("ME5E.ModTab.Ranged")) : "" }));
  ctx.toggle = !!mod.toggle;
  if ( type === "weapon" ) {
    const chosen = new Set(mod.weaponTypes ?? []);
    ctx.weaponTypes = Object.entries(CONFIG.DND5E.weaponTypes).filter(([k]) => !["natural", "improv"].includes(k))
      .map(([value, label]) => ({ value, label: L(label), checked: chosen.has(value) }));
    const { rows, other } = parseMechanics(mod.mechanics ?? []);
    const damageTypes = Object.entries(CONFIG.DND5E.damageTypes).map(([value, d]) => ({ value, label: d.label }));
    ctx.rows = rows.map((r, i) => ({
      ...r, index: i, label: L(`ME5E.ModTab.Kind.${r.kind}`), fields: Object.fromEntries(KINDS[r.kind].map(f => [f, true])),
      dice: [{ value: "", label: L("ME5E.ModTab.Flat"), selected: !r.die }, ...DICE.map(d => ({ value: d, label: d, selected: r.die === d }))],
      damageTypes: [{ value: "", label: L("ME5E.ModTab.WeaponType"), selected: !r.type }, ...damageTypes.map(d => ({ ...d, selected: d.value === r.type }))]
    }));
    ctx.other = other.map(describeOther);
    ctx.kinds = Object.keys(KINDS).map(k => ({ value: k, label: L(`ME5E.ModTab.Kind.${k}`) }));
  } else {
    const avail = new Set(mod.availability ?? []);
    ctx.armorTypes = ARMOR_TYPES.map(t => ({ value: t, label: L(`ME5E.ModTab.Armor.${t}`), checked: avail.has(t) }));
    ctx.shields = { capacity: mod.shields?.capacity ?? 0, regen: mod.shields?.regen ?? 0 };
    ctx.effectCount = item.effects.size;
  }
  return ctx;
}

/**
 * Read the Mod tab and write `flags.me5e.mod`.
 * @param {Item5e} item
 * @param {HTMLElement} tab
 * @param {object} [change]  { add: kind } or { remove: index }.
 */
export async function saveModTab(item, tab, change={}) {
  const get = sel => tab.querySelector(sel);
  const type = get('[data-mod="type"]')?.value ?? "";
  if ( !type ) return item.update({ "flags.me5e.-=mod": null });
  const current = item.flags?.me5e?.mod ?? {};
  const typeChanged = current.type !== type;
  const mod = { ...foundry.utils.deepClone(current), type };
  if ( typeChanged ) {
    mod.placement = type === "weapon" ? "barrel" : "chest";
    mod.mechanics = type === "weapon" ? (mod.mechanics ?? []) : undefined;
    mod.weaponTypes = type === "weapon" ? [] : undefined;
    mod.availability = type === "armor" ? [] : null;
    mod.shields ??= { capacity: 0, regen: 0 };
    return item.update({ "flags.me5e.mod": mod });
  }
  mod.placement = get('[data-mod="placement"]')?.value ?? mod.placement;
  mod.toggle = !!get('[data-mod="toggle"]')?.checked;
  if ( type === "weapon" ) {
    mod.weaponTypes = [...tab.querySelectorAll('[data-mod-weapon-type]:checked')].map(e => e.dataset.modWeaponType);
    const rows = [...tab.querySelectorAll(".me5e-mod-row")].map(li => {
      const r = { kind: li.dataset.kind };
      for ( const el of li.querySelectorAll("[data-field]") ) r[el.dataset.field] = el.value;
      return r;
    });
    if ( Number.isInteger(change.remove) ) rows.splice(change.remove, 1);
    if ( change.add ) rows.push({ kind: change.add, value: change.add === "crit" ? 19 : 1, count: 1, die: "d6", type: "" });
    const { other } = parseMechanics(current.mechanics ?? []);
    mod.mechanics = [...buildMechanics(rows), ...other];
  } else {
    mod.availability = [...tab.querySelectorAll('[data-mod-armor-type]:checked')].map(e => e.dataset.modArmorType);
    mod.shields = {
      capacity: Math.max(Number(get('[data-mod="capacity"]')?.value) || 0, 0),
      regen: Math.max(Number(get('[data-mod="regen"]')?.value) || 0, 0)
    };
  }
  return item.update({ "flags.me5e.mod": mod }, { diff: false });
}

/**
 * Wire the Mod tab's controls (inputs have no `name`, so the sheet's own form submit ignores them).
 * @param {ItemSheet5e} app
 * @param {HTMLElement} root
 */
export function activateModTab(app, root) {
  const tab = root.querySelector(".me5e-mod-tab");
  if ( !tab || tab.dataset.wired ) return;
  tab.dataset.wired = "true";
  const item = app.document;
  tab.addEventListener("change", event => {
    if ( event.target.closest(".me5e-mod-add") ) return;
    event.stopPropagation();
    saveModTab(item, tab);
  });
  tab.addEventListener("click", event => {
    const btn = event.target.closest("[data-mod-action]");
    if ( !btn ) return;
    event.preventDefault();
    if ( btn.dataset.modAction === "remove" ) saveModTab(item, tab, { remove: Number(btn.dataset.index) });
    else if ( btn.dataset.modAction === "add" ) saveModTab(item, tab, { add: tab.querySelector(".me5e-mod-add select")?.value });
  });
}
