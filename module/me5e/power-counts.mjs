/**
 * Power counts per class (Powers tab): how many powers a character may know / prepare and how many it has.
 *
 * Player's Manual:
 * - Adept, Vanguard, Sentinel know a number of cantrips and powers (class table columns "cantrips" and
 *   "powers known"). Learning an advancement instead of a new power uses one of those picks.
 * - Engineer and Musician prepare (modifier + class level) powers, Infiltrator, Tracker and Explorer
 *   (modifier + half the class level), minimum 1. An advanced power costs 2 prepared powers.
 * - Soldier and Infiltrator know a number of combat powers (column "combat powers"); an advancement uses one pick.
 * Powers that are always prepared or granted by features (innate / at will, outside combat powers) don't count.
 */
import { activeAdvancements } from "./advancements.mjs";

const PREPARERS = { engineer: "full", musician: "full", infiltrator: "half", tracker: "half", explorer: "half" };
const FREE_METHODS = new Set(["innate", "atwill", "always"]);

/** Class identifier a power belongs to. */
function powerClass(actor, item, casterIds) {
  const id = item.system.classIdentifier || item.system.sourceClass || "";
  if ( id ) return id;
  const listed = (item.flags?.me5e?.classes ?? []).filter(c => casterIds.includes(c));
  if ( listed.length === 1 ) return listed[0];
  return casterIds.length === 1 ? casterIds[0] : "";
}

/**
 * Power budget of an actor, per class.
 * @param {Actor5e} actor
 * @returns {object[]}  [{ id, name, rows: [{ key, label, used, max, advanced }] }]
 */
export function powerBudget(actor) {
  const classes = actor.items.filter(i => i.type === "class");
  const scale = actor.system.scale ?? {};
  const budgets = [];
  const casterIds = classes.map(c => c.identifier);
  const powers = actor.items.filter(i => i.type === "spell");
  for ( const cls of classes ) {
    const id = cls.identifier;
    const s = scale[id] ?? {};
    const mine = powers.filter(p => powerClass(actor, p, casterIds) === id);
    const rows = [];
    const counts = (list, cost) => list.reduce((t, p) => t + cost(p), 0);
    const known = p => !FREE_METHODS.has(p.system.method) && (p.system.prepared !== 2);
    if ( s["powers-known"] || s.cantrips ) {
      const notCombat = mine.filter(p => (p.system.school !== "cbt") && known(p));
      const cantrips = notCombat.filter(p => p.system.level === 0);
      const leveled = notCombat.filter(p => p.system.level > 0);
      const cost = p => 1 + activeAdvancements(p).length;
      if ( s.cantrips ) rows.push({ key: "cantrips", label: "ME5E.PowerCount.Cantrips", max: Number(s.cantrips.value ?? 0),
        used: counts(cantrips, cost), advanced: cantrips.filter(p => activeAdvancements(p).length).length });
      if ( s["powers-known"] ) rows.push({ key: "known", label: "ME5E.PowerCount.Known", max: Number(s["powers-known"].value ?? 0),
        used: counts(leveled, cost), advanced: leveled.filter(p => activeAdvancements(p).length).length });
    }
    if ( PREPARERS[id] ) {
      const ability = cls.system.spellcasting?.ability || "int";
      const mod = actor.system.abilities?.[ability]?.mod ?? 0;
      const lvl = cls.system.levels ?? 0;
      const max = Math.max(1, mod + (PREPARERS[id] === "full" ? lvl : Math.floor(lvl / 2)));
      const prepared = mine.filter(p => (p.system.level > 0) && (p.system.school !== "cbt") && (p.system.prepared === 1));
      rows.push({ key: "prepared", label: "ME5E.PowerCount.Prepared", max,
        used: counts(prepared, p => 1 + (activeAdvancements(p).length ? 1 : 0)),
        advanced: prepared.filter(p => activeAdvancements(p).length).length });
    }
    if ( s["combat-powers"] ) {
      const combat = mine.filter(p => (p.system.school === "cbt") && (p.system.prepared !== 2));
      rows.push({ key: "combat", label: "ME5E.PowerCount.Combat", max: Number(s["combat-powers"].value ?? 0),
        used: counts(combat, p => 1 + activeAdvancements(p).length),
        advanced: combat.filter(p => activeAdvancements(p).length).length });
    }
    if ( rows.length ) budgets.push({ id, name: cls.name, rows });
  }
  return budgets;
}

/**
 * Show the power counts inside each class's powercasting card (Powers tab), as extra columns after Power DC.
 * Prepared casters get their count in the card's own "Prepared" column; known casters lose that column, because
 * dnd5e's preparation count does not apply to them.
 * @param {Actor5e} actor
 * @param {HTMLElement} root
 */
export function decoratePowerCounts(actor, root) {
  const tab = root.querySelector('.tab[data-tab="spells"]');
  if ( !tab || (actor.type !== "character") ) return;
  tab.querySelectorAll(".me5e-power-counts, .me5e-count").forEach(e => e.remove());
  const budgets = powerBudget(actor);
  if ( !budgets.length ) return;
  const cards = [...tab.querySelectorAll("section.top .spellcasting.card")];
  const L = k => game.i18n.localize(k);
  const cell = r => {
    const state = r.used > r.max ? "over" : (r.used === r.max ? "full" : "open");
    const div = document.createElement("div");
    div.className = `me5e-count ${r.key} ${state}`;
    div.dataset.tooltip = game.i18n.format("ME5E.PowerCount.Tooltip", { advanced: r.advanced });
    div.innerHTML = `<span class="label">${L(r.label)}</span><span class="value"><span class="count">${r.used}</span>`
      + `<span class="separator">&sol;</span><span class="max">${r.max}</span></span>`;
    return div;
  };
  const loose = [];
  for ( const b of budgets ) {
    const card = cards.find(c => c.dataset.class === b.id) ?? ((cards.length === 1) && (budgets.length === 1) ? cards[0] : null);
    const info = card?.querySelector(".info");
    if ( !info ) { loose.push(b); continue; }
    card.classList.add("me5e-counted");
    info.querySelector(".prepared")?.remove();
    const cells = b.rows.map(cell);
    cells[0]?.classList.add("first");
    info.append(...cells);
  }
  // Fallback for a class without its own card: a line under the cards
  if ( !loose.length ) return;
  const box = document.createElement("div");
  box.className = "me5e-power-counts";
  for ( const b of loose ) {
    const line = document.createElement("div");
    line.className = "me5e-power-count-class";
    line.append(...b.rows.map(cell));
    box.append(line);
  }
  const top = tab.querySelector("section.top");
  if ( top ) top.after(box);
  else tab.prepend(box);
}
