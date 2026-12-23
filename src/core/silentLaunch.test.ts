import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personEnv, withTaskShell } from "./hostEnv";
import * as platform from "./platform";
import { recipientBase } from "./secrets/recipient";
import {
  adoptSilentLaunch,
  configureSilentLaunch,
  silentOpenLine,
  withSilentLaunch,
} from "./silentLaunch";

// Intent: the user's ask that every session open apps silently in the
// background, by a mechanism rather than a rule, while the person's own
// launches behave as before. macOS itself is checked by the Mac test of the
// `open` launcher (tests/open-launcher.test.ts).

const APP = { packaged: true, appDir: "/app", resourcesDir: "/nowhere/Resources" };
const VARIABLES = {
  __LSDONTCONNECTTOLAUNCHSERVICESD: "1",
  LSDONOTABORTIFNOASN: "0",
  INFINITARY_CREW_LAUNCH: "1",
};

// The run's own shell may carry them, and a test here may delete them.
beforeEach(() => {
  for (const name of Object.keys(VARIABLES)) vi.stubEnv(name, undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  configureSilentLaunch(undefined);
});

describe("a crew shell on a Mac that launches silently", () => {
  it("carries the variables and finds the app's open first", () => {
    configureSilentLaunch({ binDir: "/app/open-bin" });
    const env = withTaskShell(
      { PATH: "/usr/bin" },
      withSilentLaunch({ env: { KEY: "k" }, path: ["/app/axi-bin"] }),
    );
    expect(env).toEqual({
      ...VARIABLES,
      // Names the folder, so only that entry is ever taken off a search path.
      INFINITARY_CREW_LAUNCH: "/app/open-bin",
      KEY: "k",
      PATH: "/app/open-bin:/app/axi-bin:/usr/bin",
    });
    expect(silentOpenLine()).toContain("open --show");
  });

  it("is told of no open --show where the build carries no launcher", () => {
    configureSilentLaunch({});
    expect(withSilentLaunch(undefined)).toEqual({ env: VARIABLES, path: [] });
    expect(silentOpenLine()).toBeUndefined();
  });

  it("keeps the variables through a protected secret run", () => {
    expect(
      recipientBase({ PATH: "/usr/bin", OTHER: "x", ...VARIABLES }, "darwin", undefined),
    ).toEqual({ PATH: "/usr/bin", ...VARIABLES });
  });
});

describe("the check at start", () => {
  it("asks macOS with both variables set", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("darwin");
    const honors = vi.fn(async (env: NodeJS.ProcessEnv) => {
      expect(env).toMatchObject(VARIABLES);
      return true;
    });
    await adoptSilentLaunch(APP, honors);
    expect(honors).toHaveBeenCalledOnce();
    expect(withSilentLaunch(undefined)?.env).toEqual(VARIABLES);
  });

  it("drops what an outer app laid in where macOS no longer honors it", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("darwin");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [name, value] of Object.entries(VARIABLES)) vi.stubEnv(name, value);
    vi.stubEnv("INFINITARY_CREW_LAUNCH", "/outer/vendor/open-bin");
    vi.stubEnv("PATH", "/outer/vendor/open-bin:/usr/bin");
    await adoptSilentLaunch(APP, async () => false);
    expect(process.env).not.toHaveProperty("__LSDONTCONNECTTOLAUNCHSERVICESD");
    expect(process.env).not.toHaveProperty("LSDONOTABORTIFNOASN");
    expect(process.env.PATH).toBe("/usr/bin");
    // This app is still one a crew session started.
    expect(process.env.INFINITARY_CREW_LAUNCH).toBe("/outer/vendor/open-bin");
  });

  it("leaves the variables off and logs it on any other answer", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("darwin");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await adoptSilentLaunch(APP, async () => false);
    expect(withSilentLaunch(undefined)).toBeUndefined();
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("silent launches: off"));
  });

  it("never asks off a Mac", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    const honors = vi.fn(async () => true);
    await adoptSilentLaunch(APP, honors);
    expect(honors).not.toHaveBeenCalled();
    expect(withSilentLaunch(undefined)).toBeUndefined();
  });
});

describe("what the person opens themselves", () => {
  it("keeps their own search path where no crew session started the app", () => {
    vi.stubEnv("PATH", "/mine/vendor/open-bin:/usr/bin");
    expect(personEnv().PATH?.split(":")).toContain("/mine/vendor/open-bin");
  });

  it("carries none of it, even from an app a crew session started", () => {
    for (const [name, value] of Object.entries(VARIABLES)) vi.stubEnv(name, value);
    vi.stubEnv("INFINITARY_CREW_LAUNCH", "/outer/Resources/open-bin");
    // A folder of the person's own with the same name stays.
    vi.stubEnv("PATH", "/outer/Resources/open-bin:/mine/vendor/open-bin:/usr/bin");
    const env = personEnv();
    for (const name of Object.keys(VARIABLES)) expect(env).not.toHaveProperty(name);
    expect(env.PATH?.split(":")).not.toContain("/outer/Resources/open-bin");
    expect(env.PATH?.split(":")).toContain("/mine/vendor/open-bin");
  });
});
