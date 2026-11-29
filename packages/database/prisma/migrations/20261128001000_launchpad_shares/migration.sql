CREATE TABLE "launchpad_revenue_vaults" (
    "chain_id" INTEGER NOT NULL,
    "launchpad_id" BIGINT NOT NULL,
    "address" VARCHAR(42) NOT NULL,
    "owner" VARCHAR(42) NOT NULL,
    "quote_token" VARCHAR(42) NOT NULL,
    "previous_fee_recipient" VARCHAR(42) NOT NULL,
    "total_shares" DECIMAL(78,0) NOT NULL,
    "minimum_owner_shares" DECIMAL(78,0) NOT NULL,
    "sale_shares_remaining" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "sale_price_per_share" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "sale_deadline" TIMESTAMP(3),
    "owner_locked_until" TIMESTAMP(3),
    "total_revenue_received" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "total_revenue_claimed" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "outside_holders" BOOLEAN NOT NULL DEFAULT false,
    "transaction_hash" VARCHAR(66) NOT NULL,
    "log_index" INTEGER NOT NULL,
    "block_number" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "canonical" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "launchpad_revenue_vaults_pkey" PRIMARY KEY ("chain_id", "launchpad_id")
);

CREATE UNIQUE INDEX "launchpad_revenue_vaults_chain_id_address_key"
ON "launchpad_revenue_vaults"("chain_id", "address");
CREATE INDEX "launchpad_revenue_vaults_chain_id_owner_canonical_idx"
ON "launchpad_revenue_vaults"("chain_id", "owner", "canonical");

ALTER TABLE "launchpad_revenue_vaults"
ADD CONSTRAINT "launchpad_revenue_vaults_chain_id_launchpad_id_fkey"
FOREIGN KEY ("chain_id", "launchpad_id") REFERENCES "launchpads"("chain_id", "launchpad_id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "launchpad_share_balances" (
    "chain_id" INTEGER NOT NULL,
    "vault_address" VARCHAR(42) NOT NULL,
    "account" VARCHAR(42) NOT NULL,
    "balance" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "block_number" BIGINT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "launchpad_share_balances_pkey" PRIMARY KEY ("chain_id", "vault_address", "account")
);

CREATE INDEX "launchpad_share_balances_chain_id_account_balance_idx"
ON "launchpad_share_balances"("chain_id", "account", "balance");

ALTER TABLE "launchpad_share_balances"
ADD CONSTRAINT "launchpad_share_balances_chain_id_vault_address_fkey"
FOREIGN KEY ("chain_id", "vault_address") REFERENCES "launchpad_revenue_vaults"("chain_id", "address")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "launchpad_share_events" (
    "chain_id" INTEGER NOT NULL,
    "transaction_hash" VARCHAR(66) NOT NULL,
    "log_index" INTEGER NOT NULL,
    "vault_address" VARCHAR(42) NOT NULL,
    "event_type" VARCHAR(24) NOT NULL,
    "actor" VARCHAR(42),
    "from" VARCHAR(42),
    "to" VARCHAR(42),
    "token" VARCHAR(42),
    "shares" DECIMAL(78,0),
    "quote_amount" DECIMAL(78,0),
    "revenue_per_share" DECIMAL(78,0),
    "deadline" TIMESTAMP(3),
    "block_number" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "canonical" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "launchpad_share_events_pkey" PRIMARY KEY ("chain_id", "transaction_hash", "log_index")
);

CREATE INDEX "launchpad_share_events_chain_id_vault_address_block_number_canonical_idx"
ON "launchpad_share_events"("chain_id", "vault_address", "block_number", "canonical");
CREATE INDEX "launchpad_share_events_chain_id_actor_timestamp_idx"
ON "launchpad_share_events"("chain_id", "actor", "timestamp");

ALTER TABLE "launchpad_share_events"
ADD CONSTRAINT "launchpad_share_events_chain_id_vault_address_fkey"
FOREIGN KEY ("chain_id", "vault_address") REFERENCES "launchpad_revenue_vaults"("chain_id", "address")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "launchpad_revenue_vaults" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "launchpad_share_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "launchpad_share_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "launchpad_revenue_vaults" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "launchpad_share_balances" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "launchpad_share_events" FROM PUBLIC, anon, authenticated;
