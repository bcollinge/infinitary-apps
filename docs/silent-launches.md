# Silent launches on a Mac

Apps and browsers a crew session starts stay out of the person's Dock and take no focus, with nothing for the crewmate to remember.
The person's own launches behave as ever.

`SILENT_LAUNCH_VARIABLES` (`src/core/hostEnv.ts`) holds two macOS variables that make an app skip its check-in with macOS's launch service, so it has no Dock icon, and everything it starts inherits them.
The two are undocumented, so each start asks macOS once whether it honors them (`src/core/silentLaunch.ts`); if not, they stay off and the log says so.
It also holds `INFINITARY_CREW_LAUNCH`, the app's own mark that a crew session started a program, which changes nothing in macOS.
Crew shells, hooks, dependency installs, protected secret runs and a task page's saved start (`src/core/browser/pageStarts.ts`) carry all of them; `personEnv` takes them out of everything started for the person.
A fenced session gets none.

`open` hands the launch to macOS, which gives the app a Dock icon whatever the shell says.
So a shell script of the same name (`resources/open-bin/open`) comes first on a crew shell's search path.
Where `INFINITARY_CREW_LAUNCH` is set it opens nothing and prints one line: run the app's own program (`Name.app/Contents/MacOS`), which inherits the variables.
`open --show`, with `--show` first, runs the real `open` without any of them, for what the person asked to see.
Without the mark it is the real `open`.

A crew-started Infinitary runs its task browser's Chrome headless, since a Mac puts a minimized window in the Dock even from an app with no icon there.
In that copy sites see `HeadlessChrome`, a page asking for a passkey is told none is available, and nothing is handed to the person's own browser.
For a sign-in or passkey, open the copy with `open --show`.

Not covered: the task browser's own Dock icon and the windows it minimizes in an Infinitary the person started; `env -i`, `launchd` jobs, `sudo` and `ssh`; `/usr/bin/open` by full path and AppleScript opens; windows an app draws or minimizes; a macOS that stops honoring the variables.

A check of the Dock counts window tiles as well as app icons: the Dock's log says `Inserting tile` for both.
It also watches which app is in front and which windows are on screen for as long as the launch lasts.
Under the variables `lsappinfo` returns nothing, so a check runs without them.
In a crewmate's shell, the real-Chrome checks that expect a window or Google Chrome's name fail (`chromeEngine.integration.test.ts`).
