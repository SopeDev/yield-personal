-- A savings fund's rate can stop at a balance (encrypted cap), with a lower rate on the rest.
ALTER TABLE "savings_funds" ADD COLUMN "interest_cap_enc" TEXT,
ADD COLUMN "interest_above_bps" INTEGER;
