/**
 * Import a character exported from the n7.world character builder (JSON) as an ME5e player actor.
 *
 * Species, background, class levels, subclass, ASIs / feats and their choices are applied through dnd5e's own
 * AdvancementManager (driven step by step with the choices from the export), so the actor levels up normally
 * afterwards. Equipment, installed mods, powers, homebrew ("brews"), current resources and notes are added after.
 * Everything that cannot be mapped is collected in `report.issues`.
 */

const SKILL = {
  acrobatics: "acr", athletics: "ath", deception: "dec", electronics: "ele", engineering: "eng", history: "his",
  insight: "ins", intimidation: "itm", investigation: "inv", medicine: "med", perception: "prc",
  performance: "prf", persuasion: "per", science: "sci", "sleight-of-hand": "slt", stealth: "ste",
  survival: "sur", "vehicle-handling": "veh"
};
const TOOL = {
  "armorsmiths-workbench": "armorsmith", "brewers-supplies": "brewer", "chemists-supplies": "chemist",
  "cooks-utensils": "cook", "disguise-kit": "disguise", "gaming-set": "gaming", "hacking-tools": "hacking",
  "medical-kit": "medical", "musical-instrument": "music", "painters-supplies": "painter",
  "starship-system-drive": "shipDrive", "starship-system-ews": "shipEws", "starship-system-helm": "shipHelm",
  "starship-system-navigation": "shipNav", "starship-system-ssc": "shipSsc", "starship-system-weapons": "shipWeapons",
  "tailors-tools": "tailor", "thieves-tools": "thief", "tinkers-tools": "tinker", vehicles: "vehicle",
  "weaponsmiths-workbench": "weaponsmith"
};
const WEAPON = { assault_rifle: "ar", heavy_pistol: "hp", shotgun: "sg", smg: "smg", sniper_rifle: "sr", melee: "mel", heavy_weapon: "hw" };
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const PACKS = ["classes", "subclasses", "classfeatures", "species", "speciestraits", "backgrounds", "feats", "powers",
  "weapons", "armor", "gear", "mods"];
const FIGHTING_STYLE_EFFECTS = {
  brawler: [{ key: "system.bonuses.mwak.damage", mode: 2, value: "+ @prof" }],
  defense: [{ key: "system.attributes.ac.bonus", mode: 2, value: "+1" }],
  assault: [{ key: "system.me5e.burst.dc", mode: 2, value: "+ 2" }]
};

const wait = ms => new Promise(r => setTimeout(r, ms));
const ft2m = ft => Math.round(Number(ft) * 0.4 * 10) / 10;

/** n7 id → compendium UUID for all ME5e packs. */
async function buildIndex() {
  const index = new Map();
  for ( const name of PACKS ) {
    const pack = game.packs.get(`me5e.${name}`);
    if ( !pack ) continue;
    for ( const e of await pack.getIndex({ fields: ["flags.me5e.n7", "type"] }) ) {
      const n7 = e.flags?.me5e?.n7;
      if ( n7 && !index.has(`${name}:${n7}`) ) index.set(`${name}:${n7}`, e.uuid);
      if ( n7 && !index.has(n7) ) index.set(n7, e.uuid);
    }
  }
  return index;
}

/** Compendium item data ready for an actor (keeps the compendium source link). */
async function itemData(uuid) {
  const doc = await fromUuid(uuid);
  return doc ? game.items.fromCompendium(doc, { keepId: false }) : null;
}

/* -------------------------------------------- */
/*  Advancement driver                          */
/* -------------------------------------------- */

/**
 * Add an item through dnd5e's AdvancementManager, answering every step with `choose(advancement, level)`.
 * @param {Actor5e} actor
 * @param {object} data           Item data.
 * @param {Function} choose       (advancement, level) => application data | undefined (use the flow's defaults)
 * @param {object} report
 */
