
ALTER TABLE public.email_licenses ALTER COLUMN expires_at DROP NOT NULL;
ALTER TABLE public.pending_email_licenses ALTER COLUMN expires_at DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.admin_reserve_email(
  p_email text,
  p_days integer DEFAULT 30,
  p_note text DEFAULT NULL::text,
  p_permanent boolean DEFAULT false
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
  v_exp := CASE WHEN coalesce(p_permanent,false) THEN NULL
                ELSE now() + make_interval(days => p_days) END;
  SELECT id INTO v_user_id FROM auth.users
  WHERE lower(email) = v_email LIMIT 1;

  IF v_user_id IS NOT NULL THEN
    INSERT INTO public.email_licenses
      (user_id,email,activated_at,expires_at,active,note,created_at,updated_at)
    VALUES (v_user_id,v_email,now(),v_exp,true,p_note,now(),now())
    ON CONFLICT(user_id) DO UPDATE SET
      email=excluded.email, activated_at=excluded.activated_at,
      expires_at=excluded.expires_at, active=true, note=excluded.note, updated_at=now();
    RETURN jsonb_build_object('ok',true,'email',v_email,'expires_at',v_exp,
      'days',p_days,'is_permanent',coalesce(p_permanent,false),'existing_user',true);
  ELSE
    INSERT INTO public.pending_email_licenses
      (email,activated_at,expires_at,active,note,updated_at)
    VALUES (v_email,now(),v_exp,true,p_note,now())
    ON CONFLICT(email) DO UPDATE SET
      activated_at=now(), expires_at=excluded.expires_at, active=true,
      note=excluded.note, updated_at=now();
    RETURN jsonb_build_object('ok',true,'email',v_email,'expires_at',v_exp,
      'days',p_days,'is_permanent',coalesce(p_permanent,false),'existing_user',false);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_email_license()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_email text;
  v_role text;
  v_edition text;
  v_license record;
BEGIN
  SELECT email INTO v_email FROM auth.users WHERE id=auth.uid();
  SELECT role,coalesce(edition,'standard') INTO v_role,v_edition
  FROM public.profiles WHERE id=auth.uid();
  v_edition:=coalesce(v_edition,'standard');

  IF auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.admin_users WHERE user_id=auth.uid()) THEN
    RETURN json_build_object('success',true,'active',true,'is_admin',true,
      'is_permanent',true,'email',v_email,'expires_at',NULL,'edition','pro','message','Admin');
  END IF;

  IF EXISTS(
    SELECT 1 FROM auth.users u WHERE u.id=auth.uid()
      AND (u.email LIKE 'phone-%@accounts.invalid' OR u.raw_app_meta_data->>'cuncun_auth_type'='phone_password')
  ) THEN
    SELECT l.expires_at INTO v_license
    FROM public.phone_auth_accounts pa
    JOIN public.licenses l ON l.user_id=pa.user_id
    WHERE pa.user_id=auth.uid() AND pa.status='approved' AND l.active=true
      AND (l.expires_at IS NULL OR l.expires_at>now());
    IF FOUND THEN
      RETURN json_build_object('success',true,'active',true,'is_admin',false,
        'is_permanent',v_license.expires_at IS NULL,'email',v_email,
        'expires_at',v_license.expires_at,'edition',v_edition,'message','Phone license còn hạn');
    END IF;
    RETURN json_build_object('success',false,'active',false,'is_admin',false,
      'is_permanent',false,'email',v_email,'expires_at',NULL,'edition',v_edition,
      'message','Tài khoản SĐT chưa có bản quyền hợp lệ.');
  END IF;

  SELECT el.expires_at INTO v_license
  FROM public.email_licenses el
  WHERE el.user_id=auth.uid() AND el.active=true
    AND (el.expires_at IS NULL OR el.expires_at>now());
  IF FOUND THEN
    RETURN json_build_object('success',true,'active',true,'is_admin',false,
      'is_permanent',v_license.expires_at IS NULL,'email',v_email,
      'expires_at',v_license.expires_at,'edition',v_edition,'message','License còn hạn');
  END IF;

  SELECT l.expires_at INTO v_license
  FROM public.phone_auth_accounts pa
  JOIN public.licenses l ON l.user_id=pa.user_id
  WHERE pa.user_id=auth.uid() AND pa.status='approved' AND l.active=true
    AND (l.expires_at IS NULL OR l.expires_at>now());
  IF FOUND THEN
    RETURN json_build_object('success',true,'active',true,'is_admin',false,
      'is_permanent',v_license.expires_at IS NULL,'email',v_email,
      'expires_at',v_license.expires_at,'edition',v_edition,'message','Phone license còn hạn');
  END IF;

  RETURN json_build_object('success',false,'active',false,'is_admin',false,
    'is_permanent',false,'email',v_email,'expires_at',NULL,'edition',v_edition,
    'message','Tài khoản chưa có bản quyền.');
END;
$function$;
