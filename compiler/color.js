// Color math for the compiler: parsing, OKLCH <-> sRGB conversion,
// gamut mapping, CSS color-mix()/relative color folding and formatting.
//
// Internally a color is { r, g, b, alpha } with r/g/b in sRGB 0..1
// (not clamped: out-of-gamut values are kept until formatting).

// ---------------------------------------------------------------------------
// Conversions

const toLinear = (c) => {
  const a = Math.abs(c);
  return a <= 0.04045 ? c / 12.92 : Math.sign(c) * ((a + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c) => {
  const a = Math.abs(c);
  return a <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * a ** (1 / 2.4) - 0.055);
};

export function srgbToOklab({ r, g, b }) {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToSrgb({ L, a, b }) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

export function toOklch(color) {
  const { L, a, b } = srgbToOklab(color);
  const C = Math.sqrt(a * a + b * b);
  let H = (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H: C < 1e-4 ? 0 : H, alpha: color.alpha ?? 1 };
}

export function fromOklch({ L, C, H, alpha = 1 }) {
  const rad = (H * Math.PI) / 180;
  return { ...oklabToSrgb({ L, a: C * Math.cos(rad), b: C * Math.sin(rad) }), alpha };
}

export function inGamut({ r, g, b }, eps = 1e-6) {
  return [r, g, b].every((c) => c >= -eps && c <= 1 + eps);
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const clip = (c) => ({ r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b), alpha: c.alpha ?? 1 });

function deltaEOK(c1, c2) {
  const a = srgbToOklab(c1);
  const b = srgbToOklab(c2);
  return Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);
}

// CSS Color 4 gamut mapping: reduce OKLCH chroma until the clipped color
// is within a just-noticeable difference of the unclipped one.
export function gamutMap(color) {
  if (inGamut(color)) return clip(color);
  const lch = toOklch(color);
  if (lch.L >= 1) return { r: 1, g: 1, b: 1, alpha: color.alpha ?? 1 };
  if (lch.L <= 0) return { r: 0, g: 0, b: 0, alpha: color.alpha ?? 1 };
  let lo = 0;
  let hi = lch.C;
  const JND = 0.02;
  let current = fromOklch({ ...lch });
  while (hi - lo > 0.0001) {
    const C = (lo + hi) / 2;
    current = fromOklch({ ...lch, C });
    if (inGamut(current)) {
      lo = C;
      continue;
    }
    const clipped = clip(current);
    if (deltaEOK(clipped, current) < JND) return clipped;
    hi = C;
  }
  return clip(fromOklch({ ...lch, C: lo }));
}

// Quantize to 8-bit sRGB channels (what a hex color can express).
export function quantize(c) {
  const q = (x) => Math.round(clamp01(x) * 255) / 255;
  return { r: q(c.r), g: q(c.g), b: q(c.b), alpha: c.alpha ?? 1 };
}

// ---------------------------------------------------------------------------
// Parsing color literals

const NAMED = { black: "#000", white: "#fff", transparent: "#0000" };

function parseNumber(token, scale = 1) {
  token = token.trim();
  if (token === "none") return 0;
  if (token.endsWith("%")) return (parseFloat(token) / 100) * scale;
  return parseFloat(token);
}

export function parseHex(hex) {
  let h = hex.replace("#", "");
  if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) return null;
  const n = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), alpha: h.length === 8 ? n(6) : 1 };
}

// Split "a b c / d" into channels and alpha (also accepts commas).
function channels(args) {
  const [main, alpha] = args.split("/");
  const parts = main.includes(",") ? main.split(",") : main.trim().split(/\s+/);
  return { parts: parts.map((p) => p.trim()).filter(Boolean), alpha: alpha?.trim() };
}

