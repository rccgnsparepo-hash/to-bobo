/**
 * Centralized registry of Flick's custom uploaded audio cues, ringtones, and game music.
 * Files are lazily instantiated on playback so initial load stays instant with zero lag.
 */

export const AUDIO_ASSETS = {
  incomingCall: "/assets/aistudio/universfield-incoming-call-153318_bf88b340.mp3",
  outgoingRingback: "/assets/aistudio/universfield-ringtone-07-276681_26ddf9ac.mp3",
  intro: "/assets/aistudio/47313572-intro-sound-1-269293_75ff24f3.mp3",
  startup: "/assets/aistudio/47313572-soft-startup-sound-269291_a5219ae7.mp3",
  notification: "/assets/aistudio/47313572-notification-1-269296_11b70e38.mp3",
  messageNotification: "/assets/aistudio/vadim_makes_sound-modern-app-message-notification-1-614154_c2b84cc0.mp3",
  uiNotification: "/assets/aistudio/soundshelfstudio-ui-app-notification-524745_2501e29a.mp3",
  buttonTap: "/assets/aistudio/vadim_makes_sound-soft-app-button-tap-sound-3-547874_9152fe2f.mp3",
  gameSoundtrack: "/assets/aistudio/sergequadrado-indie-game-soundtrack-251864__4__0d27a7df.mp3",
} as const;

export type AudioAssetKey = keyof typeof AUDIO_ASSETS;

const oneShotCache = new Map<string, HTMLAudioElement>();

/**
 * Play a short one-shot MP3 cue cleanly (reuses cached HTMLAudioElement for zero latency).
 */
export function playAudioCue(key: AudioAssetKey, volume = 0.7): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const src = AUDIO_ASSETS[key];
  if (!src) return Promise.resolve(false);

  try {
    let el = oneShotCache.get(key);
    if (!el) {
      el = new Audio(src);
      el.preload = "none";
      oneShotCache.set(key, el);
    }
    el.pause();
    el.currentTime = 0;
    el.volume = Math.max(0, Math.min(1, volume));
    const p = el.play();
    if (p && typeof p.then === "function") {
      return p.then(() => true).catch(() => false);
    }
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Create a lightweight looping audio controller (used for ringtones & game soundtrack).
 */
export function createLoopingAudio(key: AudioAssetKey, volume = 0.5) {
  let audio: HTMLAudioElement | null = null;
  let playing = false;

  const ensure = () => {
    if (typeof window === "undefined") return null;
    if (!audio) {
      audio = new Audio(AUDIO_ASSETS[key]);
      audio.loop = true;
      audio.preload = "none";
    }
    audio.volume = Math.max(0, Math.min(1, volume));
    return audio;
  };

  return {
    start(overrideVolume?: number) {
      const el = ensure();
      if (!el) return Promise.resolve(false);
      if (typeof overrideVolume === "number") {
        el.volume = Math.max(0, Math.min(1, overrideVolume));
      }
      el.currentTime = 0;
      playing = true;
      return el
        .play()
        .then(() => true)
        .catch(() => {
          playing = false;
          return false;
        });
    },
    stop() {
      playing = false;
      if (audio) {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          /* noop */
        }
      }
    },
    setVolume(nextVol: number) {
      if (audio) {
        audio.volume = Math.max(0, Math.min(1, nextVol));
      }
    },
    isPlaying() {
      return playing;
    },
  };
}
