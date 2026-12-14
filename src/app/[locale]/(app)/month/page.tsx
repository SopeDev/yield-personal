import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { confirmExpectedIncome, confirmPlannedPurchase, deleteExchange, deleteIncome, deletePurchase } from "@/app/actions/entries";
import { setOccurrencePaid } from "@/app/actions/recurring";
import { DeleteButton } from "@/components/delete-button";
import { EntryRow } from "@/components/entry-row";
import { Money } from "@/components/money";
import { MonthEntries, type EntryItem } from "@/components/month-entries";
import { StatementRow } from "@/components/statement-row";
import { EstimateCheckCard } from "@/components/estimate-check-card";
import { PlannedDepositRow } from "@/components/planned-deposit-row";
import { addDays } from "@/lib/forecast";
import { DEPOSIT_MATCH_DAYS } from "@/lib/savings-growth";
import { SetupChecklistCard } from "@/components/setup-checklist";
import { estimateCheck } from "@/lib/estimate-check";
import { SummaryCard } from "@/components/summary-card";
import { formatCentsIn } from "@/lib/money";
import { MonthNav } from "@/components/month-nav";
import { OverviewToggle } from "@/components/overview-toggle";
import { OccurrenceAmountForm } from "@/components/occurrence-amount-form";
import { PaidCheck, PaidCheckForm, StatusBadge } from "@/components/paid-toggle";
import { ReceiveIncomeForm } from "@/components/receive-income-form";
import { Card, Section } from "@/components/section";
import { isLocale } from "@/i18n/config";
import { format, getDictionary } from "@/i18n/dictionaries";
import { requireUserId } from "@/lib/auth-user";
import { occurrencePaymentStatus, occurrenceRowStatus } from "@/lib/cash-flow";
import { categoryLabel } from "@/lib/categories";
import { daysBetween, formatDayHeading, formatMonth, formatShortDate, groupByDay } from "@/lib/dates";
import { searchText } from "@/lib/entry-filter";
import { dateFromKey, dateKeyOf } from "@/lib/months";
import type { LedgerIncome, LedgerPaymentMethod, MonthSpendingEntry } from "@/lib/ledger";
import { paymentMethodLabel } from "@/lib/payment-methods";
import type { RecurringOccurrence } from "@/lib/recurring";
import type { ExpectedPayday } from "@/lib/recurring-income";
import { loadCardSettings, loadMonthView, loadPlannedDeposits, summaryCardFor } from "@/lib/month-view";
import { getActivePaymentMethods, getSetupChecklist } from "@/lib/queries";
import { monthFromSearchParam } from "@/lib/search-params";
import { currentMonthKey, todayKey } from "@/lib/today";
import { cn } from "@/lib/cn";

type Exchange = Awaited<ReturnType<typeof loadMonthView>>["lists"]["exchanges"][number];
type DayItem =
  | { kind: "purchase"; entry: MonthSpendingEntry; date: Date }
  | { kind: "income"; income: LedgerIncome; date: Date }
  | { kind: "exchange"; exchange: Exchange; date: Date };

