// Pico compiler: builds Pico CSS from its plain-CSS source.
//
//   import { build } from "pico-reloaded/compiler";
//   const { css } = await build({ theme: "jade", conditional: true, minify: true });
//
// Zero dependencies; Node.js 18+.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "./parse.js";
import { stringify } from "./stringify.js";
import { resolveConditions, unwrap } from "./directives.js";
import { collectThemes, expandSchemes } from "./transforms/schemes.js";
import { stripClasses } from "./transforms/classless.js";
import { loadPalette, foldColors } from "./transforms/colors.js";
import { generateColorUtilities } from "./transforms/color-utilities.js";
import { purge } from "./transforms/purge.js";
import { seedTheme, isColorValue } from "./themes.js";
import {
  applyScope,
  resolveCustomMedia,
  removeTransitions,
  removeImportant,
  renamePrefix,
  wrapInLayer,
} from "./transforms/misc.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SRC_DIR = path.resolve(here, "../src");
const pkg = JSON.parse(fs.readFileSync(path.resolve(here, "../package.json"), "utf8"));
export const VERSION = pkg.version;

// Modules added after Pico v2. They only style markup v2 didn't style;
// `compat: "v2"` leaves them out for a byte-for-byte v2 rule set.
export const V3_MODULES = ["components/popover"];

export const DEFAULTS = {
  entry: "pico", // "pico", "colors", or a path to your own entry CSS file
  theme: "azure", // a theme name (see THEMES) or any CSS color to generate one
  classes: true, // .classes; false for the classless version
  semanticContainer: false, // <header>, <main>, <footer> in <body> as containers
  viewport: true, // centered viewport for semantic containers (false = fluid)
  scope: "", // parent selector for the conditional version, e.g. ".pico"
  transitions: true,
  important: true,
  responsiveTypography: true,
  responsiveSpacings: false,
  modules: {}, // { "components/modal": false, ... }
  breakpoints: {}, // { md: { breakpoint: "800px", viewport: "740px" } }
  prefix: "--pico-", // CSS variable prefix
  layer: false, // true or a layer name to wrap Pico in @layer
  target: "compat", // "compat" (hex/rgb fallbacks) or "modern" (oklch)
  purge: null, // { content: ["templates/**/*.twig"], safelist: [...] }
  minify: false,
  banner: true,
};

// Presets that mirror Pico v2's prebuilt files.
export function normalizeOptions(input = {}) {
  const o = { ...DEFAULTS, ...input };
  if (input.classless) {
    o.classes = false;
    o.semanticContainer = input.semanticContainer ?? true;
  }
  if (input.fluid) o.viewport = false;
  if (input.conditional) o.scope = input.scope || ".pico";
  if (o.layer === true) o.layer = "pico";
  if (o.compat === "v2") o.modules = { ...Object.fromEntries(V3_MODULES.map((m) => [m, false])), ...o.modules };
  if (!["compat", "modern"].includes(o.target)) throw new Error(`Unknown target "${o.target}" (expected compat or modern)`);
  return o;
}

// ---------------------------------------------------------------------------
// Source loading: inline @import of relative files, tagging nodes with
// their module id ("components/modal").

function moduleId(file, root) {
  return path.relative(root, file).replace(/\\/g, "/").replace(/\.css$/, "");
}

function loadEntry(file, { isModuleEnabled, root, seen = new Set() }) {
  const ast = parse(fs.readFileSync(file, "utf8"), { file: path.relative(process.cwd(), file) });
  const out = [];
  const modules = [];
  for (const node of ast.children) {
    if (node.type === "atrule" && node.name === "import") {
      const m = /^(?:url\()?\s*["']?([^"')\s]+)["']?\s*\)?\s*$/.exec(node.params);
      if (m && !/^(https?:)?\/\//.test(m[1])) {
        const target = path.resolve(path.dirname(file), m[1]);
        const id = moduleId(target, root);
        modules.push(id);
        if (seen.has(target) || !isModuleEnabled(id)) continue;
        seen.add(target);
        const sub = loadEntry(target, { isModuleEnabled, root, seen });
        modules.push(...sub.modules);
        for (const n of sub.nodes) out.push(n.module ? n : { ...n, module: id });
        continue;
      }
    }
    out.push(node);
  }
  return { nodes: out, modules };
}

