-- Generated files retain their immutable issue/export receipts. Browser uploads
-- have a separate lifecycle and never masquerade as a signed drawing set.
CREATE TABLE public.storage_accounts (
  user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  quota_bytes bigint NOT NULL DEFAULT 10737418240,
  used_bytes bigint NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  reserved_bytes bigint NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  CHECK (used_bytes + reserved_bytes <= quota_bytes)
);
CREATE TABLE public.storage_uploads (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES public.storage_accounts(user_id) ON DELETE CASCADE,
  model_id text REFERENCES public.models(id) ON DELETE CASCADE,
  storage_backend_id text NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  category text NOT NULL CHECK (category IN ('ifc','drawing','media','asset')),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 536870912),
  blob_sha256 text CHECK (blob_sha256 ~ '^[a-f0-9]{64}$'),
  CHECK ((model_id IS NULL) = (blob_sha256 IS NOT NULL)),
  UNIQUE (user_id, blob_sha256),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  cancelled boolean NOT NULL DEFAULT false,
  committed boolean NOT NULL DEFAULT false,
  CHECK (NOT (committed AND cancelled))
);
CREATE INDEX storage_model_files ON public.storage_uploads(model_id,created_at DESC) WHERE committed;
CREATE INDEX storage_account_files ON public.storage_uploads(user_id,category);
CREATE INDEX storage_expiry ON public.storage_uploads(expires_at) WHERE NOT committed;
-- A deleted reservation may still have a signed PUT in flight. Retain a
-- tombstone for delayed physical cleanup, even across process restarts.
CREATE TABLE public.storage_cleanup (
  id uuid PRIMARY KEY, storage_backend_id text NOT NULL, after_time timestamptz NOT NULL
);
CREATE INDEX storage_cleanup_due ON public.storage_cleanup(after_time);
ALTER TABLE public.storage_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_cleanup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storage_accounts, public.storage_uploads, public.storage_cleanup FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.storage_accounts, public.storage_uploads, public.storage_cleanup TO service_role;

CREATE FUNCTION public.web_release_storage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.storage_accounts SET
    used_bytes = used_bytes - CASE WHEN OLD.committed THEN OLD.size_bytes ELSE 0 END,
    reserved_bytes = reserved_bytes - CASE WHEN OLD.committed THEN 0 ELSE OLD.size_bytes END
    WHERE user_id = OLD.user_id;
  IF OLD.model_id IS NOT NULL THEN
    INSERT INTO public.storage_cleanup VALUES (OLD.id, OLD.storage_backend_id, OLD.expires_at + interval '1 hour');
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER release_storage AFTER DELETE ON public.storage_uploads
FOR EACH ROW EXECUTE FUNCTION public.web_release_storage();

CREATE FUNCTION public.web_reserve_upload(p_id uuid, p_user text, p_model text, p_backend text,
  p_name text, p_category text, p_size bigint, p_blob text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.storage_uploads;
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
  UPDATE public.storage_accounts SET reserved_bytes=reserved_bytes+p_size WHERE user_id=p_user
    AND quota_bytes-used_bytes-reserved_bytes >= p_size;
  IF NOT FOUND THEN RETURN 'full'; END IF;
  INSERT INTO public.storage_uploads(id,user_id,model_id,storage_backend_id,name,category,size_bytes,blob_sha256)
    VALUES (p_id,p_user,p_model,p_backend,p_name,p_category,p_size,p_blob);
  RETURN 'reserved';
END $$;

-- Only the server calls this, after HEAD (or a validated content-addressed write).
CREATE FUNCTION public.web_commit_upload(p_id uuid,p_user text,p_backend text,p_size bigint,p_blob jsonb)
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
  UPDATE public.storage_accounts SET reserved_bytes=reserved_bytes-p_size,used_bytes=used_bytes+p_size WHERE user_id=p_user;
  RETURN true;
END $$;

CREATE FUNCTION public.web_upload_usage(p_user text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('quota',coalesce(a.quota_bytes,10737418240),'used',coalesce(a.used_bytes,0),
    'reserved',coalesce(a.reserved_bytes,0),'categories',coalesce((
      SELECT jsonb_object_agg(category,bytes) FROM (
        SELECT category,sum(size_bytes) bytes FROM public.storage_uploads
        WHERE user_id=p_user AND committed GROUP BY category
      ) totals), '{}'::jsonb))
  FROM (SELECT 1) seed LEFT JOIN public.storage_accounts a ON a.user_id=p_user
$$;

CREATE FUNCTION public.web_reap_uploads(p_backend text) RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.storage_uploads WHERE id IN (
    SELECT id FROM public.storage_uploads WHERE NOT committed AND expires_at <= now()
    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED);
  RETURN QUERY SELECT id FROM public.storage_cleanup WHERE storage_backend_id=p_backend
    AND after_time <= now() ORDER BY after_time LIMIT 100;
END $$;
REVOKE ALL ON FUNCTION public.web_release_storage(), public.web_reserve_upload(uuid,text,text,text,text,text,bigint,text),
  public.web_commit_upload(uuid,text,text,bigint,jsonb), public.web_upload_usage(text), public.web_reap_uploads(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_release_storage(), public.web_reserve_upload(uuid,text,text,text,text,text,bigint,text),
  public.web_commit_upload(uuid,text,text,bigint,jsonb), public.web_upload_usage(text), public.web_reap_uploads(text) TO service_role;
