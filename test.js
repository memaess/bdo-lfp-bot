import assert from "node:assert/strict";

process.env.DB_PATH = ":memory:";

const { parseWaktu, requireFutureWaktu, validateEventConfig } =
  await import("./src/bdo.js");
const dbm = await import("./src/db.js");
const evm = await import("./src/events.js");
const { commands } = await import("./src/commands.js");

// ---------- parseWaktu ----------
const now = Date.UTC(2026, 11, 24, 5, 0); // 24 Des 2026 12:00 WIB
assert.deepEqual(parseWaktu("25/12 20:00", now), {
  ok: true,
  ts: Date.UTC(2026, 11, 25, 13, 0),
});
assert.deepEqual(parseWaktu("25/12/2026 20:00", now), {
  ok: true,
  ts: Date.UTC(2026, 11, 25, 13, 0),
});
assert.deepEqual(parseWaktu("01/01 10:00", now), {
  ok: true,
  ts: Date.UTC(2027, 0, 1, 3, 0),
});
assert.equal(parseWaktu("24/12 10:00", now).ok, false);
assert.equal(parseWaktu("31/02 10:00", now).ok, false);
assert.equal(parseWaktu("besok", now).ok, false);
assert.deepEqual(parseWaktu("1766581200", now), {
  ok: true,
  ts: 1766581200 * 1000,
});
assert.throws(() => requireFutureWaktu("24/12 10:00", now), /passed|future/);
assert.equal(
  requireFutureWaktu("25/12 20:00", now),
  Date.UTC(2026, 11, 25, 13, 0),
);
assert.throws(
  () =>
    validateEventConfig({ title: "x", capacity: 1, start_at: now + 1000, now }),
  /Capacity/,
);
assert.throws(
  () =>
    validateEventConfig({ title: " ", capacity: 5, start_at: now + 1000, now }),
  /Title/,
);
assert.throws(
  () =>
    validateEventConfig({ title: "x", capacity: 5, start_at: now - 1, now }),
  /future/,
);

// ---------- signup, waitlist, gear check, auto-promote ----------
const G = "g1";
const startAt = Date.now() + 3600_000;
const eid = dbm.insertEvent({
  guild_id: G,
  channel_id: "c1",
  creator_id: "u1",
  type: "grind",
  title: "Mirumok",
  location: "Mirumok Ruins",
  start_at: startAt,
  capacity: 2,
  min_ap: 250,
  min_dp: 300,
  recurring: "none",
  reminder_minutes: 30,
});
for (const [u, ap, dp, cls] of [
  ["u1", 280, 330, "Warrior"],
  ["u2", 270, 320, "Wizard"],
  ["u3", 260, 310, "Shai"],
  ["u4", 240, 300, "Ranger"],
  ["u5", 300, 400, "Sage"],
  ["u6", 260, 300, "Corsair"],
  ["u7", 500, 500, "Dosa"],
]) {
  dbm.setProfile({
    guild_id: G,
    user_id: u,
    class: cls,
    spec: "Succession",
    level: 66,
    ap,
    dp,
  });
}

assert.equal(evm.signUp(eid, "u1").status, "main");
assert.equal(evm.signUp(eid, "u2").status, "main");
const r3 = evm.signUp(eid, "u3");
assert.equal(r3.status, "waitlist");
assert.match(r3.message, /position 1/);
const r4 = evm.signUp(eid, "u4");
assert.equal(r4.ok, false);
assert.match(r4.message, /does not meet/);
assert.equal(evm.signUp(eid, "u1").ok, false);
assert.equal(evm.signUp(eid, "u3").ok, false);

const left = evm.leaveSignup(eid, "u1");
assert.equal(left.ok, true);
assert.deepEqual(left.promoted, ["u3"]);
assert.equal(dbm.getSignup(eid, "u3").status, "main");
assert.equal(dbm.getSignup(eid, "u2").status, "main");

// Kapasitas turun -> peserta terakhir masuk waitlist; kapasitas naik -> waitlist naik lagi.
dbm.updateEventFields(eid, { capacity: 1 });
evm.rebalanceCapacity(eid);
assert.equal(dbm.getSignup(eid, "u2").status, "main");
assert.equal(dbm.getSignup(eid, "u3").status, "waitlist");
dbm.updateEventFields(eid, { capacity: 2 });
evm.rebalanceCapacity(eid);
assert.equal(dbm.getSignup(eid, "u3").status, "main");

