# Silent launches on a Mac

| Test | Prerequisites | Budget |
| --- | --- | --- |
| `tests/open-launcher.test.ts` | Apple's compiler, a small app of its own opened through LaunchServices, and `osascript` (Mac only, skipped elsewhere) | 20 s (Mac slowest case 0.3 s; Linux skips it) |
| `tests/quiet-crash.test.ts` | Apple's compiler, the launcher it builds for both Mac chips, a small probe of its own, and macOS's `nohup` (Mac only, skipped elsewhere) | 5 s default, 60 s on the two builds (Mac slowest case 0.1 s; Linux skips it) |
| `src/main/host/chrome/chromeEngine.silentLaunch.integration.test.ts` | a scripted stand-in Chrome run as a real child process, recording what the engine asks about its windows | 5 s default |
| `tests/helpers/sshServer.test.ts` | the system's own `sshd` on loopback, ssh, ssh-keygen (a probe; skipped without them) | 5 s default (Mac 0.3 s) |
