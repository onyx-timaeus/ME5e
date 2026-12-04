/**
 * Power advancements (Player's Manual › Advancing Powers): instead of learning a new power, a character can learn one
 * advancement of a power they know. Each power carries its two advancements (`flags.me5e.advancements`, from n7);
 * the chosen one is `flags.me5e.advancement` ("" none, an advancement id, or "both" for Tactical Advantage).
 *
 * Effects at roll time: n7 advancement mechanics list damage changes per damage part (die size, die count, type)
 * and extra damage parts; they are applied to the power's damage rolls. Everything else (range, DC, conditions,
 * notes) is shown as text on the damage card.
 */

/**
 * @param {Item5e} item
 * @returns {object[]}  The power's advancements.
 */
export function advancementsOf(item) {
  return item?.flags?.me5e?.advancements ?? [];
}

/**
 * @param {Item5e} item
 * @returns {object[]}  Chosen advancements.
 */
export function activeAdvancements(item) {
  const all = advancementsOf(item);
  const chosen = item?.flags?.me5e?.advancement ?? "";
  if ( !chosen ) return [];
  if ( chosen === "both" ) return all;
  return all.filter(a => a.id === chosen);
}

/**
 * Apply the chosen advancements to a power's damage rolls.
 * @param {Item5e} item
 * @param {Activity} activity
 * @param {object[]} rolls     Damage roll configurations (one per damage part).
 * @param {object} [message]   Message configuration (its flavor gets the advancement names).
 */
export function applyAdvancementDamage(item, activity, rolls, message) {
  const active = activeAdvancements(item);
  if ( !active.length || !rolls.length ) return;
  const parts = activity?.damage?.parts ?? [];
  for ( const adv of active ) {
    for ( const [i, change] of (adv.mechanics?.[0]?.damage ?? []).entries() ) {
      if ( !change || !Object.keys(change).length ) continue;
      const roll = rolls[i];
      if ( roll ) {
        let formula = roll.parts[0] ?? "";
        if ( change.dieCount && parts[i]?.number ) {
          const delta = change.dieCount - parts[i].number;
          if ( delta ) formula = formula.replace(/(\d+)d(\d+)/, (m, n, f) => `${Math.max(Number(n) + delta, 1)}d${f}`);
        }
        if ( change.dieType ) formula = formula.replace(/(\d*)d(\d+)/, `$1d${change.dieType}`);
        roll.parts[0] = formula;
        if ( change.type && (change.type in CONFIG.DND5E.damageTypes) ) {
          roll.options ??= {};
          roll.options.type = change.type;
          roll.options.types = [change.type];
        }
      } else if ( change.dieType || change.value ) {
        const base = rolls[0];
        const type = (change.type in CONFIG.DND5E.damageTypes) ? change.type : base.options?.type;
        rolls.push({ data: base.data, parts: [change.dieType ? `${change.dieCount ?? 1}d${change.dieType}` : String(change.value)],
          options: { type, types: [type], properties: [...(base.options?.properties ?? [])] } });
      }
    }
  }
  const changes = advancementChanges(item);
  if ( changes.dieType ) {
    for ( const r of rolls ) r.parts[0] = (r.parts[0] ?? "").replace(/(\d*)d(\d+)/, `$1d${changes.dieType}`);
  }
  if ( message?.data ) {
    const names = active.map(a => a.name).join(", ");
    const notes = changes.notes ? resolveNotes(changes.notes, item) : "";
    message.data.flavor = [message.data.flavor, game.i18n.format("ME5E.Advancement.Flavor", { names }), notes]
      .filter(Boolean).join(" — ");
  }
}

/** n7 note placeholders ({{ 8 + profBonus }}) with the caster's numbers. */
function resolveNotes(text, item) {
  const prof = item.actor?.system.attributes?.prof ?? 2;
  return String(text).replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, expr) => {
    const formula = expr.replace(/profBonus/g, String(prof));
    try { return String(Roll.safeEval(formula)); } catch(err) { return m; }
  });
}

