// Normalize CSS for semantic comparison: formatting, comments, attribute
// quotes and color notation are ignored; rules, selectors, declarations,
// values and their order are not.
import { parse } from "../compiler/parse.js";
import { stringify, outsideStrings } from "../compiler/stringify.js";
import { parseColor } from "../compiler/color.js";

const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?)\([^()]*\)/g;

function canonColor(text) {
  const c = parseColor(text);
  if (!c) return text;
  const ch = [c.r, c.g, c.b].map((x) => +(x * 255).toFixed(2));
  return `rgba(${ch.join(",")},${+c.alpha.toFixed(5)})`;
}

function canonValue(value) {
  // Leave url("...") data URIs alone (strings are skipped by outsideStrings).
  return outsideStrings(value, (s) => s.replace(COLOR, canonColor));
}

function canonSelector(sel) {
  return sel.replace(/\[([\w-]+)([~|^$*]?=)"([\w-]+)"\]/g, "[$1$2$3]");
}

function walk(nodes) {
  return nodes
    .filter((n) => n.type !== "comment" && !(n.type === "atrule" && n.name === "charset"))
    .map((n) => {
      if (n.type === "decl") return { ...n, value: canonValue(n.value) };
      if (n.type === "rule") return { ...n, selector: canonSelector(n.selector), children: walk(n.children) };
      if (n.type === "atrule" && n.children) return { ...n, children: walk(n.children) };
      return n;
    });
}

export function normalize(css) {
  const ast = parse(css);
  return stringify({ type: "root", children: walk(ast.children) }, { minify: true });
}

// Split normalized CSS into rule-ish lines for readable diffs.
export function lines(css) {
  return normalize(css).replace(/}/g, "}\n").split("\n");
}
