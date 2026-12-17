# Changelog

## 3.0.0-alpha.2

### Fixed
- Popover menus: a `<button>` in `<ul popover>` / `<menu popover>` had white
  text on the white menu. Menu items now take the menu's color
  (`--pico-popover-color`, or the text color), links and buttons alike, as
  in `details.dropdown`. Links in popover menus were primary-colored before.

## 3.0.0-alpha.1

A rewrite of Pico CSS v2.1.1's toolchain. The CSS it produces is
backward-compatible with v2.

### Rewritten
- **Plain CSS source** (`src/`) instead of Sass: an OKLCH palette, `color-mix()`,
  relative colors, `@custom-media`, and a few documented build directives.
- **Zero-dependency compiler** (`compiler/`, `pico` CLI, JS API) instead of
  Sass, PostCSS, autoprefixer and clean-css.

### Added
- `--theme <any CSS color>`: themes generated in OKLCH, with contrast-checked
  button text.
- Wide-gamut colors: a gamut-mapped fallback plus an `@supports (color: oklch())`
  override.
- `target: "modern"`: `oklch()` output.
- Cascade layers: `*.layered.css` and `--layer [name]`.
- `[popover]` styling (`components/popover`): menus and surfaces, anchor
  positioning with flip fallbacks, `@starting-style` transitions.
- Purge (`--purge`): removes rules your content can't match, unused
  `@keyframes` and, optionally, unused variables.
- Options for all of v2's Sass settings, plus `compat: "v2"`.
- Tests: all 119 v2 files rebuilt and compared; computed-style comparison
  against v2 in headless Chrome; a CI workflow.

### Fixed (v2 compatibility)
- `.min.css` files write `outline: none` as `outline: 0`, as v2's clean-css
  build did. The two aren't equivalent (Chrome computes `outline-width` as 3px
  vs 0), and sites were built against v2's `.min` files.

### Removed
- `scss/` and the Sass/PostCSS toolchain (see [MIGRATION.md](MIGRATION.md)).
- `css/postcss.config.js` (a build file, not CSS).
- The Pico CSS logo (not covered by the MIT license).
