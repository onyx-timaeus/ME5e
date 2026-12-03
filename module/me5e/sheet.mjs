/**
 * ME5e actor sheet additions: the defenses view model (`me5e-defenses` Handlebars helper) and the actions of
 * the tech armor / shield bars and the barrier panel.
 *
 * Barrier: the Barrier feature's uses are its *charges*. Activating spends a charge and sets the ticks to the
 * class's `barrier-ticks` scale value. Each tick can be rolled (and is spent) to reduce damage, or is spent by
 * powers and features that cost ticks. Tech Armor: Sentinel feature, (Sentinel level + powercasting mod) × 2
 * points, absorbed before shields; its bar only shows for actors that have the feature.
 */
import { activateBarrier, barrierCharges, barrierTicks, setBarrierCharges } from "./defenses.mjs";

const pct = (value, max) => max > 0 ? Math.clamp(Math.round((value / max) * 100), 0, 100) : 0;
const pips = (filled, total) => Array.fromRange(Math.max(total, filled, 0)).map(i => i < filled);
const byIdentifier = (actor, id) => actor.items.find(i => i.system.identifier === id);

/**
 * Dome gauge segments for the barrier panel: one arc per tick on a half circle (SVG viewBox 0 0 200 104).
 * @param {number} filled  Ticks left.
 * @param {number} total   Segments to draw.
 * @returns {{d: string, on: boolean}[]}
 */
export function domeSegments(filled, total) {
  const n = Math.max(total, filled, 1);
  const cx = 100, cy = 96, r = 80, gap = n > 1 ? 0.035 : 0;
  const pt = a => `${(cx + (r * Math.cos(a))).toFixed(2)} ${(cy + (r * Math.sin(a))).toFixed(2)}`;
  return Array.fromRange(n).map(i => {
    const a0 = Math.PI + ((i / n) * Math.PI) + gap;
    const a1 = Math.PI + (((i + 1) / n) * Math.PI) - gap;
    return { d: `M${pt(a0)}A${r} ${r} 0 0 1 ${pt(a1)}`, on: i < filled };
  });
}

/**
 * Defenses view model for an actor.
 * @param {Actor5e} actor
 * @returns {object|null}
 */
export function defenseView(actor) {
  const me5e = actor?.system?.me5e;
  if ( !me5e ) return null;
  const owner = actor.isOwner;
  const barrierItem = byIdentifier(actor, "barrier");
  const techItem = byIdentifier(actor, "tech-armor");
  const ticksMax = barrierTicks(actor);
  const charges = barrierCharges(actor);
  const tUses = techItem?.system.uses ?? {};
  const barrier = me5e.barrier;
  const tech = me5e.techArmor;
  return {
    owner,
    shields: { ...me5e.shields, pct: pct(me5e.shields.value, me5e.shields.max) },
    barrier: {
      show: !!barrierItem || barrier.enabled || (barrier.value > 0),
      value: barrier.value, ticksMax, formula: barrier.formula,
      charges: charges.value, chargesMax: charges.max,
      chargePips: pips(charges.value, charges.max),
      tickPips: pips(barrier.value, ticksMax),
      dome: domeSegments(barrier.value, ticksMax),
      canActivate: owner && (charges.value > 0),
      canEdit: owner && (charges.max > 0),
      canRoll: owner && (barrier.value > 0)
    },
    tech: {
      show: !!techItem || (tech.value > 0),
      value: tech.value, max: Math.max(tech.max, tech.value), pct: pct(tech.value, Math.max(tech.max, tech.value)),
      charges: Number(tUses.value ?? 0), chargesMax: Number(tUses.max ?? 0),
      canActivate: owner && !!techItem && (Number(tUses.value ?? 0) > 0)
    }
  };
}

/** Register the `me5e-defenses` Handlebars helper. */
export function registerHelpers() {
  Handlebars.registerHelper("me5e-defenses", actor => defenseView(actor));
  Handlebars.registerHelper("me5e-tool-pills", actor => toolPills(actor));
}

/**
 * Tool proficiencies as trait pills (Details tab, under Weapons).
 * @param {Actor5e} actor
 * @returns {object[]}
 */
export function toolPills(actor) {
  const Trait = dnd5e.documents.Trait;
  return Object.entries(actor?.system?.tools ?? {})
    .filter(([, t]) => t.value > 0)
    .map(([key, t]) => {
      const label = Trait.keyLabel(key, { trait: "tool" }) ?? CONFIG.DND5E.tools[key]?.label ?? key;
      return { key, label: t.value > 1 ? `${label} (${game.i18n.localize("DND5E.Expertise")})` : label, icons: [] };
    })
    .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang));
}

/**
 * Use the first non-roll activity of a feature (Raise Barrier / Activate Tech Armor).
 * @param {Item5e} item
 */
async function useFeature(item) {
  const activity = item?.system.activities?.find(a => !a.roll?.formula && (a.type === "utility"));
  if ( activity ) await activity.use({}, { configure: false }, {});
}

/**
 * Handle a click on a defenses control.
 * @param {Actor5e} actor
 * @param {string} action
 */
