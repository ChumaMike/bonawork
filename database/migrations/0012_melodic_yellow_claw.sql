CREATE TABLE "cancelled_escrows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"escrow_address" text NOT NULL,
	"vault_address" text NOT NULL,
	"funder_address" text NOT NULL,
	"funder_user_id" uuid,
	"transactions" jsonb NOT NULL,
	"cancel_signature" text NOT NULL,
	"started_at" text NOT NULL,
	"cancelled_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "check_rejections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"index" integer NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"reasons" text NOT NULL,
	"claim_count" integer NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repair_disputes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"index" integer NOT NULL,
	"opened_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"reason_hash" text NOT NULL,
	"opened_at" text NOT NULL,
	"open_signature" text NOT NULL,
	"status" text NOT NULL,
	"decided_by" uuid,
	"decision" text,
	"decision_hash" text,
	"decided_at" text,
	"decide_signature" text
);
--> statement-breakpoint
ALTER TABLE "repair_budgets" ADD COLUMN "check1_days" integer;--> statement-breakpoint
ALTER TABLE "repair_budgets" ADD COLUMN "check2_days" integer;--> statement-breakpoint
ALTER TABLE "cancelled_escrows" ADD CONSTRAINT "cancelled_escrows_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancelled_escrows" ADD CONSTRAINT "cancelled_escrows_funder_user_id_users_id_fk" FOREIGN KEY ("funder_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_rejections" ADD CONSTRAINT "check_rejections_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_rejections" ADD CONSTRAINT "check_rejections_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_disputes" ADD CONSTRAINT "repair_disputes_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_disputes" ADD CONSTRAINT "repair_disputes_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_disputes" ADD CONSTRAINT "repair_disputes_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cancelled_escrows_report_idx" ON "cancelled_escrows" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "check_rejections_report_idx" ON "check_rejections" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "repair_disputes_report_idx" ON "repair_disputes" USING btree ("report_id");