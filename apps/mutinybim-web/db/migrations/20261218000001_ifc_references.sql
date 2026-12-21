-- The reference is host data. Only successfully converted versions become visible.
CREATE TABLE public.web_ifc_references (
  model_id text REFERENCES public.models(id) ON DELETE CASCADE,
  id uuid PRIMARY KEY,
  revision integer NOT NULL DEFAULT 1,
  data jsonb NOT NULL
);
CREATE INDEX web_ifc_by_model ON public.web_ifc_references(model_id);
ALTER TABLE public.web_ifc_references ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_ifc_references FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.web_ifc_references TO service_role;

CREATE FUNCTION public.web_remove_ifc() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.storage_cleanup SELECT (v->>'id')::uuid, 'ifc-derived', now()
    FROM jsonb_array_elements(OLD.data->'versions') v;
  RETURN OLD;
END $$;
CREATE TRIGGER remove_ifc AFTER DELETE ON public.web_ifc_references
FOR EACH ROW EXECUTE FUNCTION public.web_remove_ifc();

CREATE FUNCTION public.web_save_ifc(p_user text,p_model text,p_id uuid,p_revision integer,p_data jsonb,p_version uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  access jsonb;
BEGIN
  PERFORM 1 FROM public.models WHERE id=p_model FOR UPDATE;
  access := public.web_access_to(p_user,p_model);
  IF access IS NULL OR (access->>'owner_id' IS DISTINCT FROM p_user AND access->>'role' IS DISTINCT FROM 'edit')
    THEN RETURN false; END IF;
  IF p_data IS NULL THEN
    DELETE FROM public.web_ifc_references WHERE id=p_id AND model_id=p_model AND revision=p_revision;
  ELSIF p_revision=0 THEN
    IF (SELECT count(*) FROM public.web_ifc_references WHERE model_id=p_model) >= 50 THEN RETURN false; END IF;
    INSERT INTO public.web_ifc_references(model_id,id,data) VALUES(p_model,p_id,p_data);
  ELSE
    UPDATE public.web_ifc_references SET data=p_data,revision=revision+1
      WHERE id=p_id AND model_id=p_model AND revision=p_revision;
  END IF;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_version IS NOT NULL THEN
    DELETE FROM public.storage_cleanup WHERE id=p_version AND storage_backend_id='ifc-derived' AND after_time>now();
    IF NOT FOUND THEN RAISE EXCEPTION 'Expired conversion'; END IF;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.web_remove_ifc(),public.web_save_ifc(text,text,uuid,integer,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_remove_ifc(),public.web_save_ifc(text,text,uuid,integer,jsonb,uuid) TO service_role;
