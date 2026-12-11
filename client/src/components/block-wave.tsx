import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { cn } from "@/lib/utils";

/**
 * BlockWave
 *
 * The small brand-green blocks that roll along a wave behind marketing cards.
 * The grid is deliberately strict: even columns, even rows, one hue, and a
 * slow vertical drift that travels across the ribbon. Presets vary the wave
 * family and thickness, not the texture, so the motif stays quiet and precise.
 */

export type BlockWaveConfig = {
  /** Wave family. Each index shifts the centre, phase and amplitude. */
  variant?: number;
  rows?: number;
  offset?: number;
  diagonal?: boolean;
  diagonalDirection?: "up" | "down";
  /** Ease the diagonal ribbon through a curve instead of running straight. */
  curve?: boolean;
  waveShape?: "sine" | "arc";
  slope?: number;
  bottomInset?: number;
  fullBleed?: boolean;
  /** Grid density multiplier; above 1 tightens the column pitch. */
  density?: number;
  /** Multiplier on animation speed; above 1 is faster. */
  speed?: number;
};

export type BlockWavePresetName =
  | "page"
  | "changelog"
  | "list"
  | "board"
  | "tools"
  | "access"
  | "referrals";

export const BLOCK_WAVE_PRESETS: Record<BlockWavePresetName, BlockWaveConfig> = {
  page: {
    variant: 1,
    rows: 4,
    offset: 2,
    waveShape: "arc",
    slope: 24,
    bottomInset: 52,
    density: 1,
  },
  changelog: {
    variant: 0,
    rows: 3,
    offset: 4,
    bottomInset: 52,
    density: 1,
  },
  list: {
    variant: 4,
    rows: 4,
    bottomInset: 52,
    density: 1.04,
  },
  board: {
    variant: 3,
    rows: 3,
    offset: 6,
    bottomInset: 52,
    speed: 0.94,
  },
  tools: {
    variant: 5,
    rows: 4,
    diagonal: true,
    diagonalDirection: "up",
    curve: true,
    bottomInset: 64,
    speed: 1.04,
  },
  access: {
    variant: 2,
    rows: 3,
    offset: 8,
    bottomInset: 52,
    speed: 0.98,
  },
  referrals: {
    variant: 6,
    rows: 4,
    offset: -2,
    bottomInset: 52,
    density: 1.08,
  },
};

const waveFamilies = [
  { center: 0.8, phase: 0, amplitude: 16 },
  { center: 0.5, phase: Math.PI, amplitude: 20 },
  { center: 0.46, phase: Math.PI / 2, amplitude: 14 },
  { center: 0.6, phase: Math.PI / 3, amplitude: 18 },
  { center: 0.62, phase: Math.PI / 4, amplitude: 12 },
  { center: 0.6, phase: Math.PI / 6, amplitude: 17 },
  { center: 0.48, phase: (Math.PI * 2) / 3, amplitude: 13 },
];

const DEFAULT_ROWS = 4;
const BLOCK = 5;
const COLUMN_GAP = 12;
const ROW_GAP = 9;
const TOP_INSET = 10;
const BASE_DURATION = 5.8;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const seedFrom = (value: string) =>
  Array.from(value).reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7);

/* Deterministic per-column noise for the twinkle phase. */
const twinkleHash = (column: number, row: number, seed: number) => {
  let hash = seed ^ Math.imul(column + 1, 374761393) ^ Math.imul(row + 1, 668265263);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return (hash ^ (hash >>> 16)) >>> 0;
};

