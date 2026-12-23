# Silent launches on a Mac

A crewmate tests, photographs and previews by starting apps and browsers on the person's own Mac.
Each one that checks in with macOS gets a Dock icon and may take focus.
Infinitary keeps what a crew session starts out of the Dock in code, so no crewmate has to remember anything, while the person's own launches behave as ever.

## The variables

`SILENT_LAUNCH_VARIABLES` (`src/core/hostEnv.ts`) holds `__LSDONTCONNECTTOLAUNCHSERVICESD=1` and `LSDONOTABORTIFNOASN=0`, and `INFINITARY_CREW_LAUNCH=1`, the app's own mark that a crew session started a program.
Under them an app skips its check-in with macOS's launch service, so it has no Dock icon, and every program it starts inherits them.
`LSDONOTABORTIFNOASN` must be exactly `0`; `1` aborts apps.
Both are undocumented by Apple and measured on macOS 26, so each start asks macOS once whether it honors them (`macOSHonorsSilentLaunch`, `src/core/silentLaunch.ts`).
On any other answer they stay off, any inherited from an outer app are dropped, and the log says `[host-env] silent launches: off`.

## Who gets them

| Started by | Where |
| --- | --- |
| A crewmate's shell on this computer | `src/core/orchestrator/crewToolHooks.ts` |
| A crewmate's shell on a computer that runs work | `src/core/helper/sessionHost.ts` |
| A project's hooks | `src/core/hooks/hookRunner.ts` |
| A task's dependency install | `src/core/workspace/workspaceService.ts` |
| A protected secret run | `src/core/secrets/wiring.ts`, kept through `src/core/secrets/recipient.ts` |

`personEnv` takes them and the launcher's folder out of everything started for the person.
The first mate's shell and a fenced session get neither.

## `open`

`open` hands the launch to macOS, so the app it starts inherits nothing from the shell.
A launcher named `open` (`scripts/open-launcher.m`, shipped as `open-bin`) is first on a crew shell's search path.
It opens the app as a UI element, which has no Dock icon, without the two macOS variables but with the crew mark.
It refuses a flag it cannot honor silently.
`open --show`, with `--show` first, runs macOS's own `open` without the variables or the mark, for what the person asked to see.

## The task browser

An Infinitary that a crew session started runs its task browser's Chrome headless (`src/main/host/chrome/chromeEngine.ts`), since a Mac puts a minimized window in the Dock even from an app with no icon there.
In that copy sites see `HeadlessChrome`, a page asking for a passkey is told none is available, and nothing is handed to the person's own browser.
For a sign-in or passkey, open the copy with `open --show`.

## What it does not cover

- The task browser's own Dock icon, and the windows it minimizes in an Infinitary the person started.
- A command that drops its environment: `env -i`, a `launchd` job, `sudo` or `ssh`.
- `/usr/bin/open` by full path, a login shell that puts `/usr/bin` first, or AppleScript telling an app to open.
- A window an app draws on screen or minimizes.
- A macOS that stops honoring the variables.

## Checking by hand or in a test

A check of the Dock counts window tiles as well as app icons, and watches which app is in front and which windows are on screen for as long as the launch lasts.
The Dock's log names both, as `Inserting tile` for `handleDockEventMinimizeWindows` (a window) or `_handleLaunchNotification` (an app).
Under the variables `lsappinfo` returns nothing and AppleScript's "is running" answers false, so those checks run without them.
A test that reads either takes them out first (`tests/mac-app-launcher.test.ts`).
In a crewmate's shell on a Mac, the real-Chrome checks that expect a window or Google Chrome's own name fail (`src/main/host/chrome/chromeEngine.integration.test.ts`).
