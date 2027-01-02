import { useRef } from "react";
import { ChevronLeft, ChevronRight, Flame, Sparkles } from "lucide-react";
import { ALL_DISCOVER_CATEGORIES, type DiscoverCategory } from "@/lib/discover/types";

interface CategoryPillsProps {
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
}

export function DiscoverCategoryPills({
  selectedCategory,
  onSelectCategory,
}: CategoryPillsProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scroll = (direction: "left" | "right") => {
    if (!scrollRef.current) return;
    const offset = direction === "left" ? -240 : 240;
    scrollRef.current.scrollBy({ left: offset, behavior: "smooth" });
  };

  return (
    <div className="relative group w-full select-none py-1">
      {/* Left Scroll Gradient Arrow */}
      <button
        type="button"
        onClick={() => scroll("left")}
        aria-label="Scroll left"
        className="hidden md:flex absolute left-0 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-background/90 border border-border shadow-md items-center justify-center text-foreground hover:bg-accent transition opacity-0 group-hover:opacity-100"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      {/* Horizontally scrollable container */}
      <div
        ref={scrollRef}
        className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth px-1"
      >
        {ALL_DISCOVER_CATEGORIES.map((cat) => {
          const isSelected = selectedCategory.toLowerCase() === cat.toLowerCase();
          return (
            <button
              key={cat}
              type="button"
              onClick={() => onSelectCategory(cat)}
              className={`shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold tracking-tight transition-all cursor-pointer ${
                isSelected
                  ? "bg-foreground text-background shadow-md scale-[1.02]"
                  : "bg-secondary/70 hover:bg-secondary text-muted-foreground hover:text-foreground border border-border/40"
              }`}
            >
              {cat === "Trending" && <Flame className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />}
              {cat === "For You" && <Sparkles className="w-3.5 h-3.5 text-snap" />}
              <span>{cat}</span>
            </button>
          );
        })}
      </div>

      {/* Right Scroll Gradient Arrow */}
      <button
        type="button"
        onClick={() => scroll("right")}
        aria-label="Scroll right"
        className="hidden md:flex absolute right-0 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-background/90 border border-border shadow-md items-center justify-center text-foreground hover:bg-accent transition opacity-0 group-hover:opacity-100"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}
