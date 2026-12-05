// Purge: remove the CSS your markup can't use.
//
// Content files (HTML, templates, JS...) are scanned for word-like tokens.
// A selector is kept when everything it requires could be present:
// element names, classes, ids, attribute names and attribute values.
// Inside :is()/:where()/:has() one alternative is enough; :not() and
// state pseudo-classes (:hover...) never cause removal. html, body, :root,
// :host and * are always present.
//
// This is deliberately conservative (it can keep a rule it didn't need to,
// it should never drop one you use). Classes or attributes added at
// runtime must appear somewhere in the scanned files (a JS file counts),
// or be listed in `safelist`.
//
//   purge: {
//     content: ["templates/**/*.twig", "js/**/*.js"],  // globs
//     raw: ["<dialog open>..."],                        // extra markup
//     safelist: ["dialog", /^data-theme/],              // tokens or regexps
//     keyframes: true,   // drop unused @keyframes (default)
//     variables: false,  // drop --pico-* variables nothing references
//   }

import fs from "node:fs";
import path from "node:path";
import { splitTopLevel, matchParen } from "../selectors.js";

const ALWAYS = new Set(["html", "body", "*", "head"]);

export async function scanContent({ content = [], raw = [], cwd = process.cwd() }) {
  const tokens = new Set();
  const files = [];
  const add = (text) => {
    for (const m of text.matchAll(/--?[A-Za-z_][\w-]*|[\w-]+/g)) {
      tokens.add(m[0]);
      tokens.add(m[0].toLowerCase());
    }
  };
  for (const pattern of [].concat(content)) {
    for (const file of glob(pattern, cwd)) {
      files.push(file);
      add(fs.readFileSync(file, "utf8"));
    }
  }
  for (const text of [].concat(raw)) add(text);
  return { tokens, files };
}

function glob(pattern, cwd) {
  if (typeof fs.globSync === "function") {
    return fs.globSync(pattern, { cwd }).map((f) => path.resolve(cwd, f)).filter((f) => fs.statSync(f).isFile());
  }
  const file = path.resolve(cwd, pattern);
  if (fs.existsSync(file)) return [file];
  throw new Error("Glob patterns need Node.js 22 or later (fs.globSync)");
}

// ---------------------------------------------------------------------------
// Selector satisfiability

export function selectorMatches(sel, has) {
  let k = 0;
  while (k < sel.length) {
    const ch = sel[k];
    // Pseudo-elements and pseudo-classes.
    if (ch === ":") {
      const m = /^::?([\w-]+)(\()?/.exec(sel.slice(k));
      const name = m[1];
      if (m[2]) {
        const open = k + m[0].length - 1;
        const close = matchParen(sel, open);
        const args = sel.slice(open + 1, close);
        if (["is", "where", "matches", "has", "host", "host-context"].includes(name)) {
          const alternatives = splitTopLevel(args).map((a) => a.replace(/^[>+~]\s*/, ""));
          if (!alternatives.some((a) => selectorMatches(a, has))) return false;
        }
        // :not(), :nth-*(), :lang(), :dir()... never require anything.
        k = close + 1;
      } else k += m[0].length;
      continue;
    }
    if (ch === "[") {
      const end = sel.indexOf("]", k);
      const attr = /^\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(["']?)(.*?)\3\s*(?:[is])?)?\]$/.exec(sel.slice(k, end + 1));
      if (attr) {
        if (!has(attr[1])) return false;
        // Exact and word matches need the value's words in the content.
        if (attr[2] === "=" || attr[2] === "~=") {
          for (const word of attr[4].match(/[\w-]+/g) ?? []) if (!has(word)) return false;
        }
      }
      k = end + 1;
      continue;
    }
    if (ch === "." || ch === "#") {
      const m = /^[.#](-?[_a-zA-Z\\][\w\\-]*)/.exec(sel.slice(k));
      if (!m) return true;
      if (!has(m[1].replace(/\\/g, ""))) return false;
      k += m[0].length;
      continue;
    }
    const tag = /^[a-zA-Z][\w-]*/.exec(sel.slice(k));
    if (tag && (k === 0 || /[\s>+~(,]/.test(sel[k - 1]))) {
      const name = tag[0].toLowerCase();
      if (!ALWAYS.has(name) && !has(name)) return false;
      k += tag[0].length;
      continue;
    }
    k++;
  }
  return true;
}

// ---------------------------------------------------------------------------

export async function purge(nodes, options = {}) {
  const { tokens, files } = await scanContent(options);
  const safeTokens = (options.safelist ?? []).filter((s) => typeof s === "string");
  const safeRegex = (options.safelist ?? []).filter((s) => s instanceof RegExp);
  for (const t of safeTokens) tokens.add(t);
  const has = (t) => tokens.has(t) || tokens.has(t.toLowerCase());

  const stats = { files: files.length, selectorsBefore: 0, selectorsAfter: 0, keyframesRemoved: 0, variablesRemoved: 0 };

  const walk = (list) => {
    const out = [];
    for (const n of list) {
      if (n.type === "rule") {
        const items = splitTopLevel(n.selector);
        stats.selectorsBefore += items.length;
        const kept = items.filter((s) => safeRegex.some((r) => r.test(s)) || selectorMatches(s, has));
        stats.selectorsAfter += kept.length;
        if (kept.length) out.push({ ...n, selector: kept.join(", "), children: walk(n.children) });
      } else if (n.type === "atrule" && n.children && n.name !== "keyframes") {
        const children = walk(n.children);
        if (children.some((c) => c.type !== "comment")) out.push({ ...n, children });
      } else out.push(n);
    }
    return out;
  };
  let result = walk(nodes);

  if (options.keyframes !== false) {
    const used = new Set();
    visitDecls(result, (d) => {
      if (/^animation(-name)?$/.test(d.prop) || d.prop.startsWith("--")) for (const w of d.value.match(/[\w-]+/g) ?? []) used.add(w);
    });
    result = filterTree(result, (n) => {
      const drop = n.type === "atrule" && n.name === "keyframes" && !used.has(n.params.trim()) && !has(n.params.trim());
      if (drop) stats.keyframesRemoved++;
      return !drop;
    });
  }

  if (options.variables) {
    // Iterate: removing a variable can orphan the ones it referenced.
    for (;;) {
      const refs = new Set();
      visitDecls(result, (d) => {
        for (const m of d.value.matchAll(/var\(\s*(--[\w-]+)/g)) refs.add(m[1]);
      });
      let removed = 0;
      result = filterTree(result, (n) => {
        const drop = n.type === "decl" && n.prop.startsWith("--") && !refs.has(n.prop) && !has(n.prop);
        if (drop) removed++;
        return !drop;
      });
      stats.variablesRemoved += removed;
      if (!removed) break;
    }
  }

  return { nodes: result, stats };
}

function visitDecls(nodes, fn) {
  for (const n of nodes) {
    if (n.type === "decl") fn(n);
    else if (n.children) visitDecls(n.children, fn);
  }
}

function filterTree(nodes, keep) {
  return nodes.filter(keep).map((n) => (n.children ? { ...n, children: filterTree(n.children, keep) } : n));
}
