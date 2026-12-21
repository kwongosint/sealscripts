import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const S = require("../pb_hooks/scoring.js");

const H = 3600 * 1000;
const OPEN = Date.UTC(2026, 0, 1);
const CLOSE = OPEN + 100 * H;

const close = (a, b) => expect(a).toBeCloseTo(b, 10);

describe("toMs", () => {
  it("parses PocketBase datetimes", () => {
    expect(S.toMs("2026-01-01 00:00:00.000Z")).toBe(OPEN);
    expect(S.toMs("2026-01-01T00:00:00Z")).toBe(OPEN);
    expect(S.toMs("")).toBeNaN();
    expect(S.toMs(null)).toBeNaN();
  });
});

describe("community prediction", () => {
  const f = (user, p, t) => ({ user, p, t });

  it("returns null with fewer than 3 forecasters", () => {
    expect(S.communityPrediction([])).toEqual({ p: null, n: 0 });
    expect(S.communityPrediction([f("a", 0.2, 1), f("b", 0.4, 2)])).toEqual({ p: null, n: 2 });
    // several forecasts from the same users still count once each
    expect(S.communityPrediction([f("a", 0.2, 1), f("a", 0.3, 2), f("b", 0.4, 3)]).p).toBeNull();
  });

  it("uses the plain median with 3 forecasters", () => {
    const r = S.communityPrediction([f("a", 0.9, 1), f("b", 0.1, 2), f("c", 0.4, 3)]);
    expect(r).toEqual({ p: 0.4, n: 3 });
  });

  it("uses the plain median (mean of middle two) with 4 forecasters", () => {
    const r = S.communityPrediction([f("a", 0.1, 1), f("b", 0.2, 2), f("c", 0.6, 3), f("d", 0.9, 4)]);
    expect(r.n).toBe(4);
    close(r.p, 0.4);
  });

  it("uses each user's latest forecast only", () => {
    const r = S.communityPrediction([
      f("a", 0.9, 1),
      f("b", 0.1, 2),
      f("c", 0.4, 3),
      f("a", 0.05, 10), // a changed their mind
    ]);
    expect(r.p).toBe(0.1);
  });

  it("respects an `at` time", () => {
    const fs = [f("a", 0.9, 1), f("b", 0.1, 2), f("c", 0.4, 3), f("a", 0.05, 10)];
    expect(S.communityPrediction(fs, 5).p).toBe(0.4);
    expect(S.communityPrediction(fs, 2).p).toBeNull();
  });

  it("uses a recency-weighted median with 5 or more forecasters", () => {
    // Oldest three say 0.1, newest two say 0.9. Weights (most recent first),
    // n = 5: exp(0), exp(-0.4), exp(-0.8), exp(-1.2), exp(-1.6)
    // = 1, .670, .449, .301, .202; total 2.622, half 1.311.
    // Sorted by value: 0.1 (.449+.301+.202 = .952), 0.9 (1.670) -> cum at 0.1 is .952 < half, so 0.9.
    const fs = [
      f("a", 0.1, 1),
      f("b", 0.1, 2),
      f("c", 0.1, 3),
      f("d", 0.9, 4),
      f("e", 0.9, 5),
    ];
    expect(S.communityPrediction(fs)).toEqual({ p: 0.9, n: 5 });
    // A plain median would have said 0.1.
    expect(S.median(fs.map((x) => x.p))).toBe(0.1);
  });

  it("weighted median falls back to the plain median with equal weights", () => {
    close(S.weightedMedian([0.1, 0.2, 0.3, 0.4], [1, 1, 1, 1]), 0.25);
    close(S.weightedMedian([0.3, 0.1, 0.2], [1, 1, 1]), 0.2);
  });
});