async function advance(actor, data, choose, report) {
  const AM = dnd5e.applications.advancement.AdvancementManager;
  const manager = AM.forNewItem(actor, data);
  if ( !manager.steps.length ) {
    await actor.createEmbeddedDocuments("Item", [data]);
    return;
  }
  const finished = new Promise(resolve => Hooks.once("dnd5e.advancementManagerComplete", resolve));
  const closed = new Promise(resolve => {
    const id = Hooks.on("closeAdvancementManager", app => { if ( app === manager ) { Hooks.off("closeAdvancementManager", id); resolve(); } });
  });
  await manager.render(true);
  for ( let guard = 0; guard < 400; guard++ ) {
    await wait(150);
    if ( !manager.rendered ) break;
    const step = manager.step;
    if ( !step ) break;
    const flow = step.flow;
    if ( flow?.advancement && !flow.__me5e ) {
      flow.__me5e = true;
      const answer = choose(flow.advancement, flow.level);
      if ( answer !== undefined ) {
        const apply = () => {
          const data = foundry.utils.deepClone(answer);
          // ASI flows pre-apply fixed bonuses when rendered: only send what is still missing.
          if ( (data.type === "asi") && data.assignments ) {
            const already = flow.advancement.value?.assignments ?? {};
            for ( const [k, v] of Object.entries(data.assignments) ) data.assignments[k] = v - (already[k] ?? 0);
            data.assignments = Object.fromEntries(Object.entries(data.assignments).filter(([, v]) => v));
            if ( foundry.utils.isEmpty(data.assignments) ) return;
          }
          return flow.advancement.apply(flow.level, data);
        };
        if ( flow instanceof foundry.appv1?.api?.Application || (typeof flow._updateObject === "function" && !flow.submit) ) {
          flow._getSubmitData = () => ({});
          flow._updateObject = apply;
        } else flow.submit = apply;
      }
    }
    const button = manager.element?.querySelector('[data-action="next"]:not([disabled]), [data-action="complete"]:not([disabled])');
    if ( button ) {
      const before = manager.step;
      button.click();
      for ( let i = 0; (i < 60) && manager.rendered && (manager.step === before) && !manager.element?.querySelector(".error"); i++ ) await wait(100);
      const error = manager.element?.querySelector(".error");
      if ( error && manager.rendered && (manager.step === before) ) {
        report.issues.push(`${data.name}: advancement step "${flow?.advancement?.title || flow?.advancement?.constructor?.typeConfig?.label || step?.type}" (level ${flow?.level}) could not be completed automatically.`);
        break;
      }
    }
  }
  await Promise.race([finished, closed, wait(4000)]);
}

/* -------------------------------------------- */
/*  Choices from the export                     */
/* -------------------------------------------- */

/** Selected values from the export whose path matches. */
function selected(json, test) {
  return (json.selected ?? []).filter(s => test(s.path)).flatMap(s => s.value ?? []);
}

/** Map an n7 selection value to a dnd5e trait key. */
function traitKey(v) {
  if ( v.type === "skill" ) return SKILL[v.value] ? `skills:${SKILL[v.value]}` : null;
  if ( v.type === "tool" ) return TOOL[v.value] ? `tool:${TOOL[v.value]}` : null;
  if ( v.type === "weapon" ) return WEAPON[v.value] ? `weapon:${WEAPON[v.value]}` : null;
  if ( v.type === "language" ) return `languages:standard:${v.value}`;
  if ( v.type === "armor" ) return `armor:${v.value}`;
  return null;
}

/**
 * Build the answer for an advancement step.
 * @param {object} json   n7 export.
 * @param {object} ctx    { index, classLevels: Map, hp: Map, report }
 */
