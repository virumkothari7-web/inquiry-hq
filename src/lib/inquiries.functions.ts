import { createServerFn } from "@tanstack/react-start";
import { getRequest, getRequestIP, setResponseHeader } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database, Tables } from "@/integrations/supabase/types";
import {
  adminProfileUpdateSchema,
  inquiryFormSchema,
  inquiryListSchema,
  inquiryTrackingSchema,
  inquiryUpdateSchema,
} from "@/lib/inquiry-core";

type Inquiry = Tables<"inquiries">;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

async function enforceRateLimit(
  supabaseAdmin: Awaited<ReturnType<typeof getAdminClient>>,
  scope: "submit" | "track",
  limit: number,
): Promise<boolean> {
  const secret = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) return false;

  const request = getRequest();
  const forwardedIp = getRequestIP({ xForwardedFor: true });
  const ip = forwardedIp ?? request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip") ?? "unknown";
  const keyHash = await sha256Hex(`${secret}:${scope}:${ip}`);
  const { data, error } = await supabaseAdmin.rpc("consume_inquiry_rate_limit", {
    _key_hash: keyHash,
    _limit: limit,
    _window_seconds: 900,
  });
  return !error && data === true;
}

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function assertAdmin(supabase: SupabaseClient<Database>, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error || data !== true) throw new Error("Administrator access required");
}

export const createInquiry = createServerFn({ method: "POST" })
  .inputValidator((input) => inquiryFormSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (data.website.trim().length > 0) return { ok: false as const, reason: "rejected" as const };

    const supabaseAdmin = await getAdminClient();
    if (!(await enforceRateLimit(supabaseAdmin, "submit", 4))) {
      return { ok: false as const, reason: "rate_limit" as const };
    }

    const trackingKey = randomHex(32);
    const trackingTokenHash = await sha256Hex(trackingKey);
    const year = new Date().getUTCFullYear();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const requestCode = `IHQ-${year}-${randomHex(4)}`;
      const { data: created, error } = await supabaseAdmin
        .from("inquiries")
        .insert({
          request_code: requestCode,
          tracking_token_hash: trackingTokenHash,
          name: data.name,
          email: data.email.toLowerCase(),
          category: data.category,
          subject: data.subject,
          message: data.message,
        })
        .select("request_code, created_at")
        .single();

      if (!error && created) {
        return {
          ok: true as const,
          requestCode: created.request_code,
          trackingKey,
          createdAt: created.created_at,
        };
      }
      if (error?.code !== "23505" || attempt === 2) {
        return { ok: false as const, reason: "unavailable" as const };
      }
    }

    return { ok: false as const, reason: "unavailable" as const };
  });

export const trackInquiry = createServerFn({ method: "POST" })
  .inputValidator((input) => inquiryTrackingSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const supabaseAdmin = await getAdminClient();
    if (!(await enforceRateLimit(supabaseAdmin, "track", 20))) {
      return { ok: false as const, reason: "not_found" as const };
    }

    const trackingTokenHash = await sha256Hex(data.trackingKey);
    const { data: inquiry, error } = await supabaseAdmin
      .from("inquiries")
      .select("request_code, category, status, created_at, updated_at, public_response, responded_at")
      .eq("request_code", data.requestCode)
      .eq("tracking_token_hash", trackingTokenHash)
      .maybeSingle();

    if (error || !inquiry) return { ok: false as const, reason: "not_found" as const };
    return { ok: true as const, inquiry };
  });

export const listInquiries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => inquiryListSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    setResponseHeader("Cache-Control", "private, no-store");

    let query = context.supabase
      .from("inquiries")
      .select("id, request_code, name, email, category, subject, message, status, created_at, updated_at, public_response, responded_at, internal_notes, resolved_at")
      .order("created_at", { ascending: false })
      .limit(100);

    if (data.status !== "all") query = query.eq("status", data.status);
    const { data: inquiries, error } = await query;
    if (error) throw new Error("Could not load inquiries");

    const search = data.search.toLocaleLowerCase();
    const visible = (inquiries ?? []).filter((item) =>
      search.length === 0 ||
      [item.request_code, item.name, item.email, item.subject, item.category].some((value) =>
        value.toLocaleLowerCase().includes(search),
      ),
    );
    return visible as Inquiry[];
  });

export const getInquiryAnalytics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    setResponseHeader("Cache-Control", "private, no-store");

    const countFor = async (status?: Inquiry["status"]) => {
      let query = context.supabase.from("inquiries").select("id", { count: "exact", head: true });
      if (status) query = query.eq("status", status);
      const { count, error } = await query;
      if (error) throw new Error("Could not load inquiry totals");
      return count ?? 0;
    };

    const [total, pending, inProgress, resolved] = await Promise.all([
      countFor(),
      countFor("pending"),
      countFor("in_progress"),
      countFor("resolved"),
    ]);
    return { total, pending, inProgress, resolved };
  });

export const updateInquiry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => inquiryUpdateSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    setResponseHeader("Cache-Control", "private, no-store");
    const now = new Date().toISOString();
    const { data: inquiry, error } = await context.supabase
      .from("inquiries")
      .update({
        status: data.status,
        public_response: data.publicResponse || null,
        responded_at: data.publicResponse.length > 0 ? now : null,
        internal_notes: data.internalNotes || null,
        updated_at: now,
        resolved_at: data.status === "resolved" ? now : null,
      })
      .eq("id", data.id)
      .select("id, request_code, name, email, category, subject, message, status, created_at, updated_at, public_response, responded_at, internal_notes, resolved_at")
      .single();

    if (error || !inquiry) throw new Error("Could not save this inquiry");
    return inquiry as Inquiry;
  });

export const getAdminProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    setResponseHeader("Cache-Control", "private, no-store");
    const [{ data: profile, error: profileError }, { data: roles, error: rolesError }] = await Promise.all([
      context.supabase.from("profiles").select("display_name, avatar_url, preferences").eq("id", context.userId).single(),
      context.supabase.from("user_roles").select("role").eq("user_id", context.userId),
    ]);
    if (profileError || rolesError || !profile) throw new Error("Could not load administrator profile");

    const preferences = profile.preferences;
    const savedPreferences = typeof preferences === "object" && preferences !== null && !Array.isArray(preferences)
      ? preferences
      : {};
    return {
      displayName: profile.display_name,
      avatarUrl: profile.avatar_url ?? "",
      roles: (roles ?? []).map((item) => item.role),
      preferences: {
        compactInbox: savedPreferences["compactInbox"] === true,
        showResolved: savedPreferences["showResolved"] !== false,
      },
    };
  });

export const updateAdminProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => adminProfileUpdateSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    setResponseHeader("Cache-Control", "private, no-store");
    const { error } = await context.supabase
      .from("profiles")
      .update({
        display_name: data.displayName,
        avatar_url: data.avatarUrl || null,
        preferences: data.preferences,
        updated_at: new Date().toISOString(),
      })
      .eq("id", context.userId);
    if (error) throw new Error("Could not save administrator profile");
    return { ok: true as const };
  });