// MTU Space Alumni Service.
// Enforces clear separation from Student Space and NEVER auto-verifies alumni based on graduation year.
// Reads/writes Supabase tables created by `20270102000000_mtu_alumni_and_notifications.sql`,
// with honest local-session fallback when the migration has not been applied yet.

import { supabase } from "@/integrations/supabase/client";

export type AlumniRole =
  | "alumni_member"
  | "verified_alumni"
  | "alumni_moderator"
  | "alumni_admin"
  | "mtu_space_admin";

export type VerificationStatus = "unverified" | "pending" | "verified" | "rejected";

export interface AlumniProfile {
  user_id: string;
  display_name: string;
  handle: string;
  avatar_url?: string | null;
  graduation_year: number | null;
  department: string;
  company: string;
  role_title: string;
  location: string;
  bio: string;
  linkedin_url?: string;
  open_to_mentorship: boolean;
  show_in_directory: boolean;
  show_company: boolean;
  show_location: boolean;
  verification_status: VerificationStatus;
  verification_note?: string;
  alumni_role: AlumniRole;
  updated_at: string;
}

export interface AlumniDiscussion {
  id: string;
  author_id: string;
  author_name: string;
  author_verified: boolean;
  category: "General" | "Career" | "Campus Memories" | "Mentorship" | "Chapters";
  title: string;
  body: string;
  likes_count: number;
  replies_count: number;
  created_at: string;
}

export interface AlumniEvent {
  id: string;
  title: string;
  description: string;
  location: string;
  starts_at: string;
  event_type: "Reunion" | "Webinar" | "Networking" | "Homecoming";
  host_name: string;
  rsvp_count: number;
  user_rsvped: boolean;
}

export interface AlumniOpportunity {
  id: string;
  author_id: string;
  author_name: string;
  author_verified: boolean;
  kind: "job" | "internship" | "mentorship" | "scholarship";
  title: string;
  organization: string;
  location: string;
  apply_url: string;
  description: string;
  created_at: string;
}

const LOCAL_PROFILES_KEY = "flick:mtu_alumni_profiles_v1";
const LOCAL_DISCUSSIONS_KEY = "flick:mtu_alumni_discussions_v1";
const LOCAL_EVENTS_KEY = "flick:mtu_alumni_events_v1";
const LOCAL_OPPS_KEY = "flick:mtu_alumni_opps_v1";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, val: T) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

type LooseClient = {
  from: (t: string) => {
    select: (cols: string) => {
      eq: (k: string, v: unknown) => {
        order?: (c: string, o?: { ascending?: boolean }) => Promise<{ data: Record<string, unknown>[] | null; error: unknown }>;
        maybeSingle?: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
      } & Promise<{ data: Record<string, unknown>[] | null; error: unknown }>;
      order: (c: string, o?: { ascending?: boolean }) => {
        limit: (n: number) => Promise<{ data: Record<string, unknown>[] | null; error: unknown }>;
      };
    };
    upsert: (row: Record<string, unknown>, opts?: { onConflict?: string }) => Promise<{ error: unknown }>;
    insert: (row: Record<string, unknown>) => Promise<{ error: unknown }>;
    delete: () => {
      eq: (k1: string, v1: unknown) => {
        eq: (k2: string, v2: unknown) => Promise<{ error: unknown }>;
      };
    };
  };
};

const sb = supabase as unknown as LooseClient;

export const SEEDED_ALUMNI_EVENTS: AlumniEvent[] = [];

export async function fetchAlumniDirectory(): Promise<{ items: AlumniProfile[]; source: "supabase" | "local" }> {
  try {
    const { data, error } = await sb
      .from("mtu_alumni_profiles")
      .select("*")
      .eq("show_in_directory", true);
    if (!error && Array.isArray(data)) {
      return {
        items: data.map((r) => ({
          user_id: String(r.user_id),
          display_name: String(r.display_name || "Alumni Member"),
          handle: String(r.handle || "alumni"),
          avatar_url: r.avatar_url ? String(r.avatar_url) : null,
          graduation_year: typeof r.graduation_year === "number" ? r.graduation_year : null,
          department: String(r.department || ""),
          company: r.show_company === false ? "" : String(r.company || ""),
          role_title: String(r.role_title || ""),
          location: r.show_location === false ? "" : String(r.location || ""),
          bio: String(r.bio || ""),
          linkedin_url: r.linkedin_url ? String(r.linkedin_url) : "",
          open_to_mentorship: Boolean(r.open_to_mentorship),
          show_in_directory: true,
          show_company: r.show_company !== false,
          show_location: r.show_location !== false,
          verification_status: (["unverified", "pending", "verified", "rejected"].includes(String(r.verification_status))
            ? String(r.verification_status)
            : "unverified") as VerificationStatus,
          verification_note: r.verification_note ? String(r.verification_note) : undefined,
          alumni_role: (["alumni_member", "verified_alumni", "alumni_moderator", "alumni_admin", "mtu_space_admin"].includes(
            String(r.alumni_role)
          )
            ? String(r.alumni_role)
            : "alumni_member") as AlumniRole,
          updated_at: String(r.updated_at || new Date().toISOString()),
        })),
        source: "supabase",
      };
    }
  } catch {}
  const local = readJson<AlumniProfile[]>(LOCAL_PROFILES_KEY, []);
  return {
    items: local
      .filter((p) => p.show_in_directory)
      .map((p) => ({
        ...p,
        company: p.show_company ? p.company : "",
        location: p.show_location ? p.location : "",
      })),
    source: "local",
  };
}