function chooser(json, ctx) {
  return (adv, level) => {
    const item = adv.item;
    const ident = item.system.identifier ?? item.flags?.me5e?.n7;
    const n7 = item.flags?.me5e?.n7 ?? ident;
    const hasSeg = (path, seg) => path.split("/").includes(seg);
    switch ( adv.constructor.typeName ?? adv.type ) {
      case "HitPoints": {
        const rolls = ctx.hp.get(ident) ?? [];
        const v = rolls[level - 1];
        return { [level]: ((level === 1) && item.isOriginalClass) ? "max" : (v ?? "avg") };
      }
      case "Trait": {
        const grants = [...(adv.configuration.grants ?? [])];
        const pool = adv.configuration.choices?.flatMap(c => [...(c.pool ?? [])]) ?? [];
        if ( !adv.configuration.choices?.length ) return { chosen: grants };
        const picks = selected(json, p => hasSeg(p, n7)).map(traitKey).filter(Boolean)
          .filter(k => pool.some(p => (p === k) || (p.endsWith(":*") && k.startsWith(p.slice(0, -1)))));
        const count = adv.configuration.choices.reduce((t, c) => t + (c.count ?? 0), 0);
        if ( picks.length < count ) ctx.report.issues.push(`${item.name}: ${adv.title || "Trait"} — only ${picks.length} of ${count} choice(s) found in the export.`);
        return { chosen: [...grants, ...picks.slice(0, count)] };
      }
      case "Size": return { size: adv.configuration.sizes?.first?.() ?? "med" };
      case "Subclass": {
        const cls = json.classes.find(c => c.id === ident);
        const uuid = cls?.subclass ? ctx.index.get(`subclasses:${cls.subclass}`) : null;
        if ( !uuid ) ctx.report.issues.push(`${item.name}: subclass "${cls?.subclass}" not found.`);
        return uuid ? { uuid } : undefined;
      }
      case "ItemChoice": {
        // Species options (augments, variants) and species-option feats (Additional Augment)
        const pool = adv.configuration.pool.map(p => p.uuid);
        const want = [];
        const speciesPick = ctx.index.get(`speciestraits:${json.species}`);
        if ( item.type === "race" && pool.includes(speciesPick) ) want.push(speciesPick);
        for ( const v of selected(json, p => hasSeg(p, n7)) ) {
          const u = ctx.index.get(`speciestraits:${v.value}`) ?? ctx.index.get(v.value);
          if ( u && pool.includes(u) ) want.push(u);
        }
        if ( !want.length ) ctx.report.issues.push(`${item.name}: no choice for "${adv.title}" in the export.`);
        return { selected: [...new Set(want)].slice(0, Object.values(adv.configuration.choices ?? {})[0]?.count ?? 1) };
      }
      case "AbilityScoreImprovement": {
        const fixed = Object.fromEntries(Object.entries(adv.configuration.fixed ?? {}).filter(([, v]) => v));
        const points = adv.configuration.points ?? 0;
        if ( item.type === "class" ) {
          const cls = json.classes.find(c => c.id === ident);
          const kind = cls?.asi?.[String(level)];
          if ( kind === "feat" ) {
            const feat = selected(json, p => p === `klass/${ident}/${level}/feats`)[0];
            const uuid = feat ? ctx.index.get(`feats:${feat.value}`) : null;
            if ( uuid ) return { type: "feat", uuid };
            ctx.report.issues.push(`${item.name} ${level}: feat "${feat?.value}" not found.`);
            return undefined;
          }
          const asi = selected(json, p => p === `klass/${ident}/${level}/asi`);
          return { type: "asi", assignments: Object.fromEntries(asi.map(a => [a.ability, a.amount])) };
        }
        if ( !points ) return { type: "asi", assignments: fixed };
        const asi = selected(json, p => hasSeg(p, n7) && p.endsWith("/asi")).filter(a => a.type === "asi");
        return { type: "asi", assignments: { ...fixed, ...Object.fromEntries(asi.map(a => [a.ability, a.amount])) } };
      }
      default: return undefined; // ItemGrant, ScaleValue …: flow defaults
    }
  };
}


/**
 * Spellcasting method key used by a class on an actor (`spell`, `pact` or `tech`).
 * @param {Actor5e} actor
 * @param {string} classId
 * @returns {string|null}
 */
function classMethod(actor, classId) {
  const cls = actor.items.find(i => (i.type === "class") && (i.system.identifier === classId));
  const progression = cls?.system.spellcasting?.progression;
  if ( !progression || (progression === "none") ) return null;
  const entry = Object.values(CONFIG.DND5E.spellcasting).find(s => progression in (s.progression ?? {}));
  return entry?.key ?? null;
}

