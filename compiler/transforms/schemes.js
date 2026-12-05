// Color schemes and color themes.
//
// Source:
//   @pico-scheme light { --pico-color: ...; input:is(...) { ... } }
//   @pico-scheme dark  { ... }
//
// Output (identical to Pico v2):
//   [data-theme=light], :root:not([data-theme=dark]), :host(:not([data-theme=dark])) { ... }
//   @media only screen and (prefers-color-scheme: dark) {
//     :root:not([data-theme]), :host(:not([data-theme])) { ... }
//   }
//   [data-theme=dark] { ... }
//
// Themes (src/themes/colors.css) are written as:
//   @pico-theme azure {
//     @pico-scheme light { --pico-primary: var(--pico-color-azure-550); ... }
//     @pico-scheme dark  { ... }
//   }
// The selected theme's declarations replace the same properties in the
// scheme blocks (keeping their position), new ones are appended.

const SCHEME_SELECTORS = {
  light: ["[data-theme=light]", ":root:not([data-theme=dark])", ":host(:not([data-theme=dark]))"],
  darkAuto: [":root:not([data-theme])", ":host(:not([data-theme]))"],
  darkForced: ["[data-theme=dark]"],
};

import { splitTopLevel } from "../parse.js";

export function collectThemes(nodes) {
  const themes = {};
  for (const node of nodes) {
    if (node.type !== "atrule" || node.name !== "pico-theme") continue;
    const theme = {};
    for (const child of node.children ?? []) {
      if (child.type === "atrule" && child.name === "pico-scheme") {
        theme[child.params.trim()] = child.children.filter((c) => c.type === "decl");
      }
    }
    themes[node.params.trim()] = theme;
  }
  return themes;
}

function applyTheme(children, themeDecls) {
  if (!themeDecls) return children;
  const byProp = new Map(themeDecls.map((d) => [d.prop, d]));
  const used = new Set();
  const out = children.map((c) => {
    if (c.type === "decl" && byProp.has(c.prop)) {
      used.add(c.prop);
      return { ...byProp.get(c.prop) };
    }
    return c;
  });
  const extra = themeDecls.filter((d) => !used.has(d.prop)).map((d) => ({ ...d }));
  // Append after the last declaration.
  let last = -1;
  out.forEach((c, k) => c.type === "decl" && (last = k));
  out.splice(last + 1, 0, ...extra);
  return out;
}

function expandScheme(children, roots) {
  const decls = children.filter((c) => c.type !== "rule");
  const rules = children.filter((c) => c.type === "rule");
  const out = [];
  if (decls.some((d) => d.type === "decl")) out.push({ type: "rule", selector: roots.join(", "), children: decls });
  for (const rule of rules) {
    const selector = roots
      .flatMap((root) => splitTopLevel(rule.selector).map((s) => `${root} ${s}`))
      .join(", ");
    out.push({ ...rule, selector });
  }
  return out;
}

export function expandSchemes(nodes, theme) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.name === "pico-theme") continue;
    if (node.type === "atrule" && node.name === "pico-scheme") {
      const scheme = node.params.trim();
      const children = applyTheme(node.children, theme?.[scheme]);
      if (scheme === "light") out.push(...expandScheme(children, SCHEME_SELECTORS.light));
      else if (scheme === "dark") {
        out.push({
          type: "atrule",
          name: "media",
          params: "only screen and (prefers-color-scheme: dark)",
          children: expandScheme(structuredClone(children), SCHEME_SELECTORS.darkAuto),
        });
        out.push(...expandScheme(children, SCHEME_SELECTORS.darkForced));
      } else throw new Error(`Unknown @pico-scheme "${scheme}" (expected light or dark)`);
      continue;
    }
    if (node.children) out.push({ ...node, children: expandSchemes(node.children, theme) });
    else out.push(node);
  }
  return out;
}
