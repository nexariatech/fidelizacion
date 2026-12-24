CREATE TYPE "public"."billing_payment_source" AS ENUM('mercadopago', 'manual');--> statement-breakpoint
CREATE TYPE "public"."billing_payment_status" AS ENUM('approved', 'rejected', 'pending', 'refunded', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."billing_status" AS ENUM('none', 'active', 'past_due', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('pending', 'authorized', 'paused', 'cancelled');--> statement-breakpoint
CREATE TABLE "billing_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"subscription_id" uuid,
	"mp_authorized_payment_id" text,
	"mp_payment_id" text,
	"amount_cents" integer NOT NULL,
	"status" "billing_payment_status" NOT NULL,
	"source" "billing_payment_source" DEFAULT 'mercadopago' NOT NULL,
	"paid_at" timestamp with time zone,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_payments_mp_authorized_payment_id_unique" UNIQUE("mp_authorized_payment_id")
);
--> statement-breakpoint
CREATE TABLE "billing_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"grace_days" integer DEFAULT 7 NOT NULL,
	CONSTRAINT "billing_settings_single" CHECK ("billing_settings"."id"),
	CONSTRAINT "billing_settings_grace" CHECK ("billing_settings"."grace_days" >= 0)
);
--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"mp_plan_id" text NOT NULL,
	"mp_preapproval_id" text,
	"init_point" text NOT NULL,
	"status" "subscription_status" DEFAULT 'pending' NOT NULL,
	"amount_cents" integer NOT NULL,
	"next_payment_date" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_subscriptions_contract_id_unique" UNIQUE("contract_id"),
	CONSTRAINT "billing_subscriptions_mp_plan_id_unique" UNIQUE("mp_plan_id"),
	CONSTRAINT "billing_subscriptions_mp_preapproval_id_unique" UNIQUE("mp_preapproval_id")
);
--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "billing_status" "billing_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "past_due_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "billing_grace_until" date;--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_subscription_id_billing_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."billing_subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_payments_merchant_idx" ON "billing_payments" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_merchant_idx" ON "billing_subscriptions" USING btree ("merchant_id");--> statement-breakpoint
INSERT INTO "billing_settings" ("id", "grace_days") VALUES (true, 7) ON CONFLICT DO NOTHING;
