DROP FUNCTION IF EXISTS public.admin_reserve_email(text,integer,text,boolean);
CREATE OR REPLACE FUNCTION public.admin_reserve_email(
  p_email text,
  p_permanent boolean,
  p_days integer DEFAULT 30,
  p_note text DEFAULT NULL::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_email text := lower(trim(p_email));
  v_exp timestamptz;
  v_user_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = auth.uid()) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Không có quyền Admin.');
  END IF;
  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Email không hợp lệ.');
  END IF;
  IF NOT coalesce(p_permanent,false) AND (p_days IS NULL OR p_days <= 0) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Số ngày phải lớn hơn 0.');
  END IF;
  v_exp := CASE WHEN coalesce(p_permanent,false) THEN NULL ELSE now() + make_interval(days => p_days) END;
  SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = v_email LIMIT 1;

  IF v_user_id IS NOT NULL THEN
    INSERT INTO public.email_licenses
      (user_id,email,activated_at,expires_at,active,note,created_at,updated_at)
    VALUES (v_user_id,v_email,now(),v_exp,true,p_note,now(),now())
    ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,activated_at=excluded.activated_at,
      expires_at=excluded.expires_at,active=true,note=excluded.note,updated_at=now();
    RETURN jsonb_build_object('ok',true,'email',v_email,'expires_at',v_exp,
      'days',p_days,'is_permanent',coalesce(p_permanent,false),'existing_user',true);
  ELSE
    INSERT INTO public.pending_email_licenses
      (email,activated_at,expires_at,active,note,updated_at)
    VALUES (v_email,now(),v_exp,true,p_note,now())
    ON CONFLICT(email) DO UPDATE SET activated_at=now(),expires_at=excluded.expires_at,
      active=true,note=excluded.note,updated_at=now();
    RETURN jsonb_build_object('ok',true,'email',v_email,'expires_at',v_exp,
      'days',p_days,'is_permanent',coalesce(p_permanent,false),'existing_user',false);
  END IF;
END;
$function$;