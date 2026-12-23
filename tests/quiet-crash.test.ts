import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildQuietCrashLauncher } from "../scripts/build-load-supervisor";
import { adoptQuietCrash, configureQuietCrash } from "../src/core/quietCrash";
import { asTaskProgram } from "../src/core/taskPrograms";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * The launcher a Mac crew session's programs start through
 * (scripts/quiet-crash.c; docs/silent-launches.md, "Crash messages").
 * Intent: the user's report of some thirty "Chrome quit unexpectedly" messages
 * from crew sessions. A crash shows one only when it reaches the signed-in
 * user's crash reporter, through the crash ports a program inherits, so these
 * read a program's own ports and crash nothing.
 */

const ROOT = join(import.meta.dirname, "..");
const LAUNCHER = join(ROOT, "vendor", "load-bin", "infinitary-quiet-crash");
const NOHUP = join(ROOT, "resources", "open-bin", "nohup");

// "arm CMD..." runs CMD with both ports set, as a login session's programs have
// them however this run was started. Otherwise it prints what it was given.
const PROBE_SOURCE = `#include <fcntl.h>
#include <mach/mach.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
static const char *port(exception_mask_t mask) {
  exception_mask_t masks[EXC_TYPES_COUNT];
  mach_port_t ports[EXC_TYPES_COUNT];
  exception_behavior_t behaviors[EXC_TYPES_COUNT];
  thread_state_flavor_t flavors[EXC_TYPES_COUNT];
  mach_msg_type_number_t count = EXC_TYPES_COUNT;
  if (task_get_exception_ports(mach_task_self(), mask, masks, &count, ports, behaviors, flavors))
    return "unread";
  return count > 0 && ports[0] != MACH_PORT_NULL ? "set" : "cleared";
}
int main(int argc, char **argv) {
  if (argc > 2 && !strcmp(argv[1], "arm")) {
    mach_port_t own;
    mach_port_allocate(mach_task_self(), MACH_PORT_RIGHT_RECEIVE, &own);
    mach_port_insert_right(mach_task_self(), own, own, MACH_MSG_TYPE_MAKE_SEND);
    if (task_set_exception_ports(mach_task_self(), EXC_MASK_CRASH | EXC_MASK_CORPSE_NOTIFY, own,
                                 EXCEPTION_DEFAULT | MACH_EXCEPTION_CODES, THREAD_STATE_NONE))
      return 70;
    execv(argv[2], argv + 2);
    return 71;
  }
  printf("crash=%s passed-on=%s fd3=%s", port(EXC_MASK_CRASH), port(EXC_MASK_CORPSE_NOTIFY),
         fcntl(3, F_GETFD) == -1 ? "closed" : "open");
  for (int i = 0; i < argc; i++) printf(" [%s]", i == 0 && argv[0][0] == '/' ? "probe" : argv[i]);
  printf("\\n");
  return argc > 1 ? 3 : 0;
}
`;

const QUIET = "crash=cleared passed-on=cleared fd3=closed";

