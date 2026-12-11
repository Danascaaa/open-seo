import { describe, expect, it } from "vitest";
import {
  describeIncompleteRun,
  expandToTaskInputs,
} from "@/server/workflows/rankCheckFailures";

const keywords = [
  { id: "kw-1", keyword: "alpha" },
  { id: "kw-2", keyword: "beta" },
  { id: "kw-3", keyword: "gamma" },
];

describe("describeIncompleteRun", () => {
  it("says nothing when every keyword has a result", () => {
    expect(
      describeIncompleteRun({
        tasks: expandToTaskInputs(keywords, "mobile"),
        snapshots: keywords.map(({ id }) => ({
          trackingKeywordId: id,
          device: "mobile",
        })),
        failures: [],
        runError: null,
      }),
    ).toBeNull();
  });

  it("names each failed keyword with its own cause", () => {
    const tasks = expandToTaskInputs(keywords, "mobile");

    expect(
      describeIncompleteRun({
        tasks,
        snapshots: [{ trackingKeywordId: "kw-1", device: "mobile" }],
        failures: [
          { ...tasks[1], reason: "Internal SE Server Error." },
          { ...tasks[2], reason: "DataForSEO request timed out" },
        ],
        runError: "Internal SE Server Error.",
      }),
    ).toBe(
      'Checked 1 of 3 keyword(s). No result for: "beta" (Internal SE Server Error.); "gamma" (DataForSEO request timed out)',
    );
  });

  it("groups keywords that failed for the same cause", () => {
    const tasks = expandToTaskInputs(keywords, "mobile");

    expect(
      describeIncompleteRun({
        tasks,
        snapshots: [{ trackingKeywordId: "kw-1", device: "mobile" }],
        failures: tasks
          .slice(1)
          .map((task) => ({ ...task, reason: "Internal SE Server Error." })),
        runError: null,
      }),
    ).toBe(
      'Checked 1 of 3 keyword(s). No result for: "beta", "gamma" (Internal SE Server Error.)',
    );
  });

  it("reports a device that failed on a keyword the other device checked", () => {
    const tasks = expandToTaskInputs([keywords[0]], "both");

    expect(
      describeIncompleteRun({
        tasks,
        snapshots: [{ trackingKeywordId: "kw-1", device: "desktop" }],
        failures: [{ ...tasks[1], reason: "Internal SE Server Error." }],
        runError: null,
      }),
    ).toBe(
      'Checked 1 of 1 keyword(s). No result for: "alpha" on mobile (Internal SE Server Error.)',
    );
  });

  it("falls back to the run's error for keywords that never got their turn", () => {
    expect(
      describeIncompleteRun({
        tasks: expandToTaskInputs(keywords.slice(0, 2), "mobile"),
        snapshots: [{ trackingKeywordId: "kw-1", device: "mobile" }],
        failures: [],
        runError: "Step timed out",
      }),
    ).toBe('Checked 1 of 2 keyword(s). No result for: "beta" (Step timed out)');
  });

  it("caps the list on a large run", () => {
    const many = Array.from({ length: 31 }, (_, index) => ({
      id: `kw-${index}`,
      keyword: `keyword ${index}`,
    }));
    const message = describeIncompleteRun({
      tasks: expandToTaskInputs(many, "mobile"),
      snapshots: [{ trackingKeywordId: "kw-0", device: "mobile" }],
      failures: [],
      runError: "Step timed out",
    });

    expect(message).toContain('"keyword 25"');
    expect(message).not.toContain('"keyword 26"');
    expect(message).toMatch(/ and 5 more$/);
  });
});
