// The `open` on a crewmate's search path on a Mac (docs/silent-launches.md):
// scripts/open-launcher.m, compiled into gitignored vendor/open-bin/open as
// the git launcher is (scripts/build-git-launcher.ts), and shipped as
// Contents/Resources/open-bin/.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compileLauncher, ensureLauncher } from "./build-git-launcher.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(root, "scripts", "open-launcher.m");
const WORDS = ["-fobjc-arc", "-framework", "Cocoa", "-framework", "UniformTypeIdentifiers"];

export function compileOpenLauncher(out: string, { universal }: { universal: boolean }): void {
  compileLauncher(SOURCE, out, { universal, words: WORDS });
}

export function ensureOpenLauncher(binDir: string = join(root, "vendor", "open-bin")): boolean {
  return ensureLauncher({
    source: SOURCE,
    binDir,
    name: "open",
    words: WORDS,
    without: "apps a crew session opens with `open` then show in the Dock",
  });
}
