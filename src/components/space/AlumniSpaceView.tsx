import { useEffect, useState } from "react";
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  GraduationCap,
  MapPin,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  Users,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import {
  createAlumniDiscussion,
  createAlumniOpportunity,
  fetchAlumniDirectory,
  fetchAlumniDiscussions,
  fetchAlumniEvents,
  fetchAlumniOpportunities,
  toggleEventRsvp,
  upsertMyAlumniProfile,
  type AlumniDiscussion,
  type AlumniEvent,
  type AlumniOpportunity,
  type AlumniProfile,
} from "@/lib/space/alumniService";

type AlumniSection = "overview" | "directory" | "discussions" | "events" | "opportunities" | "profile";

export function AlumniSpaceView() {
  const { user, profile } = useAuth();
  const [section, setSection] = useState<AlumniSection>("overview");
  const [directory, setDirectory] = useState<AlumniProfile[]>([]);
  const [dirSource, setDirSource] = useState<"supabase" | "local">("local");
  const [discussions, setDiscussions] = useState<AlumniDiscussion[]>([]);
  const [events, setEvents] = useState<AlumniEvent[]>([]);
  const [opportunities, setOpportunities] = useState<AlumniOpportunity[]>([]);
  const [query, setQuery] = useState("");
  const [mentorsOnly, setMentorsOnly] = useState(false);

  // New discussion draft
  const [discTitle, setDiscTitle] = useState("");
  const [discBody, setDiscBody] = useState("");
  const [discCat, setDiscCat] = useState<AlumniDiscussion["category"]>("Career");

  // New opportunity draft
  const [oppKind, setOppKind] = useState<AlumniOpportunity["kind"]>("job");
  const [oppTitle, setOppTitle] = useState("");
  const [oppOrg, setOppOrg] = useState("");
  const [oppLocation, setOppLocation] = useState("");
  const [oppUrl, setOppUrl] = useState("");
  const [oppDesc, setOppDesc] = useState("");

  // My alumni profile draft
  const [gradYear, setGradYear] = useState("");
  const [department, setDepartment] = useState("");
  const [company, setCompany] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [location, setLocation] = useState("");
  const [bio, setBio] = useState("");
  const [openMentorship, setOpenMentorship] = useState(true);
  const [showInDir, setShowInDir] = useState(true);
  const [showCompany, setShowCompany] = useState(true);
  const [showLocation, setShowLocation] = useState(true);
  const [verNote, setVerNote] = useState("");
  const [myStatus, setMyStatus] = useState<AlumniProfile["verification_status"]>("unverified");

  useEffect(() => {
    void (async () => {
      const [d, dis, ev, opp] = await Promise.all([
        fetchAlumniDirectory(),
        fetchAlumniDiscussions(),
        fetchAlumniEvents(user?.id),
        fetchAlumniOpportunities(),
      ]);
      setDirectory(d.items);
      setDirSource(d.source);
      setDiscussions(dis);
      setEvents(ev);
      setOpportunities(opp);

      const mine = d.items.find((p) => p.user_id === user?.id);
      if (mine) {
        setGradYear(mine.graduation_year ? String(mine.graduation_year) : "");
        setDepartment(mine.department);
        setCompany(mine.company);
        setRoleTitle(mine.role_title);
        setLocation(mine.location);
        setBio(mine.bio);
        setOpenMentorship(mine.open_to_mentorship);
        setShowInDir(mine.show_in_directory);
        setShowCompany(mine.show_company);
        setShowLocation(mine.show_location);
        setMyStatus(mine.verification_status);
      }
    })();
  }, [user?.id]);

  const filteredDirectory = directory.filter((p) => {
    if (mentorsOnly && !p.open_to_mentorship) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      p.display_name.toLowerCase().includes(q) ||
      p.department.toLowerCase().includes(q) ||
      p.company.toLowerCase().includes(q) ||
      String(p.graduation_year || "").includes(q)
    );
  });

  const handleSaveProfile = async (requestVerification: boolean) => {
    if (!user) {
      toast.error("Please sign in to save your alumni profile.");
      return;
    }
    const yearNum = gradYear.trim() ? parseInt(gradYear.trim(), 10) : null;
    if (yearNum !== null && (Number.isNaN(yearNum) || yearNum < 1950 || yearNum > 2035)) {
      toast.error("Enter a valid graduation year.");
      return;
    }
    const res = await upsertMyAlumniProfile({
      user_id: user.id,
      display_name: profile?.display_name || profile?.handle || "Alumni Member",
      handle: profile?.handle || "alumni",
      avatar_url: profile?.avatar_url,
      graduation_year: yearNum,
      department: department.trim(),
      company: company.trim(),
      role_title: roleTitle.trim(),
      location: location.trim(),
      bio: bio.trim(),
      open_to_mentorship: openMentorship,
      show_in_directory: showInDir,
      show_company: showCompany,
      show_location: showLocation,
      requestVerification,
      verificationNote: verNote.trim(),
    });
    setMyStatus(res.profile.verification_status);
    setDirectory((prev) => {
      const rest = prev.filter((p) => p.user_id !== res.profile.user_id);
      return res.profile.show_in_directory ? [res.profile, ...rest] : rest;
    });
    toast.success(
      requestVerification
        ? "Verification request submitted for admin review (not auto-verified)."
        : res.persistedRemote
        ? "Alumni profile saved."
        : "Saved locally. Run the Supabase migration for shared cloud sync."
    );
  };

  const handlePostDiscussion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !discTitle.trim() || !discBody.trim()) return;
    const item = await createAlumniDiscussion({
      author_id: user.id,
      author_name: profile?.display_name || profile?.handle || "Alumni Member",
      author_verified: myStatus === "verified",
      category: discCat,
      title: discTitle.trim(),
      body: discBody.trim(),
    });
    setDiscussions((prev) => [item, ...prev]);
    setDiscTitle("");
    setDiscBody("");
    toast.success("Discussion posted to MTU Alumni Space.");
  };

  const handlePostOpportunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !oppTitle.trim() || !oppOrg.trim()) return;
    const item = await createAlumniOpportunity({
      author_id: user.id,
      author_name: profile?.display_name || profile?.handle || "Alumni Member",
      author_verified: myStatus === "verified",
      kind: oppKind,
      title: oppTitle.trim(),
      organization: oppOrg.trim(),
      location: oppLocation.trim(),
      apply_url: oppUrl.trim(),
      description: oppDesc.trim(),
    });
    setOpportunities((prev) => [item, ...prev]);
    setOppTitle("");
    setOppOrg("");
    setOppLocation("");
    setOppUrl("");
    setOppDesc("");
    toast.success("Opportunity shared with the Alumni community.");
  };

  const navItems: { id: AlumniSection; label: string; icon: typeof GraduationCap }[] = [
    { id: "overview", label: "Overview", icon: GraduationCap },
    { id: "directory", label: "Directory", icon: Users },
    { id: "discussions", label: "Discussions", icon: MessageSquare },
    { id: "events", label: "Events", icon: Calendar },
    { id: "opportunities", label: "Opportunities", icon: Briefcase },
    { id: "profile", label: "Profile & Verification", icon: ShieldCheck },
  ];

  return (
    <div className="space-y-6">
      {/* Alumni Identity Banner — clearly separated from Student Space */}
      <div className="rounded-3xl border border-sky-500/30 bg-gradient-to-br from-sky-950/60 via-zinc-900/90 to-zinc-950 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sky-400 text-xs font-bold uppercase tracking-widest">
              <GraduationCap className="w-4 h-4" />
              <span>MTU Space · Alumni Network</span>
            </div>
            <h2 className="text-2xl font-display font-bold text-white">
              Graduates, Mentorship &amp; Chapters
            </h2>
            <p className="text-sm text-zinc-400 max-w-2xl">
              Dedicated space for Mountain Top University alumni — separate from Student Space live rooms.
              Alumni verification is strictly reviewed by administrators and never auto-granted by graduation year.
            </p>
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-semibold">
            {myStatus === "verified" ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span className="text-emerald-300">Verified Alumni</span>
              </>
            ) : myStatus === "pending" ? (
              <>
                <Clock className="w-4 h-4 text-amber-400" />
                <span className="text-amber-300">Verification Pending</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4 text-zinc-400" />
                <span className="text-zinc-300">Unverified Member</span>
              </>
            )}
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="mt-5 flex items-center gap-1.5 overflow-x-auto pb-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition ${
                  active
                    ? "bg-sky-500 text-zinc-950 font-bold"
                    : "bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {dirSource === "local" && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Shared Alumni database tables are not active yet in this environment. Changes are stored locally in your browser until the SQL migration is applied in Supabase.
        </div>
      )}

      {/* OVERVIEW */}
      {section === "overview" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => setSection("directory")}
            className="text-left p-5 rounded-2xl bg-zinc-900/80 border border-white/10 hover:border-sky-500/40 transition"
          >
            <Users className="w-5 h-5 text-sky-400 mb-3" />
            <div className="text-2xl font-bold text-white">{directory.length}</div>
            <div className="text-xs text-zinc-400 mt-1">Alumni in privacy-filtered directory</div>
          </button>
          <button
            type="button"
            onClick={() => setSection("discussions")}
            className="text-left p-5 rounded-2xl bg-zinc-900/80 border border-white/10 hover:border-sky-500/40 transition"
          >
            <MessageSquare className="w-5 h-5 text-emerald-400 mb-3" />
            <div className="text-2xl font-bold text-white">{discussions.length}</div>
            <div className="text-xs text-zinc-400 mt-1">Active alumni discussions</div>
          </button>
          <button
            type="button"
            onClick={() => setSection("opportunities")}
            className="text-left p-5 rounded-2xl bg-zinc-900/80 border border-white/10 hover:border-sky-500/40 transition"
          >
            <Briefcase className="w-5 h-5 text-amber-400 mb-3" />
            <div className="text-2xl font-bold text-white">{opportunities.length}</div>
            <div className="text-xs text-zinc-400 mt-1">Jobs, mentorship &amp; opportunities</div>
          </button>
        </div>
      )}

      {/* DIRECTORY */}
      {section === "directory" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, department, company, or grad year..."
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-zinc-900 border border-white/10 text-sm text-white placeholder:text-zinc-500"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={mentorsOnly}
                onChange={(e) => setMentorsOnly(e.target.checked)}
                className="accent-sky-500"
              />
              Open to mentorship
            </label>
          </div>
          {filteredDirectory.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-zinc-900/60 p-8 text-center text-sm text-zinc-400">
              No alumni profiles match yet. Complete your entry in Profile &amp; Verification to appear in the directory.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredDirectory.map((p) => (
                <div key={p.user_id} className="p-4 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-white flex items-center gap-1.5">
                        <span>{p.display_name}</span>
                        {p.verification_status === "verified" && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        )}
                      </div>
                      <div className="text-xs text-zinc-400">
                        @{p.handle}
                        {p.graduation_year ? ` · Class of ${p.graduation_year}` : ""}
                        {p.department ? ` · ${p.department}` : ""}
                      </div>
                    </div>
                    {p.open_to_mentorship && (
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300">
                        Mentor
                      </span>
                    )}
                  </div>
                  {(p.role_title || p.company) && (
                    <div className="text-xs text-zinc-300">
                      {p.role_title}
                      {p.role_title && p.company ? " at " : ""}
                      {p.company}
                    </div>
                  )}
                  {p.location && (
                    <div className="text-xs text-zinc-500 flex items-center gap-1">
                      <MapPin className="w-3 h-3" /> {p.location}
                    </div>
                  )}
                  {p.bio && <p className="text-xs text-zinc-400 line-clamp-2">{p.bio}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* DISCUSSIONS */}
      {section === "discussions" && (
        <div className="space-y-4">
          <form onSubmit={handlePostDiscussion} className="p-4 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-sky-400">Start an Alumni Discussion</div>
            <div className="flex flex-wrap gap-2">
              {(["General", "Career", "Campus Memories", "Mentorship", "Chapters"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDiscCat(c)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                    discCat === c ? "bg-sky-500 text-zinc-950" : "bg-white/5 text-zinc-400"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={discTitle}
              onChange={(e) => setDiscTitle(e.target.value)}
              placeholder="Discussion title"
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white"
            />
            <textarea
              value={discBody}
              onChange={(e) => setDiscBody(e.target.value)}
              placeholder="Share advice, questions, or chapter updates..."
              rows={3}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white"
            />
            <button
              type="submit"
              disabled={!discTitle.trim() || !discBody.trim()}
              className="px-4 py-2 rounded-xl bg-sky-500 text-zinc-950 font-bold text-xs flex items-center gap-1.5 disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> Post Discussion
            </button>
          </form>

          {discussions.length === 0 ? (
            <div className="p-8 rounded-2xl border border-white/10 bg-zinc-900/60 text-center text-sm text-zinc-400">
              No discussions yet. Start the first conversation above.
            </div>
          ) : (
            <div className="space-y-3">
              {discussions.map((d) => (
                <article key={d.id} className="p-4 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span className="font-semibold text-sky-400">{d.category}</span>
                    <span>{new Date(d.created_at).toLocaleDateString()}</span>
                  </div>
                  <h4 className="font-bold text-white">{d.title}</h4>
                  <p className="text-sm text-zinc-300 whitespace-pre-wrap">{d.body}</p>
                  <div className="text-xs text-zinc-500 pt-1 flex items-center gap-1">
                    <span>By {d.author_name}</span>
                    {d.author_verified && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* EVENTS */}
      {section === "events" && (
        <div className="space-y-3">
          {events.length === 0 ? (
            <div className="p-8 rounded-2xl border border-white/10 bg-zinc-900/60 text-center text-sm text-zinc-400">
              No alumni events are scheduled right now. Official reunions, webinars, and homecoming events will appear here.
            </div>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="p-4 rounded-2xl bg-zinc-900/80 border border-white/10 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-[11px] font-bold uppercase text-sky-400">{ev.event_type}</div>
                  <h4 className="font-bold text-white">{ev.title}</h4>
                  <p className="text-xs text-zinc-400">{ev.description}</p>
                  <div className="text-xs text-zinc-500">
                    {new Date(ev.starts_at).toLocaleString()} · {ev.location} · {ev.rsvp_count} attending
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!user) return;
                    const next = !ev.user_rsvped;
                    await toggleEventRsvp(ev.id, user.id, next);
                    setEvents((prev) =>
                      prev.map((x) =>
                        x.id === ev.id
                          ? { ...x, user_rsvped: next, rsvp_count: Math.max(0, x.rsvp_count + (next ? 1 : -1)) }
                          : x
                      )
                    );
                    toast.success(next ? "RSVP confirmed" : "RSVP removed");
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-bold ${
                    ev.user_rsvped ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40" : "bg-sky-500 text-zinc-950"
                  }`}
                >
                  {ev.user_rsvped ? "Going" : "RSVP"}
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* OPPORTUNITIES */}
      {section === "opportunities" && (
        <div className="space-y-4">
          <form onSubmit={handlePostOpportunity} className="p-4 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-sky-400">Share a Job, Internship or Mentorship</div>
            <div className="flex flex-wrap gap-2">
              {(["job", "internship", "mentorship", "scholarship"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setOppKind(k)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize ${
                    oppKind === k ? "bg-sky-500 text-zinc-950" : "bg-white/5 text-zinc-400"
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <input value={oppTitle} onChange={(e) => setOppTitle(e.target.value)} placeholder="Title" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
              <input value={oppOrg} onChange={(e) => setOppOrg(e.target.value)} placeholder="Organization" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
              <input value={oppLocation} onChange={(e) => setOppLocation(e.target.value)} placeholder="Location / Remote" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
              <input value={oppUrl} onChange={(e) => setOppUrl(e.target.value)} placeholder="https:// application link" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            </div>
            <textarea value={oppDesc} onChange={(e) => setOppDesc(e.target.value)} placeholder="Short description..." rows={2} className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            <button type="submit" disabled={!oppTitle.trim() || !oppOrg.trim()} className="px-4 py-2 rounded-xl bg-sky-500 text-zinc-950 font-bold text-xs disabled:opacity-40">
              Publish Opportunity
            </button>
          </form>

          {opportunities.length === 0 ? (
            <div className="p-8 rounded-2xl border border-white/10 bg-zinc-900/60 text-center text-sm text-zinc-400">
              No opportunities posted yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {opportunities.map((o) => (
                <div key={o.id} className="p-4 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-2">
                  <div className="text-[10px] font-bold uppercase text-amber-400">{o.kind}</div>
                  <h4 className="font-bold text-white">{o.title}</h4>
                  <div className="text-xs text-zinc-400">{o.organization}{o.location ? ` · ${o.location}` : ""}</div>
                  {o.description && <p className="text-xs text-zinc-300">{o.description}</p>}
                  {o.apply_url && (
                    <a href={o.apply_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:underline">
                      Apply / Learn more <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PROFILE & VERIFICATION */}
      {section === "profile" && (
        <div className="p-5 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-4">
          <div>
            <h3 className="font-bold text-white text-base">Alumni Profile &amp; Verification</h3>
            <p className="text-xs text-zinc-400 mt-1">
              Graduation year alone never grants a verified badge. Requests enter manual review by MTU Alumni administrators.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input value={gradYear} onChange={(e) => setGradYear(e.target.value)} placeholder="Graduation year (e.g. 2022)" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            <input value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Department / Programme" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            <input value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} placeholder="Current role / title" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company / Organization" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="City / Country" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
            <input value={verNote} onChange={(e) => setVerNote(e.target.value)} placeholder="Verification reference (matric suffix / convocation year)" className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
          </div>
          <textarea value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Short alumni bio..." rows={3} className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-sm text-white" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-zinc-300">
            <label className="flex items-center gap-2"><input type="checkbox" checked={showInDir} onChange={(e) => setShowInDir(e.target.checked)} className="accent-sky-500" /> List me in the alumni directory</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={openMentorship} onChange={(e) => setOpenMentorship(e.target.checked)} className="accent-sky-500" /> Open to mentoring students &amp; grads</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={showCompany} onChange={(e) => setShowCompany(e.target.checked)} className="accent-sky-500" /> Show my company publicly</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={showLocation} onChange={(e) => setShowLocation(e.target.checked)} className="accent-sky-500" /> Show my location publicly</label>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <button type="button" onClick={() => void handleSaveProfile(false)} className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold">
              Save Profile
            </button>
            {myStatus !== "verified" && (
              <button type="button" onClick={() => void handleSaveProfile(true)} className="px-4 py-2 rounded-xl bg-sky-500 text-zinc-950 text-xs font-bold">
                Request Manual Verification
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
