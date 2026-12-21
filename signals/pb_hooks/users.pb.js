/// <reference path="../pb_data/types.d.ts" />
// User defaults and normalization.

onRecordCreate((e) => {
  const r = e.record;
  if (!r.getString("tier")) r.set("tier", "free");
  r.set("username", String(r.getString("username") || "").trim().toLowerCase());
  if (!r.getString("display_name")) r.set("display_name", r.getString("username"));
  r.set("emailVisibility", false);
  return e.next();
}, "users");

onRecordUpdate((e) => {
  const r = e.record;
  r.set("username", String(r.getString("username") || "").trim().toLowerCase());
  return e.next();
}, "users");
