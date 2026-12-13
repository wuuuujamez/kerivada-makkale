import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';

interface VolumeHoverSliderProps {
  volume: number;
  muted: boolean;
  onToggleMute: () => void;
  onChangeVolume: (val: number) => void;
  title?: string;
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
  sliderWidthClass?: string;
  expandedWidthClass?: string;
  label?: string;
  iconSize?: 'xs' | 'sm' | 'md';
}

export default function VolumeHoverSlider({
  volume,
  muted,
  onToggleMute,
  onChangeVolume,
  title,
  ariaLabel = 'Adjust volume',
  className = 'rounded-lg bg-white/10 px-2 py-1',
  buttonClassName = 'rounded p-0.5 text-slate-200 hover:bg-white/10',
  sliderWidthClass = 'w-20',
  expandedWidthClass = 'group-hover/vol:w-28',
  label,
  iconSize = 'md',
}: VolumeHoverSliderProps) {
  const [touchOpen, setTouchOpen] = useState(false);
  const isTouchRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!touchOpen) return;
    function handleOutside(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setTouchOpen(false);
      }
    }
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [touchOpen]);

  const isMuted = muted || volume === 0;
  const iconCls =
    iconSize === 'xs' ? 'h-3 w-3' : iconSize === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  const openClasses = touchOpen
    ? 'ml-1.5 w-28 opacity-100'
    : `w-0 opacity-0 group-hover/vol:ml-1.5 ${expandedWidthClass} group-hover/vol:opacity-100`;

  return (
    <div ref={rootRef} className={`group/vol flex items-center ${className}`}>
      <button
        type="button"
        onPointerDown={(e) => {
          isTouchRef.current = e.pointerType !== 'mouse';
        }}
        onClick={() => {
          if (isTouchRef.current) {
            setTouchOpen((o) => !o);
          } else {
            onToggleMute();
          }
        }}
        title={title}
        className={`inline-flex shrink-0 items-center gap-1 transition ${buttonClassName}`}
      >
        {isMuted ? (
          <VolumeX className={`${iconCls} text-rose-400`} />
        ) : (
          <Volume2 className={`${iconCls} text-emerald-400`} />
        )}
        {label && <span>{label}</span>}
      </button>

      <div
        className={`flex items-center gap-1.5 overflow-hidden transition-all duration-200 ${openClasses}`}
      >
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={isMuted ? 0 : volume}
          onChange={(e) => onChangeVolume(Number(e.target.value))}
          className={`h-1.5 ${sliderWidthClass} cursor-pointer accent-emerald-400`}
          aria-label={ariaLabel}
        />
        <span className="font-mono-code w-7 text-right text-[10px] font-semibold text-slate-200">
          {isMuted ? '0%' : `${Math.round(volume * 100)}%`}
        </span>
      </div>
    </div>
  );
}
