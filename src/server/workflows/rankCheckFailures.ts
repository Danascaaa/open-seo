import type { RankCheckTaskInput } from "@/server/lib/dataforseo";
import type { RankTrackingConfig } from "@/types/schemas/rank-tracking";

/** A keyword/device pair that ended a run without a result, and why. */
export interface RankCheckFailure extends RankCheckTaskInput {
  reason: string;
}

// The message is stored on the run and shown in full, and a run can hold 1000
// keywords: past this many names it stops being readable.
const MAX_NAMED_FAILURES = 25;

/** Expand keywords into one task input per keyword/device pair. */
export function expandToTaskInputs(
  keywords: Array<{ id: string; keyword: string }>,
  devices: RankTrackingConfig["devices"],
): RankCheckTaskInput[] {
  const deviceList: Array<"desktop" | "mobile"> =
    devices === "both" ? ["desktop", "mobile"] : [devices];
  return keywords.flatMap((kw) =>
    deviceList.map((device) => ({
      keyword: kw.keyword,
      keywordId: kw.id,
      device,
    })),
  );
}

/**
 * Name every keyword/device pair a run left without a result, grouped by
 * cause, or null when nothing is missing. The saved snapshots decide what is
 * missing — `failures` only explains it — so a batch that died before it could
 * report anything is still listed, under the run's own error.
 */
export function describeIncompleteRun(input: {
  tasks: RankCheckTaskInput[];
  snapshots: Array<{ trackingKeywordId: string; device: string }>;
  failures: RankCheckFailure[];
  runError: string | null;
}): string | null {
  const checked = new Set(
    input.snapshots.map((s) => `${s.trackingKeywordId}:${s.device}`),
  );
  const missing = input.tasks.filter(
    (task) => !checked.has(`${task.keywordId}:${task.device}`),
  );
  if (missing.length === 0) return null;

  const reasons = new Map(
    input.failures.map((f) => [`${f.keywordId}:${f.device}`, f.reason]),
  );
  const hasBothDevices = new Set(input.tasks.map((t) => t.device)).size > 1;
  const namesByReason = new Map<string, string[]>();
  for (const task of missing.slice(0, MAX_NAMED_FAILURES)) {
    const reason =
      reasons.get(`${task.keywordId}:${task.device}`) ??
      input.runError ??
      "no result was saved";
    const name = `"${task.keyword}"${hasBothDevices ? ` on ${task.device}` : ""}`;
    namesByReason.set(reason, [...(namesByReason.get(reason) ?? []), name]);
  }
  const named = [...namesByReason]
    .map(([reason, names]) => `${names.join(", ")} (${reason})`)
    .join("; ");
  const unnamed = missing.length - MAX_NAMED_FAILURES;

  const keywordsTotal = new Set(input.tasks.map((t) => t.keywordId)).size;
  const keywordsChecked = new Set(
    input.snapshots.map((s) => s.trackingKeywordId),
  ).size;
  return `Checked ${keywordsChecked} of ${keywordsTotal} keyword(s). No result for: ${named}${unnamed > 0 ? ` and ${unnamed} more` : ""}`;
}
