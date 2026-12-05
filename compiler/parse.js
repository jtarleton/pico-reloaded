// A small, dependency-free CSS parser.
//
// It understands exactly what Pico's source needs: comments, strings,
// url(), qualified rules, at-rules with or without blocks, declarations
// (with !important) and nested rules/at-rules inside declaration blocks
// (CSS Nesting syntax, used by Pico's build directives).
//
// AST nodes:
//   { type: "root",    children: [...] }
//   { type: "rule",    selector: "a, b", children: [...] }
//   { type: "atrule",  name: "media", params: "(min-width: 1px)", children: [...] | null }
//   { type: "decl",    prop: "color", value: "red", important: false }
//   { type: "comment", text: "..." }

export class CssSyntaxError extends Error {
  constructor(message, source, index, file) {
    const line = source.slice(0, index).split("\n").length;
    super(`${file ? file + ":" : ""}${line}: ${message}`);
    this.line = line;
    this.file = file;
  }
}

export function parse(source, { file } = {}) {
  let i = 0;
  const len = source.length;

  const fail = (msg) => {
    throw new CssSyntaxError(msg, source, i, file);
  };

  // Read "prelude" text until one of the stop characters at depth 0,
  // skipping over strings, comments and balanced () / [].
  function readUntil(stops) {
    let out = "";
    let depth = 0;
    while (i < len) {
      const ch = source[i];
      if (ch === "/" && source[i + 1] === "*") {
        const end = source.indexOf("*/", i + 2);
        if (end === -1) fail("Unclosed comment");
        i = end + 2;
        out += " ";
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < len && source[j] !== ch) {
          if (source[j] === "\\") j++;
          if (source[j] === "\n") fail("Unclosed string");
          j++;
        }
        if (j >= len) fail("Unclosed string");
        out += source.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      if (depth === 0 && stops.includes(ch)) return out;
      if (ch === "\\") {
        out += ch + (source[i + 1] ?? "");
        i += 2;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function skipWs() {
    while (i < len && /\s/.test(source[i])) i++;
  }

  function readComment() {
    const end = source.indexOf("*/", i + 2);
    if (end === -1) fail("Unclosed comment");
    const text = source.slice(i + 2, end);
    i = end + 2;
    return { type: "comment", text };
  }

  // Parse a list of nodes until "}" (or end of input for the root).
  function parseBlock(isRoot) {
    const children = [];
    for (;;) {
      skipWs();
      if (i >= len) {
        if (!isRoot) fail("Unexpected end of input, missing }");
        return children;
      }
      const ch = source[i];
      if (ch === "}") {
        if (isRoot) fail("Unexpected }");
        i++;
        return children;
      }
      if (ch === "/" && source[i + 1] === "*") {
        children.push(readComment());
        continue;
      }
      if (ch === ";") {
        i++;
        continue;
      }
      if (ch === "@") {
        i++;
        const nameMatch = /^[-\w]+/.exec(source.slice(i, i + 64));
        if (!nameMatch) fail("Invalid at-rule");
        const name = nameMatch[0];
        i += name.length;
        const params = clean(readUntil(["{", ";", "}"]));
        if (source[i] === "{") {
          i++;
          children.push({ type: "atrule", name, params, children: parseBlock(false) });
        } else {
          if (source[i] === ";") i++;
          children.push({ type: "atrule", name, params, children: null });
        }
        continue;
      }
      const start = i;
      const text = readUntil(["{", ";", "}"]);
      if (source[i] === "{") {
        i++;
        children.push({ type: "rule", selector: clean(text), children: parseBlock(false) });
        continue;
      }
      // Declaration.
      if (isRoot) {
        i = start;
        fail(`Unexpected declaration at top level: ${text.trim().slice(0, 40)}`);
      }
      if (source[i] === ";") i++;
      const colon = text.indexOf(":");
      if (colon === -1) {
        i = start;
        fail(`Invalid declaration: ${text.trim().slice(0, 60)}`);
      }
      const prop = text.slice(0, colon).trim();
      let value = text.slice(colon + 1);
      let important = false;
      const imp = /!\s*important\s*$/i.exec(value);
      if (imp) {
        important = true;
        value = value.slice(0, imp.index);
      }
      // Custom properties keep their value verbatim (minus outer space).
      value = prop.startsWith("--") ? value.trim() : clean(value);
      children.push({ type: "decl", prop, value, important });
    }
  }

  return { type: "root", children: parseBlock(true) };
}

// Collapse whitespace outside of strings.
export function clean(text) {
  let out = "";
  let quote = null;
  let lastWs = false;
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += text[++k] ?? "";
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      lastWs = false;
      continue;
    }
    if (/\s/.test(ch)) {
      if (!lastWs) out += " ";
      lastWs = true;
      continue;
    }
    lastWs = false;
    out += ch;
  }
  return out.trim();
}

// Split a comma-separated list (selectors, values) at depth 0.
export function splitTopLevel(text, sep = ",") {
  const parts = [];
  let depth = 0;
  let quote = null;
  let cur = "";
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (quote) {
      cur += ch;
      if (ch === "\\") cur += text[++k] ?? "";
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === sep && depth === 0) {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") parts.push(cur.trim());
  return parts;
}

// Deep clone helper (AST nodes are plain data).
export function clone(node) {
  return structuredClone(node);
}