describe.skipIf(process.platform !== "darwin")("a crew program's launcher on a Mac", () => {
  let dir = "";
  let probe = "";
  const armed = (...words: string[]) =>
    spawnSync(probe, ["arm", ...words], { cwd: dir, encoding: "utf8" });

  beforeAll(() => {
    buildQuietCrashLauncher();
    dir = scratchDir("infinitary-quiet-crash-");
    probe = join(dir, "probe");
    writeFileSync(join(dir, "probe.c"), PROBE_SOURCE);
    execFileSync("cc", ["-o", probe, join(dir, "probe.c")]);
  }, 60_000);

  it("clears both crash ports for a program and everything it starts, env -i included", () => {
    expect(armed(probe).stdout).toBe("crash=set passed-on=set fd3=closed [probe]\n");
    expect(armed(LAUNCHER, probe).stdout).toBe(`${QUIET} [probe]\n`);
    expect(armed(LAUNCHER, "/usr/bin/env", "-i", "/bin/sh", "-c", `'${probe}' & wait`).stdout).toBe(
      `${QUIET} [probe]\n`,
    );
  });

  it("keeps them cleared behind the crew's nohup, which runs a command as macOS's does", () => {
    const kept = armed(LAUNCHER, "/bin/sh", NOHUP, probe, "two words");
    expect(kept.stdout).toBe(`${QUIET} [probe] [two words]\n`);
    expect(kept.status).toBe(3);
    const bare = spawnSync(NOHUP, [], { encoding: "utf8" });
    const real = spawnSync("/usr/bin/nohup", [], { encoding: "utf8" });
    expect([bare.status, bare.stderr]).toEqual([real.status, real.stderr]);
  });

  it("leaves a program its name, words, exit status and signals", async () => {
    const named = armed(LAUNCHER, "-a", "other name", probe, "-a", "", "x y");
    expect(named.stdout).toBe(`${QUIET} [other name] [-a] [] [x y]\n`);
    expect(named.status).toBe(3);
    const child = spawn(LAUNCHER, ["/bin/sh", "-c", "echo $$; exec sleep 30"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const pid = await new Promise((resolve) => child.stdout.once("data", resolve));
    expect(Number(String(pid))).toBe(child.pid);
    child.kill("SIGTERM");
    expect(await new Promise((resolve) => child.once("exit", (_code, why) => resolve(why)))).toBe(
      "SIGTERM",
    );
  });

  it("says why macOS refused a program, on the descriptor asked for or as a shell does", () => {
    const refused = (program: string) => {
      const { output, status } = spawnSync(LAUNCHER, ["-e", "3", program], {
        stdio: ["ignore", "pipe", "pipe", "pipe"],
        encoding: "utf8",
      });
      return { output: output.slice(1), status };
    };
    // ENOENT is 2 and ENOEXEC 8 on macOS (intro(2)).
    expect(refused(join(dir, "none"))).toEqual({ output: ["", "", "2"], status: 127 });
    const noLine = join(dir, "no-line");
    writeFileSync(noLine, "echo never\n", { mode: 0o755 });
    expect(refused(noLine)).toEqual({ output: ["", "", "8"], status: 126 });
    const ran = spawnSync(LAUNCHER, ["-e", "3", probe], {
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      encoding: "utf8",
    });
    expect(ran.output.slice(1)).toEqual([`${QUIET} [probe]\n`, "", ""]);
    const missing = spawnSync(LAUNCHER, ["infinitary-no-such-program"], { encoding: "utf8" });
    expect(missing).toMatchObject({
      status: 127,
      stderr: "infinitary-no-such-program: No such file or directory\n",
    });
  });
});

// Intent: the user's ruling that this needs care, since a mistake in what every
// crew session inherits would reach every project: with no launcher that
// works, crew commands still start.
describe.skipIf(process.platform !== "darwin")("the app's own try of the launcher at start", () => {
  const crewShell = () =>
    asTaskProgram("/bin/sh", ["-c", "pnpm test"], "darwin", { owner: "t1", label: "pnpm test" });
  const direct = { file: "/bin/sh", args: ["-c", "pnpm test"] };

  afterEach(() => {
    vi.restoreAllMocks();
    configureQuietCrash(undefined);
  });

  it("starts a crew shell through this checkout's launcher, which runs", async () => {
    await adoptQuietCrash({ packaged: false, appDir: ROOT, resourcesDir: "" });
    expect(crewShell()).toEqual({ file: LAUNCHER, args: [direct.file, ...direct.args] });
  });

  it.each([
    ["is missing", undefined],
    ["fails", "#!/bin/sh\nexit 1\n"],
    ["is no program macOS runs", "damaged\n"],
  ])("starts it as before, and logs it, when the launcher %s", async (_how, launcher) => {
    const resourcesDir = scratchDir("infinitary-resources-");
    if (launcher) {
      mkdirSync(join(resourcesDir, "load-bin"));
      writeFileSync(join(resourcesDir, "load-bin", "infinitary-quiet-crash"), launcher, {
        mode: 0o755,
      });
    }
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await adoptQuietCrash({ packaged: true, appDir: "", resourcesDir });
    expect(crewShell()).toEqual(direct);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("quiet crashes: off"));
  });
});
