CREATE TABLE "bank_commitments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"funder_id" uuid NOT NULL,
	"contractor_id" uuid NOT NULL,
	"amounts" jsonb NOT NULL,
	"fee_bps" integer DEFAULT 0 NOT NULL,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"challenge_seconds" integer NOT NULL,
	"pay_days" integer NOT NULL,
	"check_days" jsonb NOT NULL,
	"terms_version" text NOT NULL,
	"offer_hash" text NOT NULL,
	"checks" jsonb NOT NULL,
	"started_at" text,
	"ended_at" text,
	"reopened" boolean DEFAULT false NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_notes" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"salt" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_payment_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"index" integer,
	"actor_id" uuid,
	"at" text NOT NULL,
	"payload" jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"request_id" uuid
);
--> statement-breakpoint
CREATE TABLE "bank_transfers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"commitment_id" uuid NOT NULL,
	"index" integer NOT NULL,
	"evidence_id" uuid,
	"evidence_digest" text,
	"amount_cents" integer NOT NULL,
	"reference" text,
	"sent_on" text,
	"received_cents" integer,
	"answered_at" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"user_id" uuid,
	"contact" text,
	"details" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"logged_by" uuid,
	"closed_at" text,
	"closed_by" uuid,
	"outcome" text
);
--> statement-breakpoint
CREATE TABLE "email_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"user_id" uuid,
	"link_id" uuid,
	"to_address" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" text,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"provider_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"next_attempt_at" text NOT NULL,
	"expires_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence_removals" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"removed_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"removed_at" text NOT NULL,
	"bytes_deleted_at" text
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"name" text PRIMARY KEY NOT NULL,
	"started_at" text NOT NULL,
	"ok_at" text,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "policy_acceptances" (
	"user_id" uuid NOT NULL,
	"document" text NOT NULL,
	"version" text NOT NULL,
	"accepted_at" text NOT NULL,
	CONSTRAINT "policy_acceptances_user_id_document_version_pk" PRIMARY KEY("user_id","document","version")
);
--> statement-breakpoint
CREATE TABLE "rand_entries" (
	"leg_id" uuid NOT NULL,
	"account" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rand_legs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"trip" text NOT NULL,
	"kind" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"actual_cents" integer,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"state" text NOT NULL,
	"external_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rand_notices" (
	"id" text PRIMARY KEY NOT NULL,
	"received_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rand_sandbox" (
	"key" uuid PRIMARY KEY NOT NULL,
	"external_id" text NOT NULL,
	"kind" text NOT NULL,
	"asked_cents" integer NOT NULL,
	"actual_cents" integer NOT NULL,
	"fee_cents" integer NOT NULL,
	"fails" boolean NOT NULL,
	"ready_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repair_quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"contractor_id" uuid NOT NULL,
	"lines" jsonb NOT NULL,
	"total_cents" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"evidence_id" uuid,
	"status" text NOT NULL,
	"sent_at" text NOT NULL,
	"decided_by" uuid,
	"decided_at" text,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "report_limits" (
	"window" text NOT NULL,
	"bucket" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "report_limits_window_bucket_pk" PRIMARY KEY("window","bucket")
);
--> statement-breakpoint
CREATE TABLE "report_moderation" (
	"report_id" uuid PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"public_title" text,
	"public_description" text,
	"public_location" text,
	"edited" boolean DEFAULT false NOT NULL,
	"decline_reason" text,
	"hidden_from_school" boolean DEFAULT false NOT NULL,
	"note" text,
	"decided_by" uuid NOT NULL,
	"decided_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_submissions" (
	"key" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviewer_conflicts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"knows" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE "two_step_logins" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"confirmed_at" text,
	"last_step" integer DEFAULT 0 NOT NULL,
	"recovery_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"locked_until" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_commitments" ADD CONSTRAINT "bank_commitments_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_commitments" ADD CONSTRAINT "bank_commitments_funder_id_users_id_fk" FOREIGN KEY ("funder_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_commitments" ADD CONSTRAINT "bank_commitments_contractor_id_users_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_notes" ADD CONSTRAINT "bank_notes_event_id_bank_payment_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."bank_payment_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_payment_events" ADD CONSTRAINT "bank_payment_events_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_commitment_id_bank_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."bank_commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_evidence_id_evidence_commitments_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence_commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_logged_by_users_id_fk" FOREIGN KEY ("logged_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_link_id_account_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."account_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_removals" ADD CONSTRAINT "evidence_removals_evidence_id_evidence_commitments_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence_commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_removals" ADD CONSTRAINT "evidence_removals_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_acceptances" ADD CONSTRAINT "policy_acceptances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rand_entries" ADD CONSTRAINT "rand_entries_leg_id_rand_legs_id_fk" FOREIGN KEY ("leg_id") REFERENCES "public"."rand_legs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rand_legs" ADD CONSTRAINT "rand_legs_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_quotes" ADD CONSTRAINT "repair_quotes_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_quotes" ADD CONSTRAINT "repair_quotes_contractor_id_users_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_quotes" ADD CONSTRAINT "repair_quotes_evidence_id_evidence_commitments_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence_commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_quotes" ADD CONSTRAINT "repair_quotes_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_moderation" ADD CONSTRAINT "report_moderation_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_moderation" ADD CONSTRAINT "report_moderation_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviewer_conflicts" ADD CONSTRAINT "reviewer_conflicts_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviewer_conflicts" ADD CONSTRAINT "reviewer_conflicts_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_calls" ADD CONSTRAINT "safety_calls_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_calls" ADD CONSTRAINT "safety_calls_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_step_logins" ADD CONSTRAINT "two_step_logins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_commitments_live_idx" ON "bank_commitments" USING btree ("report_id") WHERE "bank_commitments"."reopened" = false;--> statement-breakpoint
CREATE INDEX "bank_commitments_funder_idx" ON "bank_commitments" USING btree ("funder_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_payment_events_seq_idx" ON "bank_payment_events" USING btree ("report_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_payment_events_request_idx" ON "bank_payment_events" USING btree ("report_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transfers_digest_idx" ON "bank_transfers" USING btree ("evidence_digest");--> statement-breakpoint
CREATE INDEX "bank_transfers_commitment_idx" ON "bank_transfers" USING btree ("commitment_id");--> statement-breakpoint
CREATE INDEX "data_requests_status_idx" ON "data_requests" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "email_messages_dedupe_idx" ON "email_messages" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "email_messages_status_idx" ON "email_messages" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rand_entries_leg_idx" ON "rand_entries" USING btree ("leg_id","account");--> statement-breakpoint
CREATE UNIQUE INDEX "rand_legs_trip_idx" ON "rand_legs" USING btree ("report_id","trip","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "rand_legs_external_idx" ON "rand_legs" USING btree ("external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "repair_quotes_report_version_idx" ON "repair_quotes" USING btree ("report_id","version");--> statement-breakpoint
CREATE INDEX "report_moderation_state_idx" ON "report_moderation" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "reviewer_conflicts_report_reviewer_idx" ON "reviewer_conflicts" USING btree ("report_id","reviewer_id");--> statement-breakpoint
CREATE INDEX "safety_calls_report_idx" ON "safety_calls" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "institutions_list_idx" ON "institutions" USING btree ("participation","name");--> statement-breakpoint
CREATE UNIQUE INDEX "institutions_emis_idx" ON "institutions" USING btree (ltrim("external_ref", '0')) WHERE not "institutions"."sample" and "institutions"."external_ref" is not null;--> statement-breakpoint
CREATE INDEX "reports_updated_idx" ON "reports" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "reports_affected_idx" ON "reports" USING btree ("endorsement_count","updated_at");