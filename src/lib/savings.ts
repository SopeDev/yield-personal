import { monthKeyOf, type MonthKey } from "./months";

/** `currency` is its fund's. */
export type SavingsMovementRecord = { id: string; fundId: string; date: Date; amountCents: number; note: string | null; currency?: string };

export function fundBalance(movements: SavingsMovementRecord[], fundId: string) {
  return movements.filter((movement) => movement.fundId === fundId).reduce((sum, movement) => sum + movement.amountCents, 0);
}

/** Money moved into savings during a month (withdrawals subtract). It leaves spending money but is not spending. */
export function netSavingsInMonth(movements: SavingsMovementRecord[], month: MonthKey) {
  return movements.filter((movement) => monthKeyOf(movement.date) === month).reduce((sum, movement) => sum + movement.amountCents, 0);
}

/**
 * The spreadsheet's savings goal: an emergency fund covering `coverMonths` of average spending, plus the
 * installments still owed on cards ("MSI").
 */
export function emergencyFundGoal({ averageMonthlyCents, coverMonths, installmentsOwedCents, balanceCents }: {
  averageMonthlyCents: number;
  coverMonths: number;
  installmentsOwedCents: number;
  balanceCents: number;
}) {
  const emergencyCents = averageMonthlyCents * coverMonths;
  const goalCents = emergencyCents + installmentsOwedCents;
  return { emergencyCents, goalCents, pendingCents: Math.max(0, goalCents - balanceCents) };
}

/**
 * Goals measure all savings together, filled in order: the first takes what's saved up to its amount, the next what's
 * left, and so on, so 30,000 spread over several accounts counts once, toward one goal at a time.
 */
export function fillGoals<G extends { goalCents: number }>(totalCents: number, goals: G[]) {
  let left = Math.max(0, totalCents);
  return goals.map((goal) => {
    const savedCents = Math.min(left, Math.max(0, goal.goalCents));
    left -= savedCents;
    return { ...goal, savedCents, pendingCents: Math.max(0, goal.goalCents - savedCents) };
  });
}
