-- Leaderboard statistics become per-chain. Existing rows were produced by the Robinhood Chain
-- indexer (chain 4663), which is the default for the new column.
ALTER TABLE "user_stats" ADD COLUMN "chain_id" INTEGER NOT NULL DEFAULT 4663;
ALTER TABLE "user_stats" DROP CONSTRAINT "user_stats_pkey";
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_pkey" PRIMARY KEY ("user_id", "window", "chain_id");
