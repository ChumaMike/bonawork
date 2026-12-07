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
CREATE TABLE "person_wallets" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"created_at" text NOT NULL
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
ALTER TABLE "bank_commitments" ADD CONSTRAINT "bank_commitments_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_commitments" ADD CONSTRAINT "bank_commitments_funder_id_users_id_fk" FOREIGN KEY ("funder_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_commitments" ADD CONSTRAINT "bank_commitments_contractor_id_users_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_notes" ADD CONSTRAINT "bank_notes_event_id_bank_payment_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."bank_payment_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_payment_events" ADD CONSTRAINT "bank_payment_events_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_commitment_id_bank_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."bank_commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_evidence_id_evidence_commitments_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence_commitments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_wallets" ADD CONSTRAINT "person_wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rand_entries" ADD CONSTRAINT "rand_entries_leg_id_rand_legs_id_fk" FOREIGN KEY ("leg_id") REFERENCES "public"."rand_legs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rand_legs" ADD CONSTRAINT "rand_legs_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_commitments_live_idx" ON "bank_commitments" USING btree ("report_id") WHERE "bank_commitments"."reopened" = false;--> statement-breakpoint
CREATE INDEX "bank_commitments_funder_idx" ON "bank_commitments" USING btree ("funder_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_payment_events_seq_idx" ON "bank_payment_events" USING btree ("report_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_payment_events_request_idx" ON "bank_payment_events" USING btree ("report_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transfers_digest_idx" ON "bank_transfers" USING btree ("evidence_digest");--> statement-breakpoint
CREATE INDEX "bank_transfers_commitment_idx" ON "bank_transfers" USING btree ("commitment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "person_wallets_address_idx" ON "person_wallets" USING btree ("address");--> statement-breakpoint
CREATE UNIQUE INDEX "rand_entries_leg_idx" ON "rand_entries" USING btree ("leg_id","account");--> statement-breakpoint
CREATE UNIQUE INDEX "rand_legs_trip_idx" ON "rand_legs" USING btree ("report_id","trip","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "rand_legs_external_idx" ON "rand_legs" USING btree ("external_id");