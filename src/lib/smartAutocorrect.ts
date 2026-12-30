/**
 * Enhanced Smart Auto-Correct, Capitalization & Predictive Completion Engine.
 * Builds on AUTOCORRECT_DICTIONARY with fuzzy edit-distance=1 matching,
 * sentence-start capitalization, spacebar auto-completion, and 1-tap undo metadata.
 */

import { AUTOCORRECT_DICTIONARY, getAutocorrectSuggestion } from "@/lib/autocorrect";

const COMMON_WORDS: string[] = Array.from(
  new Set([
    ...Object.values(AUTOCORRECT_DICTIONARY).flatMap((v) =>
      v.includes(" ") ? [v] : [v.toLowerCase()],
    ),
    "about", "above", "account", "actually", "after", "again", "against", "almost", "already",
    "always", "amazing", "another", "answer", "anything", "around", "arrive", "awesome",
    "because", "before", "believe", "better", "between", "birthday", "breakfast", "brother",
    "building", "business", "calling", "camera", "cancel", "change", "charge", "check", "choose",
    "close", "coffee", "coming", "comment", "complete", "confirm", "connect", "continue", "conversation",
    "could", "crazy", "create", "currently", "danger", "decide", "definitely", "delete", "deliver",
    "detail", "different", "dinner", "directly", "doing", "download", "during", "earlier", "early",
    "eating", "either", "enjoy", "enough", "evening", "everyone", "everything", "exactly", "excited",
    "family", "favorite", "feeling", "finally", "finish", "first", "follow", "forget", "forward",
    "friend", "friends", "friday", "funny", "future", "getting", "going", "goodbye", "great", "group",
    "guess", "happen", "happened", "happy", "having", "heading", "heard", "hello", "helping", "himself",
    "history", "holiday", "home", "honest", "hopefully", "house", "however", "important", "include",
    "inside", "instead", "interesting", "invite", "joined", "jumping", "keeping", "knowing", "later",
    "laugh", "leaving", "lesson", "letter", "listen", "little", "living", "loading", "location",
    "looking", "lovely", "lunch", "making", "market", "matter", "maybe", "meaning", "meeting",
    "member", "memory", "mention", "message", "messages", "middle", "minute", "minutes", "missing",
    "monday", "money", "morning", "mother", "moving", "music", "natural", "needed", "neither",
    "network", "never", "normal", "nothing", "notice", "notify", "number", "office", "online",
    "opening", "opinion", "option", "outside", "parent", "party", "passed", "people", "perfect",
    "person", "phone", "photo", "picture", "place", "planning", "playing", "please", "plenty",
    "point", "possible", "posting", "pretty", "privacy", "probably", "problem", "profile", "project",
    "promise", "public", "question", "quick", "quickly", "quiet", "quite", "rather", "ready",
    "really", "reason", "receive", "recent", "record", "remember", "remind", "reply", "report",
    "request", "respond", "result", "return", "review", "right", "running", "saturday", "saying",
    "school", "screen", "search", "second", "secret", "seeing", "sending", "sentence", "serious",
    "service", "setting", "settings", "share", "sharing", "should", "showing", "signal", "similar",
    "simple", "simply", "since", "single", "sister", "sleep", "sleeping", "smart", "smile", "someone",
    "something", "sometimes", "sorry", "sound", "space", "speaking", "special", "spend", "starting",
    "status", "still", "story", "stories", "strange", "street", "strong", "stuff", "sunday", "support",
    "suppose", "system", "taking", "talking", "thanks", "thank", "their", "there", "these", "thing",
    "things", "think", "thinking", "those", "though", "thought", "through", "thursday", "today",
    "together", "tomorrow", "tonight", "touch", "travel", "tried", "trying", "tuesday", "turn",
    "under", "understand", "unless", "until", "update", "updated", "upload", "using", "usually",
    "vacation", "version", "video", "videos", "visit", "voice", "waiting", "waking", "walking",
    "wanted", "watching", "water", "weather", "website", "wednesday", "weekend", "welcome", "where",
    "whether", "which", "while", "whole", "within", "without", "woman", "wonder", "working", "world",
    "worry", "worse", "worst", "worth", "would", "write", "writing", "wrong", "years", "yesterday",
  ]),
);

const SINGLE_WORDS = COMMON_WORDS.filter((w) => !w.includes(" ") && w.length >= 3);