// Parse a self-contained color literal. Returns null if not a color.
export function parseColor(text) {
  text = text.trim();
  if (NAMED[text.toLowerCase()]) return parseHex(NAMED[text.toLowerCase()]);
  if (text.startsWith("#")) return parseHex(text);
  const fn = /^(rgba?|oklch|oklab)\((.*)\)$/is.exec(text);
  if (!fn) return null;
  const name = fn[1].toLowerCase();
  const { parts, alpha: alphaToken } = channels(fn[2]);
  let alpha = 1;
  if (name === "rgba" && parts.length === 4) alpha = parseNumber(parts.pop());
  if (alphaToken !== undefined) alpha = parseNumber(alphaToken);
  if (parts.length !== 3) return null;
  if (name.startsWith("rgb")) {
    const [r, g, b] = parts.map((p) => parseNumber(p, 255) / 255);
    return { r, g, b, alpha };
  }
  if (name === "oklch") {
    const L = parseNumber(parts[0], 1);
    const C = parseNumber(parts[1], 0.4);
    const H = parseFloat(parts[2]) || 0;
    return fromOklch({ L, C, H, alpha });
  }
  const L = parseNumber(parts[0], 1);
  const a = parseNumber(parts[1], 0.4);
  const b = parseNumber(parts[2], 0.4);
  return { ...oklabToSrgb({ L, a, b }), alpha };
}

// ---------------------------------------------------------------------------
// Formatting

const trim = (n, digits) => {
  const s = n.toFixed(digits);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
};

// Sass-compatible legacy formatting: hex when every channel is an 8-bit
// integer and the color is opaque, rgb() for fractional channels,
// rgba() with alpha. Channels keep up to 2 decimals (Sass mixes produce
// halves and quarters).
export function formatLegacy(c, { shortHex = true } = {}) {
  const ch = [c.r, c.g, c.b].map((x) => Math.round(clamp01(x) * 255 * 100) / 100);
  const alpha = Math.round((c.alpha ?? 1) * 100000) / 100000;
  const integral = ch.every((x) => Number.isInteger(x));
  if (alpha >= 1 && integral) {
    let hex = ch.map((x) => x.toString(16).padStart(2, "0")).join("");
    if (shortHex && /^(.)\1(.)\2(.)\3$/.test(hex)) hex = hex[0] + hex[2] + hex[4];
    return "#" + hex;
  }
  const list = ch.map((x) => trim(x, 2)).join(", ");
  return alpha >= 1 ? `rgb(${list})` : `rgba(${list}, ${trim(alpha, 5)})`;
}

// OKLCH formatting. Precision is chosen so that every 8-bit sRGB color
// round-trips exactly (verified by the test suite).
export function formatOklch(c) {
  const { L, C, H, alpha } = toOklch(c);
  const l = trim(L * 100, 3) + "%";
  const cc = trim(C, 5);
  const h = C < 0.00002 ? "0" : trim(H, 2);
  const a = Math.round(alpha * 100000) / 100000;
  return `oklch(${l} ${cc} ${h}${a < 1 ? " / " + trim(a, 5) : ""})`;
}

// ---------------------------------------------------------------------------
// Folding color expressions.
//
// Supported (all standard CSS):
//   #hex, rgb(), rgba(), oklch(), oklab(), black/white/transparent
//   var(--name)                       resolved through `lookup`
//   color-mix(in srgb, A [p%], B [q%])
//   rgb(from <color> r g b / <alpha>) relative color, alpha change only
//   oklch(from <color> l c h [/ a])   relative color with calc() on l/c/h
//
// `lookup(name)` returns a color (or undefined). Returns null when the
// expression is not a foldable color.

import { splitTopLevel } from "./parse.js";

export function evaluateColor(expr, lookup = () => undefined) {
  expr = expr.trim();
  const v = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.*))?\)$/s.exec(expr);
  if (v) {
    const hit = lookup(v[1]);
    if (hit) return hit;
    return v[2] ? evaluateColor(v[2], lookup) : null;
  }
  const mix = /^color-mix\(\s*in\s+(srgb|oklch|oklab)\s*,(.*)\)$/is.exec(expr);
  if (mix) {
    const [a, b] = splitTopLevel(mix[2]);
    const pa = pct(a);
    const pb = pct(b);
    const ca = evaluateColor(pa.color, lookup);
    const cb = evaluateColor(pb.color, lookup);
    if (!ca || !cb) return null;
    let wa = pa.p;
    let wb = pb.p;
    if (wa === undefined && wb === undefined) wa = wb = 0.5;
    else if (wa === undefined) wa = 1 - wb;
    else if (wb === undefined) wb = 1 - wa;
    const sum = wa + wb;
    return mixColors(ca, cb, wa / sum, mix[1].toLowerCase(), Math.min(1, sum));
  }
  const rel = /^(rgb|oklch)\(\s*from\s+(.*)\)$/is.exec(expr);
  if (rel) return relative(rel[1].toLowerCase(), rel[2], lookup);
  return parseColor(expr);
}

