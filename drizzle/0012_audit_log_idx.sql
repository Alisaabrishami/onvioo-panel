CREATE INDEX IF NOT EXISTS "audit_log_action_entity_idx" ON "audit_log" USING btree ("action","entity_id","created_at");
