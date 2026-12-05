// @pico-color-utilities; -> .pico-color-<family>[-<shade>] and
// .pico-background-<family>[-<shade>] classes for every palette color,
// in palette order (identical to Pico v2's pico.colors.css).
import { quantize } from "../color.js";

const FAMILY = /^--pico-color-([a-z]+)(?:-(\d+))?$/;
const SPECIAL = new Set(["light", "dark", "black", "white"]);

// Pico v2's rule (W3C brightness): light text on dark backgrounds.
export function foregroundFor(color) {
  const c = quantize(color);
  const brightness = Math.round((c.r * 255 * 299 + c.g * 255 * 587 + c.b * 255 * 114) / 1000);
  return brightness < 255 * 0.5 ? "light" : "dark";
}

export function generateColorUtilities(nodes, { palette }) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.name === "pico-color-utilities") {
      const names = [...palette.keys()].filter((n) => FAMILY.test(n) && !SPECIAL.has(FAMILY.exec(n)[1]));
      for (const name of names) {
        const cls = name.replace(/^--pico-color-/, "pico-color-");
        out.push({ type: "rule", selector: "." + cls, children: [decl("color", `var(${name})`)] });
      }
      for (const name of names) {
        const cls = name.replace(/^--pico-color-/, "pico-background-");
        out.push({
          type: "rule",
          selector: "." + cls,
          children: [decl("background-color", `var(${name})`), decl("color", `var(--pico-color-${foregroundFor(palette.get(name))})`)],
        });
      }
      continue;
    }
    if (node.children) out.push({ ...node, children: generateColorUtilities(node.children, { palette }) });
    else out.push(node);
  }
  return out;
}

// References to the palette variables are kept as var() (the palette ships
// alongside), so they are marked as not to be folded.
const decl = (prop, value) => ({ type: "decl", prop, value, important: false, keepVars: true });
