// Generate a full Pico color theme from one seed color, in OKLCH.
//
// 1. The built-in family whose hue is closest to the seed is the template.
// 2. A 19-shade family is built on the template's lightness/chroma curve,
//    re-anchored so the shade nearest the seed's lightness *is* the seed,
//    rotated to the seed's hue and scaled to its chroma.
// 3. The template's theme mapping (which shade is primary, hover, ...) is
//    reused, and the inverse (text on primary buttons) is whichever of
//    black/white has the higher WCAG contrast.
//
// Colors may fall outside sRGB (e.g. a vivid oklch() seed); the compat
// target then emits a gamut-mapped fallback plus an @supports override.

import { parseColor, evaluateColor, toOklch, fromOklch, quantize, gamutMap } from "./color.js";

const SHADES = [950, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200, 150, 100, 50];
const FAMILY = "custom";

export function isColorValue(value) {
  if (typeof value !== "string") return false;
  try {
    return Boolean(evaluateColor(value));
  } catch {
    return false;
  }
}

function familyOf(palette, name) {
  const out = {};
  for (const s of SHADES) {
    const c = palette.get(`--pico-color-${name}-${s}`);
    if (!c) return null;
    out[s] = toOklch(c);
  }
  return out;
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function luminance(c) {
  const q = quantize(gamutMap(c));
  const lin = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(q.r) + 0.7152 * lin(q.g) + 0.0722 * lin(q.b);
}

export function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

export function generateFamily(seedColor, palette, themes) {
  const seed = toOklch(seedColor);
  // Candidate templates: chromatic built-in families with a theme.
  let best = null;
  for (const name of Object.keys(themes)) {
    const fam = familyOf(palette, name);
    if (!fam) continue;
    const ref = fam[550];
    const chromatic = seed.C > 0.03;
    // Achromatic seeds use grey-ish families; chromatic seeds use hue distance.
    const score = chromatic ? hueDistance(ref.H, seed.H) + (ref.C < 0.03 ? 1000 : 0) : ref.C * 1000;
    if (!best || score < best.score) best = { name, fam, score };
  }
  const { fam, name: template } = best;

  // Anchor: the template shade with the closest lightness.
  let anchor = SHADES[0];
  for (const s of SHADES) if (Math.abs(fam[s].L - seed.L) < Math.abs(fam[anchor].L - seed.L)) anchor = s;
  const dL = seed.L - fam[anchor].L;
  const chromaScale = fam[anchor].C > 0.005 ? seed.C / fam[anchor].C : 1;
  const out = new Map();
  for (const s of SHADES) {
    const t = fam[s];
    // Lightness shift fades out with distance from the anchor (in steps).
    const steps = Math.abs(SHADES.indexOf(s) - SHADES.indexOf(anchor));
    const L = Math.min(0.99, Math.max(0.05, t.L + dL * Math.max(0, 1 - steps / 6)));
    const C = Math.max(0, t.C * chromaScale);
    const H = (seed.H + (t.H - fam[anchor].H) + 360) % 360;
    out.set(`--pico-color-${FAMILY}-${s}`, s === anchor ? { ...seedColor, alpha: 1 } : fromOklch({ L, C, H }));
  }
  out.set(`--pico-color-${FAMILY}`, out.get(`--pico-color-${FAMILY}-${anchor}`));
  return { palette: out, template };
}

export function seedTheme(value, { palette, themes }) {
  const seedColor = evaluateColor(value);
  if (!seedColor) throw new Error(`Invalid theme color "${value}"`);
  const { palette: generated, template } = generateFamily(seedColor, palette, themes);
  const all = new Map([...palette, ...generated]);
  const theme = {};
  for (const [scheme, decls] of Object.entries(themes[template])) {
    theme[scheme] = decls.map((d) => ({
      ...d,
      value: d.value.replace(new RegExp(`--pico-color-${template}-`, "g"), `--pico-color-${FAMILY}-`),
    }));
    // Pick the inverse color by contrast against the primary background.
    const bgDecl = theme[scheme].find((d) => d.prop === "--pico-primary-background");
    const bg = bgDecl && evaluateColor(bgDecl.value, (n) => all.get(n));
    if (bg) {
      const white = parseColor("#fff");
      const black = parseColor("#000");
      const inverse = contrast(bg, white) >= contrast(bg, black) ? "#fff" : "#000";
      for (const d of theme[scheme]) {
        if (d.prop === "--pico-primary-inverse") d.value = inverse;
        if (d.prop === "--pico-switch-thumb-box-shadow")
          d.value = inverse === "#000" ? "0 0 0.5rem rgba(0, 0, 0, 0.25)" : "0 0 0 rgba(0, 0, 0, 0)";
      }
    }
  }
  return { palette: generated, theme, template };
}
