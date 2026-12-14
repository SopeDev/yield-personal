import type { ReactNode } from "react";
import { archiveAccount, archiveGoal, deleteSavingsMovement } from "@/app/actions/savings";
import { ChevronRight } from "lucide-react";
import { DeleteButton } from "@/components/delete-button";
import { InfoDialog } from "@/components/info-dialog";
import { Money } from "@/components/money";
import { FundDepositForm, FundInterestForm, type FundDepositValues, type FundInterestValues } from "@/components/fund-growth-form";
import { AccountForm, EmergencyGoalForm, GoalForm, SavingsMovementForm } from "@/components/savings-forms";
import { Card, Section } from "@/components/section";
import { isLocale } from "@/i18n/config";
import { format, getDictionary } from "@/i18n/dictionaries";
import { requireUserId } from "@/lib/auth-user";
import { categoryLabel } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatDayHeading, formatShortDate } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { dateKeyOf } from "@/lib/months";
import { dailyInterestCents, ratePercent } from "@/lib/savings-growth";
import { loadSavingsView } from "@/lib/month-view";
import { getActivePaymentMethods, walletCurrencies } from "@/lib/queries";
import { currentMonthKey, todayKey } from "@/lib/today";

const HISTORY_LIMIT = 20;

function Progress({ balanceCents, goalCents }: { balanceCents: number; goalCents: number }) {
  const percent = goalCents > 0 ? Math.min(100, Math.max(0, (balanceCents / goalCents) * 100)) : 0;
  return (
    <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-background">
      <span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
    </span>
  );
}

/** A part of an account's sheet, under a small heading. */
function SheetPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-border last:border-b-0">
      <h3 className="px-4 pt-4 text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

