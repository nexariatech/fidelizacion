UPDATE "staff_users" SET "platform_role" = 'admin' WHERE "is_platform_admin" = true;--> statement-breakpoint
ALTER TABLE "staff_users" DROP COLUMN "is_platform_admin";
