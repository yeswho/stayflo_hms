-- storage_target (ADR-027) is platform configuration, not tenant data: no org_id, no policy, no grants, so
-- stayflo_app can neither read nor write the table. RLS is enabled with no policy as a second fence.
-- Platform admin writes it through withSystem(). The app and the worker need the bucket settings to
-- sign and store files, so they read them through this SECURITY DEFINER function, which returns the
-- columns storage needs (the secret stays encrypted; the key is only in the environment).
ALTER TABLE storage_target ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON storage_target FROM stayflo_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION stayflo_storage_targets()
RETURNS TABLE (
  id text, provider storage_provider, endpoint text, region text, bucket text, access_key_id text,
  secret_ciphertext text, key_version integer, force_path_style boolean, is_active boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.provider, t.endpoint, t.region, t.bucket, t.access_key_id,
         t.secret_ciphertext, t.key_version, t.force_path_style, t.is_active
  FROM storage_target t
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_storage_targets() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_storage_targets() TO stayflo_app;