export default async function MonthPage({ params, searchParams }: PageProps<"/[locale]/month">) {
  const { locale } = await params;
  if (!isLocale(locale)) return null;
  const userId = await requireUserId(locale);
  const query = await searchParams;
  const currentMonth = currentMonthKey();
  const month = monthFromSearchParam(query.m, currentMonth);
  // Opening a cell of the year view filters the month's entries and recurring payments to one item.
  const itemFilter = typeof query.item === "string" ? query.item : null;
  const messages = getDictionary(locale);
  const [view, methods, cardSettings, setupChecklist, plannedDeposits] = await Promise.all([
    loadMonthView(userId, month, currentMonth),
    getActivePaymentMethods(userId),
    loadCardSettings(userId, "month", currentMonth),
    // What's left to set up after the wizard, on the current month only.
    month === currentMonth ? getSetupChecklist(userId) : null,
    loadPlannedDeposits(userId, month, currentMonth),
  ]);

  // Listed in every currency; the summary card and By category are the main currency's.
  const { cards, statements, spending, lists: { entries, incomes: received, expectedIncomes, occurrences, statementsClosing, carriedStatements, carriedOccurrences, exchanges, expectedPaydays } } = view;
  // Income expected and not confirmed yet is listed on its day with what was received.
  const incomes = [...received, ...expectedIncomes].sort((a, b) => b.date.getTime() - a.date.getTime());
  const statementCards = new Map(cards.map((card) => [card.id, card]));
  // Active methods to move a month's bill to, plus its current one if since archived.
  // A bill moves only between methods in its own currency: amounts are never converted.
  const methodOptions = methods.map((method) => ({ id: method.id, label: paymentMethodLabel(method, messages.common.cash), color: method.color, isCard: method.kind === "CARD", currency: method.currency }));
  const methodOptionsFor = (current: LedgerPaymentMethod) => {
    const sameCurrency = methodOptions.filter((option) => option.currency === (current.currency ?? view.currency));
    return sameCurrency.some((option) => option.id === current.id)
      ? sameCurrency
      : [...sameCurrency, { id: current.id, label: paymentMethodLabel(current, messages.common.cash), color: current.color, isCard: current.kind === "CARD", currency: current.currency ?? view.currency }];
  };
  const toggleLabels = { paid: messages.common.paid, markPaid: messages.common.markPaid, markUnpaid: messages.common.markUnpaid };

  // Installments of purchases made in earlier months are listed apart from this month's days.
  const visibleEntries = itemFilter ? entries.filter((entry) => entry.purchase.item.id === itemFilter) : entries;
  const visibleOccurrences = itemFilter ? occurrences.filter((occurrence) => occurrence.recurring.item.id === itemFilter) : occurrences;
  const filteredItemName = visibleEntries[0]?.purchase.item.name ?? visibleOccurrences[0]?.recurring.item.name;
  const carriedInstallments = visibleEntries.filter((entry) => entry.installmentNumber > 1);
  const dayItems: DayItem[] = [
    ...visibleEntries.filter((entry) => entry.installmentNumber === 1).map((entry) => ({ kind: "purchase" as const, entry, date: entry.purchase.date })),
    ...(itemFilter ? [] : incomes).map((item) => ({ kind: "income" as const, income: item, date: item.date })),
    ...(itemFilter ? [] : exchanges).map((exchange) => ({ kind: "exchange" as const, exchange, date: exchange.date })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());
  const today = todayKey();
  // Several days in one line: "Oct 13 and Oct 15" / "13 oct y 15 oct".
  const listFormat = new Intl.ListFormat(locale, { type: "conjunction" });
  const summary = summaryCardFor("month", { view, today, ...cardSettings });
  // A new account's first weeks: its starting estimates beside what its records come to.
  const estimates = month === currentMonth ? estimateCheck({
    estimates: summary.context.estimates, purchases: view.purchases, today, historyStart: summary.context.historyFrom, incomePerDayCents: summary.context.pace.realCents,
  }) : null;
  const categoryName = (categoryId: string) => {
    const category = spending.byCategory.find((entry) => entry.category.id === categoryId)?.category;
    return category ? categoryLabel(category, messages.categories) : "–";
  };

  /**
   * A purchase's row. One still planned says so ("Planned · Dec 5", yellow once its day has passed) and, from its day
   * on, has a check to confirm it as spent.
   */
  const purchaseRow = (entry: MonthSpendingEntry) => {
    const { purchase } = entry;
    const day = dateKeyOf(purchase.date);
    const plannedOverdue = purchase.planned === true && day < today;
    const text = [
      categoryLabel(purchase.item.category, messages.categories),
      paymentMethodLabel(purchase.paymentMethod, messages.common.cash),
      purchase.installmentCount > 1 ? format(messages.month.installment, { number: entry.installmentNumber, count: purchase.installmentCount }) : null,
      purchase.note,
    ].filter(Boolean).join(" · ");
    const plannedTag = purchase.planned
      ? <span className={cn("font-medium", plannedOverdue ? "text-warning" : "text-sky-400")}>{plannedOverdue ? messages.month.plannedOverdue : format(messages.month.plannedOn, { date: formatShortDate(purchase.date, locale) })} · </span>
      : null;
    const confirmId = `confirm-purchase-${purchase.id}`;
    return (
      <EntryRow
        cents={entry.amountCents}
        color={purchase.paymentMethod.color}
        currency={purchase.paymentMethod.currency}
        details={<>{plannedTag}{text}</>}
        href={`/${locale}/edit/purchase/${purchase.id}`}
        key={purchase.id}
        muted={purchase.planned}
        title={purchase.item.name}
        trailing={(
          <>
            {purchase.planned && day <= today ? (
              <>
                <PaidCheckForm action={confirmPlannedPurchase} fields={{ locale, id: purchase.id }} id={confirmId} paid={false} />
                <PaidCheck formId={confirmId} labels={{ markPaid: messages.month.confirmSpent, markUnpaid: messages.month.confirmSpent }} paid={false} />
              </>
            ) : null}
            <DeleteButton action={deletePurchase} confirmMessage={messages.month.confirmDeletePurchase} id={purchase.id} label={messages.common.delete} locale={locale} />
          </>
        )}
      />
    );
  };

  /**
   * A recurring payment's month, dated by what happens that day: a cash bill is due (yellow 1–2 days before,
   * red on the day and after, until paid); a card bill is charged to the card, which its statement then pays.
   * The dot shows the payment method: green for cash, the card's color otherwise.
   */
  const occurrenceRow = (occurrence: RecurringOccurrence) => {
    const { recurring } = occurrence;
    const status = occurrencePaymentStatus(occurrence, statements);
    const rowStatus = occurrenceRowStatus(occurrence, statements, today);
    let dateLine: { text: string; tone?: string };
    if (recurring.paymentMethod.kind === "CARD") {
      const charged = dateKeyOf(occurrence.chargeDate) <= today;
      dateLine = { text: format(charged ? messages.month.charged : messages.month.charges, { date: formatShortDate(occurrence.chargeDate, locale) }) };
    } else {
      const daysUntilDue = daysBetween(today, dateKeyOf(occurrence.date));
      dateLine = {
        text: format(messages.cards.due, { date: formatShortDate(occurrence.date, locale) }),
        tone: status.paid ? undefined : daysUntilDue <= 0 ? "text-loss" : daysUntilDue < 3 ? "text-warning" : undefined,
      };
    }
    const subtitleParts: ReactNode[] = [
      <span className={cn(dateLine.tone && "font-medium", dateLine.tone)} key="date">{dateLine.text}</span>,
      occurrence.amountChanged ? messages.month.changedAmount : null,
    ].filter(Boolean);
    const subtitle = subtitleParts.map((part, index) => <Fragment key={index}>{index > 0 ? " · " : null}{part}</Fragment>);
    const amountForm = (mode: "change" | "confirm") => (
      <OccurrenceAmountForm
        amount={(occurrence.amountCents / 100).toFixed(2)}
        locale={locale}
        messages={messages}
        methods={methodOptionsFor(recurring.paymentMethod)}
        mode={mode}
        month={occurrence.month}
        paymentMethodId={recurring.paymentMethod.id}
        recurringPaymentId={recurring.id}
      />
    );
    const paidFormId = `paid-${recurring.id}-${occurrence.month}`;
    return (
      <li key={`${recurring.id}-${occurrence.month}`}>
        {/* Tapping opens the amount and method; an estimated variable bill confirms them there, which also pays it. */}
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-3 py-3 pl-4 pr-3">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: recurring.paymentMethod.color }} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{recurring.item.name}</p>
              <p className="truncate text-sm text-muted-foreground">{subtitle}</p>
            </div>
            {occurrence.estimated ? (
              // Paid by confirming it, so it shows its status instead of a paid check.
              <>
                <span className="font-mono tabular-nums">≈ {formatCentsIn(occurrence.amountCents, recurring.paymentMethod.currency ?? view.currency, view.currency)}</span>
                <StatusBadge labels={messages.common} status={rowStatus} />
              </>
            ) : (
              <>
                <Money cents={occurrence.amountCents} currency={recurring.paymentMethod.currency} />
                {recurring.paymentMethod.kind === "CASH" ? (
                  <PaidCheck formId={paidFormId} labels={toggleLabels} paid={status.paid} />
                ) : (
                  <StatusBadge labels={messages.common} status={rowStatus} />
                )}
              </>
            )}
          </summary>
          {amountForm(occurrence.estimated ? "confirm" : "change")}
        </details>
        {!occurrence.estimated && recurring.paymentMethod.kind === "CASH" ? (
          <PaidCheckForm action={setOccurrencePaid} fields={{ locale, recurringPaymentId: recurring.id, month: occurrence.month }} id={paidFormId} paid={status.paid} />
        ) : null}
      </li>
    );
  };

  /**
   * A recurring income's payday: received (with what arrived), or expected (yellow once the day has passed). In the
   * current month an expected one opens to record what arrived; later months only list them.
   */
  const paydayRow = ({ recurring, date, received }: ExpectedPayday) => {
    const key = `${recurring.id}-${date}`;
    const dot = <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-gain" />;
    if (received) {
      return (
        <li className="flex items-center gap-3 py-3 pl-4 pr-3" key={key}>
          {dot}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{recurring.source.name}</p>
            <p className="truncate text-sm text-muted-foreground">{format(messages.month.receivedOn, { date: formatShortDate(received.date, locale) })}</p>
          </div>
          <Money cents={received.amountCents} currency={recurring.currency} />
          <span className="rounded-full bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary">{messages.month.received}</span>
        </li>
      );
    }
    const header = (
      <>
        {dot}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{recurring.source.name}</p>
          <p className={cn("truncate text-sm text-muted-foreground", date < today && "font-medium text-warning")}>
            {format(messages.month.expectedOn, { date: formatShortDate(dateFromKey(date), locale) })}
          </p>
        </div>
        <Money cents={recurring.amountCents} className="text-muted-foreground" currency={recurring.currency} />
      </>
    );
    if (month !== currentMonth) return <li className="flex items-center gap-3 py-3 pl-4 pr-3" key={key}>{header}</li>;
    return (
      <li key={key}>
        <details>
          <summary className="flex cursor-pointer list-none items-center gap-3 py-3 pl-4 pr-3">{header}</summary>
          <ReceiveIncomeForm amount={(recurring.amountCents / 100).toFixed(2)} locale={locale} messages={messages} payday={date} recurringIncomeId={recurring.id} />
        </details>
      </li>
    );
  };

  /** Each entry with what the search finds it by and what it adds to the filtered totals. */
  const purchaseItem = (entry: MonthSpendingEntry): EntryItem => {
    const { purchase } = entry;
    return {
      key: purchase.id,
      row: purchaseRow(entry),
      kind: "purchase",
      text: searchText(purchase.item.name, categoryLabel(purchase.item.category, messages.categories), paymentMethodLabel(purchase.paymentMethod, messages.common.cash), purchase.note),
      categoryId: purchase.item.category.id,
      cents: entry.amountCents,
      currency: purchase.paymentMethod.currency ?? view.currency,
    };
  };
  /**
   * An income's row. One still expected says so ("Expected · Nov 3", yellow once its day has passed) and, from its day
   * on, has a check to confirm it arrived; it adds nothing to what the filter counts as received.
   */
  const incomeItem = (income: LedgerIncome): EntryItem => {
    const day = dateKeyOf(income.date);
    const late = income.expected === true && day < today;
    const expectedTag = income.expected
      ? <span className={cn("font-medium", late ? "text-warning" : "text-sky-400")}>{late ? messages.month.expectedOverdue : format(messages.month.expectedOn, { date: formatShortDate(income.date, locale) })} · </span>
      : null;
    const confirmId = `confirm-income-${income.id}`;
    return {
      key: income.id,
      row: (
        <EntryRow
          cents={income.amountCents}
          currency={income.currency}
          color="var(--color-gain)"
          details={<>{expectedTag}{[messages.month.income, income.note].filter(Boolean).join(" · ")}</>}
          href={`/${locale}/edit/income/${income.id}`}
          key={income.id}
          muted={income.expected}
          signed={!income.expected}
          title={income.source.name}
          trailing={(
            <>
              {income.expected && day <= today ? (
                <>
                  <PaidCheckForm action={confirmExpectedIncome} fields={{ locale, id: income.id }} id={confirmId} paid={false} />
                  <PaidCheck formId={confirmId} labels={{ markPaid: messages.month.confirmReceived, markUnpaid: messages.month.confirmReceived }} paid={false} />
                </>
              ) : null}
              <DeleteButton action={deleteIncome} confirmMessage={messages.month.confirmDeleteIncome} id={income.id} label={messages.common.delete} locale={locale} />
            </>
          )}
        />
      ),
      kind: "income",
      text: searchText(income.source.name, messages.month.income, income.note),
      categoryId: null,
      cents: income.expected ? 0 : income.amountCents,
      currency: income.currency ?? view.currency,
    };
  };
  const exchangeItem = (exchange: Exchange): EntryItem => ({
    key: exchange.id,
    row: (
      <EntryRow
        cents={exchange.toCents}
        color="var(--color-muted-foreground)"
        currency={exchange.toCurrency}
        details={[
          `${formatCentsIn(exchange.fromCents, exchange.fromCurrency, view.currency)} → ${formatCentsIn(exchange.toCents, exchange.toCurrency, view.currency)}`,
          exchange.note,
        ].filter(Boolean).join(" · ")}
        key={exchange.id}
        title={messages.add.exchangeTitle}
        trailing={<DeleteButton action={deleteExchange} confirmMessage={messages.month.confirmDeleteExchange} id={exchange.id} label={messages.common.delete} locale={locale} />}
      />
    ),
    kind: "exchange",
    text: searchText(messages.add.exchangeTitle, exchange.fromCurrency, exchange.toCurrency, exchange.note),
    categoryId: null,
    cents: exchange.toCents,
    currency: exchange.toCurrency,
  });

  // A month narrowed to one item (from a year view cell) shows only that item: its total, recurring bill, and entries.
  const itemTotalCents = [
    ...visibleEntries.filter((entry) => (entry.purchase.paymentMethod.currency ?? view.currency) === view.currency).map((entry) => entry.amountCents),
    ...visibleOccurrences.filter((occurrence) => (occurrence.recurring.paymentMethod.currency ?? view.currency) === view.currency).map((occurrence) => occurrence.amountCents),
  ].reduce((sum, cents) => sum + cents, 0);

  const recurringSection = (
    <Section action={<Link className="text-sm font-medium text-primary" href={`/${locale}/settings/recurring-payments`}>{messages.common.manage}</Link>} title={messages.month.recurring}>
      {visibleOccurrences.length === 0 ? (
        <Card className="px-4 py-6 text-center">
          <p className="text-muted-foreground">{messages.month.recurringEmpty}</p>
          <Link className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary" href={`/${locale}/settings/recurring-payments`}>{messages.month.addRecurring}</Link>
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {visibleOccurrences.map((occurrence) => occurrenceRow(occurrence))}
          </ul>
        </Card>
      )}
    </Section>
  );

  // Everything about the month as a whole, which steps aside while searching its entries.
  const monthSections = (
    <>
      <SummaryCard context={summary.context} customizeHref={`/${locale}/settings/cards/month`} layout={summary.layout} locale={locale} messages={messages} />

      {carriedStatements.length > 0 || carriedOccurrences.length > 0 ? (
        <Section title={messages.month.carriedTitle}>
          <Card className="border-loss/40">
            <ul className="divide-y divide-border">
              {carriedOccurrences.map((occurrence) => occurrenceRow(occurrence))}
              {carriedStatements.map((statement) => (
                <StatementRow card={statementCards.get(statement.paymentMethodId)} key={`${statement.paymentMethodId}-${statement.month}`} locale={locale} messages={messages} statement={statement} today={today} />
              ))}
            </ul>
          </Card>
        </Section>
      ) : null}

      {recurringSection}

      {/* Paydays matter only while the month is still to come; what was received is listed in the entries too. */}
      {month >= currentMonth && expectedPaydays.length > 0 ? (
        <Section action={<Link className="text-sm font-medium text-primary" href={`/${locale}/settings/recurring-income`}>{messages.common.manage}</Link>} title={messages.month.expectedTitle}>
          <Card>
            <ul className="divide-y divide-border">{expectedPaydays.map(paydayRow)}</ul>
          </Card>
        </Section>
      ) : null}

      {/* Planned moves into savings, each made with one tap; like paydays, only from the current month on. */}
      {plannedDeposits.length > 0 ? (
        <Section action={<Link className="text-sm font-medium text-primary" href={`/${locale}/savings`}>{messages.common.manage}</Link>} title={messages.month.savingsTitle}>
          <Card>
            <ul className="divide-y divide-border">
              {plannedDeposits.map((deposit) => (
                <PlannedDepositRow
                  confirmable={deposit.date <= addDays(today, DEPOSIT_MATCH_DAYS.before)}
                  currency={deposit.currency}
                  date={deposit.date}
                  dateLabel={formatShortDate(dateFromKey(deposit.date), locale)}
                  fundId={deposit.fundId}
                  fundName={deposit.fundName || messages.savings.defaultAccount}
                  key={`${deposit.fundId}-${deposit.date}`}
                  locale={locale}
                  made={deposit.made ? {
                    dateLabel: listFormat.format(deposit.made.dates.map((date) => formatShortDate(dateFromKey(date), locale))),
                    amountCents: deposit.made.amountCents,
                    complete: deposit.made.complete,
                  } : null}
                  messages={messages}
                  overdue={deposit.date < today}
                  plannedCents={deposit.plannedCents}
                />
              ))}
            </ul>
          </Card>
        </Section>
      ) : null}

      {statementsClosing.length > 0 ? (
        <Section action={<Link className="text-sm font-medium text-primary" href={`/${locale}/cards`}>{messages.month.allCards}</Link>} title={messages.month.statements}>
          <Card>
            <ul className="divide-y divide-border">
              {statementsClosing.map((statement) => (
                <StatementRow card={statementCards.get(statement.paymentMethodId)} key={`${statement.paymentMethodId}-${statement.month}`} locale={locale} messages={messages} statement={statement} today={today} />
              ))}
            </ul>
          </Card>
        </Section>
      ) : null}
    </>
  );

  return (
    <div className="space-y-7">
      <MonthNav
        labels={messages.common}
        locale={locale}
        month={month}
        path={`/${locale}/month`}
        title={<OverviewToggle labels={messages.nav} locale={locale} month={month} title={formatMonth(month, locale)} view="month" />}
      />

      {setupChecklist && !itemFilter ? <SetupChecklistCard checklist={setupChecklist} labels={messages.setup} locale={locale} /> : null}
      {estimates && !itemFilter ? <EstimateCheckCard categoryLabel={categoryName} check={estimates} currency={view.currency} labels={messages.estimates} /> : null}

      {itemFilter ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <span className="min-w-0 font-medium">
            {filteredItemName ? format(messages.month.itemTotal, { item: filteredItemName, amount: formatCentsIn(itemTotalCents, view.currency, view.currency) }) : messages.month.empty}
          </span>
          <Link className="shrink-0 font-semibold text-primary" href={`/${locale}/month?m=${month}`}>{messages.year.clearFilter}</Link>
        </div>
      ) : null}

      {itemFilter && visibleOccurrences.length > 0 ? recurringSection : null}

      <MonthEntries
        filters={!itemFilter}
        monthSections={itemFilter ? null : monthSections}
        categories={spending.byCategory.map(({ category, totalCents }) => ({ id: category.id, label: categoryLabel(category, messages.categories), totalCents }))}
        days={groupByDay(dayItems, (item) => item.date).map((day) => ({
          key: day.date.toISOString(),
          heading: formatDayHeading(day.date, today, locale, messages.common),
          items: day.items.map((item) => (item.kind === "purchase" ? purchaseItem(item.entry) : item.kind === "income" ? incomeItem(item.income) : exchangeItem(item.exchange))),
        }))}
        empty={(
          <Card className="px-4 py-8 text-center">
            <p className="text-muted-foreground">{messages.month.empty}</p>
            <Link className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 font-semibold text-primary-foreground" href={`/${locale}/add`}>
              {messages.month.addFirst}
            </Link>
          </Card>
        )}
        installments={carriedInstallments.map(purchaseItem)}
        labels={{
          byCategory: messages.month.byCategory,
          entries: messages.month.entries,
          installments: messages.add.installments,
          search: messages.month.search,
          clear: messages.month.clearSearch,
          results: messages.month.results,
          resultsOne: messages.month.resultsOne,
          spent: messages.month.spent,
          received: messages.month.received,
          noMatches: messages.month.noMatches,
        }}
        mainCurrency={view.currency}
      />
    </div>
  );
}
