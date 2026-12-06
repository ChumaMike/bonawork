CREATE TABLE "report_moderation" (
	"report_id" uuid PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"public_title" text,
	"public_description" text,
	"public_location" text,
	"edited" boolean DEFAULT false NOT NULL,
	"decline_reason" text,
	"note" text,
	"decided_by" uuid NOT NULL,
	"decided_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_moderation" ADD CONSTRAINT "report_moderation_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_moderation" ADD CONSTRAINT "report_moderation_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_moderation_state_idx" ON "report_moderation" USING btree ("state");