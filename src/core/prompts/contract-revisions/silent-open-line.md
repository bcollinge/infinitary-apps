# Silent open line

On a Mac whose crew shells launch silently (`docs/silent-launches.md`), a crewmate reads one line saying that what it starts stays out of the Dock, and that what the captain asked to see opens with `open --show`.
The one served home is `silentOpenLine` in `src/core/silentLaunch.ts`, included only where the computer running the task launches silently.
This adds about 50 tokens by the app's characters-per-four estimate on such a crewmate; the first mate's fixed prompt is unchanged.
