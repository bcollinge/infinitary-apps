import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostBrowserOpen } from "@core/host";
import { SILENT_LAUNCH_VARIABLES } from "@core/hostEnv";
import { afterEach, describe, expect, it } from "vitest";
import { writeNodeStandIn } from "../../../../tests/helpers/nodeStandIn";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";

/**
 * How an app a crew session started runs its task browser's Chrome, read from
 * what the engine asks of a stand-in, so no browser opens here.
 * Intent: the approved plan for silent crew launches, "a crew-run Infinitary
 * must not start its task browser minimized while the variables are set", and
 * the user's ask that sessions open a browser silently in the background: a
 * Mac puts a minimized window in the Dock even under the variables, and keeps
 * part of one moved off the screen in sight, so only headless shows nothing.
 * No window there means no passkey prompt to wait on, and no click that could
 * call for the person's own browser.
 */

type Command = { method?: string; params?: Record<string, unknown>; started?: string[] };

/** Records its launch flags and each command, and attaches the page a browser asks for. */
const standIn = (record: string) => `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ started: process.argv.slice(2) }) + "\\n");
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
      // A link from another app, which the person's own browser is handed.
      say({ method: "Target.attachedToTarget", params: { sessionId: "S2", waitingForDebugger: true,
        targetInfo: { targetId: "T2", type: "page", url: "https://elsewhere.example/" } } });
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

/** How a Mac's engine started Chrome and what it asked about its window to open one page. */
async function windowsAsked(env: NodeJS.ProcessEnv) {
  const dir = scratchDir("chrome-silent-");
  const record = join(dir, "commands.jsonl");
  const executable = join(dir, "chrome");
  const handed: (string | undefined)[] = [];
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
    ownBrowser: (url) => {
      handed.push(url);
    },
    log: () => undefined,
  });
  engines.push(engine);
  // The window is put away, or left alone, before the page is handed over.
  const page = await engine.open(OPEN);
  // Stopping waits for Chrome, so whatever it reported has been acted on.
  await engine.stop();
  const asked = (existsSync(record) ? readFileSync(record, "utf8") : "")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Command);
  return {
    headless: asked.find((each) => each.started)?.started?.includes("--headless=new"),
    opened: asked.find((each) => each.method === "Target.createTarget")?.params,
    handed,
    offersItsWindow: page.showWindow !== undefined,
    moved: asked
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
  it("runs Chrome headless, with no window to move and none for the person's browser", async () => {
    // As the app `open` started holds them: the mark, without macOS's two.
    const asked = await windowsAsked({ ...ordinary(), INFINITARY_CREW_LAUNCH: "1" });
    expect(asked.headless).toBe(true);
    expect(asked.opened).not.toHaveProperty("windowState");
    expect(asked.moved).toEqual([]);
    expect(asked.offersItsWindow).toBe(false);
    expect(asked.handed).toEqual([]);
  });

  it("still minimizes a window in an app the person started", async () => {
    const asked = await windowsAsked(ordinary());
    expect(asked.headless).toBe(false);
    expect(asked.opened).toMatchObject({ windowState: "minimized" });
    expect(asked.moved).toEqual([{ windowState: "minimized" }]);
    expect(asked.offersItsWindow).toBe(true);
    expect(asked.handed).toEqual(["https://elsewhere.example/"]);
  });
});
