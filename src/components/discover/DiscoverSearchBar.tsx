import { useEffect, useState, useRef } from "react";
import { Clock, Search, TrendingUp, X } from "lucide-react";

interface SearchBarProps {
  value: string;
  onChange: (val: string) => void;
  onSubmit: (val: string) => void;
  placeholder?: string;
}

const POPULAR_SEARCH_SUGGESTIONS = [
  "MrBeast challenge",
  "Kai Cenat stream highlights",
  "IShowSpeed Nigeria",
  "Sidemen Sunday",
  "Mark Angel Comedy",
  "Broda Shaggi skits",
  "Premier League goals",
  "Burna Boy live",
  "MKBHD smartphone review",
  "Kurzgesagt science",
  "AFCON highlights",
];

const RECENT_SEARCHES_KEY = "flick:discover-recent-searches";

export function DiscoverSearchBar({
  value,
  onChange,
  onSubmit,
  placeholder = "Search videos, creators, comedy, football, gaming…",
}: SearchBarProps) {
  const [openDropdown, setOpenDropdown] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
      if (raw) setRecentSearches(JSON.parse(raw));
    } catch {}
  }, []);

  const saveSearch = (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    const next = [trimmed, ...recentSearches.filter((s) => s.toLowerCase() !== trimmed.toLowerCase())].slice(0, 8);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleSelect = (query: string) => {
    onChange(query);
    onSubmit(query);
    saveSearch(query);
    setOpenDropdown(false);
  };

  const handleClearRecent = () => {
    setRecentSearches([]);
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center w-full">
        <Search className="absolute left-3.5 w-4 h-4 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpenDropdown(true);
          }}
          onFocus={() => setOpenDropdown(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onSubmit(value);
              saveSearch(value);
              setOpenDropdown(false);
            }
          }}
          placeholder={placeholder}
          className="w-full h-11 pl-10 pr-9 rounded-2xl bg-secondary/80 border border-border/80 text-foreground placeholder:text-muted-foreground text-sm font-medium focus:outline-none focus:ring-2 focus:ring-snap/50 focus:border-snap transition shadow-sm"
        />
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              onSubmit("");
            }}
            className="absolute right-3 w-5 h-5 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Suggestions Dropdown */}
      {openDropdown && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpenDropdown(false)} />
          <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-2xl bg-card border border-border shadow-2xl p-3 space-y-3 max-h-80 overflow-y-auto no-scrollbar animate-in fade-in zoom-in-95">
            {/* Recent Searches */}
            {recentSearches.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-2">
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-3 h-3" /> Recent Searches
                  </span>
                  <button
                    type="button"
                    onClick={handleClearRecent}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 px-1">
                  {recentSearches.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => handleSelect(s)}
                      className="px-2.5 py-1 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium transition cursor-pointer"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Trending Suggestions */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-2 flex items-center gap-1.5">
                <TrendingUp className="w-3 h-3 text-snap" /> Popular Discoveries
              </div>
              <div className="space-y-0.5">
                {POPULAR_SEARCH_SUGGESTIONS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => handleSelect(item)}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left text-xs text-foreground hover:bg-secondary transition cursor-pointer"
                  >
                    <Search className="w-3 h-3 text-muted-foreground shrink-0" />
                    <span className="truncate">{item}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
