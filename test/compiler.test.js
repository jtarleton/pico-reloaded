import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "../compiler/index.js";
import { parse } from "../compiler/parse.js";
import { stringify } from "../compiler/stringify.js";
import { evaluateColor, formatLegacy, formatOklch, parseColor, quantize, parseHex, inGamut } from "../compiler/color.js";
import { selectorMatches } from "../compiler/transforms/purge.js";
import { stripClassItem } from "../compiler/transforms/classless.js";
import { evaluateCondition } from "../compiler/directives.js";
import { contrast } from "../compiler/themes.js";

// ---------------------------------------------------------------------------
// Colors

test("color: every palette color round-trips OKLCH -> exact v2 hex", () => {
  const css = fs.readFileSync(new URL("../src/colors/palette.css", import.meta.url), "utf8");
  let n = 0;
  for (const m of css.matchAll(/(oklch\([^)]*\)); \/\* (#[0-9a-f]{6}) \*\//g)) {
    assert.equal(formatLegacy(quantize(parseColor(m[1])), { shortHex: false }), m[2]);
    n++;
  }
  assert.equal(n, 380);
});

test("color: color-mix(in srgb) matches Sass mix()", () => {
  // Sass: mix(#e7eaf0, #eff1f4) = rgb(235, 237.5, 242)  (slate-100 / slate-50)
  const c = evaluateColor("color-mix(in srgb, #dfe3eb, #eff1f4)");
  assert.equal(formatLegacy(c), "rgb(231, 234, 239.5)");
  assert.equal(formatLegacy(evaluateColor("color-mix(in srgb, #eff1f4 25%, #fff)")), "rgb(251, 251.5, 252.25)");
});

test("color: relative rgb() sets alpha; relative oklch() does math", () => {
  assert.equal(formatLegacy(evaluateColor("rgb(from #0172ad r g b / 0.5)")), "rgba(1, 114, 173, 0.5)");
  const darker = evaluateColor("oklch(from #0172ad calc(l - 0.1) c h)");
  assert.ok(darker.r < parseHex("#0172ad").r);
});

test("color: var() lookup, fallbacks and failures", () => {
  const lookup = (n) => (n === "--x" ? parseHex("#f00") : undefined);
  assert.equal(formatLegacy(evaluateColor("var(--x)", lookup)), "#f00");
  assert.equal(formatLegacy(evaluateColor("var(--nope, #00f)", lookup)), "#00f");
  assert.equal(evaluateColor("var(--nope)", lookup), null);
});

test("color: formatOklch is exact enough for 8-bit sRGB", () => {
  for (let k = 0; k < 2000; k++) {
    const hex = "#" + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0");
    assert.equal(formatLegacy(quantize(parseColor(formatOklch(parseHex(hex)))), { shortHex: false }), hex);
  }
});

// ---------------------------------------------------------------------------
// Parser / stringify

test("parse: nesting, comments, strings, !important", () => {
  const ast = parse(`a{color:red!important;/* c */ @pico-if classes { b { x: "}" } }}`);
  const rule = ast.children[0];
  assert.equal(rule.children[0].important, true);
  assert.equal(rule.children[2].name, "pico-if");
  assert.equal(rule.children[2].children[0].children[0].value, '"}"');
});

test("stringify: minified @charset keeps its space; descendant after ) kept", () => {
  const css = stringify(parse('@charset "UTF-8"; :is(a, b) c > d { margin: 0.5rem 0 }'), { minify: true });
  assert.equal(css, '@charset "UTF-8";:is(a,b) c>d{margin:.5rem 0}');
});

// ---------------------------------------------------------------------------
// Directives and selectors

test("@pico-if conditions", () => {
  const ctx = { flags: { classes: true, viewport: false }, isModuleEnabled: (m) => m === "components/modal" };
  assert.equal(evaluateCondition("classes and not viewport", ctx), true);
  assert.equal(evaluateCondition("(viewport or module(components/modal)) and classes", ctx), true);
  assert.equal(evaluateCondition("module(components/nav)", ctx), false);
  assert.throws(() => evaluateCondition("bogus", ctx), /Unknown @pico-if flag/);
});

test("classless strip", () => {
  assert.equal(stripClassItem(".grid"), null);
  assert.equal(stripClassItem("summary:not(.outline)::after"), "summary::after");
  assert.equal(stripClassItem(":where(input, .grid) + small"), ":where(input) + small");
  assert.equal(stripClassItem(":where(.a, .b) dialog"), null);
  assert.equal(stripClassItem("input:not([type=checkbox], [type=radio])"), "input:not([type=checkbox], [type=radio])");
});

// ---------------------------------------------------------------------------
// Purge

test("purge: selector satisfiability", () => {
  const tokens = new Set(["nav", "ul", "li", "a", "button", "type", "submit", "aria-current", "page", "secondary"]);
  const has = (t) => tokens.has(t);
  assert.equal(selectorMatches("nav li a", has), true);
  assert.equal(selectorMatches("table td", has), false);
  assert.equal(selectorMatches("[type=submit]", has), true);
  assert.equal(selectorMatches("[type=checkbox]", has), false);
  assert.equal(selectorMatches(":is(button, [role=button]).secondary:hover", has), true);
  assert.equal(selectorMatches(":is(dialog, details)", has), false);
  assert.equal(selectorMatches("a:not(.outline):not([role=button])", has), true);
  assert.equal(selectorMatches("html body > main", has), false);
  assert.equal(selectorMatches(":root:not([data-theme=dark])", has), true);
  assert.equal(selectorMatches("[data-theme=dark] a", has), false);
});

test("purge: build keeps used rules, drops the rest, keeps used keyframes", async () => {
  const { css, stats } = await build({ minify: true, purge: { raw: ['<main><button>Save</button><progress></progress></main>'] } });
  assert.match(css, /\bbutton\b/);
  assert.match(css, /@keyframes progress-indeterminate/);
  assert.doesNotMatch(css, /[},]\s*table\b/, "no table selectors");
  assert.doesNotMatch(css, /dialog/);
  assert.doesNotMatch(css, /@keyframes modal/);
  assert.ok(stats.selectorsAfter < stats.selectorsBefore / 2);
});