export default async function SavingsPage({ params }: PageProps<"/[locale]/savings">) {
  const { locale } = await params;
  if (!isLocale(locale)) return null;
  const userId = await requireUserId(locale);
  const messages = getDictionary(locale);
  const today = todayKey();

  const [{ average, installmentsOwedCents, movements, accounts: funds, goals, totalCents, currency: mainCurrency }, methods] = await Promise.all([
    loadSavingsView(userId, currentMonthKey()), getActivePaymentMethods(userId),
  ]);
  const currencies = walletCurrencies(mainCurrency, methods);
  const fundLabel = (fund: (typeof funds)[number]) => fund.name || messages.savings.defaultAccount;
  const goalLabel = (goal: Goal) => (goal.kind === "EMERGENCY" ? messages.savings.emergencyFund : (goal.name ?? ""));
  const fundNames = new Map(funds.map((fund) => [fund.id, fundLabel(fund)]));
  type Fund = (typeof funds)[number];
  type Goal = (typeof goals)[number];
  // What a fund earns at its rates today ("15% up to $10,000, then 6% · about $5 a day, $150 a month"), and when a
  // promotional rate ends, what it earns after.
  const earning = (fund: Fund) => {
    if (!fund.interestRateBps) return null;
    const rates = {
      rateBps: fund.interestRateBps, rateUntil: fund.interestUntil ? dateKeyOf(fund.interestUntil) : null, afterBps: fund.interestAfterBps,
      capCents: fund.interestCapCents, aboveBps: fund.interestAboveBps,
    };
    const daily = dailyInterestCents({ balanceCents: fund.balanceCents, ...rates }, today);
    const rate = ratePercent(fund.interestRateBps);
    return [
      format(messages.savings.earning, {
        rates: fund.interestCapCents !== null
          ? format(messages.savings.rateTiered, { rate, cap: formatCents(fund.interestCapCents, fund.currency), above: ratePercent(fund.interestAboveBps ?? 0) })
          : format(messages.savings.rateYear, { rate }),
        daily: formatCents(Math.round(daily), fund.currency), monthly: formatCents(Math.round(daily * 30.4), fund.currency),
      }),
      fund.interestUntil ? format(messages.savings.earningUntil, { date: formatShortDate(fund.interestUntil, locale), rate: ratePercent(fund.interestAfterBps ?? 0) }) : null,
    ].filter(Boolean).join(" · ");
  };
  const interestValues = (fund: Fund): FundInterestValues => ({
    rate: fund.interestRateBps ? ratePercent(fund.interestRateBps) : "",
    cap: fund.interestCapCents !== null ? (fund.interestCapCents / 100).toFixed(2) : "",
    above: fund.interestCapCents !== null && fund.interestAboveBps ? ratePercent(fund.interestAboveBps) : "",
    until: fund.interestUntil ? dateKeyOf(fund.interestUntil) : "",
    after: fund.interestAfterBps && fund.interestUntil ? ratePercent(fund.interestAfterBps) : "",
  });
  const depositValues = (fund: Fund): FundDepositValues => ({
    deposit: fund.depositCents ? (fund.depositCents / 100).toFixed(2) : "",
    schedule: fund.depositRhythm === "WEEKLY" || fund.depositRhythm === "BIWEEKLY" ? fund.depositRhythm : fund.depositDays.length === 1 ? "MONTHLY" : "TWICE_MONTHLY",
    days: fund.depositDays.join(", ") || "15, 30",
    anchor: fund.depositAnchor ? dateKeyOf(fund.depositAnchor) : today,
  });

  const averageBreakdown = average.byCategory.length === 0 ? (
    <p className="px-4 py-4 text-muted-foreground">{messages.savings.averageEmpty}</p>
  ) : (
    <>
      <ul className="divide-y divide-border">
        {average.byCategory.map(({ category, averageCents, monthsWithData }) => (
          <li className="flex items-center justify-between gap-3 px-4 py-3" key={category.id}>
            <div>
              <p>{categoryLabel(category, messages.categories)}</p>
              <p className="text-xs text-muted-foreground">
                {monthsWithData === 1 ? messages.savings.monthsWithDataOne : format(messages.savings.monthsWithData, { months: monthsWithData })}
              </p>
            </div>
            <Money cents={averageCents} />
          </li>
        ))}
        <li className="flex items-center justify-between border-t border-border px-4 py-3 font-semibold">
          <span>{messages.savings.averageSpending}</span>
          <Money cents={average.totalCents} />
        </li>
      </ul>
      {average.excluded.length > 0 ? (
        <div className="space-y-2 border-t border-border px-4 py-3">
          <p className="text-xs font-medium text-muted-foreground">{messages.savings.workCostsOut}</p>
          <ul className="space-y-1">
            {average.excluded.map(({ category, averageCents }) => (
              <li className="flex items-center justify-between gap-3 text-sm text-muted-foreground" key={category.id}>
                <span>{categoryLabel(category, messages.categories)}</span>
                <Money cents={averageCents} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">{messages.savings.excludedNote}</p>
    </>
  );

  // An account in the list: its balance and what it earns. Tapping it opens its sheet, where everything about it is
  // set in plain parts, each saved on its own.
  const accountSummary = (fund: Fund) => (
    <span className="block space-y-1">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{fundLabel(fund)}</span>
        <span className="flex shrink-0 items-center gap-1">
          <Money cents={fund.balanceCents} className="text-lg text-gain" currency={fund.currency} />
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </span>
      </span>
      <span className={cn("block text-xs", fund.interestRateBps ? "text-sky-400" : "text-muted-foreground")}>{earning(fund) ?? messages.savings.noRate}</span>
      {fund.mainCents === null ? <span className="block text-xs text-warning">{messages.savings.noRateToMain}</span> : null}
    </span>
  );

  const accountSheet = (fund: Fund) => (
    <>
      <SheetPart title={messages.savings.name}>
        <AccountForm initial={{ id: fund.id, name: fund.name ?? "" }} locale={locale} messages={messages} optional={fund.kind === "EMERGENCY"} />
      </SheetPart>
      <SheetPart title={messages.savings.interest}>
        <FundInterestForm fundId={fund.id} initial={interestValues(fund)} locale={locale} messages={messages} />
      </SheetPart>
      <SheetPart title={messages.savings.plannedDeposit}>
        <FundDepositForm fundId={fund.id} initial={depositValues(fund)} locale={locale} messages={messages} />
      </SheetPart>
      <div className="flex items-center justify-end gap-2 p-4 text-sm text-muted-foreground">
        {messages.savings.archiveAccount}
        <DeleteButton action={archiveAccount} confirmMessage={messages.savings.confirmArchiveAccount} id={fund.id} label={messages.savings.archiveAccount} locale={locale} />
      </div>
    </>
  );

  // A goal in the list: what of the savings it holds (they fill the goals in order) against its amount.
  const goalSummary = (goal: Goal) => (
    <span className="block space-y-2">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{goalLabel(goal)}</span>
        <span className="flex shrink-0 items-center gap-1 text-sm">
          {format(messages.savings.goalOf, { saved: formatCents(goal.savedCents, mainCurrency), goal: formatCents(goal.goalCents, mainCurrency) })}
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </span>
      </span>
      <Progress balanceCents={goal.savedCents} goalCents={goal.goalCents} />
      <span className={cn("block text-xs", goal.pendingCents > 0 ? "text-muted-foreground" : "text-gain")}>
        {goal.pendingCents > 0 ? <>{messages.savings.pending}: <Money cents={goal.pendingCents} /></> : messages.savings.reached}
      </span>
    </span>
  );

  const goalSheet = (goal: Goal) => goal.kind === "EMERGENCY" ? (
    <>
      <dl className="divide-y divide-border border-b border-border text-sm">
        <div className="flex items-center justify-between px-4 py-3">
          <dt>
            <InfoDialog closeLabel={messages.common.close} label={messages.savings.averageSpending} title={messages.savings.averageBreakdown}>
              {averageBreakdown}
            </InfoDialog>{" "}
            <span className="text-muted-foreground">{format(messages.savings.timesMonths, { months: goal.coverMonths })}</span>
            {average.excluded.length > 0 ? (
              <span className="block text-xs text-muted-foreground">
                {format(messages.savings.withoutWorkCosts, { categories: average.excluded.map(({ category }) => categoryLabel(category, messages.categories)).join(", ") })}
              </span>
            ) : null}
          </dt>
          <dd><Money cents={goal.emergencyCents} /></dd>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <dt>+ {messages.savings.installmentsOwed}</dt>
          <dd><Money cents={installmentsOwedCents} /></dd>
        </div>
        <div className="flex items-center justify-between px-4 py-3 font-semibold">
          <dt>= {messages.savings.goal}</dt>
          <dd><Money cents={goal.goalCents} /></dd>
        </div>
      </dl>
      <EmergencyGoalForm coverMonths={goal.coverMonths} goalId={goal.id} locale={locale} messages={messages} />
    </>
  ) : (
    <>
      <GoalForm initial={{ id: goal.id, name: goal.name ?? "", target: ((goal.targetCents ?? 0) / 100).toFixed(2) }} locale={locale} messages={messages} />
      <div className="flex items-center justify-end gap-2 px-4 pb-4 text-sm text-muted-foreground">
        {messages.savings.archiveGoal}
        <DeleteButton action={archiveGoal} confirmMessage={messages.savings.confirmArchiveGoal} id={goal.id} label={messages.savings.archiveGoal} locale={locale} />
      </div>
    </>
  );

  const rowClass = "block w-full px-4 py-4 text-left transition hover:bg-background/40";

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h1 className="font-display text-2xl font-semibold">{messages.savings.title}</h1>
          <div className="text-right">
            <p className="text-xs text-muted-foreground">{messages.savings.totalSaved}</p>
            <Money cents={totalCents} className="text-2xl text-gain" />
          </div>
        </div>
        <InfoDialog
          closeLabel={messages.common.close}
          label={messages.savings.move}
          title={messages.savings.move}
          triggerClassName="flex min-h-12 w-full items-center justify-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground transition hover:brightness-110"
        >
          <SavingsMovementForm funds={funds.map((fund) => ({ id: fund.id, label: fundLabel(fund) }))} locale={locale} messages={messages} today={today} />
        </InfoDialog>
      </div>

      <Section
        action={(
          <InfoDialog closeLabel={messages.common.close} label={`+ ${messages.savings.addAccount}`} title={messages.savings.addAccount} triggerClassName="text-sm font-medium text-primary">
            <AccountForm currencies={currencies} locale={locale} messages={messages} />
          </InfoDialog>
        )}
        title={messages.savings.accounts}
      >
        <p className="-mt-1 text-sm text-muted-foreground">{messages.savings.accountsHint}</p>
        <Card>
          <ul className="divide-y divide-border">
            {funds.map((fund) => (
              <li key={fund.id}>
                <InfoDialog closeLabel={messages.common.close} label={accountSummary(fund)} title={fundLabel(fund)} triggerClassName={rowClass}>
                  {accountSheet(fund)}
                </InfoDialog>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Section
        action={(
          <InfoDialog closeLabel={messages.common.close} label={`+ ${messages.savings.addGoal}`} title={messages.savings.addGoal} triggerClassName="text-sm font-medium text-primary">
            <GoalForm locale={locale} messages={messages} />
          </InfoDialog>
        )}
        title={messages.savings.goals}
      >
        <p className="-mt-1 text-sm text-muted-foreground">{messages.savings.goalsHint}</p>
        <Card>
          <ul className="divide-y divide-border">
            {goals.map((goal) => (
              <li key={goal.id}>
                <InfoDialog closeLabel={messages.common.close} label={goalSummary(goal)} title={goalLabel(goal)} triggerClassName={rowClass}>
                  {goalSheet(goal)}
                </InfoDialog>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Section title={messages.savings.history}>
        <Card>
          {movements.length === 0 ? (
            <p className="px-4 py-4 text-muted-foreground">{messages.savings.historyEmpty}</p>
          ) : (
            <ul className="divide-y divide-border">
              {movements.slice(0, HISTORY_LIMIT).map((movement) => (
                <li className="flex items-center gap-3 py-3 pl-4 pr-2" key={movement.id}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{fundNames.get(movement.fundId)}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {[formatDayHeading(movement.date, today, locale, messages.common), movement.note].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <Money cents={movement.amountCents} className={movement.amountCents > 0 ? "text-gain" : "text-loss"} currency={movement.currency} signed />
                  <DeleteButton action={deleteSavingsMovement} confirmMessage={messages.savings.confirmDelete} id={movement.id} label={messages.common.delete} locale={locale} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Section>
    </div>
  );
}
