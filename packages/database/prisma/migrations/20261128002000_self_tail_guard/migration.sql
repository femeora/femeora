ALTER TABLE "tails"
ADD COLUMN "self_tail" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "self_tail_reason" VARCHAR(40);

CREATE INDEX "tails_callout_id_self_tail_idx"
ON "tails"("callout_id", "self_tail");
