-- Savings goals split from savings accounts: a goal measures every account together instead of belonging to one.
CREATE TYPE "savings_goal_kind" AS ENUM ('EMERGENCY', 'TARGET');

CREATE TABLE "savings_goals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "kind" "savings_goal_kind" NOT NULL,
    "name_enc" TEXT,
    "target_enc" TEXT,
    "cover_months" INTEGER NOT NULL DEFAULT 3,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "savings_goals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "savings_goals_user_id_idx" ON "savings_goals"("user_id");

ALTER TABLE "savings_goals" ADD CONSTRAINT "savings_goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every emergency fund's goal (its months) becomes the user's emergency goal; its account stays as it is.
INSERT INTO "savings_goals" ("user_id", "kind", "cover_months", "created_at")
SELECT "user_id", 'EMERGENCY', "cover_months", "created_at" FROM "savings_funds" WHERE "kind" = 'EMERGENCY';

-- Every account's target becomes a goal with its name and target, copied encrypted as they are (same contexts).
INSERT INTO "savings_goals" ("user_id", "kind", "name_enc", "target_enc", "created_at")
SELECT "user_id", 'TARGET', "name_enc", "target_enc", "created_at" FROM "savings_funds"
WHERE "kind" = 'GOAL' AND "archived_at" IS NULL AND "target_enc" IS NOT NULL;

UPDATE "savings_funds" SET "target_enc" = NULL WHERE "target_enc" IS NOT NULL;
