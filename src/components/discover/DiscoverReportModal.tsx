import { useState } from "react";
import { AlertTriangle, Check, Flag, X } from "lucide-react";
import { toast } from "sonner";
import type { DiscoverVideoItem } from "@/lib/discover/types";
import { reportDiscoverVideo } from "@/lib/discover/discoverClient";

interface ReportModalProps {
  item: DiscoverVideoItem | null;
  onClose: () => void;
}

const REPORT_REASONS = [
  "Inappropriate or sexually explicit material",
  "Violent, dangerous, or harmful content",
  "Hate speech, harassment, or bullying",
  "Misinformation, fraud, or spam",
  "Infringes copyright or intellectual property",
  "Other policy violation",
];

export function DiscoverReportModal({ item, onClose }: ReportModalProps) {
  const [selectedReason, setSelectedReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState("");
  const [submitted, setSubmitted] = useState(false);

  if (!item) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalReason = details ? `${selectedReason}: ${details}` : selectedReason;
    reportDiscoverVideo(item, finalReason);
    setSubmitted(true);
    toast.success("Report submitted. Our safety team will review this content.");
    setTimeout(onClose, 1200);
  };

  return (
    <div className="fixed inset-0 z-[1300] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-md rounded-3xl bg-card border border-border shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-border">
          <div className="flex items-center gap-2 text-rose-500">
            <Flag className="w-5 h-5" />
            <h3 className="text-base font-bold text-foreground">Report Content</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="py-8 flex flex-col items-center justify-center text-center space-y-2">
            <div className="w-12 h-12 rounded-full bg-emerald-500/20 text-emerald-400 grid place-items-center">
              <Check className="w-6 h-6 stroke-[3]" />
            </div>
            <h4 className="text-sm font-bold text-foreground">Report Submitted</h4>
            <p className="text-xs text-muted-foreground max-w-xs">
              Thank you for keeping Flick safe. We review every report.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="text-xs text-muted-foreground">
              Reporting: <strong className="text-foreground">{item.title}</strong> by{" "}
              <strong className="text-foreground">{item.creator.name}</strong>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-foreground">Select Reason</label>
              <div className="space-y-1.5">
                {REPORT_REASONS.map((r) => (
                  <label
                    key={r}
                    className="flex items-center gap-2 p-2 rounded-xl border border-border/60 hover:bg-secondary/60 cursor-pointer text-xs"
                  >
                    <input
                      type="radio"
                      name="reason"
                      checked={selectedReason === r}
                      onChange={() => setSelectedReason(r)}
                      className="accent-snap"
                    />
                    <span className="text-foreground">{r}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">
                Additional Details (Optional)
              </label>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Provide timestamps or extra context…"
                rows={2}
                className="w-full p-2.5 rounded-xl bg-secondary/80 border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-snap"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-muted-foreground hover:bg-secondary transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-rose-500 text-white text-xs font-bold hover:bg-rose-600 transition shadow-sm cursor-pointer"
              >
                Submit Report
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
