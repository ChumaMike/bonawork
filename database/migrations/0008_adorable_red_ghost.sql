ALTER TABLE "institutions" ADD COLUMN "sample" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "institutions" SET "sample" = true;
