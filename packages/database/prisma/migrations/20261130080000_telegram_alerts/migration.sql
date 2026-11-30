CREATE TABLE "alert_preferences" (
  "user_id" UUID NOT NULL,
  "kind" VARCHAR(40) NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "threshold" DECIMAL(36,18),
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "alert_preferences_pkey" PRIMARY KEY ("user_id", "kind")
);
ALTER TABLE "alert_preferences"
  ADD CONSTRAINT "alert_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "telegram_messages" (
  "id" BIGSERIAL NOT NULL,
  "chat_id" BIGINT NOT NULL,
  "message_id" INTEGER,
  "kind" VARCHAR(40) NOT NULL,
  "dedup_key" VARCHAR(160) NOT NULL,
  "callout_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_messages_dedup_key_key" ON "telegram_messages"("dedup_key");
CREATE INDEX "telegram_messages_chat_id_created_at_idx" ON "telegram_messages"("chat_id", "created_at");
CREATE INDEX "telegram_messages_callout_id_idx" ON "telegram_messages"("callout_id");

CREATE TABLE "telegram_range_states" (
  "chainId" INTEGER NOT NULL,
  "position_id" BIGINT NOT NULL,
  "in_range" BOOLEAN NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "telegram_range_states_pkey" PRIMARY KEY ("chainId", "position_id")
);

CREATE TABLE "telegram_notifier_cursors" (
  "name" VARCHAR(40) NOT NULL,
  "last_id" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "telegram_notifier_cursors_pkey" PRIMARY KEY ("name")
);