// Syarat AP naik: waitlist yang tidak eligible dilewati, yang eligible naik duluan.
dbm.updateEventFields(eid, { min_ap: 400 });
dbm.upsertSignup({
  event_id: eid,
  user_id: "u6",
  status: "waitlist",
  class: "Corsair",
  spec: null,
  level: 60,
  ap: 260,
  dp: 300,
  joined_at: Date.now() - 5000,
});
dbm.upsertSignup({
  event_id: eid,
  user_id: "u7",
  status: "waitlist",
  class: "Dosa",
  spec: null,
  level: 60,
  ap: 500,
  dp: 500,
  joined_at: Date.now() - 4000,
});
const left2 = evm.leaveSignup(eid, "u2");
assert.deepEqual(left2.promoted, ["u7"]);
assert.equal(dbm.getSignup(eid, "u6").status, "waitlist");
assert.equal(dbm.getSignup(eid, "u7").status, "main");

const kicked = evm.kickSignup(eid, "u7");
assert.equal(kicked.ok, true);
assert.deepEqual(kicked.promoted, []);
assert.equal(evm.kickSignup(eid, "u7").ok, false);
assert.equal(evm.leaveSignup(eid, "u7").ok, false);

// Event dibatalkan / sudah mulai / waktu lewat -> tidak bisa daftar.
const tmp = dbm.insertEvent({
  guild_id: G,
  channel_id: "c1",
  creator_id: "u1",
  type: "other",
  title: "Tmp",
  start_at: Date.now() + 60_000,
  capacity: 2,
});
dbm.updateEventFields(tmp, { status: "cancelled" });
assert.match(evm.signUp(tmp, "u1").message, /cancelled/);
const past = dbm.insertEvent({
  guild_id: G,
  channel_id: "c1",
  creator_id: "u1",
  type: "other",
  title: "Past",
  start_at: Date.now() - 1000,
  capacity: 2,
});
assert.match(evm.signUp(past, "u1").message, /signups are closed/);

// ---------- embed & tombol ----------
const embed = evm
  .buildEventEmbed(dbm.getEvent(eid), dbm.getSignups(eid))
  .toJSON();