/**
 * Combined structured changes of the chosen advancements (later ones win; conditions and notes add up).
 * @param {Item5e} item
 * @returns {object}
 */
export function advancementChanges(item) {
  const out = {};
  for ( const a of activeAdvancements(item) ) {
    const c = a.changes ?? {};
    for ( const [k, v] of Object.entries(c) ) {
      if ( (v === null) || (v === undefined) || (v === "") ) continue;
      if ( k === "conditions" ) out.conditions = [...new Set([...(out.conditions ?? []), ...v])];
      else if ( k === "notes" ) out.notes = [out.notes, v].filter(Boolean).join("; ");
      else out[k] = v;
    }
  }
  return out;
}

/** Element a power primes (advancement first, then the power's own). */
export function primesOf(item) {
  return advancementChanges(item).primes ?? item?.getFlag?.("me5e", "primes") ?? null;
}

/* -------------------------------------------- */
/*  Data overlay                                */
/* -------------------------------------------- */

/**
 * Apply the learned advancement to the power's prepared data, so the sheet, chat card and template placement show
 * the advanced power: range, area (type / size / chosen shape), duration, concentration, bypasses, primes, uses
 * and the chosen casting time. Save ability changes are applied to the save activities after they are prepared.
 */
export function registerAdvancementOverlay() {
  const Model = CONFIG.Item.dataModels.spell;
  if ( !Model || Model.prototype.__me5eAdvancements ) return;
  Model.prototype.__me5eAdvancements = true;
  const derived = Model.prototype.prepareDerivedData;
  Model.prototype.prepareDerivedData = function(...args) {
    const result = derived.apply(this, args);
    try { overlayDerived(this); } catch(err) { console.error("ME5e | advancement overlay failed", err); }
    return result;
  };
  const final = Model.prototype.prepareFinalData;
  Model.prototype.prepareFinalData = function(...args) {
    const result = final.apply(this, args);
    try { overlayFinal(this); } catch(err) { console.error("ME5e | advancement overlay failed", err); }
    return result;
  };
}

function overlayDerived(system) {
  const item = system.parent;
  if ( !activeAdvancements(item).length ) return;
  const c = advancementChanges(item);
  const opts = item.flags?.me5e?.advancementOptions ?? {};
  if ( Number.isFinite(c.range) && system.range ) {
    system.range.value = c.range;
    system.range.units = "m";
  }
  const template = system.target?.template;
  if ( template ) {
    const baseType = template.type;
    let type = c.area?.type || baseType;
    let size = Number.isFinite(c.area?.size) ? c.area.size : Number(template.size) || null;
    if ( opts.shape && (c.shapes ?? []).includes(opts.shape) ) {
      // A sphere turned into a line is twice as long as the radius (Shaped Lift).
      if ( (opts.shape === "line") && (type === "sphere") && size ) size *= 2;
      type = opts.shape;
    }
    if ( type ) template.type = type;
    if ( size ) template.size = String(size);
    if ( type && !template.units ) template.units = "m";
  }
  if ( c.duration && system.duration ) {
    if ( (c.duration.value !== null) && (c.duration.value !== undefined) ) system.duration.value = String(c.duration.value);
    if ( c.duration.units ) system.duration.units = c.duration.units;
  }
  const props = system.properties;
  if ( props ) {
    if ( c.concentration === true ) props.add("concentration");
    if ( c.concentration === false ) props.delete("concentration");
    if ( c.bypassShields ) props.add("bypassShields");
    if ( c.bypassBarrier ) props.add("bypassBarrier");
    if ( c.primes ) props.add("primes");
  }
  if ( Number.isFinite(c.uses) && system.uses ) system.uses.max = String(c.uses);
  if ( c.activation?.type && (opts.activation === "alt") && system.activation ) {
    system.activation.type = c.activation.type;
    system.activation.condition = c.activation.condition ?? "";
  }
}

function overlayFinal(system) {
  const item = system.parent;
  if ( !activeAdvancements(item).length ) return;
  const c = advancementChanges(item);
  if ( c.save && (c.save in CONFIG.DND5E.abilities) ) {
    for ( const activity of system.activities ?? [] ) {
      if ( activity.type === "save" ) activity.save.ability = new Set([c.save]);
    }
  }
}

