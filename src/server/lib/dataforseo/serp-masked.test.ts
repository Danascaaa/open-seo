import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/lib/runtime-env", () => ({
  getRequiredEnvValue: vi.fn(async () => "test-api-key"),
}));

import {
  fetchLiveSerp,
  fetchRankCheckSerp,
  fetchRankCheckTaskResult,
} from "@/server/lib/dataforseo/serp";

const MASKED_URL = "https://google.com/goto?url=CAESYwHEIkXXopaque";

type Item = Record<string, unknown>;

/** An organic result the way DataForSEO returns it for a masked mobile SERP. */
function maskedResult(rank: number, overrides: Item = {}): Item {
  return {
    type: "organic",
    rank_group: rank,
    // Local pack and AI overview rows push the absolute rank down.
    rank_absolute: rank + 10,
    domain: "google.com",
    url: MASKED_URL,
    breadcrumb: `https://www.competitor-${rank}.test › services`,
    website_name: `Competitor ${rank}`,
    title: "Bathroom renovation",
    description: "Free quote.",
    ...overrides,
  };
}

function stubSerp(items: Item[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        status_code: 20000,
        tasks: [
          {
            id: "task-a",
            status_code: 20000,
            cost: 0.00415,
            path: ["v3", "serp", "google", "organic", "live", "advanced"],
            result: [{ items }],
          },
        ],
      }),
    ),
  );
}

async function checkRank(items: Item[], targetDomain = "example.com") {
  stubSerp(items);
  const { data } = await fetchRankCheckSerp({
    keyword: "bathroom renovation",
    keywordId: "kw-1",
    locationCode: 2840,
    languageCode: "en",
    device: "mobile",
    targetDomain,
    depth: 40,
  });
  return data;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rank check on a masked mobile SERP", () => {
  // Positions and result counts of four real mobile SERPs that were all
  // recorded as "not ranking".
  it.each([
    { position: 2, results: 19 },
    { position: 8, results: 18 },
    { position: 9, results: 19 },
    { position: 12, results: 18 },
  ])(
    "finds the site at its organic position ($position)",
    async ({ position, results }) => {
      const items = Array.from({ length: results }, (_, index) =>
        maskedResult(index + 1),
      );
      items[position - 1] = maskedResult(position, {
        breadcrumb: "https://www.example.com",
      });

      await expect(checkRank(items)).resolves.toMatchObject({
        position,
        // Only the site is known: never hand out the google.com link.
        url: null,
      });
    },
  );

  it("reads the queued endpoint the same way", async () => {
    stubSerp([
      maskedResult(1),
      maskedResult(2, { breadcrumb: "https://example.com › blog › post" }),
    ]);

    await expect(
      fetchRankCheckTaskResult({
        taskId: "task-a",
        keywordId: "kw-1",
        keyword: "bathroom renovation",
        targetDomain: "example.com",
      }),
    ).resolves.toMatchObject({
      status: "completed",
      result: { position: 2, url: null },
    });
  });

  it.each([
    ["the title", { title: "example.com: our honest review" }],
    ["the description", { description: "Book on https://www.example.com" }],
    // The site owner picks this label, so it proves nothing about the host.
    ["the site name", { website_name: "example.com" }],
    [
      "a deeper breadcrumb segment",
      { breadcrumb: "https://directory.test › example.com" },
    ],
    ["a social caption", { breadcrumb: "example.com · 10+ likes" }],
    ["a neighbouring domain", { breadcrumb: "https://notexample.com › x" }],
    ["a subdomain", { breadcrumb: "https://blog.example.com › x" }],
    ["a lookalike host", { breadcrumb: "https://example.com.evil.test › x" }],
  ])("does not match the target quoted in %s", async (_label, overrides) => {
    const data = await checkRank([maskedResult(1, overrides), maskedResult(2)]);

    expect(data).toMatchObject({ position: null, url: null });
  });

  it("keeps the page URL of an unmasked result", async () => {
    const data = await checkRank([
      maskedResult(1),
      maskedResult(2, {
        domain: "www.example.com",
        url: "https://www.example.com/page",
        breadcrumb: "https://www.example.com › page",
      }),
    ]);

    expect(data).toMatchObject({
      position: 2,
      url: "https://www.example.com/page",
    });
  });

  it("still ranks Google's own pages when their link is not masked", async () => {
    const data = await checkRank(
      [
        maskedResult(1),
        maskedResult(2, {
          domain: "google.com",
          url: "https://www.google.com/maps",
          breadcrumb: "https://www.google.com › maps",
        }),
      ],
      "google.com",
    );

    expect(data).toMatchObject({
      position: 2,
      url: "https://www.google.com/maps",
    });
  });

  it("flags a SERP where no result reveals its site instead of calling it absent", async () => {
    const unreadable = await checkRank([
      maskedResult(1, { breadcrumb: "10+ likes" }),
      maskedResult(2, { breadcrumb: null }),
    ]);
    expect(unreadable).toMatchObject({ position: null, unreadable: true });

    const oneReadable = await checkRank([
      maskedResult(1, { breadcrumb: "10+ likes" }),
      maskedResult(2),
    ]);
    expect(oneReadable).toMatchObject({ position: null, unreadable: false });
  });
});

describe("live SERP on a masked page", () => {
  it("returns the real domain and no google.com link", async () => {
    stubSerp([
      maskedResult(1),
      maskedResult(2, { breadcrumb: "10+ likes" }),
      {
        type: "paid",
        rank_group: 1,
        domain: "google.com",
        url: MASKED_URL,
        breadcrumb: "https://advertiser.test › offer",
      },
    ]);

    const { data } = await fetchLiveSerp({
      keyword: "bathroom renovation",
      locationCode: 2840,
      languageCode: "en",
    });

    expect(data.map(({ domain, url }) => ({ domain, url }))).toEqual([
      { domain: "www.competitor-1.test", url: null },
      { domain: null, url: null },
      { domain: "advertiser.test", url: null },
    ]);
  });
});
