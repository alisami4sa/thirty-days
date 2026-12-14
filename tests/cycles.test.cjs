const assert = require("node:assert/strict");
const test = require("node:test");
const { cycleDates, cycleEndDate } = require("../node_modules/.cache/thirty-days-tests/dates.js");
const { assertCheckinAllowed, checkinsToCsv, historyDay } = require("../node_modules/.cache/thirty-days-tests/insights.js");
const { localDb } = require("../node_modules/.cache/thirty-days-tests/local-db.js");
const { USER_IDS } = require("../node_modules/.cache/thirty-days-tests/types.js");

const cycle = {
  id: "cycle",
  name: "Cycle 1",
  start_date: "2026-10-31",
  end_date: "2026-11-29",
  status: "active",
};
const gym = {
  id: "gym",
  cycle_id: cycle.id,
  title: "Gym",
  description: "",
  applies_to: "ali",
  metadata: {},
  sort_order: 1,
  enabled: true,
};

test("cycle dates count inclusively across months and DST", () => {
  assert.equal(cycleEndDate(cycle.start_date), cycle.end_date);
  const days = cycleDates(cycle);
  assert.equal(days.length, 30);
  assert.equal(days[0], cycle.start_date);
  assert.equal(days.at(-1), cycle.end_date);
});

test("a check-in must be for today, the active cycle and an applicable challenge", () => {
  const today = "2026-11-01";
  const input = { date: today, user_id: USER_IDS.Ali, status: "failed" };
  assert.doesNotThrow(() => assertCheckinAllowed(cycle, gym, input, today));
  assert.throws(() => assertCheckinAllowed(cycle, gym, input, "2026-11-02"), /Only today/);
  assert.throws(() => assertCheckinAllowed(cycle, gym, { ...input, date: "2026-10-30" }, "2026-10-30"), /Only today/);
  assert.throws(() => assertCheckinAllowed({ ...cycle, status: "archived" }, gym, input, today), /Only today/);
  assert.throws(() => assertCheckinAllowed(cycle, gym, { ...input, user_id: USER_IDS.Hajar }, today), /not enabled/);
  assert.throws(() => assertCheckinAllowed(cycle, { ...gym, cycle_id: "other" }, input, today), /not enabled/);
});

test("photo-required completion rejects a check-in without proof", () => {
  const today = cycle.start_date;
  const input = { date: today, user_id: USER_IDS.Ali, status: "completed" };
  assert.throws(() => assertCheckinAllowed(cycle, gym, input, today), /Add a photo/);
  assert.doesNotThrow(() => assertCheckinAllowed(cycle, gym, { ...input, proof_url: "photo" }, today));
});

test("CSV preserves quoting and neutralizes spreadsheet formulas", () => {
  const csv = checkinsToCsv(cycle, [{ ...gym, title: '=1+"x",y' }], []);
  assert.equal(csv.split("\n")[1], `2026-10-31,"'=1+""x"",y",Ali,pending,`);
});

test("history includes the selected profile's recorded check-ins despite later settings changes", () => {
  const challenges = [
    { ...gym, id: "disabled", enabled: false },
    { ...gym, id: "reassigned", applies_to: "hajar" },
    { ...gym, id: "still-enabled" },
  ];
  const input = { cycle_id: cycle.id, date: cycle.start_date, user_id: USER_IDS.Ali, status: "completed" };
  const checkins = [
    { ...input, challenge_id: "disabled", status: "pending" },
    { ...input, challenge_id: "reassigned" },
  ];
  const day = historyDay(checkins, challenges, "Ali", cycle.start_date);
  assert.deepEqual(day.entries.map(({ challenge, applies }) => [challenge.id, applies]), [
    ["disabled", false], ["reassigned", false], ["still-enabled", true],
  ]);
  assert.equal(day.done, 1);
  assert.equal(day.total, 3);
  assert.equal(historyDay(checkins, challenges, "Ali", cycle.end_date).total, 1);
  assert.equal(historyDay(checkins, challenges, "Hajar", cycle.start_date).done, 0);
});

test("local rollover and reset preserve archived check-ins", () => {
  const storage = new Map();
  global.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  global.window = new EventTarget();
  try {
    const first = localDb.getActiveCycle();
    const [challenge] = localDb.getChallenges(first.id);
    const checkin = localDb.upsertCheckin({
      cycle_id: first.id, challenge_id: challenge.id, user_id: USER_IDS.Ali,
      date: first.start_date, status: "completed",
    });
    const second = localDb.startNewCycle({ name: "Next", start_date: cycle.start_date, challenges: [gym] });
    const [newChallenge] = localDb.getChallenges(second.id);
    localDb.upsertCheckin({
      cycle_id: second.id, challenge_id: newChallenge.id, user_id: USER_IDS.Ali,
      date: second.start_date, status: "failed",
    });
    localDb.addNote({ from_user_id: USER_IDS.Ali, to_user_id: USER_IDS.Hajar, body: "Well done" });
    localDb.resetFreshStart("2026-11-01");

    assert.equal(localDb.getCycles().find(({ id }) => id === first.id).status, "archived");
    assert.deepEqual(localDb.getCheckins(first.id), [checkin]);
    assert.deepEqual(localDb.getCheckins(second.id), []);
    assert.deepEqual(localDb.getNotes(), []);
    assert.equal(localDb.getActiveCycle().name, "Next");
    assert.equal(localDb.getActiveCycle().end_date, "2026-11-30");
  } finally {
    delete global.window;
    delete global.localStorage;
  }
});
