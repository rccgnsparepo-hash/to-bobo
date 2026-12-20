import React from "react";
import { Link } from "react-router-dom";

interface PostTextProps {
  text: string;
  className?: string;
}

const TOKEN_REGEX = /(https?:\/\/[^\s<]+|#[A-Za-z0-9_]+|@[A-Za-z0-9_.]+)/g;

/**
 * Renders post text with clickable #hashtags (to Explore), @mentions (to profile), and URLs.
 */
export function PostText({ text, className = "" }: PostTextProps) {
  if (!text) return null;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(TOKEN_REGEX.source, "g");

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];

    if (token.startsWith("#") && token.length > 1) {
      parts.push(
        <Link
          key={`${match.index}-${token}`}
          to={`/explore?q=${encodeURIComponent(token)}`}
          onClick={(e) => e.stopPropagation()}
          className="text-snap hover:underline font-medium"
        >
          {token}
        </Link>
      );
    } else if (token.startsWith("@") && token.length > 1) {
      const handle = token.slice(1).replace(/[.,!?;:]+$/, "");
      const trailing = token.slice(1 + handle.length);
      if (handle) {
        parts.push(
          <React.Fragment key={`${match.index}-${token}`}>
            <Link
              to={`/u/${encodeURIComponent(handle)}`}
              onClick={(e) => e.stopPropagation()}
              className="text-snap hover:underline font-medium"
            >
              @{handle}
            </Link>
            {trailing}
          </React.Fragment>
        );
      } else {
        parts.push(token);
      }
    } else if (token.startsWith("http://") || token.startsWith("https://")) {
      const cleanUrl = token.replace(/[.,!?;:)]+$/, "");
      const trailing = token.slice(cleanUrl.length);
      const displayUrl = cleanUrl.replace(/^https?:\/\/(www\.)?/, "");
      const shortDisplay = displayUrl.length > 36 ? `${displayUrl.slice(0, 34)}…` : displayUrl;
      parts.push(
        <React.Fragment key={`${match.index}-${token}`}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-snap hover:underline break-all"
          >
            {shortDisplay}
          </a>
          {trailing}
        </React.Fragment>
      );
    } else {
      parts.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <p className={className}>{parts}</p>;
}
