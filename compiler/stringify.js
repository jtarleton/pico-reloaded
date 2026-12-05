// Serialize the AST, either readable ("expanded") or minified.
import { splitTopLevel } from "./parse.js";

export function stringify(root, { minify = false, comments = !minify } = {}) {
  return minify ? minifyNodes(root.children) : expanded(root.children, 0, comments).trimEnd() + "\n";
}

// ---------------------------------------------------------------------------
// Expanded output, close to Sass's "expanded" style.

function expanded(nodes, depth, comments) {
  const pad = "  ".repeat(depth);
  let out = "";
  let prevType = null;
  for (const node of nodes) {
    if (node.type === "comment") {
      // Keep license (/*!) and documentation (/**) comments; plain /* */
      // comments are notes for the source only.
      if (!comments || !/^[!*]/.test(node.text)) continue;
      if (depth === 0 && prevType && prevType !== "comment") out += "\n";
      out += pad + "/*" + node.text + "*/\n";
    } else if (node.type === "decl") {
      out += `${pad}${node.prop}: ${node.value}${node.important ? " !important" : ""};\n`;
    } else if (node.type === "rule") {
      if (depth === 0 && prevType && prevType !== "comment") out += "\n";
      const sel = splitTopLevel(node.selector).join(",\n" + pad);
      out += `${pad}${sel} {\n${expanded(node.children, depth + 1, comments)}${pad}}\n`;
    } else if (node.type === "atrule") {
      if (depth === 0 && prevType && prevType !== "comment") out += "\n";
      const head = `${pad}@${node.name}${node.params ? " " + node.params : ""}`;
      if (node.children === null) out += head + ";\n";
      else out += `${head} {\n${expanded(node.children, depth + 1, comments)}${pad}}\n`;
    }
    prevType = node.type;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Minified output.

function minifyNodes(nodes) {
  let out = "";
  for (const node of nodes) {
    if (node.type === "comment") {
      // Keep license comments (/*! ... */).
      if (node.text.startsWith("!")) out += "/*" + node.text + "*/";
    } else if (node.type === "decl") {
      out += `${node.prop}:${node.prop.startsWith("--") ? minifyCustomValue(node.value) : minifyDeclValue(node.prop, node.value)}${node.important ? "!important" : ""};`;
    } else if (node.type === "rule") {
      const body = minifyNodes(node.children).replace(/;$/, "");
      out += `${minifySelector(node.selector)}{${body}}`;
    } else if (node.type === "atrule") {
      const params = minifyParams(node.name, node.params);
      const head = `@${node.name}${params ? (params.startsWith("(") ? "" : " ") + params : ""}`;
      if (node.children === null) out += head + ";";
      else out += `${head}{${minifyNodes(node.children).replace(/;$/, "")}}`;
    }
  }
  return out;
}

// Apply fn only to the parts of text that are outside of quoted strings.
export function outsideStrings(text, fn) {
  let out = "";
  let buf = "";
  let quote = null;
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (quote) {
      out += ch;
      if (ch === "\\") out += text[++k] ?? "";
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      out += fn(buf);
      buf = "";
      quote = ch;
      out += ch;
      continue;
    }
    buf += ch;
  }
  return out + fn(buf);
}

export function minifySelector(sel) {
  return outsideStrings(sel, (s) =>
    s
      .replace(/\s+/g, " ")
      .replace(/\s*([,>+~])\s*/g, "$1")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")"),
  ).trim();
}

const zero = /(^|[\s,(/:*+-])0+(\.\d)/g;

// Pico v2's .min files came from clean-css, which writes `outline: none` as
// `outline: 0`. That is not equivalent (Chrome computes outline-width as
// medium vs 0, which shows once a site sets only outline-style on :focus), and
// sites shipped against the .min behavior, so .min output does the same.
function minifyDeclValue(prop, value) {
  if (prop === "outline" && value.trim() === "none") return "0";
  return minifyValue(value);
}

export function minifyValue(value) {
  return outsideStrings(value, (s) =>
    s
      .replace(/\s+/g, " ")
      .replace(/\s*,\s*/g, ",")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")")
      .replace(zero, "$1$2")
      .replace(/#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3\b/gi, "#$1$2$3"),
  ).trim();
}

// Custom property values are token streams; only collapse whitespace and
// leading zeros, never change anything that a var() consumer might see.
function minifyCustomValue(value) {
  return outsideStrings(value, (s) =>
    s
      .replace(/\s+/g, " ")
      .replace(/\s*,\s*/g, ",")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")")
      .replace(zero, "$1$2"),
  ).trim();
}

function minifyParams(name, params) {
  if (!params) return "";
  if (name === "media" || name === "supports" || name === "container") {
    return outsideStrings(params, (s) =>
      s
        .replace(/\s+/g, " ")
        .replace(/\s*:\s*/g, ":")
        .replace(/\s*,\s*/g, ",")
        .replace(/\(\s+/g, "(")
        .replace(/\s+\)/g, ")")
        .replace(zero, "$1$2"),
    ).trim();
  }
  if (name === "layer") return params.replace(/\s*,\s*/g, ",");
  return params;
}
