"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { seal } from "@/db/encryption";
import { isCurrency, parseAmountToCents, parseOptionalAmountToCents } from "@/lib/money";
import { dateFromKey, dateKeyOf, isDateKey } from "@/lib/months";
import { parseSchedule } from "@/lib/onboarding";
import { getMainCurrency } from "@/lib/queries";
import { recurringIncomeRhythmOf } from "@/lib/recurring-income";
import { addDays } from "@/lib/forecast";
import { DEPOSIT_MATCH_DAYS, depositDays, matchDeposits, parseRatePercent } from "@/lib/savings-growth";
import { todayKey } from "@/lib/today";
import { localeFromForm, requireActionUserId } from "./action-user";
import type { FormState } from "./form-state";

const MAX_NAME_LENGTH = 40;
const MAX_NOTE_LENGTH = 200;
const MIN_COVER_MONTHS = 1;
const MAX_COVER_MONTHS = 24;

function readText(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function isUuid(value: string) {
  return z.uuid().safeParse(value).success;
}

/** Records a deposit into (or withdrawal from) a savings fund. A client-generated `clientId` makes retries safe. */
export async function createSavingsMovement(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const fundId = readText(formData, "fundId");
  const amountCents = parseAmountToCents(readText(formData, "amount"));
  const direction = readText(formData, "direction");
  const date = readText(formData, "date");
  const note = readText(formData, "note");
  const clientId = readText(formData, "clientId");

  const fieldErrors: FormState["fieldErrors"] = {};
  if (!amountCents) fieldErrors.amount = "amount";
  if (!isDateKey(date)) fieldErrors.date = "date";
  if (direction !== "deposit" && direction !== "withdraw") fieldErrors.direction = "generic";
  if (note.length > MAX_NOTE_LENGTH) fieldErrors.note = "generic";
  if (!isUuid(fundId)) return { error: "generic" };
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const fund = await db.savingsFund.findFirst({ where: { id: fundId, userId, archivedAt: null }, select: { id: true } });
  if (!fund) return { error: "generic" };

  const id = isUuid(clientId) ? clientId : undefined;
  const existing = id ? await db.savingsMovement.findUnique({ where: { id }, select: { userId: true } }) : null;
  if (existing && existing.userId !== userId) return { error: "generic" };
  if (!existing) {
    await db.savingsMovement.create({
      data: { id, userId, fundId, date: dateFromKey(date), ...seal("SavingsMovement", { amountCents: direction === "deposit" ? amountCents! : -amountCents!, note: note || null }) },
    });
  }

  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

export async function deleteSavingsMovement(formData: FormData) {
  const userId = await requireActionUserId();
  const id = readText(formData, "id");
  if (!isUuid(id)) return;
  await db.savingsMovement.deleteMany({ where: { id, userId } });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
}

/** Adds a savings account: a name, and a currency (its money moves from and to that currency's cash wallet). */
export async function createAccount(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const name = readText(formData, "name");
  if (!name || name.length > MAX_NAME_LENGTH) return { fieldErrors: { name: "name" } };
  const currency = readText(formData, "currency") || await getMainCurrency(userId);
  if (!isCurrency(currency)) return { fieldErrors: { currency: "generic" } };
  await db.savingsFund.create({ data: { userId, kind: "GOAL", ...seal("SavingsFund", { name }), currency } });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/** Renames a savings account. The first account's name may be left blank: it shows as "Savings". */
export async function renameAccount(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const id = readText(formData, "id");
  if (!isUuid(id)) return { error: "generic" };
  const fund = await db.savingsFund.findFirst({ where: { id, userId, archivedAt: null }, select: { kind: true } });
  if (!fund) return { error: "generic" };
  const name = readText(formData, "name");
  if (name.length > MAX_NAME_LENGTH || (!name && fund.kind !== "EMERGENCY")) return { fieldErrors: { name: "name" } };
  await db.savingsFund.update({ where: { id }, data: seal("SavingsFund", { name: name || null }) });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/** Archives a savings account: its movements stay in the history, and its balance leaves the savings. */
export async function archiveAccount(formData: FormData) {
  const userId = await requireActionUserId();
  const id = readText(formData, "id");
  if (!isUuid(id)) return;
  await db.savingsFund.updateMany({ where: { id, userId }, data: { archivedAt: new Date() } });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
}

/** Adds a savings goal: a name and a target in the main currency, measured against all savings together. */
export async function createGoal(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const name = readText(formData, "name");
  const targetCents = parseAmountToCents(readText(formData, "target"));
  const fieldErrors: FormState["fieldErrors"] = {};
  if (!name || name.length > MAX_NAME_LENGTH) fieldErrors.name = "name";
  if (!targetCents) fieldErrors.target = "amount";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };
  await db.savingsGoal.create({ data: { userId, kind: "TARGET", ...seal("SavingsGoal", { name, targetCents: targetCents! }) } });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/** The emergency goal sets how many months of spending it covers; other goals set a name and a target. */
export async function updateGoal(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const id = readText(formData, "id");
  if (!isUuid(id)) return { error: "generic" };
  const goal = await db.savingsGoal.findFirst({ where: { id, userId, archivedAt: null }, select: { kind: true } });
  if (!goal) return { error: "generic" };

  if (goal.kind === "EMERGENCY") {
    const coverMonths = Number(readText(formData, "coverMonths"));
    if (!Number.isInteger(coverMonths) || coverMonths < MIN_COVER_MONTHS || coverMonths > MAX_COVER_MONTHS) return { fieldErrors: { coverMonths: "coverMonths" } };
    await db.savingsGoal.update({ where: { id }, data: { coverMonths } });
  } else {
    const name = readText(formData, "name");
    const targetCents = parseAmountToCents(readText(formData, "target"));
    const fieldErrors: FormState["fieldErrors"] = {};
    if (!name || name.length > MAX_NAME_LENGTH) fieldErrors.name = "name";
    if (!targetCents) fieldErrors.target = "amount";
    if (Object.keys(fieldErrors).length > 0) return { fieldErrors };
    await db.savingsGoal.update({ where: { id }, data: seal("SavingsGoal", { name, targetCents: targetCents! }) });
  }
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/** Archives a goal; the emergency goal always stays. */
export async function archiveGoal(formData: FormData) {
  const userId = await requireActionUserId();
  const id = readText(formData, "id");
  if (!isUuid(id)) return;
  await db.savingsGoal.updateMany({ where: { id, userId, kind: "TARGET" }, data: { archivedAt: new Date() } });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
}

async function ownFund(userId: string, formData: FormData) {
  const id = readText(formData, "id");
  if (!isUuid(id)) return null;
  return db.savingsFund.findFirst({ where: { id, userId, archivedAt: null }, select: { id: true } });
}

/**
 * Sets the interest a fund earns: an annual rate (a percentage; blank for none), optionally only up to an amount with
 * a rate on the rest (a tier by balance), and optionally a promotion's last day with the rate on everything after it.
 */
export async function setFundInterest(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const fund = await ownFund(userId, formData);
  if (!fund) return { error: "generic" };

  const fieldErrors: FormState["fieldErrors"] = {};
  const rateText = readText(formData, "rate");
  const rate = rateText === "" ? null : parseRatePercent(rateText);
  if (rateText !== "" && rate === null) fieldErrors.rate = "rate";
  // A rate typed as 0 counts as none for the parts that allow it (above the cap, after a promotion).
  const optionalRate = (text: string) => (text === "" || Number(text.replace(",", ".")) === 0 ? 0 : parseRatePercent(text));
  const capCents = parseOptionalAmountToCents(readText(formData, "cap"));
  if (capCents === undefined || (capCents !== null && rate === null)) fieldErrors.cap = "amount";
  const above = optionalRate(readText(formData, "above"));
  if (above === null) fieldErrors.above = "rate";
  const until = readText(formData, "until");
  if (until !== "" && (!isDateKey(until) || rate === null)) fieldErrors.until = "date";
  const after = optionalRate(readText(formData, "after"));
  if (after === null) fieldErrors.after = "rate";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const tiered = rate !== null && capCents != null;
  await db.savingsFund.update({
    where: { id: fund.id },
    data: {
      interestRateBps: rate,
      ...seal("SavingsFund", { interestCapCents: tiered ? capCents : null }),
      interestAboveBps: tiered ? above : null,
      interestUntil: until === "" ? null : dateFromKey(until),
      interestAfterBps: until === "" ? null : after,
    },
  });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/**
 * Sets a fund's planned deposit (an amount and how often; zero or blank for none), which the forecast moves from cash
 * into the fund on its days.
 */
export async function setFundDeposit(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const fund = await ownFund(userId, formData);
  if (!fund) return { error: "generic" };

  const fieldErrors: FormState["fieldErrors"] = {};
  const parsedDeposit = parseOptionalAmountToCents(readText(formData, "deposit"));
  if (parsedDeposit === undefined) fieldErrors.deposit = "amount";
  const depositCents = parsedDeposit ?? null;
  const schedule = depositCents === null ? null : parseSchedule(readText(formData, "schedule"), readText(formData, "days"), readText(formData, "anchor"));
  if (depositCents !== null && schedule === null) fieldErrors.schedule = "payDays";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  await db.savingsFund.update({
    where: { id: fund.id },
    data: {
      ...seal("SavingsFund", { depositCents }),
      depositRhythm: schedule?.kind ?? null,
      depositAnchor: schedule && schedule.kind !== "MONTH_DAYS" ? dateFromKey(schedule.anchor) : null,
      depositDays: schedule?.kind === "MONTH_DAYS" ? schedule.days : [],
    },
  });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/** Removes a fund's planned deposit, leaving its interest rate as it is. */
export async function clearPlannedDeposit(formData: FormData) {
  const userId = await requireActionUserId();
  const id = readText(formData, "id");
  if (!isUuid(id)) return;
  const fund = await db.savingsFund.findFirst({ where: { id, userId, archivedAt: null }, select: { id: true } });
  if (!fund) return;
  await db.savingsFund.update({
    where: { id },
    data: { ...seal("SavingsFund", { depositCents: null }), depositRhythm: null, depositAnchor: null, depositDays: [] },
  });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
}

/**
 * Records a planned deposit as made: its fund's planned amount (or `amount`), dated its planned day (or `date`, from 3
 * days before it to 10 after, the days a deposit counts for it); made ahead of its day, it's dated today.
 */
export async function confirmPlannedDeposit(_state: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireActionUserId();
  const fundId = readText(formData, "fundId");
  const planned = readText(formData, "planned");
  if (!isUuid(fundId) || !isDateKey(planned)) return { error: "generic" };
  const fund = await db.savingsFund.findFirst({
    where: { id: fundId, userId, archivedAt: null },
    select: { depositCents: true, depositRhythm: true, depositAnchor: true, depositDays: true, movements: { select: { date: true, amountCents: true } } },
  });
  const rhythm = fund?.depositRhythm ? recurringIncomeRhythmOf({ kind: fund.depositRhythm, anchor: fund.depositAnchor ? dateKeyOf(fund.depositAnchor) : null, days: fund.depositDays }) : null;
  if (!fund?.depositCents || !rhythm) return { error: "generic" };
  // A day already made in full (a second tap, or a screen from before it was) records nothing more.
  const month = planned.slice(0, 7);
  const days = depositDays(rhythm, `${month}-01`, `${month}-31`);
  const made = matchDeposits(days, fund.movements.map((movement) => ({ date: dateKeyOf(movement.date), amountCents: movement.amountCents })), fund.depositCents);
  if (!days.includes(planned)) return { error: "generic" };
  const soFar = made.get(planned);
  if (soFar?.complete) return { savedAt: Date.now() };
  // One tap puts in what the plan still needs (all of it, or the rest of a deposit already started).
  const amountText = readText(formData, "amount");
  const amountCents = amountText === "" ? fund.depositCents - (soFar?.amountCents ?? 0) : parseAmountToCents(amountText);
  const today = todayKey();
  const date = readText(formData, "date") || (planned <= today ? planned : today);
  const fieldErrors: FormState["fieldErrors"] = {};
  if (!amountCents) fieldErrors.amount = "amount";
  // Only a day the deposit counts for (see matchDeposits) makes it.
  if (!isDateKey(date) || date < addDays(planned, -DEPOSIT_MATCH_DAYS.before) || date > addDays(planned, DEPOSIT_MATCH_DAYS.after)) fieldErrors.date = "date";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  await db.savingsMovement.create({ data: { userId, fundId, date: dateFromKey(date), ...seal("SavingsMovement", { amountCents: amountCents!, note: null }) } });
  revalidatePath(`/${localeFromForm(formData)}`, "layout");
  return { savedAt: Date.now() };
}

/** The one-tap check on a planned deposit's row: made as planned. */
export async function quickConfirmPlannedDeposit(formData: FormData) {
  await confirmPlannedDeposit({}, formData);
}
