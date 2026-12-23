import { afterEach, describe, expect, it, vi } from "vitest";
import * as platform from "./platform";
import { adoptQuietCrash, configureQuietCrash } from "./quietCrash";
import { asTaskProgram } from "./taskPrograms";

// Intent: the user's report of some thirty "Chrome quit unexpectedly" messages
// from crew sessions: a program one starts crashes without a message, while
// the person's own apps keep theirs. The launcher itself is run by its Mac
// test (tests/quiet-crash.test.ts).

const APP = { packaged: true, appDir: "/app", resourcesDir: "/nowhere/Resources" };
const LAUNCHER = "/nowhere/Resources/load-bin/infinitary-quiet-crash";
const TASK = { owner: "t1", label: "pnpm test" };

afterEach(() => {
  vi.restoreAllMocks();
  configureQuietCrash(undefined);
});

describe("a task's program on a Mac whose launcher runs", () => {
  it("starts through the launcher, and one with no task does not", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("darwin");
    const runs = vi.fn(async () => true);
    await adoptQuietCrash(APP, runs);
    expect(runs).toHaveBeenCalledExactlyOnceWith(LAUNCHER);
    expect(asTaskProgram("/bin/sh", ["-c", "pnpm test"], "darwin", TASK)).toEqual({
      file: LAUNCHER,
      args: ["/bin/sh", "-c", "pnpm test"],
    });
    // The first mate's own client.
    expect(asTaskProgram("agy", ["--acp"], "darwin")).toEqual({ file: "agy", args: ["--acp"] });
  });
});

describe("a computer without the launcher", () => {
  it("starts a task's program as before and logs it when the launcher will not run", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("darwin");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await adoptQuietCrash(APP, async () => false);
    expect(asTaskProgram("/bin/sh", ["-c", "pnpm test"], "darwin", TASK)).toEqual({
      file: "/bin/sh",
      args: ["-c", "pnpm test"],
    });
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("quiet crashes: off"));
  });

  it("never looks for it off a Mac", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    const runs = vi.fn(async () => true);
    await adoptQuietCrash(APP, runs);
    expect(runs).not.toHaveBeenCalled();
  });
});
