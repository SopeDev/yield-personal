import assert from "node:assert/strict";
import { test } from "node:test";
import { forecastCash } from "./forecast";
import { dailyInterestCents, depositDays, matchDeposits, parseRatePercent, projectSavings, ratePercent, rateOn, type GrowingFund } from "./savings-growth";

const fund = (changes: Partial<GrowingFund>): GrowingFund => ({
  id: "f", name: "Ahorro Flexible Ultra", balanceCents: 200000, rateBps: 1500, rateUntil: null, afterBps: null, deposit: null, doneDates: [], ...changes,
});

test("a fund earns its daily share of the annual rate, compounding, and its promotional rate ends after its last day", () => {
  // 2,000 at 15%: 0.82 a day, as the bank shows.
  assert.equal(Math.round(dailyInterestCents(fund({}), "2026-10-15")), 82);
  const promo = fund({ rateUntil: "2026-12-12", afterBps: 850 });
  assert.deepEqual([rateOn(promo, "2026-12-12"), rateOn(promo, "2026-12-13")], [1500, 850]);
  const year = projectSavings({ today: "2026-01-01", days: 364, funds: [fund({})] });
  // A year of daily compounding at 15%: about 16.18%.
  assert.equal(year.days.at(-1)!.savingsCents, Math.round(200000 * (1 + 0.15 / 365) ** 365));
  assert.equal(year.days.at(-1)!.interestCents, year.days.at(-1)!.savingsCents - 200000);
});

test("a weekly or two-weekly planned deposit starts on its date, not on the same weekday before it", () => {
  // Thursday Nov 26 onward: not Nov 12 or 19, though they're Thursdays too.
  assert.deepEqual(depositDays({ kind: "WEEKLY", anchor: "2026-11-26" }, "2026-11-01", "2026-12-10"), ["2026-11-26", "2026-12-03", "2026-12-10"]);
  assert.deepEqual(depositDays({ kind: "BIWEEKLY", anchor: "2026-11-26" }, "2026-11-01", "2026-12-31"), ["2026-11-26", "2026-12-10", "2026-12-24"]);
  // Once it has started, a later window keeps its rhythm.
  assert.deepEqual(depositDays({ kind: "BIWEEKLY", anchor: "2026-11-26" }, "2026-12-11", "2026-12-31"), ["2026-12-24"]);
});

test("planned deposits move money from cash into the fund on their days, and today's counts unless it's done", () => {
  assert.deepEqual(depositDays({ kind: "MONTH_DAYS", days: [15, 30] }, "2026-10-15", "2026-11-30"), ["2026-10-15", "2026-10-30", "2026-11-15", "2026-11-30"]);
  const deposit = { cents: 100000, rhythm: { kind: "MONTH_DAYS" as const, days: [15, 30] } };
  const growth = projectSavings({ today: "2026-10-15", days: 20, funds: [fund({ rateBps: null, deposit })] });
  assert.deepEqual(growth.events.map((event) => [event.date, event.cents, event.kind]), [["2026-10-15", -100000, "savings"], ["2026-10-30", -100000, "savings"]]);
  assert.equal(growth.days.at(-1)!.savingsCents, 400000);
  assert.equal(projectSavings({ today: "2026-10-15", days: 20, funds: [fund({ rateBps: null, deposit, doneDates: ["2026-10-15"] })] }).events.length, 1);
  // The deposits lower cash on their days, but aren't spending.
  const cash = forecastCash({ today: "2026-10-15", days: 2, startCents: 500000, paceDailyCents: 0, cashDailyCents: 0, events: growth.events });
  assert.deepEqual(cash.days.map((day) => [day.cents, day.spendingCents]), [[400000, 0], [400000, 0], [400000, 0]]);
});

test("rates are typed as percentages and kept in basis points", () => {
  assert.deepEqual(["15", "8.5", "8,5", " 12 % ", "0", "-3", "120", "", "lots"].map(parseRatePercent), [1500, 850, 850, 1200, null, null, null, null, null]);
  assert.deepEqual([1500, 850].map(ratePercent), ["15", "8.5"]);
});

test("a planned deposit is made by a deposit into its fund from 3 days before to 10 days after, each deposit counting once", () => {
  const movement = (date: string, amountCents = 100000) => ({ date, amountCents });
  const made = matchDeposits(["2026-10-15", "2026-10-30"], [movement("2026-10-03"), movement("2026-10-13"), movement("2026-10-20", -5000), movement("2026-11-02", 80000)]);
  // The 3rd is too early for the 15th; the 13th makes it. A withdrawal never counts; Nov 2 makes the 30th, at what was put in.
  assert.deepEqual([...made].map(([day, match]) => [day, match?.date ?? null, match?.amountCents ?? null]), [["2026-10-15", "2026-10-13", 100000], ["2026-10-30", "2026-11-02", 80000]]);
  assert.equal(matchDeposits(["2026-10-15"], [movement("2026-10-26")]).get("2026-10-15"), null);
});

