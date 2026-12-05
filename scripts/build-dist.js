// Build the prebuilt css/ folder: every file Pico v2 shipped (same names,
// so CDN links keep working), plus cascade-layer versions.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "../compiler/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "css");
const THEMES = ["amber", "blue", "cyan", "fuchsia", "green", "grey", "indigo", "jade", "lime", "orange", "pink", "pumpkin", "purple", "red", "sand", "slate", "violet", "yellow", "zinc"];
const VARIANTS = [
  { name: "pico", options: {} },
  { name: "pico.classless", options: { classless: true } },
  { name: "pico.fluid.classless", options: { classless: true, fluid: true } },
  { name: "pico.conditional", options: { conditional: true } },
  { name: "pico.classless.conditional", options: { classless: true, conditional: true }, themedOnly: true },
  { name: "pico.fluid.classless.conditional", options: { classless: true, fluid: true, conditional: true }, themedOnly: true },
];

const jobs = [];
for (const v of VARIANTS) {
  if (!v.themedOnly) jobs.push({ file: v.name, options: v.options });
  for (const theme of THEMES) jobs.push({ file: `${v.name}.${theme}`, options: { ...v.options, theme } });
  // New: the same CSS inside @layer pico.
  if (!v.themedOnly) jobs.push({ file: `${v.name}.layered`, options: { ...v.options, layer: true } });
}
jobs.push({ file: "pico.colors", options: { entry: "colors" } });
// Also not in v2: explicit ".azure" names for the default theme, because
// links to them exist in the wild (e.g. Drupal's pico theme) and 404'd on v2.
for (const v of VARIANTS) jobs.push({ file: `${v.name}.azure`, options: { ...v.options, theme: "azure" } });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
let bytes = 0;
for (const job of jobs) {
  const expanded = (await build(job.options)).css;
  const minified = (await build({ ...job.options, minify: true })).css;
  fs.writeFileSync(path.join(out, `${job.file}.css`), expanded);
  fs.writeFileSync(path.join(out, `${job.file}.min.css`), minified);
  bytes += minified.length;
}
const main = fs.readFileSync(path.join(out, "pico.min.css"));
console.log(`✨ css/: ${jobs.length * 2} files. pico.min.css ${(main.length / 1024).toFixed(1)} kB, ${(zlib.gzipSync(main).length / 1024).toFixed(1)} kB gzipped`);
