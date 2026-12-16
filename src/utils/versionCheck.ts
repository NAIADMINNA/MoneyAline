import { useState, useEffect, useCallback, useRef } from 'react';

export const CURRENT_APP_VERSION = '1.3.5';
export const CURRENT_BUILD_TIME = '2026-12-16T02:38:00Z';

const VERSION_POLL_INTERVAL_MS = 30_000;
const AUTO_UPDATE_COUNTDOWN_SECONDS = 10;
const TYPING_IDLE_GRACE_MS = 10_000;
const AUTO_RELOAD_GUARD_KEY = 'doe_auto_reloaded_version_v1';
const AUTO_RELOAD_GUARD_TTL_MS = 3 * 60 * 1000;

export interface VersionInfo {
  version: string;
  buildTime: string;
  description?: string;
}

export interface UseVersionAutoUpdateOptions {
  /** True while the user has unsaved form input, an in-flight upload, or an open receipt/modal */
  isBusy?: boolean;
}

function wasRecentlyAutoReloaded(targetVersion: string): boolean {
  if (!targetVersion) return false;
  try {
    const raw = sessionStorage.getItem(AUTO_RELOAD_GUARD_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { version?: string; at?: number };
    if (
      parsed.version === targetVersion &&
      typeof parsed.at === 'number' &&
      Date.now() - parsed.at < AUTO_RELOAD_GUARD_TTL_MS
    ) {
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function markAutoReloaded(targetVersion?: string): void {
  if (!targetVersion) return;
  try {
    sessionStorage.setItem(
      AUTO_RELOAD_GUARD_KEY,
      JSON.stringify({ version: targetVersion, at: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * ดึงข้อมูลเวอร์ชันล่าสุดจากเซิร์ฟเวอร์ โดยไม่ดึงจากแคชของเบราว์เซอร์
 */
export async function checkServerVersion(): Promise<{
  hasUpdate: boolean;
  serverVersion: string;
  buildTime?: string;
  description?: string;
}> {
  try {
    const res = await fetch(`/version.json?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });

    if (!res.ok) {
      return { hasUpdate: false, serverVersion: CURRENT_APP_VERSION };
    }

    const data: VersionInfo = await res.json();
    const serverVer = data.version || CURRENT_APP_VERSION;
    const hasUpdate = serverVer !== CURRENT_APP_VERSION;

    return {
      hasUpdate,
      serverVersion: serverVer,
      buildTime: data.buildTime,
      description: data.description,
    };
  } catch {
    // กรณีออฟไลน์หรือไม่สามารถติดต่อเซิร์ฟเวอร์ได้
    return { hasUpdate: false, serverVersion: CURRENT_APP_VERSION };
  }
}

/**
 * ดำเนินการรีเฟรชอัปเดตระบบไปยังเวอร์ชันใหม่ทันที พร้อมล้างแคช Service Worker
 */
export async function forceUpdateApp(targetVersion?: string): Promise<void> {
  if (targetVersion) {
    markAutoReloaded(targetVersion);
  }

  try {
    // แจ้งเตือนแท็บอื่น ๆ ในเบราว์เซอร์เดียวกันให้รับรู้ว่ามีเวอร์ชันใหม่แล้ว
    broadcastAppUpdate(
      targetVersion
        ? { version: targetVersion, buildTime: new Date().toISOString() }
        : undefined
    );

    // 1. ส่งข้อความให้ Service Worker ใหม่อัปเดตข้ามการรอ (skipWaiting)
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        await reg.update().catch(() => {});
      }
    }

    // 2. ล้าง Cache Storage ของเบราว์เซอร์สำหรับโค้ดเก่า
    if ('caches' in window) {
      const cacheNames = await caches.keys();
      await Promise.all(cacheNames.map((name) => caches.delete(name)));
    }
  } catch (e) {
    console.error('Error clearing caches during update', e);
  } finally {
    // 3. รีโหลดหน้าเว็บเพื่อโหลดบันเดิลล่าสุดจากเซิร์ฟเวอร์
    window.location.reload();
  }
}

/**
 * Custom Hook สำหรับตรวจจับและอัปเดตเวอร์ชันอัตโนมัติอย่างปลอดภัย (Smart Safe Auto-Update)
 * - ตรวจสอบเวอร์ชันใหม่ทุก 30 วินาที, เมื่อสลับกลับมาที่แท็บ, และเมื่อเชื่อมต่ออินเทอร์เน็ตใหม่
 * - เมื่อพบเวอร์ชันใหม่และเครื่องไม่ได้คีย์ข้อมูลค้างอยู่หรือกำลังส่งข้อมูล:
 *   - หากแท็บอยู่เบื้องหลัง (hidden) จะอัปเดตทันที
 *   - หากแท็บเปิดอยู่ จะนับถอยหลัง 10 วินาทีแล้วอัปเดตให้เองอัตโนมัติ
 * - หากกำลังคีย์ฟอร์มหรือส่งข้อมูลค้างอยู่ จะรอจนเสร็จก่อนอัปเดตเพื่อไม่ให้ข้อมูลสูญหาย
 */
export function useVersionAutoUpdate(options: UseVersionAutoUpdateOptions = {}) {
  const { isBusy = false } = options;

  const [hasNewVersion, setHasNewVersion] = useState(false);
  const [newVersionInfo, setNewVersionInfo] = useState<VersionInfo | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [isAutoUpdatePaused, setIsAutoUpdatePaused] = useState(false);
  const [isTypingRecently, setIsTypingRecently] = useState(false);
  const [autoUpdateSecondsLeft, setAutoUpdateSecondsLeft] = useState<number | null>(null);

  const isReloadingRef = useRef(false);
  const typingTimerRef = useRef<number | null>(null);

  const triggerSafeReload = useCallback((targetVersion?: string) => {
    if (isReloadingRef.current) return;
    isReloadingRef.current = true;
    forceUpdateApp(targetVersion);
  }, []);

  const performCheck = useCallback(async () => {
    if (isReloadingRef.current) return;
    setIsChecking(true);
    try {
      const result = await checkServerVersion();
      if (result.hasUpdate) {
        setHasNewVersion(true);
        setNewVersionInfo({
          version: result.serverVersion,
          buildTime: result.buildTime || '',
          description: result.description,
        });
      }
    } finally {
      setIsChecking(false);
    }
  }, []);

  // ตรวจจับการพิมพ์งานบนหน้าเว็บ เพื่อไม่ให้รีเฟรชแทรกระหว่างเจ้าหน้าที่พิมพ์ข้อมูล
  useEffect(() => {
    const markTypingActivity = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        setIsTypingRecently(true);
        if (typingTimerRef.current !== null) {
          window.clearTimeout(typingTimerRef.current);
        }
        typingTimerRef.current = window.setTimeout(() => {
          setIsTypingRecently(false);
        }, TYPING_IDLE_GRACE_MS);
      }
    };

    window.addEventListener('input', markTypingActivity, true);
    window.addEventListener('keydown', markTypingActivity, true);

    return () => {
      window.removeEventListener('input', markTypingActivity, true);
      window.removeEventListener('keydown', markTypingActivity, true);
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    // 1. ตรวจสอบทันทีหลังจากโหลดระบบ
    const initialTimer = window.setTimeout(() => {
      performCheck();
    }, 2500);

    // 2. ตรวจสอบซ้ำเป็นระยะทุก 30 วินาที
    const intervalTimer = window.setInterval(() => {
      performCheck();
    }, VERSION_POLL_INTERVAL_MS);

    // 3. ตรวจสอบเมื่อผู้ใช้สลับหน้าต่างหรือแท็บกลับมาที่ระบบ
    const handleFocus = () => {
      performCheck();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        performCheck();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // 4. ตรวจสอบเมื่ออุปกรณ์กลับมาออนไลน์
    const handleOnline = () => {
      performCheck();
    };
    window.addEventListener('online', handleOnline);

    // 5. ดักจับ Service Worker อัปเดตเสร็จ
    const handleControllerChange = () => {
      setHasNewVersion(true);
      performCheck();
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    }

    // 6. ดักจับ BroadcastChannel ข้ามแท็บในเบราว์เซอร์เดียวกัน
    let broadcastChannel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        broadcastChannel = new BroadcastChannel('doe_version_broadcast_channel');
        broadcastChannel.onmessage = (event) => {
          if (event.data?.type === 'FORCE_UPDATE' || event.data?.type === 'NEW_VERSION') {
            setHasNewVersion(true);
            if (event.data.versionInfo) {
              setNewVersionInfo(event.data.versionInfo);
            }
          }
        };
      }
    } catch {
      // ignore
    }

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
      if (broadcastChannel) {
        broadcastChannel.close();
      }
    };
  }, [performCheck]);

  const targetVersion = newVersionInfo?.version || '';
  const blockedByLoopGuard = targetVersion ? wasRecentlyAutoReloaded(targetVersion) : false;
  const isWaitingForIdle = hasNewVersion && (isBusy || isTypingRecently);
  const canAutoUpdateNow =
    hasNewVersion &&
    !isBusy &&
    !isTypingRecently &&
    !isAutoUpdatePaused &&
    !dismissed &&
    !blockedByLoopGuard;

  // Smart Safe Auto-Update Countdown
  useEffect(() => {
    if (!canAutoUpdateNow) {
      setAutoUpdateSecondsLeft(null);
      return;
    }

    // หากแท็บเปิดอยู่เบื้องหลังและไม่มีงานค้างอยู่ อัปเดตทันทีเพื่อให้พร้อมใช้เมื่อสลับกลับมา
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      triggerSafeReload(targetVersion || undefined);
      return;
    }

    setAutoUpdateSecondsLeft(AUTO_UPDATE_COUNTDOWN_SECONDS);

    const countdownInterval = window.setInterval(() => {
      setAutoUpdateSecondsLeft((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(countdownInterval);
          triggerSafeReload(targetVersion || undefined);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      window.clearInterval(countdownInterval);
    };
  }, [canAutoUpdateNow, targetVersion, triggerSafeReload]);

  const applyUpdate = useCallback(() => {
    triggerSafeReload(targetVersion || undefined);
  }, [targetVersion, triggerSafeReload]);

  const pauseAutoUpdate = useCallback(() => {
    setIsAutoUpdatePaused(true);
    setAutoUpdateSecondsLeft(null);
  }, []);

  const resumeAutoUpdate = useCallback(() => {
    setIsAutoUpdatePaused(false);
  }, []);

  const dismiss = useCallback(() => {
    setIsAutoUpdatePaused(true);
    setDismissed(true);
    setAutoUpdateSecondsLeft(null);
  }, []);

  return {
    hasNewVersion: hasNewVersion && !dismissed,
    newVersionInfo,
    isChecking,
    checkNow: performCheck,
    applyUpdate,
    dismiss,
    pauseAutoUpdate,
    resumeAutoUpdate,
    isAutoUpdatePaused,
    isWaitingForIdle,
    autoUpdateSecondsLeft,
    currentVersion: CURRENT_APP_VERSION,
  };
}

/**
 * ส่งสัญญาณแจ้งเตือนอัปเดตไปยังทุกแท็บที่เปิดอยู่ในเบราว์เซอร์
 */
export function broadcastAppUpdate(versionInfo?: VersionInfo) {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('doe_version_broadcast_channel');
      channel.postMessage({ type: 'NEW_VERSION', versionInfo });
      channel.close();
    }
  } catch (e) {
    console.error('Broadcast failed', e);
  }
}
