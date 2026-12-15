import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Volume2,
  VolumeX,
  Film,
  Download,
  Square,
  CheckCircle2,
  Sparkles,
  Loader2,
  Mic,
  FileImage,
} from 'lucide-react';
import {
  TUTORIAL_CHAPTERS,
  TUTORIAL_SCENES,
  TutorialChapterId,
  TutorialScene,
} from '../data/tutorialScenes';
import {
  renderTutorialFrame,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
} from '../utils/tutorialCanvasRenderer';

interface VideoTutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
  onSwitchToInfographic?: () => void;
}

type VoiceProfileId = 'Aoede' | 'Kore' | 'Zephyr' | 'Puck' | 'browser';

interface VoiceProfile {
  id: VoiceProfileId;
  label: string;
  style: string;
}

const VOICE_PROFILES: VoiceProfile[] = [
  {
    id: 'Aoede',
    label: 'เสียง AI หญิง (Aoede · ลื่นไหล นุ่มนวล แนะนำ)',
    style:
      'Smooth, unhurried, warm native Thai female announcer for an official training video. Speak clearly with gentle natural pauses at commas and periods, pleasant calm rhythm, and crystal-clear Thai tones.',
  },
  {
    id: 'Kore',
    label: 'เสียง AI หญิง (Kore · ชัดเจน เป็นทางการ)',
    style:
      'Clear, poised, articulate native Thai female presenter. Steady studio broadcast pacing, polite reassuring tone, natural pauses between clauses, never rushed.',
  },
  {
    id: 'Zephyr',
    label: 'เสียง AI หญิง (Zephyr · สดใส เป็นกันเอง)',
    style:
      'Friendly, bright, natural native Thai female host. Smooth easy-to-follow pacing, warm conversational clarity, gentle pauses between sentences.',
  },
  {
    id: 'Puck',
    label: 'เสียง AI ชาย (Puck · สุภาพ นุ่มลึก)',
    style:
      'Calm, polite, articulate native Thai male narrator. Steady broadcast clarity, unhurried rhythm, clear Thai pronunciation with natural breath pauses.',
  },
  {
    id: 'browser',
    label: 'เสียงเบราว์เซอร์ (โหมดออฟไลน์ ไม่ใช้โควตา)',
    style: '',
  },
];

// Client-side cache of synthesized WAV Object URLs + exact audio durations (persists across modal opens + browser CacheStorage)
interface CachedAudioClip {
  blobUrl: string;
  durationSec: number;
}
const BROWSER_TTS_CACHE_NAME = 'doe-tutorial-tts-v2';
const audioClipCache = new Map<string, CachedAudioClip>();
const inflightClipRequests = new Map<string, Promise<CachedAudioClip>>();

class ClientQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClientQuotaExceededError';
  }
}

