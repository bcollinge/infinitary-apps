# Silent launches on a Mac

Apps and browsers a crew session starts stay out of the person's Dock and take no focus, with nothing for the crewmate to remember.
The person's own launches behave as ever.

`SILENT_LAUNCH_VARIABLES` (`src/core/hostEnv.ts`) holds two macOS variables that make an app skip its check-in with macOS's launch service, so it has no Dock icon, and everything it starts inherits them.
The two are undocumented, so each start asks macOS once whether it honors them (`src/core/silentLaunch.ts`); if not, they stay off and the log says so.
Crew shells, hooks, dependency installs, protected secret runs and a task page's saved start (`src/core/browser/pageStarts.ts`) carry both; `personEnv` takes them out of everything started for the person.
A fenced session gets none.

`open` hands the launch to macOS, which gives the app a Dock icon whatever the shell says.
So a shell script of the same name (`resources/open-bin/open`) comes first on a crew shell's search path.
Where the caller carries the variables it opens nothing and prints one line: run the app's own program (`Name.app/Contents/MacOS`), which inherits the variables.
`open --show`, with `--show` first, runs the real `open` without any of them, for what the person asked to see.
Without them it is the real `open`.

On a Mac every Infinitary, however it was started, runs its task browser's Chrome headless and under these variables (`docs/task-browser.md`, "Installed browser engines").

Not covered: `env -i`, `launchd` jobs, `sudo` and `ssh`, though the tests' own SSH server (`tests/helpers/sshServer.ts`) passes the variables on; `/usr/bin/open` by full path and AppleScript opens; windows an app draws or minimizes; a macOS that stops honoring the variables.

A check of the Dock counts window tiles as well as app icons: the Dock's log says `Inserting tile` for both.
It also watches which app is in front and which windows are on screen for as long as the launch lasts.
Under the variables `lsappinfo` returns nothing, so a check runs without them.
