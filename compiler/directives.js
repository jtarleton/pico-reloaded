// Build-time directives used in Pico's source. All of them are written in
// standard CSS at-rule syntax, so the source parses with any CSS tooling.
//
//   @pico-if <condition> { ... }      keep the block when condition is true
//   @pico-keep-classes { ... }        exempt the block from classless stripping
//   @pico-scheme light|dark { ... }   a color scheme (expanded to selectors)
//   @pico-color-utilities;            generate .pico-color-* / .pico-background-*
//
// Conditions: flag names, module(<id>), not, and, or, parentheses.
//   @pico-if classes and module(components/dropdown) { ... }
//   @pico-if not semantic-container { ... }

export function evaluateCondition(expr, ctx) {
  const tokens = expr.match(/\(|\)|module\([^)]*\)|[\w-]+/g) || [];
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function primary() {
    const t = next();
    if (t === undefined) throw new Error(`Unexpected end of @pico-if condition: ${expr}`);
    if (t === "(") {
      const v = orExpr();
      if (next() !== ")") throw new Error(`Missing ) in @pico-if condition: ${expr}`);
      return v;
    }
    if (t === "not") return !primary();
    const mod = /^module\((.*)\)$/.exec(t);
    if (mod) return ctx.isModuleEnabled(mod[1].trim());
    if (!(t in ctx.flags)) throw new Error(`Unknown @pico-if flag "${t}" in: ${expr}`);
    return Boolean(ctx.flags[t]);
  }
  function andExpr() {
    let v = primary();
    while (peek() === "and") {
      next();
      v = primary() && v;
    }
    return v;
  }
  function orExpr() {
    let v = andExpr();
    while (peek() === "or") {
      next();
      v = andExpr() || v;
    }
    return v;
  }
  const result = orExpr();
  if (pos !== tokens.length) throw new Error(`Unexpected "${peek()}" in @pico-if condition: ${expr}`);
  return result;
}

// Resolve @pico-if blocks (recursively), splicing kept children in place.
export function resolveConditions(nodes, ctx) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.name === "pico-if") {
      if (evaluateCondition(node.params, ctx)) out.push(...resolveConditions(node.children ?? [], ctx));
      continue;
    }
    if (node.children) out.push({ ...node, children: resolveConditions(node.children, ctx) });
    else out.push(node);
  }
  return out;
}

// Remove a wrapper at-rule, keeping its children in place.
export function unwrap(nodes, name) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.name === name) {
      out.push(...unwrap(node.children ?? [], name));
      continue;
    }
    if (node.children) out.push({ ...node, children: unwrap(node.children, name) });
    else out.push(node);
  }
  return out;
}
