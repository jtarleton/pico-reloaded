# Pico Reloaded

A minimal CSS framework for semantic HTML, rewritten in **plain modern CSS**,
with a **zero-dependency compiler**. It's a fork of
[Pico CSS](https://picocss.com) v2.1.1 by Lucas Larroche, which is now archived.

- **Drop-in for Pico v2.** Same file names, same classes, same `--pico-*`
  variables, same output. The test suite rebuilds all 119 CSS files Pico v2.1.1
  shipped and compares them rule for rule, then renders a page with both in
  headless Chrome and compares every computed style.
- **Plain CSS source, no Sass.** OKLCH palette, `color-mix()`, relative colors,
  `@custom-media`. The compiler turns them into CSS every browser understands.
- **Modern CSS where it matters:** an optional cascade-layer build, native
  `[popover]` menus placed with anchor positioning, and OKLCH colors with
  automatic fallbacks.
- **A compiler that makes it yours:** any brand color as a theme, unused CSS
  removed from your templates, modules on/off, breakpoints, scope, layer.

```html
<!-- Exactly where Pico v2 was: -->
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/jtarleton/pico-reloaded@v3.0.0-alpha.1/css/pico.min.css" />
```

> Upgrading from Pico v2 CSS: change the URL. Upgrading from Pico v2 **Sass**:
> see [MIGRATION.md](MIGRATION.md) for the setting → option table.

---

## Contents

- [Prebuilt files](#prebuilt-files)
- [The compiler](#the-compiler)
- [What's new](#whats-new): [OKLCH colors](#oklch-colors-and-any-color-themes) ·
  [Cascade layers](#cascade-layers) · [Popovers](#popovers-and-anchor-positioning) ·
  [Purge](#remove-unused-css)
- [Customizing](#customizing)
- [How the source works](#how-the-source-works)
- [Backward compatibility](#backward-compatibility)
- [Browser support](#browser-support)
- [Development](#development)

## Prebuilt files

`css/` has every file Pico v2 shipped, under the same names, plus layered
versions:

| File | What it is |
| --- | --- |
| `pico.css` | Everything, with classes (`.container`, `.grid`, `.secondary`...) |
| `pico.classless.css` | No classes: `<header>`, `<main>`, `<footer>` in `<body>` are containers |
| `pico.fluid.classless.css` | Classless, full-width |
| `pico.conditional.css` | Styles apply only inside `.pico` |
| `pico.classless.conditional.<theme>.css` and the other `…<theme>.css` files | 19 more color themes for each version: amber, blue, cyan, fuchsia, green, grey, indigo, jade, lime, orange, pink, pumpkin, purple, red, sand, slate, violet, yellow, zinc (azure is the default) |
| `pico.colors.css` | The color palette as variables and `.pico-color-*` / `.pico-background-*` classes |
| `*.layered.css` | **New:** the same CSS inside `@layer pico` |
| `*.azure.css` | **New:** explicit names for the default theme (v2 had none, so such links 404'd) |

Each has a `.min.css` version. `pico.min.css` is 12.0 kB gzipped (Pico v2: 11.7 kB;
the difference is the new popover module).

```sh
npm install pico-reloaded         # css/, src/ and the `pico` command
```

## The compiler

The `pico` command builds exactly the CSS you want. It needs Node.js 22+ and has
no dependencies.

```sh
npx pico build --conditional --theme jade --minify -o public/pico.css
npx pico build --theme "#7c3aed" --layer --purge "templates/**/*.twig" --minify -o pico.css
npx pico build --classless --no-module components/modal --no-module components/tooltip
npx pico themes        # list the color themes
npx pico modules       # list the modules
npx pico --help        # every option
```

Or put the options in `pico.config.json` (or `pico.config.js`) and run
`pico build`:

```json
{
  "conditional": true,
  "theme": "#7c3aed",
  "layer": true,
  "minify": true,
  "out": "web/themes/custom/mytheme/css/pico.css",
  "purge": {
    "content": ["web/themes/custom/mytheme/templates/**/*.twig", "web/themes/custom/mytheme/js/**/*.js"],
    "safelist": ["dialog", "table"]
  }
}
```

From JavaScript:

```js
import { build } from "pico-reloaded/compiler";

const { css } = await build({ theme: "jade", classless: true, minify: true });
```

| Option | CLI | Default | |
| --- | --- | --- | --- |
| `theme` | `--theme` | `"azure"` | A theme name or **any CSS color** |
| `classless` | `--classless` | `false` | Pico v2's classless version |
| `fluid` | `--fluid` | `false` | Full-width semantic containers (with `classless`) |
| `conditional` / `scope` | `--conditional` / `--scope .prose` | `false` / `".pico"` | Only style inside a selector |
| `layer` | `--layer [name]` | `false` | Wrap in `@layer pico` (or your name) |
| `target` | `--target` | `"compat"` | `"modern"` writes `oklch()` colors |
| `purge` | `--purge <glob>` | `null` | `{ content, raw, safelist, keyframes, variables }` |
| `modules` | `--no-module <id>` | all on | e.g. `{ "components/modal": false }` |
| `breakpoints` | `--breakpoint md=800px:740px` | Pico v2's | `{ md: { breakpoint, viewport, rootFontSize } }` |
| `prefix` | `--prefix --ui-` | `"--pico-"` | CSS variable prefix |
| `transitions`, `important`, `responsiveTypography`, `responsiveSpacings` | `--no-transitions`... | as v2 | Pico v2's `$enable-*` settings |
| `compat` | `--compat v2` | | Leave out the modules v2 didn't have |
| `minify`, `banner` | `--minify`, `--no-banner` | | |

## What's new

### OKLCH colors and any-color themes

The palette (20 families × 19 shades) is authored in OKLCH in
[`src/colors/palette.css`](src/colors/palette.css). The color schemes refer to
it with standard CSS:

```css
@pico-scheme light {
  --pico-muted-border-color: color-mix(in srgb, var(--pico-color-slate-100), var(--pico-color-slate-50));
  --pico-primary-underline: rgb(from var(--pico-color-azure-550) r g b / 0.5);
}
```

The compiler evaluates these at build time:

- **`target: "compat"`** (default): hex/`rgb()`, identical to Pico v2's values,
  for every browser. Every OKLCH palette color converts back to the exact v2 hex.
- **`target: "modern"`**: `oklch()` values.
- **Colors outside sRGB** (a vivid OKLCH brand color, say) get a gamut-mapped
  fallback plus an override that browsers with OKLCH support use:

  ```css
  :root { --pico-primary-hover: #940090; }
  @supports (color: oklch(0% 0 0)) {
    :root { --pico-primary-hover: oklch(46.527% 0.21346 329.62); }
  }
  ```

**Any color as a theme.** `--theme "#7c3aed"` generates a 19-shade family in
OKLCH: it takes the lightness and chroma curve of the closest built-in family,
turns it to your hue, and anchors it so your exact color is one of the shades. It
then applies that family's light/dark mapping and picks black or white button
text by WCAG contrast.

### Cascade layers

`pico.layered.css`, `pico.conditional.layered.css`, etc. (or `--layer`) put
everything in **one** layer, `@layer pico`:

```html
<link rel="stylesheet" href="pico.layered.min.css" />
<style>
  /* Unlayered CSS beats Pico whatever the specificity. No more fighting
     `.pico a:not([role=button])` with longer selectors or !important. */
  a { color: rebeccapurple; }
</style>
```

To put Pico among your own layers, declare the order first:
`@layer reset, pico, components, utilities;`.

Why one layer and not `pico.base`, `pico.forms`...: inside Pico, later
lower-specificity rules sometimes rely on losing to earlier higher-specificity
ones (theme rules on `[data-theme] input` vs form rules on `input`). Sublayers
would flip those. A single layer keeps Pico's internal cascade exactly as it is.
The browser test checks that the layered build computes identically.

**Why layering is opt-in.** Layered CSS loses to *all* unlayered CSS, so on a
site written against Pico v2 (where a site rule like `a {}` lost to Pico's
`.pico a`), switching to the layered file changes which rule wins. Use it for
new work, or when you're ready to delete the overrides that existed only to beat
Pico's specificity. Also note `!important` reverses in layers: Pico's few
`!important` declarations (validation padding, reduced motion) beat your
unlayered `!important`.

### Popovers and anchor positioning

Native `[popover]` elements are styled as Pico surfaces. No JavaScript:

```html
<button popovertarget="actions">Actions</button>
<ul id="actions" popover>
  <li><a href="/edit">Edit</a></li>
  <li><a href="/share">Share</a></li>
  <li><button>Delete</button></li>
</ul>
```

- `<ul popover>` / `<menu popover>`: a menu like `details.dropdown`; links
  and buttons fill the row.
- Any other `[popover]` (e.g. `<article popover>`): a padded card surface.
- **Anchor positioning:** when the popover directly follows its button, it opens
  under the button and flips above or to the other side at the viewport edge
  (`position-area`, `position-try-fallbacks`, with `anchor-scope` so many
  menus on a page don't collide).
- **Fallbacks:** without anchor positioning, the popover opens centered (the
  native behavior). Without popover support, the content shows inline and stays
  readable. Fade/slide transitions use `@starting-style` and turn off under
  `prefers-reduced-motion`.
- Variables: `--pico-popover-background-color`, `-border-color`,
  `-box-shadow`, `-color`, `-hover-background-color`, `--pico-popover-offset`.

This is the only change to the default files: rules for `[popover]`, which Pico
v2 left unstyled. `compat: "v2"` leaves it out.

### Remove unused CSS

```sh
pico build --conditional --purge "templates/**/*.twig" --purge "js/**/*.js" --minify -o pico.css
```

Pico styles elements more than classes, so purging is about *which elements and
attributes your markup uses*. The purger scans your files for words and keeps a
selector if everything it needs could appear: element names, classes, ids,
attribute names and values (`[type=checkbox]` needs both). One alternative of
`:is()`/`:where()` is enough, and `:not()` never removes anything. Unused
`@keyframes` go too; `variables: true` also drops `--pico-*` variables that
nothing references (add your own CSS to `content` so the variables it uses are
kept).

For jamestarleton.com's homepage, the conditional build goes from 12.2 kB to
6.8 kB gzipped.

**CMS sites:** content entered in the CMS isn't in your templates. Add a sample
of it to `content`/`raw`, or `safelist` the elements editors use (`table`,
`blockquote`, `figure`...). Classes or attributes set by JavaScript must
appear in a scanned file.

## Customizing

1. **CSS variables** at runtime, as with v2:
   `:root { --pico-border-radius: 1rem; --pico-font-family: "Inter", sans-serif; }`.
2. **Compiler options** for everything v2 needed Sass for: theme, scope,
   breakpoints, modules, prefix.
3. **Your own entry file.** Copy [`src/pico.css`](src/pico.css), drop or reorder
   `@import`s, add your own modules, then `pico build --config` with
   `{ "entry": "./my-pico.css" }`.

## How the source works

`src/` is standard CSS. The compiler inlines `@import`s and resolves a few
build directives, all written in normal at-rule syntax:

| In the source | Meaning |
| --- | --- |
| `& details summary {…}` | `&` marks where the conditional scope goes: `details summary` normally, `.pico details summary` with `--conditional` |
| `@pico-if classes and module(components/dropdown) {…}` | Kept when true. Flags: `classes`, `semantic-container`, `viewport`, `transitions`, `important`, `responsive-typography`, `responsive-spacings`, `scoped`, `modern`, `dark-inverse-white` |
| `@pico-scheme light {…}` / `dark` | A color scheme; written out with Pico v2's selectors and media query |
| `@pico-theme jade {…}` | A color theme in [`src/themes/colors.css`](src/themes/colors.css) |
| `@media (--pico-md)` | Custom media, defined in [`src/breakpoints.css`](src/breakpoints.css) |
| `var(--pico-color-*)`, `color-mix()`, `rgb(from …)` | Folded into literal colors |
| `@pico-keep-classes {…}` | Not removed by the classless build (v2 compatibility) |
| `@pico-color-utilities;` | Generates the palette classes |

The classless build is computed: every selector that needs a class is removed,
`:not(.outline)` and similar parts are dropped, and `:where(input, .grid)` becomes
`:where(input)`. The source only marks the places where v2's classless
version differed structurally.

## Backward compatibility

What "drop-in" means here, and how it's checked:

- **Same output.** [`test/golden.test.js`](test/golden.test.js) builds each of the
  119 unminified files from the `@picocss/pico@2.1.1` package and compares them
  rule by rule with the originals in `test/golden/v2/`. Only formatting, comments
  and equivalent color notation may differ.
- **Same rendering.** [`test/browser/run.js`](test/browser/run.js) loads a page
  using every Pico component with v2's CSS and with the new CSS in headless
  Chrome, and compares every computed style of every element and pseudo-element
  in light and dark, at 400px and 1280px, across 6 variants (about 160,000
  values per run). `--site <url>` does the same on a live page that uses Pico v2
  from the CDN.
- **Additive only.** The default build is v2 plus the `[popover]` rules; a test
  asserts that every v2 rule is still there, unchanged and in order.

**Auditing a move to the layered build.** Layering changes which rule wins
wherever your CSS set something Pico also set with lower specificity. The site
mode finds every such place: it renders the page as served (Pico v2 from the
CDN) and again with this build, and lists each computed value that differs, by
element:

```sh
node test/browser/run.js --site-only --layered --site https://example.com/ \
  --new-map /themes/custom/mytheme/=../site/web/themes/custom/mytheme \
  --new-css ../site/web/themes/custom/mytheme/css/pico-layer.css
```

`--map PREFIX=DIR` serves root-relative files from a local tree on both sides
(the baseline branch), `--new-map` on the new side only (the branch you're
testing), `--new-css` adds a stylesheet the live page doesn't link yet, and
`--new-pico FILE` tests a given Pico file instead of a fresh build.

Differences from v2 you can opt into: `*.layered.css`, `target: "modern"`, and
the compiler toggles described in [MIGRATION.md](MIGRATION.md).

## Browser support

| Feature | Needs | Without it |
| --- | --- | --- |
| Default files | Same as Pico v2 | — |
| `*.layered.css` | `@layer` (Chrome 99, Safari 15.4, Firefox 97) | Use the unlayered files |
| `target: "modern"` | `oklch()` (Chrome 111, Safari 15.4, Firefox 113) | Use `compat` |
| Wide-gamut theme colors | `oklch()` | Gamut-mapped hex fallback (automatic) |
| Popover styling | Popover API (Baseline 2024) | Content shows inline |
| Popover anchoring | `position-area` + `anchor-scope` | Centered popover |
| Popover transitions | `@starting-style`, `allow-discrete` | Opens without animation |

## Development

```sh
npm test               # 144 tests: compiler units + all 119 v2 files
npm run build          # regenerate css/ from src/
npm run test:browser   # headless Chrome; add -- --site https://example.com/
```

Layout:

```
src/            plain-CSS source (entry: src/pico.css, src/pico.colors.css)
compiler/       parser, transforms, color math, purge (no dependencies)
bin/pico.js     CLI
css/            prebuilt files (generated, committed for CDN use)
test/           golden v2 files, unit tests, browser tests
```

## Credits and license

Pico CSS © 2019-2025 Lucas Larroche, MIT. Pico Reloaded changes © 2026 its
contributors, MIT. See [LICENSE.md](LICENSE.md). The Pico CSS name and logo
belong to its author and are not used to brand this fork.