export async function onDefenseAction(actor, action, data={}) {
  const me5e = actor.system.me5e;
  if ( !me5e ) return;
  const barrier = me5e.barrier;
  switch ( action ) {
    case "regenShields": {
      const { value, max, regen } = me5e.shields;
      const next = Math.min(max, value + regen);
      if ( next !== value ) await actor.update({ "system.me5e.shields.value": next });
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<p>${game.i18n.format("ME5E.Defense.RegenMessage", { amount: next - value, value: next, max })}</p>`
      });
      break;
    }
    case "activateBarrier": return activateBarrier(actor);
    case "configureBarrier": return configureBarrier(actor);
    case "setCharges": {
      // Click a charge diamond: fill up to it, or empty it when it is the last filled one.
      const { value, max } = barrierCharges(actor);
      if ( !max ) return;
      const n = Number(data.n ?? 0);
      return setBarrierCharges(actor, (value === n + 1) ? n : n + 1);
    }
    case "activateTech": return useFeature(byIdentifier(actor, "tech-armor"));
    case "tickUp": return actor.update({ "system.me5e.barrier.value": barrier.value + 1 });
    case "tickDown": {
      const value = Math.max(barrier.value - 1, 0);
      await actor.update({ "system.me5e.barrier.value": value });
      if ( !value && actor.statuses.has("barrier") ) await actor.toggleStatusEffect("barrier", { active: false });
      break;
    }
    case "rollBarrier": {
      if ( barrier.value <= 0 ) {
        ui.notifications.warn(game.i18n.localize("ME5E.Barrier.NoTicks"));
        return;
      }
      const roll = await new Roll(barrier.formula).evaluate();
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: game.i18n.format("ME5E.Barrier.RollFlavor", { ticks: 1 }) });
      const value = barrier.value - 1;
      await actor.update({ "system.me5e.barrier.value": value, "system.me5e.barrier.spent": 1 });
      if ( !value && actor.statuses.has("barrier") ) await actor.toggleStatusEffect("barrier", { active: false });
      break;
    }
    default: break;
  }
}

/**
 * Barrier settings dialog (edit mode): enable the panel without a Barrier feature and set ticks, charges and dice.
 * Empty ticks / charges fall back to the class scale and the Barrier feature's uses.
 * @param {Actor5e} actor
 */
export async function configureBarrier(actor) {
  const src = actor.system._source.me5e?.barrier ?? {};
  const derived = actor.system.me5e.barrier;
  const classTicks = (() => {
    const scale = actor.system.scale ?? {};
    return Object.values(scale).reduce((m, s) => Math.max(m, Number(s["barrier-ticks"]?.value ?? 0)), 0);
  })();
  const item = actor.items.find(i => i.system.identifier === "barrier");
  const L = k => game.i18n.localize(`ME5E.BarrierConfig.${k}`);
  const dieOptions = ["d4", "d6", "d8", "d10", "d12"].map(d => `<option value="${d}" ${src.die === d ? "selected" : ""}>${d}</option>`).join("");
  const num = (name, value, placeholder="", min=0) => `<input type="number" name="${name}" value="${value ?? ""}" min="${min}" step="1" placeholder="${placeholder}">`;
  const content = `
    <p class="hint">${L("Hint")}</p>
    <div class="form-group"><label>${L("Enabled")}</label><div class="form-fields">
      <input type="checkbox" name="enabled" ${src.enabled ? "checked" : ""}></div>
      <p class="hint">${L(item ? "EnabledHintFeature" : "EnabledHint")}</p></div>
    <div class="form-group"><label>${L("Ticks")}</label><div class="form-fields">${num("ticksMax", src.ticksMax, classTicks || "0")}</div>
      <p class="hint">${L("TicksHint")}</p></div>
    <div class="form-group"><label>${L("Charges")}</label><div class="form-fields">${num("chargesMax", src.charges?.max, item ? String(item.system.uses?.max ?? 0) : "0")}</div>
      <p class="hint">${L("ChargesHint")}</p></div>
    <div class="form-group"><label>${L("Dice")}</label><div class="form-fields">
      ${num("dice", src.dice ?? 1, "1", 1)} <select name="die">${dieOptions}</select> + ${num("bonus", src.bonus ?? 0, "0", -99)}</div>
      <p class="hint">${game.i18n.format("ME5E.BarrierConfig.DiceHint", { formula: derived.formula })}</p></div>
    <div class="form-group"><label>${L("Tactical")}</label><div class="form-fields">
      <input type="checkbox" name="tactical" ${src.tactical ? "checked" : ""}></div>
      <p class="hint">${L("TacticalHint")}</p></div>`;
  const data = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${L("Title")}: ${actor.name}`, icon: "fa-solid fa-shield-halved" },
    position: { width: 440 },
    content,
    ok: { label: game.i18n.localize("Save"), icon: "fa-solid fa-floppy-disk",
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
    rejectClose: false
  });
  if ( !data ) return;
  const int = v => ((v === null) || (v === "") || (v === undefined) || Number.isNaN(Number(v))) ? null : Math.trunc(Number(v));
  await actor.update({
    "system.me5e.barrier.enabled": !!data.enabled,
    "system.me5e.barrier.ticksMax": int(data.ticksMax),
    "system.me5e.barrier.charges.max": int(data.chargesMax),
    "system.me5e.barrier.dice": Math.max(int(data.dice) ?? 1, 1),
    "system.me5e.barrier.die": data.die || "d8",
    "system.me5e.barrier.bonus": int(data.bonus) ?? 0,
    "system.me5e.barrier.tactical": !!data.tactical
  });
}