export function BlockWave({
  preset = "page",
  landscape = false,
  className,
  ...overrides
}: BlockWaveConfig & {
  preset?: BlockWavePresetName;
  landscape?: boolean;
  className?: string;
}) {
  const base = BLOCK_WAVE_PRESETS[preset];
  const variant = overrides.variant ?? base.variant ?? 0;
  const offset = overrides.offset ?? base.offset ?? 0;
  const diagonal = overrides.diagonal ?? base.diagonal ?? false;
  const diagonalDirection =
    overrides.diagonalDirection ?? base.diagonalDirection ?? "up";
  const curve = overrides.curve ?? base.curve ?? false;
  const waveShape = overrides.waveShape ?? base.waveShape ?? "sine";
  const slope = overrides.slope ?? base.slope ?? 0;
  const density = overrides.density ?? base.density ?? 1;
  const speed = overrides.speed ?? base.speed ?? 1;
  const fullBleed = overrides.fullBleed ?? base.fullBleed ?? false;
  const presetRows = overrides.rows ?? base.rows ?? DEFAULT_ROWS;
  const rows = landscape ? Math.max(4, presetRows + 1) : presetRows;
  const bottomInset = landscape
    ? overrides.bottomInset ?? 0
    : overrides.bottomInset ?? base.bottomInset ?? 0;

  const uid = useId().replace(/:/g, "");
  const seed = seedFrom(uid);
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const index =
    ((variant % waveFamilies.length) + waveFamilies.length) % waveFamilies.length;
  const { center, phase, amplitude: baseAmplitude } = waveFamilies[index];

  const { width, height } = size;
  const rowCount = Math.round(clamp(rows, 2, 7));
  const pitch = Math.round(COLUMN_GAP / clamp(density, 0.8, 1.4));
  const bandHalf = ((rowCount - 1) * ROW_GAP + BLOCK) / 2;
  const bottomLimit = height - clamp(bottomInset, 0, Math.max(0, height / 2));
  const topLimit = TOP_INSET;
  const amplitude = baseAmplitude * clamp(height / 320, 0.8, 1);
  const duration = BASE_DURATION / clamp(speed, 0.6, 1.6);
  const fade = fullBleed ? 5 : 12;

  const columnCount = Math.max(3, Math.ceil(width / pitch) + 5);
  const gridWidth = (columnCount - 1) * pitch;
  const startX = (width - gridWidth) / 2;

  const columnOffsets = Array.from({ length: columnCount }, (_, column) => {
    const x = startX + column * pitch;
    const progress = clamp((x + BLOCK / 2) / Math.max(1, width), 0, 1);
    if (diagonal) return curve ? progress * progress * (3 - 2 * progress) : progress;
    return waveShape === "arc"
      ? Math.sin(progress * Math.PI) * amplitude + (progress - 0.5) * slope
      : Math.sin(progress * Math.PI * 2 + phase) * amplitude;
  });

  let waveCenter = 0;
  let diagonalTop = 0;
  let diagonalBottom = 0;

  if (diagonal) {
    diagonalTop = topLimit + bandHalf;
    diagonalBottom = Math.max(diagonalTop, bottomLimit - bandHalf);
    if (diagonalBottom - diagonalTop < bandHalf) {
      const middle = (topLimit + bottomLimit) / 2;
      diagonalTop = middle;
      diagonalBottom = middle;
    }
  } else {
    const minOffset = Math.min(...columnOffsets);
    const maxOffset = Math.max(...columnOffsets);
    const top = topLimit + bandHalf;
    const bottom = bottomLimit - bandHalf;
    const minCenter = top - minOffset;
    const maxCenter = bottom - maxOffset;
    const preferred = height * center + offset;
    waveCenter =
      maxCenter >= minCenter
        ? clamp(preferred, minCenter, maxCenter)
        : (top + bottom) / 2 - (minOffset + maxOffset) / 2;
  }

  const groups =
    width > 0 && height > 0
      ? Array.from({ length: columnCount }, (_, column) => {
          const x = Math.round(startX + column * pitch);
          const progress = columnOffsets[column];
          const rawBaseY = diagonal
            ? (diagonalDirection === "down"
                ? diagonalTop + (diagonalBottom - diagonalTop) * progress
                : diagonalBottom - (diagonalBottom - diagonalTop) * progress) +
              offset
            : waveCenter + progress;
          const baseY = diagonal
            ? clamp(rawBaseY, topLimit + bandHalf, bottomLimit - bandHalf)
            : rawBaseY;

          const hash = twinkleHash(column, 0, seed);
          const jitter = ((hash % 1000) / 1000 - 0.5) * 0.2;
          const phaseFraction = phase / (Math.PI * 2);
          const travel =
            (x + BLOCK / 2) / Math.max(1, width) + phaseFraction + jitter;
          const normalized = ((travel % 1) + 1) % 1;

          return {
            column,
            x,
            baseY,
            delay: -(normalized * duration),
          };
        })
      : [];

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
    >
      {width > 0 && height > 0 ? (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="absolute inset-0 h-full w-full"
          fill="none"
        >
          <defs>
            <linearGradient
              id={`block-wave-fade-${uid}`}
              x1="0"
              y1="0"
              x2="1"
              y2="0"
            >
              <stop offset="0%" stopColor="white" stopOpacity="0" />
              <stop offset={`${fade}%`} stopColor="white" stopOpacity="1" />
              <stop offset={`${100 - fade}%`} stopColor="white" stopOpacity="1" />
              <stop offset="100%" stopColor="white" stopOpacity="0" />
            </linearGradient>
            <mask id={`block-wave-mask-${uid}`}>
              <rect
                width={width}
                height={height}
                fill={`url(#block-wave-fade-${uid})`}
              />
            </mask>
          </defs>
          <g mask={`url(#block-wave-mask-${uid})`}>
            {groups.map((group) => (
              <g
                key={group.column}
                className="animate-block-wave motion-reduce:animate-none"
                style={
                  {
                    animationDuration: `${duration.toFixed(2)}s`,
                    animationDelay: `${group.delay.toFixed(2)}s`,
                  } as CSSProperties
                }
              >
                {Array.from({ length: rowCount }, (_, row) => {
                  const distance = Math.abs(row - (rowCount - 1) / 2);
                  const maxDistance = Math.max(1, (rowCount - 1) / 2);
                  const alpha = 0.2 + (1 - distance / maxDistance) * 0.36;
                  return (
                    <rect
                      key={row}
                      x={group.x}
                      y={Math.round(
                        group.baseY + (row - (rowCount - 1) / 2) * ROW_GAP,
                      )}
                      width={BLOCK}
                      height={BLOCK}
                      rx={1}
                      style={{ fill: `hsl(var(--brand) / ${alpha.toFixed(2)})` }}
                    />
                  );
                })}
              </g>
            ))}
          </g>
        </svg>
      ) : null}
    </div>
  );
}
