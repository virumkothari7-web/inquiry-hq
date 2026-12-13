CREATE TYPE public.app_role AS ENUM ('admin', 'moderator', 'user');
CREATE TYPE public.inquiry_status AS ENUM ('pending', 'in_progress', 'resolved');

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 100),
  avatar_url text CHECK (avatar_url IS NULL OR char_length(avatar_url) <= 2048),
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read their own profile" ON public.profiles FOR SELECT TO authenticated USING ((select auth.uid()) = id);
CREATE POLICY "Users update their own profile" ON public.profiles FOR UPDATE TO authenticated USING ((select auth.uid()) = id) WITH CHECK ((select auth.uid()) = id);

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE INDEX user_roles_user_id_idx ON public.user_roles (user_id);

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  );
$$;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
CREATE POLICY "Users read their own role rows" ON public.user_roles FOR SELECT TO authenticated USING ((select auth.uid()) = user_id OR (select public.has_role((select auth.uid()), 'admin'::public.app_role)));

CREATE TABLE public.admin_allowlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND char_length(email) <= 255),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.admin_allowlist TO service_role;
ALTER TABLE public.admin_allowlist ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  normalized_email text;
  display_label text;
  approved_email text;
BEGIN
  normalized_email := lower(trim(coalesce(NEW.email, '')));
  display_label := left(trim(coalesce(NEW.raw_user_meta_data ->> 'display_name', split_part(normalized_email, '@', 1), '')), 100);

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, display_label)
  ON CONFLICT (id) DO NOTHING;

  IF normalized_email <> '' THEN
    DELETE FROM public.admin_allowlist WHERE email = normalized_email RETURNING email INTO approved_email;
    IF FOUND THEN
      INSERT INTO public.user_roles (user_id, role)
      VALUES (NEW.id, 'admin'::public.app_role)
      ON CONFLICT (user_id, role) DO NOTHING;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER on_auth_user_created_inquiry_hq
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

CREATE TABLE public.inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code text NOT NULL UNIQUE CHECK (request_code ~ '^IHQ-[0-9]{4}-[A-F0-9]{8}$'),
  tracking_token_hash text NOT NULL UNIQUE CHECK (tracking_token_hash ~ '^[A-F0-9]{64}$'),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 100),
  email text NOT NULL CHECK (char_length(email) <= 254),
  category text NOT NULL CHECK (category IN ('Product feedback', 'Billing', 'Account access', 'Technical issue', 'Partnership', 'Other')),
  subject text NOT NULL CHECK (char_length(trim(subject)) BETWEEN 1 AND 140),
  message text NOT NULL CHECK (char_length(trim(message)) BETWEEN 10 AND 5000),
  status public.inquiry_status NOT NULL DEFAULT 'pending',
  public_response text CHECK (public_response IS NULL OR char_length(public_response) <= 5000),
  responded_at timestamptz,
  internal_notes text CHECK (internal_notes IS NULL OR char_length(internal_notes) <= 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
GRANT SELECT, UPDATE ON public.inquiries TO authenticated;
GRANT ALL ON public.inquiries TO service_role;
ALTER TABLE public.inquiries ENABLE ROW LEVEL SECURITY;
CREATE INDEX inquiries_created_at_idx ON public.inquiries (created_at DESC);
CREATE INDEX inquiries_status_created_at_idx ON public.inquiries (status, created_at DESC);
CREATE POLICY "Administrators read inquiries" ON public.inquiries FOR SELECT TO authenticated USING ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "Administrators update inquiries" ON public.inquiries FOR UPDATE TO authenticated USING ((select public.has_role((select auth.uid()), 'admin'::public.app_role))) WITH CHECK ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));

CREATE TABLE public.inquiry_rate_limits (
  key_hash text NOT NULL CHECK (key_hash ~ '^[A-F0-9]{64}$'),
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (key_hash, window_start)
);
GRANT ALL ON public.inquiry_rate_limits TO service_role;
ALTER TABLE public.inquiry_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_inquiry_rate_limit(_key_hash text, _limit integer, _window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  resulting_count integer;
  window_floor timestamptz;
BEGIN
  IF _key_hash !~ '^[A-F0-9]{64}$' OR _limit < 1 OR _limit > 100 OR _window_seconds < 1 OR _window_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid rate limit parameters';
  END IF;

  window_floor := to_timestamp(
    floor(extract(epoch FROM statement_timestamp()) / _window_seconds) * _window_seconds
  );

  INSERT INTO public.inquiry_rate_limits (key_hash, window_start, request_count)
  VALUES (_key_hash, window_floor, 1)
  ON CONFLICT (key_hash, window_start) DO UPDATE
    SET request_count = public.inquiry_rate_limits.request_count + 1
    WHERE public.inquiry_rate_limits.request_count < _limit
  RETURNING request_count INTO resulting_count;

  RETURN resulting_count IS NOT NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.consume_inquiry_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_inquiry_rate_limit(text, integer, integer) TO service_role;