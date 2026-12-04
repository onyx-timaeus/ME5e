"""Build the ME5e item icons (icons/me5e/*.svg) from game-icons.net glyphs (CC BY 3.0).

Usage: python3 utils/n7/build-icons.py <path to a clone of github.com/game-icons/icons>
The generated SVGs are committed, so a normal build does not need the clone. Credits: icons/me5e/CREDITS.md.
"""
import re, sys, os

GI = sys.argv[1] if len(sys.argv) > 1 else "/tmp/gi"
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "icons", "me5e")
COLORS = {
  "weapon": "#f0a040", "armor": "#6aa0ff", "mod": "#4fd1c5", "gear": "#f8e36b", "consumable": "#7bc96f",
  "biotic": "#c855f0", "tech": "#f08a3c", "combat": "#e5433d"
}
ICONS = {
  # name: (glyph, family)
  "heavy-pistol": ("skoll/desert-eagle", "weapon"), "smg": ("delapouite/uzi", "weapon"),
  "assault-rifle": ("skoll/ak47", "weapon"), "sniper-rifle": ("skoll/winchester-rifle", "weapon"),
  "shotgun": ("delapouite/sawed-off-shotgun", "weapon"), "melee": ("lorc/energy-sword", "weapon"),
  "heavy-weapon": ("delapouite/missile-launcher", "weapon"),
  "armor-head": ("delapouite/robot-helmet", "armor"), "armor-chest": ("delapouite/chest-armor", "armor"),
  "armor-arms": ("delapouite/gauntlet", "armor"), "armor-legs": ("delapouite/leg-armor", "armor"),
  "armor-body": ("skoll/kevlar-vest", "armor"), "riot-shield": ("lorc/shield-echoes", "armor"),
  "mod-weapon": ("delapouite/reload-gun-barrel", "mod"), "mod-armor": ("lorc/processor", "mod"),
  "omni-program": ("lorc/circuitry", "gear"), "shield-generator": ("lorc/energy-shield", "gear"),
  "device": ("lorc/radar-dish", "gear"), "tool": ("delapouite/toolbox", "gear"),
  "grenade": ("lorc/grenade", "consumable"), "thermal-clip": ("sbed/battery-pack", "consumable"),
  "medi-gel": ("delapouite/first-aid-kit", "consumable"), "omni-gel": ("sbed/vial", "consumable"),
  "ammo": ("lorc/bullets", "consumable"),
  "power-biotic": ("lorc/vortex", "biotic"), "power-tech": ("lorc/lightning-arc", "tech"),
  "power-combat": ("delapouite/crosshair", "combat"),
  "class-adept": ("lorc/vortex", "biotic"), "class-vanguard": ("lorc/fulguro-punch", "biotic"),
  "class-engineer": ("sbed/wrench", "tech"), "class-infiltrator": ("delapouite/spy", "tech"),
  "class-sentinel": ("lorc/energy-shield", "tech"), "class-soldier": ("skoll/ak47", "combat"),
  "class-explorer": ("lorc/radar-dish", "combat")
}

def glyph(name):
  s = open(os.path.join(GI, name + ".svg")).read()
  paths = [d for d in re.findall(r'<path[^>]*?\sd="([^"]+)"', s) if not d.startswith("M0 0h512v512H0z")]
  if not paths: raise SystemExit(f"no glyph in {name}")
  return paths

def tile(paths, color):
  return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><radialGradient id="g" cx="50%" cy="35%" r="75%"><stop offset="0" stop-color="#26303f"/><stop offset="1" stop-color="#0e1219"/></radialGradient></defs>
<rect x="8" y="8" width="496" height="496" rx="64" fill="url(#g)" stroke="{color}" stroke-opacity=".55" stroke-width="10"/>
<g transform="translate(76 76) scale(.703)" fill="{color}">{"".join(f'<path d="{d}"/>' for d in paths)}</g>
</svg>
'''

os.makedirs(OUT, exist_ok=True)
for name, (src, fam) in ICONS.items():
  open(os.path.join(OUT, f"{name}.svg"), "w").write(tile(glyph(src), COLORS[fam]))
authors = sorted({src.split("/")[0] for src, _ in ICONS.values()})
open(os.path.join(OUT, "CREDITS.md"), "w").write(
  "# ME5e item icons\n\nGlyphs from [game-icons.net](https://game-icons.net), licensed "
  "[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), recoloured on a dark tile.\n\n"
  "Authors: " + ", ".join(authors) + ".\n\n| Icon | Glyph |\n|---|---|\n"
  + "".join(f"| {n} | {s} |\n" for n, (s, _) in ICONS.items()))
print(len(ICONS), "icons")
