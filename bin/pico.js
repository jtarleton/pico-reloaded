#!/usr/bin/env node
// pico: build Pico CSS from its plain-CSS source.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { build, VERSION, SRC_DIR } from "../compiler/index.js";

const HELP = `pico ${VERSION}: build Pico CSS

Usage:
  pico build [options]       Build CSS (stdout, or --out)
  pico themes                List the built-in color themes
  pico modules               List the modules you can turn off
  pico --version | --help

Variants (same as Pico v2's prebuilt files):
  --classless                No .classes; <header>, <main>, <footer> are containers
  --fluid                    With --classless: full-width containers
  --conditional              Style only inside .pico (or --scope <selector>)
  --scope <selector>         Custom scope selector for the conditional version

Theme:
  --theme <name|color>       azure (default), jade, red... or any CSS color:
                             --theme "#7c3aed"   --theme "oklch(62% 0.19 290)"

Modern CSS:
  --layer [name]             Wrap Pico in a cascade layer (default name: pico)
  --target compat|modern     compat (default): hex/rgb() colors for every browser
                             modern: oklch() colors

Size:
  --purge <glob>             Keep only CSS your files can use (repeatable)
  --safelist <token|/re/>    Keep selectors needing this token (repeatable)
  --purge-variables          Also drop --pico-* variables nothing references
  --no-module <id>           Leave out a module, e.g. components/modal (repeatable)
  --minify

Settings (Pico v2 Sass settings):
  --breakpoint <key>=<min>[:<container>[:<font-size>]]
                             e.g. --breakpoint md=800px:740px (repeatable)
  --prefix <--name->         CSS variable prefix (default --pico-)
  --no-transitions  --no-important  --no-responsive-typography
  --responsive-spacings

Output:
  -o, --out <file>           Write to a file (prints sizes)
  -c, --config <file>        Options from a JSON or JS file
                             (default: pico.config.json / pico.config.js if present)
  --no-banner
`;

function parseArgs(argv) {
  const opts = {};
  const push = (key, value) => (opts[key] ??= []).push(value);
  const rest = [];
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    const next = () => {
      const v = argv[++k];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case "--classless": opts.classless = true; break;
      case "--fluid": opts.fluid = true; break;
      case "--conditional": opts.conditional = true; break;
      case "--scope": opts.scope = next(); opts.conditional = true; break;
      case "--theme": opts.theme = next(); break;
      case "--layer": opts.layer = argv[k + 1] && !argv[k + 1].startsWith("-") ? next() : true; break;
      case "--target": opts.target = next(); break;
      case "--modern": opts.target = "modern"; break;
      case "--purge": push("purgeContent", next()); break;
      case "--safelist": push("safelist", toPattern(next())); break;
      case "--purge-variables": opts.purgeVariables = true; break;
      case "--no-module": (opts.modules ??= {})[next()] = false; break;
      case "--module": (opts.modules ??= {})[next()] = true; break;
      case "--minify": opts.minify = true; break;
      case "--breakpoint": {
        const m = /^(\w+)=([^:]+)(?::([^:]+))?(?::([^:]+))?$/.exec(next());
        if (!m) throw new Error("--breakpoint expects key=min[:container[:font-size]]");
        (opts.breakpoints ??= {})[m[1]] = { breakpoint: m[2], viewport: m[3], rootFontSize: m[4] };
        break;
      }
      case "--prefix": opts.prefix = next(); break;
      case "--no-transitions": opts.transitions = false; break;
      case "--no-important": opts.important = false; break;
      case "--no-responsive-typography": opts.responsiveTypography = false; break;
      case "--responsive-spacings": opts.responsiveSpacings = true; break;
      case "--compat": opts.compat = next(); break;
      case "-o": case "--out": opts.out = next(); break;
      case "-c": case "--config": opts.config = next(); break;
      case "--no-banner": opts.banner = false; break;
      default:
        if (a.startsWith("-")) throw new Error(`Unknown option ${a} (see pico --help)`);
        rest.push(a);
    }
  }
  return { opts, rest };
}

function toPattern(s) {
  const m = /^\/(.*)\/([a-z]*)$/.exec(s);
  return m ? new RegExp(m[1], m[2]) : s;
}

async function loadConfig(file) {
  const candidates = file ? [file] : ["pico.config.json", "pico.config.js", "pico.config.mjs"];
  for (const c of candidates) {
    const p = path.resolve(c);
    if (!fs.existsSync(p)) {
      if (file) throw new Error(`Config file not found: ${file}`);
      continue;
    }
    if (p.endsWith(".json")) return JSON.parse(fs.readFileSync(p, "utf8"));
    return (await import(pathToFileURL(p).href)).default;
  }
  return {};
}

const kb = (n) => (n / 1024).toFixed(1) + " kB";

async function main(argv) {
  const [command, ...args] = argv;
  if (!command || command === "--help" || command === "-h" || command === "help") return void process.stdout.write(HELP);
  if (command === "--version" || command === "-v") return void console.log(VERSION);

  if (command === "themes") {
    const text = fs.readFileSync(path.join(SRC_DIR, "themes/colors.css"), "utf8");
    const names = [...text.matchAll(/@pico-theme ([\w-]+)/g)].map((m) => m[1]);
    console.log(names.join("\n"));
    console.log("\nOr pass any CSS color: pico build --theme \"#7c3aed\"");
    return;
  }

  if (command === "modules") {
    const text = fs.readFileSync(path.join(SRC_DIR, "pico.css"), "utf8");
    for (const m of text.matchAll(/@import "\.\/([\w/-]+)\.css";\s*\/\*\s*(.*?)\s*\*\//g)) {
      if (m[1] !== "breakpoints") console.log(m[1].padEnd(30) + m[2]);
    }
    return;
  }

  if (command !== "build") throw new Error(`Unknown command "${command}" (see pico --help)`);

  const { opts } = parseArgs(args);
  const config = await loadConfig(opts.config);
  const { out, config: _c, purgeContent, safelist, purgeVariables, ...cli } = opts;
  const options = { ...config, ...cli, modules: { ...config.modules, ...cli.modules } };
  if (purgeContent || config.purge) {
    options.purge = {
      ...config.purge,
      ...(purgeContent && { content: purgeContent }),
      ...(safelist && { safelist: [...(config.purge?.safelist ?? []), ...safelist] }),
      ...(purgeVariables && { variables: true }),
    };
  }

  const { css, stats } = await build(options);
  const target = out ?? config.out;
  if (!target) return void process.stdout.write(css);

  fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
  fs.writeFileSync(target, css);
  const gz = zlib.gzipSync(css).length;
  let line = `✨ ${target}  ${kb(css.length)} (${kb(gz)} gzipped)`;
  if (stats) line += `\n   purge: ${stats.files} files scanned, ${stats.selectorsBefore - stats.selectorsAfter} of ${stats.selectorsBefore} selectors removed`;
  console.error(line);
}

process.stdout.on("error", (err) => err.code === "EPIPE" && process.exit(0));

main(process.argv.slice(2)).catch((err) => {
  console.error(`pico: ${err.message}`);
  process.exit(1);
});
