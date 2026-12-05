// Smaller transforms: scope (parent selector), custom media, breakpoints,
// transitions/!important toggles, CSS variable prefix and cascade layers.
import { splitTopLevel } from "../parse.js";

// ---------------------------------------------------------------------------
// Scope: "&" in a selector marks where the conditional parent selector goes.
//   "& details summary"  ->  "details summary"        (no scope)
//   "& details summary"  ->  ".pico details summary"  (scope ".pico")

export function applyScope(nodes, scope) {
  return nodes.map((node) => {
    if (node.type === "rule") {
      const selector = splitTopLevel(node.selector)
        .map((s) => replaceAmp(s, scope))
        .join(", ");
      return { ...node, selector, children: applyScope(node.children, scope) };
    }
    if (node.type === "atrule" && node.children && node.name !== "keyframes") {
      return { ...node, children: applyScope(node.children, scope) };
    }
    return node;
  });
}

function replaceAmp(sel, scope) {
  let out = "";
  let inAttr = false;
  let quote = null;
  for (let k = 0; k < sel.length; k++) {
    const ch = sel[k];
    if (quote) {
      out += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (inAttr && (ch === '"' || ch === "'")) quote = ch;
    if (ch === "[") inAttr = true;
    if (ch === "]") inAttr = false;
    if (ch === "&" && !inAttr) {
      if (scope) out += scope;
      else while (sel[k + 1] === " ") k++;
      continue;
    }
    out += ch;
  }
  return out.trim();
}

// ---------------------------------------------------------------------------
// Custom media (@custom-media, CSS Media Queries Level 5) and breakpoints.

export const DEFAULT_BREAKPOINTS = {
  sm: { breakpoint: "576px", viewport: "510px", rootFontSize: "106.25%" },
  md: { breakpoint: "768px", viewport: "700px", rootFontSize: "112.5%" },
  lg: { breakpoint: "1024px", viewport: "950px", rootFontSize: "118.75%" },
  xl: { breakpoint: "1280px", viewport: "1200px", rootFontSize: "125%" },
  xxl: { breakpoint: "1536px", viewport: "1450px", rootFontSize: "131.25%" },
};

// Resolve @custom-media. Breakpoint overrides change the --pico-<key>
// queries, and the container widths / root font sizes inside them.
export function resolveCustomMedia(nodes, breakpoints = {}) {
  const defs = new Map();
  const collect = (list) =>
    list.filter((n) => {
      if (n.type === "atrule" && n.name === "custom-media") {
        const m = /^(--[\w-]+)\s+(.*)$/s.exec(n.params);
        if (!m) throw new Error(`Invalid @custom-media: ${n.params}`);
        defs.set(m[1], m[2].trim());
        return false;
      }
      return true;
    });
  nodes = collect(nodes);

  const subst = new Map(); // custom media name -> { from -> to } value map
  for (const [key, override] of Object.entries(breakpoints)) {
    const name = `--pico-${key}`;
    const base = DEFAULT_BREAKPOINTS[key];
    if (!base) throw new Error(`Unknown breakpoint "${key}" (expected ${Object.keys(DEFAULT_BREAKPOINTS).join(", ")})`);
    if (override.breakpoint) defs.set(name, `(min-width: ${override.breakpoint})`);
    const map = {};
    if (override.viewport) map[base.viewport] = override.viewport;
    if (override.rootFontSize) map[base.rootFontSize] = override.rootFontSize;
    subst.set(name, map);
  }

  const walk = (list, values) =>
    list.map((n) => {
      if (n.type === "atrule" && n.name === "media" && n.children) {
        let inner = values;
        const params = n.params.replace(/\((--[\w-]+)\)/g, (all, name) => {
          if (!defs.has(name)) throw new Error(`Undefined custom media ${name}`);
          if (subst.has(name)) inner = { ...values, ...subst.get(name) };
          return defs.get(name);
        });
        return { ...n, params, children: walk(n.children, inner) };
      }
      if (n.type === "decl" && values[n.value] !== undefined) return { ...n, value: values[n.value] };
      if (n.children) return { ...n, children: walk(n.children, values) };
      return n;
    });
  return walk(nodes, {});
}

// ---------------------------------------------------------------------------
// Toggles

export function removeTransitions(nodes) {
  return nodes
    .map((n) => {
      if (n.type === "decl" && /^transition(-|$)/.test(n.prop)) return null;
      if (n.children) return { ...n, children: removeTransitions(n.children) };
      return n;
    })
    .filter(Boolean);
}

// Remove !important, except in the given modules (reduce-motion needs it).
export function removeImportant(nodes, keepModules = ["utilities/reduce-motion"]) {
  return nodes.map((n) => {
    if (n.module && keepModules.includes(n.module)) return n;
    if (n.type === "decl" && n.important) return { ...n, important: false };
    if (n.children) return { ...n, children: removeImportant(n.children, keepModules) };
    return n;
  });
}

// Rename the CSS variable prefix (--pico- by default).
export function renamePrefix(nodes, prefix) {
  if (!prefix || prefix === "--pico-") return nodes;
  if (!prefix.startsWith("--")) throw new Error(`The variable prefix must start with "--" (got "${prefix}")`);
  const re = /--pico-/g;
  return nodes.map((n) => {
    if (n.type === "decl") return { ...n, prop: n.prop.replace(re, prefix), value: n.value.replace(re, prefix) };
    if (n.type === "rule") return { ...n, selector: n.selector.replace(re, prefix), children: renamePrefix(n.children, prefix) };
    if (n.type === "atrule" && n.children) return { ...n, params: n.params.replace(re, prefix), children: renamePrefix(n.children, prefix) };
    return n;
  });
}

// ---------------------------------------------------------------------------
// Cascade layer: wrap everything (except @charset/@import/license) in one
// named layer. A single layer keeps Pico's internal cascade identical to
// the unlayered build; only its relation to the page's own CSS changes.

export function wrapInLayer(nodes, name) {
  const head = [];
  const body = [];
  for (const n of nodes) {
    const isHead =
      (n.type === "atrule" && (n.name === "charset" || n.name === "import")) ||
      (n.type === "comment" && n.text.startsWith("!") && body.length === 0);
    (isHead && body.length === 0 ? head : body).push(n);
  }
  return [...head, { type: "atrule", name: "layer", params: name, children: body }];
}
