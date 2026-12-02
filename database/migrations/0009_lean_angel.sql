CREATE TABLE "paid_calls" (
	"day" text NOT NULL,
	"bucket" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "paid_calls_day_bucket_pk" PRIMARY KEY("day","bucket")
);
