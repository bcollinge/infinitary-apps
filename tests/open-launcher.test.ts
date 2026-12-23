import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SILENT_LAUNCH_VARIABLES } from "../src/core/hostEnv";
import { macOSHonorsSilentLaunch } from "../src/core/silentLaunch";

/**
 * The `open` on a Mac crewmate's search path (resources/open-bin/open;
 * docs/silent-launches.md), run against a small app of its own.
 * Intent: the user's ask that every session open apps silently in the
 * background, so none appears in the Dock or takes focus. The app's own
 * plist keeps it out of the Dock, so the real open shows nothing here.
 */

const run = promisify(execFile);
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const OPEN = join(import.meta.dirname, "..", "resources", "open-bin", "open");

const APP_SOURCE = `#import <Cocoa/Cocoa.h>
int main(void) {
  @autoreleasepool {
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    NSString *line = [NSString stringWithFormat:@"silent=%@,%@ crew=%@\\n",
        env[@"__LSDONTCONNECTTOLAUNCHSERVICESD"] ?: @"-",
        env[@"LSDONOTABORTIFNOASN"] ?: @"-", env[@"INFINITARY_CREW_LAUNCH"] ?: @"-"];
    [NSApplication sharedApplication];
    [line writeToFile:[NSBundle.mainBundle.bundlePath stringByAppendingString:@".log"]
           atomically:YES encoding:NSUTF8StringEncoding error:NULL];
  }
  return 0;
}
`;

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Probe</string>
<key>CFBundleIdentifier</key><string>com.example.infinitary-open-check</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
`;

vi.setConfig({ testTimeout: 20_000 });

describe.skipIf(process.platform !== "darwin")("a crewmate's open on a Mac", () => {
  let dir = "";
  let app = "";
  let log = "";
  // A crew shell's own environment, and one the person's terminal has.
  const crew: NodeJS.ProcessEnv = { ...process.env, ...SILENT_LAUNCH_VARIABLES };
  const person: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(SILENT_LAUNCH_VARIABLES)) delete person[name];

  const written = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  const opened = (env: NodeJS.ProcessEnv, ...words: string[]) => run(OPEN, words, { env });

  beforeAll(() => {
    // LaunchServices ignores parts of an app's plist under /private/tmp, where
    // scratchDir puts its folders.
    const cache = join(import.meta.dirname, "..", "node_modules", ".cache");
    mkdirSync(cache, { recursive: true });
    dir = realpathSync(mkdtempSync(join(cache, "infinitary-open-launcher-")));
    app = join(dir, "Probe.app");
    log = `${app}.log`;
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), PLIST);
    writeFileSync(join(dir, "probe.m"), APP_SOURCE);
    execFileSync("cc", [
      "-fobjc-arc",
      "-framework",
      "Cocoa",
      "-o",
      join(app, "Contents", "MacOS", "Probe"),
      join(dir, "probe.m"),
    ]);
  }, 30_000);

  afterAll(() => {
    if (app) execFileSync(LSREGISTER, ["-u", app]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => rmSync(log, { force: true }));

  it("opens nothing in a crew session and says what to run instead", async () => {
    await expect(opened(crew, "-n", "-W", app)).rejects.toMatchObject({
      code: 1,
      stderr:
        "open: not run, it would add a Dock icon; run the app's own program (Name.app/Contents/MacOS/...), which stays out of the Dock, or use open --show for what was asked to be seen\n",
    });
    expect(written()).toBe("");
  });

  it("hands --show to the real open without the variables", async () => {
    await opened(crew, "--show", "-n", "-W", app);
    expect(written()).toBe("silent=-,- crew=-\n");
  });

  it("is the real open where no crew session started the caller", async () => {
    await opened(person, "-n", "-W", app);
    expect(written()).toBe("silent=-,- crew=-\n");
  });

  it("finds macOS honoring the variables", async () => {
    expect(await macOSHonorsSilentLaunch(crew)).toBe(true);
    expect(await macOSHonorsSilentLaunch(person)).toBe(false);
  });
});
