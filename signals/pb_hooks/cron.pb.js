/// <reference path="../pb_data/types.d.ts" />
// Scheduled jobs. Daily backups are PocketBase's built-in backup cron
// (Settings → Backups; the migration sets "0 3 * * *", keep 14).

// Every 5 minutes: close open questions whose close_time has passed.
cronAdd("signals_close_questions", "*/5 * * * *", () => {
  const lib = require(`${__hooks}/lib.js`);
  const now = lib.pbDate(Date.now());
  const due = $app.findRecordsByFilter("questions", 'status = "open" && close_time <= {:now}', "close_time", 500, 0, {
    now,
  });
  for (const q of due) {
    try {
      q.set("status", "closed");
      $app.save(q);
      $app.logger().info("question closed", "question", q.id, "slug", q.getString("slug"));
    } catch (err) {
      $app.logger().error("closing question failed", "question", q.id, "error", String(err));
    }
  }
});

// Hourly: a community snapshot for every open question, so the chart has a
// point even when nobody forecasts for a while.
cronAdd("signals_hourly_snapshots", "0 * * * *", () => {
  const lib = require(`${__hooks}/lib.js`);
  const open = $app.findRecordsByFilter("questions", 'status = "open"', "", 0, 0);
  for (const q of open) {
    try {
      lib.writeSnapshot($app, q.id);
    } catch (err) {
      $app.logger().error("hourly snapshot failed", "question", q.id, "error", String(err));
    }
  }
});

// Phase 2: weekly digest email, Mondays 13:00 UTC ("0 13 * * 1").