/* -------------------------------------------- */
/*  Import                                      */
/* -------------------------------------------- */

/**
 * Import an n7.world character export.
 * @param {object|string} json
 * @param {object} [options]
 * @param {string} [options.name]
 * @returns {Promise<{ actor: Actor5e, report: { issues: string[], notes: string[] } }>}
 */
export async function importN7Character(json, { name }={}) {
  if ( typeof json === "string" ) json = JSON.parse(json);
  const report = { issues: [], notes: [] };
  const index = await buildIndex();
  const hp = new Map(json.classes.map(c => [c.id, c.hitPoints ?? []]));
  const ctx = { index, hp, report };
  const choose = chooser(json, ctx);
  const ch = json.characteristics ?? {};

  // 1. Actor with base ability scores (n7 point-buy value + "other" bonus; species / ASIs come from advancements).
  const abilities = {};
  for ( const a of ABILITIES ) {
    const s = json.abilityScores?.[a] ?? {};
    abilities[a] = { value: (s.override ? Number(s.override) : Number(s.value ?? 10) + Number(s.other ?? 0)) };
  }
  const actor = await Actor.create({
    name: name ?? json.name, type: "character", img: json.image || undefined,
    system: {
      abilities,
      details: {
        gender: ch.gender ?? "", age: ch.age ?? "", height: ch.height ? `${ch.height} m` : "", weight: ch.weight ? `${ch.weight} kg` : "",
        eyes: ch.eyes ?? "", hair: ch.hair ?? "", skin: ch.skin ?? "", alignment: ch.alignment ?? "",
        trait: ch.personality_traits ?? "", ideal: ch.ideal ?? "", bond: ch.bond ?? "", flaw: ch.flaw ?? "",
        appearance: ch.appearance ?? ""
      },
      currency: { cr: Number(json.currentStats?.credits ?? 0) }
    },
    flags: { me5e: { n7Import: { version: json.meta?.version ?? null, paragon: json.currentStats?.paragon ?? 0, renegade: json.currentStats?.renegade ?? 0 } } }
  });

  // 2. Species (with its option, e.g. a quarian augment), background, classes.
  const sub = json.species ? index.get(`speciestraits:${json.species}`) : null;
  let speciesUuid = json.species ? index.get(`species:${json.species}`) : null;
  if ( !speciesUuid && sub ) {
    const option = await fromUuid(sub);
    speciesUuid = index.get(`species:${option?.flags?.me5e?.species}`);
  }
  if ( speciesUuid ) await advance(actor, await itemData(speciesUuid), choose, report);
  else report.issues.push(`Species "${json.species}" not found.`);

  if ( json.background ) {
    const uuid = index.get(`backgrounds:${json.background}`);
    if ( uuid ) await advance(actor, await itemData(uuid), choose, report);
    else report.issues.push(`Background "${json.background}" not found.`);
  }

  for ( const cls of json.classes ?? [] ) {
    const uuid = index.get(`classes:${cls.id}`);
    if ( !uuid ) { report.issues.push(`Class "${cls.id}" not found.`); continue; }
    const data = await itemData(uuid);
    data.system.levels = cls.levels;
    await advance(actor, data, choose, report);
  }

  // 3. Powers (with chosen advanced option noted in the name).
  const powers = [];
  const known = new Set();
  for ( const p of json.powers ?? [] ) {
    const uuid = index.get(`powers:${p.id}`);
    if ( !uuid ) { report.issues.push(`Power "${p.id}" not found.`); continue; }
    const d = await itemData(uuid);
    if ( p.advancement ) d.name = `${d.name} (${p.advancement.split("-").map(s => s.capitalize()).join(" ")})`;
    d.system.sourceClass = p.klass ?? "";
    // Slot powers use the casting method of the class that knows them (Sentinel: single-level slots for biotic
    // and tech powers, Engineer: tech points, Adept / Vanguard: biotic slots). Cantrips & combat powers keep theirs.
    const method = classMethod(actor, p.klass);
    if ( method && (d.system.level > 0) && ["spell", "tech", "pact"].includes(d.system.method) ) d.system.method = method;
    if ( ["spell", "pact", "tech"].includes(d.system.method) ) d.system.prepared = 1;
    powers.push(d);
    known.add(p.id);
  }
  // Powers granted by power advancements chosen in features (e.g. Biotic Bull Rush → Charge)
  for ( const v of selected(json, p => p.endsWith("/advancements")) ) {
    if ( !v.id || known.has(v.id) ) continue;
    const uuid = index.get(`powers:${v.id}`);
    if ( !uuid ) continue;
    const d = await itemData(uuid);
    if ( v.value ) d.name = `${d.name} (${v.value.split("-").map(s => s.capitalize()).join(" ")})`;
    d.system.sourceClass = json.classes[0]?.id ?? "";
    powers.push(d);
    known.add(v.id);
  }
  if ( powers.length ) await actor.createEmbeddedDocuments("Item", powers);

  // 4. Fighting style(s): text features in n7 → a feat with its effect where it is mechanical.
  for ( const v of selected(json, p => p.endsWith("/fighting-styles")) ) {
    const key = String(v.value).replace(/^FS_/, "");
    const label = key.split("-").map(s => s.capitalize()).join(" ");
    // The compendium has one feat per style with its effect (Assault: Burst Fire DC + 2 …).
    const styleUuid = index.get(`classfeatures:fighting-style-option-${key.replace(/^the-/, "")}`);
    const style = styleUuid ? await itemData(styleUuid) : null;
    if ( style ) {
      await actor.createEmbeddedDocuments("Item", [style]);
      continue;
    }
    const changes = FIGHTING_STYLE_EFFECTS[key] ?? [];
    await actor.createEmbeddedDocuments("Item", [{
      name: `Fighting Style: ${label}`, type: "feat", img: "icons/skills/melee/hand-grip-sword-orange.webp",
      system: { type: { value: "class", subtype: "fightingStyle" }, description: { value: `<p>Fighting style chosen in n7.world: <strong>${label}</strong>. See the class feature for the rules text.</p>` } },
      effects: changes.length ? [{ name: `Fighting Style: ${label}`, img: "icons/skills/melee/hand-grip-sword-orange.webp", changes, transfer: true }] : []
    }]);
    if ( !changes.length ) report.notes.push(`Fighting style ${label} added as text (no automatic effect).`);
  }

  // 5. Equipment, mods.
  const M = game.me5e.me5e.mods;
  for ( const e of json.equipment ?? [] ) {
    const pack = { armor: "armor", weapon: "weapons" }[e.type];
    const uuid = (pack && index.get(`${pack}:${e.id}`)) ?? index.get(`gear:${e.id}`) ?? index.get(`weapons:${e.id}`) ?? index.get(e.id);
    let d;
    if ( uuid ) d = await itemData(uuid);
    else if ( e.type === "weapon" ) {
      // Homebrew weapon from the n7 builder: its definition is not part of the export.
      const props = new Set((e.properties ?? []).map(p => ({ "two-handed": "two", heavy: "hvy", reach: "rch", light: "lgt", finesse: "fin", versatile: "ver", thrown: "thr" }[p])).filter(Boolean));
      const melee = Object.keys(e.mods ?? {}).some(k => ["grip", "strike"].includes(k));
      d = { name: "Homebrew Weapon (from n7)", type: "weapon", img: "icons/weapons/hammers/hammer-double-steel.webp",
        system: { type: { value: melee ? "melee" : "assaultRifle" }, properties: [...props], description: { value: "<p>Homebrew weapon from the n7.world builder. Its name and damage are not part of the export — please edit.</p>" } },
        flags: { me5e: { modSlots: e.slots ?? 2 } } };
      report.issues.push(`Homebrew weapon ${e.id}: name and damage are not in the export — created as "Homebrew Weapon (from n7)" (${melee ? "melee" : "ranged"}, ${[...props].join(", ")}). Please give me name & damage.`);
    } else { report.issues.push(`Item "${e.id}" not found.`); continue; }
    d.system.equipped = !!e.equipped && ("equipped" in (CONFIG.Item.dataModels[d.type]?.schema?.fields ?? {}));
    if ( (e.uses !== undefined) && ["consumable", "loot", "equipment", "tool"].includes(d.type) ) d.system.quantity = Number(e.uses) || 1;
    if ( e.type === "weapon" ) {
      const atk = Object.values(d.system.activities ?? {}).find(a => a.type === "attack");
      if ( e.bonusHit && atk ) atk.attack.bonus = [atk.attack.bonus, `+ ${e.bonusHit}`].filter(Boolean).join(" ");
      if ( e.bonusDamage ) d.system.damage = foundry.utils.mergeObject(d.system.damage ?? {}, { base: { bonus: [d.system.damage?.base?.bonus, `+ ${e.bonusDamage}`].filter(Boolean).join(" ") } });
    }
    const [created] = await actor.createEmbeddedDocuments("Item", [d]);
    if ( (d.type === "weapon") && (e.subType === "heavy_weapon" || /heavy/i.test(d.system.type?.value ?? "")) && (e.uses !== undefined) && created.system.uses?.max ) {
      await created.update({ "system.uses.spent": Math.max(Number(created.system.uses.max) - Number(e.uses), 0) });
    }
    for ( const modId of Object.values(e.mods ?? {}).concat(Array.isArray(e.mods) ? e.mods : []).filter(m => typeof m === "string") ) {
      const mu = index.get(`mods:${modId}`);
      if ( !mu ) { report.issues.push(`${created.name}: mod "${modId}" not found.`); continue; }
      const [mod] = await actor.createEmbeddedDocuments("Item", [await itemData(mu)]);
      if ( !(await M.install(created, mod)) ) report.issues.push(`${created.name}: mod "${mod.name}" could not be installed (${M.canInstall(created, mod).reason}). It is in the inventory.`);
    }
  }

  // 6. Homebrew features ("brews"): skip when the same feature already came from the compendium.
  for ( const b of json.brews ?? [] ) {
    const existing = actor.items.find(i => i.name.toLowerCase() === b.name.toLowerCase());
    const usesMax = Number(b.mechanics?.uses ?? 0);
    const period = { long: "lr", short: "sr" }[b.mechanics?.recharge];
    const uses = usesMax ? { max: String(usesMax), spent: 0, recovery: period ? [{ period, type: "recoverAll" }] : [] } : undefined;
    if ( existing ) {
      if ( uses && !existing.system.uses?.max ) await existing.update({ "system.uses": uses });
      report.notes.push(`Homebrew "${b.name}" matches the compendium feature — kept the compendium one${uses ? " with your uses" : ""}.`);
      continue;
    }
    await actor.createEmbeddedDocuments("Item", [{
      name: b.name, type: "feat", img: "icons/svg/upgrade.svg",
      system: { type: { value: b.type === "trait" ? "race" : "feat" }, description: { value: b.html ?? "" }, ...(uses ? { uses } : {}) },
      flags: { me5e: { n7Brew: b.id } }
    }]);
  }

  // 7. Current state: hit dice, power slots, senses, shields, biography.
  const cs = json.currentStats ?? {};
  const st = json.settings ?? {};
  const updates = {};
  for ( const [cid, used] of Object.entries(cs.hitDiceUsed ?? {}) ) {
    const cls = actor.items.find(i => (i.type === "class") && (i.system.identifier === cid));
    if ( cls ) await cls.update({ "system.hd.spent": Number(used) });
  }
  (cs.psUsed ?? []).forEach((used, i) => {
    const slot = actor.system.spells?.[`spell${i + 1}`];
    if ( used && slot?.max ) updates[`system.spells.spell${i + 1}.value`] = Math.max(slot.max - used, 0);
  });
  if ( cs.tpUsed && actor.system.spells?.tech?.max ) updates["system.spells.tech.value"] = Math.max(actor.system.spells.tech.max - cs.tpUsed, 0);
  for ( const [sense, ft] of Object.entries(st.senses ?? {}) ) {
    const key = { "infrared-vision": null }[sense] === null ? null : sense;
    if ( key && ft && (key in (actor.system.attributes.senses?.ranges ?? {})) ) {
      const m = ft2m(ft);
      if ( (actor.system.attributes.senses.ranges[key] ?? 0) < m ) updates[`system.attributes.senses.ranges.${key}`] = m;
    }
  }
  if ( st.acBonus ) updates["system.attributes.ac.bonus"] = String(st.acBonus);
  updates["system.attributes.hp.value"] = Math.max((actor.system.attributes.hp.max ?? 0) - Number(cs.hitPointsLost ?? 0), 0);
  if ( cs.tempHp?.value ) updates["system.attributes.hp.temp"] = cs.tempHp.value;
  if ( cs.hasInspiration ) updates["system.attributes.inspiration"] = true;
  if ( cs.exhaustion ) updates["system.attributes.exhaustion"] = cs.exhaustion;
  const notes = String(json.notes ?? "").split(/\n/).map(l => foundry.utils.escapeHTML?.(l) ?? l);
  const extra = [`<p><strong>Paragon</strong> ${cs.paragon ?? 0} · <strong>Renegade</strong> ${cs.renegade ?? 0}</p>`];
  const rep = (json.selected ?? []).filter(s => s.path.startsWith("reputation/")).flatMap(s => s.value.map(v => `${s.path.split("/")[1]}: ${v.value}`));
  if ( rep.length ) extra.push(`<p><strong>Reputation benefits:</strong> ${rep.join(", ")}</p>`);
  updates["system.details.biography.value"] = `${extra.join("")}<h3>Notes</h3>${notes.map(l => `<p>${l || "&nbsp;"}</p>`).join("")}${ch.backstory ? `<h3>Backstory</h3><p>${ch.backstory}</p>` : ""}`;
  await actor.update(updates);
  if ( st.shields && (st.shields !== actor.system.me5e?.shields?.max) ) {
    report.notes.push(`n7 shield setting ${st.shields} vs. ${actor.system.me5e?.shields?.max} from equipped armor — kept the armor value; set "Shields" on the sheet if n7's number is an override.`);
  }
  await actor.update({ "system.me5e.shields.value": actor.system.me5e?.shields?.max ?? 0 });

  report.summary = {
    level: actor.system.details.level, hp: actor.system.attributes.hp.max, ac: actor.system.attributes.ac.value,
    abilities: Object.fromEntries(ABILITIES.map(a => [a, actor.system.abilities[a].value])),
    shields: actor.system.me5e?.shields?.max, items: actor.items.size
  };
  return { actor, report };
}

