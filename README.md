# Mass Effect 5e for Foundry VTT

A standalone Foundry VTT game system for **[Mass Effect 5e](https://n7.world)** (n7.world, v1.4.4), built on the
[dnd5e](https://github.com/foundryvtt/dnd5e) 5.3.3 engine. It runs on **Foundry v13 and v14**.

> Unofficial fan project. Not affiliated with, sanctioned or endorsed by Electronic Arts, BioWare or Wizards of the Coast.

## Install

In Foundry: **Game Systems → Install System → Manifest URL**

```
https://github.com/onyx-timaeus/me5e/releases/latest/download/system.json
```

## What's in it

**Content** (converted from the n7.world data, every record covered — see `npm run validate`):

| Compendium | Count |
|---|---|
| Classes (Adept, Engineer, Infiltrator, Sentinel, Soldier, Vanguard + homebrew Experiment, Explorer, Musician, Tracker) | 10 |
| Subclasses | 65 |
| Class features | 479 |
| Species (incl. variants) | 26 |
| Species traits & options (life stages, augmentations, doctrines, platforms…) | 182 |
| Powers (biotic, tech, combat) | 85 |
| Feats / Backgrounds | 75 / 16 |
| Weapons / Armor / Gear / Mods | 120 / 123 / 185 / 115 |
| Rules (Player's Manual, Conditions, Weapon Properties, Credits) | 4 journals |

Classes level 1–20 with full advancement: hit points, saves, armor/weapon/tool/skill proficiencies, features per
level, subclass level, ASIs and scale values (barrier uses & ticks, sneak attack, tactical cloak, combat powers…).

**Mechanics** (`module/me5e/`):

- **Shields** absorb damage before hit points; melee weapon attacks, psychic/poison/bleed and powers marked
  *bypasses shields* skip them. In-combat regeneration via the *Regenerating Shields* status (Dodge / Hide /
  Disengage / full cover) if no damage is taken until your next turn; full regeneration after combat and on rests.
- **Sheet**: Tech Armor (yellow, only with the Tech Armor feature) and Shield (blue) bars above hit points with
  *Activate* / *Regen*; Barrier panel with charges (feature uses) & *Activate*, tick pips with − / +, and a
  *Roll* button that spends one tick. Tool proficiencies on the Details tab; power charges in the Uses column;
  installed mods in item tooltips.
- **Armor set bonuses** (2 / 3 / 4 pieces) apply while enough pieces of a set are equipped; text-only bonuses
  appear as reminder effects.
- **Carrying**: Str × 5 kg, × 10 kg in armor; slotted weapons (4 slots) and worn armor don't count; credits
  weigh nothing. Variant encumbrance follows the ME5e variant.
- **Barrier**: using the Barrier feature grants your class's barrier ticks. When damage comes in you are asked
  whether to spend a tick (Tactical Barrier: choose 0–N); each tick reduces the damage by `dice × die + bonus`
  (1d8; Heavy Barrier 2d8, Ultimate Barrier 3d8, Improved Barrier d10/d12 — set by the class features' effects,
  editable on `system.me5e.barrier`). **Tech Armor** absorbs next, (Sentinel level + mod) × 2, with an Overload
  activity. Order: barrier → tech armor → shields → temp HP → HP. Resistances apply to what reaches hit points.
- **Armor class**: piece-based ME5e armor (default for every actor), and the highest of worn armor and
  natural-armor alternatives counts (Natural Armor, Thick Hide, Chitinous Exoskeleton …; Nanite Armor only
  without armor or shield). Conditional bonuses: Void Body (+Wis in light armor), Improved Barrier (+2 while up).
- **Mod slots**: mods are not equipped, they are installed into a weapon or armor piece (drag the mod onto the
  item sheet, or *Install mod…* in the mod's context menu); the item sheet lists the slots and installed mods.
  Weapons: Magazine / Body / Ammo / Barrel (ranged) or Grip / Strike (melee), one mod per slot, slot count from
  n7, none on Special weapons, weapon-type limits. Armor: only *Customizable* armor pieces have slots
  (chest 2 / max 3, head 1 / 3, arms & legs 0 / 2), the mod must match the piece. Installed armor mods apply to
  the wearer while the armor is equipped; weapon mods enchant the weapon. Removing returns the mod to the
  inventory. Omni-tool programs stay normal equipment. Homebrew weapons start with 2 slots; slot count and
  accepted slot types are editable on the weapon sheet.
- **Weapon mod automation**: permanent mods change the weapon (to-hit, damage, properties, heat, range, crit
  range). Toggle mods (Cryo / Incendiary / Disruptor / Explosive / Phasic / Shredder / Warp ammo, and
  conditional mods such as Concentration Mod or Energy Channel) are switched on in the weapon sheet or directly
  on the attack's chat card and then apply to attack and damage rolls: damage type, extra dice, rerolls, die
  steps, crit dice, bypass shields / barrier, barrier stripping, priming / detonation, extra heat; their notes
  appear on the damage card.
- **Powercasting**: biotic power slots (Adept / Vanguard / Explorer tables, multiclass Adept table), Sentinel slots
  (single level, short rest), **tech points** (cost = power level, tech point limit, Engineer multiclass table).
- **Primers & Detonators**: six primed types with level-scaled detonation cards; Lifted = primed (force),
  Frozen = primed (cold). Optional rule toggle in settings.
- **Weapon heat** as item uses, Burst Fire (3 heat), **Reload** spends a Thermal Clip; Vented weapons need none.
- **Piece-based armor**: head / chest / arms / legs / body armor, AC table, Dex cap (medium +2, heavy 0), Strength
  requirements, shield capacity & regen from equipped pieces.
- ME5e skills, tools, weapon types & properties, conditions (Frozen, Lifted, Primed, Targeting, Indoctrinated),
  credits, metres (5 ft = 2 m), 2014 rules baseline.

**n7.world character import**: *Import n7* button in the Actors tab (or `game.me5e.me5e.importN7(json)`) builds a
player actor from an n7.world builder export through dnd5e's advancement system: species & augments, background,
classes, subclass, ASIs / feats and their choices, hit points, powers (advanced option in the name), fighting style,
equipment with installed mods, homebrew features, credits, spent hit dice / power slots and notes. Anything it can't
map is listed in a whispered chat message.

Rules that stay as text (no automation): starship combat, vehicles, mod slot limits, conditional mod riders, armor set bonuses, consumable
capacities, power advanced options (listed on each power) and feature riders described only in prose.

## Develop

```bash
npm ci
npm run build:all     # rebrand → n7 import → code, css, compendiums
npm run validate      # coverage: every n7 record, feature grants, links, power data, tables, mechanics
npm test              # mechanics unit tests
npm run package       # dist/me5e.zip + dist/system.json
```

Releases: push a tag `vX.Y.Z` — GitHub Actions builds and publishes `system.json` + `me5e.zip`.

### Updating dnd5e

The fork keeps upstream intact apart from a handful of lines marked `ME5e:`.

```bash
git fetch upstream --tags
git merge release-5.x.y        # resolve the few marked lines
npm run build:all && npm run validate && npm test
```

## Layout

- `module/me5e/` — ME5e layer (config, powercasting, defenses, primers, heat, armor, data models, settings)
- `utils/n7/` — n7.world → compendium converter, source data (`data/`), validation & tests
- `utils/rebrand.mjs` — idempotent `dnd5e → me5e` identity rewrite (run after upstream merges)
- `templates/me5e/`, `less/me5e/`, `icons/me5e/`, `ui/me5e/` — ME5e UI

## License

- Code: MIT (dnd5e engine © Atropos & contributors, ME5e layer © Onyx Timaeus) — `LICENSE.txt`
- Rules content: Mass Effect 5e Open Game Content, OGL 1.0a — `OGL.md`; homebrew classes credit their authors
- No WotC artwork or licensed token art is included. Item icons (`icons/me5e/`) use glyphs from [game-icons.net](https://game-icons.net) under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); authors and sources are listed in `icons/me5e/CREDITS.md`. Other UI art and icons are original.