/* -------------------------------------------- */
/*  Conditions as effects                       */
/* -------------------------------------------- */

/**
 * Keep the advancement's conditions (and primes) as status effects on the power that its main activity applies,
 * so they are visible and editable in the Effects tab and appear on the chat card.
 * @param {Item5e} item
 */
export async function syncAdvancementEffects(item) {
  if ( item?.type !== "spell" ) return;
  const c = advancementChanges(item);
  // Conditions the power already applies through its own effects are not added again.
  const own = new Set(item.effects.filter(e => !e.flags?.me5e?.advancementEffect).flatMap(e => [...e.statuses]));
  const wanted = [...(c.conditions ?? [])].filter(st => !own.has(st));
  if ( c.primes && !own.has(`primed${c.primes.capitalize()}`) ) wanted.push(`primed${c.primes.capitalize()}`);
  const existing = item.effects.filter(e => e.flags?.me5e?.advancementEffect);
  const remove = existing.filter(e => !wanted.includes(e.flags.me5e.advancementEffect)).map(e => e.id);
  if ( remove.length ) await item.deleteEmbeddedDocuments("ActiveEffect", remove);
  const have = new Set(existing.map(e => e.flags.me5e.advancementEffect));
  const create = wanted.filter(w => !have.has(w)).map(status => {
    const cfg = CONFIG.statusEffects.find(s => s.id === status);
    return {
      name: `${item.name}: ${game.i18n.localize(cfg?.name ?? status)}`, img: cfg?.img ?? item.img, statuses: [status],
      transfer: false, "flags.me5e.advancementEffect": status
    };
  });
  if ( create.length ) await item.createEmbeddedDocuments("ActiveEffect", create);
  const ids = item.effects.filter(e => e.flags?.me5e?.advancementEffect).map(e => e.id);
  const main = item.system.activities?.find(a => ["save", "attack", "damage", "utility", "heal"].includes(a.type));
  if ( !main ) return;
  const keep = (main._source?.effects ?? main.effects ?? []).map(e => e._id ?? e.id)
    .filter(id => !item.effects.get(id)?.flags?.me5e?.advancementEffect || ids.includes(id));
  const next = [...new Set([...keep, ...ids])].filter(id => item.effects.has(id));
  const current = (main._source?.effects ?? []).map(e => e._id);
  if ( (next.length !== current.length) || next.some(id => !current.includes(id)) ) {
    await item.update({ [`system.activities.${main.id}.effects`]: next.map(_id => ({ _id })) });
  }
}

/**
 * How many power slots a power's advancements use (one per advancement; tech preparers pay 2 per advanced power).
 * @param {Item5e} item
 * @returns {number}
 */
export function advancementCost(item) {
  return activeAdvancements(item).length;
}

/* -------------------------------------------- */
/*  UI                                          */
/* -------------------------------------------- */

/**
 * Ask which advancement a power uses.
 * @param {Item5e} item
 */
