import { execFile, execFileSync } from "node:child_process";
import {
  cpSync,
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
import { compileOpenLauncher } from "../scripts/build-open-launcher.ts";
import { SILENT_LAUNCH_VARIABLES } from "../src/core/hostEnv";
import { macOSHonorsSilentLaunch } from "../src/core/silentLaunch";

/**
 * The `open` on a Mac crewmate's search path (scripts/open-launcher.m;
 * docs/silent-launches.md), compiled and run against a small app of its own.
 * Intent: the user's ask that every session open apps silently in the
 * background, so none appears in the Dock or takes focus. The app says how
 * macOS counts it: activation policy 1 is a UI element, with no Dock icon,
 * where an ordinary start of the same app reads 0.
 */

const run = promisify(execFile);
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

const APP_SOURCE = `#import <Cocoa/Cocoa.h>
static void say(NSString *line) {
  NSString *log = [NSBundle.mainBundle.bundlePath stringByAppendingString:@".log"];
  FILE *file = fopen(log.UTF8String, "a");
  fprintf(file, "%s\\n", line.UTF8String);
  fclose(file);
}
@interface Probe : NSObject <NSApplicationDelegate>
@end
@implementation Probe
- (void)applicationDidFinishLaunching:(NSNotification *)note {
  NSDictionary *env = NSProcessInfo.processInfo.environment;
  say([NSString stringWithFormat:@"started policy=%ld silent=%@,%@ crew=%@ extra=%@",
      (long)NSApp.activationPolicy, env[@"__LSDONTCONNECTTOLAUNCHSERVICESD"] ?: @"-",
      env[@"LSDONOTABORTIFNOASN"] ?: @"-", env[@"INFINITARY_CREW_LAUNCH"] ?: @"-",
      env[@"PROBE_EXTRA"] ?: @"-"]);
  if (env[@"PROBE_PATH"]) say([@"path=" stringByAppendingString:env[@"PATH"] ?: @"-"]);
  [NSTimer scheduledTimerWithTimeInterval:1 repeats:NO block:^(NSTimer *t) { exit(0); }];
}
- (void)application:(NSApplication *)app openURLs:(NSArray<NSURL *> *)urls {
  for (NSURL *url in urls) say([@"opened " stringByAppendingString:url.lastPathComponent]);
}
@end
int main(void) {
  @autoreleasepool {
    Probe *probe = [Probe new];
    NSApplication.sharedApplication.delegate = probe;
    [NSApplication.sharedApplication run];
  }
}
`;

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Probe</string>
<key>CFBundleIdentifier</key><string>com.example.infinitary-open-check</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleDocumentTypes</key><array><dict>
<key>CFBundleTypeExtensions</key><array><string>infinitaryopencheck</string></array>
<key>CFBundleTypeRole</key><string>Editor</string>
</dict></array>
</dict></plist>
`;

vi.setConfig({ testTimeout: 20_000 });

describe.skipIf(process.platform !== "darwin")("a crewmate's open on a Mac", () => {
  let dir = "";
  let open = "";
  let app = "";
  let log = "";
  // A crew shell's own environment, which the launcher must not hand on.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...SILENT_LAUNCH_VARIABLES,
    PROBE_EXTRA: "yes",
  };

  const lines = () =>
    existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  const opened = (...words: string[]) => run(open, words, { env, cwd: dir });
  /** What the app wrote, once it has and has ended, so the next open starts it again. */
  const wrote = async (count: number) => {
    await vi.waitFor(async () => {
      expect(lines()).toHaveLength(count);
      await expect(run("/usr/bin/pgrep", ["-f", `${dir}/.*/Probe$`])).rejects.toBeTruthy();
    }, 10_000);
    return lines().sort();
  };

  beforeAll(() => {
    // LaunchServices ignores the types and bundle id of an app under /private/tmp,
    // where scratchDir puts its folders.
    const cache = join(import.meta.dirname, "..", "node_modules", ".cache");
    mkdirSync(cache, { recursive: true });
    dir = realpathSync(mkdtempSync(join(cache, "infinitary-open-launcher-")));
    open = join(dir, "open");
    compileOpenLauncher(open, { universal: false });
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
    execFileSync(LSREGISTER, ["-f", app]);
  }, 30_000);

  afterAll(() => {
    if (app) execFileSync(LSREGISTER, ["-u", app]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => writeFileSync(log, ""));

  it("opens an app as a UI element, with the caller's environment less the variables", async () => {
    await opened("-g", "-j", app);
    expect(await wrote(1)).toEqual(["started policy=1 silent=-,- crew=1 extra=yes"]);
  });

  it("opens a document with the app that owns its type", async () => {
    const document = join(dir, "note.infinitaryopencheck");
    writeFileSync(document, "note");
    await opened(document);
    expect(await wrote(2)).toEqual([
      "opened note.infinitaryopencheck",
      "started policy=1 silent=-,- crew=1 extra=yes",
    ]);
  });

  // A UI element by its own plist, so the real open shows nothing here either.
  it("hands --show to the real open without the variables", async () => {
    const shown = join(dir, "Shown.app");
    log = `${shown}.log`;
    cpSync(app, shown, { recursive: true });
    const plist = join(shown, "Contents", "Info.plist");
    writeFileSync(
      plist,
      PLIST.replace(
        "infinitary-open-check</string>",
        "infinitary-open-check-shown</string>",
      ).replace("</dict></plist>", "<key>LSUIElement</key><true/></dict></plist>"),
    );
    execFileSync(LSREGISTER, ["-f", shown]);
    try {
      const crew = {
        ...env,
        PROBE_PATH: "yes",
        INFINITARY_CREW_LAUNCH: dir,
        PATH: `${dir}:/usr/bin:/mine/open-bin`,
      };
      await run(open, ["--show", "-n", "-W", shown], { env: crew, cwd: dir });
      // No crew mark: only the real open was run.
      expect(lines()).toEqual([
        "started policy=1 silent=-,- crew=- extra=yes",
        "path=/usr/bin:/mine/open-bin",
      ]);
      // The app shows nothing either way, so the real open also answers in its own words.
      await expect(opened("--show", "no-such-file")).rejects.toMatchObject({
        stderr: `The file ${join(dir, "no-such-file")} does not exist.\n`,
      });
    } finally {
      execFileSync(LSREGISTER, ["-u", shown]);
      log = `${app}.log`;
    }
  });

  it("refuses any other flag on one line and opens nothing", async () => {
    for (const [words, flag] of [
      [["-n", app], "-n"],
      [["-a", app, "--args", "one"], "--args"],
    ] as const) {
      await expect(opened(...words)).rejects.toMatchObject({
        code: 1,
        stderr: `open: ${flag} is not supported here; run open without it, or run the program inside the app (Name.app/Contents/MacOS), which stays out of the Dock\n`,
      });
    }
    await expect(opened("-g", "--show", app)).rejects.toMatchObject({
      stderr: "open: put --show first: open --show …\n",
    });
    expect(lines()).toEqual([]);
  });

  it("finds macOS honoring the variables the launcher clears", async () => {
    expect(await macOSHonorsSilentLaunch(env)).toBe(true);
    const without = { ...process.env };
    for (const name of Object.keys(SILENT_LAUNCH_VARIABLES)) delete without[name];
    expect(await macOSHonorsSilentLaunch(without)).toBe(false);
  });
});
