// Browser checks (headless Chrome):
//
// 1. Computed-style equivalence: the kitchen sink rendered with Pico v2.1.1
//    and with this build must produce identical getComputedStyle() values
//    for every element and ::before/::after, in light and dark, at a phone
//    and a desktop width, for each prebuilt variant.
// 2. The cascade-layer build computes exactly like the unlayered build.
// 3. Popovers open under their button (anchor positioning) and flip.
// 4. Optional: `node test/browser/run.js --site https://example.com/` swaps
//    the page's Pico v2 <link> for this build and compares the real page.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch } from "./cdp.js";
import { build } from "../../compiler/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const golden = path.resolve(here, "../golden/v2");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pico-browser-"));
const shots = process.env.PICO_SHOTS ?? tmp;
fs.mkdirSync(shots, { recursive: true });
// --site-only: skip checks 1-3 (they don't depend on the site).
const siteOnly = process.argv.includes("--site-only");
const sink = fs.readFileSync(path.join(here, "kitchen-sink.html"), "utf8");

const COLLECT = `(() => {
  const out = [];
  const els = [document.documentElement, ...document.querySelectorAll("body, body *")];
  els.forEach((el, i) => {
    const id = i + ":" + el.tagName.toLowerCase();
    for (const pseudo of [null, "::before", "::after"]) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && (cs.content === "none" || cs.content === "normal")) continue;
      for (let k = 0; k < cs.length; k++) {
        const p = cs[k];
        out.push(id + (pseudo || "") + " " + p + ": " + cs.getPropertyValue(p));
      }
    }
  });
  return out;
})()`;

