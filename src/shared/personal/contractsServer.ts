/**
 * The server side of a panel's contract (`server.ts`): what its actions and background
 * tasks are handed. Type-only, re-exported from `contracts.ts`, which keeps its own names.
 */
import type {
  PanelIntegrations,
  ServerFiles,
  ServerStore,
  SqlAnswer,
  SqlParam,
} from "./contracts.ts";

// --- the server -----------------------------------------------------------------

export type ServerContext = {
  /** The extension's id. */
  id: string;
  /** The extension's slice of the shared store, bound to `id`. */
  db: ServerStore;
  /**
   * A line for the panel log, `logs/panels.log` in the app's data folder, where
   * what the code prints goes too; never a user surface.
   */
  log: (message: string) => void;
  /**
   * The same read-only query a panel runs, over the views `manifest.json`
   * `sql` names, answered once (no subscription).
   */
  sql: (sql: string, params?: SqlParam[]) => Promise<SqlAnswer>;
  /** The integrations `manifest.json` `integrations` names, the same verbs the drawing gets. */
  integrations: PanelIntegrations;
  /** Keeping a file for the panel's pages to show in the app's own viewer. */
  files: ServerFiles;
};

export type ServerAction = (input: unknown, context: ServerContext) => unknown;

/**
 * A task the host runs on its own timer. `everyMs` under the floor
 * (`MIN_BACKGROUND_INTERVAL_MS`, 60 s) is clamped up to it; a task still
 * running when its next tick arrives is skipped, never overlapped; a throw
 * is logged and the timer keeps going.
 */
export type BackgroundTask = {
  everyMs: number;
  /** Run once as soon as the module loads (default true). */
  runOnStart?: boolean;
  run: (context: ServerContext) => unknown;
};

/** `server.ts` exports these two records by name; anything else is ignored. */
export type ServerModule = {
  actions?: Record<string, ServerAction>;
  background?: Record<string, BackgroundTask>;
};
