# Migrating from Pico CSS v2

## If you use the CSS files (CDN, npm, copied file)

Point the URL at this package. File names are unchanged:

```diff
- https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.conditional.min.css
+ https://cdn.jsdelivr.net/gh/jtarleton/pico-reloaded@v3.0.0-alpha.1/css/pico.conditional.min.css
```

If you use Subresource Integrity (`integrity="sha384-…"`), update the hash,
because the banner comment and the new popover rules change the bytes:

```sh
curl -s <url> | openssl dgst -sha384 -binary | openssl base64 -A
```

Nothing else changes: the same rules, the same `--pico-*` variables, the
same classes and the same `data-theme` behavior.

Optional next steps:

- `*.layered.css` puts Pico in `@layer pico`, so your unlayered CSS always wins.
  Read [Cascade layers](README.md#cascade-layers) first: rules of yours that
  used to lose to Pico will start winning.
- Build only what you use: `pico build --conditional --purge "templates/**/*.twig"`.

## If you used Pico's Sass

The Sass source is gone. `src/` is plain CSS and the `pico` compiler replaces
`@use "pico" with (...)`. Each setting maps to an option:

| Pico v2 Sass | Compiler option | CLI |
| --- | --- | --- |
| `$theme-color: "jade"` | `theme: "jade"` (or any color: `"#7c3aed"`) | `--theme jade` |
| `$parent-selector: ".pico"` | `conditional: true` / `scope: ".pico"` | `--conditional` / `--scope .x` |
| `$enable-classes: false` + `$enable-semantic-container: true` | `classless: true` | `--classless` |
| `$enable-semantic-container` | `semanticContainer` | |
| `$enable-viewport: false` | `fluid: true` (or `viewport: false`) | `--fluid` |
| `$enable-responsive-typography` | `responsiveTypography` | `--no-responsive-typography` |
| `$enable-responsive-spacings` | `responsiveSpacings` | `--responsive-spacings` |
| `$enable-transitions` | `transitions` | `--no-transitions` |
| `$enable-important` | `important` | `--no-important` |
| `$css-var-prefix` | `prefix` | `--prefix --ui-` |
| `$breakpoints` | `breakpoints: { md: { breakpoint, viewport, rootFontSize } }` | `--breakpoint md=800px:740px:110%` |
| `$modules: ("components/modal": false)` | `modules: { "components/modal": false }` | `--no-module components/modal` |
| `@use "pico/scss/colors"` utilities | `entry: "colors"` | |

The six prebuilt combinations (default, classless, fluid classless,
conditional and their mixes) are tested to match v2 exactly for all 20 themes.

### Small differences in rarely used settings

- **`transitions: false`** removes every `transition*` declaration. v2 removed
  only the declarations wrapped in `@if $enable-transitions`, so the two
  outputs can differ in detail.
- **`important: false`** removes every `!important` except in the reduced-motion
  rules. v2 removed only the ones wrapped in `@if $enable-important`.
- **`$semantic-root-element`** (a root other than `body` for semantic containers)
  is not an option. Use your own entry file and edit `layout/landmarks.css`.
- **Color utility settings** (`$css-class-prefix`, `"export-as": rgb | hsl`,
  turning shades on or off) are not options. `pico.colors.css` is generated as v2
  shipped it, and `--target modern` writes its palette in `oklch()`.
- **Breakpoints can be changed but not removed.**

## Behavior that is new in the default files

Only one: `[popover]` elements are now styled (card surface; `ul`/`menu`
popovers as menus; placed under their button where anchor positioning exists).
If you already style popovers yourself and don't want Pico's, build with
`--no-module components/popover`, or `--compat v2` for v2's rule set exactly.
