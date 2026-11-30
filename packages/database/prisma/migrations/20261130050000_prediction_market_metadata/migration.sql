CREATE TABLE "prediction_market_metadata" (
    "chain_id" INTEGER NOT NULL,
    "metadata_hash" CHAR(66) NOT NULL,
    "creator_wallet" VARCHAR(42) NOT NULL,
    "question" VARCHAR(280) NOT NULL,
    "symbol" VARCHAR(24) NOT NULL,
    "resolution_source" TEXT NOT NULL,
    "logo_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prediction_market_metadata_pkey" PRIMARY KEY ("chain_id", "metadata_hash")
);

CREATE INDEX "prediction_market_metadata_creator_wallet_idx"
ON "prediction_market_metadata"("creator_wallet");