function formatTimeSec(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Reads exact duration from a standard PCM WAV header (no AudioContext decode overhead on main thread). */
function readWavDurationSec(buf: ArrayBuffer): number {
  try {
    if (buf.byteLength < 44) return 0;
    const view = new DataView(buf);
    if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
      return 0;
    }
    let byteRate = view.getUint32(28, true);
    let offset = 12;
    while (offset + 8 <= buf.byteLength) {
      const chunkId = view.getUint32(offset, false);
      const chunkSize = view.getUint32(offset + 4, true);
      if (chunkId === 0x666d7420 && offset + 24 <= buf.byteLength) {
        byteRate = view.getUint32(offset + 16, true);
      } else if (chunkId === 0x64617461) {
        if (byteRate > 0) return chunkSize / byteRate;
        break;
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    if (byteRate > 0) return (buf.byteLength - 44) / byteRate;
  } catch {
    // ignore malformed header
  }
  return 0;
}

function buildBrowserCacheUrl(cacheKey: string): string {
  return `https://tts-cache.local/${encodeURIComponent(cacheKey)}`;
}

async function readClipFromBrowserCache(cacheKey: string): Promise<CachedAudioClip | null> {
  if (typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    const cache = await window.caches.open(BROWSER_TTS_CACHE_NAME);
    const match = await cache.match(buildBrowserCacheUrl(cacheKey));
    if (!match) return null;
    const buf = await match.arrayBuffer();
    if (buf.byteLength < 100) return null;
    const durationSec = readWavDurationSec(buf);
    const blobUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    const clip: CachedAudioClip = { blobUrl, durationSec };
    audioClipCache.set(cacheKey, clip);
    return clip;
  } catch {
    return null;
  }
}

async function writeClipToBrowserCache(cacheKey: string, buf: ArrayBuffer): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const cache = await window.caches.open(BROWSER_TTS_CACHE_NAME);
    await cache.put(
      buildBrowserCacheUrl(cacheKey),
      new Response(buf.slice(0), {
        headers: { 'Content-Type': 'audio/wav' },
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export const VideoTutorialModal: React.FC<VideoTutorialModalProps> = ({
  isOpen,
  onClose,
  onNotify,
  onSwitchToInfographic,
}) => {
  const [chapter, setChapter] = useState<TutorialChapterId>('all');
  const [sceneIndex, setSceneIndex] = useState(0);
  const [sceneElapsedSec, setSceneElapsedSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [voiceProfile, setVoiceProfile] = useState<VoiceProfileId>('Aoede');
  const [playbackSpeed, setPlaybackSpeed] = useState<0.8 | 1 | 1.25>(1);
  const [isRecording, setIsRecording] = useState(false);
  const [isPreparingRecording, setIsPreparingRecording] = useState(false);
  const [prepareProgress, setPrepareProgress] = useState<{ done: number; total: number } | null>(null);
  const [isLoadingVoice, setIsLoadingVoice] = useState(false);
  const [aiVoiceNotice, setAiVoiceNotice] = useState<string | null>(null);

  // Per-scene dynamic durations synced to exact WAV length so audio is never cut off
  const [sceneDurations, setSceneDurations] = useState<Record<string, number>>({});
  const sceneDurationsRef = useRef<Record<string, number>>({});
  useEffect(() => {
    sceneDurationsRef.current = sceneDurations;
  }, [sceneDurations]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // Dedicated native HTMLAudioElement (off-main-thread buffered playback -> ZERO stutter!)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const recordAudioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);

  const voiceRequestSeqRef = useRef<number>(0);
  const isWaitingForAudioRef = useRef<boolean>(false);
  const audioDoneForSceneRef = useRef<boolean>(true);
  const audioEndedAtMsRef = useRef<number>(0);
  const prefetchAbortRef = useRef<number>(0);
  const quotaExhaustedRef = useRef<boolean>(false);

  const lastSpokenKeyRef = useRef<string>('');
  const sceneIndexRef = useRef(sceneIndex);
  const sceneElapsedRef = useRef(sceneElapsedSec);
  const isPlayingRef = useRef(isPlaying);
  const speedRef = useRef(playbackSpeed);
  const isRecordingRef = useRef(isRecording);
  const voiceEnabledRef = useRef(voiceEnabled);
  const voiceProfileRef = useRef(voiceProfile);

  const activeScenes: TutorialScene[] = useMemo(() => {
    if (chapter === 'all') return TUTORIAL_SCENES;
    return TUTORIAL_SCENES.filter((s) => s.chapter === chapter);
  }, [chapter]);

  const activeScenesRef = useRef(activeScenes);
  useEffect(() => {
    activeScenesRef.current = activeScenes;
  }, [activeScenes]);

  useEffect(() => {
    sceneIndexRef.current = sceneIndex;
  }, [sceneIndex]);

  useEffect(() => {
    sceneElapsedRef.current = sceneElapsedSec;
  }, [sceneElapsedSec]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  useEffect(() => {
    voiceProfileRef.current = voiceProfile;
  }, [voiceProfile]);

  useEffect(() => {
    speedRef.current = playbackSpeed;
    const el = audioElRef.current;
    if (el) {
      el.playbackRate = playbackSpeed;
      (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    }
  }, [playbackSpeed]);

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  const getEffectiveDuration = useCallback((scene: TutorialScene): number => {
    const custom = sceneDurationsRef.current[scene.id];
    return Math.max(scene.durationSec, custom || 0);
  }, []);

  const ensureAudioElement = useCallback((attachRecorderTap = false): HTMLAudioElement | null => {
    if (typeof window === 'undefined') return null;
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      audioElRef.current = el;
    }

    if (attachRecorderTap && !audioSourceNodeRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
            audioCtxRef.current = new AudioCtx();
          }
          const ctx = audioCtxRef.current;
          const srcNode = ctx.createMediaElementSource(audioElRef.current);
          const destNode = ctx.createMediaStreamDestination();
          srcNode.connect(ctx.destination);
          srcNode.connect(destNode);
          audioSourceNodeRef.current = srcNode;
          recordAudioDestRef.current = destNode;
        } catch {
          // ignore
        }
      }
    }

    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }

    return audioElRef.current;
  }, []);

  const stopSpeech = useCallback(() => {
    voiceRequestSeqRef.current += 1;
    isWaitingForAudioRef.current = false;
    audioDoneForSceneRef.current = true;
    const el = audioElRef.current;
    if (el) {
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    setIsLoadingVoice(false);
  }, []);

  const speakBrowserFallback = useCallback((text: string, speed: number) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      audioDoneForSceneRef.current = true;
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text.replace(/,/g, ' '));
      utter.lang = 'th-TH';
      utter.rate = Math.min(1.15, Math.max(0.85, speed * 0.96));
      utter.pitch = 1.0;
      const voices = window.speechSynthesis.getVoices();
      const thaiVoices = voices.filter((v) => v.lang.toLowerCase().includes('th'));
      const bestThai =
        thaiVoices.find((v) => /natural|neural|google|premwadee|niwat|kanya/i.test(v.name)) ||
        thaiVoices[0];
      if (bestThai) {
        utter.voice = bestThai;
      }
      audioDoneForSceneRef.current = false;
      utter.onend = () => {
        audioDoneForSceneRef.current = true;
        audioEndedAtMsRef.current = performance.now();
      };
      utter.onerror = () => {
        audioDoneForSceneRef.current = true;
        audioEndedAtMsRef.current = performance.now();
      };
      window.speechSynthesis.speak(utter);
    } catch {
      audioDoneForSceneRef.current = true;
    }
  }, []);

  const fetchStudioAudioClip = useCallback(
    async (
      scene: TutorialScene,
      profileId: Exclude<VoiceProfileId, 'browser'>
    ): Promise<CachedAudioClip> => {
      const profile = VOICE_PROFILES.find((p) => p.id === profileId) || VOICE_PROFILES[0];
      const cacheKey = `${profile.id}|${scene.id}|${scene.narration}`;

      // 1) In-memory cache (0ms)
      const memCached = audioClipCache.get(cacheKey);
      if (memCached) return memCached;

      // 2) Persistent browser CacheStorage (0ms, survives page refresh without burning API quota!)
      const diskCached = await readClipFromBrowserCache(cacheKey);
      if (diskCached) return diskCached;

      // 3) If we already know the Free Tier daily quota is exhausted, skip doomed network call!
      if (quotaExhaustedRef.current) {
        throw new ClientQuotaExceededError(
          'โควตาสร้างเสียงพากย์ AI ฟรีรายวันเต็มแล้ว (10 ครั้ง/วัน) ระบบจึงสลับเป็นเสียงเบราว์เซอร์ให้อัตโนมัติ หากต้องการเพิ่มโควตาสามารถเลือก API Key แบบเปิด Billing ใน Settings > Secrets ได้ครับ'
        );
      }

      const inflight = inflightClipRequests.get(cacheKey);
      if (inflight) return inflight;

      const promise = (async () => {
        const res = await fetch('/api/tutorial-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: scene.narration,
            voiceName: profile.id,
            style: profile.style,
          }),
        });
        if (res.status === 429) {
          quotaExhaustedRef.current = true;
          let msg =
            'โควตาสร้างเสียงพากย์ AI ฟรีรายวันเต็มแล้ว (10 ครั้ง/วัน) ระบบจึงสลับเป็นเสียงเบราว์เซอร์ให้อัตโนมัติ หากต้องการเพิ่มโควตาสามารถเลือก API Key แบบเปิด Billing ใน Settings > Secrets ได้ครับ';
          try {
            const j = await res.json();
            if (typeof j?.message === 'string' && j.message) msg = j.message;
          } catch {
            // keep default Thai message
          }
          throw new ClientQuotaExceededError(msg);
        }
        if (!res.ok) {
          throw new Error(`TTS HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 100) {
          throw new Error('Empty TTS audio response');
        }
        // Persist in browser CacheStorage so replays/reloads never re-call API
        writeClipToBrowserCache(cacheKey, buf).catch(() => {});

        const durationSec = readWavDurationSec(buf);
        const blob = new Blob([buf], { type: 'audio/wav' });
        const blobUrl = URL.createObjectURL(blob);
        const clip: CachedAudioClip = { blobUrl, durationSec };
        audioClipCache.set(cacheKey, clip);
        return clip;
      })().finally(() => {
        inflightClipRequests.delete(cacheKey);
      });

      inflightClipRequests.set(cacheKey, promise);
      return promise;
    },
    []
  );

  // Quota-conscious prefetch: pre-fetch ONLY the next 1 scene (never blast multiple requests)
  const prefetchNextOne = useCallback(
    async (nextScene: TutorialScene | undefined, profileId: Exclude<VoiceProfileId, 'browser'>) => {
      if (!nextScene || quotaExhaustedRef.current) return;
      const token = ++prefetchAbortRef.current;
      try {
        if (prefetchAbortRef.current !== token) return;
        await fetchStudioAudioClip(nextScene, profileId);
      } catch {
        // Stop quietly on quota/network error
      }
    },
    [fetchStudioAudioClip]
  );

  const playSceneVoice = useCallback(
    async (
      scene: TutorialScene,
      nextScene: TutorialScene | undefined,
      speed: number,
      profileId: VoiceProfileId
    ) => {
      stopSpeech();
      const mySeq = voiceRequestSeqRef.current;

      if (profileId === 'browser') {
        speakBrowserFallback(scene.narration, speed);
        return;
      }

      const cacheKey = `${profileId}|${scene.id}|${scene.narration}`;
      const isMemCached = audioClipCache.has(cacheKey);

      isWaitingForAudioRef.current = true;
      audioDoneForSceneRef.current = false;
      if (!isMemCached && !quotaExhaustedRef.current) {
        setIsLoadingVoice(true);
      }

      try {
        const clip = await fetchStudioAudioClip(scene, profileId);
        if (voiceRequestSeqRef.current !== mySeq || !isPlayingRef.current) {
          isWaitingForAudioRef.current = false;
          setIsLoadingVoice(false);
          return;
        }

        const clipDur = clip.durationSec;
        if (clipDur > 0) {
          const syncedDur = Math.ceil((clipDur + 0.5) * 10) / 10;
          if (syncedDur > (sceneDurationsRef.current[scene.id] || scene.durationSec)) {
            sceneDurationsRef.current = { ...sceneDurationsRef.current, [scene.id]: syncedDur };
            setSceneDurations((prev) => ({ ...prev, [scene.id]: syncedDur }));
          }
        }

        const el = ensureAudioElement(isRecordingRef.current);
        if (!el) {
          isWaitingForAudioRef.current = false;
          audioDoneForSceneRef.current = true;
          setIsLoadingVoice(false);
          return;
        }

        el.onended = () => {
          if (voiceRequestSeqRef.current !== mySeq) return;
          audioDoneForSceneRef.current = true;
          audioEndedAtMsRef.current = performance.now();
        };
        el.onerror = () => {
          if (voiceRequestSeqRef.current !== mySeq) return;
          isWaitingForAudioRef.current = false;
          audioDoneForSceneRef.current = true;
          audioEndedAtMsRef.current = performance.now();
        };

        el.src = clip.blobUrl;
        el.playbackRate = speed;
        (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        el.currentTime = 0;

        await el.play();

        if (voiceRequestSeqRef.current !== mySeq) {
          el.pause();
          return;
        }

        isWaitingForAudioRef.current = false;
        setAiVoiceNotice(null);
        setIsLoadingVoice(false);

        // Prefetch ONLY the single next scene to preserve Free Tier quota
        prefetchNextOne(nextScene, profileId).catch(() => {});
      } catch (err) {
        if (voiceRequestSeqRef.current !== mySeq) return;
        isWaitingForAudioRef.current = false;
        setIsLoadingVoice(false);
        if (err instanceof ClientQuotaExceededError) {
          setAiVoiceNotice(err.message);
        } else {
          setAiVoiceNotice(
            'เชื่อมต่อเซิร์ฟเวอร์เสียง AI ไม่ได้ในขณะนี้ ระบบจึงสลับใช้เสียงบรรยายของเบราว์เซอร์ให้อัตโนมัติ'
          );
        }
        speakBrowserFallback(scene.narration, speed);
      }
    },
    [ensureAudioElement, fetchStudioAudioClip, prefetchNextOne, speakBrowserFallback, stopSpeech]
  );

  const stopRecordingAndSave = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    setIsRecording(false);
    isRecordingRef.current = false;
  }, []);

  // Reset cleanly when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setSceneIndex(0);
      sceneIndexRef.current = 0;
      setSceneElapsedSec(0);
      sceneElapsedRef.current = 0;
      setIsPlaying(true);
      isPlayingRef.current = true;
      lastSpokenKeyRef.current = '';
    } else {
      prefetchAbortRef.current += 1;
      stopSpeech();
      stopRecordingAndSave();
      setIsPreparingRecording(false);
      setPrepareProgress(null);
      lastSpokenKeyRef.current = '';
    }
  }, [isOpen, stopSpeech, stopRecordingAndSave]);

  // Escape & Spacebar keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === ' ' && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Pause/resume native audio cleanly when toggling play/pause
  useEffect(() => {
    if (!isOpen || isPreparingRecording) return;
    if (!voiceEnabled) {
      stopSpeech();
      return;
    }
    const el = audioElRef.current;
    if (!isPlaying) {
      if (el && !el.paused) {
        el.pause();
      }
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // ignore
      }
      return;
    }

    const scene = activeScenes[sceneIndex];
    if (!scene) return;
    const key = `${chapter}_${scene.id}_${sceneIndex}_${voiceProfile}`;
    if (lastSpokenKeyRef.current !== key) {
      lastSpokenKeyRef.current = key;
      const nextScene = activeScenes[sceneIndex + 1];
      playSceneVoice(scene, nextScene, playbackSpeed, voiceProfile);
    } else if (el && el.paused && !audioDoneForSceneRef.current && voiceProfile !== 'browser') {
      el.play().catch(() => {});
    }
  }, [
    isOpen,
    isPreparingRecording,
    isPlaying,
    voiceEnabled,
    voiceProfile,
    sceneIndex,
    chapter,
    activeScenes,
    playbackSpeed,
    playSceneVoice,
    stopSpeech,
  ]);

  // Smooth 30fps canvas render loop + audio-locked scene progression
  useEffect(() => {
    if (!isOpen) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastDrawTs = 0;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const scenes = activeScenesRef.current;
      let idx = sceneIndexRef.current;
      if (idx >= scenes.length) idx = 0;
      const currentScene = scenes[idx];

      if (currentScene) {
        const effDur = getEffectiveDuration(currentScene);
        let elapsed = sceneElapsedRef.current;

        if (isPlayingRef.current && !isWaitingForAudioRef.current) {
          const el = audioElRef.current;
          const usingStudioAudio =
            voiceEnabledRef.current &&
            voiceProfileRef.current !== 'browser' &&
            el &&
            !el.paused &&
            el.duration > 0;

          if (usingStudioAudio) {
            elapsed = Math.min(effDur, Math.max(elapsed, el.currentTime));
          } else {
            elapsed += dtSec * speedRef.current;
          }

          const voiceStillSpeaking =
            voiceEnabledRef.current && !audioDoneForSceneRef.current;

          const pauseAfterVoiceDone =
            !voiceEnabledRef.current ||
            (audioDoneForSceneRef.current && now - audioEndedAtMsRef.current >= 350);

          if (elapsed >= effDur && !voiceStillSpeaking && pauseAfterVoiceDone) {
            if (idx < scenes.length - 1) {
              idx = idx + 1;
              elapsed = 0;
              sceneIndexRef.current = idx;
              sceneElapsedRef.current = 0;
              setSceneIndex(idx);
              setSceneElapsedSec(0);
            } else {
              elapsed = effDur;
              sceneElapsedRef.current = elapsed;
              setSceneElapsedSec(elapsed);
              setIsPlaying(false);
              isPlayingRef.current = false;
              if (isRecordingRef.current) {
                stopRecordingAndSave();
              }
            }
          } else {
            const clamped = Math.min(effDur, elapsed);
            sceneElapsedRef.current = clamped;
            if (now - lastDrawTs >= 32) {
              setSceneElapsedSec(clamped);
            }
          }
        }

        if (now - lastDrawTs >= 32) {
          lastDrawTs = now;
          const canvas = canvasRef.current;
          if (canvas) {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              const drawScene = scenes[sceneIndexRef.current] || currentScene;
              const drawDur = getEffectiveDuration(drawScene);
              const prog = drawDur > 0 ? Math.min(1, sceneElapsedRef.current / drawDur) : 0;
              renderTutorialFrame(ctx, drawScene, sceneIndexRef.current, scenes.length, prog);
            }
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, getEffectiveDuration, stopRecordingAndSave]);

  const totalDurationSec = useMemo(
    () =>
      activeScenes.reduce(
        (acc, s) => acc + Math.max(s.durationSec, sceneDurations[s.id] || 0),
        0
      ),
    [activeScenes, sceneDurations]
  );

  const globalElapsedSec = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < sceneIndex && i < activeScenes.length; i++) {
      const s = activeScenes[i];
      sum += Math.max(s.durationSec, sceneDurations[s.id] || 0);
    }
    return Math.min(totalDurationSec, sum + sceneElapsedSec);
  }, [activeScenes, sceneIndex, sceneElapsedSec, sceneDurations, totalDurationSec]);

  const handleSelectChapter = (nextChapter: TutorialChapterId) => {
    if (isRecording) stopRecordingAndSave();
    stopSpeech();
    lastSpokenKeyRef.current = '';
    setChapter(nextChapter);
    setSceneIndex(0);
    sceneIndexRef.current = 0;
    setSceneElapsedSec(0);
    sceneElapsedRef.current = 0;
    setIsPlaying(true);
    isPlayingRef.current = true;
  };

  const handleJumpScene = (idx: number) => {
    const safeIdx = Math.max(0, Math.min(activeScenes.length - 1, idx));
    stopSpeech();
    lastSpokenKeyRef.current = '';
    setSceneIndex(safeIdx);
    sceneIndexRef.current = safeIdx;
    setSceneElapsedSec(0);
    sceneElapsedRef.current = 0;
    setIsPlaying(true);
    isPlayingRef.current = true;
  };

  const handleScrubTimeline = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetSec = Number(e.target.value);
    let acc = 0;
    for (let i = 0; i < activeScenes.length; i++) {
      const s = activeScenes[i];
      const dur = Math.max(s.durationSec, sceneDurations[s.id] || 0);
      if (targetSec <= acc + dur || i === activeScenes.length - 1) {
        stopSpeech();
        lastSpokenKeyRef.current = '';
        setSceneIndex(i);
        sceneIndexRef.current = i;
        const localElapsed = Math.max(0, Math.min(dur, targetSec - acc));
        setSceneElapsedSec(localElapsed);
        sceneElapsedRef.current = localElapsed;
        break;
      }
      acc += dur;
    }
  };

  const handleTogglePlay = () => {
    const cur = activeScenes[sceneIndex];
    const curDur = cur ? Math.max(cur.durationSec, sceneDurations[cur.id] || 0) : 0;
    if (!isPlaying && sceneIndex === activeScenes.length - 1 && sceneElapsedSec >= curDur - 0.1) {
      lastSpokenKeyRef.current = '';
      setSceneIndex(0);
      sceneIndexRef.current = 0;
      setSceneElapsedSec(0);
      sceneElapsedRef.current = 0;
      setIsPlaying(true);
      isPlayingRef.current = true;
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const handleStartVideoRecording = async () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      onNotify?.('เบราว์เซอร์นี้ไม่รองรับการบันทึกไฟล์วิดีโออัตโนมัติ (แนะนำใช้ Chrome หรือ Edge)');
      return;
    }

    stopSpeech();
    setIsPlaying(false);
    isPlayingRef.current = false;

    const useStudioAudio = voiceEnabled && voiceProfile !== 'browser';
    if (useStudioAudio) {
      setIsPreparingRecording(true);
      setPrepareProgress({ done: 0, total: activeScenes.length });

      let done = 0;
      const updatedDurations: Record<string, number> = {};
      for (const s of activeScenes) {
        try {
          const clip = await fetchStudioAudioClip(s, voiceProfile);
          if (clip.durationSec > 0) {
            const needed = Math.ceil((clip.durationSec + 0.5) * 10) / 10;
            if (needed > s.durationSec) {
              updatedDurations[s.id] = needed;
            }
          }
        } catch (err) {
          if (err instanceof ClientQuotaExceededError) {
            setAiVoiceNotice(err.message);
            break;
          }
        }
        done += 1;
        setPrepareProgress({ done, total: activeScenes.length });
      }
      if (Object.keys(updatedDurations).length > 0) {
        setSceneDurations((prev) => ({ ...prev, ...updatedDurations }));
        sceneDurationsRef.current = { ...sceneDurationsRef.current, ...updatedDurations };
      }
      setIsPreparingRecording(false);
      setPrepareProgress(null);
    }

    try {
      ensureAudioElement(useStudioAudio);
      const videoStream = canvas.captureStream(30);
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

      if (useStudioAudio && recordAudioDestRef.current) {
        tracks.push(...recordAudioDestRef.current.stream.getAudioTracks());
      }

      const combinedStream = new MediaStream(tracks);
      const preferredTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType
        ? new MediaRecorder(combinedStream, {
            mimeType,
            videoBitsPerSecond: 3_500_000,
            audioBitsPerSecond: 128_000,
          })
        : new MediaRecorder(combinedStream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      const chapterSnapshot = chapter;
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: mimeType || 'video/webm' });
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `คู่มือระบบเงินหลักประกัน-${chapterSnapshot}.webm`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          onNotify?.('บันทึกไฟล์วิดีโอคู่มือ (.webm) ลงเครื่องเรียบร้อยแล้ว!');
        }
        videoStream.getTracks().forEach((tr) => tr.stop());
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      isRecordingRef.current = true;

      lastSpokenKeyRef.current = '';
      setPlaybackSpeed(1);
      speedRef.current = 1;
      setSceneIndex(0);
      sceneIndexRef.current = 0;
      setSceneElapsedSec(0);
      sceneElapsedRef.current = 0;
      setIsPlaying(true);
      isPlayingRef.current = true;

      onNotify?.(
        useStudioAudio && !quotaExhaustedRef.current
          ? 'กำลังบันทึกวิดีโอ HD 720p พร้อมเสียงพากย์สตูดิโอ AI (เมื่อจบตอนจะดาวน์โหลดไฟล์ให้อัตโนมัติ)'
          : 'กำลังบันทึกวิดีโอ HD 720p อัตโนมัติ (เมื่อจบตอนจะดาวน์โหลดไฟล์ให้อัตโนมัติ)'
      );
    } catch (err: any) {
      setIsRecording(false);
      isRecordingRef.current = false;
      onNotify?.(`ไม่สามารถเริ่มบันทึกวิดีโอได้: ${err?.message || 'โปรดลองใหม่อีกครั้ง'}`);
    }
  };

  if (!isOpen) return null;

  const currentScene = activeScenes[sceneIndex] || activeScenes[0];

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-2.5 sm:p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150 print:hidden"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="video-tutorial-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl bg-[#FFFDF7] border-3 border-black rounded-2xl shadow-[10px_10px_0px_0px_#000000] overflow-hidden flex flex-col max-h-[94vh]"
      >
        {/* Modal Header */}
        <div className="bg-[#FFE500] border-b-3 border-black px-4 py-3 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-black text-[#FFE500] flex items-center justify-center shrink-0">
              <Film className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="video-tutorial-title"
                className="text-sm sm:text-base font-black text-black leading-tight truncate flex items-center gap-2"
              >
                <span>คู่มือวิดีโอการใช้งานระบบ (เสียงพากย์สตูดิโอ HD)</span>
                <span className="hidden sm:inline-block text-[10px] font-black px-2 py-0.5 rounded bg-white border border-black">
                  โหมดผู้พัฒนาระบบ
                </span>
              </h2>
              <p className="text-[11px] font-bold text-black/80 truncate">
                บันทึกเงินหลักประกัน 4 ขั้นตอนตรงฟอร์มจริง · แจ้งแก้ไข &amp; ติดตามสถานะ · ฝั่งแอดมินตอบกลับ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onSwitchToInfographic && !isRecording && !isPreparingRecording && (
              <button
                type="button"
                onClick={onSwitchToInfographic}
                title="เปิดคู่มือแบบ Infographic (ไม่ต้องใช้เสียง + ดาวน์โหลดภาพ PNG ได้)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-white hover:bg-[#ECFDF5] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
              >
                <FileImage className="w-3.5 h-3.5" />
                <span className="hidden md:inline">แบบ Infographic</span>
              </button>
            )}

            {isPreparingRecording ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-white text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] whitespace-nowrap">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  เตรียมเสียง AI ({prepareProgress?.done || 0}/{prepareProgress?.total || activeScenes.length})...
                </span>
              </div>
            ) : isRecording ? (
              <button
                type="button"
                onClick={stopRecordingAndSave}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#FF6B6B] hover:bg-[#EF4444] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-black" />
                <span>หยุด &amp; บันทึกไฟล์</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartVideoRecording}
                title="บันทึกตอนที่เลือกอยู่เป็นไฟล์วิดีโอ HD พร้อมเสียงพากย์ (.webm)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 stroke-[2.5]" />
                <span className="hidden sm:inline">บันทึกวิดีโอพร้อมเสียง (.webm)</span>
                <span className="sm:hidden">บันทึกวิดีโอ</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่างคู่มือวิดีโอ"
              className="w-8 h-8 rounded-lg bg-white hover:bg-[#FF6B6B] border-2 border-black flex items-center justify-center text-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer"
            >
              <X className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>
        </div>

        {/* Chapter Tabs Bar */}
        <div className="bg-white border-b-2 border-black px-4 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {TUTORIAL_CHAPTERS.map((ch) => {
            const active = chapter === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => handleSelectChapter(ch.id)}
                className={`px-3 py-1.5 rounded-lg border-2 text-xs font-black transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-black text-black shadow-[2px_2px_0px_0px_#000000]'
                    : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-black hover:text-black'
                }`}
                style={active ? { backgroundColor: ch.badgeColor } : undefined}
              >
                {ch.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Body: Left 16:9 HD Player + Right Scene Playlist */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 bg-[#FFFDF7]">
          {/* Video Stage + Transport Controls */}
          <div className="lg:col-span-8 flex flex-col gap-3">
            <div className="relative w-full aspect-video bg-slate-950 rounded-xl border-3 border-black shadow-[5px_5px_0px_0px_#000000] overflow-hidden">
              <canvas
                ref={canvasRef}
                width={VIDEO_WIDTH}
                height={VIDEO_HEIGHT}
                onClick={handleTogglePlay}
                className="w-full h-full block cursor-pointer"
              />

              {isRecording && (
                <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FF6B6B] border-2 border-black text-black text-[11px] font-black shadow-[2px_2px_0px_0px_#000000]">
                  <span className="w-2.5 h-2.5 rounded-full bg-black animate-pulse" />
                  <span>REC · กำลังบันทึกวิดีโอ HD + เสียงพากย์...</span>
                </div>
              )}

              {isLoadingVoice && isPlaying && !isRecording && (
                <div className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FFE500] border-2 border-black text-black text-[11px] font-black shadow-[2px_2px_0px_0px_#000000]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>กำลังเตรียมเสียงพากย์สตูดิโอ...</span>
                </div>
              )}

              {!isPlaying && !isPreparingRecording && (
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label="เล่นวิดีโอต่อ"
                  className="absolute inset-0 bg-black/25 flex items-center justify-center cursor-pointer group"
                >
                  <span className="w-16 h-16 rounded-2xl bg-[#FFE500] group-hover:bg-[#6EE7B7] border-3 border-black shadow-[5px_5px_0px_0px_#000000] flex items-center justify-center transition">
                    <Play className="w-8 h-8 text-black fill-black ml-1" />
                  </span>
                </button>
              )}
            </div>

            {/* Scrubber & Controls Bar */}
            <div className="bg-white border-2 border-black rounded-xl p-3 shadow-[4px_4px_0px_0px_#000000] space-y-2.5">
              {/* Scrubber */}
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono font-black text-black tabular-nums shrink-0">
                  {formatTimeSec(globalElapsedSec)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalDurationSec)}
                  step={0.1}
                  value={globalElapsedSec}
                  onChange={handleScrubTimeline}
                  aria-label="แถบเวลาวิดีโอ"
                  className="flex-1 accent-black h-2 cursor-pointer"
                />
                <span className="text-[11px] font-mono font-black text-slate-600 tabular-nums shrink-0">
                  {formatTimeSec(totalDurationSec)}
                </span>
              </div>

              {/* Control Buttons Row */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border-2 border-black bg-[#FFE500] hover:bg-[#FDE047] text-black text-xs font-black shadow-[2px_2px_0px_0px_#000000] cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5 fill-black" />
                        <span>หยุดชั่วคราว</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-black" />
                        <span>เล่นวิดีโอ</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleJumpScene(sceneIndex - 1)}
                    disabled={sceneIndex === 0}
                    title="ซีนก่อนหน้า"
                    className="p-1.5 rounded-lg border-2 border-black bg-white hover:bg-slate-100 disabled:opacity-40 text-black cursor-pointer"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleJumpScene(sceneIndex + 1)}
                    disabled={sceneIndex >= activeScenes.length - 1}
                    title="ซีนถัดไป"
                    className="p-1.5 rounded-lg border-2 border-black bg-white hover:bg-slate-100 disabled:opacity-40 text-black cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleJumpScene(0)}
                    title="เล่นใหม่ตั้งแต่ต้น"
                    className="p-1.5 rounded-lg border-2 border-black bg-white hover:bg-slate-100 text-black cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {/* Speed Selector */}
                  <div className="inline-flex items-center border-2 border-black rounded-lg overflow-hidden bg-white">
                    {([0.8, 1, 1.25] as const).map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackSpeed(spd)}
                        className={`px-2 py-1 text-[11px] font-mono font-black cursor-pointer ${
                          playbackSpeed === spd
                            ? 'bg-[#FFE500] text-black'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>

                  {/* Studio AI Voice Profile Selector */}
                  <div className="inline-flex items-center gap-1 border-2 border-black rounded-lg bg-[#FFFDF7] px-2 py-1">
                    <Mic className="w-3.5 h-3.5 text-black shrink-0" />
                    <select
                      value={voiceProfile}
                      onChange={(e) => {
                        const nextProfile = e.target.value as VoiceProfileId;
                        stopSpeech();
                        lastSpokenKeyRef.current = '';
                        quotaExhaustedRef.current = false;
                        setAiVoiceNotice(null);
                        setVoiceProfile(nextProfile);
                      }}
                      aria-label="เลือกเสียงผู้บรรยาย"
                      className="text-[11px] font-black text-black bg-transparent focus:outline-none cursor-pointer"
                    >
                      {VOICE_PROFILES.map((vp) => (
                        <option key={vp.id} value={vp.id}>
                          {vp.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Thai Narration Toggle */}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !voiceEnabled;
                      setVoiceEnabled(next);
                      if (!next) {
                        stopSpeech();
                      } else {
                        lastSpokenKeyRef.current = '';
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 border-black text-xs font-black cursor-pointer ${
                      voiceEnabled
                        ? 'bg-[#6EE7B7] text-black shadow-[2px_2px_0px_0px_#000000]'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    <span>{voiceEnabled ? 'เสียง: เปิด' : 'เสียง: ปิด'}</span>
                  </button>
                </div>
              </div>

              {aiVoiceNotice && voiceProfile !== 'browser' && (
                <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border-2 border-amber-500 rounded-lg px-2.5 py-1.5 leading-relaxed flex flex-wrap items-center justify-between gap-2">
                  <span>{aiVoiceNotice}</span>
                  {onSwitchToInfographic && (
                    <button
                      type="button"
                      onClick={onSwitchToInfographic}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-2 border-black bg-[#6EE7B7] hover:bg-[#34D399] text-black text-[11px] font-black cursor-pointer shrink-0"
                    >
                      <FileImage className="w-3.5 h-3.5" />
                      <span>เปิดคู่มือแบบ Infographic แทน</span>
                    </button>
                  )}
                </div>
              )}

              {/* Active Scene Narration Script Box */}
              {currentScene && (
                <div className="pt-2 border-t border-slate-200 text-xs text-slate-800 leading-relaxed flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-black shrink-0 mt-0.5" />
                  <div>
                    <span className="font-black text-black">บทบรรยายซีนปัจจุบัน: </span>
                    <span className="font-medium">{currentScene.narration.replace(/,/g, ' ')}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Scene Playlist Sidebar */}
          <div className="lg:col-span-4 bg-white border-2 border-black rounded-xl p-3 shadow-[4px_4px_0px_0px_#000000] flex flex-col max-h-[540px]">
            <div className="flex items-center justify-between pb-2 mb-2 border-b-2 border-black shrink-0">
              <span className="text-xs font-black text-black">
                สารบัญขั้นตอน ({activeScenes.length} ซีน)
              </span>
              <span className="text-[11px] font-mono font-bold text-slate-600 tabular-nums">
                รวม {formatTimeSec(totalDurationSec)}
              </span>
            </div>

            <div className="overflow-y-auto space-y-1.5 pr-0.5 flex-1">
              {activeScenes.map((scene, idx) => {
                const isCurrent = idx === sceneIndex;
                const isCompleted = idx < sceneIndex;
                const dur = Math.max(scene.durationSec, sceneDurations[scene.id] || 0);
                const badgeBg =
                  scene.chapter === 'record'
                    ? '#6EE7B7'
                    : scene.chapter === 'correction'
                    ? '#BFDBFE'
                    : '#E9D5FF';

                return (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => handleJumpScene(idx)}
                    className={`w-full text-left p-2.5 rounded-xl border-2 transition cursor-pointer flex items-start gap-2.5 ${
                      isCurrent
                        ? 'bg-[#FFE500] border-black shadow-[2px_2px_0px_0px_#000000]'
                        : 'bg-[#FFFDF7] border-slate-200 hover:border-black'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-md border border-black flex items-center justify-center text-[11px] font-black text-black shrink-0 mt-0.5 tabular-nums"
                      style={{ backgroundColor: isCurrent ? '#FFFFFF' : badgeBg }}
                    >
                      {isCompleted ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" /> : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-black text-black leading-snug">
                        {scene.title}
                      </div>
                      <div className="text-[10px] font-bold text-slate-600 mt-0.5 truncate">
                        {scene.chapterLabel} · {Math.round(dur)} วิ
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
