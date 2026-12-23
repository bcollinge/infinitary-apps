import { type ChildProcess, execFile } from "node:child_process";
import { constants } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { hostEnv } from "./hostEnv";
import { hostPlatform } from "./platform";
import type { BundledGitApp } from "./workspace/bundledGit";

/**
 * A program a crew session starts on a Mac crashes without macOS's "quit
 * unexpectedly" message (docs/silent-launches.md, "Crash messages"): it
 * starts through the app's own launcher (`scripts/quiet-crash.c`), and
 * everything it starts inherits the quiet.
 */

/** Set once the launcher ran here. */
let launcher: string | undefined;

export function configureQuietCrash(program: string | undefined): void {
  launcher = program;
}

/** The descriptor a refused start is read back on: the first past the standard three. */
const REFUSAL_FD = 3;

/** `file` started quietly; unchanged while off. */
export function quietCrash(
  file: string,
  args: readonly string[],
): { file: string; args: string[] } {
  return launcher ? { file: launcher, args: [file, ...args] } : { file, args: [...args] };
}

/**
 * The same for a caller that must tell a start the system refused from a
 * program that ran and failed. The launcher itself always starts, so the
 * refusal comes back through one more pipe, which `refusedStart` reads.
 */
export function quietCrashReported(
  file: string,
  args: readonly string[],
  argv0: string,
): { file: string; args: string[]; argv0?: string; pipes: "pipe"[] } {
  if (!launcher) return { file, args: [...args], argv0, pipes: [] };
  return {
    file: launcher,
    args: ["-a", argv0, "-e", String(REFUSAL_FD), file, ...args],
    pipes: ["pipe"],
  };
}

/**
 * Why the system refused the program of a `quietCrashReported` start, or
 * undefined once it runs. Settles at once for a start without the launcher,
 * whose refusal is the child's own error.
 */
export async function refusedStart(child: ChildProcess): Promise<{ code: string } | undefined> {
  const pipe = child.stdio[REFUSAL_FD] as Readable | undefined;
  if (!pipe) return undefined;
  let number = "";
  try {
    for await (const chunk of pipe) number += String(chunk);
  } catch {
    // The launcher itself did not start: the child's own error says why.
  }
  if (!number) return undefined;
  const name = Object.entries(constants.errno).find(([, value]) => value === Number(number))?.[0];
  return { code: name ?? "UNKNOWN" };
}

/** This build's own launcher: beside the archive in an installed app, in the checkout's vendor/ otherwise. */
function launcherPath(app: BundledGitApp): string {
  return app.packaged
    ? join(app.resourcesDir, "load-bin", "infinitary-quiet-crash")
    : join(app.appDir, "vendor", "load-bin", "infinitary-quiet-crash");
}

/** Whether the launcher runs a program here. */
function launcherRuns(program: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(program, ["/usr/bin/true"], { env: hostEnv(), timeout: 10_000 }, (error) =>
      resolve(!error),
    );
  });
}

/**
 * Once at start, before any session can open. A launcher that is missing or
 * will not run leaves crew programs starting as before rather than not at all.
 */
export async function adoptQuietCrash(
  app: BundledGitApp,
  runs: (program: string) => Promise<boolean> = launcherRuns,
): Promise<void> {
  configureQuietCrash(undefined);
  if (hostPlatform() !== "darwin") return;
  const program = launcherPath(app);
  if (!(await runs(program).catch(() => false))) {
    console.warn(
      "[host-env] quiet crashes: off, the launcher did not run; a crash in a crew session can show macOS's message",
    );
    return;
  }
  configureQuietCrash(program);
  console.info("[host-env] quiet crashes: on");
}
