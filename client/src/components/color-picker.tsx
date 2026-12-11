import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { TextInput } from "@/components/text-input";
import { Button } from '@/components/button';
import { cn } from '@/lib/utils';

const PRESETS = [
  '#4682B4', '#f59e0b', '#8b5cf6', '#ef4444',
  '#10b981', '#ec4899', '#3b82f6', '#f97316',
  '#84cc16', '#06b6d4', '#dc2626', '#7c3aed',
  '#2563eb', '#d946ef', '#22c55e', '#64748b',
  '#000000', '#ffffff',
];

const PANEL_WIDTH = 300;
const VIEWPORT_MARGIN = 8;

interface ColorPickerProps {
  value: string;
  onChange: (v: string) => void;
  /** Compact trigger: just a small swatch, no hex label. */
  compact?: boolean;
  className?: string;
  /** Swatches that would disappear against the element's background. */
  disabledColors?: string[];
}

export function ColorPicker({ value, onChange, compact = false, className, disabledColors = [] }: ColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const panelHeight = panelRef.current?.offsetHeight ?? 150;
    let left = rect.left;
    if (left + PANEL_WIDTH > window.innerWidth - VIEWPORT_MARGIN) {
      left = window.innerWidth - PANEL_WIDTH - VIEWPORT_MARGIN;
    }
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    let top = rect.bottom + 6;
    if (top + panelHeight > window.innerHeight - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, rect.top - panelHeight - 6);
    }
    setPosition({ top, left });
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    setHex(value);
  }, [value]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onReflow = () => updatePosition();
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  }, [open, updatePosition]);

  const blocked = (color: string) =>
    disabledColors.some((disabled) => disabled.toLowerCase() === color.toLowerCase());

  const applyHex = () => {
    const cleaned = hex.trim().replace(/^#/, '');
    if (!/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cleaned)) return;
    const normalized =
      cleaned.length === 3
        ? `#${cleaned.split('').map((ch) => ch + ch).join('')}`.toLowerCase()
        : `#${cleaned}`.toLowerCase();
    if (blocked(normalized)) return;
    onChange(normalized);
    setOpen(false);
  };

  return (
    <div ref={triggerRef} className={cn('relative', compact ? className : 'w-fit')}>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-label={`Change colour (${value})`}
          className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-[9px] transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <span
            className="h-5 w-5 rounded-full border border-black/10"
            style={{ backgroundColor: value }}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="inline-flex h-[32px] cursor-pointer items-center gap-2 rounded-full border border-[hsl(var(--stone-medium))] bg-[hsl(var(--stone-medium))] pl-1.5 pr-2 max-md:pl-2 max-md:pr-2 transition-colors duration-150 hover:bg-[hsl(var(--stone-hover))] focus:outline-none focus-visible:border-[hsl(var(--border-strong))] max-md:h-[36px]"
        >
          <div
            className="shrink-0 w-5 h-5 rounded-full border border-black/10"
            style={{ backgroundColor: value }}
          />
          <span className="text-[12px] font-mono text-foreground">{value}</span>
        </button>
      )}

      {open && createPortal(
        <div
          ref={panelRef}
          className="fixed z-[100] bg-background border border-border rounded-[16px] p-2 shadow-floating"
          style={{ width: PANEL_WIDTH, top: position.top, left: position.left }}
        >
          <div className="grid grid-cols-9 gap-1.5 mb-2.5">
            {PRESETS.map(c => {
              const disabled = blocked(c);
              return (
              <button
                key={c}
                type="button"
                disabled={disabled}
                title={disabled ? "Matches the element background" : undefined}
                onClick={() => {
                  if (disabled) return;
                  onChange(c);
                  setOpen(false);
                }}
                className="w-[26px] h-[26px] rounded-full border border-black/10 hover:scale-110 transition-transform cursor-pointer relative flex items-center justify-center disabled:cursor-not-allowed disabled:opacity-20 disabled:hover:scale-100"
                style={{ backgroundColor: c }}
              >
                {c === value && (
                  <Check
                    size={10}
                    strokeWidth={3}
                    style={{ color: c === '#ffffff' || c === '#000000' ? (c === '#ffffff' ? '#000' : '#fff') : '#fff' }}
                  />
                )}
              </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative shrink-0">
              <input
                type="color"
                value={value}
                onChange={e => {
                  if (blocked(e.target.value)) return;
                  onChange(e.target.value);
                }}
                className="absolute inset-0 opacity-0 w-[28px] h-[28px] cursor-pointer"
              />
              <div
                className="w-[28px] h-[28px] rounded-md border border-black/10"
                style={{ backgroundColor: value }}
              />
            </div>
            <TextInput
              value={hex}
              onChange={e => setHex(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyHex(); } }}
              placeholder="#000000"
              variant="default"
              className="flex-1 min-w-0 h-[28px] px-2 text-[12px] font-mono bg-surface-muted border-border"
            />
            <Button type="button" design="ghost" size="xs" className="shrink-0" onClick={applyHex}>
              OK
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/**
 * Floating palette opened from a preview element. It anchors near the pointer
 * so a custom element colour can be chosen without moving to the side panel.
 */
export function QuickColorPicker({
  x,
  y,
  value,
  onChange,
  onClose,
  disabledColors = [],
}: {
  x: number;
  y: number;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  /** Swatches that would disappear against the element's background. */
  disabledColors?: string[];
}) {
  const [hex, setHex] = useState(value);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHex(value);
  }, [value]);

  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  const position = (() => {
    const height = 160;
    const left = Math.min(Math.max(8, x), window.innerWidth - PANEL_WIDTH - 8);
    const top =
      y + height + 16 > window.innerHeight
        ? Math.max(8, y - height - 12)
        : Math.min(y + 12, window.innerHeight - height - 8);
    return { left, top };
  })();

  const blocked = (color: string) =>
    disabledColors.some((disabled) => disabled.toLowerCase() === color.toLowerCase());

  const applyHex = () => {
    const cleaned = hex.trim().replace(/^#/, '');
    if (!/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cleaned)) return;
    const next =
      cleaned.length === 3
        ? `#${cleaned.split('').map((ch) => ch + ch).join('')}`.toLowerCase()
        : `#${cleaned}`.toLowerCase();
    if (blocked(next)) return;
    onChange(next);
    onClose();
  };

  return createPortal(
    <div
      ref={panelRef}
      className="fixed z-[120] bg-background border border-border rounded-[16px] p-2 shadow-floating"
      style={{ width: PANEL_WIDTH, top: position.top, left: position.left }}
    >
      <div className="grid grid-cols-9 gap-1.5 mb-2.5">
        {PRESETS.map((preset) => {
          const disabled = blocked(preset);
          return (
          <button
            key={preset}
            type="button"
            disabled={disabled}
            title={disabled ? "Matches the element background" : undefined}
            onClick={() => {
              if (disabled) return;
              onChange(preset);
              onClose();
            }}
            className="relative flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-full border border-black/10 transition-transform hover:scale-110 disabled:cursor-not-allowed disabled:opacity-20 disabled:hover:scale-100"
            style={{ backgroundColor: preset }}
          >
            {preset === value && (
              <Check
                size={10}
                strokeWidth={3}
                style={{
                  color:
                    preset === '#ffffff' || preset === '#000000'
                      ? preset === '#ffffff'
                        ? '#000'
                        : '#fff'
                      : '#fff',
                }}
              />
            )}
          </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <div className="relative shrink-0">
          <input
            type="color"
            value={value}
            onChange={(event) => {
              if (blocked(event.target.value)) return;
              onChange(event.target.value);
            }}
            className="absolute inset-0 h-[28px] w-[28px] cursor-pointer opacity-0"
          />
          <div
            className="h-[28px] w-[28px] rounded-md border border-black/10"
            style={{ backgroundColor: value }}
          />
        </div>
        <TextInput
          value={hex}
          onChange={(event) => setHex(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              applyHex();
            }
          }}
          placeholder="#000000"
          variant="default"
          className="h-[28px] min-w-0 flex-1 border-border bg-surface-muted px-2 font-mono text-[12px]"
        />
        <Button type="button" design="ghost" size="xs" className="shrink-0" onClick={applyHex}>
          OK
        </Button>
      </div>
    </div>,
    document.body,
  );
}
