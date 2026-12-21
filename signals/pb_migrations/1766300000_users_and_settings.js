/// <reference path="../pb_data/types.d.ts" />
// Users collection fields, auth emails and app settings.
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId("users");

    // The default `name` field is replaced by `display_name` (spec §4).
    if (users.fields.getByName("name")) users.fields.removeByName("name");

    users.fields.add(
      new TextField({
        name: "username",
        required: true,
        min: 3,
        max: 24,
        pattern: "^[a-z0-9_]+$",
        presentable: true,
      })
    );
    users.fields.add(new TextField({ name: "display_name", max: 60 }));
    users.fields.add(new TextField({ name: "bio", max: 280 }));
    users.fields.add(
      new SelectField({ name: "tier", maxSelect: 1, values: ["free", "pro", "team"] })
    );
    users.fields.add(new BoolField({ name: "is_analyst" }));

    users.indexes.push("CREATE UNIQUE INDEX `idx_users_username` ON `users` (`username` COLLATE NOCASE)");

    // Public profiles: anyone can view username / display name / bio / avatar.
    // Email stays hidden (emailVisibility defaults to false).
    users.listRule = "";
    users.viewRule = "";
    // Users may not grant themselves a tier or analyst status.
    const noPrivileged =
      "@request.body.tier:isset = false && @request.body.is_analyst:isset = false";
    users.createRule = noPrivileged;
    users.updateRule = "id = @request.auth.id && " + noPrivileged;
    users.deleteRule = "id = @request.auth.id";

    users.passwordAuth.enabled = true;
    users.passwordAuth.identityFields = ["email", "username"];

    // Auth emails link to the app's own /verify and /reset pages.
    users.verificationTemplate.subject = "Verify your {APP_NAME} email";
    users.verificationTemplate.body =
      "<p>Hello,</p>" +
      "<p>Thanks for joining {APP_NAME}. Click below to verify your email address and start forecasting.</p>" +
      '<p><a class="btn" href="{APP_URL}/verify?token={TOKEN}" target="_blank" rel="noopener">Verify email</a></p>' +
      "<p>If you didn't sign up, you can ignore this email.</p>" +
      "<p>— {APP_NAME}</p>";
    users.resetPasswordTemplate.subject = "Reset your {APP_NAME} password";
    users.resetPasswordTemplate.body =
      "<p>Hello,</p>" +
      "<p>Click below to choose a new password.</p>" +
      '<p><a class="btn" href="{APP_URL}/reset?token={TOKEN}" target="_blank" rel="noopener">Reset password</a></p>' +
      "<p>If you didn't ask for this, you can ignore this email.</p>" +
      "<p>— {APP_NAME}</p>";

    app.save(users);

    const settings = app.settings();
    settings.meta.appName = "Sealscripts Signals";
    if (!settings.meta.appURL || settings.meta.appURL.indexOf("localhost") !== -1 || settings.meta.appURL.indexOf("127.0.0.1") !== -1) {
      // Overwritten in the admin UI for production (https://signals.sealscripts.com).
      settings.meta.appURL = $os.getenv("SIGNALS_APP_URL") || "http://127.0.0.1:8090";
    }
    settings.meta.senderName = "Sealscripts Signals";
    settings.rateLimits.enabled = true;
    // Daily backups at 03:00 UTC, keep 14. The S3 target is set in the admin UI.
    settings.backups.cron = "0 3 * * *";
    settings.backups.cronMaxKeep = 14;
    app.save(settings);
  },
  (app) => {
    const users = app.findCollectionByNameOrId("users");
    for (const f of ["username", "display_name", "bio", "tier", "is_analyst"]) {
      if (users.fields.getByName(f)) users.fields.removeByName(f);
    }
    users.fields.add(new TextField({ name: "name", max: 255 }));
    users.indexes = users.indexes.filter((i) => i.indexOf("idx_users_username") === -1);
    users.passwordAuth.identityFields = ["email"];
    app.save(users);
  }
);
