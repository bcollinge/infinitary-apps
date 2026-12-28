import { execFileSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { SILENT_LAUNCH_VARIABLES } from "../../src/core/hostEnv";
import { SSH_SERVER_AVAILABLE, type SshServer, startSshServer } from "./sshServer";

// Intent: the user's ask that every app a session opens stays silently in the
// background. A journey's app started over SSH added a Dock icon because its
// SSH session lost the run's launch variables.

let server: SshServer | undefined;
afterEach(async () => {
  await server?.stop();
  vi.unstubAllEnvs();
});

it.runIf(SSH_SERVER_AVAILABLE)(
  "an SSH session carries the run's silent-launch variables beside the test's own",
  async () => {
    for (const [name, value] of Object.entries(SILENT_LAUNCH_VARIABLES)) vi.stubEnv(name, value);
    server = await startSshServer({ env: { OTHER_HOME: "/other user" } });
    const { program, args } = server.ssh();
    const printed = [...Object.keys(SILENT_LAUNCH_VARIABLES), "OTHER_HOME"]
      .map((name) => `echo "$${name}"`)
      .join("; ");
    expect(
      execFileSync(program, [...args, "-o", "BatchMode=yes", server.address, printed], {
        encoding: "utf8",
      }),
    ).toBe("1\n0\n/other user\n");
  },
);