test("purge: content globs, safelist, unused variables", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pico-purge-"));
  fs.writeFileSync(path.join(dir, "page.html"), "<article><h1>Hi</h1></article>");
  fs.writeFileSync(path.join(dir, "app.css"), ".x { color: var(--pico-del-color) }");
  const { css } = await build({ minify: true, purge: { content: ["*.html", "*.css"], cwd: dir, safelist: ["table"], variables: true } });
  assert.match(css, /article/);
  assert.match(css, /[},]\s*table\b/, "safelisted");
  assert.match(css, /--pico-del-color/, "variables used by your own CSS are kept");
  assert.doesNotMatch(css, /--pico-range-thumb-color/);
});

// ---------------------------------------------------------------------------
// Options

test("layer: one named layer around everything after @charset", async () => {
  const { css } = await build({ layer: true, minify: true });
  assert.match(css, /^@charset "UTF-8";\/\*![\s\S]*?\*\/@layer pico\{/);
  const named = await build({ layer: "vendor.pico", minify: true });
  assert.match(named.css, /@layer vendor\.pico\{/);
});

test("conditional with a custom scope", async () => {
  const { css } = await build({ scope: ".prose", conditional: true });
  assert.match(css, /\.prose details summary/);
  assert.doesNotMatch(css, /\.pico /);
});

test("breakpoints: query, container width and root font size", async () => {
  const { css } = await build({ breakpoints: { md: { breakpoint: "800px", viewport: "740px", rootFontSize: "110%" } } });
  assert.match(css, /@media \(min-width: 800px\) \{\s*:root,\s*:host \{\s*--pico-font-size: 110%;/);
  assert.match(css, /@media \(min-width: 800px\) \{\s*\.container \{\s*max-width: 740px;/);
  assert.doesNotMatch(css, /768px/);
});

test("toggles: transitions, !important, prefix", async () => {
  const a = await build({ transitions: false });
  assert.doesNotMatch(a.css, /^\s*transition:/m);
  const b = await build({ important: false });
  assert.equal((b.css.match(/!important/g) || []).length, 7, "only reduce-motion keeps !important");
  const c = await build({ prefix: "--ui-", minify: true });
  assert.doesNotMatch(c.css, /--pico-/);
  assert.match(c.css, /var\(--ui-primary\)/);
});

test("modules can be turned off", async () => {
  const { css } = await build({ modules: { "components/modal": false, "components/popover": false } });
  assert.doesNotMatch(css, /dialog/);
  assert.doesNotMatch(css, /--pico-modal-/);
  assert.doesNotMatch(css, /popover/);
});

test("modern target: oklch colors, no hex in the color schemes", async () => {
  const { css } = await build({ target: "modern" });
  assert.match(css, /--pico-primary: oklch\(52\.9% 0\.1254 242\.05\);/);
  assert.match(css, /--pico-muted-border-color: oklch\(/);
  assert.match(css, /--pico-primary-underline: oklch\([^)]* \/ 0\.5\);/);
});

// ---------------------------------------------------------------------------
// Themes

test("seed theme: the seed is the light primary, inverse has contrast", async () => {
  const { css } = await build({ theme: "#7c3aed" });
  assert.match(css, /--pico-primary: #7c3aed;/);
  const bg = /--pico-primary-background: (#[0-9a-f]+);/.exec(css)[1];
  const inv = /--pico-primary-inverse: (#[0-9a-f]+);/.exec(css)[1];
  assert.ok(contrast(parseHex(bg), parseHex(inv)) >= 4.5, `${inv} on ${bg}`);
});

test("seed theme: light seeds get dark button text", async () => {
  const { css } = await build({ theme: "#facc15" });
  assert.match(css, /--pico-primary-inverse: #000;/);
});

test("seed theme: wide-gamut colors get a fallback and an @supports override", async () => {
  const { css } = await build({ theme: "oklch(70% 0.25 330)" });
  assert.match(css, /@supports \(color: oklch\(0% 0 0\)\)/);
  const legacy = /--pico-primary-hover: (#[0-9a-f]+);/.exec(css)[1];
  assert.ok(inGamut(parseHex(legacy)));
});

test("unknown theme and bad options fail clearly", async () => {
  await assert.rejects(build({ theme: "nope" }), /Unknown theme "nope"/);
  await assert.rejects(build({ target: "future" }), /Unknown target/);
  await assert.rejects(build({ breakpoints: { huge: {} } }), /Unknown breakpoint/);
});
