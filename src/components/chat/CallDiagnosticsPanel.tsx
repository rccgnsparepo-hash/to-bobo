import { useEffect, useState } from "react";
import { Activity, Copy, X } from "lucide-react";
import { toast } from "sonner";
import { callSessionManager, type CallDiagnosticsSnapshot } from "@/lib/callSessionManager";

/**
 * Protected developer-only Call Diagnostics panel.
 * Visible ONLY in development builds or when explicitly enabled by a developer via
 * localStorage.setItem("flick:dev-call-diag", "1"). Never shown to ordinary users.
 */
export function isCallDiagnosticsEnabled(): boolean {
  if (import.meta.env?.DEV) return true;
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem("flick:dev-call-diag") === "1";
  } catch {
    return false;
  }
}

export function CallDiagnosticsPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [diag, setDiag] = useState<CallDiagnosticsSnapshot | null>(null);

  useEffect(() => {
    if (!open || !isCallDiagnosticsEnabled()) return;
    const refresh = () => setDiag(callSessionManager.getDiagnostics());
    refresh();
    const t = window.setInterval(refresh, 1000);
    return () => window.clearInterval(t);
  }, [open]);

  if (!open || !isCallDiagnosticsEnabled() || !diag) return null;

  const copyReport = () => {
    void navigator.clipboard
      ?.writeText(JSON.stringify(diag, null, 2))
      .then(() => toast.success("Call diagnostics copied"))
      .catch(() => toast.error("Copy failed"));
  };

  const rows: Array<[string, string]> = [
    ["Call ID", diag.callId || "—"],
    ["Status", diag.status],
    ["Transport", diag.transport],
    ["TURN Configured", diag.turnConfigured ? "Yes" : "No (STUN only)"],
    ["Caller ID", diag.callerId || "—"],
    ["Receiver ID", diag.recipientId || "—"],
    ["Channel Ready", diag.signallingReady ? "Yes" : "No"],
    ["ICE State", diag.iceConnectionState || "—"],
    ["Connection State", diag.connectionState || "—"],
    ["Local Tracks", `${diag.localAudioTracks}A / ${diag.localVideoTracks}V`],
    ["Remote Tracks", `${diag.remoteAudioTracks}A / ${diag.remoteVideoTracks}V`],
    ["Reconnect Attempts", String(diag.reconnectAttempts)],
    ["Failure Reason", diag.failureReason || "—"],
  ];

  return (
    <div className="fixed bottom-4 right-4 z-[1200] w-[340px] max-w-[92vw] rounded-2xl border border-white/15 bg-black/95 text-white shadow-2xl backdrop-blur-xl text-xs">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
        <div className="flex items-center gap-2 font-semibold">
          <Activity className="w-3.5 h-3.5 text-[#c5e863]" />
          <span>Call Diagnostics</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={copyReport}
            className="p-1.5 rounded-lg hover:bg-white/10 transition cursor-pointer"
            title="Copy JSON diagnostics"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 transition cursor-pointer"
            title="Close diagnostics"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="p-3 space-y-1 max-h-[260px] overflow-y-auto">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-white/5 pb-1">
            <span className="text-white/50 shrink-0">{k}</span>
            <span className="font-mono text-right break-all">{v}</span>
          </div>
        ))}
        {diag.events.length > 0 && (
          <div className="pt-2">
            <div className="text-white/50 uppercase tracking-wider text-[10px] mb-1">Recent Events</div>
            <div className="space-y-0.5 font-mono text-[10px] text-white/75 max-h-[120px] overflow-y-auto">
              {diag.events.slice(-12).map((ev, i) => (
                <div key={`${ev.at}-${i}`}>
                  <span className="text-white/40">{new Date(ev.at).toISOString().slice(11, 19)}</span>{" "}
                  {ev.msg}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
