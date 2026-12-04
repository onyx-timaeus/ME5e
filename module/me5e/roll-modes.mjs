/**
 * Advantage / disadvantage badges on the actor sheet (ability checks, saving throws, skills, initiative).
 *
 * dnd5e applies roll modes from Active Effects (`…roll.mode`) but does not show them on the sheet. ME5e marks them:
 *  - green "A" / red "D": always applies (from an effect, an ME5e rule such as heavy armor, or a status).
 *  - same badge for situational ones, from a trait or feature that only applies sometimes ("on checks that rely on
 *    sight", "against being blinded"). Not applied automatically: choose advantage in the roll dialog.
 *  The tooltip lists the sources.
 */
import AdvantageModeField from "../data/fields/advantage-mode-field.mjs";

/** Escape text for an HTML attribute / tooltip. */
const esc = s => foundry.utils.escapeHTML?.(String(s)) ?? String(s);

/**
 * Sources of advantage / disadvantage for some roll-mode key paths.
 * @param {Actor5e} actor
 * @param {string[]} paths  e.g. ["abilities.dex.check.roll.mode", "skills.ste.roll.mode"]
 * @returns {{ adv: string[], dis: string[] }}
 */
function sources(actor, paths) {
  const adv = [];
  const dis = [];
  const keys = new Set(paths.map(p => `system.${p}`));
  for ( const effect of actor.appliedEffects ?? [] ) {
    for ( const c of effect.changes ?? [] ) {
      if ( !keys.has(c.key) ) continue;
      const v = Number(c.value);
      if ( v > 0 ) adv.push(effect.name);
      else if ( v < 0 ) dis.push(effect.name);
    }
  }
  // ME5e rules that set the mode directly (rules.mjs).
  const armor = actor.system.me5e?.armor;
  if ( armor?.stealthDisadvantage && paths.includes("skills.ste.roll.mode") ) dis.push(game.i18n.localize("ME5E.RollMode.Armor"));
  if ( (armor?.nonProficient >= 2) && paths.some(p => /^abilities\.(str|dex)\.(check|save)/.test(p)) ) {
    dis.push(game.i18n.localize("ME5E.RollMode.Armor"));
  }
  return { adv: [...new Set(adv)], dis: [...new Set(dis)] };
}

/**
 * Situational entries (flags.me5e.situational on the actor's items) matching some keys.
 * @param {Actor5e} actor
 * @param {string[]} keys  e.g. ["skills.prc", "checks"]
 * @returns {{ mode: number, note: string, name: string }[]}
 */
function situational(actor, keys) {
  const out = [];
  for ( const item of actor.items ) {
    for ( const s of item.flags?.me5e?.situational ?? [] ) {
      if ( keys.includes(s.key) ) out.push({ mode: s.mode, note: s.note, name: item.name });
    }
  }
  return out;
}

/**
 * Build the badge for one roll.
 * @param {Actor5e} actor
 * @param {string[]} paths  Roll-mode key paths dnd5e combines for this roll.
 * @param {string[]} sitKeys  Situational keys.
 * @returns {HTMLElement|null}
 */
