import React, { useMemo } from "react";
import { Sparkles, Check, RotateCcw } from "lucide-react";
import { getSmartCorrection, getSmartPredictions } from "@/lib/smartAutocorrect";

interface AutocorrectBarProps {
  currentText: string;
  onApplyCorrection: (newText: string) => void;
  undoInfo?: { originalWord: string; correctedWord: string; undoText: string } | null;
  onUndo?: () => void;
  className?: string;
}

export function AutocorrectBar({
  currentText,
  onApplyCorrection,
  undoInfo,
  onUndo,
  className = "",
}: AutocorrectBarProps) {
  const lastWordInfo = useMemo(() => {
    if (!currentText) return null;
    const match = currentText.match(/([a-zA-Z0-9']+)$/);
    if (!match) return null;
    return {
      word: match[1],
      index: match.index ?? currentText.length - match[0].length,
      fullMatch: match[0],
    };
  }, [currentText]);

  const correction = useMemo(() => {
    if (!lastWordInfo) return null;
    return getSmartCorrection(lastWordInfo.word);
  }, [lastWordInfo]);

  const predictions = useMemo(() => {
    if (!lastWordInfo) return [];
    return getSmartPredictions(lastWordInfo.word, 4);
  }, [lastWordInfo]);

  const hasUndo = Boolean(undoInfo && onUndo);
  const hasSuggestions = Boolean(lastWordInfo && (correction || predictions.length > 0));

  if (!hasUndo && !hasSuggestions) {
    return null;
  }

  const applyWord = (replacement: string) => {
    if (!lastWordInfo) return;
    const prefix = currentText.slice(0, lastWordInfo.index);
    const updated = `${prefix}${replacement} `;
    onApplyCorrection(updated);
  };

  return (
    <div
      className={`flex items-center gap-1.5 px-3 py-1.5 bg-[#12141c]/95 border-t border-b border-white/10 backdrop-blur-md overflow-x-auto no-scrollbar animate-in fade-in duration-150 ${className}`}
    >
      <div className="flex items-center gap-1 text-[11px] font-bold text-snap shrink-0 mr-0.5">
        <Sparkles className="w-3 h-3 text-snap" />
      </div>

      {hasUndo && undoInfo && onUndo && (
        <button
          type="button"
          onClick={onUndo}
          className="px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-xs font-semibold hover:bg-amber-400/30 active:scale-95 transition flex items-center gap-1 shrink-0"
          title={`Revert "${undoInfo.correctedWord}" back to "${undoInfo.originalWord}"`}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Undo "{undoInfo.originalWord}"</span>
        </button>
      )}

      {correction && (
        <button
          type="button"
          onClick={() => applyWord(correction)}
          className="px-2.5 py-1 rounded-full bg-snap text-black text-xs font-bold shadow-md hover:brightness-110 active:scale-95 transition flex items-center gap-1 shrink-0"
        >
          <Check className="w-3 h-3 stroke-[3]" />
          <span>{correction}</span>
        </button>
      )}

      {predictions
        .filter((p) => !correction || p.toLowerCase() !== correction.toLowerCase())
        .map((pred) => (
          <button
            key={pred}
            type="button"
            onClick={() => applyWord(pred)}
            className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-medium active:scale-95 transition shrink-0"
          >
            {pred}
          </button>
        ))}

      {lastWordInfo && correction && (
        <button
          type="button"
          onClick={() => applyWord(lastWordInfo.word)}
          className="ml-auto text-[10px] text-zinc-400 hover:text-white px-1.5 py-0.5 rounded transition shrink-0"
          title="Keep typed word"
        >
          Keep "{lastWordInfo.word}"
        </button>
      )}
    </div>
  );
}
