import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudLightning,
  ExternalLink,
  Flame,
  Globe,
  Headphones,
  Info,
  Link2,
  Lock,
  Mail,
  MapPin,
  Radio,
  RefreshCw,
  RotateCcw,
  Server,
  Users,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import type {
  PublicDashboardResponse,
  PublicDashboardWeatherAlert,
  PublicLandingResponse,
} from '../types/dvswitch';
import { createBoostedPlaybackChain } from '../lib/browserMicCapture';
import heroSummitImg from '../assets/images/ham_repeater_summit_1796523425723.jpg';

interface PublicLandingViewProps {
  data: PublicLandingResponse;
  isPreviewMode?: boolean;
  onOpenLogin: () => void;
  onReturnToConsole?: () => void;
}

type PublicViewTab = 'dashboard' | 'info';

function formatDuration(sec: number | undefined): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '0s';
  const rounded = Math.round(sec);
  if (rounded < 60) return `${rounded}s`;
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

function formatAlertDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return timeStr;
    const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `${dateStr} ${timeStr}`;
  } catch {
    return iso;
  }
}

function dbToPercent(db: number): number {
  const clamped = Math.max(-60, Math.min(0, Number.isFinite(db) ? db : -60));
  return Math.round(((clamped + 60) / 60) * 100);
}