export async function upsertMyAlumniProfile(
  draft: Omit<AlumniProfile, "verification_status" | "alumni_role" | "updated_at"> & {
    requestVerification?: boolean;
    verificationNote?: string;
  }
): Promise<{ profile: AlumniProfile; persistedRemote: boolean }> {
  // CRITICAL: Never auto-verify purely based on graduation year.
  // Existing verified status is preserved; new requests strictly move to "pending" for admin review.
  const existingLocal = readJson<AlumniProfile[]>(LOCAL_PROFILES_KEY, []).find(
    (p) => p.user_id === draft.user_id
  );
  const nextStatus: VerificationStatus =
    existingLocal?.verification_status === "verified"
      ? "verified"
      : draft.requestVerification
      ? "pending"
      : existingLocal?.verification_status ?? "unverified";
  const nextRole: AlumniRole = existingLocal?.alumni_role ?? "alumni_member";

  const saved: AlumniProfile = {
    user_id: draft.user_id,
    display_name: draft.display_name,
    handle: draft.handle,
    avatar_url: draft.avatar_url ?? null,
    graduation_year: draft.graduation_year,
    department: draft.department,
    company: draft.company,
    role_title: draft.role_title,
    location: draft.location,
    bio: draft.bio,
    linkedin_url: draft.linkedin_url ?? "",
    open_to_mentorship: draft.open_to_mentorship,
    show_in_directory: draft.show_in_directory,
    show_company: draft.show_company,
    show_location: draft.show_location,
    verification_status: nextStatus,
    verification_note: draft.verificationNote ?? existingLocal?.verification_note,
    alumni_role: nextRole,
    updated_at: new Date().toISOString(),
  };

  let persistedRemote = false;
  try {
    const { error } = await sb.from("mtu_alumni_profiles").upsert(
      {
        user_id: saved.user_id,
        display_name: saved.display_name,
        handle: saved.handle,
        avatar_url: saved.avatar_url,
        graduation_year: saved.graduation_year,
        department: saved.department,
        company: saved.company,
        role_title: saved.role_title,
        location: saved.location,
        bio: saved.bio,
        linkedin_url: saved.linkedin_url,
        open_to_mentorship: saved.open_to_mentorship,
        show_in_directory: saved.show_in_directory,
        show_company: saved.show_company,
        show_location: saved.show_location,
        verification_note: saved.verification_note ?? null,
        // Never allow client to set verification_status='verified' or elevate alumni_role
        ...(draft.requestVerification && nextStatus === "pending" ? { verification_status: "pending" } : {}),
        updated_at: saved.updated_at,
      },
      { onConflict: "user_id" }
    );
    persistedRemote = !error;
  } catch {}

  const list = readJson<AlumniProfile[]>(LOCAL_PROFILES_KEY, []).filter((p) => p.user_id !== saved.user_id);
  writeJson(LOCAL_PROFILES_KEY, [saved, ...list]);
  return { profile: saved, persistedRemote };
}