describe("time-averaged Brier", () => {
  it("single forecast held for the entire window", () => {
    const yes = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 1,
      forecasts: [{ t: OPEN, p: 0.7 }],
      community: [],
    });
    close(yes.brier, 0.09);
    expect(yes.coverage).toBe(1);
    expect(yes.final_p).toBe(0.7);
    // no community yet -> community equals the user's own forecast
    close(yes.community_brier, 0.09);
    close(yes.relative, 0);
  });

  it("a forecast made before open_time counts from open_time", () => {
    const r = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 0,
      forecasts: [{ t: OPEN - 5 * H, p: 0.2 }],
    });
    expect(r.coverage).toBe(1);
    close(r.brier, 0.04);
  });

  it("multiple updates are weighted by how long each stood", () => {
    // 0.5 for 25h, 0.8 for 25h, 0.9 for 50h; outcome YES.
    const r = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 1,
      forecasts: [
        { t: OPEN + 50 * H, p: 0.9 },
        { t: OPEN, p: 0.5 },
        { t: OPEN + 25 * H, p: 0.8 },
      ],
    });
    const expected = (25 * 0.25 + 25 * 0.04 + 50 * 0.01) / 100;
    close(r.brier, expected);
    expect(r.final_p).toBe(0.9);
    expect(r.coverage).toBe(1);
  });

  it("late first forecast gives coverage < 1 and averages over covered time only", () => {
    const r = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 1,
      forecasts: [{ t: OPEN + 75 * H, p: 0.9 }],
    });
    close(r.coverage, 0.25);
    close(r.brier, 0.01);
  });

  it("ignores forecasts at or after close_time", () => {
    const r = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 1,
      forecasts: [
        { t: OPEN, p: 0.2 },
        { t: CLOSE, p: 0.99 },
        { t: CLOSE + H, p: 0.99 },
      ],
    });
    close(r.brier, 0.64);
    expect(r.final_p).toBe(0.2);

    const onlyAtClose = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 1,
      forecasts: [{ t: CLOSE, p: 0.99 }],
    });
    expect(onlyAtClose).toBeNull();
  });

  it("community Brier uses the snapshot series over the user's covered segments", () => {
    // User: 0.6 from t=50h. Community: 0.3 from 0h, 0.8 from 75h. YES.
    const r = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 1,
      forecasts: [{ t: OPEN + 50 * H, p: 0.6 }],
      community: [
        { t: OPEN, p: 0.3 },
        { t: OPEN + 75 * H, p: 0.8 },
      ],
    });
    close(r.brier, 0.16);
    close(r.community_brier, (25 * 0.49 + 25 * 0.04) / 50);
    close(r.relative, r.community_brier - r.brier);
    expect(r.relative).toBeGreaterThan(0); // beat the crowd
  });

  it("is symmetric between YES and NO outcomes", () => {
    const fs = [
      { t: OPEN, p: 0.3 },
      { t: OPEN + 40 * H, p: 0.65 },
    ];
    const mirrored = fs.map((x) => ({ t: x.t, p: 1 - x.p }));
    const comm = [{ t: OPEN + 10 * H, p: 0.55 }];
    const commMirrored = comm.map((x) => ({ t: x.t, p: 1 - x.p }));
    const yes = S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 1, forecasts: fs, community: comm });
    const no = S.timeAveragedBrier({
      openTime: OPEN,
      closeTime: CLOSE,
      outcome: 0,
      forecasts: mirrored,
      community: commMirrored,
    });
    close(yes.brier, no.brier);
    close(yes.community_brier, no.community_brier);
    close(yes.relative, no.relative);
    expect(yes.coverage).toBe(no.coverage);
  });

  it("rejects bad outcomes", () => {
    expect(() =>
      S.timeAveragedBrier({ openTime: OPEN, closeTime: CLOSE, outcome: 2, forecasts: [] })
    ).toThrow();
  });
});

describe("scoreQuestion", () => {
  const base = {
    openTime: OPEN,
    closeTime: CLOSE,
    forecasts: [
      { user: "a", t: OPEN, p: 0.8 },
      { user: "b", t: OPEN + 50 * H, p: 0.3 },
      { user: "c", t: CLOSE, p: 0.99 }, // at close: ignored entirely
    ],
    snapshots: [],
  };

  it("scores each forecaster on a resolved question", () => {
    const rows = S.scoreQuestion(Object.assign({ status: "resolved", resolution: "yes" }, base));
    expect(rows.map((r) => r.user).sort()).toEqual(["a", "b"]);
    const a = rows.find((r) => r.user === "a");
    close(a.brier, 0.04);
    const b = rows.find((r) => r.user === "b");
    close(b.coverage, 0.5);
    close(b.brier, 0.49);
  });

  it("writes no scores for an annulled question", () => {
    expect(S.scoreQuestion(Object.assign({ status: "annulled", resolution: "yes" }, base))).toEqual([]);
    expect(S.scoreQuestion(Object.assign({ status: "annulled", resolution: "" }, base))).toEqual([]);
  });

  it("writes no scores without a yes/no resolution", () => {
    expect(S.scoreQuestion(Object.assign({ status: "resolved", resolution: "" }, base))).toEqual([]);
  });
});

