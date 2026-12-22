"use strict";

const mod = require("../pr-governance.cjs");
const gov = mod.loadGovernanceConfig ? mod : mod.default;

describe("pr-governance config and rules", () => {
  const config = gov.loadGovernanceConfig();

  it("loads and validates the repository pr-governance.json", () => {
    expect(config.maintainers).toContain("keneek");
    expect(config.reviewers.trusted).toEqual(
      expect.arrayContaining(["5hyycjb77y", "ReverseZoom2151"]),
    );
    expect(config.maintainers).not.toContain("ReverseZoom2151");
    expect(config.limits.maxReadyOpenPrs).toBe(3);
    expect(config.limits.maxDraftOpenPrs).toBe(3);
    expect(config.limits.maxTotalOpenPrs).toBe(5);
    expect(config.limits.grandfatherDraftsBefore).toBe("2026-12-07T00:00:00Z");
    expect(config.stale.draftNudgeDays).toBe(7);
    expect(config.stale.draftCloseGraceDays).toBe(7);
    expect(config.stale.readyNudgeDays).toBe(7);
    expect(config.stale.readyCloseGraceDays).toBe(23);
  });

  describe("matchAreaRules", () => {
    it("maps kernel, scripting, and discipline pack paths to labels", () => {
      const result = gov.matchAreaRules(
        [
          "packages/bim-kernel/src/model/index.ts",
          "packages/bim-script/src/kit-building.ts",
          "packages/bim-pack-electrical/src/panel.ts",
          "benchmarks/station-9/run.mts",
        ],
        config,
      );
      expect(result.labels).toEqual(
        expect.arrayContaining([
          "area: kernel",
          "area: scripting",
          "area: add-on",
          "discipline: electrical",
          "area: perf",
        ]),
      );
    });

    it("handles unknown add-on packages under packages/bim-pack-*", () => {
      const result = gov.matchAreaRules(
        ["packages/bim-pack-openings/src/hardware.ts"],
        config,
      );
      expect(result.labels).toEqual(["area: add-on"]);
    });

    it("routes Station 9 and MutinyBench PRs between Mike and Tiberius", () => {
      const station9 = gov.selectReviewers({
        author: "5hyycjb77y",
        changedFiles: ["benchmarks/station-9/heavy/chain/expected.json"],
        isDraft: false,
        overWipLimit: false,
        prNumber: 637,
        config,
      });
      expect(station9.reviewers).toEqual(["ReverseZoom2151"]);

      const mutinybench = gov.selectReviewers({
        author: "ReverseZoom2151",
        changedFiles: ["tools/mutinybench/cli.ts"],
        isDraft: false,
        overWipLimit: false,
        prNumber: 630,
        config,
      });
      expect(mutinybench.reviewers).toEqual(["5hyycjb77y"]);

      const matched = gov.matchAreaRules(
        ["benchmarks/station-9/run.mts", "tools/mutinybench/cli.ts"],
        config,
      );
      expect(matched.labels).toEqual(
        expect.arrayContaining(["area: perf", "area: benchmarks"]),
      );
    });
  });

  describe("selectReviewers", () => {
    it("requests Mike on ready PRs from other contributors", () => {
      const result = gov.selectReviewers({
        author: "jay23606",
        changedFiles: ["packages/bim-editor/src/gantt.ts"],
        isDraft: false,
        overWipLimit: false,
        prNumber: 559,
        config,
      });
      expect(result).toEqual({ reviewers: ["5hyycjb77y"], teamReviewers: [] });
    });

    it("rotates across multiple reviewers round-robin and supports org teams", () => {
      const multiConfig = {
        ...config,
        reviewers: {
          ...config.reviewers,
          defaultReviewers: ["5hyycjb77y", "alice", "bob"],
          defaultTeamReviewers: ["mutinybim-triage"],
          maxAutoRequestedPerPr: 1,
          rotation: "round_robin",
        },
      };
      expect(
        gov.selectReviewers({
          author: "jay23606",
          changedFiles: ["packages/bim-editor/src/gantt.ts"],
          isDraft: false,
          overWipLimit: false,
          prNumber: 100,
          config: multiConfig,
        }),
      ).toEqual({ reviewers: ["alice"], teamReviewers: ["mutinybim-triage"] });
      expect(
        gov.selectReviewers({
          author: "jay23606",
          changedFiles: ["packages/bim-editor/src/gantt.ts"],
          isDraft: false,
          overWipLimit: false,
          prNumber: 101,
          config: multiConfig,
        }),
      ).toEqual({ reviewers: ["bob"], teamReviewers: ["mutinybim-triage"] });
    });

    it("never requests the PR author, drafts, or WIP-capped PRs", () => {
      expect(
        gov.selectReviewers({
          author: "5hyycjb77y",
          changedFiles: ["packages/bim-kernel/src/index.ts"],
          isDraft: false,
          overWipLimit: false,
          config,
        }),
      ).toEqual({ reviewers: [], teamReviewers: [] });

      expect(
        gov.selectReviewers({
          author: "jay23606",
          changedFiles: ["packages/bim-editor/src/gantt.ts"],
          isDraft: true,
          overWipLimit: false,
          config,
        }),
      ).toEqual({ reviewers: [], teamReviewers: [] });

      expect(
        gov.selectReviewers({
          author: "ReverseZoom2151",
          changedFiles: ["packages/bim-script/src/index.ts"],
          isDraft: false,
          overWipLimit: true,
          config,
        }),
      ).toEqual({ reviewers: [], teamReviewers: [] });
    });

    it("skips reviewers already requested or who already submitted a review", () => {
      expect(
        gov.selectReviewers({
          author: "jay23606",
          changedFiles: ["packages/bim-editor/src/gantt.ts"],
          isDraft: false,
          overWipLimit: false,
          existingReviewedBy: ["5hyycjb77y"],
          config,
        }),
      ).toEqual({ reviewers: [], teamReviewers: [] });
    });
  });

  describe("evaluateWipLimits", () => {
    function queue(author, ready, drafts, isDraft, policy = config) {
      const openPrsByAuthor = Array.from({ length: ready + drafts }, (_, number) => ({
        number,
        draft: number >= ready,
        state: "open",
      }));
      return gov.evaluateWipLimits({
        author, isDraft, currentPrNumber: 100, openPrsByAuthor, config: policy,
      });
    }

    it.each(config.limits.extended.logins)("respects the queue limits and role of %s", (author) => {
      if (config.maintainers.includes(author)) {
        expect(queue(author, 13, 13, false)).toMatchObject({ exempt: true, overLimit: false });
        return;
      }
      expect(gov.isMaintainer(author, config)).toBe(false);
      expect(queue(author, 11, 8, false)).toMatchObject({ exempt: false, overLimit: false });
      expect(queue(author, 8, 11, true)).toMatchObject({ exempt: false, overLimit: false });
      expect(queue(author, 12, 0, false).reasons).toEqual(["ready-for-review PRs: 13 open (limit 12)"]);
      expect(queue(author, 0, 12, true).reasons).toEqual(["draft PRs: 13 open (limit 12)"]);
      const overflow = queue(author.toUpperCase(), 10, 10, true);
      expect(overflow.reasons).toEqual(["total open PRs: 21 open (limit 20)"]);
      expect(gov.buildWipLimitComment({ author, evaluation: overflow, closed: true }))
        .toContain("max **12** ready, **12** draft, **20** total");
    });

    it("does not grant larger queues through reviewer status or a partial login match", () => {
      const other = { ...config, reviewers: { ...config.reviewers, trusted: ["another-reviewer"] } };
      for (const author of ["another-reviewer", "ReverseZoom21510"]) {
        expect(queue(author, 0, 3, true, other).overLimit).toBe(true);
      }
    });

    it("validates the optional extended queue independently of the defaults", () => {
      const { extended, ...defaults } = config.limits;
      const legacy = gov.validateConfig({ ...config, limits: defaults });
      expect(queue("ReverseZoom2151", 3, 0, false, legacy).overLimit).toBe(true);
      for (const invalid of [
        { logins: [""] },
        { maxReadyOpenPrs: 0 },
        { maxDraftOpenPrs: 1.5 },
        { maxTotalOpenPrs: "10" },
      ]) {
        const limits = { ...defaults, extended: { ...extended, ...invalid } };
        expect(() => gov.validateConfig({ ...config, limits })).toThrow(/limits.extended/);
      }
    });

    it("excludes the current legacy draft on a push but counts it when marked ready", () => {
      const old = { number: 42, draft: true, created_at: "2026-12-06T12:00:00Z" };
      const ready = Array.from({ length: 12 }, (_, number) => ({ number, draft: false }));
      const args = { author: "ReverseZoom2151", openPrsByAuthor: [...ready, old], config };
      expect(gov.evaluateWipLimits({ ...args, currentPrNumber: 42, isDraft: true }))
        .toMatchObject({ grandfatheredDrafts: 1, counts: { ready: 12, draft: 0 }, overLimit: false });
      expect(gov.evaluateWipLimits({ ...args, currentPrNumber: 43, isDraft: true }))
        .toMatchObject({ grandfatheredDrafts: 1, counts: { ready: 12, draft: 1 }, overLimit: false });
      expect(gov.evaluateWipLimits({ ...args, currentPrNumber: 42, isDraft: false }))
        .toMatchObject({ grandfatheredDrafts: 0, counts: { ready: 13, draft: 0 }, overLimit: true });
    });

    it("exempts maintainers and bots", () => {
      const many = Array.from({ length: 10 }, (_, i) => ({
        number: i + 1,
        draft: true,
        state: "open",
      }));
      expect(
        gov.evaluateWipLimits({
          author: "keneek",
          isDraft: true,
          currentPrNumber: 99,
          openPrsByAuthor: many,
          config,
        }).exempt,
      ).toBe(true);
      expect(
        gov.evaluateWipLimits({
          author: "dependabot[bot]",
          isDraft: false,
          currentPrNumber: 99,
          openPrsByAuthor: many,
          config,
        }).exempt,
      ).toBe(true);
    });

    it("enforces max draft PRs, max ready PRs, and max total PRs", () => {
      // 3 existing drafts + 1 new draft = 4 drafts (> 3)
      const draftOverflow = gov.evaluateWipLimits({
        author: "contributor",
        isDraft: true,
        currentPrNumber: 611,
        openPrsByAuthor: [
          { number: 601, draft: true, state: "open" },
          { number: 602, draft: true, state: "open" },
          { number: 603, draft: true, state: "open" },
        ],
        config,
      });
      expect(draftOverflow.overLimit).toBe(true);
      expect(draftOverflow.counts).toEqual({ ready: 0, draft: 4, total: 4 });
      expect(draftOverflow.reasons[0]).toMatch(/draft PRs: 4 open \(limit 3\)/);

      // 3 existing ready + 1 new ready = 4 ready (> 3)
      const readyOverflow = gov.evaluateWipLimits({
        author: "phtephanx",
        isDraft: false,
        currentPrNumber: 620,
        openPrsByAuthor: [
          { number: 615, draft: false, state: "open" },
          { number: 616, draft: false, state: "open" },
          { number: 617, draft: false, state: "open" },
        ],
        config,
      });
      expect(readyOverflow.overLimit).toBe(true);
      expect(readyOverflow.reasons[0]).toMatch(/ready-for-review PRs: 4 open \(limit 3\)/);

      // 3 ready + 2 draft + 1 new draft = 6 total (> 5), also 3 drafts (<= 3)
      const totalOverflow = gov.evaluateWipLimits({
        author: "contributor",
        isDraft: true,
        currentPrNumber: 700,
        openPrsByAuthor: [
          { number: 1, draft: false, state: "open" },
          { number: 2, draft: false, state: "open" },
          { number: 3, draft: false, state: "open" },
          { number: 4, draft: true, state: "open" },
          { number: 5, draft: true, state: "open" },
        ],
        config,
      });
      expect(totalOverflow.overLimit).toBe(true);
      expect(totalOverflow.counts).toEqual({ ready: 3, draft: 3, total: 6 });
      expect(totalOverflow.reasons).toEqual(["total open PRs: 6 open (limit 5)"]);

      // 2 ready + 2 draft + 1 new draft = 5 total (within 3 ready / 3 draft / 5 total)
      const withinLimit = gov.evaluateWipLimits({
        author: "contributor",
        isDraft: true,
        currentPrNumber: 701,
        openPrsByAuthor: [
          { number: 1, draft: false, state: "open" },
          { number: 2, draft: false, state: "open" },
          { number: 3, draft: true, state: "open" },
          { number: 4, draft: true, state: "open" },
        ],
        config,
      });
      expect(withinLimit.overLimit).toBe(false);
    });

    it("grandfathers pre-cutoff drafts without loosening caps on new or ready PRs", () => {
      const legacyDrafts = Array.from({ length: 12 }, (_, i) => ({
        number: 560 + i,
        draft: true,
        state: "open",
        created_at: "2026-12-06T12:00:00Z",
      }));

      // Pre-cutoff drafts do not block opening up to 3 new ready PRs.
      const newReady = gov.evaluateWipLimits({
        author: "contributor",
        isDraft: false,
        currentPrNumber: 660,
        openPrsByAuthor: [
          ...legacyDrafts,
          { number: 655, draft: false, state: "open", created_at: "2026-12-07T15:00:00Z" },
          { number: 656, draft: false, state: "open", created_at: "2026-12-07T15:05:00Z" },
        ],
        config,
      });
      expect(newReady.overLimit).toBe(false);
      expect(newReady.counts).toEqual({ ready: 3, draft: 0, total: 3 });
      expect(newReady.grandfatheredDrafts).toBe(12);

      // A 4th ready PR still trips the cap even when other PRs are grandfathered.
      const fourthReady = gov.evaluateWipLimits({
        author: "contributor",
        isDraft: false,
        currentPrNumber: 661,
        openPrsByAuthor: [
          ...legacyDrafts,
          { number: 655, draft: false, state: "open", created_at: "2026-12-07T15:00:00Z" },
          { number: 656, draft: false, state: "open", created_at: "2026-12-07T15:05:00Z" },
          { number: 657, draft: false, state: "open", created_at: "2026-12-07T15:10:00Z" },
        ],
        config,
      });
      expect(fourthReady.overLimit).toBe(true);
      expect(fourthReady.reasons[0]).toMatch(/ready-for-review PRs: 4 open/);

      // A 4th post-cutoff draft still trips the draft cap.
      const fourthNewDraft = gov.evaluateWipLimits({
        author: "contributor",
        isDraft: true,
        currentPrNumber: 664,
        openPrsByAuthor: [
          ...legacyDrafts,
          { number: 661, draft: true, state: "open", created_at: "2026-12-07T15:00:00Z" },
          { number: 662, draft: true, state: "open", created_at: "2026-12-07T15:05:00Z" },
          { number: 663, draft: true, state: "open", created_at: "2026-12-07T15:10:00Z" },
        ],
        config,
      });
      expect(fourthNewDraft.overLimit).toBe(true);
      expect(fourthNewDraft.counts).toEqual({ ready: 0, draft: 4, total: 4 });
      expect(fourthNewDraft.grandfatheredDrafts).toBe(12);
    });
  });

  describe("summarizeEligibleReviewState and status labels", () => {
    it("automatically recognizes any GitHub COLLABORATOR or MEMBER role without editing config", () => {
      const approved = gov.summarizeEligibleReviewState(
        [
          {
            user: { login: "external-user" },
            author_association: "CONTRIBUTOR",
            state: "APPROVED",
            submitted_at: "2026-12-05T00:00:00Z",
          },
          {
            user: { login: "new-triage-reviewer" },
            author_association: "COLLABORATOR",
            state: "APPROVED",
            submitted_at: "2026-12-06T00:00:00Z",
          },
        ],
        "jay23606",
        config,
      );
      expect(approved).toBe("APPROVED");

      // A regular external contributor (not in Triage/Collaborator role) cannot approve to ready-to-merge
      const externalOnly = gov.summarizeEligibleReviewState(
        [
          {
            user: { login: "external-user" },
            author_association: "CONTRIBUTOR",
            state: "APPROVED",
            submitted_at: "2026-12-05T00:00:00Z",
          },
        ],
        "jay23606",
        config,
      );
      expect(externalOnly).toBe("NONE");
    });

    it("tracks trusted reviewer approval and changes-requested states", () => {
      const approved = gov.summarizeEligibleReviewState(
        [
          { user: { login: "random-user" }, state: "CHANGES_REQUESTED", submitted_at: "2026-12-05T00:00:00Z" },
          { user: { login: "5hyycjb77y" }, state: "APPROVED", submitted_at: "2026-12-06T00:00:00Z" },
        ],
        "jay23606",
        config,
      );
      expect(approved).toBe("APPROVED");

      expect(
        gov.computeStatusLabelPatch({
          isDraft: false,
          overWipLimit: false,
          currentLabels: ["needs-review"],
          reviewState: approved,
        }),
      ).toEqual({ add: ["ready-to-merge"], remove: ["needs-review"] });
    });

    it("lets CHANGES_REQUESTED override an earlier approval", () => {
      const state = gov.summarizeEligibleReviewState(
        [
          { user: { login: "5hyycjb77y" }, state: "APPROVED", submitted_at: "2026-12-05T00:00:00Z" },
          { user: { login: "keneek" }, state: "CHANGES_REQUESTED", submitted_at: "2026-12-06T00:00:00Z" },
        ],
        "jay23606",
        config,
      );
      expect(state).toBe("CHANGES_REQUESTED");
    });

    it("gates ready-to-merge label on green CI", () => {
      expect(
        gov.computeStatusLabelPatch({
          isDraft: false,
          overWipLimit: false,
          currentLabels: ["needs-review"],
          reviewState: "APPROVED",
          ciState: "failure",
        }),
      ).toEqual({ add: [], remove: ["needs-review"] });

      expect(
        gov.computeStatusLabelPatch({
          isDraft: false,
          overWipLimit: false,
          currentLabels: ["ready-to-merge"],
          reviewState: "APPROVED",
          ciState: "failure",
        }),
      ).toEqual({ add: [], remove: ["ready-to-merge"] });

      expect(
        gov.computeStatusLabelPatch({
          isDraft: false,
          overWipLimit: false,
          currentLabels: [],
          reviewState: "APPROVED",
          ciState: "success",
        }),
      ).toEqual({ add: ["ready-to-merge"], remove: [] });
    });

    it("clears review status labels on drafts", () => {
      expect(
        gov.computeStatusLabelPatch({
          isDraft: true,
          overWipLimit: false,
          currentLabels: ["needs-review", "area: kernel"],
          reviewState: "NONE",
        }),
      ).toEqual({ add: [], remove: ["needs-review"] });
    });
  });

  describe("parsePrTriageCommand", () => {
    it("parses standalone slash commands and ignores code blocks/quotes", () => {
      expect(gov.parsePrTriageCommand("/ready looks good")).toBe("ready");
      expect(gov.parsePrTriageCommand("please fix tests /changes")).toBe("changes");
      expect(gov.parsePrTriageCommand("/recheck")).toBe("recheck");
      expect(gov.parsePrTriageCommand("`/ready` in code")).toBeNull();
      expect(gov.parsePrTriageCommand("> /ready quoted")).toBeNull();
    });
  });

  describe("evaluateStalePr", () => {
    const now = Date.parse("2026-12-20T14:00:00Z");

    it("nudges drafts at 7d and closes 7d after nudge", () => {
      const pr = { draft: true, user: { login: "ReverseZoom2151" }, labels: [] };
      const eightDaysAgo = now - 8 * gov.DAY_MS;
      expect(
        gov.evaluateStalePr({ pr, nowMs: now, lastActivityMs: eightDaysAgo, lastNudgeMs: 0, config }).action,
      ).toBe("nudge");

      const threeDaysAgo = now - 3 * gov.DAY_MS;
      expect(
        gov.evaluateStalePr({ pr, nowMs: now, lastActivityMs: eightDaysAgo, lastNudgeMs: threeDaysAgo, config }).action,
      ).toBe("none");

      const fifteenDaysAgo = now - 15 * gov.DAY_MS;
      const eightDaysNudge = now - 8 * gov.DAY_MS;
      expect(
        gov.evaluateStalePr({ pr, nowMs: now, lastActivityMs: fifteenDaysAgo, lastNudgeMs: eightDaysNudge, config }).action,
      ).toBe("close");
    });

    it("ignores bot stale-nudge comments when computing lastActivityMs so nudged PRs close on schedule", () => {
      const pr = {
        draft: true,
        created_at: "2026-12-01T14:00:00Z",
        updated_at: "2026-12-10T14:00:00Z", // bumped by the bot's own stale nudge
        user: { login: "ReverseZoom2151" },
        labels: [{ name: "stale" }],
      };
      const comments = [
        {
          created_at: "2026-12-10T14:00:00Z",
          user: { login: "github-actions[bot]", type: "Bot" },
          body: `${gov.STALE_MARKER}\n@ReverseZoom2151 this draft has had no activity...`,
        },
      ];
      const { lastActivityMs, lastNudgeMs } = gov.computePrActivityTimestamps({
        pr,
        comments,
        reviews: [],
        lastCommitMs: Date.parse("2026-12-02T14:00:00Z"),
      });
      expect(lastActivityMs).toBe(Date.parse("2026-12-02T14:00:00Z"));
      expect(lastNudgeMs).toBe(Date.parse("2026-12-10T14:00:00Z"));

      // On Dec 18 (8 days after Dec 10 nudge), draft should close rather than re-nudge
      const dec18 = Date.parse("2026-12-18T14:00:00Z");
      expect(
        gov.evaluateStalePr({ pr, nowMs: dec18, lastActivityMs, lastNudgeMs, config }).action,
      ).toBe("close");

      // If a human comments on Dec 15, the timer resets cleanly
      const withHumanReply = gov.computePrActivityTimestamps({
        pr,
        comments: [
          ...comments,
          {
            created_at: "2026-12-15T14:00:00Z",
            user: { login: "ReverseZoom2151", type: "User" },
            body: "Still working on this one!",
          },
        ],
        reviews: [],
        lastCommitMs: Date.parse("2026-12-02T14:00:00Z"),
      });
      expect(
        gov.evaluateStalePr({
          pr,
          nowMs: dec18,
          lastActivityMs: withHumanReply.lastActivityMs,
          lastNudgeMs: withHumanReply.lastNudgeMs,
          config,
        }).action,
      ).toBe("none");
    });

    it("never touches exempt labels or maintainers", () => {
      const old = now - 45 * gov.DAY_MS;
      expect(
        gov.evaluateStalePr({
          pr: { draft: false, user: { login: "jay23606" }, labels: [{ name: "ready-to-merge" }] },
          nowMs: now,
          lastActivityMs: old,
          lastNudgeMs: old,
          config,
        }).action,
      ).toBe("none");

      expect(
        gov.evaluateStalePr({
          pr: { draft: true, user: { login: "keneek" }, labels: [] },
          nowMs: now,
          lastActivityMs: old,
          lastNudgeMs: old,
          config,
        }).action,
      ).toBe("none");
    });
  });

  describe("classifyOpenPrsForDigest and formatting", () => {
    it.each(config.limits.extended.logins)("puts %s ahead of an older ordinary review", (login) => {
      const prs = [
        { number: 1, user: { login: "regular" } },
        { number: 2, user: { login: login.toUpperCase() } },
      ];
      const digest = gov.classifyOpenPrsForDigest({ prs, config });
      expect(digest.needsReview.map((p) => p.number)).toEqual([2, 1]);
      expect(digest.readyToMerge).toEqual([]);
    });

    it("prioritizes the current roster before truncation, without moving holds or granting reviews", () => {
      const policy = { ...config, limits: { ...config.limits,
        extended: { ...config.limits.extended, logins: ["new-founder"] },
      } };
      const row = (number, login, patch = {}) => ({
        number, user: { login }, title: "Proposal", html_url: "https://example.org/" + number, ...patch,
      });
      const prs = [
        row(23, "NEW-founder"), row(21, "new-founder"), row(16, "new-founder-extra"),
        row(20, "ReverseZoom2151"), row(25, "new-founder", { draft: true }),
        row(26, "new-founder", { labels: ["wip-limit"] }),
        row(27, "new-founder", { reviewState: "CHANGES_REQUESTED" }),
        row(28, "new-founder", { ciState: "failure" }),
        ...Array.from({ length: 10 }, (_, i) => row(i + 1, "regular")),
      ];
      const digest = gov.classifyOpenPrsForDigest({ prs, config: policy });
      expect(digest.needsReview.map((p) => p.number)).toEqual([21, 23, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 16, 20]);
      expect(digest.waitingOnAuthor.map((p) => p.number)).toEqual([26, 27, 28]);
      expect(digest.readyToMerge).toEqual([]);
      expect(digest.drafts.total).toBe(1);
      for (const render of [gov.formatDigestMarkdown, gov.formatDigestDiscord]) {
        const text = render(digest);
        expect(text.match(/Priority review/g)).toHaveLength(2);
        expect(text.indexOf("[#21]")).toBeLessThan(text.indexOf("[#1]"));
      }
      expect(gov.isEligibleReviewer({ login: "new-founder", author_association: "NONE" }, policy)).toBe(false);
    });

    it("fits complete priority rows, omission counts and queue links into the Discord preview", () => {
      const row = (number, login, patch = {}) => ({
        number, user: { login }, html_url: "https://example.org/" + number, title: "Proposal", ...patch,
      });
      const prs = [
        row(1, "regular"),
        row(2, "regular", { ciState: "failure" }),
        row(3, "regular", { draft: true }),
        row(4, "regular", { ciState: "success", reviewState: "APPROVED" }),
        row(5, "5hyycjb77y"),
        row(6, "5hyycjb77y", { title: "Long proposal " + "📐".repeat(1000) }),
        ...Array.from({ length: 10 }, (_, i) => row(i + 7, "regular")),
      ];
      const digest = gov.classifyOpenPrsForDigest({ prs, config });
      const text = gov.formatDigestDiscord(digest, { needsReviewMentions: ["123456789012345678"] });
      expect(text.length).toBeLessThanOrEqual(1950);
      expect(text).toContain("**2. Needs review (13)** <@123456789012345678>");
      expect(text).toContain("[#5](<https://example.org/5>) Proposal (`5hyycjb77y`) **Priority review**");
      expect(text).toContain("12 more in the GitHub summary");
      expect(text).not.toContain("Long proposal");
      expect(text.match(/\[#\d+\]/g)).toEqual(["[#4]", "[#5]", "[#2]"]);
      expect(text).toContain("**4. Drafts (1):** `regular`: 1");
      expect(text).toContain("[Open ready PRs](<https://github.com/permitzip/mutinybim/pulls?q=is%3Apr+is%3Aopen+draft%3Afalse>)");
      expect(text).toMatch(/label%3Aready-to-merge>\)$/);
      expect(gov.formatDigestMarkdown(digest)).toContain("Long proposal");
    });

    it("keeps the queue links and counts when no review row or mention list fits", () => {
      const prs = [
        { number: 1, user: { login: "regular" }, title: "A".repeat(2000), html_url: "https://example.org/1" },
        ...Array.from({ length: 6 }, (_, i) => ({ number: i + 2, user: { login: "author" + i }, draft: true })),
      ];
      const digest = gov.classifyOpenPrsForDigest({ prs, config });
      const text = gov.formatDigestDiscord(digest, { needsReviewMentions: Array(100).fill("123456789012345678") });
      expect(text.length).toBeLessThanOrEqual(1950);
      expect(text).toContain("1 PR in the GitHub summary");
      expect(text).not.toContain("[#1]");
      expect(text).toContain("`author4`: 1, 1 more author");
      expect(text).toMatch(/label%3Aready-to-merge>\)$/);
    });

    it("sorts PRs into 4 buckets and collapses drafts by author", () => {
      const now = Date.parse("2026-12-06T17:00:00Z");
      const prs = [
        {
          number: 559,
          title: "fix(gantt): cycle guard",
          html_url: "https://github.com/permitzip/mutinybim/pull/559",
          draft: false,
          user: { login: "jay23606" },
          labels: ["ready-to-merge", "area: viewer"],
          created_at: "2026-12-06T10:00:00Z",
          updated_at: "2026-12-06T12:00:00Z",
          ciState: "success",
          reviewState: "APPROVED",
          approvers: ["5hyycjb77y"],
        },
        {
          number: 554,
          title: "feat(mcp): container runner",
          html_url: "https://github.com/permitzip/mutinybim/pull/554",
          draft: false,
          user: { login: "sc-frederick" },
          labels: ["area: scripting"],
          created_at: "2026-12-05T10:00:00Z",
          updated_at: "2026-12-05T12:00:00Z",
          ciState: "success",
          reviewState: "NONE",
          approvers: [],
        },
        {
          number: 520,
          title: "fix(walls): clearance",
          html_url: "https://github.com/permitzip/mutinybim/pull/520",
          draft: false,
          user: { login: "phtephanx" },
          labels: ["changes-requested"],
          created_at: "2026-12-05T10:00:00Z",
          updated_at: "2026-12-05T12:00:00Z",
          ciState: "failure",
          reviewState: "CHANGES_REQUESTED",
          approvers: [],
        },
        {
          number: 601,
          title: "draft 1",
          html_url: "https://github.com/permitzip/mutinybim/pull/601",
          draft: true,
          user: { login: "ReverseZoom2151" },
          labels: [],
          created_at: "2026-12-02T10:00:00Z",
          updated_at: "2026-12-02T10:00:00Z",
        },
        {
          number: 602,
          title: "draft 2",
          html_url: "https://github.com/permitzip/mutinybim/pull/602",
          draft: true,
          user: { login: "ReverseZoom2151" },
          labels: ["stale"],
          created_at: "2026-12-06T10:00:00Z",
          updated_at: "2026-12-06T10:00:00Z",
        },
      ];

      const digest = gov.classifyOpenPrsForDigest({ prs, config, nowMs: now });
      expect(digest.readyToMerge.map((p) => p.number)).toEqual([559]);
      expect(digest.needsReview.map((p) => p.number)).toEqual([554]);
      expect(digest.waitingOnAuthor.map((p) => p.number)).toEqual([520]);
      expect(digest.drafts.total).toBe(2);
      expect(digest.drafts.byAuthor).toEqual([
        { login: "ReverseZoom2151", count: 2, oldestDays: 4, newestDays: 0 },
      ]);
      expect(digest.staleCount).toBe(1);

      const md = gov.formatDigestMarkdown(digest, { dateIso: "2026-12-06" });
      expect(md).toContain("### 1. Ready for maintainer merge (1)");
      expect(md).toContain("@5hyycjb77y");
      expect(md).toContain("**@ReverseZoom2151**: 2 drafts (oldest 4d)");

      const discord = gov.formatDigestDiscord(digest, {
        dateIso: "2026-12-06",
        discordUserIds: { jay23606: "123456789012345678" },
        readyToMergeMentions: ["<@987654321098765432>"],
        needsReviewMentions: ["<@&111222333444555666>"],
      });
      expect(discord.length).toBeLessThanOrEqual(2000);
      expect(discord).toContain("**1. Ready to merge (1)** <@987654321098765432>");
      expect(discord).toContain("**2. Needs review (1)** <@&111222333444555666>");
      expect(discord).toContain("<@123456789012345678>");
      expect(discord).toContain("(`sc-frederick`)");
      expect(discord).toContain("[area: scripting]");
      expect(discord).toContain("`ReverseZoom2151`: 2");
      expect(discord).not.toContain("@ReverseZoom2151");
      expect(discord).toContain("• [#520]");
    });
  });
});
