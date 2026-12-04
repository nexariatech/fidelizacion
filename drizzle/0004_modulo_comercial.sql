CREATE TYPE "public"."seller_assignment_kind" AS ENUM('titular', 'temporary', 'authorized');--> statement-breakpoint
CREATE TYPE "public"."commercial_status" AS ENUM('potential', 'negotiating', 'contracted', 'active', 'suspended', 'terminated');--> statement-breakpoint
CREATE TYPE "public"."contract_status" AS ENUM('pending_validation', 'active', 'rejected', 'terminated');--> statement-breakpoint
CREATE TYPE "public"."customer_status" AS ENUM('active', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."incident_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."platform_role" AS ENUM('none', 'seller', 'admin');--> statement-breakpoint
CREATE TYPE "public"."visit_purpose" AS ENUM('prospecting', 'sale', 'maintenance', 'advice', 'support', 'follow_up');--> statement-breakpoint
CREATE TYPE "public"."visit_result" AS ENUM('successful', 'contact_absent', 'closed', 'cancelled', 'rescheduled', 'rejected', 'contracted');--> statement-breakpoint
CREATE TYPE "public"."visit_status" AS ENUM('scheduled', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"monthly_price_cents" integer NOT NULL,
	"branch_count" integer DEFAULT 1 NOT NULL,
	"conditions" text,
	"status" "contract_status" DEFAULT 'pending_validation' NOT NULL,
	"signed_at" date NOT NULL,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contracts_price" CHECK ("contracts"."monthly_price_cents" >= 0 and "contracts"."branch_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "merchant_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"description" text NOT NULL,
	"status" "incident_status" DEFAULT 'open' NOT NULL,
	"reported_by" uuid NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"monthly_price_cents" integer NOT NULL,
	"extra_branch_price_cents" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_name_unique" UNIQUE("name"),
	CONSTRAINT "plans_price" CHECK ("plans"."monthly_price_cents" >= 0 and "plans"."extra_branch_price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seller_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"kind" "seller_assignment_kind" NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"reason" text,
	"created_by" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seller_assignments_temporary_end" CHECK ("seller_assignments"."kind" <> 'temporary' or "seller_assignments"."ends_at" is not null),
	CONSTRAINT "seller_assignments_titular_end" CHECK ("seller_assignments"."kind" <> 'titular' or "seller_assignments"."ends_at" is null),
	CONSTRAINT "seller_assignments_range" CHECK ("seller_assignments"."ends_at" is null or "seller_assignments"."ends_at" > "seller_assignments"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "seller_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"target_contracts" integer DEFAULT 0 NOT NULL,
	"target_visits" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seller_goals_range" CHECK ("seller_goals"."period_end" >= "seller_goals"."period_start"),
	CONSTRAINT "seller_goals_targets" CHECK ("seller_goals"."target_contracts" >= 0 and "seller_goals"."target_visits" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seller_zones" (
	"seller_id" uuid NOT NULL,
	"zone_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"platform_role" "platform_role" NOT NULL,
	"invited_by" uuid NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_invitations_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "staff_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visit_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"storage_path" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_attachments_storage_path_unique" UNIQUE("storage_path")
);
--> statement-breakpoint
CREATE TABLE "visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"purpose" "visit_purpose" NOT NULL,
	"status" "visit_status" DEFAULT 'scheduled' NOT NULL,
	"scheduled_for" timestamp with time zone,
	"result" "visit_result",
	"done_at" timestamp with time zone,
	"notes" text,
	"planned_notes" text,
	"rescheduled_from_id" uuid,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visits_done_result" CHECK ("visits"."status" <> 'done' or ("visits"."result" is not null and "visits"."done_at" is not null)),
	CONSTRAINT "visits_scheduled_result" CHECK ("visits"."status" <> 'scheduled' or "visits"."result" is null),
	CONSTRAINT "visits_scheduled_date" CHECK ("visits"."status" <> 'scheduled' or "visits"."scheduled_for" is not null)
);
--> statement-breakpoint
CREATE TABLE "zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zones_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "status" "customer_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "commercial_status" "commercial_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "tax_id" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "zone_id" uuid;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "contact_name" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "created_by_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "platform_role" "platform_role" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "permissions" text[];--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "deactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "deactivated_by" uuid;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_seller_id_staff_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_validated_by_staff_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_incidents" ADD CONSTRAINT "merchant_incidents_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_incidents" ADD CONSTRAINT "merchant_incidents_reported_by_staff_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_incidents" ADD CONSTRAINT "merchant_incidents_resolved_by_staff_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_assignments" ADD CONSTRAINT "seller_assignments_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_assignments" ADD CONSTRAINT "seller_assignments_seller_id_staff_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_assignments" ADD CONSTRAINT "seller_assignments_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_assignments" ADD CONSTRAINT "seller_assignments_revoked_by_staff_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_goals" ADD CONSTRAINT "seller_goals_seller_id_staff_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_goals" ADD CONSTRAINT "seller_goals_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_zones" ADD CONSTRAINT "seller_zones_seller_id_staff_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_zones" ADD CONSTRAINT "seller_zones_zone_id_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."zones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_invitations" ADD CONSTRAINT "staff_invitations_invited_by_staff_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_notifications" ADD CONSTRAINT "staff_notifications_recipient_id_staff_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_attachments" ADD CONSTRAINT "visit_attachments_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_attachments" ADD CONSTRAINT "visit_attachments_uploaded_by_staff_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_seller_id_staff_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_rescheduled_from_id_visits_id_fk" FOREIGN KEY ("rescheduled_from_id") REFERENCES "public"."visits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contracts_seller_idx" ON "contracts" USING btree ("seller_id","signed_at");--> statement-breakpoint
CREATE INDEX "contracts_merchant_idx" ON "contracts" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "merchant_incidents_merchant_idx" ON "merchant_incidents" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "seller_assignments_one_titular" ON "seller_assignments" USING btree ("merchant_id") WHERE "seller_assignments"."kind" = 'titular' and "seller_assignments"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "seller_assignments_seller_idx" ON "seller_assignments" USING btree ("seller_id");--> statement-breakpoint
CREATE INDEX "seller_assignments_merchant_idx" ON "seller_assignments" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seller_goals_unique" ON "seller_goals" USING btree ("seller_id","period_start","period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "seller_zones_unique" ON "seller_zones" USING btree ("seller_id","zone_id");--> statement-breakpoint
CREATE INDEX "staff_notifications_recipient_idx" ON "staff_notifications" USING btree ("recipient_id","created_at");--> statement-breakpoint
CREATE INDEX "visit_attachments_visit_idx" ON "visit_attachments" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "visits_merchant_idx" ON "visits" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "visits_seller_idx" ON "visits" USING btree ("seller_id","scheduled_for");--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_zone_id_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."zones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_created_by_staff_id_staff_users_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_deactivated_by_staff_users_id_fk" FOREIGN KEY ("deactivated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchants_commercial_status_idx" ON "merchants" USING btree ("commercial_status");--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_tax_id_unique" UNIQUE("tax_id");--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_tax_id_format" CHECK ("merchants"."tax_id" is null or "merchants"."tax_id" ~ '^[0-9]{11}$');--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_coords" CHECK (("merchants"."lat" is null) = ("merchants"."lng" is null));--> statement-breakpoint
-- Supabase expone el esquema public por su API REST: RLS activado sin políticas
-- la deja sin acceso. La app se conecta como dueña de las tablas y no se ve afectada.
ALTER TABLE "contracts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "merchant_incidents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seller_assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seller_goals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seller_zones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "visit_attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "zones" ENABLE ROW LEVEL SECURITY;
