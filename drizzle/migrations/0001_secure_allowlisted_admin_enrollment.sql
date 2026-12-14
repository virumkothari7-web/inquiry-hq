CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  normalized_email text;
  display_label text;
BEGIN
  normalized_email := lower(trim(coalesce(NEW.email, '')));
  display_label := left(trim(coalesce(NEW.raw_user_meta_data ->> 'display_name', split_part(normalized_email, '@', 1), '')), 100);

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, display_label)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_admin_for_allowlisted_verified_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  normalized_email text;
  approved_email text;
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  normalized_email := lower(trim(coalesce(NEW.email, '')));
  IF normalized_email = '' THEN
    RETURN NEW;
  END IF;

  DELETE FROM public.admin_allowlist
  WHERE email = normalized_email
  RETURNING email INTO approved_email;

  IF FOUND THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin'::public.app_role)
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.grant_admin_for_allowlisted_verified_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_assign_allowlisted_admin ON auth.users;
CREATE TRIGGER on_auth_user_created_assign_allowlisted_admin
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.grant_admin_for_allowlisted_verified_user();

DROP TRIGGER IF EXISTS on_auth_user_confirmed_assign_allowlisted_admin ON auth.users;
CREATE TRIGGER on_auth_user_confirmed_assign_allowlisted_admin
  AFTER UPDATE OF email, email_confirmed_at ON auth.users
  FOR EACH ROW
  WHEN (NEW.email_confirmed_at IS NOT NULL AND (OLD.email_confirmed_at IS DISTINCT FROM NEW.email_confirmed_at OR OLD.email IS DISTINCT FROM NEW.email))
  EXECUTE FUNCTION public.grant_admin_for_allowlisted_verified_user();