function pct(part) {
  const m = /^(.*?)\s+([\d.]+)%$/s.exec(part.trim()) || /^([\d.]+)%\s+(.*)$/s.exec(part.trim());
  if (!m) return { color: part.trim() };
  return /^[\d.]+$/.test(m[1]) ? { color: m[2], p: +m[1] / 100 } : { color: m[1], p: +m[2] / 100 };
}

// Premultiplied interpolation, as specified by CSS color-mix().
export function mixColors(a, b, wa, space = "srgb", alphaMultiplier = 1) {
  const wb = 1 - wa;
  const alpha = a.alpha * wa + b.alpha * wb;
  if (space === "srgb") {
    const ch = (k) => (alpha === 0 ? 0 : (a[k] * a.alpha * wa + b[k] * b.alpha * wb) / alpha);
    return { r: ch("r"), g: ch("g"), b: ch("b"), alpha: alpha * alphaMultiplier };
  }
  const la = srgbToOklab(a);
  const lb = srgbToOklab(b);
  const ch = (k) => (alpha === 0 ? 0 : (la[k] * a.alpha * wa + lb[k] * b.alpha * wb) / alpha);
  return { ...oklabToSrgb({ L: ch("L"), a: ch("a"), b: ch("b") }), alpha: alpha * alphaMultiplier };
}

function relative(space, rest, lookup) {
  // rest: "<origin> c1 c2 c3 [/ alpha]" where origin may contain spaces.
  const tokens = splitTopLevel(rest, " ").filter(Boolean);
  // Origin is the first token (var(), a function or a hex).
  const origin = evaluateColor(tokens[0], lookup);
  if (!origin) return null;
  const restTokens = tokens.slice(1).join(" ");
  const [chText, alphaText] = restTokens.split("/").map((s) => s?.trim());
  const chs = splitTopLevel(chText, " ").filter(Boolean);
  if (chs.length !== 3) return null;
  if (space === "rgb") {
    const env = { r: origin.r * 255, g: origin.g * 255, b: origin.b * 255, alpha: origin.alpha };
    const [r, g, b] = chs.map((t) => calcToken(t, env) / 255);
    const alpha = alphaText === undefined ? origin.alpha : calcToken(alphaText, env);
    return { r, g, b, alpha };
  }
  const o = toOklch(origin);
  const env = { l: o.L, c: o.C, h: o.H, alpha: origin.alpha };
  const [L, C, H] = chs.map((t) => calcToken(t, env));
  const alpha = alphaText === undefined ? origin.alpha : calcToken(alphaText, env);
  return fromOklch({ L, C: Math.max(0, C), H, alpha });
}

// Evaluate a channel keyword, number, percentage or calc() expression.
function calcToken(token, env) {
  token = token.trim();
  if (token in env) return env[token];
  if (/^-?[\d.]+%$/.test(token)) return parseFloat(token) / 100;
  if (/^-?[\d.]+$/.test(token)) return parseFloat(token);
  const m = /^calc\((.*)\)$/s.exec(token);
  if (!m) throw new Error(`Cannot evaluate color channel "${token}"`);
  const js = m[1].replace(/[a-z]+/g, (k) => {
    if (!(k in env)) throw new Error(`Unknown channel "${k}" in ${token}`);
    return `(${env[k]})`;
  });
  if (!/^[\d\s.+\-*/()e]+$/.test(js)) throw new Error(`Unsafe calc() in ${token}`);
  return Function(`"use strict";return (${js});`)();
}