function page(css, { wrapper = "", popoverDemo = false } = {}) {
  let html = sink.replace("<!-- CSS -->", `<link rel="stylesheet" href="${pathToFileURL(css).href}">`);
  if (wrapper === null) html = html.replace('<div class="WRAPPER">', "").replace(/<\/div>\s*<\/body>/, "</body>");
  else html = html.replace("WRAPPER", wrapper);
  if (popoverDemo) html = html.replace("<body>", "<body>" + POPOVER_DEMO);
  const file = path.join(tmp, `page-${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(file, html);
  return pathToFileURL(file).href;
}

async function cssFile(options) {
  const file = path.join(tmp, `pico-${Math.random().toString(36).slice(2)}.css`);
  fs.writeFileSync(file, (await build(options)).css);
  return file;
}

// A readable path for element i of COLLECT's list (same DOM on both sides).
const LABELS = `(() => [document.documentElement, ...document.querySelectorAll("body, body *")].map((el) => {
  const bits = [];
  for (let n = el; n && n.nodeType === 1 && bits.length < 3; n = n.parentElement) {
    const cls = [...n.classList].filter((c) => !/^(js-|is-|contextual)/.test(c)).slice(0, 2);
    bits.unshift(n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + (cls.length ? "." + cls.join(".") : ""));
    if (n.id) break;
  }
  return bits.join(" > ");
}))()`;

// Group differing values by element: "path\n  prop: before → after".
function siteDiff(a, b, labels, max) {
  if (a.length !== b.length) return [`property count ${a.length} vs ${b.length} (pseudo-elements appeared or vanished)`];
  const byEl = new Map();
  let total = 0;
  // Custom properties compute to their raw text: compare tokens, not spelling
  // (minifiers write `.5rem` for `0.5rem`); real properties are compared as is.
  const tokens = (v) => / --[\w-]+: /.test(v) ? v.replace(/\s*([,()\/])\s*/g, "$1").replace(/(^|[^\w.])0\.(\d)/g, "$1.$2") : v;
  for (let k = 0; k < a.length; k++) {
    if (a[k] === b[k] || tokens(a[k]) === tokens(b[k])) continue;
    total++;
    const [key, ...rest] = a[k].split(" ");
    const [idx, pseudo = ""] = key.split(/(?=::)/);
    const el = labels[Number(idx.split(":")[0]) - 0] + pseudo;
    const prop = rest.join(" ").split(": ")[0];
    const after = b[k].slice(b[k].indexOf(": ") + 2);
    const before = a[k].slice(a[k].indexOf(": ") + 2);
    if (!byEl.has(el)) byEl.set(el, []);
    const line = `${prop}: ${before} → ${after}`;
    if (!byEl.get(el).includes(line)) byEl.get(el).push(line);
  }
  if (!total) return [];
  const out = [`${total} values differ on ${byEl.size} elements`];
  let shown = 0;
  for (const [el, props] of byEl) {
    if (shown >= max) { out.push(`… ${byEl.size - shown} more elements (--max)`); break; }
    out.push(`${el}\n      ${props.slice(0, 6).join("\n      ")}${props.length > 6 ? `\n      … ${props.length - 6} more` : ""}`);
    shown++;
  }
  return out;
}

function compare(a, b) {
  const diffs = [];
  if (a.length !== b.length) diffs.push(`property count ${a.length} vs ${b.length}`);
  for (let k = 0; k < Math.min(a.length, b.length) && diffs.length < 10; k++) if (a[k] !== b[k]) diffs.push(`- ${a[k]}\n  + ${b[k]}`);
  return diffs;
}

let failures = 0;
const report = (name, diffs, count) => {
  if (diffs.length) {
    failures++;
    console.log(`✖ ${name}\n  ${diffs.join("\n  ")}`);
  } else console.log(`✔ ${name} (${count.toLocaleString()} computed values identical)`);
};

const VARIANTS = [
  { name: "pico.css", options: {}, wrapper: "" },
  { name: "pico.conditional.css", options: { conditional: true }, wrapper: "pico" },
  { name: "pico.classless.css", options: { classless: true }, wrapper: null },
  { name: "pico.fluid.classless.css", options: { classless: true, fluid: true }, wrapper: null },
  { name: "pico.red.css", options: { theme: "red" }, wrapper: "" },
  { name: "pico.conditional.amber.css", options: { conditional: true, theme: "amber" }, wrapper: "pico" },
];
const VIEWS = [
  { width: 1280, scheme: "light" },
  { width: 400, scheme: "dark" },
];

const POPOVER_DEMO = `
<div style="padding: 2rem" class="pico">
  <button id="open" popovertarget="menu">Options</button>
  <ul id="menu" popover><li><a href="#">Edit</a></li><li><a href="#">Share</a></li><li><button>Delete</button></li></ul>
</div>
<div style="position: fixed; bottom: 1rem; right: 1rem" class="pico">
  <button id="open2" popovertarget="menu2">Near the corner</button>
  <ul id="menu2" popover><li><a href="#">Flipped</a></li><li><a href="#">Menu</a></li></ul>
</div>`;

const browser = await launch();
try {
  // 1. v2 equivalence
  for (const v of siteOnly ? [] : VARIANTS) {
    const ours = await cssFile({ ...v.options });
    for (const view of VIEWS) {
      const p = await browser.newPage(view);
      await p.goto(page(path.join(golden, v.name), { wrapper: v.wrapper }));
      const a = await p.eval(COLLECT);
      await p.goto(page(ours, { wrapper: v.wrapper }));
      const b = await p.eval(COLLECT);
      await p.close();
      report(`v2 ${v.name} ${view.width}px ${view.scheme}`, compare(a, b), a.length);
    }
  }

  // 2. layered == unlayered (without competing page CSS)
  for (const options of siteOnly ? [] : [{}, { conditional: true }]) {
    const flat = await cssFile(options);
    const layered = await cssFile({ ...options, layer: true });
    const p = await browser.newPage({ width: 1280, scheme: "light" });
    const wrapper = options.conditional ? "pico" : "";
    await p.goto(page(flat, { wrapper }));
    const a = await p.eval(COLLECT);
    await p.goto(page(layered, { wrapper }));
    const b = await p.eval(COLLECT);
    await p.close();
    report(`@layer pico build computes like the unlayered build${options.conditional ? " (conditional)" : ""}`, compare(a, b), a.length);
  }

  // 3. popover + anchor positioning
  if (!siteOnly) {
    const css = await cssFile({ conditional: true });
    const p = await browser.newPage({ width: 1000, height: 700, scheme: "light" });
    await p.goto(page(css, { wrapper: "pico", popoverDemo: true }));
    const support = await p.eval(`CSS.supports("position-area: block-end") && CSS.supports("anchor-scope: all")`);
    const r = await p.eval(`(async () => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right }; };
      document.getElementById("open").click();
      await new Promise((r) => setTimeout(r, 50));
      const menu = document.getElementById("menu");
      const color = (el) => getComputedStyle(el).color;
      const one = { open: menu.matches(":popover-open"), button: rect(document.getElementById("open")), menu: rect(menu), bg: getComputedStyle(menu).backgroundColor, radius: getComputedStyle(menu).borderRadius, menuColor: color(menu), linkColor: color(menu.querySelector("a")), buttonColor: color(menu.querySelector("button")) };
      menu.hidePopover();
      document.getElementById("open2").click();
      await new Promise((r) => setTimeout(r, 50));
      const two = { button: rect(document.getElementById("open2")), menu: rect(document.getElementById("menu2")) };
      return { one, two };
    })()`);
    await p.screenshot(path.join(shots, "popover.png"));
    await p.close();
    const diffs = [];
    if (!r.one.open) diffs.push("popover did not open");
    if (r.one.radius === "0px") diffs.push("popover not styled");
    // Menu items take the menu's text color, links and buttons alike.
    if (r.one.linkColor !== r.one.menuColor) diffs.push(`menu link color ${r.one.linkColor} is not the menu color ${r.one.menuColor}`);
    if (r.one.buttonColor !== r.one.menuColor) diffs.push(`menu button color ${r.one.buttonColor} is not the menu color ${r.one.menuColor}`);
    if (support) {
      if (Math.abs(r.one.menu.top - r.one.button.bottom - 4) > 2) diffs.push(`menu top ${r.one.menu.top} not under button bottom ${r.one.button.bottom}`);
      if (Math.abs(r.one.menu.left - r.one.button.left) > 2) diffs.push(`menu left ${r.one.menu.left} not aligned with button ${r.one.button.left}`);
      if (r.two.menu.bottom > r.two.button.top + 1) diffs.push(`corner menu did not flip above (menu bottom ${r.two.menu.bottom}, button top ${r.two.button.top})`);
      if (r.two.menu.right > 1000) diffs.push("corner menu overflows the viewport");
    }
    report(`popover ${support ? "anchored under its button, flips at the viewport edge" : "(no anchor positioning: centered fallback)"}`, diffs, 1);
  }

  // 4. A real site. Options (all optional):
  //   --layered            the new side uses the @layer pico build
  //   --map PREFIX=DIR     both sides: serve root-relative PREFIX* from DIR
  //   --new-map PREFIX=DIR new side only (wins over --map), e.g. a branch
  //   --new-css FILE       new side only: a stylesheet the page doesn't link yet
  //   --new-pico FILE      new side: this Pico file instead of a fresh build
  //   --keep-scripts       run the page's scripts
  //   --max N              differences to print (default 40)
  const siteIdx = process.argv.indexOf("--site");
  if (siteIdx > 0) {
    const argv = process.argv;
    const url = argv[siteIdx + 1];
    const all = (flag) => argv.flatMap((a, i) => (a === flag ? [argv[i + 1]] : []));
    const maps = (flag) => all(flag).map((m) => { const k = m.indexOf("="); return [m.slice(0, k), path.resolve(m.slice(k + 1))]; });
    const both = maps("--map"), newOnly = maps("--new-map"), newCss = all("--new-css").map((f) => path.resolve(f));
    const layered = argv.includes("--layered"), keepScripts = argv.includes("--keep-scripts");
    const max = Number(all("--max")[0] ?? 40);
    const html = await (await fetch(url)).text();
    const link = /<link[^>]+@picocss\/pico@2[^>]*\/css\/([\w.]+?)(?:\.min)?\.css[^>]*>/.exec(html);
    if (!link) throw new Error("No Pico v2 CDN <link> found on " + url);
    const file = link[1] + ".css";
    const parts = file.replace(/\.css$/, "").split(".");
    const theme = parts.find((x) => !["pico", "classless", "fluid", "conditional"].includes(x)) ?? "azure";
    const newPico = all("--new-pico")[0];
    const minified = /\.min\.css/.test(link[0]);
    const ours = newPico ? path.resolve(newPico) : await cssFile({ conditional: parts.includes("conditional"), classless: parts.includes("classless"), fluid: parts.includes("fluid"), theme, layer: layered, minify: minified });
    const missing = [];
    const variant = (cssPath, mapList, extra) => { // cssPath null: keep the page's own Pico
      let out = html.replace("<head>", `<head><base href="${url}">`);
      out = out.replace(/(<link\b[^>]*\bhref=")(\/[^"?]+)(\?[^"]*)?"/g, (m, pre, href) => {
        const hit = mapList.find(([prefix]) => href.startsWith(prefix));
        if (!hit) return m;
        const local = path.join(hit[1], href.slice(hit[0].length));
        if (!fs.existsSync(local)) { missing.push(href); return m; }
        return `${pre}${pathToFileURL(local).href}"`;
      });
      const links = extra.map((f) => `<link rel="stylesheet" href="${pathToFileURL(f).href}">`).join("");
      if (links) {
        // Where the theme's own CSS starts (library order), else end of head.
        const at = out.search(/<link\b[^>]*href="[^"]*\/themes\/custom\//);
        out = at > 0 ? out.slice(0, at) + links + out.slice(at) : out.replace("</head>", links + "</head>");
      }
      if (cssPath) out = out.replace(link[0], `<link rel="stylesheet" href="${pathToFileURL(cssPath).href}">`);
      return out.replace(/<script\b[\s\S]*?<\/script>/g, (tag) => (keepScripts ? tag : ""));
    };
    const label = `${newPico ? path.basename(newPico) : file}${layered ? " (layered)" : ""}${both.length || newOnly.length ? " + local files" : ""}`;
    for (const view of VIEWS) {
      const p = await browser.newPage(view);
      const fa = path.join(tmp, "site-v2.html");
      const fb = path.join(tmp, "site-new.html");
      fs.writeFileSync(fa, variant(null, both, []));
      fs.writeFileSync(fb, variant(ours, [...newOnly, ...both], newCss));
      const collect = async (f, shot) => {
        await p.goto(pathToFileURL(f).href);
        if (keepScripts) await p.eval("new Promise((r) => setTimeout(r, 1500))");
        const values = await p.eval(COLLECT);
        await p.screenshot(path.join(shots, `${shot}-${view.width}.png`));
        return values;
      };
      const a = await collect(fa, "site-v2");
      let b = await collect(fb, "site-new");
      // The same file from two checkouts is not a difference.
      for (const [prefix, dir] of newOnly) {
        const twin = both.find(([p2]) => p2 === prefix);
        if (twin) { const from = pathToFileURL(dir).href, to = pathToFileURL(twin[1]).href; b = b.map((v) => v.split(from).join(to)); }
      }
      const labels = await p.eval(LABELS);
      await p.close();
      report(`${url} with ${label}: ${view.width}px ${view.scheme}`, siteDiff(a, b, labels, max), a.length);
    }
    if (missing.length) console.log(`  (not in the local tree, served live: ${[...new Set(missing)].join(", ")})`);
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll browser checks passed");
if (process.env.PICO_SHOTS) console.log(`Screenshots: ${shots}`);
process.exit(failures ? 1 : 0);
