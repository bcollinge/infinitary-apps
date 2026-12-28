import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HostBrowserOpen } from "@core/host";
import { SILENT_LAUNCH_VARIABLES } from "@core/hostEnv";
import { configureQuietCrash } from "@core/quietCrash";
import { afterEach, describe, expect, it } from "vitest";
import { writeNodeStandIn } from "../../../../tests/helpers/nodeStandIn";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";

/**
 * How a Mac's engine runs its task browser's Chrome, read from what it asks of
 * a stand-in, so no browser opens here.
 * Intent: the captain's report that task browsers' windows "get added to the
 * dock", and the card "May I run crewmates' browsers with no window at all?":
 * no window, the variables that keep macOS from counting it as running, the
 * installed Chrome's normal name, and no window to show for a passkey.
 */

type Command = {
  method?: string;
  params?: Record<string, unknown>;
  started?: string[];
  env?: NodeJS.ProcessEnv;
};

/** Records its launch flags and each command, and attaches the page a browser asks for. */
const standIn = (record: string) => `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ started: process.argv.slice(2), env: process.env }) + "\\n");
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

/** The version lines of an installed Google Chrome's Info.plist. */
const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleShortVersionString</key>
\t<string>159.0.8154.113</string>
</dict>
</plist>
`;

/** How a Mac's engine started Chrome and what it asked about its window to open one page. */
async function windowsAsked(env: NodeJS.ProcessEnv) {
  const dir = scratchDir("chrome-silent-");
  const record = join(dir, "commands.jsonl");
  const executable = join(dir, "Contents", "MacOS", "chrome");
  mkdirSync(dirname(executable), { recursive: true });
  writeFileSync(join(dir, "Contents", "Info.plist"), INFO_PLIST);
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
  // The window is put away, or left alone, before the page is handed over.
  const page = await engine.open(OPEN);
  // Stopping waits for Chrome, so whatever it reported has been acted on.
  await engine.stop();
  const asked = (existsSync(record) ? readFileSync(record, "utf8") : "")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Command);
  const start = asked.find((each) => each.started);
  return {
    headless: start?.started?.includes("--headless=new"),
    userAgent: start?.started?.find((flag) => flag.startsWith("--user-agent=")),
    env: start?.env,
    opened: asked.find((each) => each.method === "Target.createTarget")?.params,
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

describe("a Mac's task browser", () => {
  it("runs Chrome headless under its normal name, with no window to move or show", async () => {
    const asked = await windowsAsked(ordinary());
    expect(asked.headless).toBe(true);
    expect(asked.env).toMatchObject(SILENT_LAUNCH_VARIABLES);
    expect(asked.userAgent).toBe(
      "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
    );
    expect(asked.opened).not.toHaveProperty("windowState");
    expect(asked.moved).toEqual([]);
    expect(asked.offersItsWindow).toBe(false);
  });

  // Intent: the user's report of some thirty "Chrome quit unexpectedly" messages.
  it("starts Chrome through the launcher that keeps its crash off the screen", async () => {
    const launcher = join(scratchDir("chrome-launcher-"), "launcher.sh");
    const seen = `${launcher}.seen`;
    writeFileSync(launcher, `#!/bin/sh\nprintf %s "\${1##*/}" > "${seen}"\nexec "$@"\n`, {
      mode: 0o755,
    });
    configureQuietCrash(launcher);
    try {
      // Its private pipe reaches Chrome past the launcher: the page opened.
      expect((await windowsAsked(ordinary())).opened).toMatchObject({ url: "about:blank" });
    } finally {
      configureQuietCrash(undefined);
    }
    expect(readFileSync(seen, "utf8")).toBe("chrome");
  });
});