/* -------------------------------------------- */
/*  UI: Actors directory button                 */
/* -------------------------------------------- */

/** "Import n7.world character" button in the Actors sidebar (GM / trusted players who may create actors). */
export function onRenderActorDirectory(app, html) {
  if ( !game.user.can("ACTOR_CREATE") ) return;
  const root = html instanceof HTMLElement ? html : html[0];
  if ( root.querySelector(".me5e-n7-import") ) return;
  const actions = root.querySelector(".header-actions, .directory-header .action-buttons");
  if ( !actions ) return;
  actions.insertAdjacentHTML("beforeend", `<button type="button" class="me5e-n7-import"><i class="fa-solid fa-file-import" inert></i> ${game.i18n.localize("ME5E.N7Import.Button")}</button>`);
  actions.querySelector(".me5e-n7-import").addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if ( !file ) return;
      ui.notifications.info(game.i18n.format("ME5E.N7Import.Working", { name: file.name }));
      try {
        const { actor, report } = await importN7Character(await file.text());
        const list = [...report.issues.map(i => `<li class="issue">${i}</li>`), ...report.notes.map(n => `<li>${n}</li>`)].join("");
        await ChatMessage.create({ whisper: [game.user.id], speaker: { alias: "ME5e" },
          content: `<p>${game.i18n.format("ME5E.N7Import.Done", { name: actor.name })}</p>${list ? `<ul>${list}</ul>` : ""}` });
        actor.sheet.render(true);
      } catch(err) {
        console.error(err);
        ui.notifications.error(`n7 import failed: ${err.message}`);
      }
    });
    input.click();
  });
}