test("a planned deposit split in several adds up, and one only partly made leaves the rest to move", () => {
  const movement = (date: string, amountCents = 100000) => ({ date, amountCents });
  // $2,000 planned on the 15th and 30th; $1,000 went in on the 13th and $1,000 on the 15th.
  const made = matchDeposits(["2026-10-15", "2026-10-30"], [movement("2026-10-13"), movement("2026-10-15")], 200000);
  assert.deepEqual(made.get("2026-10-15"), { date: "2026-10-15", dates: ["2026-10-13", "2026-10-15"], amountCents: 200000, complete: true });
  assert.equal(made.get("2026-10-30"), null);
  // Only $1,000 so far: partly made, and a later deposit isn't taken from the next day while that one waits.
  const partly = matchDeposits(["2026-10-15", "2026-10-30"], [movement("2026-10-13"), movement("2026-10-29", 200000)], 200000);
  assert.deepEqual([partly.get("2026-10-15")?.complete, partly.get("2026-10-15")?.amountCents], [false, 100000]);
  assert.deepEqual([partly.get("2026-10-30")?.complete, partly.get("2026-10-30")?.amountCents], [true, 200000]);
  // The forecast moves the rest of a day partly made, and nothing for one done.
  const deposit = { cents: 200000, rhythm: { kind: "MONTH_DAYS" as const, days: [15, 30] } };
  const growth = projectSavings({ today: "2026-10-15", days: 20, funds: [fund({ rateBps: null, deposit, partlyMade: { "2026-10-15": 100000 } })] });
  assert.deepEqual(growth.events.map((event) => [event.date, event.cents]), [["2026-10-15", -100000], ["2026-10-30", -200000]]);
});

test("a rate tier earns its rate only up to its cap and the rate above it on the rest", () => {
  const tiered = fund({ balanceCents: 1500000, capCents: 1000000, aboveBps: 600 });
  // 15% on 10,000 and 6% on 5,000: 1,800 a year.
  assert.equal(Math.round(dailyInterestCents(tiered, "2026-10-15") * 365), 180000);
  // Under the cap, all of it earns the top rate.
  assert.equal(Math.round(dailyInterestCents({ ...tiered, balanceCents: 800000 }, "2026-10-15") * 365), 120000);
  // Nothing above the cap when no rate is set for it.
  assert.equal(Math.round(dailyInterestCents({ ...tiered, aboveBps: null }, "2026-10-15") * 365), 150000);
  // A promotion's end puts the whole balance on the rate after it.
  assert.equal(Math.round(dailyInterestCents({ ...tiered, rateUntil: "2026-10-14", afterBps: 800 }, "2026-10-15") * 365), 120000);
  // In the forecast, interest that takes the balance past the cap earns only the rate above it: no compounding at 0%.
  const year = projectSavings({ today: "2026-01-01", days: 364, funds: [fund({ balanceCents: 1000000, capCents: 1000000, aboveBps: 0 })] });
  assert.equal(year.days.at(-1)!.interestCents, 150000);
});

test("the forecast grows two accounts at once: one tiered that deposits past its cap, one at a flat rate", () => {
  // Nu: 9,000 at 15% up to 10,000 then 6%, plus 2,000 on the 15th; another bank: 5,000 at 13%.
  const nu = fund({ id: "nu", balanceCents: 900000, capCents: 1000000, aboveBps: 600, deposit: { cents: 200000, rhythm: { kind: "MONTH_DAYS", days: [15] } } });
  const other = fund({ id: "other", balanceCents: 500000, rateBps: 1300 });
  const growth = projectSavings({ today: "2026-12-14", days: 2, funds: [nu, other] });
  const day = (bps: number, cents: number) => (cents * bps) / 10000 / 365;
  // Day 1: Nu all under the cap; day 2 (the 15th): the deposit takes it to ~11,000, 1,000 of it earning 6%.
  const nu1 = 900000 + day(1500, 900000);
  const other1 = 500000 + day(1300, 500000);
  const nu2 = nu1 + 200000 + day(1500, 1000000) + day(600, nu1 + 200000 - 1000000);
  const other2 = other1 + day(1300, other1);
  assert.equal(growth.days[1].savingsCents, Math.round(nu2 + other2));
  assert.deepEqual(growth.events.map((event) => [event.date, event.cents]), [["2026-12-15", -200000]]);
});
