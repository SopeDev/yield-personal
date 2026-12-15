import Link from "next/link";
import { ForecastChart, type ForecastChartDay } from "@/components/forecast-chart";
import { Money } from "@/components/money";
import { Card, Section } from "@/components/section";
import { isLocale, type Locale } from "@/i18n/config";
import { format, getDictionary } from "@/i18n/dictionaries";
import { requireUserId } from "@/lib/auth-user";
import { cn } from "@/lib/cn";
import { formatShortDate } from "@/lib/dates";
import { FORECAST_RANGES, FORECAST_SURE_DAYS, FORECAST_WINDOW_DAYS, monthOfKey } from "@/lib/forecast";
import { currencySymbol, formatCents, formatWholeUnits } from "@/lib/money";
import { dateFromKey, daysInMonth } from "@/lib/months";
import { loadForecast } from "@/lib/month-view";
import { todayKey } from "@/lib/today";

const shortDate = (dateKey: string, locale: Locale) => formatShortDate(dateFromKey(dateKey), locale);
/** "Nov 1", or "Nov 1, 2027" for a day in another year than today's. */
const chartDate = (dateKey: string, today: string, locale: Locale) => dateKey.slice(0, 4) === today.slice(0, 4) ? shortDate(dateKey, locale)
  : new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(dateFromKey(dateKey));

/**
 * Cash on hand over the next two years, day by day, three months to two years in view: where it's headed from today's
 * cash at the recent pace of income and spending, with bills, card statements and recurring income on their dates,
 * where it stands in 30 days, and what's coming up in the first three months.
 */
