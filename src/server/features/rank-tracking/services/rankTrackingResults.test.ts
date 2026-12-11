import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLatestResults } from "./rankTrackingResults";

const mocks = vi.hoisted(() => ({
  getConfigById: vi.fn(),
  getKeywordsForConfig: vi.fn(),
  getLatestSnapshotsForKeywords: vi.fn(),
  getSnapshotsBeforeDate: vi.fn(),
  getLatestRunForConfig: vi.fn(),
  getLatestFinishedFullRun: vi.fn(),
  getEarliestSnapshotsForKeywords: vi.fn(),
}));

vi.mock(
  "@/server/features/rank-tracking/repositories/RankTrackingRepository",
  () => ({ RankTrackingRepository: mocks }),
);

const snapshot = (
  trackingKeywordId: string,
  checkedAt: string,
  position: number | null,
) => ({
  trackingKeywordId,
  checkedAt,
  position,
  device: "mobile",
  url: null,
  serpFeatures: null,
});

describe("getLatestResults", () => {
  beforeEach(() => {
    mocks.getConfigById.mockResolvedValue({ id: "config_1" });
    mocks.getKeywordsForConfig.mockResolvedValue([]);
    mocks.getLatestSnapshotsForKeywords.mockResolvedValue([]);
    mocks.getSnapshotsBeforeDate.mockResolvedValue([]);
    mocks.getEarliestSnapshotsForKeywords.mockResolvedValue([]);
    mocks.getLatestRunForConfig.mockResolvedValue(null);
    mocks.getLatestFinishedFullRun.mockResolvedValue(null);
  });

  it("keeps snapshot freshness when a newer run fails before writing snapshots", async () => {
    mocks.getKeywordsForConfig.mockResolvedValue([
      {
        id: "kw_1",
        keyword: "open seo",
        searchVolume: 100,
        keywordDifficulty: 10,
        cpc: 1,
      },
    ]);
    mocks.getLatestSnapshotsForKeywords.mockResolvedValue([
      {
        trackingKeywordId: "kw_1",
        device: "desktop",
        runId: "run_1",
        checkedAt: "2026-08-01 10:00:00",
        position: 3,
        url: "https://example.com/",
        serpFeatures: null,
      },
    ]);
    mocks.getLatestRunForConfig.mockResolvedValue({
      id: "run_2",
      status: "failed",
      errorMessage: "Provider request timed out",
    });

    await expect(
      getLatestResults("config_1", "project_1"),
    ).resolves.toMatchObject({
      run: {
        id: "run_2",
        lastCheckedAt: "2026-08-01 10:00:00",
        status: "failed",
        errorMessage: "Provider request timed out",
      },
    });
  });

  it("surfaces the latest failed run and its error message", async () => {
    mocks.getLatestRunForConfig.mockResolvedValue({
      id: "run_1",
      status: "failed",
      errorMessage: "Provider request timed out",
    });

    await expect(
      getLatestResults("config_1", "project_1"),
    ).resolves.toMatchObject({
      run: {
        id: "run_1",
        lastCheckedAt: null,
        status: "failed",
        errorMessage: "Provider request timed out",
      },
    });
  });

  it("tells a keyword the latest check missed from one that doesn't rank", async () => {
    const run = {
      id: "run_2",
      status: "completed",
      startedAt: "2026-08-08 10:00:00",
      completedAt: "2026-08-08T10:02:00.000Z",
      errorMessage: "Checked 2 of 4 keyword(s).",
    };
    mocks.getConfigById.mockResolvedValue({
      id: "config_1",
      devices: "mobile",
    });
    mocks.getLatestRunForConfig.mockResolvedValue(run);
    mocks.getLatestFinishedFullRun.mockResolvedValue(run);
    mocks.getKeywordsForConfig.mockResolvedValue(
      ["absent", "never_checked", "stale", "rechecked"].map((id) => ({
        id,
        keyword: id,
      })),
    );
    mocks.getLatestSnapshotsForKeywords.mockResolvedValue([
      snapshot("absent", "2026-08-08 10:01:00", null),
      snapshot("stale", "2026-08-01 10:01:00", 9),
      // A manual re-check of one keyword after the run that missed it.
      snapshot("rechecked", "2026-08-08 11:00:00", null),
    ]);

    const { rows } = await getLatestResults("config_1", "project_1");

    expect(
      Object.fromEntries(
        rows.map((row) => [row.keyword, row.mobile.notChecked]),
      ),
    ).toEqual({
      absent: false,
      never_checked: true,
      stale: true,
      rechecked: false,
    });
    // The tracker doesn't follow desktop, so nothing is missing there.
    expect(rows.every((row) => !row.desktop.notChecked)).toBe(true);
  });
});
