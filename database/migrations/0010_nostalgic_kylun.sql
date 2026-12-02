ALTER TABLE "evidence_commitments" ADD COLUMN "document" text;--> statement-breakpoint
ALTER TABLE "evidence_commitments" ADD COLUMN "milestone" integer;--> statement-breakpoint
ALTER TABLE "evidence_commitments" ADD COLUMN "replaces_id" uuid;