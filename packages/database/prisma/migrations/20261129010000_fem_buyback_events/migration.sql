CREATE TABLE "fem_buyback_events" (
  "chain_id" INTEGER NOT NULL,
  "transaction_hash" VARCHAR(66) NOT NULL,
  "log_index" INTEGER NOT NULL,
  "event_type" VARCHAR(24) NOT NULL,
  "token" VARCHAR(42),
  "amount" DECIMAL(78,0),
  "treasury_amount" DECIMAL(78,0),
  "fem_out" DECIMAL(78,0),
  "executor" VARCHAR(42),
  "tip" DECIMAL(78,0),
  "total_burned" DECIMAL(78,0),
  "block_number" BIGINT NOT NULL,
  "timestamp" TIMESTAMP(3) NOT NULL,
  "canonical" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "fem_buyback_events_pkey" PRIMARY KEY ("chain_id", "transaction_hash", "log_index")
);

CREATE INDEX "fem_buyback_events_chain_id_event_type_timestamp_canonical_idx"
  ON "fem_buyback_events"("chain_id", "event_type", "timestamp", "canonical");
CREATE INDEX "fem_buyback_events_chain_id_token_block_number_canonical_idx"
  ON "fem_buyback_events"("chain_id", "token", "block_number", "canonical");