export default async function ForecastPage({ params }: PageProps<"/[locale]/forecast">) {
  const { locale } = await params;
  if (!isLocale(locale)) return null;
  const userId = await requireUserId(locale);
  const messages = getDictionary(locale);
  const m = messages.forecast;
  const today = todayKey();
  const forecast = await loadForecast(userId, today);

  if (!forecast) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-2xl font-semibold">{m.title}</h1>
        <Card className="space-y-3 px-4 py-5">
          <p className="text-muted-foreground">{m.needsCash}</p>
          <Link className="font-medium text-primary" href={`/${locale}/settings/money`}>{m.countCash}</Link>
        </Card>
      </div>
    );
  }

  const { days, currency } = forecast;
  const inMonth = days[FORECAST_SURE_DAYS];
  // A move into savings is named by its fund (the emergency fund in the interface's language).
  const eventLabel = (event: (typeof days)[number]["events"][number]) =>
    event.kind === "savings" ? format(m.toSavings, { fund: event.label || messages.savings.defaultAccount })
      : event.kind === "planned" ? format(m.plannedEvent, { item: event.label }) : event.label;
  const chartDays: ForecastChartDay[] = days.map((day, index) => {
    const savings = forecast.savings?.[index];
    return {
      label: day.date === today ? `${messages.common.today} · ${shortDate(day.date, locale)}` : chartDate(day.date, today, locale),
      cents: day.cents,
      spendingCents: day.spendingCents,
      savings: savings ? { totalCents: day.cents + savings.savingsCents, savingsCents: savings.savingsCents, interestCents: savings.interestCents } : null,
      events: day.events.map((event) => ({ label: eventLabel(event), cents: event.cents, estimated: event.estimated, overdue: event.overdue, savings: event.kind === "savings" })),
    };
  });
  const monthName = (dateKey: string) => new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(dateFromKey(dateKey)).replace(".", "");
  // Month starts under the chart; each January by its year.
  const ticks = days.flatMap((day, index) => (day.date.endsWith("-01") ? [{ index, month: Number(day.date.slice(5, 7)), label: day.date.endsWith("-01-01") ? day.date.slice(0, 4) : monthName(day.date) }] : []));
  // The first three months, as the chart opens on them: the cash left at the end of each, and what's coming up.
  const windowDays = days.slice(0, FORECAST_WINDOW_DAYS + 1);
  const monthEnds = windowDays.filter((day) => Number(day.date.slice(8)) === daysInMonth(monthOfKey(day.date))).slice(0, 3);
  const upcoming = windowDays.filter((day) => day.events.length > 0);

  return (
    <div className="space-y-8">
      <h1 className="font-display text-2xl font-semibold">{m.title}</h1>

      <Card className="divide-y divide-border">
        <div className="grid grid-cols-2 divide-x divide-border">
          <div className="px-4 py-4">
            <p className="text-xs text-muted-foreground">{m.cashNow}</p>
            <Money cents={forecast.startCents} className={cn("text-lg font-semibold", forecast.startCents < 0 ? "text-loss" : "text-gain")} whole />
          </div>
          <div className="px-4 py-4">
            <p className="text-xs text-muted-foreground">{format(m.inDays, { days: FORECAST_SURE_DAYS })}</p>
            <Money cents={inMonth.cents} className={cn("text-lg font-semibold", inMonth.cents < 0 ? "text-loss" : "text-gain")} whole />
            <p className="text-xs text-muted-foreground">{shortDate(inMonth.date, locale)}</p>
          </div>
        </div>
        <div className="px-4 pb-3 pt-4">
          <ForecastChart
            days={chartDays}
            labels={{ title: m.title, estimated: m.estimated, overdue: m.overdue, forecast: m.line, spending: m.spending, noEvents: m.noEvents, savings: m.savings, withSavings: m.withSavings, range: m.range }}
            ranges={FORECAST_RANGES.map((range) => ({ days: range.days, label: m[range.key] }))}
            sureDays={FORECAST_SURE_DAYS}
            ticks={ticks}
          />
        </div>
        {monthEnds.length > 0 ? (
          <dl className={cn("grid divide-x divide-border text-center", monthEnds.length === 3 ? "grid-cols-3" : monthEnds.length === 2 ? "grid-cols-2" : "grid-cols-1")}>
            {monthEnds.map((day) => (
              <div className="px-2 py-3" key={day.date}>
                <dt className="text-xs text-muted-foreground">{format(m.endOf, { month: monthName(day.date) })}</dt>
                <dd>
                  <Money cents={day.cents} className={cn("text-sm font-medium", day.cents < 0 ? "text-loss" : "text-foreground")} whole />
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </Card>

      <Section title={m.upcoming}>
        <Card>
          {upcoming.length === 0 ? <p className="px-4 py-4 text-muted-foreground">{m.nothingUpcoming}</p> : (
            <ul className="divide-y divide-border">
              {upcoming.map((day) => (
                <li className="px-4 py-3" key={day.date}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-sm font-medium">{day.date === today ? messages.common.today : shortDate(day.date, locale)}</p>
                    <p className="text-xs text-muted-foreground">
                      {m.leaves} <Money cents={day.cents} className={cn("text-sm font-medium", day.cents < 0 ? "text-loss" : "text-foreground")} whole />
                    </p>
                  </div>
                  <ul className="mt-1 space-y-0.5">
                    {day.events.map((event, index) => (
                      <li className="flex justify-between gap-3 text-sm" key={`${event.label}-${index}`}>
                        <span className="truncate text-muted-foreground">
                          {eventLabel(event)}
                          {event.overdue ? <span className="ml-1 text-xs text-warning">· {m.overdue}</span> : event.estimated ? <span className="ml-1 text-xs text-subtle">· {m.estimated}</span> : null}
                        </span>
                        <Money cents={event.cents} className={event.kind === "savings" ? "text-sky-400" : event.cents < 0 ? undefined : "text-gain"} signed whole />
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Section>

      <Section title={m.howTitle}>
        <Card className="space-y-2 px-4 py-4 text-sm text-muted-foreground">
          <p>{m.subtitle}</p>
          <p>{format(m.how, {
            pace: formatWholeUnits(forecast.paceDailyCents, currency),
            spending: formatWholeUnits(forecast.cashDailyCents, currency),
            days: forecast.historyDays,
          })}</p>
          <p>{m.howCards}</p>
          <p>{m.spendingNote}</p>
          {forecast.savings ? <p>{m.howSavings}</p> : null}
          {forecast.converted.length > 0 ? (
            <p>{format(m.howConverted, {
              rates: forecast.converted.map((conversion) => `${currencySymbol(conversion.currency, true)}1 = ${formatCents(Math.round(conversion.rate * 100), currency)}${
                conversion.own ? ` (${format(m.ownRate, { date: shortDate(conversion.date, locale) })})` : ""}`).join(" · "),
            })}</p>
          ) : null}
          <p>{format(m.howFaded, { days: FORECAST_SURE_DAYS })}</p>
        </Card>
      </Section>
    </div>
  );
}
