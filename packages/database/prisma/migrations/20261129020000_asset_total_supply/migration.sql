ALTER TABLE "asset_catalog"
ADD COLUMN "total_supply_raw" DECIMAL(78, 0),
ADD COLUMN "total_supply_updated_at" TIMESTAMP(3);
