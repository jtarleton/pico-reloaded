// Backward compatibility: every CSS file Pico v2.1.1 shipped must be
// reproduced by the new compiler, rule for rule and value for value.
// (Formatting, comments, attribute quotes and color notation aside.)
//
// test/golden/v2 holds the unminified files from the @picocss/pico@2.1.1
// package; this rebuilds each one from the plain-CSS source.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../compiler/index.js";
import { lines } from "./normalize.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "golden/v2");
const THEMES = ["amber", "blue", "cyan", "fuchsia", "green", "grey", "indigo", "jade", "lime", "orange", "pink", "pumpkin", "purple", "red", "sand", "slate", "violet", "yellow", "zinc"];

export function optionsForV2File(file) {
  const parts = file.replace(/\.css$/, "").split(".");
  if (parts[1] === "colors") return { entry: "colors" };
  const compat = "v2";
  const theme = THEMES.find((t) => parts.includes(t)) ?? "azure";
  return {
    theme,
    classless: parts.includes("classless"),
    fluid: parts.includes("fluid"),
    conditional: parts.includes("conditional"),
    compat,
  };
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".css") && !f.endsWith(".min.css"));

test("all 119 Pico v2 files are present", () => assert.equal(files.length, 119));

for (const file of files) {
  test(`v2 compat: ${file}`, async () => {
    const { css } = await build(optionsForV2File(file));
    const want = lines(fs.readFileSync(path.join(dir, file), "utf8"));
    const got = lines(css);
    // Compare rule by rule for a readable failure.
    for (let k = 0; k < Math.max(want.length, got.length); k++) {
      assert.equal(got[k], want[k], `${file}: first difference at rule ${k + 1}`);
    }
  });
}

// (v2's .min.css files were made by clean-css, which reorders selectors
// inside lists, so they are compared through the unminified files above.)
test("minified output is the same CSS as the expanded output", async () => {
  for (const options of [{}, { conditional: true }, { classless: true }, { entry: "colors" }]) {
    const expanded = await build(options);
    const minified = await build({ ...options, minify: true });
    assert.deepEqual(lines(minified.css), lines(expanded.css));
    assert.ok(minified.css.length < expanded.css.length * 0.9);
  }
});

// The default build is v2 plus *additive* rules: new modules only, each
// rule targeting markup Pico v2 left unstyled ([popover]).
test("default build = v2 rules + new-module rules only", async () => {
  for (const conditional of [false, true]) {
    const v2 = lines((await build({ conditional, compat: "v2" })).css);
    const v3 = lines((await build({ conditional })).css);
    // v2 must appear in v3 as an in-order subsequence; the rest is new.
    const added = [];
    let k = 0;
    for (const line of v3) {
      if (k < v2.length && line === v2[k]) k++;
      else added.push(line);
    }
    assert.equal(k, v2.length, `v2 rule ${k + 1} missing or changed: ${v2[k]?.slice(0, 120)}`);
    for (const rule of added) {
      if (rule === "}" || rule === "") continue;
      assert.match(rule, /popover/, `unexpected new rule: ${rule.slice(0, 120)}`);
    }
    assert.ok(added.length > 5);
  }
});
