CREATE TABLE "wallet_funding_evidence" (
  "chain_id" INTEGER NOT NULL,
  "wallet" VARCHAR(42) NOT NULL,
  "funder" VARCHAR(42),
  "kind" VARCHAR(20),
  "token" VARCHAR(42),
  "transaction_hash" VARCHAR(66),
  "block_number" BIGINT,
  "funded_at" TIMESTAMP(3),
  "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "wallet_funding_evidence_pkey" PRIMARY KEY ("chain_id", "wallet")
);

CREATE INDEX "wallet_funding_evidence_chain_id_funder_funded_at_idx"
ON "wallet_funding_evidence"("chain_id", "funder", "funded_at");
