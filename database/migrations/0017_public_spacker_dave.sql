CREATE TABLE "safety_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"service" text NOT NULL,
	"phoned_at" text NOT NULL,
	"case_number" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_moderation" ADD COLUMN "hidden_from_school" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "safety_calls" ADD CONSTRAINT "safety_calls_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_calls" ADD CONSTRAINT "safety_calls_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "safety_calls_report_idx" ON "safety_calls" USING btree ("report_id");