export async function chooseAdvancement(item) {
  const all = advancementsOf(item);
  if ( !all.length ) return;
  const chosen = item.flags.me5e?.advancement ?? "";
  const esc = foundry.utils.escapeHTML ?? (s => s);
  const option = (value, title, text) => `
    <label class="me5e-adv-option">
      <input type="radio" name="advancement" value="${value}" ${chosen === value ? "checked" : ""}>
      <span><strong>${esc(title)}</strong>${text ? `<br><span class="hint">${esc(text)}</span>` : ""}</span>
    </label>`;
  const content = `<div class="me5e-adv-choice">
    <p class="hint">${game.i18n.localize("ME5E.Advancement.Hint")}</p>
    ${option("", game.i18n.localize("ME5E.Advancement.None"), "")}
    ${all.map(a => option(a.id, a.name, a.text)).join("")}
    ${all.length > 1 ? option("both", game.i18n.localize("ME5E.Advancement.Both"), game.i18n.localize("ME5E.Advancement.BothHint")) : ""}
  </div>`;
  // Options of advancements that offer a choice: area shape and alternative casting time.
  const opts = item.flags.me5e?.advancementOptions ?? {};
  const shapes = [...new Set(all.flatMap(a => a.changes?.shapes ?? []))];
  const alts = all.filter(a => a.changes?.activation?.type);
  const L = k => game.i18n.localize(k);
  const shapeSel = shapes.length ? `<div class="form-group"><label>${L("ME5E.Advancement.Shape")}</label><div class="form-fields">
    <select name="shape"><option value="">${L("ME5E.Advancement.ShapeDefault")}</option>${shapes.map(sh =>
      `<option value="${sh}" ${opts.shape === sh ? "selected" : ""}>${game.i18n.localize(CONFIG.DND5E.areaTargetTypes[sh]?.label ?? sh)}</option>`).join("")}</select></div></div>` : "";
  const altSel = alts.length ? `<div class="form-group"><label>${L("ME5E.Advancement.CastAs")}</label><div class="form-fields">
    <select name="activation"><option value="">${L("ME5E.Advancement.CastNormal")}</option><option value="alt" ${opts.activation === "alt" ? "selected" : ""}>${
      alts.map(a => `${esc(a.name)}: ${game.i18n.localize(CONFIG.DND5E.activityActivationTypes[a.changes.activation.type]?.label ?? a.changes.activation.type)}`).join(" / ")}</option></select></div></div>` : "";
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${game.i18n.localize("ME5E.Advancement.Title")}: ${item.name}`, icon: "fa-solid fa-angles-up" },
    position: { width: 480 },
    content: content + shapeSel + altSel,
    ok: { label: game.i18n.localize("Save"), callback: (event, button) => ({
      advancement: button.form.elements.advancement.value,
      shape: button.form.elements.shape?.value ?? "", activation: button.form.elements.activation?.value ?? ""
    }) },
    rejectClose: false
  });
  if ( !result ) return;
  await item.update({ "flags.me5e.advancement": result.advancement,
    "flags.me5e.advancementOptions": { shape: result.shape, activation: result.activation } });
  await syncAdvancementEffects(item);
}

/** Power type of a power (school) → CSS key and label. */
const POWER_TYPE = { bio: "biotic", tec: "tech", cbt: "combat" };

/**
 * Power rows on an actor sheet: icon frame in the power type colour (biotic / tech / combat), an arrow badge on the
 * icon when an advancement is learned, and a tag line under the name: type, advancement (click to choose), class.
 * @param {Actor5e} actor
 * @param {HTMLElement} root
 */
export function decoratePowerRows(actor, root) {
  for ( const li of root.querySelectorAll('.tab[data-tab="spells"] li[data-item-id]') ) {
    const item = actor.items.get(li.dataset.itemId);
    if ( (item?.type !== "spell") || li.dataset.me5ePower ) continue;
    li.dataset.me5ePower = "true";
    const type = POWER_TYPE[item.system.school];
    if ( type ) li.classList.add("me5e-power", `me5e-power-${type}`);
    const all = advancementsOf(item);
    const active = activeAdvancements(item);

    // Icon: frame + advancement badge. A chosen advancement shows a filled arrow; powers that have advancements but none
    // chosen show a faint arrow on hover. Clicking the arrow opens the choice dialog.
    const img = li.querySelector(".item-name .item-image");
    if ( img && !img.parentElement.classList.contains("me5e-power-icon") ) {
      const wrap = document.createElement("span");
      wrap.className = "me5e-power-icon";
      img.replaceWith(wrap);
      wrap.append(img);
      if ( all.length ) {
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = `me5e-adv-corner unbutton ${active.length ? "active" : "empty"}`;
        badge.innerHTML = '<i class="fa-solid fa-angles-up" inert></i>';
        badge.dataset.tooltip = game.i18n.localize(active.length ? "ME5E.Advancement.Change" : "ME5E.Advancement.Choose");
        badge.setAttribute("aria-label", badge.dataset.tooltip);
        if ( actor.isOwner ) badge.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          chooseAdvancement(item);
        });
        else badge.disabled = true;
        wrap.append(badge);
      }
    }

    // Under the name: only the power type as text (no class, no advancement name; those are in the hover tooltip)
    const name = li.querySelector(".item-name .name");
    if ( !name ) continue;
    let sub = name.querySelector(".subtitle");
    if ( !sub ) {
      sub = document.createElement("span");
      sub.className = "subtitle";
      name.append(sub);
    }
    sub.classList.add("me5e-power-type");
    sub.textContent = type ? game.i18n.localize(CONFIG.DND5E.spellSchools[item.system.school]?.label ?? type) : "";
  }
}

/**
 * Advancement section for the power hover tooltip: which advancements are chosen and what they do.
 * @param {Item5e} item
 * @returns {string}  HTML, empty when the power has no advancements.
 */
export function advancementTooltip(item) {
  const all = advancementsOf(item);
  if ( !all.length ) return "";
  const esc = s => foundry.utils.escapeHTML?.(s) ?? s;
  const active = activeAdvancements(item);
  const type = POWER_TYPE[item.system.school] ?? "";
  const rows = active.map(a => `<li><strong><i class="fa-solid fa-angles-up" inert></i> ${esc(a.name)}</strong>
    ${a.text ? `<span class="text">${esc(a.text)}</span>` : ""}</li>`).join("");
  return `<section class="me5e-tooltip-adv me5e-power-${type}"><h4>${game.i18n.localize("ME5E.Advancement.Chosen")}</h4>
    ${rows ? `<ul class="unlist">${rows}</ul>` : `<p class="empty">${game.i18n.localize("ME5E.Advancement.NoneChosen")}</p>`}</section>`;
}

/** Wrap the spell data model's rich tooltip so it lists the chosen advancements above the description. */
export function registerAdvancementTooltip() {
  const cls = CONFIG.Item.dataModels.spell;
  if ( !cls || cls.prototype.__me5eAdvTooltip ) return;
  const original = cls.prototype.richTooltip;
  cls.prototype.richTooltip = async function(...args) {
    const result = await original.apply(this, args);
    const html = advancementTooltip(this.parent);
    if ( !html ) return result;
    if ( result.content.includes('<section class="description">') ) {
      result.content = result.content.replace('<section class="description">', `${html}<section class="description">`);
    } else result.content += html;
    return result;
  };
  cls.prototype.__me5eAdvTooltip = true;
}

/* -------------------------------------------- */
/*  Item sheet tab                              */
/* -------------------------------------------- */

/**
 * @param {Item5e} item
 * @returns {boolean}  Whether the power gets the Advancement tab.
 */
export function hasAdvancementTab(item) {
  return item?.type === "spell";
}

const DICE = [4, 6, 8, 10, 12];
const SHAPES = ["sphere", "cone", "cube", "cylinder", "line", "square", "radius"];
const PRIMES = ["cold", "fire", "force", "lightning", "necrotic", "radiant"];

/** Select options helper: [{ value, label, selected }] with a leading "unchanged" entry. */
function opts(entries, current, blank="ME5E.Advancement.Unchanged") {
  return [{ value: "", label: game.i18n.localize(blank), selected: !current },
    ...entries.map(([value, label]) => ({ value, label: game.i18n.localize(label), selected: String(current) === String(value) }))];
}

/** View model of an advancement's structured changes for the tab. */
function changesView(c) {
  const area = Object.entries(CONFIG.DND5E.areaTargetTypes).map(([k, v]) => [k, v.label]);
  const units = Object.entries({ inst: "DND5E.TimeInst", round: "DND5E.TimeRound", minute: "DND5E.TimeMinute",
    hour: "DND5E.TimeHour", day: "DND5E.TimeDay" });
  return {
    range: c.range ?? "", areaSize: c.area?.size ?? "",
    areaType: opts(area, c.area?.type),
    shapes: SHAPES.filter(k => k in CONFIG.DND5E.areaTargetTypes)
      .map(k => ({ value: k, label: game.i18n.localize(CONFIG.DND5E.areaTargetTypes[k].label), checked: (c.shapes ?? []).includes(k) })),
    durationValue: c.duration?.value ?? "", durationUnits: opts(units, c.duration?.units),
    save: opts(Object.entries(CONFIG.DND5E.abilities).map(([k, v]) => [k, v.label]), c.save),
    concentration: opts([["true", "ME5E.Advancement.Yes"], ["false", "ME5E.Advancement.No"]],
      (c.concentration === undefined) ? "" : String(c.concentration)),
    conditions: (c.conditions ?? []).join(", "),
    primes: opts(PRIMES.map(p => [p, CONFIG.DND5E.damageTypes[p]?.label ?? p]), c.primes),
    bypassShields: !!c.bypassShields, bypassBarrier: !!c.bypassBarrier, uses: c.uses ?? "",
    activation: opts(Object.entries(CONFIG.DND5E.activityActivationTypes).map(([k, v]) => [k, v.label]), c.activation?.type, "ME5E.Advancement.NoAlt"),
    activationCondition: c.activation?.condition ?? "",
    dieType: opts(DICE.map(d => [d, `d${d}`]), c.dieType),
    notes: c.notes ?? ""
  };
}

/** Read an advancement's changes block back into data. */
function readChanges(block) {
  const v = sel => block.querySelector(`[data-chg="${sel}"]`);
  const num = sel => { const x = v(sel)?.value; return (x === "" || x === undefined) ? null : Number(x); };
  const str = sel => v(sel)?.value || "";
  const c = {};
  if ( num("range") !== null ) c.range = num("range");
  if ( str("areaType") || (num("areaSize") !== null) ) c.area = { type: str("areaType"), size: num("areaSize") };
  const shapes = [...block.querySelectorAll("[data-chg-shape]:checked")].map(e => e.dataset.chgShape);
  if ( shapes.length ) c.shapes = shapes;
  if ( (num("durationValue") !== null) || str("durationUnits") ) c.duration = { value: num("durationValue"), units: str("durationUnits") };
  if ( str("save") ) c.save = str("save");
  if ( str("concentration") ) c.concentration = str("concentration") === "true";
  const conditions = str("conditions").split(/[,;]/).map(x => x.trim()).filter(Boolean);
  if ( conditions.length ) c.conditions = conditions;
  if ( str("primes") ) c.primes = str("primes");
  if ( v("bypassShields")?.checked ) c.bypassShields = true;
  if ( v("bypassBarrier")?.checked ) c.bypassBarrier = true;
  if ( num("uses") !== null ) c.uses = num("uses");
  if ( str("activation") ) c.activation = { type: str("activation"), condition: str("activationCondition") };
  if ( num("dieType") ) c.dieType = num("dieType");
  if ( str("notes") ) c.notes = str("notes");
  return c;
}

/**
 * Rendering context of a power's Advancement tab.
 * @param {Item5e} item
 * @param {boolean} editable
 * @returns {object}
 */
export function advancementTabContext(item, editable) {
  const chosen = item.flags?.me5e?.advancement ?? "";
  const damageTypes = Object.entries(CONFIG.DND5E.damageTypes).map(([value, d]) => ({ value, label: d.label }));
  const all = advancementsOf(item);
  return {
    editable,
    options: [{ value: "", label: game.i18n.localize("ME5E.Advancement.None"), checked: !chosen },
      ...all.map(a => ({ value: a.id, label: a.name, checked: chosen === a.id })),
      ...(all.length > 1 ? [{ value: "both", label: game.i18n.localize("ME5E.Advancement.Both"), checked: chosen === "both" }] : [])],
    advancements: all.map((a, index) => ({
      index, id: a.id, name: a.name, text: a.text, changes: changesView(a.changes ?? {}),
      damage: (a.mechanics?.[0]?.damage ?? []).map((d, part) => ({
        part, partNo: part + 1, count: d?.dieCount ?? "", dieType: d?.dieType ?? "", type: d?.type ?? "",
        dice: [{ value: "", label: "—", selected: !d?.dieType }, ...DICE.map(f => ({ value: f, label: `d${f}`, selected: d?.dieType === f }))],
        types: [{ value: "", label: "—", selected: !d?.type }, ...damageTypes.map(t => ({ ...t, selected: t.value === d?.type }))]
      }))
    }))
  };
}

/**
 * Read the Advancement tab and save.
 * @param {Item5e} item
 * @param {HTMLElement} tab
 * @param {object} [change]  { addDamage: advIndex } | { removeDamage: [advIndex, part] } | { addAdvancement: true }
 *                           | { removeAdvancement: advIndex }
 */
async function saveAdvancementTab(item, tab, change={}) {
  const all = foundry.utils.deepClone(advancementsOf(item));
  for ( const block of tab.querySelectorAll(".me5e-adv-block") ) {
    const a = all[Number(block.dataset.index)];
    if ( !a ) continue;
    a.name = block.querySelector('[data-adv="name"]')?.value ?? a.name;
    a.text = block.querySelector('[data-adv="text"]')?.value ?? a.text;
    const damage = [...block.querySelectorAll(".me5e-adv-damage")].map(row => {
      const d = {};
      const count = Number(row.querySelector('[data-adv="count"]')?.value);
      const die = Number(row.querySelector('[data-adv="die"]')?.value);
      const type = row.querySelector('[data-adv="type"]')?.value;
      if ( count ) d.dieCount = count;
      if ( die ) d.dieType = die;
      if ( type ) d.type = type;
      return d;
    });
    a.mechanics = foundry.utils.deepClone(a.mechanics ?? []);
    a.mechanics[0] = { ...(a.mechanics[0] ?? {}), damage };
    if ( block.querySelector(".me5e-adv-changes") ) a.changes = readChanges(block);
  }
  if ( Number.isInteger(change.addDamage) ) {
    const a = all[change.addDamage];
    a.mechanics ??= [{}];
    a.mechanics[0] ??= {};
    (a.mechanics[0].damage ??= []).push({});
  }
  if ( change.removeDamage ) {
    const [ai, part] = change.removeDamage;
    all[ai]?.mechanics?.[0]?.damage?.splice(part, 1);
  }
  if ( change.addAdvancement ) {
    all.push({ id: foundry.utils.randomID(8), name: game.i18n.localize("ME5E.Advancement.New"), text: "", mechanics: [{ damage: [] }] });
  }
  let chosen = tab.querySelector('[name="me5e-adv-choice"]:checked')?.value ?? "";
  if ( Number.isInteger(change.removeAdvancement) ) {
    const [removed] = all.splice(change.removeAdvancement, 1);
    if ( (removed?.id === chosen) || (chosen === "both") ) chosen = "";
  }
  await item.update({ "flags.me5e.advancements": all, "flags.me5e.advancement": chosen });
  await syncAdvancementEffects(item);
}

/**
 * Wire a power's Advancement tab.
 * @param {ItemSheet5e} app
 * @param {HTMLElement} root
 */
export function activateAdvancementTab(app, root) {
  const tab = root.querySelector(".me5e-adv-tab");
  if ( !tab || tab.dataset.wired ) return;
  tab.dataset.wired = "true";
  const item = app.document;
  tab.addEventListener("change", event => {
    event.stopPropagation();
    saveAdvancementTab(item, tab);
  });
  tab.addEventListener("click", event => {
    const btn = event.target.closest("[data-adv-action]");
    if ( !btn ) return;
    event.preventDefault();
    const ai = Number(btn.dataset.index);
    switch ( btn.dataset.advAction ) {
      case "add-damage": return saveAdvancementTab(item, tab, { addDamage: ai });
      case "remove-damage": return saveAdvancementTab(item, tab, { removeDamage: [ai, Number(btn.dataset.part)] });
      case "add": return saveAdvancementTab(item, tab, { addAdvancement: true });
      case "remove": return saveAdvancementTab(item, tab, { removeAdvancement: ai });
    }
  });
}
