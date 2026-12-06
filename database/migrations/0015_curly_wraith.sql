CREATE TABLE "report_limits" (
	"window" text NOT NULL,
	"bucket" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "report_limits_window_bucket_pk" PRIMARY KEY("window","bucket")
);
--> statement-breakpoint
CREATE TABLE "report_submissions" (
	"key" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"created_at" text NOT NULL
);
