/// <reference path="../pb_data/types.d.ts" />
// questions, forecasts (append-only), snapshots, scores.
migrate(
  (app) => {
    const usersId = app.findCollectionByNameOrId("users").id;

    const questions = new Collection({
      type: "base",
      name: "questions",
      // Anyone can view non-draft questions. Only superusers write (dashboard).
      listRule: 'status != "draft"',
      viewRule: 'status != "draft"',
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: "title", type: "text", required: true, max: 200, presentable: true },
        { name: "slug", type: "text", required: true, max: 120, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
        { name: "body", type: "text", max: 20000 },
        { name: "resolution_criteria", type: "text", required: true, max: 5000 },
        { name: "resolution_source", type: "text", required: true, max: 300 },
        {
          name: "region",
          type: "select",
          required: true,
          maxSelect: 1,
          values: ["CN", "SG", "MY", "ID", "US-CN", "US-SEA", "MULTI"],
        },
        {
          name: "category",
          type: "select",
          required: true,
          maxSelect: 1,
          values: ["trade", "tariffs", "macro", "ev-auto", "consumer", "tech", "supply-chain", "markets"],
        },
        { name: "type", type: "select", required: true, maxSelect: 1, values: ["binary"] },
        { name: "open_time", type: "date" },
        { name: "close_time", type: "date", required: true },
        { name: "resolve_by", type: "date", required: true },
        {
          name: "status",
          type: "select",
          required: true,
          maxSelect: 1,
          values: ["draft", "open", "closed", "resolved", "annulled"],
        },
        { name: "resolution", type: "select", maxSelect: 1, values: ["yes", "no"] },
        { name: "resolution_note", type: "text", max: 5000 },
        { name: "resolution_link", type: "url" },
        { name: "featured", type: "bool" },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE UNIQUE INDEX `idx_questions_slug` ON `questions` (`slug`)",
        "CREATE INDEX `idx_questions_status_close` ON `questions` (`status`, `close_time`)",
      ],
    });
    app.save(questions);

    const forecasts = new Collection({
      type: "base",
      name: "forecasts",
      // Own forecasts always visible; everyone else's only once the question
      // has closed (forecasts only exist on open-or-later questions).
      listRule: 'user = @request.auth.id || question.status != "open"',
      viewRule: 'user = @request.auth.id || question.status != "open"',
      createRule: '@request.auth.id != "" && @request.auth.verified = true && user = @request.auth.id',
      // Append-only: no update, no delete.
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: "user", type: "relation", required: true, collectionId: usersId, maxSelect: 1, cascadeDelete: true },
        {
          name: "question",
          type: "relation",
          required: true,
          collectionId: questions.id,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { name: "probability", type: "number", required: true, min: 0.01, max: 0.99 },
        { name: "rationale", type: "text", max: 1000 },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      ],
      indexes: [
        "CREATE INDEX `idx_forecasts_question_user` ON `forecasts` (`question`, `user`, `created`)",
        "CREATE INDEX `idx_forecasts_user` ON `forecasts` (`user`, `created`)",
      ],
    });
    app.save(forecasts);

    const snapshots = new Collection({
      type: "base",
      name: "snapshots",
      listRule: 'question.status != "draft"',
      viewRule: 'question.status != "draft"',
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          name: "question",
          type: "relation",
          required: true,
          collectionId: questions.id,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { name: "community_p", type: "number", required: true, min: 0, max: 1 },
        { name: "n_forecasters", type: "number", onlyInt: true, min: 0 },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
      indexes: ["CREATE INDEX `idx_snapshots_question_created` ON `snapshots` (`question`, `created`)"],
    });
    app.save(snapshots);

    const scores = new Collection({
      type: "base",
      name: "scores",
      // Public, read-only. Written only by the resolve hook.
      listRule: "",
      viewRule: "",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: "user", type: "relation", required: true, collectionId: usersId, maxSelect: 1, cascadeDelete: true },
        {
          name: "question",
          type: "relation",
          required: true,
          collectionId: questions.id,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { name: "brier", type: "number" },
        { name: "community_brier", type: "number" },
        { name: "relative", type: "number" },
        { name: "coverage", type: "number", min: 0, max: 1 },
        // Final standing forecast at close; powers the calibration chart.
        { name: "final_p", type: "number", min: 0, max: 1 },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      ],
      indexes: [
        "CREATE UNIQUE INDEX `idx_scores_user_question` ON `scores` (`user`, `question`)",
        "CREATE INDEX `idx_scores_question` ON `scores` (`question`)",
      ],
    });
    app.save(scores);
  },
  (app) => {
    for (const name of ["scores", "snapshots", "forecasts", "questions"]) {
      app.delete(app.findCollectionByNameOrId(name));
    }
  }
);
