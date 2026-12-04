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
  if ( message?.data ) {
    const names = active.map(a => a.name).join(", ");
    message.data.flavor = [message.data.flavor, game.i18n.format("ME5E.Advancement.Flavor", { names })].filter(Boolean).join(" — ");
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
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${game.i18n.localize("ME5E.Advancement.Title")}: ${item.name}`, icon: "fa-solid fa-angles-up" },
    position: { width: 460 },
    content,
    ok: { label: game.i18n.localize("Save"), callback: (event, button) => button.form.elements.advancement.value },
    rejectClose: false
  });
  if ( result === null || result === undefined ) return;
  await item.update({ "flags.me5e.advancement": result });
}

/**
 * Advancement labels on the power rows of an actor sheet (click to choose).
 * @param {Actor5e} actor
 * @param {HTMLElement} root
 */
export function decoratePowerRows(actor, root) {
  for ( const li of root.querySelectorAll('.tab[data-tab="spells"] li[data-item-id]') ) {
    const item = actor.items.get(li.dataset.itemId);
    if ( (item?.type !== "spell") || !advancementsOf(item).length ) continue;
    const title = li.querySelector(".name .title");
    if ( !title || li.querySelector(".me5e-adv-badge") ) continue;
    const active = activeAdvancements(item);
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = `me5e-adv-badge unbutton ${active.length ? "active" : "empty"}`;
    badge.innerHTML = `<i class="fa-solid fa-angles-up" inert></i> ${active.length
      ? active.map(a => foundry.utils.escapeHTML?.(a.name) ?? a.name).join(" + ")
      : game.i18n.localize("ME5E.Advancement.Choose")}`;
    badge.dataset.tooltip = active.length ? active.map(a => `${a.name}: ${a.text}`).join("<br>") : game.i18n.localize("ME5E.Advancement.Hint");
    if ( actor.isOwner ) badge.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      chooseAdvancement(item);
    });
    else badge.disabled = true;
    title.after(badge);
  }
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
      index, id: a.id, name: a.name, text: a.text,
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
