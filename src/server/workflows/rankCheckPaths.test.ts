import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { AppError } from "@/server/lib/errors";
import type { RankCheckFailure } from "@/server/workflows/rankCheckFailures";
import {
  runLiveCheck,
  runQueuedCheck,
} from "@/server/workflows/rankCheckPaths";

const mocks = vi.hoisted(() => ({
  updateRun: vi.fn(),
  setRunErrorIfEmpty: vi.fn(),
  insertSnapshots: vi.fn(),
  getSnapshotsForRun: vi.fn(),
  fetchRankCheckTaskResult: vi.fn(),
  rankCheck: vi.fn(),
  rankCheckTaskPost: vi.fn(),
}));

vi.mock("@/db", () => ({ withPgClient: (fn: () => unknown) => fn() }));
vi.mock(
  "@/server/features/rank-tracking/repositories/RankTrackingRepository",
  () => ({ RankTrackingRepository: mocks }),
);
vi.mock("@/server/lib/dataforseo", () => ({
  MAX_TASKS_PER_POST: 100,
  fetchRankCheckTaskResult: mocks.fetchRankCheckTaskResult,
}));
vi.mock("@/server/workflows/pgStep", () => ({
  pgStep: (
    _step: unknown,
    _name: string,
    _config: unknown,
    fn: () => unknown,
  ) => fn(),
}));

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only sleep is reached; step bodies run through the pgStep mock
const step = { sleep: vi.fn() } as unknown as WorkflowStep;

function result(keyword: string, overrides: Record<string, unknown> = {}) {
  return {
    keywordId: `id-${keyword}`,
    keyword,
    position: 3,
    url: null,
    serpFeatures: ["organic"],
    unreadable: false,
    ...overrides,
  };
}

const context: Parameters<typeof runLiveCheck>[1] = {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the paths only call these two methods of the client
  client: {
    serp: {
      rankCheck: mocks.rankCheck,
      rankCheckTaskPost: mocks.rankCheckTaskPost,
    },
  } as unknown as Parameters<typeof runLiveCheck>[1]["client"],
  keywords: ["alpha", "beta", "gamma"].map((keyword) => ({
    id: `id-${keyword}`,
    keyword,
  })),
  devices: "mobile",
  serpDepth: 40,
  domain: "example.com",
  locationCode: 2840,
  languageCode: "en",
  runId: "run_1",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.getSnapshotsForRun.mockResolvedValue([]);
});

describe("live rank check", () => {
  it("reports each rejected keyword with its own cause", async () => {
    mocks.rankCheck.mockImplementation(
      async ({ keyword }: { keyword: string }) => {
        if (keyword === "alpha")
          throw new AppError(
            "UPSTREAM_UNAVAILABLE",
            "Internal SE Server Error.",
          );
        if (keyword === "beta")
          throw new AppError(
            "UPSTREAM_UNAVAILABLE",
            "DataForSEO request timed out",
          );
        return result(keyword);
      },
    );

    const failures: RankCheckFailure[] = [];
    await runLiveCheck(step, context, failures);

    expect(failures).toEqual([
      {
        keyword: "alpha",
        keywordId: "id-alpha",
        device: "mobile",
        reason: "Internal SE Server Error.",
      },
      {
        keyword: "beta",
        keywordId: "id-beta",
        device: "mobile",
        reason: "DataForSEO request timed out",
      },
    ]);
  });

  it("never saves an unreadable SERP as an absence", async () => {
    mocks.rankCheck.mockImplementation(
      async ({ keyword }: { keyword: string }) =>
        result(
          keyword,
          keyword === "beta" ? { position: null, unreadable: true } : {},
        ),
    );

    const failures: RankCheckFailure[] = [];
    await runLiveCheck(step, context, failures);

    expect(mocks.insertSnapshots).toHaveBeenCalledWith([
      expect.objectContaining({ keyword: "alpha" }),
      expect.objectContaining({ keyword: "gamma" }),
    ]);
    expect(failures).toMatchObject([{ keyword: "beta" }]);
    expect(failures[0]?.reason).toMatch(/Google hid/);
  });
});

describe("queued rank check", () => {
  it("reports an unreadable SERP without paying for a second crawl", async () => {
    mocks.rankCheckTaskPost.mockImplementation(
      async ({ tasks }: { tasks: Array<Record<string, unknown>> }) =>
        tasks.map((task, index) => ({ ...task, taskId: `task-${index}` })),
    );
    mocks.fetchRankCheckTaskResult.mockImplementation(
      async ({ keyword }: { keyword: string }) => ({
        status: "completed",
        result: result(
          keyword,
          keyword === "beta" ? { position: null, unreadable: true } : {},
        ),
      }),
    );

    const failures: RankCheckFailure[] = [];
    await runQueuedCheck(step, context, failures);

    expect(mocks.rankCheck).not.toHaveBeenCalled();
    expect(mocks.insertSnapshots).toHaveBeenCalledWith([
      expect.objectContaining({ keyword: "alpha" }),
      expect.objectContaining({ keyword: "gamma" }),
    ]);
    expect(failures).toMatchObject([{ keyword: "beta", device: "mobile" }]);
  });

  it("reports a failed task only when the live fallback fails too", async () => {
    mocks.rankCheckTaskPost.mockImplementation(
      async ({ tasks }: { tasks: Array<Record<string, unknown>> }) =>
        tasks.map((task, index) => ({ ...task, taskId: `task-${index}` })),
    );
    mocks.fetchRankCheckTaskResult.mockResolvedValue({
      status: "failed",
      message: "Internal SE Server Error.",
    });
    mocks.rankCheck.mockImplementation(
      async ({ keyword }: { keyword: string }) => {
        if (keyword === "gamma") throw new Error("ledger unreachable");
        return result(keyword);
      },
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const failures: RankCheckFailure[] = [];
    await runQueuedCheck(step, context, failures);

    expect(failures).toMatchObject([
      { keyword: "gamma", reason: "ledger unreachable" },
    ]);
  });
});
