ALTER TABLE "users" ALTER COLUMN "x_id" DROP NOT NULL;

CREATE TABLE "telegram_accounts" (
  "tg_user_id" BIGINT NOT NULL,
  "user_id" UUID NOT NULL,
  "username" VARCHAR(64),
  "first_name" VARCHAR(128) NOT NULL,
  "last_name" VARCHAR(128),
  "language" VARCHAR(16),
  "default_wallet" VARCHAR(42),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "telegram_accounts_pkey" PRIMARY KEY ("tg_user_id")
);

CREATE UNIQUE INDEX "telegram_accounts_user_id_key" ON "telegram_accounts"("user_id");
CREATE INDEX "telegram_accounts_default_wallet_idx" ON "telegram_accounts"("default_wallet");

ALTER TABLE "telegram_accounts"
  ADD CONSTRAINT "telegram_accounts_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
