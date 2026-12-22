import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Mail,
  Phone,
  Copy,
  Check,
  Maximize2,
  X,
  Download,
  ArrowUpRight,
  ArrowLeft,
} from "lucide-react";
import { toast } from "sonner";

const POSTER_SRC = "/assets/aistudio/Shadare_Emmanuel__Innovating_Tomorrow_e08641c9.png";
const CREATOR_EMAIL = "faratechinc@gmail.com";
const CREATOR_PHONE = "+234915630197";

const COMPETENCIES = [
  "Full-Stack Development",
  "Cloud Computing",
  "Cybersecurity",
  "Penetration Testing",
  "Software Engineering",
  "Artificial Intelligence",
  "System Architecture",
  "Database Management",
  "Web & Mobile Applications",
  "Product Development",
  "Digital Transformation",
  "Strategic Leadership",
  "Innovation Management",
  "Problem Solving",
  "Project Management",
  "Entrepreneurial Leadership",
];

const TOOLS = [
  "HTML5",
  "CSS3",
  "JavaScript",
  "React",
  "Next.js",
  "Node.js",
  "Python",
  "AWS",
  "Docker",
  "Git",
];

const BUILT_ON_FLICK = [
  {
    index: "01",
    title: "Real-Time Messaging & Stories",
    detail: "Fast disappearing chats, voice notes, typing presence, and stories across web, desktop, and mobile.",
  },
  {
    index: "02",
    title: "Institutional News Wire",
    detail: "Verified campus and organization bulletins kept separate from personal notifications with topic filters.",
  },
  {
    index: "03",
    title: "Anonymous Q&A",
    detail: "Unattributed drop cards with live ratings, rankings, anonymous replies, and shareable links.",
  },
];

