/// <reference path="../pb_data/types.d.ts" />
// Forecast validation on create, then a debounced community snapshot.

onRecordCreateRequest((e) => {
  const S = require(`${__hooks}/scoring.js`);

  // Unauthenticated / mismatched user: let the collection's create rule reject it.
  if (!e.auth || e.auth.collection().name !== "users" || e.record.getString("user") !== e.auth.id) {
    return e.next();
  }

  const questionId = e.record.getString("question");
  let question;
  try {
    question = e.app.findRecordById("questions", questionId);
  } catch (_) {
    throw new BadRequestError("Unknown question.");
  }

  const prev = e.app.findRecordsByFilter(
    "forecasts",
    "user = {:u} && question = {:q}",
    "-created",
    1,
    0,
    { u: e.auth.id, q: questionId }
  );

  const err = S.validateForecast({
    status: question.getString("status"),
    openTime: S.toMs(question.getString("open_time")),
    closeTime: S.toMs(question.getString("close_time")),
    now: Date.now(),
    probability: e.record.getFloat("probability"),
    lastForecastAt: prev.length ? S.toMs(prev[0].getString("created")) : null,
  });
  if (err) {
    if (err.indexOf("once a minute") !== -1) throw new TooManyRequestsError(err);
    throw new BadRequestError(err);
  }

  // Keep the rationale plain and bounded (rendered as sanitized markdown).
  e.record.set("rationale", String(e.record.getString("rationale") || "").trim().slice(0, 1000));

  return e.next();
}, "forecasts");

onRecordAfterCreateSuccess((e) => {
  const lib = require(`${__hooks}/lib.js`);
  try {
    lib.writeSnapshot(e.app, e.record.getString("question"));
  } catch (err) {
    e.app.logger().error("snapshot after forecast failed", "error", String(err));
  }
  return e.next();
}, "forecasts");