function damerauLevenshtein1(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;

  if (la === lb) {
    let diff = 0;
    const diffIdx: number[] = [];
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        diff += 1;
        diffIdx.push(i);
        if (diff > 2) return false;
      }
    }
    if (diff === 1) return true;
    // Transposition (e.g. "teh" vs "the", "foem" vs "from")
    return (
      diff === 2 &&
      diffIdx[1] === diffIdx[0] + 1 &&
      a[diffIdx[0]] === b[diffIdx[1]] &&
      a[diffIdx[1]] === b[diffIdx[0]]
    );
  }

  // Insertion / deletion of 1 character
  const [shorter, longer] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i += 1;
      j += 1;
    } else if (!skipped) {
      skipped = true;
      j += 1;
    } else {
      return false;
    }
  }
  return true;
}

export interface SmartCorrectionResult {
  newText: string;
  corrected: boolean;
  originalWord?: string;
  correctedWord?: string;
  undoText?: string;
}

export function getSmartCorrection(word: string): string | null {
  if (!word || word.length < 2) return null;
  const direct = getAutocorrectSuggestion(word);
  if (direct && direct.suggestion !== word) return direct.suggestion;

  // Skip handles, URLs, hashtags, or ALL-CAPS acronyms
  if (/^[@#]|https?:|www\.|\./i.test(word)) return null;
  if (word.length >= 2 && word === word.toUpperCase() && /^[A-Z]+$/.test(word)) return null;

  const lower = word.toLowerCase();
  if (lower.length >= 4 && !SINGLE_WORDS.includes(lower)) {
    const fuzzy = SINGLE_WORDS.find((cand) => damerauLevenshtein1(lower, cand));
    if (fuzzy && fuzzy !== lower) {
      const isCap = word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase();
      return isCap ? fuzzy.charAt(0).toUpperCase() + fuzzy.slice(1) : fuzzy;
    }
  }
  return null;
}

export function getSmartPredictions(word: string, limit = 4): string[] {
  const clean = word.toLowerCase().trim();
  if (!clean) return [];

  const out: string[] = [];
  const corr = getSmartCorrection(word);
  if (corr && corr.toLowerCase() !== clean) {
    out.push(corr);
  }

  if (clean.length >= 2) {
    for (const candidate of SINGLE_WORDS) {
      if (candidate.startsWith(clean) && candidate !== clean && !out.includes(candidate)) {
        out.push(candidate);
        if (out.length >= limit) break;
      }
    }
    if (out.length < limit) {
      for (const [typoKey, correctedVal] of Object.entries(AUTOCORRECT_DICTIONARY)) {
        if (
          typoKey.startsWith(clean) &&
          correctedVal.toLowerCase() !== clean &&
          !out.includes(correctedVal)
        ) {
          out.push(correctedVal);
          if (out.length >= limit) break;
        }
      }
    }
  }

  return out.slice(0, limit);
}

/**
 * Automatically corrects the word just before a newly typed space or sentence punctuation,
 * and auto-capitalizes sentence starts / standalone "i".
 */
export function applySmartSpaceAutocorrect(
  prevText: string,
  nextText: string,
): SmartCorrectionResult {
  if (nextText.length <= prevText.length) {
    return { newText: nextText, corrected: false };
  }

  const lastChar = nextText[nextText.length - 1];
  const isTrigger = lastChar === " " || lastChar === "." || lastChar === "!" || lastChar === "?" || lastChar === ",";
  if (!isTrigger) {
    return { newText: nextText, corrected: false };
  }

  const beforeTrigger = nextText.slice(0, -1);
  const match = beforeTrigger.match(/([a-zA-Z0-9']+)$/);
  if (!match) {
    return { newText: nextText, corrected: false };
  }

  const rawWord = match[1];
  const startIdx = beforeTrigger.length - rawWord.length;
  const prefix = beforeTrigger.slice(0, startIdx);

  let replacement = rawWord;
  if (rawWord === "i") {
    replacement = "I";
  } else {
    const corr = getSmartCorrection(rawWord);
    if (corr) {
      replacement = corr;
    }
  }

  // Capitalize first letter of a new sentence
  const isSentenceStart = prefix.trim().length === 0 || /[.!?]\s+$/.test(prefix);
  if (isSentenceStart && /^[a-z]/.test(replacement)) {
    replacement = replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }

  if (replacement === rawWord) {
    return { newText: nextText, corrected: false };
  }

  return {
    newText: `${prefix}${replacement}${lastChar}`,
    corrected: true,
    originalWord: rawWord,
    correctedWord: replacement,
    undoText: nextText,
  };
}
