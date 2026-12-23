# Silent launches on a Mac

A crewmate tests, photographs and previews by starting apps and browsers on the person's own Mac.
Each one that checks in with macOS gets a Dock icon and may take focus.
Infinitary keeps what a crew session starts out of the Dock in code, so no crewmate has to remember anything, while the person's own launches behave as ever.

## The two variables

`SILENT_LAUNCH_VARIABLES` (`src/core/hostEnv.ts`) holds `__LSDONTCONNECTTOLAUNCHSERVICESD=1` and `LSDONOTABORTIFNOASN=0`.
Under them an app skips its check-in with macOS's launch service, so it has no Dock icon, and every program it starts inherits them.
`LSDONOTABORTIFNOASN` must be exactly `0`; `1` aborts apps.
Both are undocumented by Apple and measured on macOS 26, so each start asks macOS once whether it honors them (`macOSHonorsSilentLaunch`, `src/core/silentLaunch.ts`).
On any other answer they stay off, and the log says `[host-env] silent launches: off`.

## Who gets them

| Started by | Where |
| --- | --- |
| A crewmate's shell on this computer | `src/core/orchestrator/crewToolHooks.ts` |
| A crewmate's shell on a computer that runs work | `src/core/helper/sessionHost.ts` |
| A project's hooks | `src/core/hooks/hookRunner.ts` |
| A task's dependency install | `src/core/workspace/workspaceService.ts` |
| A protected secret run | `src/core/secrets/wiring.ts`, kept through `src/core/secrets/recipient.ts` |

`personEnv` takes them out of everything started for the person.
The first mate's shell and a fenced session get neither.

## `open`

`open` hands the launch to macOS, so the app it starts inherits nothing from the shell.
A launcher named `open` (`scripts/open-launcher.m`, built into `vendor/open-bin` and shipped as `open-bin`) is first on a crew shell's search path.
It takes both variables out of its own process, since its own calls to macOS time out under them, and out of the app it opens, then opens that app as a UI element, which has no Dock icon.
It reads `-a`, `-b`, `-e`, `-t`, `-f`, `-F`, `-g`, `-j`, `-n`, `-R`, `-u`, `-W`, `--args`, `--env`, `--arch`, `--stdin`, `--stdout` and `--stderr`, and refuses any other flag, naming `--show`.
`open --show` runs macOS's own `open` without the variables, for what the person asked to see; a crewmate's instructions name it in one line.

## The task browser

An Infinitary that a crew session started runs its task browser's Chrome headless (`src/main/host/chrome/chromeEngine.ts`).
A Mac puts a minimized window in the Dock even when its app has no icon there, and keeps 40 points of a window moved off the screen in sight, so no window is safe.
In that copy sites see `HeadlessChrome`, no passkey prompt appears, and there is no window to bring up for a sign-in.
An Infinitary the person started runs Chrome as before.

## What it does not cover

- The task browser itself, which keeps its own Dock icon.
  In an Infinitary the person started, it still minimizes its windows, each a Dock item.
- A command that drops its environment: `env -i`, a `launchd` job, `sudo` or `ssh`.
- `/usr/bin/open` named by full path, or a login shell that puts `/usr/bin` ahead of the launcher.
- AppleScript telling an app to open.
- A window an app draws on screen, or minimizes: a minimized window goes to the Dock under the variables too.
- A macOS that stops honoring the variables.

## Checking by hand or in a test

A check of the Dock counts window tiles as well as app icons.
The Dock's log names both, as `Inserting tile` for `handleDockEventMinimizeWindows` (a window) or `_handleLaunchNotification` (an app).
Under the variables `lsappinfo` returns nothing and AppleScript's "is running" answers false, so those checks run without them.
A test that reads either takes them out first (`tests/mac-app-launcher.test.ts`).
In a crewmate's shell on a Mac, the real-Chrome checks that expect a window or Google Chrome's own name fail (`src/main/host/chrome/chromeEngine.integration.test.ts`).
