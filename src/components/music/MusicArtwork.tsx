import { useState } from "react";
import { Disc3, User } from "lucide-react";

export function MusicArtwork({
  src,
  alt,
  className = "",
  variant = "track",
}: {
  src?: string | null;
  alt: string;
  className?: string;
  variant?: "track" | "artist" | "playlist";
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-[#1f242c] via-[#171b21] to-[#101318] text-zinc-500 select-none ${className}`}
        aria-label={alt}
      >
        {variant === "artist" ? (
          <User className="w-1/3 h-1/3 opacity-70" />
        ) : (
          <Disc3 className="w-1/3 h-1/3 opacity-70" />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover bg-[#171b21] ${className}`}
    />
  );
}
