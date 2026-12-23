import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostBrowserOpen } from "@core/host";
import { SILENT_LAUNCH_VARIABLES } from "@core/hostEnv";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeNodeStandIn } from "../../../../tests/helpers/nodeStandIn";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";

/**
 * Where an app a crew session started puts its task browser's windows, read
 * from what the engine asks of a stand-in Chrome, so no window opens here.
 * Intent: the approved plan for silent crew launches, "a crew-run Infinitary
 * must not start its task browser minimized while the variables are set": a
 * Mac puts a minimized window in the Dock even then, and Chrome still reads it
 * back as normal, so only the request shows it.
 */

type Command = { method: string; params?: Record<string, unknown> };

/** Records each command, and attaches the page a browser asks for. */
const standIn = (record: string) => `const fs = require("node:fs");
const out = fs.createWriteStream(null, { fd: 4 });
const say = (message) => out.write(JSON.stringify(message) + "\\0");
const results = {
  "Browser.getVersion": { product: "Chrome/157.0.0.0" },
  "Target.createBrowserContext": { browserContextId: "C1" },
  "Target.createTarget": { targetId: "T1" },
  "Browser.getWindowForTarget": { windowId: 7 },
  "Page.getFrameTree": { frameTree: { frame: { id: "T1", url: "about:blank" } } },
};
let held = "";
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  const texts = (held + chunk).split("\\0");
  held = texts.pop();
  for (const text of texts) {
    const { id, method, params } = JSON.parse(text);
    fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ method, params }) + "\\n");
    if (method === "Browser.close") process.exit(0);
    if (method === "Target.createTarget") {
      say({ method: "Target.attachedToTarget", params: { sessionId: "S1", waitingForDebugger: true,
        targetInfo: { targetId: "T1", type: "page", browserContextId: "C1", url: "about:blank" } } });
    }
    say({ id, result: results[method] ?? {} });
  }
});
`;

const engines: ChromeEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.stop()));
});

const OPEN: HostBrowserOpen = {
  viewport: { width: 1280, height: 800 },
  proxy: { host: "127.0.0.1", port: 9, username: "u", password: "p" },
  allow: () => true,
  onRefused: () => undefined,
  onDownload: () => undefined,
  onNavigated: () => undefined,
  onLoadFailed: () => undefined,
  onDialog: async () => ({ accept: false }),
  onFileChooser: () => undefined,
  onPicker: () => undefined,
  onPopup: () => undefined,
  onPageError: () => undefined,
  onConsole: () => undefined,
  onNetwork: () => undefined,
  onGone: () => undefined,
  onClosed: () => undefined,
  onAsk: async () => false,
};

/** What a Mac's engine asked about its window while it opened one page. */
async function windowsAsked(env: NodeJS.ProcessEnv) {
  const dir = scratchDir("chrome-silent-");
  const record = join(dir, "commands.jsonl");
  const executable = join(dir, "chrome");
  writeNodeStandIn(executable, standIn(record));
  const engine = createChromeEngine({
    executable: () => executable,
    platform: "darwin",
    profileDir: join(dir, "profile"),
    downloadsDir: join(dir, "downloads"),
    env: () => env,
    // No page here pastes or copies.
    clipboard: {
      readText: () => "",
      keep: () => undefined,
      clear: () => undefined,
      empty: () => true,
    },
    log: () => undefined,
  });
  engines.push(engine);
  await engine.open(OPEN);
  const asked = () =>
    (existsSync(record) ? readFileSync(record, "utf8") : "")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Command);
  // The window is put away after the page is handed over.
  await vi.waitFor(() =>
    expect(asked().map((each) => each.method)).toContain("Browser.setWindowBounds"),
  );
  return {
    opened: asked().find((each) => each.method === "Target.createTarget")?.params,
    moved: asked()
      .filter((each) => each.method === "Browser.setWindowBounds")
      .map((each) => each.params?.bounds),
  };
}

/** This run's own environment may carry the variables. */
function ordinary(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of Object.keys(SILENT_LAUNCH_VARIABLES)) delete env[name];
  return env;
}

describe("the task browser of an app a crew session started", () => {
  it("opens and keeps its window off to the side, never minimized", async () => {
    const asked = await windowsAsked({ ...ordinary(), ...SILENT_LAUNCH_VARIABLES });
    expect(asked.opened).toMatchObject({ windowState: "normal", left: -4000, top: -4000 });
    expect(asked.moved).toEqual([{ left: -4000, top: -4000 }]);
  });

  it("still minimizes it in an app the person started", async () => {
    const asked = await windowsAsked(ordinary());
    expect(asked.opened).toMatchObject({ windowState: "minimized" });
    expect(asked.moved).toEqual([{ windowState: "minimized" }]);
  });
});
