/**
 * Build a release: `npm run package` → dist/me5e.zip + dist/system.json
 *
 * The zip contains the bundled code (me5e-compiled.mjs shipped as me5e.mjs), CSS, templates,
 * language files, compiled compendiums (not their YAML sources), icons, fonts, UI art and licenses.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DIST = path.join(ROOT, "dist");
const STAGE = path.join(DIST, "me5e");
const run = cmd => execSync(cmd, { cwd: ROOT, stdio: "inherit" });

run("npm run build");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

const copy = (from, to=from) => fs.cpSync(path.join(ROOT, from), path.join(STAGE, to), { recursive: true });
for ( const dir of ["templates", "lang", "icons", "fonts", "ui", "json"] ) copy(dir);
for ( const file of ["me5e.css", "LICENSE.txt", "OGL.md", "README.md"] ) copy(file);
copy("me5e-compiled.mjs", "me5e.mjs");
fs.mkdirSync(path.join(STAGE, "packs"));
for ( const pack of fs.readdirSync(path.join(ROOT, "packs")) ) {
  if ( pack !== "_source" ) copy(path.join("packs", pack));
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "system.json"), "utf8"));
fs.writeFileSync(path.join(STAGE, "system.json"), `${JSON.stringify(manifest, null, 2)}\n`);
fs.copyFileSync(path.join(STAGE, "system.json"), path.join(DIST, "system.json"));

execSync("zip -qr ../me5e.zip .", { cwd: STAGE });
const size = (fs.statSync(path.join(DIST, "me5e.zip")).size / 1024 / 1024).toFixed(1);
console.log(`dist/me5e.zip (${size} MB) and dist/system.json for v${manifest.version}`);
