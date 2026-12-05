// Color folding.
//
// Pico's source expresses colors the modern way: OKLCH palette tokens
// (var(--pico-color-azure-550)), color-mix() and relative colors. This
// transform evaluates those expressions at build time:
//
//   target "compat" (default): legacy hex/rgb()/rgba(), identical to the
//     values Pico v2 shipped. A color outside the sRGB gamut gets a
//     gamut-mapped legacy value plus an @supports (color: oklch()) override,
//     so old browsers still get a close color and new ones get the real one.
//   target "modern": oklch() everywhere a color was computed.
//
// Expressions that reference runtime values (e.g. var(--pico-primary))
// are left untouched for the browser to evaluate.

import { evaluateColor, formatLegacy, formatOklch, quantize, inGamut, gamutMap, parseColor } from "../color.js";
import { matchParen } from "../selectors.js";

export function loadPalette(nodes) {
  const raw = new Map();
  const visit = (list) => {
    for (const n of list) {
      if (n.type === "decl" && n.prop.startsWith("--pico-color-")) raw.set(n.prop, n.value);
      if (n.children) visit(n.children);
    }
  };
  visit(nodes);
  const resolved = new Map();
  const lookup = (name, seen = new Set()) => {
    if (resolved.has(name)) return resolved.get(name);
    if (!raw.has(name) || seen.has(name)) return undefined;
    seen.add(name);
    const c = evaluateColor(raw.get(name), (n) => lookup(n, seen));
    if (c) resolved.set(name, c);
    return c ?? undefined;
  };
  for (const name of raw.keys()) lookup(name);
  return resolved;
}

const FN = /^(color-mix|rgba?|oklch|oklab|var)\(/i;

// Find foldable color expressions in a value and replace them.
export function foldValue(value, { palette, target, onWide }) {
  let out = "";
  let k = 0;
  let wide = false;
  let wideOut = "";
  while (k < value.length) {
    const ch = value[k];
    // Copy strings verbatim.
    if (ch === '"' || ch === "'") {
      let j = k + 1;
      while (j < value.length && value[j] !== ch) j += value[j] === "\\" ? 2 : 1;
      out += value.slice(k, j + 1);
      wideOut += value.slice(k, j + 1);
      k = j + 1;
      continue;
    }
    const rest = value.slice(k);
    if (/^url\(/i.test(rest)) {
      const end = matchParen(value, k + 3);
      out += value.slice(k, end + 1);
      wideOut += value.slice(k, end + 1);
      k = end + 1;
      continue;
    }
    const m = FN.exec(rest);
    const boundary = k === 0 || /[\s,(/]/.test(value[k - 1]);
    if (m && boundary) {
      const end = matchParen(value, k + m[0].length - 1);
      const expr = value.slice(k, end + 1);
      const folded = foldExpr(m[1].toLowerCase(), expr, palette, target);
      if (folded) {
        out += folded.legacy ?? folded.value;
        wideOut += folded.value;
        if (folded.legacy) wide = true;
        k = end + 1;
        continue;
      }
      // Not foldable as a whole: recurse into the arguments.
      const open = k + m[0].length;
      const inner = foldValue(value.slice(open, end), { palette, target, onWide: () => (wide = true) });
      out += value.slice(k, open) + inner.value + ")";
      wideOut += value.slice(k, open) + inner.wideValue + ")";
      k = end + 1;
      continue;
    }
    out += ch;
    wideOut += ch;
    k++;
  }
  if (wide && onWide) onWide(wideOut);
  return { value: out, wideValue: wideOut };
}

function foldExpr(fn, expr, palette, target) {
  // Plain legacy literals are kept as written.
  if ((fn === "rgb" || fn === "rgba") && !/^rgba?\(\s*from\s/i.test(expr)) return null;
  if (fn === "var" && !/^var\(\s*--pico-color-/.test(expr)) return null;
  let color;
  try {
    color = evaluateColor(expr, (name) => {
      const c = palette.get(name);
      // Palette colors are 8-bit sRGB in compat output, unless they are
      // wide-gamut (custom themes), which keep full precision.
      return c && target === "compat" && inGamut(c, 0.5 / 255) ? quantize(c) : c;
    });
  } catch {
    return null;
  }
  if (!color) return null;
  if (target === "modern") return { value: formatOklch(color) };
  // A literal oklch()/oklab() is quantized like a hex would be.
  const literal = fn === "oklch" || fn === "oklab";
  // Within half an 8-bit step of the sRGB gamut counts as in gamut.
  if (!inGamut(color, 0.5 / 255)) {
    return { value: formatOklch(color), legacy: formatLegacy(quantize(gamutMap(color))) };
  }
  return { value: formatLegacy(literal ? quantize(color) : color) };
}

// Walk the tree, folding every declaration. In compat mode, declarations
// with out-of-gamut colors get an @supports override after their rule.
export function foldColors(nodes, { palette, target }) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "rule") {
      const wideDecls = [];
      const children = [];
      for (const c of node.children) {
        if (c.type === "decl" && c.keepVars) children.push(c);
        else if (c.type === "decl") {
          let wideValue = null;
          const { value } = foldValue(c.value, { palette, target, onWide: (v) => (wideValue = v) });
          children.push({ ...c, value });
          if (wideValue && wideValue !== value) wideDecls.push({ ...c, value: wideValue });
        } else if (c.children) children.push(...foldColors([c], { palette, target }));
        else children.push(c);
      }
      out.push({ ...node, children });
      if (wideDecls.length) {
        out.push({
          type: "atrule",
          name: "supports",
          params: "(color: oklch(0% 0 0))",
          children: [{ type: "rule", selector: node.selector, children: wideDecls }],
        });
      }
    } else if (node.type === "atrule" && node.children) {
      if (node.name === "keyframes") {
        out.push({ ...node, children: foldColors(node.children, { palette, target }) });
      } else out.push({ ...node, children: foldColors(node.children, { palette, target }) });
    } else out.push(node);
  }
  return out;
}

export { parseColor };