describe("forecast validation", () => {
  const ok = {
    status: "open",
    openTime: OPEN,
    closeTime: CLOSE,
    now: OPEN + H,
    probability: 0.42,
    lastForecastAt: null,
  };
  const v = (over) => S.validateForecast(Object.assign({}, ok, over));

  it("accepts a valid forecast", () => {
    expect(v({})).toBeNull();
  });
  it("rejects when the question is not open", () => {
    for (const status of ["draft", "closed", "resolved", "annulled"]) expect(v({ status })).toMatch(/not open/);
  });
  it("rejects a forecast exactly at close_time", () => {
    expect(v({ now: CLOSE })).toMatch(/closed/);
    expect(v({ now: CLOSE - 1 })).toBeNull();
  });
  it("rejects before open_time", () => {
    expect(v({ now: OPEN - 1 })).toMatch(/not opened/);
  });
  it("enforces bounds and the 0.01 step", () => {
    expect(v({ probability: 0.01 })).toBeNull();
    expect(v({ probability: 0.99 })).toBeNull();
    expect(v({ probability: 0 })).toMatch(/between/);
    expect(v({ probability: 1 })).toMatch(/between/);
    expect(v({ probability: 0.005 })).toMatch(/between/);
    expect(v({ probability: 0.425 })).toMatch(/between/);
    expect(v({ probability: 0.07 })).toBeNull(); // 0.07*100 = 7.000000000000001
    expect(v({ probability: NaN })).toMatch(/between/);
  });
  it("rate-limits to one forecast per minute per question", () => {
    expect(v({ lastForecastAt: ok.now - 30 * 1000 })).toMatch(/once a minute/);
    expect(v({ lastForecastAt: ok.now - 60 * 1000 })).toBeNull();
  });
});

describe("snapshots, transitions", () => {
  it("debounces snapshots to one per 10 minutes", () => {
    expect(S.snapshotAction(NaN, 1000, 0.5)).toBe("create");
    expect(S.snapshotAction(0, 9 * 60 * 1000, 0.5)).toBe("update");
    expect(S.snapshotAction(0, 10 * 60 * 1000, 0.5)).toBe("create");
    expect(S.snapshotAction(0, 1000, null)).toBe("skip");
  });

  it("allows only draft -> open -> closed -> resolved|annulled", () => {
    expect(S.canTransition("draft", "open")).toBe(true);
    expect(S.canTransition("open", "closed")).toBe(true);
    expect(S.canTransition("closed", "resolved")).toBe(true);
    expect(S.canTransition("closed", "annulled")).toBe(true);
    expect(S.canTransition("open", "open")).toBe(true);
    expect(S.canTransition("draft", "closed")).toBe(false);
    expect(S.canTransition("open", "resolved")).toBe(false);
    expect(S.canTransition("resolved", "annulled")).toBe(false);
    expect(S.canTransition("annulled", "open")).toBe(false);
    expect(S.canTransition("closed", "open")).toBe(false);
  });
});

describe("calibration and leaderboard", () => {
  it("buckets forecasts into 10 bins", () => {
    const bins = S.calibration([
      { p: 0.05, outcome: 0 },
      { p: 0.1, outcome: 0 },
      { p: 0.15, outcome: 1 },
      { p: 0.95, outcome: 1 },
      { p: 0.99, outcome: 1 },
      { p: 0.7, outcome: 0 },
    ]);
    expect(bins).toHaveLength(10);
    expect(bins[0].n).toBe(1);
    expect(bins[1].n).toBe(2);
    close(bins[1].yes_rate, 0.5);
    expect(bins[7].n).toBe(1);
    expect(bins[9].n).toBe(2);
    expect(bins[9].yes_rate).toBe(1);
    expect(bins[4].mean_p).toBeNull();
  });

  it("computes expected calibration error", () => {
    expect(S.calibrationError([])).toBeNull();
    // one bin, mean p 0.75, yes rate 0.5 -> 0.25
    close(S.calibrationError([{ p: 0.72, outcome: 1 }, { p: 0.78, outcome: 0 }]), 0.25);
    // perfectly calibrated on average within each bin -> 0
    close(S.calibrationError([{ p: 0.5, outcome: 1 }, { p: 0.5, outcome: 0 }]), 0);
  });

  it("ranks by mean relative × mean coverage with a minimum of resolved questions", () => {
    const rows = [];
    const add = (user, k, relative, coverage, brier) => {
      for (let i = 0; i < k; i++) rows.push({ user, relative, coverage, brier });
    };
    add("steady", 5, 0.05, 1.0, 0.15); // score 0.05
    add("sniper", 6, 0.08, 0.2, 0.1); // score 0.016
    add("new", 4, 0.3, 1.0, 0.05); // fewer than 5 resolved: excluded
    add("worse", 5, -0.02, 1.0, 0.3);
    const lb = S.leaderboard(rows);
    expect(lb.map((r) => r.user)).toEqual(["steady", "sniper", "worse"]);
    expect(lb[0].rank).toBe(1);
    close(lb[0].score, 0.05);
    expect(lb[1].resolved).toBe(6);
    expect(S.leaderboard(rows, { minResolved: 1 }).map((r) => r.user)[0]).toBe("new");
  });

  it("summarises a track record", () => {
    const tr = S.trackRecord([
      { brier: 0.1, relative: 0.02, coverage: 1, final_p: 0.8, outcome: 1 },
      { brier: 0.3, relative: -0.04, coverage: 0.5, final_p: 0.3, outcome: 0 },
    ]);
    expect(tr.resolved).toBe(2);
    close(tr.mean_brier, 0.2);
    close(tr.mean_relative, -0.01);
    expect(tr.calibration[8].n).toBe(1);
  });
});
