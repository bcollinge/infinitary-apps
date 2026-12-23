# Silent launches on a Mac

Apps and browsers a crew session starts stay out of the person's Dock, take no focus and crash without a message, with nothing for the crewmate to remember.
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

## Crash messages

When a program crashes, macOS can show "quit unexpectedly" over whatever the person is doing, one message for each crash.
Two crash reporters run on a Mac: the signed-in user's, which shows the message, and the system's, which saves a report and never shows one.
A program started in a login session inherits two crash ports that lead to the first.

So each crew start named above, a crewmate's Claude or Antigravity program, the first mate's own shell commands and the task browser's Chrome go through a small launcher (`scripts/quiet-crash.c`, `src/core/quietCrash.ts`) that clears both ports and then becomes the program, in the same process.
Everything the program starts inherits the cleared ports, through `env -i` and a sandbox too, and keeps them after its session or Infinitary ends, since no process of ours has to stay behind.
Both ports must go: a program with a crash handler of its own, as Chrome has, passes the crash on through the second.
Infinitary tries the launcher once as it opens; if the launcher does not run, crew programs start without it and the log says so.

The Mac still saves each report, in `/Library/Logs/DiagnosticReports`, which an administrator account can read, rather than in the person's own `~/Library/Logs/DiagnosticReports`.
The person's own apps, and what `open --show` opens, still show their messages, and no Mac setting changes.

macOS's `nohup` gives a program the two ports back, so a script of the same name (`resources/open-bin/nohup`) comes first on a crew shell's search path and runs the launcher again after it.

To check a crash without risking a message, crash a program that is no app and read which reporter took it: a report in the system's folder, not the person's.

## Not covered

For both: a task's registered stops, and a kept job's check and remove, which the app runs with its own environment (`runStop`, `src/core/tasks/leftoverPrograms.ts`).
For crash messages: `/usr/bin/nohup` by full path, and a plain `nohup` where the script is not on the search path, which is the first mate's own shell, a fenced session and any session on a macOS that does not honor the variables; `launchctl asuser`; and what `launchd` starts, an `ssh` session on this Mac included.
For the Dock and focus: `env -i`, `launchd` jobs, `sudo` and `ssh`, though the tests' own SSH server (`tests/helpers/sshServer.ts`) passes the variables on; `/usr/bin/open` by full path and AppleScript opens; windows an app draws or minimizes; a macOS that stops honoring the variables.

## Checking the Dock

A check of the Dock counts window tiles as well as app icons: the Dock's log says `Inserting tile` for both.
It also watches which app is in front and which windows are on screen for as long as the launch lasts.
Under the variables `lsappinfo` returns nothing, so a check runs without them.
