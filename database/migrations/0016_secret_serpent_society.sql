CREATE INDEX "institutions_list_idx" ON "institutions" USING btree ("participation","name");--> statement-breakpoint
CREATE UNIQUE INDEX "institutions_emis_idx" ON "institutions" USING btree (ltrim("external_ref", '0')) WHERE not "institutions"."sample" and "institutions"."external_ref" is not null;--> statement-breakpoint
CREATE INDEX "reports_updated_idx" ON "reports" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "reports_affected_idx" ON "reports" USING btree ("endorsement_count","updated_at");