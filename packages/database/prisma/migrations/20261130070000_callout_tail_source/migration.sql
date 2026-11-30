ALTER TABLE "callout_intents"
  ADD COLUMN "source" VARCHAR(20) NOT NULL DEFAULT 'web',
  ADD COLUMN "tg_chat_id" BIGINT;

ALTER TABLE "callouts"
  ADD COLUMN "source" VARCHAR(20) NOT NULL DEFAULT 'web',
  ADD COLUMN "tg_chat_id" BIGINT;

ALTER TABLE "tails"
  ADD COLUMN "source" VARCHAR(20) NOT NULL DEFAULT 'web',
  ADD COLUMN "tg_chat_id" BIGINT;

ALTER TABLE "callout_intents" ADD CONSTRAINT "callout_intents_source_check" CHECK ("source" IN ('web', 'telegram'));
ALTER TABLE "callouts" ADD CONSTRAINT "callouts_source_check" CHECK ("source" IN ('web', 'telegram'));
ALTER TABLE "tails" ADD CONSTRAINT "tails_source_check" CHECK ("source" IN ('web', 'telegram'));

CREATE INDEX "callouts_source_idx" ON "callouts"("source");
CREATE INDEX "tails_source_tg_chat_id_idx" ON "tails"("source", "tg_chat_id");