export function resolveEntry(entry) {
  if (entry === "pico") return path.join(SRC_DIR, "pico.css");
  if (entry === "colors") return path.join(SRC_DIR, "pico.colors.css");
  return path.resolve(entry);
}

// ---------------------------------------------------------------------------

export async function build(input = {}) {
  const o = normalizeOptions(input);
  const entryFile = resolveEntry(o.entry);
  const isModuleEnabled = (id) => o.modules[id] !== false;

  const { nodes: loaded, modules } = loadEntry(entryFile, { isModuleEnabled, root: SRC_DIR });
  let nodes = loaded;

  // The palette and themes are always available, even if the entry
  // doesn't import them.
  const paletteAst = parse(fs.readFileSync(path.join(SRC_DIR, "colors/palette.css"), "utf8"));
  const palette = loadPalette(paletteAst.children);
  const themesAst = parse(fs.readFileSync(path.join(SRC_DIR, "themes/colors.css"), "utf8"));
  const themes = collectThemes(themesAst.children);

  let theme;
  if (typeof o.theme === "string" && themes[o.theme]) theme = themes[o.theme];
  else if (isColorValue(o.theme)) {
    const seeded = seedTheme(o.theme, { palette, themes });
    for (const [k, v] of seeded.palette) palette.set(k, v);
    theme = seeded.theme;
  } else {
    throw new Error(`Unknown theme "${o.theme}". Use one of ${Object.keys(themes).join(", ")}, or any CSS color.`);
  }

  const flags = {
    classes: o.classes,
    "semantic-container": o.semanticContainer,
    viewport: o.viewport,
    transitions: o.transitions,
    important: o.important,
    "responsive-typography": o.responsiveTypography,
    "responsive-spacings": o.responsiveSpacings,
    scoped: Boolean(o.scope),
    modern: o.target === "modern",
    // Some icons follow the theme's text color on dark-scheme buttons.
    "dark-inverse-white": (theme.dark ?? []).some((d) => d.prop === "--pico-primary-inverse" && /^#fff(fff)?$/i.test(d.value.trim())),
  };
  const known = new Set(modules);
  const ctx = {
    flags,
    isModuleEnabled: (id) => {
      if (!known.has(id) && !o.modules[id]) return false;
      return isModuleEnabled(id);
    },
  };

  nodes = resolveCustomMedia(nodes, o.breakpoints);
  nodes = resolveConditions(nodes, ctx);
  nodes = expandSchemes(nodes, theme);
  nodes = generateColorUtilities(nodes, { palette });
  if (!o.classes) nodes = stripClasses(nodes);
  nodes = unwrap(nodes, "pico-keep-classes");
  nodes = applyScope(nodes, o.scope);
  nodes = foldColors(nodes, { palette, target: o.target });
  if (!o.transitions) nodes = removeTransitions(nodes);
  if (!o.important) nodes = removeImportant(nodes);
  let stats = null;
  if (o.purge) ({ nodes, stats } = await purge(nodes, o.purge));
  nodes = renamePrefix(nodes, o.prefix);
  nodes = dropEmpty(nodes);
  if (o.layer) nodes = wrapInLayer(nodes, o.layer);
  if (!o.banner) nodes = nodes.filter((n) => !(n.type === "comment" && n.text.startsWith("!")));
  else nodes = nodes.map((n) => (n.type === "comment" && n.text.includes("{{version}}") ? { ...n, text: n.text.replace("{{version}}", VERSION) } : n));

  const css = stringify({ type: "root", children: nodes }, { minify: o.minify });
  return { css, options: o, stats };
}

function dropEmpty(nodes) {
  const out = [];
  for (const n of nodes) {
    if (n.type === "rule") {
      const children = dropEmpty(n.children);
      if (children.some((c) => c.type !== "comment")) out.push({ ...n, children });
    } else if (n.type === "atrule" && n.children && !["font-face", "page"].includes(n.name)) {
      const children = dropEmpty(n.children);
      if (children.some((c) => c.type !== "comment")) out.push({ ...n, children });
    } else out.push(n);
  }
  return out;
}

export { parse, stringify };
