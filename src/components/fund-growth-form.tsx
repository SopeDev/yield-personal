"use client";

import { useActionState, useState } from "react";
import { clearPlannedDeposit, setFundDeposit, setFundInterest } from "@/app/actions/savings";
import type { FormState } from "@/app/actions/form-state";
import type { Messages } from "@/i18n/dictionaries";
import { SALARY_SCHEDULES, type SalarySchedule } from "@/lib/onboarding";
import { MoneyInput } from "./amount-input";
import { Field, inputClass, SubmitButton, submitWithoutReset } from "./form-controls";
import { useCloseOnSave } from "./savings-forms";

export type FundInterestValues = { rate: string; cap: string; above: string; until: string; after: string };
export type FundDepositValues = { deposit: string; schedule: SalarySchedule; days: string; anchor: string };

// Both forms save without React's form reset: the reset would show each field's first value (the frequency's
// "Once a month"), though what was saved is what was typed.

/**
 * The interest an account earns: its annual rate, optionally only up to an amount with a rate on the rest (a tier by
 * balance), and optionally a promotion's last day with the rate after it. Every field is always open: an optional
 * one left blank simply doesn't apply.
 */
export function FundInterestForm({ locale, fundId, initial, messages }: { locale: string; fundId: string; initial: FundInterestValues; messages: Messages }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(setFundInterest, {});
  const formRef = useCloseOnSave(state.savedAt);
  const errors = state.fieldErrors ?? {};
  const m = messages.savings;
  const id = (name: string) => `${fundId}-${name}`;

  return (
    <form className="space-y-5 p-4" onSubmit={(event) => submitWithoutReset(event, formAction)} ref={formRef}>
      <input name="locale" type="hidden" value={locale} />
      <input name="id" type="hidden" value={fundId} />
      <Field error={errors.rate} errors={messages.errors} htmlFor={id("rate")} label={m.rate}>
        <input className={`${inputClass} font-mono`} defaultValue={initial.rate} id={id("rate")} inputMode="decimal" name="rate" placeholder="15" />
      </Field>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3">
          <Field error={errors.cap} errors={messages.errors} htmlFor={id("cap")} label={m.rateCap}>
            <MoneyInput className={`${inputClass} font-mono`} defaultValue={initial.cap || undefined} id={id("cap")} name="cap" />
          </Field>
          <Field error={errors.above} errors={messages.errors} htmlFor={id("above")} label={m.rateAbove}>
            <input className={`${inputClass} font-mono`} defaultValue={initial.above} id={id("above")} inputMode="decimal" name="above" placeholder="6" />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">{m.tierHint}</p>
      </div>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3">
          <Field error={errors.until} errors={messages.errors} htmlFor={id("until")} label={m.rateUntil}>
            <input className={inputClass} defaultValue={initial.until} id={id("until")} name="until" type="date" />
          </Field>
          <Field error={errors.after} errors={messages.errors} htmlFor={id("after")} label={m.rateAfter}>
            <input className={`${inputClass} font-mono`} defaultValue={initial.after} id={id("after")} inputMode="decimal" name="after" placeholder="8.5" />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">{m.rateHint}</p>
      </div>
      {state.error ? <p className="text-sm text-loss" role="alert">{messages.errors[state.error]}</p> : null}
      <SubmitButton label={messages.common.save} pending={pending} pendingLabel={messages.common.saving} />
    </form>
  );
}

/** A planned deposit into an account, for the forecast: an amount and how often, with a link to remove it. */
export function FundDepositForm({ locale, fundId, initial, messages }: { locale: string; fundId: string; initial: FundDepositValues; messages: Messages }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(setFundDeposit, {});
  const formRef = useCloseOnSave(state.savedAt);
  const [schedule, setSchedule] = useState(initial.schedule);
  const errors = state.fieldErrors ?? {};
  const m = messages.savings;
  const id = (name: string) => `${fundId}-${name}`;
  const monthly = schedule === "MONTHLY" || schedule === "TWICE_MONTHLY";

  return (
    <div className="space-y-4 p-4">
      <form className="space-y-5" onSubmit={(event) => submitWithoutReset(event, formAction)} ref={formRef}>
        <input name="locale" type="hidden" value={locale} />
        <input name="id" type="hidden" value={fundId} />
        <Field error={errors.deposit} errors={messages.errors} htmlFor={id("deposit")} label={m.depositAmount}>
          <MoneyInput className={`${inputClass} font-mono`} defaultValue={initial.deposit || undefined} id={id("deposit")} name="deposit" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field error={errors.schedule} errors={messages.errors} htmlFor={id("schedule")} label={m.depositEvery}>
            <select className={inputClass} id={id("schedule")} name="schedule" onChange={(event) => setSchedule(event.target.value as SalarySchedule)} value={schedule}>
              {SALARY_SCHEDULES.map((option) => <option key={option} value={option}>{messages.onboarding.income.schedules[option]}</option>)}
            </select>
          </Field>
          {monthly ? (
            <Field errors={messages.errors} htmlFor={id("days")} label={schedule === "MONTHLY" ? messages.onboarding.income.day : messages.onboarding.income.days}>
              <input className={inputClass} defaultValue={initial.days} id={id("days")} inputMode="numeric" key={schedule} name="days" placeholder={schedule === "MONTHLY" ? "15" : "15, 30"} />
            </Field>
          ) : (
            <Field errors={messages.errors} htmlFor={id("anchor")} label={m.depositFrom}>
              <input className={inputClass} defaultValue={initial.anchor} id={id("anchor")} name="anchor" type="date" />
            </Field>
          )}
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">{m.depositHint}</p>
        {state.error ? <p className="text-sm text-loss" role="alert">{messages.errors[state.error]}</p> : null}
        <SubmitButton label={messages.common.save} pending={pending} pendingLabel={messages.common.saving} />
      </form>
      {initial.deposit ? (
        <form action={clearPlannedDeposit}>
          <input name="locale" type="hidden" value={locale} />
          <input name="id" type="hidden" value={fundId} />
          <button className="text-sm font-medium text-loss" type="submit">{m.removeDeposit}</button>
        </form>
      ) : null}
    </div>
  );
}
