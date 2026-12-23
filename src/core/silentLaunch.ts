import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { clearSilentLaunch, hostEnv, SILENT_LAUNCH_VARIABLES, withTaskShell } from "./hostEnv";
import { hostPlatform } from "./platform";

/**
 * Apps a crew session starts on a Mac stay out of the person's Dock and take
 * no focus (docs/silent-launches.md): their environment carries
 * `SILENT_LAUNCH_VARIABLES`, and an `open` of the app's own comes first on
 * their search path (`scripts/open-launcher.m`), since `/usr/bin/open` asks
 * macOS to launch with an icon whatever the caller's environment says.
 */

type Shell = { env: Readonly<Record<string, string>>; path: readonly string[] };

/** Set once macOS answered that it honors the variables; `binDir` when this build has the `open`. */
let silent: { binDir?: string } | undefined;

export function configureSilentLaunch(config: { binDir?: string } | undefined): void {
  silent = config;
}

/**
 * `shell` with the variables and the `open` laid in; unchanged while off.
 * Applied where a session's shell takes its task's git key.
 */
export function withSilentLaunch(shell: Shell | undefined): Shell | undefined {
  if (!silent) return shell;
  return {
    env: {
      ...shell?.env,
      ...SILENT_LAUNCH_VARIABLES,
      ...(silent.binDir ? { INFINITARY_CREW_LAUNCH: silent.binDir } : {}),
    },
    path: [...(silent.binDir ? [silent.binDir] : []), ...(shell?.path ?? [])],
  };
}

/** The same over a whole environment, for a child that has no session shell. */
export function silentEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return withTaskShell(env, withSilentLaunch(undefined));
}

/**
 * The one line a crewmate reads where its shell launches silently, so what
 * the captain asked to see still appears.
 */
export function silentOpenLine(): string | undefined {
  if (!silent?.binDir) return undefined;
  // i18n-exempt: served to a crewmate model, not shown to a person
  return "Apps and browsers you start on this computer stay out of the Dock and take no focus, `open` included; open what the captain asked to see with `open --show`.";
}

export type SilentLaunchApp = {
  readonly packaged: boolean;
  readonly appDir: string;
  readonly resourcesDir: string;
};

/** The directory whose one file is the crew's `open` (`scripts/build-open-launcher.ts`). */
export function openLauncherDir(app: SilentLaunchApp): string {
  return app.packaged ? join(app.resourcesDir, "open-bin") : join(app.appDir, "vendor", "open-bin");
}

/**
 * Whether this macOS still honors the variables: a process carrying them
 * reads its activation policy as -1, unknown to LaunchServices. Any other
 * answer, or none, is no, so a macOS that drops the variables leaves apps
 * starting as before rather than aborting.
 */
export function macOSHonorsSilentLaunch(env: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/osascript",
      [
        "-l",
        "JavaScript",
        "-e",
        // i18n-exempt: the script macOS runs for the check
        'ObjC.import("AppKit"); $.NSApplication.sharedApplication.activationPolicy',
      ],
      { env, timeout: 5_000 },
      (error, stdout) => resolve(!error && stdout.trim() === "-1"),
    );
  });
}

/**
 * Checks this computer once, at each start of a composition that runs crew
 * sessions, and turns silent launches on where macOS honors them. A no-op
 * off a Mac. Never rejects. Where macOS does not honor the variables, what an
 * outer app's crew session laid into this process is taken out again, so no
 * child carries it; the crew-launch mark stays, since this app is still
 * unattended.
 */
export async function adoptSilentLaunch(
  app: SilentLaunchApp,
  honors: (env: NodeJS.ProcessEnv) => Promise<boolean> = macOSHonorsSilentLaunch,
): Promise<void> {
  configureSilentLaunch(undefined);
  if (hostPlatform() !== "darwin") return;
  if (!(await honors(hostEnv({ ...SILENT_LAUNCH_VARIABLES })).catch(() => false))) {
    const mark = process.env.INFINITARY_CREW_LAUNCH;
    clearSilentLaunch(process.env);
    if (mark !== undefined) process.env.INFINITARY_CREW_LAUNCH = mark;
    console.warn(
      "[host-env] silent launches: off, macOS did not honor them; apps crew sessions start show in the Dock",
    );
    return;
  }
  const binDir = openLauncherDir(app);
  const built = existsSync(join(binDir, "open"));
  configureSilentLaunch(built ? { binDir } : {});
  console.info(
    built
      ? "[host-env] silent launches: on"
      : "[host-env] silent launches: on, without the app's `open`, which this build does not carry",
  );
}
