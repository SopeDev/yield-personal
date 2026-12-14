import "server-only";

import { db } from "@/db/client";
import { seal } from "@/db/encryption";
import { BUILT_IN_CATEGORY_KINDS, type BuiltInCategoryKey } from "@/lib/categories";
import { CASH_COLOR, DEFAULT_CASH_NAME } from "@/lib/payment-methods";

const ACCOUNT_CATEGORY_KEYS: BuiltInCategoryKey[] = ["fixed", "extras"];

/**
 * Every user starts with a Cash payment method, the categories every account needs (fixed bills and one-off extras),
 * a savings account, and the emergency goal. The everyday categories come from the setup wizard, which knows what the person spends on.
 */
export async function createUserDefaults(userId: string) {
  await db.$transaction([
    db.paymentMethod.create({ data: { userId, kind: "CASH", ...seal("PaymentMethod", { name: DEFAULT_CASH_NAME }), color: CASH_COLOR } }),
    db.category.createMany({
      data: ACCOUNT_CATEGORY_KEYS.map((key, sortOrder) => ({ userId, key, sortOrder, kind: BUILT_IN_CATEGORY_KINDS[key] })),
      skipDuplicates: true,
    }),
    // A first savings account (shown as "Savings" until named) and the emergency goal.
    db.savingsFund.create({ data: { userId, kind: "EMERGENCY" } }),
    db.savingsGoal.create({ data: { userId, kind: "EMERGENCY" } }),
  ]);
}