function formatCountdownMmSs(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function PublicLandingView({
  data,
  isPreviewMode = false,
  onOpenLogin,
  onReturnToConsole,
}: PublicLandingViewProps) {
  const { landing, needsSetup, liveSummary } = data;
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const resolveInitialView = (): PublicViewTab => {
    if (!landing.dashboardEnabled) return 'info';
    if (typeof window !== 'undefined') {
      const host = window.location.hostname.toLowerCase();
      const pathname = window.location.pathname.toLowerCase();
      if (
        (landing.dashboardDomain && host === landing.dashboardDomain.toLowerCase()) ||
        pathname.startsWith('/dashboard') ||
        pathname.startsWith('/dash')
      ) {
        return 'dashboard';
      }
    }
    return landing.defaultPublicView === 'info' ? 'info' : 'dashboard';
  };

  const [activeView, setActiveView] = useState<PublicViewTab>(resolveInitialView);
  const [dashData, setDashData] = useState<PublicDashboardResponse | null>(null);
  const [expandedAlertIds, setExpandedAlertIds] = useState<Record<string, boolean>>({});
  const [dashLoading, setDashLoading] = useState(false);

  useEffect(() => {
    if (!landing.dashboardEnabled && activeView === 'dashboard') {
      setActiveView('info');
    }
  }, [landing.dashboardEnabled, activeView]);

  const fetchPublicDashboard = useCallback(async (quiet = false) => {
    if (!landing.dashboardEnabled) return;
    if (!quiet) setDashLoading(true);
    try {
      const res = await fetch('/api/public/dashboard', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) return;
      const payload = (await res.json()) as PublicDashboardResponse;
      setDashData(payload);
    } catch {
      // Non-fatal network error on auto-poll
    } finally {
      if (!quiet) setDashLoading(false);
    }
  }, [landing.dashboardEnabled]);

  useEffect(() => {
    if (!landing.dashboardEnabled || activeView !== 'dashboard') return;
    void fetchPublicDashboard(false);
    const intervalMs = Math.max(3, Math.min(30, landing.refreshIntervalSec || 5)) * 1000;
    const timer = window.setInterval(() => {
      void fetchPublicDashboard(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [landing.dashboardEnabled, landing.refreshIntervalSec, activeView, fetchPublicDashboard]);

  // --------------------------------------------------------------------------
  // Public RX-Only Audio Monitor with 10-Minute Auto-Disconnect Timer
  // --------------------------------------------------------------------------
  const publicAudioInfo = dashData?.publicAudioMonitor;
  const publicAudioEnabled = Boolean(
    landing.dashboardEnabled &&
      (publicAudioInfo ? publicAudioInfo.enabled : landing.publicAudioMonitorEnabled)
  );
  const configuredAudioTimeoutSec = Math.max(
    60,
    Math.min(
      30 * 60,
      publicAudioInfo?.timeoutSec ?? (landing.publicAudioMonitorTimeoutMin || 10) * 60
    )
  );

  const allowedAudioBridges = useMemo(() => {
    if (publicAudioInfo?.allowedBridges && publicAudioInfo.allowedBridges.length > 0) {
      return publicAudioInfo.allowedBridges;
    }
    return (dashData?.bridges ?? [])
      .filter((b) => b.audioMonitorAllowed)
      .map((b) => ({ id: b.id, name: b.name, mode: b.mode }));
  }, [dashData?.bridges, publicAudioInfo?.allowedBridges]);

  const requireListenerName =
    publicAudioInfo?.requireListenerName ?? landing.publicAudioMonitorRequireName !== false;
  const publicListenersList = publicAudioInfo?.listeners ?? [];

  const [listenerName, setListenerName] = useState<string>('');
  const [selectedAudioBridgeId, setSelectedAudioBridgeId] = useState<string>('');
  const [audioMonitorOn, setAudioMonitorOn] = useState(false);
  const [audioSessionNonce, setAudioSessionNonce] = useState(0);
  const [audioStatus, setAudioStatus] = useState<'off' | 'connecting' | 'listening' | 'receiving' | 'error'>('off');
  const [audioVolume, setAudioVolume] = useState(1.5);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [audioRxFrames, setAudioRxFrames] = useState(0);
  const [audioRemainingSec, setAudioRemainingSec] = useState<number | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef(0);
  const receivingTimerRef = useRef<number | null>(null);
  const audioDeadlineRef = useRef<number | null>(null);

  useEffect(() => {
    if (allowedAudioBridges.length === 0) {
      if (audioMonitorOn) {
        setAudioMonitorOn(false);
        setAudioStatus('off');
      }
      return;
    }
    if (!selectedAudioBridgeId || !allowedAudioBridges.some((b) => b.id === selectedAudioBridgeId)) {
      setSelectedAudioBridgeId(allowedAudioBridges[0].id);
    }
  }, [allowedAudioBridges, selectedAudioBridgeId, audioMonitorOn]);

  // Stop public audio cleanly if visitor switches away from the Live Dashboard tab or monitor is disabled
  useEffect(() => {
    if (!publicAudioEnabled || activeView !== 'dashboard') {
      setAudioMonitorOn(false);
      setAudioStatus('off');
      setAudioRemainingSec(null);
      audioDeadlineRef.current = null;
    }
  }, [publicAudioEnabled, activeView]);

  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = audioVolume;
    }
  }, [audioVolume]);

  const ensurePublicAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const ctx = new AudioCtx();
      const chain = createBoostedPlaybackChain(ctx, audioVolume);
      audioCtxRef.current = ctx;
      gainNodeRef.current = chain.gainNode;
      nextPlayTimeRef.current = ctx.currentTime + 0.06;
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, [audioVolume]);

  const stopPublicAudio = useCallback((noticeMsg?: string) => {
    setAudioMonitorOn(false);
    setAudioStatus('off');
    setAudioRxFrames(0);
    setAudioRemainingSec(null);
    audioDeadlineRef.current = null;
    if (noticeMsg) {
      setAudioNotice(noticeMsg);
    }
  }, []);

  const startOrSwitchPublicAudio = useCallback(
    (targetBridgeId: string) => {
      if (!publicAudioEnabled || !targetBridgeId) return;
      const cleanedName = listenerName
        .replace(/[^a-zA-Z0-9 _./-]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 32);
      if (requireListenerName && !cleanedName) {
        setAudioStatus('error');
        setAudioError('Please enter your Callsign or Name before listening.');
        return;
      }
      const ctx = ensurePublicAudioContext();
      if (!ctx) {
        setAudioStatus('error');
        setAudioError('Your browser does not support Web Audio playback.');
        return;
      }
      setAudioError(null);
      setAudioNotice(null);
      setAudioRxFrames(0);
      setSelectedAudioBridgeId(targetBridgeId);
      setAudioMonitorOn(true);
      setAudioSessionNonce((n) => n + 1);
    },
    [ensurePublicAudioContext, listenerName, publicAudioEnabled, requireListenerName]
  );

  const handleTogglePublicAudio = () => {
    if (audioMonitorOn) {
      stopPublicAudio();
      return;
    }
    const targetId = selectedAudioBridgeId || allowedAudioBridges[0]?.id || '';
    if (!targetId) {
      setAudioError('No bridge is currently available for public RX listening.');
      return;
    }
    startOrSwitchPublicAudio(targetId);
  };

  const handleResetAudioTimer = () => {
    if (!audioMonitorOn || !selectedAudioBridgeId) return;
    startOrSwitchPublicAudio(selectedAudioBridgeId);
  };

  // Live 8kHz s16le PCM RX stream + synchronized 10-minute session countdown
  useEffect(() => {
    if (!audioMonitorOn || !publicAudioEnabled || !selectedAudioBridgeId || activeView !== 'dashboard') {
      if (receivingTimerRef.current !== null) {
        window.clearTimeout(receivingTimerRef.current);
        receivingTimerRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      gainNodeRef.current = null;
      audioDeadlineRef.current = null;
      setAudioRemainingSec(null);
      setAudioStatus('off');
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let countdownInterval: number | null = null;
    let effectiveTimeoutSec = configuredAudioTimeoutSec;

    const startCountdown = (timeoutSec: number) => {
      effectiveTimeoutSec = timeoutSec;
      const deadline = Date.now() + timeoutSec * 1000;
      audioDeadlineRef.current = deadline;
      setAudioRemainingSec(timeoutSec);
      if (countdownInterval !== null) {
        window.clearInterval(countdownInterval);
      }
      countdownInterval = window.setInterval(() => {
        if (cancelled) return;
        const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        if (remaining <= 0) {
          if (countdownInterval !== null) {
            window.clearInterval(countdownInterval);
            countdownInterval = null;
          }
          controller.abort();
          const mins = Math.max(1, Math.round(effectiveTimeoutSec / 60));
          stopPublicAudio(
            `Listening session paused after ${mins} minute${mins === 1 ? '' : 's'} — click Listen Live to resume.`
          );
        } else {
          setAudioRemainingSec(remaining);
        }
      }, 1000);
    };

    const startStream = async () => {
      setAudioStatus('connecting');
      setAudioError(null);
      const ctx = ensurePublicAudioContext();
      if (!ctx || !gainNodeRef.current) {
        setAudioStatus('error');
        setAudioError('Unable to initialize browser AudioContext.');
        setAudioMonitorOn(false);
        return;
      }

      try {
        const cleanedName = listenerName
          .replace(/[^a-zA-Z0-9 _./-]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 32);
        const query = cleanedName ? `?listener=${encodeURIComponent(cleanedName)}` : '';
        const res = await fetch(
          `/api/public/audio-stream/${encodeURIComponent(selectedAudioBridgeId)}${query}`,
          {
            signal: controller.signal,
            cache: 'no-store',
          }
        );

        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          if (!cancelled) {
            setAudioStatus('error');
            setAudioError(
              payload.error || `Public RX audio stream unavailable (HTTP ${res.status}).`
            );
            setAudioMonitorOn(false);
          }
          return;
        }

        if (!res.body) {
          if (!cancelled) {
            setAudioStatus('error');
            setAudioError('Your browser does not support streaming audio playback.');
            setAudioMonitorOn(false);
          }
          return;
        }

        const headerTimeout = Number.parseInt(res.headers.get('X-Audio-Timeout-Sec') || '', 10);
        const sessionTimeoutSec =
          Number.isFinite(headerTimeout) && headerTimeout >= 60
            ? headerTimeout
            : configuredAudioTimeoutSec;

        if (!cancelled) {
          setAudioStatus('listening');
          startCountdown(sessionTimeoutSec);
          void fetchPublicDashboard(true);
        }

        const reader = res.body.getReader();
        let carryByte: number | null = null;
        let pendingChunks: Float32Array[] = [];
        let pendingSamples = 0;
        let flushTimer: number | null = null;
        nextPlayTimeRef.current = ctx.currentTime + 0.05;

        const schedulePcmSamples = (merged: Float32Array) => {
          if (cancelled || !gainNodeRef.current || merged.length === 0) return;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }

          const ratio = ctx.sampleRate / 8000;
          const outLen = Math.max(1, Math.round(merged.length * ratio));
          const buffer = ctx.createBuffer(1, outLen, ctx.sampleRate);
          const channel = buffer.getChannelData(0);
          const lastIdx = merged.length - 1;
          for (let i = 0; i < outLen; i++) {
            const srcPos = i / ratio;
            const i0 = Math.floor(srcPos);
            const i1 = i0 < lastIdx ? i0 + 1 : lastIdx;
            const frac = srcPos - i0;
            channel[i] = merged[i0] * (1 - frac) + merged[i1] * frac;
          }

          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.connect(gainNodeRef.current);

          const now = ctx.currentTime;
          if (nextPlayTimeRef.current < now + 0.02 || nextPlayTimeRef.current > now + 0.45) {
            nextPlayTimeRef.current = now + 0.05;
          }
          src.start(nextPlayTimeRef.current);
          nextPlayTimeRef.current += buffer.duration;
        };

        const flushPending = () => {
          if (pendingSamples === 0) return;
          const merged = new Float32Array(pendingSamples);
          let offset = 0;
          for (const chunk of pendingChunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          pendingChunks = [];
          pendingSamples = 0;
          schedulePcmSamples(merged);
        };

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) {
            flushPending();
            if (!cancelled) {
              const mins = Math.max(1, Math.round(effectiveTimeoutSec / 60));
              stopPublicAudio(
                `Listening session ended (${mins}-minute timer reached or stream closed) — click Listen Live to reconnect.`
              );
            }
            break;
          }
          if (!value || value.length === 0) continue;

          let bytes: Uint8Array;
          if (carryByte !== null) {
            bytes = new Uint8Array(value.length + 1);
            bytes[0] = carryByte;
            bytes.set(value, 1);
            carryByte = null;
          } else {
            bytes = value;
          }
          if (bytes.length % 2 === 1) {
            carryByte = bytes[bytes.length - 1];
            bytes = bytes.subarray(0, bytes.length - 1);
          }
          const sampleCount = bytes.length / 2;
          if (sampleCount === 0) continue;

          const samples = new Float32Array(sampleCount);
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          let sumSq = 0;
          for (let i = 0; i < sampleCount; i++) {
            const s = view.getInt16(i * 2, true) / 32768;
            samples[i] = s;
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / sampleCount);
          if (rms < 1e-6) continue;

          pendingChunks.push(samples);
          pendingSamples += sampleCount;
          if (pendingSamples >= 320) {
            flushPending();
          } else if (flushTimer === null) {
            flushTimer = window.setTimeout(() => {
              flushTimer = null;
              flushPending();
            }, 45);
          }

          setAudioRxFrames((prev) => prev + 1);
          setAudioStatus('receiving');
          if (receivingTimerRef.current !== null) {
            window.clearTimeout(receivingTimerRef.current);
          }
          receivingTimerRef.current = window.setTimeout(() => {
            if (!cancelled) setAudioStatus('listening');
          }, 500);
        }

        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
      } catch (err) {
        if (!cancelled && (err as Error).name !== 'AbortError') {
          setAudioStatus('error');
          setAudioError((err as Error).message || 'Public RX audio stream disconnected.');
          setAudioMonitorOn(false);
        }
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      controller.abort();
      if (countdownInterval !== null) {
        window.clearInterval(countdownInterval);
      }
      if (receivingTimerRef.current !== null) {
        window.clearTimeout(receivingTimerRef.current);
        receivingTimerRef.current = null;
      }
      void fetchPublicDashboard(true);
    };
  }, [
    audioMonitorOn,
    audioSessionNonce,
    publicAudioEnabled,
    selectedAudioBridgeId,
    activeView,
    configuredAudioTimeoutSec,
    ensurePublicAudioContext,
    stopPublicAudio,
    fetchPublicDashboard,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ]);

  const isClub = landing.mode === 'club';
  const displayTitle =
    landing.siteTitle.trim() ||
    landing.callsign.trim() ||
    (isClub ? 'Amateur Radio Club' : 'Amateur Radio Station');
  const dashboardHeading =
    landing.dashboardTitle.trim() ||
    (landing.callsign.trim()
      ? `${landing.callsign.trim()} Live Dashboard`
      : `${displayTitle} Dashboard`);

  const metaParts: string[] = [];
  if (landing.callsign.trim()) metaParts.push(landing.callsign.trim());
  if (landing.location.trim()) metaParts.push(landing.location.trim());
  if (landing.gridSquare.trim()) metaParts.push(`Grid ${landing.gridSquare.trim()}`);

  const hasRepeaters = landing.repeaters.length > 0;
  const hasNets = landing.nets.length > 0;
  const hasLinks = landing.links.length > 0;
  const hasInfoBlocks = (landing.infoBlocks ?? []).length > 0;

  const activeBridgeCount = (dashData?.bridges ?? []).filter((b) => b.state !== 'idle').length;
  const totalBridgeCount = (dashData?.bridges ?? []).length;
  const totalAslPeers = (dashData?.aslNodes ?? []).reduce((sum, n) => sum + n.connectedCount, 0);
  const runningReflectors = (dashData?.reflectors ?? []).filter((r) => r.status === 'running').length;
  const totalReflectorClients = (dashData?.reflectors ?? []).reduce(
    (sum, r) => sum + r.connectedCount,
    0
  );

  const recentPublicAlerts = useMemo(() => {
    const nowMs = Date.now();
    const windowMs = 24 * 60 * 60 * 1000;
    return (dashData?.weatherAlerts ?? []).filter((alert) => {
      if (alert.expires) {
        const expMs = Date.parse(alert.expires);
        if (Number.isFinite(expMs) && expMs <= nowMs) return false;
      }
      if (!alert.effective) return true;
      const ts = Date.parse(alert.effective);
      return Number.isNaN(ts) || nowMs - ts <= windowMs;
    });
  }, [dashData?.weatherAlerts, dashData?.polledAt]);

  const jumpToInfoSection = (sectionId: string) => {
    setActiveView('info');
    window.setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#222B38] bg-[#0B0F14]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-6">
          <button
            type="button"
            onClick={() => setActiveView(landing.dashboardEnabled ? 'dashboard' : 'info')}
            className="flex items-center gap-2.5 min-w-0 text-[#EEF2F6] hover:text-white transition-colors cursor-pointer"
          >
            <Radio className="h-4 w-4 shrink-0 text-[#38BDF8]" />
            <span className="font-display text-base font-bold tracking-tight whitespace-nowrap truncate">
              {displayTitle}
            </span>
            {data.demoMode && (
              <span className="hidden sm:inline-flex items-center rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#FCD34D] whitespace-nowrap">
                Live Demo
              </span>
            )}
          </button>

          <nav
            aria-label="Public portal navigation"
            className="hidden md:flex items-center gap-7 text-sm"
          >
            {landing.dashboardEnabled && (
              <button
                type="button"
                onClick={() => setActiveView('dashboard')}
                className={`whitespace-nowrap transition-colors cursor-pointer ${
                  activeView === 'dashboard'
                    ? 'text-[#38BDF8] font-medium'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                Live Dashboard
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveView('info')}
              className={`whitespace-nowrap transition-colors cursor-pointer ${
                activeView === 'info'
                  ? 'text-[#38BDF8] font-medium'
                  : 'text-[#94A3B8] hover:text-[#EEF2F6]'
              }`}
            >
              Station Info
            </button>
            <button
              type="button"
              onClick={() => jumpToInfoSection('repeaters')}
              className="whitespace-nowrap text-[#94A3B8] hover:text-[#EEF2F6] transition-colors cursor-pointer"
            >
              Repeaters
            </button>
            <button
              type="button"
              onClick={() => jumpToInfoSection('nets')}
              className="whitespace-nowrap text-[#94A3B8] hover:text-[#EEF2F6] transition-colors cursor-pointer"
            >
              Nets
            </button>
            <a
              href="https://openhamclock.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 whitespace-nowrap text-[#94A3B8] hover:text-[#38BDF8] transition-colors"
            >
              <span>OpenHamClock</span>
              <ExternalLink className="h-3 w-3 opacity-75" />
            </a>
          </nav>

          <div className="shrink-0 flex items-center gap-2.5">
            {(() => {
              if (data.demoMode || !data.liveDemoUrl) return null;
              let href: string | null = null;
              if (data.liveDemoUrl.startsWith('https://')) {
                href = data.liveDemoUrl;
              } else if (data.liveDemoUrl.startsWith('http://')) {
                if (
                  data.liveDemoPort &&
                  !data.liveDemoUrl.startsWith('http://127.0.0.1:') &&
                  typeof window !== 'undefined' &&
                  window.location.hostname
                ) {
                  href = `http://${window.location.hostname}:${data.liveDemoPort}`;
                } else {
                  href = data.liveDemoUrl;
                }
              }
              if (!href) return null;
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Open Live Demo Server (${href})`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] hover:bg-[#2A1F0D] transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#F59E0B]" />
                  <span>Live Demo</span>
                </a>
              );
            })()}
            {isPreviewMode && onReturnToConsole ? (
              <button
                type="button"
                onClick={onReturnToConsole}
                className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] transition-colors whitespace-nowrap cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Console</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer ${
                  data.demoMode
                    ? 'bg-[#D97706] hover:bg-[#B45309]'
                    : 'bg-[#0284C7] hover:bg-[#0369A1]'
                }`}
              >
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {data.demoMode ? 'Live Demo Console' : needsSetup ? 'Initial Setup' : 'Sign In'}
                </span>
              </button>
            )}
          </div>
        </div>

        {data.demoMode && (
          <div className="border-t border-[#F59E0B]/30 bg-[#1F170A] px-6 py-2 text-center text-xs text-[#FCD34D]">
            Read-Only Live Demo Sandbox — AllStarLink node connections, digital talkgroup/reflector tuning, live audio/TX, and server changes are disabled.
          </div>
        )}

        {/* Compact Mobile View Switcher */}
        {landing.dashboardEnabled && (
          <div className="flex md:hidden border-t border-[#1E2734] bg-[#0E131A] px-6 py-2 gap-4 text-xs">
            <button
              type="button"
              onClick={() => setActiveView('dashboard')}
              className={
                activeView === 'dashboard'
                  ? 'font-medium text-[#38BDF8]'
                  : 'text-[#94A3B8]'
              }
            >
              Live Dashboard
            </button>
            <button
              type="button"
              onClick={() => setActiveView('info')}
              className={
                activeView === 'info' ? 'font-medium text-[#38BDF8]' : 'text-[#94A3B8]'
              }
            >
              Station Info
            </button>
            <button
              type="button"
              onClick={() => jumpToInfoSection('repeaters')}
              className="text-[#94A3B8]"
            >
              Repeaters
            </button>
            <a
              href="https://openhamclock.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#94A3B8] hover:text-[#38BDF8]"
            >
              <span>OpenHamClock</span>
              <ExternalLink className="h-3 w-3 opacity-75" />
            </a>
          </div>
        )}
      </header>

      {/* =================================================================== */}
      {/* VIEW A: PUBLIC LIVE DASHBOARD (e.g. dash.ke6upi.com)                */}
      {/* =================================================================== */}
      {activeView === 'dashboard' && landing.dashboardEnabled && (
        <main className="flex-1">
          {/* Compact Editorial Dashboard Header */}
          <section className="relative overflow-hidden border-b border-[#222B38] bg-[#0E131A]">
            {!heroImgFailed && (
              <img
                src={heroSummitImg}
                alt=""
                aria-hidden="true"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 h-full w-full object-cover object-right opacity-25"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#0B0F14] via-[#0B0F14]/92 to-[#0B0F14]/55"
            />
            <div className="relative mx-auto max-w-6xl px-6 py-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <p className="font-mono text-xs uppercase tracking-[0.16em] text-[#38BDF8]">
                  Public Live Dashboard
                  {landing.dashboardDomain ? ` · ${landing.dashboardDomain}` : ''}
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#F8FAFC]">
                  {dashboardHeading}
                </h1>
                {landing.tagline.trim() && (
                  <p className="text-sm text-[#CBD5E1]">{landing.tagline.trim()}</p>
                )}
                {metaParts.length > 0 && (
                  <div className="flex items-center gap-2 font-mono text-xs text-[#94A3B8] pt-1">
                    <MapPin className="h-3.5 w-3.5 text-[#64748B]" />
                    <span>{metaParts.join(' · ')}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <div className="text-right font-mono text-[11px] text-[#94A3B8] tabular-nums">
                  <div>
                    Updated {dashData?.polledAt ? formatShortTime(dashData.polledAt) : '—'}
                  </div>
                  <div className="text-[#64748B]">
                    Auto-refresh {landing.refreshIntervalSec || 5}s
                  </div>
                </div>
                <a
                  href="https://openhamclock.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open OpenHamClock (https://openhamclock.com/)"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] transition-colors whitespace-nowrap"
                >
                  <Clock className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>OpenHamClock</span>
                  <ExternalLink className="h-3 w-3 text-[#64748B]" />
                </a>
                <button
                  type="button"
                  onClick={() => void fetchPublicDashboard(false)}
                  disabled={dashLoading}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${dashLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>
          </section>

          <div className="mx-auto max-w-6xl px-6 py-8 space-y-8">
            {/* Editable Notice / Announcement Strip */}
            {landing.dashboardBanner.trim() && (
              <div className="rounded-md border border-[#38BDF8]/35 bg-[#11161D] px-5 py-4 flex items-start gap-3">
                <Info className="h-4 w-4 shrink-0 text-[#38BDF8] mt-0.5" />
                <div className="text-sm text-[#EEF2F6] whitespace-pre-line leading-relaxed">
                  {landing.dashboardBanner.trim()}
                </div>
              </div>
            )}

            {/* Active Weather, Earthquake & Wildfire Alerts — Last 24 Hours (when enabled in Weather Alerts) */}
            {recentPublicAlerts.length > 0 && (
              <section className="space-y-3" aria-label="Active Weather and Hazard Alerts">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-[#FB923C]" />
                    <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-[#EEF2F6]">
                      Active Weather &amp; Hazard Alerts ({recentPublicAlerts.length})
                    </h2>
                  </div>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    Last 24h · NWS · USGS · NIFC WFIGS
                  </span>
                </div>

                <div className="space-y-2.5">
                  {recentPublicAlerts.map((alert: PublicDashboardWeatherAlert) => {
                    const expanded = Boolean(expandedAlertIds[alert.id]);
                    const borderTone =
                      alert.severity === 'Extreme'
                        ? 'border-[#DC2626]/55 bg-[#1B1014]'
                        : alert.severity === 'Severe'
                        ? 'border-[#EA580C]/45 bg-[#1A130F]'
                        : alert.severity === 'Moderate'
                        ? 'border-[#CA8A04]/40 bg-[#18160F]'
                        : 'border-[#0284C7]/40 bg-[#0F1722]';
                    const sevColor =
                      alert.severity === 'Extreme'
                        ? 'text-[#F87171]'
                        : alert.severity === 'Severe'
                        ? 'text-[#FB923C]'
                        : alert.severity === 'Moderate'
                        ? 'text-[#FACC15]'
                        : 'text-[#38BDF8]';
                    const srcLabel =
                      alert.source === 'usgs'
                        ? 'USGS QUAKE'
                        : alert.source === 'nifc'
                        ? 'NIFC FIRE'
                        : 'NWS';
                    const srcColor =
                      alert.source === 'usgs'
                        ? 'text-[#FACC15]'
                        : alert.source === 'nifc'
                        ? 'text-[#FB923C]'
                        : 'text-[#38BDF8]';
                    const SrcIcon =
                      alert.source === 'usgs'
                        ? Activity
                        : alert.source === 'nifc'
                        ? Flame
                        : CloudLightning;
                    const hasDetailBody = Boolean(alert.description || alert.instruction);

                    return (
                      <div key={alert.id} className={`rounded-md border px-4 py-3.5 ${borderTone}`}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <SrcIcon className={`h-3.5 w-3.5 shrink-0 ${srcColor}`} />
                              <span className={`font-mono text-[11px] font-semibold ${srcColor}`}>
                                {srcLabel}
                              </span>
                              <span className="text-[#475569]">·</span>
                              <span
                                className={`font-mono text-[11px] font-semibold uppercase tracking-wide ${sevColor}`}
                              >
                                {alert.severity}
                              </span>
                              <span className="text-[#475569]">·</span>
                              <span className="text-sm font-semibold text-[#EEF2F6]">
                                {alert.event}
                              </span>
                              {alert.injected && (
                                <>
                                  <span className="text-[#475569]">·</span>
                                  <span className="font-mono text-[11px] font-semibold text-[#38BDF8]">
                                    TEST ALERT
                                  </span>
                                </>
                              )}
                            </div>

                            {alert.headline && (
                              <div className="text-xs text-[#CBD5E1]">{alert.headline}</div>
                            )}

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                              <span>{alert.areaDesc}</span>
                              {alert.source === 'usgs' && (
                                <>
                                  {typeof alert.magnitude === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span className="text-[#FACC15]">
                                        M{alert.magnitude.toFixed(1)}
                                      </span>
                                    </>
                                  )}
                                  {typeof alert.distanceMiles === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span>{alert.distanceMiles.toFixed(1)} mi away</span>
                                    </>
                                  )}
                                  {typeof alert.depthKm === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span>Depth {alert.depthKm.toFixed(1)} km</span>
                                    </>
                                  )}
                                </>
                              )}
                              {alert.source === 'nifc' && (
                                <>
                                  {typeof alert.acres === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span className="text-[#FB923C]">
                                        {Math.round(alert.acres).toLocaleString()} acres
                                      </span>
                                    </>
                                  )}
                                  {typeof alert.percentContained === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span>{alert.percentContained}% contained</span>
                                    </>
                                  )}
                                  {typeof alert.distanceMiles === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span>{alert.distanceMiles.toFixed(1)} mi away</span>
                                    </>
                                  )}
                                </>
                              )}
                              <span>·</span>
                              <span>{alert.senderName}</span>
                              {alert.effective && (
                                <>
                                  <span>·</span>
                                  <span>
                                    {alert.source === 'nifc' ? 'Updated' : 'Issued'}{' '}
                                    {formatAlertDateTime(alert.effective)}
                                  </span>
                                </>
                              )}
                              {alert.expires && (
                                <>
                                  <span>·</span>
                                  <span>Until {formatAlertDateTime(alert.expires)}</span>
                                </>
                              )}
                            </div>
                          </div>

                          {hasDetailBody && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedAlertIds((prev) => ({
                                  ...prev,
                                  [alert.id]: !prev[alert.id],
                                }))
                              }
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14]/80 px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6] cursor-pointer shrink-0"
                            >
                              <span>{expanded ? 'Hide Details' : 'Details'}</span>
                              {expanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        {expanded && hasDetailBody && (
                          <div className="mt-3 pt-3 border-t border-[#222B38]/80 space-y-2 text-xs">
                            {alert.description && (
                              <pre className="whitespace-pre-wrap font-sans text-xs text-[#CBD5E1] leading-relaxed">
                                {alert.description}
                              </pre>
                            )}
                            {alert.instruction && (
                              <div className="text-xs text-[#FDE047] leading-relaxed">
                                {alert.instruction}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* KPI Summary Ledger */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                  Active Audio
                </div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                  {activeBridgeCount}{' '}
                  <span className="text-sm font-normal text-[#64748B]">/ {totalBridgeCount}</span>
                </div>
                <div className="mt-1 text-xs text-[#94A3B8]">Digital voice bridges</div>
              </div>

              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                  ASL3 Links
                </div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                  {totalAslPeers}
                </div>
                <div className="mt-1 text-xs text-[#94A3B8] tabular-nums">
                  Across {(dashData?.aslNodes ?? []).length} local{' '}
                  {(dashData?.aslNodes ?? []).length === 1 ? 'node' : 'nodes'}
                </div>
              </div>

              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                  Reflectors Online
                </div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                  {runningReflectors}{' '}
                  <span className="text-sm font-normal text-[#64748B]">
                    / {(dashData?.reflectors ?? []).length}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#94A3B8] tabular-nums">
                  {totalReflectorClients} connected{' '}
                  {totalReflectorClients === 1 ? 'station' : 'stations'}
                </div>
              </div>

              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                  Last Heard
                </div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                  {(dashData?.heard ?? []).length}
                </div>
                <div className="mt-1 text-xs text-[#94A3B8]">Recent transmissions</div>
              </div>
            </div>

            {/* Live RX-Only Audio Monitor (with Callsign Input & 10-Minute Auto-Disconnect Timer) */}
            {publicAudioEnabled && (
              <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                        audioMonitorOn
                          ? audioStatus === 'receiving'
                            ? 'border-[#22C55E]/60 bg-[#0D2116] text-[#4ADE80]'
                            : 'border-[#38BDF8]/60 bg-[#0C2438] text-[#38BDF8]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8]'
                      }`}
                    >
                      <Headphones className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-sm font-semibold text-[#EEF2F6]">
                          Live Audio Monitor
                        </h2>
                        <span className="rounded border border-[#222B38] bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#94A3B8]">
                          RX Only
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                            audioMonitorOn && audioRemainingSec !== null
                              ? audioRemainingSec <= 60
                                ? 'border-[#F59E0B]/50 bg-[#1F170A] text-[#FCD34D]'
                                : 'border-[#38BDF8]/40 bg-[#0C2438] text-[#7DD3FC]'
                              : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8]'
                          }`}
                        >
                          <Clock className="h-3 w-3" />
                          <span>
                            {audioMonitorOn && audioRemainingSec !== null
                              ? `${formatCountdownMmSs(audioRemainingSec)} left`
                              : `${formatCountdownMmSs(configuredAudioTimeoutSec)} timeout`}
                          </span>
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#94A3B8]">
                        {audioMonitorOn
                          ? audioStatus === 'receiving'
                            ? `Receiving live audio (${audioRxFrames} frames) · Auto-stops at ${Math.max(1, Math.round(configuredAudioTimeoutSec / 60))}m`
                            : audioStatus === 'connecting'
                            ? 'Connecting to live RX stream...'
                            : `Listening for incoming transmissions · Auto-stops at ${Math.max(1, Math.round(configuredAudioTimeoutSec / 60))}m`
                          : allowedAudioBridges.length === 0
                          ? `Enter your callsign to listen once an active digital bridge is online (${Math.max(1, Math.round(configuredAudioTimeoutSec / 60))}-minute auto-disconnect timer).`
                          : `Enter your callsign to listen to live receive-only audio with a ${Math.max(1, Math.round(configuredAudioTimeoutSec / 60))}-minute auto-disconnect timer.`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {publicAudioInfo && (
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {publicAudioInfo.activeListeners} / {publicAudioInfo.maxListeners} listeners
                      </span>
                    )}

                    <input
                      type="text"
                      value={listenerName}
                      onChange={(e) => {
                        setListenerName(e.target.value.slice(0, 32));
                        if (audioError?.includes('Callsign or Name')) {
                          setAudioError(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !audioMonitorOn && allowedAudioBridges.length > 0) {
                          e.preventDefault();
                          handleTogglePublicAudio();
                        }
                      }}
                      disabled={audioMonitorOn}
                      maxLength={32}
                      placeholder={requireListenerName ? 'Callsign or Name *' : 'Callsign or Name (optional)'}
                      aria-label="Listener Callsign or Name"
                      className="w-44 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none disabled:opacity-70"
                    />

                    <select
                      aria-label="Select bridge to listen"
                      value={selectedAudioBridgeId}
                      disabled={allowedAudioBridges.length === 0}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedAudioBridgeId(nextId);
                        if (audioMonitorOn) {
                          startOrSwitchPublicAudio(nextId);
                        }
                      }}
                      className="rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none disabled:opacity-60"
                    >
                      {allowedAudioBridges.length === 0 ? (
                        <option value="">No active bridges</option>
                      ) : (
                        allowedAudioBridges.map((bridge) => (
                          <option key={bridge.id} value={bridge.id}>
                            {bridge.name} ({bridge.mode})
                          </option>
                        ))
                      )}
                    </select>

                    {audioMonitorOn && (
                      <div className="flex items-center gap-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5">
                        <Volume2 className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                        <input
                          type="range"
                          min={0}
                          max={4}
                          step={0.1}
                          value={audioVolume}
                          onChange={(e) => setAudioVolume(Number(e.target.value))}
                          aria-label="Public Monitor Volume"
                          className="console-slider w-20"
                        />
                        <span className="font-mono text-[11px] text-[#CBD5E1] tabular-nums w-9 text-right">
                          {Math.round(audioVolume * 100)}%
                        </span>
                      </div>
                    )}

                    {audioMonitorOn && (
                      <button
                        type="button"
                        onClick={handleResetAudioTimer}
                        title={`Reset timer to ${Math.max(1, Math.round(configuredAudioTimeoutSec / 60))} minutes`}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] whitespace-nowrap cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Reset {Math.max(1, Math.round(configuredAudioTimeoutSec / 60))}m</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={!audioMonitorOn && allowedAudioBridges.length === 0}
                      onClick={handleTogglePublicAudio}
                      className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        audioMonitorOn
                          ? 'border-[#EF4444]/50 bg-[#261216] text-[#FCA5A5] hover:border-[#EF4444] hover:bg-[#33161C]'
                          : 'border-[#22C55E]/60 bg-[#0D2116] text-[#4ADE80] hover:border-[#22C55E] hover:bg-[#122D1E]'
                      }`}
                    >
                      {audioMonitorOn ? (
                        <VolumeX className="h-3.5 w-3.5" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                      <span>{audioMonitorOn ? 'Stop Listening' : 'Listen Live (RX)'}</span>
                    </button>
                  </div>
                </div>

                {publicListenersList.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[#1E2734] pt-3">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#64748B]">
                      <Users className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Active Listeners:</span>
                    </span>
                    {publicListenersList.map((listener) => (
                      <span
                        key={listener.id}
                        className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1]"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                        <span className="font-semibold text-[#EEF2F6]">{listener.name}</span>
                        <span className="text-[#64748B]">·</span>
                        <span className="text-[#94A3B8]">{listener.bridgeName}</span>
                      </span>
                    ))}
                  </div>
                )}

                {audioError && (
                  <div
                    role="alert"
                    className="rounded-md border border-[#EF4444]/40 bg-[#261216] px-3.5 py-2 text-xs text-[#FCA5A5]"
                  >
                    {audioError}
                  </div>
                )}

                {!audioError && audioNotice && (
                  <div className="rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3.5 py-2 text-xs text-[#FCD34D]">
                    {audioNotice}
                  </div>
                )}
              </section>
            )}

            {/* Live Digital Voice Bridges */}
            {landing.showLiveBridges && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-[#38BDF8]" />
                    <h2 className="font-display text-base font-semibold text-[#EEF2F6]">
                      Live Digital Voice Bridges
                    </h2>
                  </div>
                  <span className="font-mono text-xs text-[#64748B] tabular-nums">
                    {totalBridgeCount} configured
                  </span>
                </div>

                {totalBridgeCount === 0 ? (
                  <div className="rounded-md border border-[#222B38] bg-[#11161D] px-5 py-6 text-xs text-[#94A3B8]">
                    No active digital voice bridges configured yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {(dashData?.bridges ?? []).map((bridge) => {
                      const isTx = bridge.state === 'tx';
                      const isRx = bridge.state === 'rx';
                      const isActive = bridge.state !== 'idle';
                      const isListeningHere =
                        audioMonitorOn && selectedAudioBridgeId === bridge.id;
                      const stateColor = isTx
                        ? 'text-[#F59E0B]'
                        : isRx
                        ? 'text-[#22C55E]'
                        : isActive
                        ? 'text-[#38BDF8]'
                        : 'text-[#64748B]';
                      const levelPct = isTx
                        ? dbToPercent(bridge.txLevelDb)
                        : dbToPercent(bridge.rxLevelDb);

                      return (
                        <article
                          key={bridge.id}
                          className={`rounded-md border bg-[#11161D] p-4 space-y-3 ${
                            isListeningHere ? 'border-[#38BDF8]/60' : 'border-[#222B38]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="text-sm font-semibold text-[#EEF2F6] truncate">
                                {bridge.name}
                              </h3>
                              <div className="font-mono text-[11px] text-[#94A3B8]">
                                {bridge.mode}
                                {bridge.activeTalkgroup ? ` · TG ${bridge.activeTalkgroup}` : ''}
                              </div>
                            </div>
                            <span
                              className={`font-mono text-xs font-semibold uppercase ${stateColor}`}
                            >
                              {bridge.state}
                            </span>
                          </div>

                          <div className="flex items-baseline justify-between gap-2 border-t border-[#1E2734] pt-2.5 font-mono text-xs">
                            <span className={isActive ? 'text-[#EEF2F6] font-semibold' : 'text-[#64748B]'}>
                              {bridge.activeCallsign || 'Standby'}
                            </span>
                            <span className="text-[#94A3B8] tabular-nums">
                              {isActive ? formatDuration(bridge.activeDurationSec) : 'Idle'}
                            </span>
                          </div>

                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                            <div
                              className={`h-full transition-all duration-300 ${
                                isTx
                                  ? 'bg-[#F59E0B]'
                                  : isRx
                                  ? 'bg-[#22C55E]'
                                  : 'bg-[#38BDF8]/50'
                              }`}
                              style={{ width: `${isActive ? Math.max(8, levelPct) : 0}%` }}
                            />
                          </div>

                          {publicAudioEnabled && bridge.audioMonitorAllowed && (
                            <div className="flex items-center justify-between gap-2 border-t border-[#1E2734] pt-2.5">
                              <span className="font-mono text-[10px] text-[#64748B]">
                                {isListeningHere && audioRemainingSec !== null
                                  ? `Listening · ${formatCountdownMmSs(audioRemainingSec)}`
                                  : 'Public RX Audio'}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isListeningHere) {
                                    stopPublicAudio();
                                  } else {
                                    startOrSwitchPublicAudio(bridge.id);
                                  }
                                }}
                                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                                  isListeningHere
                                    ? 'border-[#38BDF8] bg-[#0C2438] text-[#7DD3FC]'
                                    : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6]'
                                }`}
                              >
                                {isListeningHere ? (
                                  <VolumeX className="h-3 w-3" />
                                ) : (
                                  <Volume2 className="h-3 w-3 text-[#38BDF8]" />
                                )}
                                <span>{isListeningHere ? 'Stop' : 'Listen'}</span>
                              </button>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Last Heard Activity (directly under Live Digital Voice Bridges) */}
            {landing.showLastHeard && (
              <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
                  <div className="flex items-center gap-2">
                    <Waves className="h-4 w-4 text-[#38BDF8]" />
                    <h2 className="font-display text-sm font-semibold text-[#EEF2F6]">
                      Last Heard Activity
                    </h2>
                  </div>
                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                    {(dashData?.heard ?? []).length} entries
                  </span>
                </div>

                {(dashData?.heard ?? []).length === 0 ? (
                  <div className="px-5 py-6 text-xs text-[#94A3B8]">
                    No transmissions recorded yet. Live activity will appear here automatically.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#222B38] bg-[#0E131A] font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                          <th className="px-4 py-2.5 font-medium">Time</th>
                          <th className="px-4 py-2.5 font-medium">Callsign</th>
                          <th className="px-4 py-2.5 font-medium">Mode</th>
                          <th className="px-4 py-2.5 font-medium">Target / TG</th>
                          <th className="px-4 py-2.5 font-medium">Bridge</th>
                          <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E2734] font-mono tabular-nums">
                        {(dashData?.heard ?? []).map((entry) => (
                          <tr key={entry.id} className="hover:bg-[#151C26] transition-colors">
                            <td className="px-4 py-2.5 text-[#94A3B8] whitespace-nowrap">
                              {formatShortTime(entry.timestamp)}
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-[#38BDF8] whitespace-nowrap">
                              {entry.callsign}
                            </td>
                            <td className="px-4 py-2.5 text-[#CBD5E1] whitespace-nowrap">
                              {entry.mode}
                            </td>
                            <td className="px-4 py-2.5 text-[#EEF2F6] whitespace-nowrap">
                              {entry.target || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-[#94A3B8] whitespace-nowrap">
                              {entry.bridgeName || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[#CBD5E1] whitespace-nowrap">
                              {formatDuration(entry.durationSec)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* ASL3 Connections + Hosted Reflectors */}
            {(landing.showAslConnections || landing.showReflectors) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {landing.showAslConnections && (
                  <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
                    <div className="flex items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <Link2 className="h-4 w-4 text-[#38BDF8]" />
                        <h2 className="font-display text-sm font-semibold text-[#EEF2F6]">
                          AllStarLink 3 Connected Nodes
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {totalAslPeers} linked
                      </span>
                    </div>

                    {(dashData?.aslNodes ?? []).length === 0 ? (
                      <div className="px-5 py-6 text-xs text-[#94A3B8]">
                        No AllStarLink 3 nodes are published yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1E2734]">
                        {(dashData?.aslNodes ?? []).map((node) => (
                          <div key={node.nodeNumber} className="px-5 py-4 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <span className="font-mono text-sm font-semibold text-[#38BDF8] tabular-nums">
                                  Node {node.nodeNumber}
                                </span>
                                <span className="ml-2 text-xs text-[#94A3B8]">{node.label}</span>
                              </div>
                              <span className="font-mono text-xs text-[#CBD5E1] tabular-nums">
                                {node.connectedCount}{' '}
                                {node.connectedCount === 1 ? 'link' : 'links'}
                              </span>
                            </div>

                            {node.connectedNodes.length === 0 ? (
                              <p className="font-mono text-[11px] text-[#64748B]">
                                No remote nodes currently linked.
                              </p>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                                  <thead>
                                    <tr className="text-[#64748B] border-b border-[#1E2734]">
                                      <th className="py-1.5 pr-3 font-normal">Peer</th>
                                      <th className="py-1.5 pr-3 font-normal">Dir</th>
                                      <th className="py-1.5 pr-3 font-normal">Mode</th>
                                      <th className="py-1.5 font-normal text-right">Elapsed</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#1A222E] text-[#CBD5E1]">
                                    {node.connectedNodes.map((peer, idx) => (
                                      <tr key={`${peer.nodeNumber}-${idx}`}>
                                        <td className="py-1.5 pr-3 text-[#EEF2F6] font-medium">
                                          {peer.nodeNumber}
                                        </td>
                                        <td className="py-1.5 pr-3 text-[#94A3B8]">
                                          {peer.direction || '—'}
                                        </td>
                                        <td className="py-1.5 pr-3 text-[#94A3B8]">
                                          {peer.mode || '—'}
                                        </td>
                                        <td className="py-1.5 text-right text-[#94A3B8]">
                                          {peer.elapsed || '—'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {landing.showReflectors && (
                  <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
                    <div className="flex items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <Server className="h-4 w-4 text-[#38BDF8]" />
                        <h2 className="font-display text-sm font-semibold text-[#EEF2F6]">
                          Hosted Reflectors
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {runningReflectors} online
                      </span>
                    </div>

                    {(dashData?.reflectors ?? []).length === 0 ? (
                      <div className="px-5 py-6 text-xs text-[#94A3B8]">
                        No YSF, P25, or NXDN reflectors are published yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1E2734]">
                        {(dashData?.reflectors ?? []).map((ref) => (
                          <div key={ref.id} className="px-5 py-4 space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-[#EEF2F6] truncate">
                                  {ref.label}
                                </div>
                                <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                                  {ref.type} · UDP {ref.port} · {ref.connectedCount} connected
                                </div>
                              </div>
                              <span
                                className={`font-mono text-xs font-medium ${
                                  ref.status === 'running'
                                    ? 'text-[#22C55E]'
                                    : ref.status === 'error'
                                    ? 'text-[#F87171]'
                                    : 'text-[#64748B]'
                                }`}
                              >
                                {ref.status === 'running'
                                  ? 'Online'
                                  : ref.status === 'error'
                                  ? 'Fault'
                                  : 'Offline'}
                              </span>
                            </div>

                            {ref.activeCallsign && (
                              <div className="font-mono text-xs text-[#F59E0B]">
                                Active TX: {ref.activeCallsign}
                              </div>
                            )}

                            {ref.connectedClients.length > 0 && (
                              <div className="font-mono text-[11px] text-[#CBD5E1] leading-relaxed">
                                Linked: {ref.connectedClients.join(' · ')}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {/* Editable Page Info Blocks on Dashboard */}
            {(hasInfoBlocks || landing.aboutText.trim()) && (
              <section className="space-y-4 border-t border-[#1E2734] pt-8">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-[#EEF2F6]">
                    {landing.aboutHeading.trim() || 'Station Information'}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveView('info')}
                    className="text-xs text-[#38BDF8] hover:underline cursor-pointer"
                  >
                    View full station info, repeaters &amp; nets →
                  </button>
                </div>

                {landing.aboutText.trim() && (
                  <p className="text-sm text-[#CBD5E1] leading-relaxed whitespace-pre-line max-w-4xl">
                    {landing.aboutText.trim()}
                  </p>
                )}

                {hasInfoBlocks && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    {landing.infoBlocks.map((block) => (
                      <article
                        key={block.id}
                        className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-2"
                      >
                        <h3 className="font-display text-sm font-semibold text-[#EEF2F6]">
                          {block.title || 'Station Note'}
                        </h3>
                        <p className="text-xs text-[#CBD5E1] leading-relaxed whitespace-pre-line">
                          {block.body}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW B: STATION INFO, REPEATERS, NETS & LINKS                       */}
      {/* =================================================================== */}
      {activeView === 'info' && (
        <>
          {/* Atmospheric Editorial Hero */}
          <section
            id="top"
            className="relative overflow-hidden border-b border-[#222B38] bg-gradient-to-br from-[#0B0F14] via-[#0F1722] to-[#0B0F14]"
          >
            {!heroImgFailed && (
              <img
                src={heroSummitImg}
                alt=""
                aria-hidden="true"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 h-full w-full object-cover object-right opacity-55"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#0B0F14] via-[#0B0F14]/88 to-[#0B0F14]/35"
            />
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0B0F14] to-transparent"
            />

            <div className="relative mx-auto max-w-6xl px-6 py-20 md:py-24">
              <div className="max-w-2xl space-y-6">
                <p className="font-mono text-xs uppercase tracking-[0.18em] text-[#38BDF8]">
                  {isClub ? 'Ham Radio Club Portal' : 'Personal Amateur Radio Station'}
                  {landing.callsign.trim() ? ` · ${landing.callsign.trim()}` : ''}
                </p>

                <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#F8FAFC] leading-[1.08]">
                  {displayTitle}
                </h1>

                {landing.tagline.trim() && (
                  <p className="text-base sm:text-lg text-[#CBD5E1] leading-relaxed max-w-xl">
                    {landing.tagline.trim()}
                  </p>
                )}

                {metaParts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-xs text-[#94A3B8]">
                    <MapPin className="h-3.5 w-3.5 text-[#64748B]" />
                    <span>{metaParts.join(' · ')}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  {landing.dashboardEnabled && (
                    <button
                      type="button"
                      onClick={() => setActiveView('dashboard')}
                      className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0369A1] transition-colors cursor-pointer"
                    >
                      <Activity className="h-3.5 w-3.5" />
                      <span>Open Live Dashboard</span>
                    </button>
                  )}
                  <a
                    href="#repeaters"
                    className="inline-flex items-center gap-2 rounded-md border border-[#334155] bg-[#11161D]/80 px-4 py-2.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] transition-colors"
                  >
                    <Waves className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Repeater &amp; Node Directory</span>
                  </a>
                </div>
              </div>
            </div>
          </section>

          <main className="flex-1">
            {/* Overview & Station Summary */}
            <section id="overview" className="mx-auto max-w-6xl px-6 py-16 border-b border-[#1E2734]">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
                <div className={liveSummary ? 'lg:col-span-7 space-y-5' : 'lg:col-span-9 space-y-5'}>
                  <h2 className="font-display text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                    {landing.aboutHeading.trim() || (isClub ? 'About the Club' : 'About This Station')}
                  </h2>
                  <div className="space-y-4 text-sm sm:text-[15px] leading-relaxed text-[#CBD5E1] whitespace-pre-line">
                    {landing.aboutText.trim() ||
                      'Welcome to our amateur radio repeater and digital voice portal.'}
                  </div>

                  {(landing.meetingInfo.trim() ||
                    landing.contactEmail.trim() ||
                    landing.websiteUrl.trim()) && (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[#1E2734] text-xs">
                      {landing.meetingInfo.trim() && (
                        <div>
                          <dt className="font-mono uppercase tracking-wider text-[#64748B]">
                            {isClub ? 'Club Meetings' : 'Operating Schedule'}
                          </dt>
                          <dd className="mt-1 text-sm text-[#EEF2F6]">{landing.meetingInfo.trim()}</dd>
                        </div>
                      )}
                      {landing.contactEmail.trim() && (
                        <div>
                          <dt className="font-mono uppercase tracking-wider text-[#64748B]">Contact</dt>
                          <dd className="mt-1">
                            <a
                              href={`mailto:${landing.contactEmail.trim()}`}
                              className="inline-flex items-center gap-1.5 text-sm text-[#38BDF8] hover:underline"
                            >
                              <Mail className="h-3.5 w-3.5" />
                              <span>{landing.contactEmail.trim()}</span>
                            </a>
                          </dd>
                        </div>
                      )}
                      {landing.websiteUrl.trim() && (
                        <div className="sm:col-span-2">
                          <dt className="font-mono uppercase tracking-wider text-[#64748B]">Website</dt>
                          <dd className="mt-1">
                            <a
                              href={landing.websiteUrl.trim()}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-sm text-[#38BDF8] hover:underline break-all"
                            >
                              <Globe className="h-3.5 w-3.5 shrink-0" />
                              <span>{landing.websiteUrl.trim()}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          </dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>

                {liveSummary && (
                  <aside className="lg:col-span-5 rounded-md border border-[#222B38] bg-[#11161D] p-6 space-y-5">
                    <div className="border-b border-[#1E2734] pb-3">
                      <h3 className="font-display text-sm font-semibold text-[#EEF2F6]">
                        Connected Infrastructure
                      </h3>
                      <p className="mt-0.5 text-xs text-[#94A3B8]">
                        Public summary of configured AllStarLink &amp; digital voice services.
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-4 border-b border-[#1E2734] pb-5">
                      <div>
                        <div className="font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                          {liveSummary.aslNodeCount}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#94A3B8]">ASL3 Nodes</div>
                      </div>
                      <div>
                        <div className="font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                          {liveSummary.bridgeCount}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#94A3B8]">DV Bridges</div>
                      </div>
                      <div>
                        <div className="font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
                          {liveSummary.reflectorCount}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#94A3B8]">Reflectors</div>
                      </div>
                    </div>

                    {liveSummary.aslNodes.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                          AllStarLink Nodes
                        </div>
                        <ul className="divide-y divide-[#1E2734] text-xs">
                          {liveSummary.aslNodes.map((node) => (
                            <li
                              key={node.nodeNumber}
                              className="flex items-center justify-between gap-3 py-2"
                            >
                              <span className="text-[#CBD5E1] truncate">{node.label}</span>
                              <span className="font-mono text-[#38BDF8] tabular-nums shrink-0">
                                {node.nodeNumber}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {liveSummary.bridgeModes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                          Digital Modes Bridged
                        </div>
                        <p className="font-mono text-xs text-[#CBD5E1]">
                          {liveSummary.bridgeModes.join(' · ')}
                        </p>
                      </div>
                    )}

                    {liveSummary.reflectors.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                          Hosted Reflectors
                        </div>
                        <ul className="divide-y divide-[#1E2734] text-xs">
                          {liveSummary.reflectors.map((ref, idx) => (
                            <li
                              key={`${ref.label}-${idx}`}
                              className="flex items-center justify-between gap-3 py-2"
                            >
                              <span className="text-[#CBD5E1] truncate">{ref.label}</span>
                              <span className="font-mono text-[#94A3B8] tabular-nums shrink-0">
                                {ref.type} · UDP {ref.port}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </aside>
                )}
              </div>

              {/* Custom Editable Page Info Blocks */}
              {hasInfoBlocks && (
                <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {landing.infoBlocks.map((block) => (
                    <article
                      key={block.id}
                      className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-2"
                    >
                      <h3 className="font-display text-base font-semibold text-[#EEF2F6]">
                        {block.title || 'Station Note'}
                      </h3>
                      <p className="text-sm text-[#CBD5E1] leading-relaxed whitespace-pre-line">
                        {block.body}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* Repeater & Node Directory */}
            <section id="repeaters" className="mx-auto max-w-6xl px-6 py-16 border-b border-[#1E2734]">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                <div>
                  <h2 className="font-display text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                    Repeater &amp; Node Directory
                  </h2>
                  <p className="mt-1 text-sm text-[#94A3B8]">
                    Local RF frequencies, tone access, AllStarLink nodes, and linked digital modes.
                  </p>
                </div>
                {hasRepeaters && (
                  <span className="font-mono text-xs text-[#64748B] tabular-nums">
                    {landing.repeaters.length}{' '}
                    {landing.repeaters.length === 1 ? 'listing' : 'listings'}
                  </span>
                )}
              </div>

              {hasRepeaters ? (
                <div className="overflow-x-auto rounded-md border border-[#222B38] bg-[#11161D]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#222B38] bg-[#0E131A] font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                        <th className="px-4 py-3 font-medium">System</th>
                        <th className="px-4 py-3 font-medium">Frequency</th>
                        <th className="px-4 py-3 font-medium">Offset</th>
                        <th className="px-4 py-3 font-medium">Tone / Access</th>
                        <th className="px-4 py-3 font-medium">Mode / Node</th>
                        <th className="px-4 py-3 font-medium">Location &amp; Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2734]">
                      {landing.repeaters.map((rpt) => (
                        <tr key={rpt.id} className="hover:bg-[#151C26] transition-colors">
                          <td className="px-4 py-3.5 font-medium text-[#EEF2F6] whitespace-nowrap">
                            {rpt.label || 'Repeater'}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[#38BDF8] tabular-nums whitespace-nowrap">
                            {rpt.frequency || '—'}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[#CBD5E1] tabular-nums whitespace-nowrap">
                            {rpt.offset || '—'}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[#CBD5E1] tabular-nums whitespace-nowrap">
                            {rpt.tone || '—'}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[#CBD5E1] tabular-nums whitespace-nowrap">
                            {[rpt.mode, rpt.nodeNumber ? `ASL ${rpt.nodeNumber}` : '']
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </td>
                          <td className="px-4 py-3.5 text-[#94A3B8]">
                            {[rpt.location, rpt.notes].filter(Boolean).join(' — ') || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-md border border-[#222B38] bg-[#11161D] px-6 py-8 text-sm text-[#94A3B8]">
                  No repeater entries have been published yet.
                  {isPreviewMode
                    ? ' Add repeaters from the Landing Page tab in the console.'
                    : ' Control operators can sign in to publish station repeaters and frequencies.'}
                </div>
              )}
            </section>

            {/* Weekly Nets Schedule */}
            <section id="nets" className="mx-auto max-w-6xl px-6 py-16 border-b border-[#1E2734]">
              <div className="mb-8">
                <h2 className="font-display text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                  Net Schedule
                </h2>
                <p className="mt-1 text-sm text-[#94A3B8]">
                  Regular on-air check-ins, technical roundtables, and emergency communications nets.
                </p>
              </div>

              {hasNets ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {landing.nets.map((netItem) => (
                    <article
                      key={netItem.id}
                      className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-display text-base font-semibold text-[#EEF2F6]">
                          {netItem.name || 'Weekly Net'}
                        </h3>
                        <CalendarClock className="h-4 w-4 shrink-0 text-[#38BDF8] mt-0.5" />
                      </div>
                      <div className="font-mono text-xs text-[#38BDF8] tabular-nums">
                        {[netItem.schedule, netItem.frequencyOrNode].filter(Boolean).join(' · ')}
                      </div>
                      {netItem.netControl && (
                        <div className="font-mono text-xs text-[#94A3B8]">
                          Net Control: <span className="text-[#CBD5E1]">{netItem.netControl}</span>
                        </div>
                      )}
                      {netItem.notes && (
                        <p className="text-xs text-[#94A3B8] leading-relaxed">{netItem.notes}</p>
                      )}
                    </article>
                  ))}
                </div>
              ) : (
                <div className="rounded-md border border-[#222B38] bg-[#11161D] px-6 py-8 text-sm text-[#94A3B8]">
                  No weekly nets are listed yet.
                </div>
              )}
            </section>

            {/* External Resources / Links */}
            {hasLinks && (
              <section id="links" className="mx-auto max-w-6xl px-6 py-16 border-b border-[#1E2734]">
                <div className="mb-8">
                  <h2 className="font-display text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                    Station Resources &amp; Links
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {landing.links.map((item) => (
                    <a
                      key={item.id}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group rounded-md border border-[#222B38] bg-[#11161D] p-5 hover:border-[#38BDF8]/70 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#EEF2F6] group-hover:text-[#38BDF8] transition-colors">
                          {item.label}
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#64748B] group-hover:text-[#38BDF8]" />
                      </div>
                      {item.description && (
                        <p className="text-xs text-[#94A3B8] leading-relaxed">{item.description}</p>
                      )}
                    </a>
                  ))}
                </div>
              </section>
            )}
          </main>
        </>
      )}

      {/* Quiet Footer */}
      <footer className="border-t border-[#222B38] bg-[#0E131A]">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-start sm:items-center justify-between gap-4 px-6 py-6 text-xs text-[#64748B]">
          <div className="font-mono">
            {[displayTitle, landing.callsign.trim(), landing.gridSquare.trim()]
              .filter((v, i, arr) => v && arr.indexOf(v) === i)
              .join(' · ')}
          </div>
          {isPreviewMode && onReturnToConsole ? (
            <button
              type="button"
              onClick={onReturnToConsole}
              className="text-[#38BDF8] hover:underline cursor-pointer"
            >
              Return to Admin Console
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenLogin}
              className="text-[#94A3B8] hover:text-[#EEF2F6] transition-colors cursor-pointer"
            >
              {needsSetup ? 'Initial Console Setup' : 'Operator Console Sign In'}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
