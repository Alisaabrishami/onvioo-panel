ALTER TABLE "clients" ADD COLUMN "upload_token" text;--> statement-breakpoint
ALTER TABLE "contents" ADD COLUMN "upload_token" text;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "uploader_name" text;--> statement-breakpoint
CREATE UNIQUE INDEX "clients_upload_token_idx" ON "clients" USING btree ("upload_token");--> statement-breakpoint
CREATE UNIQUE INDEX "contents_upload_token_idx" ON "contents" USING btree ("upload_token");
