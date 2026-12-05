// Classless: remove every selector that depends on a class name.
//
//   .grid { }                         -> removed
//   a.secondary, [role=link] { }      -> [role=link] { }
//   :where(input, .grid) + small      -> :where(input) + small
//   summary:not(.outline)::after      -> summary::after
//
// Rules left without selectors are removed, and so are at-rules left empty.
import { splitTopLevel, mapPseudoArgs, hasClass } from "../selectors.js";

const CLASS = /\.-?[_a-zA-Z][\w-]*/;

export function stripClassItem(sel, keep = []) {
  const isKept = (s) => keep.some((c) => s === "." + c);
  const res = mapPseudoArgs(sel, (name, args) => {
    const items = splitTopLevel(args)
      .map((a) => stripClassItem(a, keep))
      .filter((a) => a !== null);
    if (name === "not") return items.join(", ");
    if (items.length === 0) return null;
    return items.join(", ");
  });
  if (res === null) return null;
  // Any class left outside :not() means the selector needs a class.
  const outside = res.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "").replace(/\[[^\]]*\]/g, "");
  const classes = outside.match(new RegExp(CLASS.source, "g")) || [];
  if (classes.some((c) => !isKept(c))) return null;
  return res;
}

export function stripClasses(nodes, keep = []) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.name === "pico-keep-classes") {
      // Explicitly kept in classless builds (Pico v2 compatibility).
      out.push(...(node.children ?? []));
      continue;
    }
    if (node.type === "rule") {
      const items = splitTopLevel(node.selector)
        .map((s) => stripClassItem(s, keep))
        .filter((s) => s !== null);
      if (items.length === 0) continue;
      out.push({ ...node, selector: items.join(", "), children: stripClasses(node.children, keep) });
    } else if (node.type === "atrule" && node.children && node.name !== "keyframes") {
      const children = stripClasses(node.children, keep);
      if (children.some((c) => c.type !== "comment")) out.push({ ...node, children });
    } else out.push(node);
  }
  return out;
}
