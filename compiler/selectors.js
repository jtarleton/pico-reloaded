// Selector utilities: list splitting and pseudo-class function handling.
import { splitTopLevel } from "./parse.js";

export { splitTopLevel };

// Find the matching ")" for the "(" at index `open`.
export function matchParen(sel, open) {
  let depth = 0;
  let quote = null;
  for (let k = open; k < sel.length; k++) {
    const ch = sel[k];
    if (quote) {
      if (ch === "\\") k++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return k;
  }
  return -1;
}

// Walk the functional pseudo-classes (:is(), :where(), :not(), :has(),
// :host()) in a selector and let `fn` rewrite their argument lists.
// `fn` receives the raw argument text and is responsible for recursion.
// fn(name, args) returns a replacement argument string, or null to
// signal "this pseudo-class can no longer match" (empty :is/:where).
export function mapPseudoArgs(sel, fn) {
  let out = "";
  let k = 0;
  while (k < sel.length) {
    const m = /:(is|where|not|has|host|host-context|matches)\(/y;
    m.lastIndex = k;
    const hit = m.exec(sel);
    if (hit && sel[k] === ":" && (k === 0 || sel[k - 1] !== ":")) {
      const open = k + hit[0].length - 1;
      const close = matchParen(sel, open);
      const inner = sel.slice(open + 1, close);
      const res = fn(hit[1], inner);
      if (res === null) return null;
      if (res === "") {
        // Drop the pseudo-class entirely (e.g. an emptied :not()).
      } else out += `:${hit[1]}(${res})`;
      k = close + 1;
      continue;
    }
    // Skip strings and attribute selectors verbatim.
    if (sel[k] === "[") {
      const end = sel.indexOf("]", k);
      out += sel.slice(k, end + 1);
      k = end + 1;
      continue;
    }
    out += sel[k++];
  }
  return out;
}

// Does the selector (outside :not()) contain one of the given classes?
export function hasClass(sel, classes) {
  const stripped = stripNot(sel);
  return classes.some((c) => new RegExp(`\\.${escapeRe(c)}(?![\\w-])`).test(stripped));
}

function stripNot(sel) {
  let out = "";
  let k = 0;
  while (k < sel.length) {
    if (sel.startsWith(":not(", k)) {
      k = matchParen(sel, k + 4) + 1;
      continue;
    }
    if (sel[k] === "[") {
      const end = sel.indexOf("]", k);
      out += sel.slice(k, end + 1);
      k = end + 1;
      continue;
    }
    out += sel[k++];
  }
  return out;
}

export function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
