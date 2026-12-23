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

describe("a computer that is no Mac", () => {
  it("never looks for the launcher", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    const runs = vi.fn(async () => true);
    await adoptQuietCrash(APP, runs);
    expect(runs).not.toHaveBeenCalled();
  });
});
