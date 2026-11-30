CREATE TABLE "prediction_callouts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "market_id" BIGINT NOT NULL,
  "position_id" BIGINT NOT NULL,
  "pool" VARCHAR(42) NOT NULL,
  "caption" VARCHAR(280),
  "lower_bin" INTEGER NOT NULL,
  "upper_bin" INTEGER NOT NULL,
  "side" VARCHAR(16) NOT NULL,
  "show_size" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "prediction_callouts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "prediction_callouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "prediction_callouts_chain_id_position_id_key" ON "prediction_callouts"("chain_id","position_id");
CREATE INDEX "prediction_callouts_market_id_created_at_idx" ON "prediction_callouts"("market_id","created_at");
CREATE INDEX "prediction_callouts_created_at_idx" ON "prediction_callouts"("created_at");

CREATE TABLE "prediction_tails" (
  "chain_id" INTEGER NOT NULL,
  "position_id" BIGINT NOT NULL,
  "callout_id" UUID NOT NULL,
  "tailer_user_id" UUID,
  "tailer_wallet" VARCHAR(42) NOT NULL,
  "source_position_id" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "prediction_tails_pkey" PRIMARY KEY ("chain_id","position_id"),
  CONSTRAINT "prediction_tails_callout_id_fkey" FOREIGN KEY ("callout_id") REFERENCES "prediction_callouts"("id") ON DELETE CASCADE,
  CONSTRAINT "prediction_tails_tailer_user_id_fkey" FOREIGN KEY ("tailer_user_id") REFERENCES "users"("id") ON DELETE SET NULL
);
CREATE INDEX "prediction_tails_callout_id_idx" ON "prediction_tails"("callout_id");