export async function fetchAlumniDiscussions(): Promise<AlumniDiscussion[]> {
  try {
    const { data, error } = await sb
      .from("mtu_alumni_discussions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(40);
    if (!error && Array.isArray(data)) {
      return data.map((r) => ({
        id: String(r.id),
        author_id: String(r.author_id),
        author_name: String(r.author_name || "Alumni Member"),
        author_verified: Boolean(r.author_verified),
        category: (r.category as AlumniDiscussion["category"]) || "General",
        title: String(r.title || ""),
        body: String(r.body || ""),
        likes_count: Number(r.likes_count || 0),
        replies_count: Number(r.replies_count || 0),
        created_at: String(r.created_at || new Date().toISOString()),
      }));
    }
  } catch {}
  return readJson<AlumniDiscussion[]>(LOCAL_DISCUSSIONS_KEY, []);
}

export async function createAlumniDiscussion(
  input: Omit<AlumniDiscussion, "id" | "likes_count" | "replies_count" | "created_at">
): Promise<AlumniDiscussion> {
  const item: AlumniDiscussion = {
    ...input,
    id: `disc-${crypto.randomUUID()}`,
    likes_count: 0,
    replies_count: 0,
    created_at: new Date().toISOString(),
  };
  try {
    await sb.from("mtu_alumni_discussions").insert({
      author_id: item.author_id,
      author_name: item.author_name,
      category: item.category,
      title: item.title,
      body: item.body,
    });
  } catch {}
  const list = readJson<AlumniDiscussion[]>(LOCAL_DISCUSSIONS_KEY, []);
  writeJson(LOCAL_DISCUSSIONS_KEY, [item, ...list]);
  return item;
}

export async function fetchAlumniEvents(userId?: string | null): Promise<AlumniEvent[]> {
  try {
    const { data, error } = await sb
      .from("mtu_alumni_events")
      .select("*")
      .order("starts_at", { ascending: true })
      .limit(30);
    if (!error && Array.isArray(data)) {
      let rsvpedIds = new Set<string>();
      if (userId) {
        const rRes = await sb.from("mtu_alumni_event_rsvps").select("event_id").eq("user_id", userId);
        if (!rRes.error && Array.isArray(rRes.data)) {
          rsvpedIds = new Set(rRes.data.map((x) => String(x.event_id)));
        }
      }
      return data.map((r) => ({
        id: String(r.id),
        title: String(r.title || ""),
        description: String(r.description || ""),
        location: String(r.location || ""),
        starts_at: String(r.starts_at || new Date().toISOString()),
        event_type: (r.event_type as AlumniEvent["event_type"]) || "Networking",
        host_name: String(r.host_name || "MTU Alumni Office"),
        rsvp_count: Number(r.rsvp_count || 0),
        user_rsvped: rsvpedIds.has(String(r.id)),
      }));
    }
  } catch {}
  return readJson<AlumniEvent[]>(LOCAL_EVENTS_KEY, SEEDED_ALUMNI_EVENTS);
}

export async function toggleEventRsvp(eventId: string, userId: string, join: boolean): Promise<void> {
  try {
    if (join) {
      await sb.from("mtu_alumni_event_rsvps").insert({ event_id: eventId, user_id: userId });
    } else {
      await sb.from("mtu_alumni_event_rsvps").delete().eq("event_id", eventId).eq("user_id", userId);
    }
  } catch {}
  const list = readJson<AlumniEvent[]>(LOCAL_EVENTS_KEY, []).map((ev) =>
    ev.id === eventId
      ? { ...ev, user_rsvped: join, rsvp_count: Math.max(0, ev.rsvp_count + (join ? 1 : -1)) }
      : ev
  );
  writeJson(LOCAL_EVENTS_KEY, list);
}

export async function fetchAlumniOpportunities(): Promise<AlumniOpportunity[]> {
  try {
    const { data, error } = await sb
      .from("mtu_alumni_opportunities")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);
    if (!error && Array.isArray(data)) {
      return data.map((r) => ({
        id: String(r.id),
        author_id: String(r.author_id),
        author_name: String(r.author_name || "Alumni Member"),
        author_verified: Boolean(r.author_verified),
        kind: (r.kind as AlumniOpportunity["kind"]) || "job",
        title: String(r.title || ""),
        organization: String(r.organization || ""),
        location: String(r.location || ""),
        apply_url: String(r.apply_url || ""),
        description: String(r.description || ""),
        created_at: String(r.created_at || new Date().toISOString()),
      }));
    }
  } catch {}
  return readJson<AlumniOpportunity[]>(LOCAL_OPPS_KEY, []);
}

export async function createAlumniOpportunity(
  input: Omit<AlumniOpportunity, "id" | "created_at">
): Promise<AlumniOpportunity> {
  const safeUrl = /^https?:\/\//i.test(input.apply_url.trim()) ? input.apply_url.trim() : "";
  const item: AlumniOpportunity = {
    ...input,
    apply_url: safeUrl,
    id: `opp-${crypto.randomUUID()}`,
    created_at: new Date().toISOString(),
  };
  try {
    await sb.from("mtu_alumni_opportunities").insert({
      author_id: item.author_id,
      author_name: item.author_name,
      kind: item.kind,
      title: item.title,
      organization: item.organization,
      location: item.location,
      apply_url: item.apply_url,
      description: item.description,
    });
  } catch {}
  const list = readJson<AlumniOpportunity[]>(LOCAL_OPPS_KEY, []);
  writeJson(LOCAL_OPPS_KEY, [item, ...list]);
  return item;
}
