// Minimal Chrome DevTools Protocol client (no dependencies; Node 22+
// provides a global WebSocket). Launches headless Chrome and drives pages.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

export function findChrome() {
  return CANDIDATES.find((p) => fs.existsSync(p));
}

export async function launch() {
  const bin = findChrome();
  if (!bin) throw new Error("Chrome not found (set CHROME_PATH)");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "pico-chrome-"));
  const proc = spawn(bin, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--font-render-hinting=none",
    "about:blank",
  ]);
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Chrome did not start")), 20000);
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on("exit", () => reject(new Error("Chrome exited: " + buf.slice(-500))));
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) listeners.forEach((l) => l(msg));
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params, sessionId }));
    });

  async function newPage({ width = 1280, height = 900, scheme = "light" } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    await s("Page.enable");
    await s("Runtime.enable");
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }] });
    return {
      async goto(url) {
        const loaded = new Promise((r) => {
          const l = (msg) => {
            if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") {
              listeners.splice(listeners.indexOf(l), 1);
              r();
            }
          };
          listeners.push(l);
        });
        await s("Page.navigate", { url });
        await loaded;
      },
      async eval(expression) {
        const res = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
        return res.result.value;
      },
      async screenshot(file) {
        const { data } = await s("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        fs.writeFileSync(file, Buffer.from(data, "base64"));
      },
      send: s,
      close: () => send("Target.closeTarget", { targetId }),
    };
  }

  return {
    newPage,
    async close() {
      try {
        await send("Browser.close");
      } catch {}
      if (proc.exitCode === null) await new Promise((r) => (proc.once("exit", r), setTimeout(r, 3000)));
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
