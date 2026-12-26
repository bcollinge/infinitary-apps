import { z } from "zod";

/** An approved change, as the line holds it: a pushed branch at the approved version. */
export const batchChangeSchema = z.object({
  taskId: z.string(),
  branch: z.string(),
  /** The approved version of the branch. */
  head: z.string(),
  /** The kept approval that put this version in line, not a later approval at the same head. */
  approval: z.string().optional(),
  /** The change's presentation title. */
  title: z.string(),
  /** Absent for a change whose commit carries its presentation title. */
  squashSubject: z.string().optional(),
  /** The commit body, distinct from the pull request description. */
  body: z.string(),
  /** When it was approved (epoch ms): the line's order. */
  at: z.number(),
  /**
   * When this version last joined the line (epoch ms), which can be long after `at`: a version
   * repaired under a kept approval joins only once its checks pass. Absent on entries saved
   * before it was kept, whose time is unknown.
   */
  admitted: z.number().optional(),
  /**
   * This version came back after the task's crewmate was told to rebuild an earlier one, so it
   * goes behind the changes already waiting (docs/forge.md, "A change rebuilt while it waits").
   * An older app ignores it and orders it by `at`.
   */
  rebuilt: z.literal(true).optional(),
  /** Its own pull request, where it has one; closed with a link once the batch merges. */
  number: z.number().int().positive().optional(),
  /**
   * The repository an outside pull request comes from (`owner/name`), whose
   * approved head the batch carries unchanged as a merge commit's second
   * parent, so the host reads that pull request merged once the batch merges
   * and its author keeps their own commits (docs/forge.md, "An outside pull
   * request in a batch"). `number` names it, and is never closed with a note.
   */
  fork: z.string().optional(),
  /**
   * The branch its own pull request targets, when that is not the default
   * branch: a change stacked on another. It joins a batch only once that
   * branch's work is already in, so a batch never carries unapproved work.
   */
  base: z.string().optional(),
  /**
   * The task whose approved version this change was built on, while that
   * task had not merged (docs/task-graph.md, "A part that starts at
   * approval"); `base` names its pushed branch. The change waits in line,
   * never left out, until that task's work is merged or ahead of it.
   */
  after: z.string().optional(),
  /** The exact candidate and its host-read boundary at admission; older entries cannot substitute a parent. */
  admission: z
    .object({
      approval: z.string(),
      base: z.string(),
      parent: z
        .object({
          child: z.string(),
          task: z.string(),
          branch: z.string(),
          permission: z.string(),
          head: z.string(),
          base: z.string(),
        })
        .optional(),
    })
    .optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.fixes` on load. */
  fix: z.literal(true).optional(),
  /**
   * The held batch version a fix was built on, once its approval or a combine
   * verified it: the fix is carried as its own difference from it from then
   * on, and is left out, never carried whole, when its branch no longer builds
   * on it.
   */
  heldBase: z.string().optional(),
  /**
   * The open batch's version this change was rebuilt on while that batch
   * ran (docs/forge.md, "A change rebuilt on an open batch"), and the
   * changes, by task and approved version, that version carries in commit
   * order. It goes behind the other changes among them, carried as its own
   * difference from `head`, never whole; once any of those is neither ahead
   * of it at that version nor merged at it, that difference still goes while
   * it combines, and the change is left out for its crewmate to rebuild when
   * it clashes. This change's own earlier version may be among them: it never
   * waits for that one, whose files in `head` go with it (`ownWork`,
   * `src/core/batches/ownEarlier.ts`).
   */
  onBatch: z
    .object({
      head: z.string(),
      members: z.array(z.object({ taskId: z.string(), head: z.string() })),
    })
    .optional(),
});
export type BatchChange = z.infer<typeof batchChangeSchema>;

/** One person a batch's commit credits, as git names them. */
export const creditPersonSchema = z.object({ name: z.string(), email: z.string() });
export type CreditPerson = z.infer<typeof creditPersonSchema>;

/**
 * Who wrote a change's own commits (docs/forge.md, "Credit on a batch's
 * commit"): the author of the oldest one, and everyone else who authored one
 * or was named in one's `Co-authored-by` lines, each once, in the order met.
 */
export const batchCreditSchema = z.object({
  author: creditPersonSchema,
  coAuthors: z.array(creditPersonSchema),
});
export type BatchCredit = z.infer<typeof batchCreditSchema>;

/**
 * A change in the open batch: its own commit on the batch branch, and the
 * credit that commit carries, absent on records saved before credit was kept
 * and for an outside pull request, whose own commits keep their names.
 */
export const batchMemberSchema = batchChangeSchema.extend({
  /** Current approved parent whose verified replay let this member keep its earlier boundary. */
  appliedParent: z.string().optional(),
  commit: z.string(),
  credit: batchCreditSchema.optional(),
  /**
   * The files its merge with the batch clashed in, all marked generated on both sides, that
   * kept the batch's copy for the batch's generated commit to write again (docs/forge.md, "A
   * clash only in generated files"). Absent when there were none.
   */
  generatedKept: z.array(z.string()).optional(),
});
export type BatchMember = z.infer<typeof batchMemberSchema>;
