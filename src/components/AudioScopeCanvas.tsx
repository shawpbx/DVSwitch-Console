import { useEffect, useRef } from 'react';
import type { AudioStreamTelemetry } from '../types/dvswitch';

interface AudioScopeCanvasProps {
  telemetry: AudioStreamTelemetry | undefined;
}

const DB_MIN = -48;
const DB_MAX = 0;

function dbToRatio(db: number): number {
  return Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN)));
}

export function AudioScopeCanvas({ telemetry }: AudioScopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const telemetryRef = useRef<AudioStreamTelemetry | undefined>(telemetry);
  telemetryRef.current = telemetry;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(320, Math.floor(rect.width));
      const height = Math.max(180, Math.floor(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background well
      ctx.fillStyle = '#0D1219';
      ctx.fillRect(0, 0, width, height);

      const t = telemetryRef.current;
      const rxDb = t?.rxLevelDb ?? -60;
      const txDb = t?.txLevelDb ?? -60;
      const rxPeak = t?.rxPeakDb ?? -60;
      const txPeak = t?.txPeakDb ?? -60;
      const streamState = t?.state ?? 'idle';

      const padX = 16;
      const meterTop = 14;
      const labelW = 54;
      const readoutW = 68;
      const barX = padX + labelW;
      const barW = Math.max(120, width - padX * 2 - labelW - readoutW);

      const drawMeterRow = (y: number, label: string, db: number, peakDb: number) => {
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94A3B8';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, padX, y + 7);

        const segments = 44;
        const segGap = 2;
        const segW = (barW - segGap * (segments - 1)) / segments;
        const ratio = dbToRatio(db);
        const peakRatio = dbToRatio(peakDb);
        const litCount = Math.round(ratio * segments);
        const peakIdx = Math.min(segments - 1, Math.floor(peakRatio * segments));

        for (let i = 0; i < segments; i++) {
          const sx = barX + i * (segW + segGap);
          const frac = i / segments;
          let activeColor = '#16A34A'; // Nominal green (-48 to -12 dBFS)
          if (frac >= 0.9) {
            activeColor = '#DC2626'; // Clip crimson (-4 to 0 dBFS)
          } else if (frac >= 0.72) {
            activeColor = '#D97706'; // Headroom amber (-12 to -4 dBFS)
          }

          const isLit = i < litCount;
          const isPeak = peakDb > DB_MIN + 2 && i === peakIdx;

          if (isLit) {
            ctx.fillStyle = activeColor;
          } else if (isPeak) {
            ctx.fillStyle = '#EEF2F6';
          } else {
            ctx.fillStyle = '#1B2431';
          }
          ctx.fillRect(sx, y, segW, 13);
        }

        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = db > -2 ? '#EF4444' : db > -10 ? '#F59E0B' : '#CBD5E1';
        const formatted = db <= -55 ? '-∞ dB' : `${db.toFixed(1)} dB`;
        ctx.fillText(formatted, width - padX, y + 7);
      };

      drawMeterRow(meterTop, 'RX PCM', rxDb, rxPeak);
      drawMeterRow(meterTop + 24, 'TX PCM', txDb, txPeak);

      // dBFS scale ticks under VU meters
      const ticks = [-48, -36, -24, -12, -6, 0];
      ctx.font = '400 10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const tick of ticks) {
        const tx = barX + dbToRatio(tick) * barW;
        ctx.fillText(tick === 0 ? '0 dBFS' : `${tick}`, tx, meterTop + 42);
      }

      // Oscilloscope Waveform viewport
      const scopeY = meterTop + 62;
      const scopeH = Math.max(76, height - scopeY - 12);
      const scopeW = width - padX * 2;

      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 1;
      ctx.strokeRect(padX + 0.5, scopeY + 0.5, scopeW - 1, scopeH - 1);

      // Horizontal graticule lines
      const midY = scopeY + scopeH / 2;
      ctx.beginPath();
      ctx.strokeStyle = '#16202C';
      ctx.moveTo(padX, scopeY + scopeH * 0.25);
      ctx.lineTo(padX + scopeW, scopeY + scopeH * 0.25);
      ctx.moveTo(padX, scopeY + scopeH * 0.75);
      ctx.lineTo(padX + scopeW, scopeY + scopeH * 0.75);
      ctx.stroke();

      // Vertical graticule divisions
      ctx.beginPath();
      for (let c = 1; c < 8; c++) {
        const gx = padX + (scopeW / 8) * c;
        ctx.moveTo(gx, scopeY);
        ctx.lineTo(gx, scopeY + scopeH);
      }
      ctx.stroke();

      // Center zero-crossing axis
      ctx.beginPath();
      ctx.strokeStyle = '#263345';
      ctx.moveTo(padX, midY);
      ctx.lineTo(padX + scopeW, midY);
      ctx.stroke();

      // Waveform polyline
      const samples = t?.waveform ?? new Array<number>(48).fill(0);
      const traceColor =
        streamState === 'tx'
          ? '#F59E0B'
          : streamState === 'rx'
          ? '#22C55E'
          : streamState === 'transcoding'
          ? '#38BDF8'
          : '#475569';

      ctx.beginPath();
      ctx.strokeStyle = traceColor;
      ctx.lineWidth = streamState === 'idle' ? 1.2 : 1.8;
      ctx.lineJoin = 'round';
      for (let i = 0; i < samples.length; i++) {
        const px = padX + (i / (samples.length - 1)) * scopeW;
        const py = midY - samples[i] * (scopeH * 0.42);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // Subtle scope caption
      ctx.font = '400 10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('8 kHz PCM Signed Linear · Oscilloscope', padX + 8, scopeY + 6);

      ctx.textAlign = 'right';
      ctx.fillStyle = traceColor;
      const modeText =
        streamState === 'tx'
          ? 'TX ACTIVE'
          : streamState === 'rx'
          ? 'RX ACTIVE'
          : streamState === 'transcoding'
          ? 'TRANSCODING'
          : 'NOISE FLOOR';
      ctx.fillText(modeText, padX + scopeW - 8, scopeY + 6);

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="block h-[210px] w-full rounded-md border border-[#222B38]"
      aria-label="Real-time RX and TX PCM audio level meters and oscilloscope"
    />
  );
}