assert.equal(embed.title, "Mirumok");
assert.match(embed.footer.text, /Grind Spot/);
assert.match(embed.fields[0].name, /MEMBERS \(1/);
assert.match(embed.fields.at(-1).value, /calendar\.google\.com/);
const rows = evm.buildEventRows(dbm.getEvent(eid), dbm.getSignups(eid));
assert.equal(rows[0].toJSON().components.length, 2);
assert.equal(evm.leaveSignup(past, "u1").ok, false);
const cancelledEmbed = evm
  .buildEventEmbed(dbm.getEvent(tmp), dbm.getSignups(tmp))
  .toJSON();
assert.match(cancelledEmbed.title, /CANCELLED/);
assert.equal(
  evm
    .buildEventRows(dbm.getEvent(tmp), dbm.getSignups(tmp))[0]
    .toJSON()
    .components.every((c) => c.disabled),
  true,
);

// ---------- query scheduler ----------
const t0 = Date.UTC(2030, 0, 1);
const e2 = dbm.insertEvent({
  guild_id: G,
  channel_id: "c1",
  creator_id: "u1",
  type: "scroll",
  title: "Scroll",
  start_at: t0 + 10 * 60000,
  capacity: 5,
  recurring: "daily",
});
assert.ok(dbm.dueReminders(t0, 120).some((e) => e.id === e2));
assert.ok(!dbm.dueRecurring(t0).some((e) => e.id === e2));
assert.ok(dbm.dueRecurring(t0 + 15 * 60000).some((e) => e.id === e2));
dbm.updateEventFields(e2, { status: "cancelled" });
assert.ok(!dbm.dueRecurring(t0 + 15 * 60000).some((e) => e.id === e2));

// ---------- template ----------
dbm.saveTemplate({
  guild_id: G,
  name: "mirumok",
  creator_id: "u1",
  config: {
    type: "grind",
    title: "Mirumok",
    capacity: 3,
    min_ap: 250,
    min_dp: 300,
    recurring: "daily",
    reminder_minutes: 30,
  },
});
assert.equal(dbm.getTemplate(G, "mirumok").config.capacity, 3);
assert.equal(dbm.listTemplates(G).length, 1);
assert.equal(dbm.deleteTemplate(G, "mirumok"), true);
assert.equal(dbm.getTemplate(G, "mirumok"), null);

// ---------- scheduler tick (fake Discord client) ----------
const calls = { sends: [], replies: [] };
const fakeChannel = {
  isTextBased: () => true,
  send: async (payload) => {
    calls.sends.push(payload);
    return { id: "msg-1" };
  },
  messages: {
    fetch: async () => ({
      reply: async (payload) => {
        calls.replies.push(payload);
        return {};
      },
    }),
  },
};
const fakeClient = {
  channels: { fetch: async (id) => (id === "c-sched" ? fakeChannel : null) },
};

const nowMs = Date.now();
const remId = dbm.insertEvent({
  guild_id: G,
  channel_id: "c-sched",
  creator_id: "u1",
  type: "grind",
  title: "Reminder Test",
  start_at: nowMs + 5 * 60000,
  capacity: 5,
  min_ap: 0,
  min_dp: 0,
  reminder_minutes: 30,
});
assert.equal(evm.signUp(remId, "u1").status, "main");
process.env.PING_ROLE_ID = "123";
await evm.postEvent(fakeClient, dbm.getEvent(remId));
assert.equal(calls.sends.at(-1).content, "<@&123>");
assert.deepEqual(calls.sends.at(-1).allowedMentions.roles, ["123"]);

const recId = dbm.insertEvent({
  guild_id: G,
  channel_id: "c-sched",
  creator_id: "u1",
  type: "scroll",
  title: "Daily Run",
  start_at: nowMs - 1000,
  capacity: 5,
  recurring: "daily",
  reminder_minutes: 30,
});
await evm.schedulerTick(fakeClient);

assert.equal(dbm.getEvent(remId).reminder_sent, 5);
assert.ok(calls.replies.some((p) => p.content.includes("Reminder Test")));
assert.equal(dbm.getEvent(recId).next_created, 1);
const next = dbm
  .listUpcomingEvents(G, Date.now())
  .find((e) => e.title === "Daily Run");
assert.ok(next);
assert.equal(next.start_at, dbm.getEvent(recId).start_at + 86400_000);
assert.equal(next.message_id, "msg-1");
assert.equal(next.reminder_sent, 0);
assert.ok(
  calls.sends.some((p) =>
    p.embeds?.[0]?.toJSON?.().title.includes("Daily Run"),
  ),
);

// ---------- slash command builders valid ----------
const json = commands.map((c) => c.toJSON());
assert.deepEqual(json.map((c) => c.name).sort(), [
  "event",
  "help",
  "profile",
  "template",
]);
assert.ok(JSON.stringify(json).length > 100);

// ---------- fixed reminders: 2h, 1h, 15m, 5m, once each ----------
const realNow = Date.now;
const start = realNow() + 3 * 3600_000;
const r = dbm.insertEvent({
  guild_id: G,
  channel_id: "c-sched",
  creator_id: "u1",
  type: "bsh",
  title: "Four Pings",
  start_at: start,
  capacity: 5,
});
evm.signUp(r, "u1");
const pings = () =>
  [...calls.replies, ...calls.sends].filter((p) =>
    p.content?.includes("Four Pings"),
  ).length;
for (const [minutesLeft, total] of [
  [150, 0], [119, 1], [90, 1], [59, 2], [14, 3], [4, 4], [3, 4],
]) {
  Date.now = () => start - minutesLeft * 60000;
  await evm.schedulerTick(fakeClient);
  assert.equal(pings(), total, `${minutesLeft} minutes left`);
}
Date.now = realNow;

// ---------- recurring: retry after failed post, skipped occurrence continues ----------
const s1 = dbm.insertEvent({
  guild_id: G,
  channel_id: "c-gone",
  creator_id: "u1",
  type: "aob",
  title: "Series",
  start_at: Date.now() - 1000,
  capacity: 5,
  recurring: "daily",
});
dbm.updateEventFields(s1, { status: "skipped" });
await evm.schedulerTick(fakeClient);
assert.equal(dbm.getEvent(s1).next_created, 0);
dbm.updateEventFields(s1, { channel_id: "c-sched" });
await evm.schedulerTick(fakeClient);
assert.equal(dbm.getEvent(s1).next_created, 1);

// ---------- banner ----------
const b = dbm.insertEvent({
  guild_id: G,
  channel_id: "c-sched",
  creator_id: "u1",
  type: "bsh",
  title: "Banner",
  start_at: Date.now() + 3600_000,
  capacity: 5,
  image_url: "https://example.com/some-page/",
});
assert.equal(
  evm.buildEventEmbed(dbm.getEvent(b), []).toJSON().image.url,
  "attachment://banner.png",
);

// ---------- delete ----------
const failing = (code) => ({
  channels: {
    fetch: async () => ({
      messages: {
        delete: async () => {
          throw Object.assign(new Error("x"), { code });
        },
      },
    }),
  },
});
dbm.updateEventFields(b, { message_id: "m" });
await assert.rejects(evm.removeEvent(failing(50013), dbm.getEvent(b)));
assert.ok(dbm.getEvent(b));
await evm.removeEvent(failing(10008), dbm.getEvent(b));
assert.equal(dbm.getEvent(b), null);

console.log("OK: all tests passed");
