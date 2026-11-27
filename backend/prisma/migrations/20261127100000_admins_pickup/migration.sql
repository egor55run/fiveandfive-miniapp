-- Админы с правами по разделам и выдача стартовых пакетов (2026-11-27).
ALTER TABLE "registrations" ADD COLUMN "picked_up_at" TIMESTAMP(3);
ALTER TABLE "registrations" ADD COLUMN "picked_up_by" BIGINT;

CREATE TABLE "admin_users" (
    "id" SERIAL NOT NULL,
    "telegram_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "username" TEXT,
    "sections" TEXT[],
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "admin_users_telegram_id_key" ON "admin_users"("telegram_id");
CREATE INDEX "admin_audit_log_created_at_idx" ON "admin_audit_log"("created_at");