export default function AboutCreatorPage() {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"email" | "phone" | null>(null);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxOpen]);

  const copyValue = async (value: string, key: "email" | "phone", label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      toast.info(value);
    }
  };

  return (
    <div className="min-h-full -mx-0 lg:-mx-8 xl:-mx-10 px-4 sm:px-6 lg:px-8 xl:px-10 py-6 lg:py-10 bg-background text-foreground">
      <div className="max-w-5xl mx-auto space-y-10">
        {/* Back link */}
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground hover:text-foreground transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Flick</span>
          </Link>
          <span className="text-xs text-muted-foreground">Faratech.inc</span>
        </div>

        {/* Hero Split — Editorial Identity & Uploaded Poster */}
        <section className="grid lg:grid-cols-[minmax(0,1fr)_380px] gap-8 lg:gap-12 items-stretch">
          <div className="flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="text-xs text-snap font-medium">
                About the creator · Faratech.inc
              </div>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-foreground leading-[1.05] [text-wrap:balance]">
                Shadare Emmanuel
              </h1>
              <div className="text-sm text-foreground/90 font-medium">
                Founder &amp; CEO, Faratech.inc
                <span aria-hidden="true" className="mx-2 text-muted-foreground/60">·</span>
                <span className="text-muted-foreground">Tech Entrepreneur · Software Engineer · Innovator</span>
              </div>
              <p className="text-sm sm:text-[15px] text-foreground/85 leading-relaxed max-w-[62ch] pt-1">
                Shadare Emmanuel is a visionary technology entrepreneur, student founder, and Chief
                Executive Officer of Faratech.inc, dedicated to solving real-world challenges
                through innovation and technology. With expertise spanning full-stack development,
                cloud computing, cybersecurity, penetration testing, software engineering, and AI
                integration, he specializes in designing, developing, securing, and deploying
                scalable digital solutions that enhance education, business operations, and everyday
                life.
              </p>
              <p className="text-sm sm:text-[15px] text-muted-foreground leading-relaxed max-w-[62ch]">
                His technical background includes frontend and backend development, database
                management, cloud infrastructure, web application security, ethical hacking, system
                architecture, API integration, and modern software development practices. His
                mission is to leverage technology to solve meaningful problems, inspire the next
                generation of innovators, and drive sustainable growth through innovation,
                leadership, and continuous learning.
              </p>
            </div>

            {/* Direct Contact Actions */}
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <a
                href={`mailto:${CREATOR_EMAIL}`}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center gap-2 hover:brightness-105 transition whitespace-nowrap focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
              >
                <Mail className="w-4 h-4" />
                <span>Email Faratech</span>
              </a>
              <a
                href={`tel:${CREATOR_PHONE}`}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground text-xs font-semibold inline-flex items-center gap-2 transition whitespace-nowrap"
              >
                <Phone className="w-4 h-4 text-snap" />
                <span>Call</span>
              </a>
              <a
                href={POSTER_SRC}
                download="Shadare_Emmanuel_Faratech.png"
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-border hover:border-foreground/30 text-foreground text-xs font-semibold inline-flex items-center gap-2 transition whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Save poster</span>
              </a>
            </div>
          </div>

          {/* Creator Poster Card (Click to open fullscreen lightbox) */}
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="group relative rounded-2xl overflow-hidden border border-border bg-card text-left focus-visible:ring-2 focus-visible:ring-snap focus:outline-none flex flex-col shadow-sm"
            aria-label="View full-size creator poster"
          >
            <img
              src={POSTER_SRC}
              alt="Shadare Emmanuel — Founder and CEO of Faratech.inc"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-top transition duration-300 group-hover:scale-[1.015]"
            />
            <span className="absolute bottom-3 right-3 px-3 py-1.5 rounded-lg bg-black/80 backdrop-blur-sm border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 opacity-95 group-hover:opacity-100 transition">
              <Maximize2 className="w-3.5 h-3.5 text-snap" />
              <span>View full poster</span>
            </span>
          </button>
        </section>

        {/* Contact & Core Competencies */}
        <section className="grid md:grid-cols-[280px_minmax(0,1fr)] gap-8 pt-8 border-t border-border">
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-foreground">Contact</h2>
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-border/70">
                <a
                  href={`tel:${CREATOR_PHONE}`}
                  className="text-foreground/90 hover:text-snap font-mono tabular-nums transition truncate"
                >
                  {CREATOR_PHONE}
                </a>
                <button
                  type="button"
                  onClick={() => void copyValue(CREATOR_PHONE, "phone", "Phone number")}
                  className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition shrink-0"
                  aria-label="Copy phone number"
                >
                  {copiedKey === "phone" ? (
                    <Check className="w-3.5 h-3.5 text-snap" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-border/70">
                <a
                  href={`mailto:${CREATOR_EMAIL}`}
                  className="text-foreground/90 hover:text-snap transition truncate"
                >
                  {CREATOR_EMAIL}
                </a>
                <button
                  type="button"
                  onClick={() => void copyValue(CREATOR_EMAIL, "email", "Email")}
                  className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition shrink-0"
                  aria-label="Copy email address"
                >
                  {copiedKey === "email" ? (
                    <Check className="w-3.5 h-3.5 text-snap" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="text-muted-foreground text-xs">
                Shadare Emmanuel · Faratech.inc
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-foreground">Core Competencies</h2>
            <ul className="grid sm:grid-cols-2 gap-x-8 gap-y-2.5 text-sm text-foreground/90">
              {COMPETENCIES.map((item) => (
                <li
                  key={item}
                  className="py-1 border-b border-border/60 text-foreground/90"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Tools & Technologies Strip */}
        <section className="space-y-4 pt-8 border-t border-border">
          <h2 className="font-display text-lg font-bold text-foreground">Tools &amp; Technologies</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-y-4 divide-y sm:divide-y-0 border border-border rounded-2xl overflow-hidden bg-card">
            {TOOLS.map((tool, idx) => (
              <div
                key={tool}
                className={`px-4 py-4 text-center font-mono text-xs sm:text-sm font-semibold text-foreground/90 ${
                  idx % 5 !== 0 ? "sm:border-l sm:border-border/70" : ""
                } ${idx >= 5 ? "sm:border-t sm:border-border/70" : ""}`}
              >
                {tool}
              </div>
            ))}
          </div>
        </section>

        {/* What Powering Flick Means */}
        <section className="space-y-5 pt-8 border-t border-border">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold text-foreground">Built into Flick</h2>
              <p className="text-xs text-muted-foreground">
                Innovating today. Solving tomorrow. Empowering the future.
              </p>
            </div>
            <Link
              to="/explore"
              className="text-xs font-semibold text-snap hover:underline inline-flex items-center gap-1"
            >
              <span>Explore Flick</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid md:grid-cols-3 gap-6">
            {BUILT_ON_FLICK.map((item) => (
              <div key={item.index} className="space-y-1.5 pt-4 border-t border-border">
                <div className="font-mono text-xs font-bold text-snap tabular-nums">
                  {item.index}
                </div>
                <h3 className="font-display text-base font-bold text-foreground">{item.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Signature Footer */}
        <footer className="pt-8 pb-4 border-t border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-muted-foreground">
          <span className="font-display text-lg font-semibold italic text-foreground">
            Build. Secure. Scale. Lead.
          </span>
          <span>Faratech.inc · Flick</span>
        </footer>
      </div>

      {/* Fullscreen Poster Lightbox */}
      <AnimatePresence>
        {lightboxOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightboxOpen(false)}
            className="fixed inset-0 z-[80] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Shadare Emmanuel full poster"
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white grid place-items-center transition"
              aria-label="Close full poster"
            >
              <X className="w-5 h-5" />
            </button>
            <motion.img
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              src={POSTER_SRC}
              alt="Shadare Emmanuel — Founder and CEO, Faratech.inc"
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-h-[90vh] max-w-full rounded-xl shadow-2xl object-contain"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
