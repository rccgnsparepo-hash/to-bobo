/**
 * Structured inline group poll encoding, parsing, and local vote state persistence.
 *
 * Polls travel inside standard `group_messages.content` via a safe JSON marker
 * token (`[[FLICK_POLL:...]]`) and synchronize live vote/close updates over the
 * group's existing Realtime broadcast channel — requiring zero new SQL migrations.
 */

export interface GroupPollOption {
  id: string;
  text: string;
}

export interface GroupPollPayload {
  id: string;
  question: string;
  options: GroupPollOption[];
  multiSelect: boolean;
  createdBy: string;
  createdAt: string;
}

export interface GroupPollState {
  /** Maps optionId -> array of userIds who voted for that option. */
  votes: Record<string, string[]>;
  closed?: boolean;
  closedBy?: string;
}

export type GroupPollStateMap = Record<string, GroupPollState>;

const POLL_TOKEN_RE = /\[\[FLICK_POLL:(\{[\s\S]*?\})\]\]/;
const MAX_QUESTION_LEN = 220;
const MAX_OPTION_LEN = 120;

export function encodeGroupPollMessage(poll: GroupPollPayload): string {
  return `[[FLICK_POLL:${JSON.stringify(poll)}]]`;
}

export function parseGroupPollMessage(content: string | null | undefined): GroupPollPayload | null {
  if (!content || !content.includes("[[FLICK_POLL:")) return null;
  const match = content.match(POLL_TOKEN_RE);
  if (!match?.[1]) return null;
  try {
    const raw = JSON.parse(match[1]) as Record<string, unknown>;
    if (
      typeof raw.id !== "string" ||
      typeof raw.question !== "string" ||
      !Array.isArray(raw.options) ||
      raw.options.length < 2
    ) {
      return null;
    }
    const options: GroupPollOption[] = raw.options
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
      .map((o, idx) => ({
        id: typeof o.id === "string" && o.id.trim() ? o.id.trim() : `opt-${idx}`,
        text: typeof o.text === "string" ? o.text.trim().slice(0, MAX_OPTION_LEN) : "",
      }))
      .filter((o) => o.text.length > 0)
      .slice(0, 6);

    if (options.length < 2) return null;

    return {
      id: raw.id.trim().slice(0, 80),
      question: raw.question.trim().slice(0, MAX_QUESTION_LEN),
      options,
      multiSelect: Boolean(raw.multiSelect),
      createdBy: typeof raw.createdBy === "string" ? raw.createdBy : "",
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function stripGroupPollToken(content: string | null | undefined): string {
  if (!content) return "";
  return content.replace(POLL_TOKEN_RE, "").trim();
}

export function getPollPreviewLabel(content: string | null | undefined): string | null {
  const poll = parseGroupPollMessage(content);
  if (!poll) return null;
  return `Poll: ${poll.question}`;
}

function storageKey(groupId: string): string {
  return `flick:group-polls:${groupId}`;
}

export function loadGroupPollStates(groupId: string): GroupPollStateMap {
  if (typeof window === "undefined" || !groupId) return {};
  try {
    const raw = window.localStorage.getItem(storageKey(groupId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as GroupPollStateMap;
  } catch {
    return {};
  }
}

export function saveGroupPollStates(groupId: string, map: GroupPollStateMap): void {
  if (typeof window === "undefined" || !groupId) return;
  try {
    window.localStorage.setItem(storageKey(groupId), JSON.stringify(map));
  } catch {
    /* quota full or private browsing */
  }
}

export function applyPollVote(
  prev: GroupPollState | undefined,
  poll: GroupPollPayload,
  optionId: string,
  userId: string,
  forceVoted?: boolean,
): GroupPollState {
  const baseVotes: Record<string, string[]> = {};
  for (const opt of poll.options) {
    baseVotes[opt.id] = Array.isArray(prev?.votes?.[opt.id]) ? [...prev!.votes[opt.id]] : [];
  }
  if (prev?.closed) return { ...prev, votes: baseVotes };

  const currentList = baseVotes[optionId] || [];
  const hasVote = currentList.includes(userId);
  const shouldVote = forceVoted !== undefined ? forceVoted : !hasVote;

  if (!poll.multiSelect) {
    for (const opt of poll.options) {
      baseVotes[opt.id] = baseVotes[opt.id].filter((id) => id !== userId);
    }
    if (shouldVote) {
      baseVotes[optionId] = [...(baseVotes[optionId] || []), userId];
    }
  } else {
    if (shouldVote && !hasVote) {
      baseVotes[optionId] = [...currentList, userId];
    } else if (!shouldVote && hasVote) {
      baseVotes[optionId] = currentList.filter((id) => id !== userId);
    }
  }

  return {
    votes: baseVotes,
    closed: prev?.closed,
    closedBy: prev?.closedBy,
  };
}
