import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildQuietCrashLauncher } from "../../../scripts/build-load-supervisor";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { configureQuietCrash } from "../quietCrash";
import { readRunOutput } from "./bringOutput";
import { ProtectedSecrets } from "./protected";
import { SecretRequests } from "./requests";

const LAUNCHER = join(import.meta.dirname, "../../../vendor/load-bin/infinitary-quiet-crash");
beforeAll(buildQuietCrashLauncher, 60_000);

// Intent: INF-7917's approved plan, part 2 - a start the system refuses ends
// unavailable with its code, never an unknown outcome (docs/secrets.md, "Why a
// run failed"). Only a Mac refuses this one: Node starts a program with
// posix_spawn there, and on Linux with execvp, which runs a file with no #!
// line under /bin/sh. It sits apart from protected.test.ts so that file stays
// off the Mac-only list and keeps running on Linux for every change it reads.
describe.runIf(process.platform === "darwin")("a protected run on a Mac", () => {
  afterEach(() => configureQuietCrash(undefined));

  /** A run of one of the project's own files, with the captain's yes, to its end. */
  async function runOf(text: string) {
    const cwd = realpathSync(scratchDir("secrets-project-"));
    mkdirSync(join(cwd, "scripts"));
    writeFileSync(join(cwd, "scripts", "deploy"), text, { mode: 0o755 });
    const backend = await ProtectedSecrets.open({
      dir: scratchDir("secrets-owner-"),
      custody: disposableCustody(),
      authentication: { available: async () => true, confirm: async () => true },
      environment: () => hostEnv({}),
      initialize: true,
    });
    await backend.putSecret(
      "staging-deploy",
      "Staging deploy token",
      Buffer.from("ghp_invented0StagingDeploy7Q2xV9mK4tR8wL1nB6cZ3"),
      { discoverable: true },
    );
    const requests = new SecretRequests(backend);
    const receipt = await requests.inject({
      id: "deploy-staging",
      reason: "Deploy the reviewed staging build",
      env: { STAGING_DEPLOY_TOKEN: "staging-deploy" },
      argv: ["scripts/deploy"],
      cwd,
    });
    expect(receipt.state).toBe("waiting");
    const pending = requests.pending(receipt.request);
    if (!pending) throw new Error("not waiting");
    const proof = await backend.confirmUse(
      receipt.request,
      pending.digest,
      pending.expires,
      "Run deploy",
    );
    await requests.approve(receipt.request, proof);
    return { status: requests.status(receipt.request), history: backend.history() };
  }

  // The second row's intent: the user's report of "quit unexpectedly" messages
  // from crew sessions. The launcher that stops them always starts, so the
  // refusal of the program behind it must still end the run as one never started.
  it.each([
    ["by itself", false],
    ["through the launcher that keeps a crash off the screen", true],
  ])(
    "ends unavailable with ENOEXEC when the system refuses the program, %s",
    async (_way, quiet) => {
      if (quiet) configureQuietCrash(LAUNCHER);
      // A file with no #! line: Node's spawn throws this refusal rather than emitting it.
      const run = await runOf("echo never\n");
      const ended = { state: "unavailable", failure: { reason: "not-started", code: "ENOEXEC" } };
      expect(run.status).toMatchObject(ended);
      expect(run.history).toMatchObject([ended]);
    },
  );

  it("keeps the program's own end through that launcher", async () => {
    configureQuietCrash(LAUNCHER);
    const run = await runOf('#!/bin/sh\n[ -n "$STAGING_DEPLOY_TOKEN" ] && exit 7\n');
    expect(run.status).toMatchObject({ state: "completed", exitCode: 7 });
  });

  it("reads a source's output through that launcher, and a refused source as failed", async () => {
    configureQuietCrash(LAUNCHER);
    const dir = scratchDir("secrets-source-");
    const read = (name: string, text: string) => {
      writeFileSync(join(dir, name), text, { mode: 0o755 });
      const options = { argv0: name, cwd: dir, env: hostEnv({}) };
      return readRunOutput(join(dir, name), ["staging"], options, 10_000);
    };
    expect(await read("tell", '#!/bin/sh\nprintf "$1 token"\n')).toEqual({
      output: Buffer.from("staging token"),
    });
    expect(await read("no-line", "echo never\n")).toEqual({ failed: {} });
  });
});
