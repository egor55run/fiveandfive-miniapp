-- Сообщения об отмене: истёкший счёт и отмена организатором (2026-11-28).
ALTER TYPE "NotificationKind" ADD VALUE 'INVOICE_EXPIRED';
ALTER TYPE "NotificationKind" ADD VALUE 'REGISTRATION_CANCELLED';
