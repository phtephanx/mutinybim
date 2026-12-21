-- Keep every earlier destination available to readers, including collaborators.
ALTER TABLE public.storage_uploads ADD COLUMN counts_toward_quota boolean NOT NULL DEFAULT true;
CREATE TABLE public.user_storage_buckets (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label text NOT NULL,
  sealed text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX one_active_bucket ON public.user_storage_buckets(user_id) WHERE active;
ALTER TABLE public.user_storage_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_storage_buckets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_storage_buckets TO service_role;

CREATE INDEX storage_uploads_backend ON public.storage_uploads(storage_backend_id);
CREATE INDEX storage_cleanup_backend ON public.storage_cleanup(storage_backend_id);

-- A disconnected bucket may still serve collaborators or pending deletions.
-- Serialize concurrent final cleanups, then check both sets in a fresh statement.
CREATE FUNCTION public.web_prune_bucket(p_bucket uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.user_storage_buckets WHERE id=p_bucket FOR UPDATE;
  DELETE FROM public.user_storage_buckets WHERE id=p_bucket AND NOT active
    AND NOT EXISTS (SELECT FROM public.storage_uploads WHERE storage_backend_id='personal-'||p_bucket::text)
    AND NOT EXISTS (SELECT FROM public.storage_cleanup WHERE storage_backend_id='personal-'||p_bucket::text);
END $$;

CREATE FUNCTION public.web_prune_after_cleanup() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM public.web_prune_bucket(substr(OLD.storage_backend_id,10)::uuid);
  RETURN OLD;
END $$;
CREATE TRIGGER prune_after_cleanup AFTER DELETE ON public.storage_cleanup
FOR EACH ROW WHEN (OLD.storage_backend_id ~ '^personal-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
EXECUTE FUNCTION public.web_prune_after_cleanup();
REVOKE ALL ON FUNCTION public.web_prune_bucket(uuid), public.web_prune_after_cleanup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_prune_bucket(uuid), public.web_prune_after_cleanup() TO service_role;

CREATE FUNCTION public.web_select_bucket(p_user text, p_id uuid, p_label text, p_sealed text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.users WHERE id=p_user FOR UPDATE;
  UPDATE public.user_storage_buckets SET active=false WHERE user_id=p_user AND active;
  IF p_id IS NOT NULL THEN
    INSERT INTO public.user_storage_buckets(id,user_id,label,sealed) VALUES(p_id,p_user,p_label,p_sealed);
  END IF;
  PERFORM public.web_prune_bucket(id) FROM public.user_storage_buckets
    WHERE user_id=p_user AND NOT active ORDER BY id;
END $$;
GRANT DELETE ON public.user_storage_buckets TO service_role;
REVOKE ALL ON FUNCTION public.web_select_bucket(text,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_select_bucket(text,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.web_release_storage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.storage_accounts SET
    used_bytes = used_bytes - CASE WHEN OLD.committed THEN OLD.size_bytes ELSE 0 END,
    reserved_bytes = reserved_bytes - CASE WHEN OLD.committed THEN 0 ELSE OLD.size_bytes END
    WHERE user_id = OLD.user_id AND OLD.counts_toward_quota;
  IF OLD.model_id IS NOT NULL THEN
    INSERT INTO public.storage_cleanup VALUES (OLD.id, OLD.storage_backend_id, OLD.expires_at + interval '1 hour');
  END IF;
  RETURN OLD;
END $$;
CREATE OR REPLACE FUNCTION public.web_reserve_upload(p_id uuid, p_user text, p_model text, p_backend text,
  p_name text, p_category text, p_size bigint, p_blob text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.storage_uploads;
  included boolean := p_backend NOT LIKE 'personal-%';
  access jsonb;
BEGIN
  IF p_model IS NOT NULL THEN
    access := public.web_access_to(p_user,p_model);
    IF access IS NULL OR (access->>'owner_id' IS DISTINCT FROM p_user AND access->>'role' IS DISTINCT FROM 'edit')
      THEN RETURN 'denied'; END IF;
  END IF;
  INSERT INTO public.storage_accounts(user_id) VALUES (p_user) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.storage_accounts WHERE user_id=p_user FOR UPDATE;
  DELETE FROM public.storage_uploads WHERE user_id=p_user AND NOT committed AND expires_at <= clock_timestamp();
  SELECT * INTO previous FROM public.storage_uploads WHERE user_id=p_user AND blob_sha256=p_blob;
  IF FOUND THEN RETURN CASE WHEN previous.committed THEN 'owned' ELSE 'busy' END; END IF;
  IF NOT included THEN
    IF p_model IS NULL OR NOT EXISTS (
      SELECT FROM public.user_storage_buckets WHERE user_id=p_user AND active AND 'personal-'||id::text=p_backend FOR SHARE
    ) THEN RETURN 'denied'; END IF;
  ELSE
    UPDATE public.storage_accounts SET reserved_bytes=reserved_bytes+p_size WHERE user_id=p_user
    AND quota_bytes-used_bytes-reserved_bytes >= p_size;
    IF NOT FOUND THEN RETURN 'full'; END IF;
  END IF;
  INSERT INTO public.storage_uploads(id,user_id,model_id,storage_backend_id,name,category,size_bytes,blob_sha256,counts_toward_quota)
    VALUES (p_id,p_user,p_model,p_backend,p_name,p_category,p_size,p_blob,included);
  RETURN 'reserved';
END $$;

-- Only the server calls this, after HEAD (or a validated content-addressed write).
CREATE OR REPLACE FUNCTION public.web_commit_upload(p_id uuid,p_user text,p_backend text,p_size bigint,p_blob jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  item public.storage_uploads;
  access jsonb;
BEGIN
  PERFORM 1 FROM public.storage_accounts WHERE user_id=p_user FOR UPDATE;
  SELECT * INTO item FROM public.storage_uploads WHERE id=p_id AND user_id=p_user
    AND storage_backend_id=p_backend AND size_bytes=p_size FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF item.model_id IS NOT NULL THEN
    access := public.web_access_to(p_user,item.model_id);
    IF access IS NULL OR (access->>'owner_id' IS DISTINCT FROM p_user AND access->>'role' IS DISTINCT FROM 'edit')
      THEN RETURN false; END IF;
  END IF;
  IF item.cancelled THEN RETURN false; END IF;
  IF item.committed THEN RETURN true; END IF;
  IF item.expires_at <= clock_timestamp() THEN RETURN false; END IF;
  IF item.blob_sha256 IS NOT NULL THEN
    IF item.blob_sha256 IS DISTINCT FROM p_blob->>'sha256' THEN RETURN false; END IF;
    INSERT INTO public.library_blobs(sha256,storage_key,content_type,size_bytes,uploaded_by)
      VALUES (item.blob_sha256,p_blob->>'storageKey',p_blob->>'contentType',p_size,p_user)
      ON CONFLICT (sha256) DO NOTHING;
  END IF;
  UPDATE public.storage_uploads SET committed=true WHERE id=p_id;
  UPDATE public.storage_accounts SET reserved_bytes=reserved_bytes-p_size,used_bytes=used_bytes+p_size WHERE user_id=p_user AND item.counts_toward_quota;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.web_upload_usage(p_user text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('quota',coalesce(a.quota_bytes,10737418240),'used',coalesce(a.used_bytes,0),
    'reserved',coalesce(a.reserved_bytes,0),'categories',coalesce((
      SELECT jsonb_object_agg(category,bytes) FROM (
        SELECT category,sum(size_bytes) bytes FROM public.storage_uploads
        WHERE user_id=p_user AND committed AND counts_toward_quota GROUP BY category
      ) totals), '{}'::jsonb))
  FROM (SELECT 1) seed LEFT JOIN public.storage_accounts a ON a.user_id=p_user
$$;
