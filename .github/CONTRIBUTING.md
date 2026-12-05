# Contributing to Pico Reloaded

Issues and pull requests are welcome at
[jtarleton/pico-reloaded](https://github.com/jtarleton/pico-reloaded).

## Ground rules

1. **Backward compatibility is a test, not a goal.** `npm test` rebuilds all
   119 CSS files Pico v2.1.1 shipped and compares them rule for rule. A change
   that alters v2 output is a breaking change and needs a very good reason.
2. **New features are additive.** Put them in a new module (see
   `src/components/popover.css`) and add it to `V3_MODULES` in
   `compiler/index.js`, so `compat: "v2"` can still produce the v2 rule set.
3. **Plain CSS first.** Source files are standard CSS. Build directives
   (`@pico-if`, `@pico-scheme`, `&` scope markers) are documented in the README.
4. **No runtime dependencies** for the compiler.

## Workflow

```sh
npm test               # unit + v2 golden tests (Node 22+)
npm run build          # regenerate css/ (commit it with your change)
npm run test:browser   # computed-style checks in headless Chrome
```