function badge(actor, paths, sitKeys) {
  const { advantage, disadvantage } = AdvantageModeField.combineFields(actor.system, paths);
  const src = sources(actor, paths);
  const sit = situational(actor, sitKeys);
  const L = k => game.i18n.localize(k);
  const lines = [];
  if ( src.adv.length ) lines.push(`<strong>${L("ME5E.RollMode.Advantage")}</strong>: ${src.adv.map(esc).join(", ")}`);
  if ( src.dis.length ) lines.push(`<strong>${L("ME5E.RollMode.Disadvantage")}</strong>: ${src.dis.map(esc).join(", ")}`);
  // Situational: "Advantage: Keen Eyesight – Checks that rely on sight"
  const condition = n => { const t = String(n ?? "").trim().replace(/^on\s+/i, ""); return t ? t[0].toUpperCase() + t.slice(1) : ""; };
  for ( const x of sit ) {
    const c = condition(x.note);
    lines.push(`<strong>${L(x.mode > 0 ? "ME5E.RollMode.Advantage" : "ME5E.RollMode.Disadvantage")}</strong>: ${esc(x.name)}${c ? ` – ${esc(c)}` : ""}`);
  }
  let cls;
  let label;
  if ( advantage && disadvantage ) { cls = "both"; label = "A/D"; }
  else if ( advantage ) { cls = "adv"; label = "A"; }
  else if ( disadvantage ) { cls = "dis"; label = "D"; }
  else if ( sit.length ) {
    const modes = new Set(sit.map(s => s.mode));
    cls = `sit ${modes.has(1) ? "adv" : "dis"}`;
    label = modes.size > 1 ? "A/D" : (modes.has(1) ? "A" : "D");
  } else return null;
  const el = document.createElement("span");
  el.className = `me5e-rollmode ${cls}`;
  el.textContent = label;
  el.dataset.tooltip = [...new Set(lines)].join("<br>");
  el.dataset.tooltipDirection = "UP";
  el.setAttribute("aria-label", [...new Set(lines)].join("; ").replace(/<[^>]+>/g, ""));
  return el;
}

/**
 * Add the badges to a character or NPC sheet.
 * @param {Actor5e} actor
 * @param {HTMLElement} root
 */
export function decorateRollModes(actor, root) {
  if ( !["character", "npc"].includes(actor.type) ) return;
  root.querySelectorAll(".me5e-rollmode").forEach(e => e.remove());
  const skills = actor.system.skills ?? {};
  // Situational entries that name no ability ("against being blinded" applies to whichever save you roll) go next to
  // the "Saving Throws" / "Skills" heading instead of every row, where the sheet has one.
  const saveHead = root.querySelector(".saves h3");
  const skillHead = root.querySelector(".skills h3");
  const allSaves = saveHead ? [] : ["saves"];
  const allChecks = skillHead ? [] : ["checks"];
  for ( const [head, key] of [[saveHead, "saves"], [skillHead, "checks"]] ) {
    const b = head && badge(actor, [], [key]);
    if ( b ) { b.classList.add("inline"); head.append(b); }
  }
  // Ability checks (ability score blocks, character and NPC)
  for ( const el of root.querySelectorAll(".ability-score[data-ability]") ) {
    const a = el.dataset.ability;
    const b = badge(actor, [`abilities.${a}.check.roll.mode`], [...allChecks, `abilities.${a}.check`]);
    if ( b ) { b.classList.add("corner"); el.append(b); }
    // NPC save tab under the score
    const tab = el.querySelector(".save-tab");
    const s = tab && badge(actor, [`abilities.${a}.save.roll.mode`], [...allSaves, `abilities.${a}.save`]);
    if ( s ) { s.classList.add("inline"); tab.append(s); }
  }
  // Saving throws (character sheet list)
  for ( const li of root.querySelectorAll(".saves li[data-ability]") ) {
    const a = li.dataset.ability;
    const b = badge(actor, [`abilities.${a}.save.roll.mode`], [...allSaves, `abilities.${a}.save`]);
    if ( b ) li.querySelector(".name.saving-throw.full, .name")?.after(b);
  }
  // Skills
  for ( const li of root.querySelectorAll(".skills li[data-key]") ) {
    const k = li.dataset.key;
    const ability = skills[k]?.ability;
    if ( !ability ) continue;
    const b = badge(actor, [`abilities.${ability}.check.roll.mode`, `skills.${k}.roll.mode`], [...allChecks, `skills.${k}`]);
    if ( b ) li.querySelector(".name")?.after(b);
  }
  // Initiative
  const init = root.querySelector('[data-type="initiative"]');
  if ( init ) {
    const b = badge(actor, ["abilities.dex.check.roll.mode", "attributes.init.roll.mode"], ["init"]);
    if ( b ) { b.classList.add("corner"); init.append(b); }
  }
}
