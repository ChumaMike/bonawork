CREATE TABLE "sign_up_requests" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"emis" text,
	"school_name" text,
	"organisation_name" text,
	"note" text,
	"created_at" text NOT NULL,
	"decided_at" text
);
--> statement-breakpoint
ALTER TABLE "sign_up_requests" ADD CONSTRAINT "sign_up_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;