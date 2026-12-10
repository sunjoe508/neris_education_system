import React, { useId } from 'react';

interface NerisLogoProps {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'emblem' | 'lockup';
  tone?: 'light' | 'dark';
  className?: string;
}

const SIZE_PX: Record<'sm' | 'md' | 'lg', number> = {
  sm: 34,
  md: 42,
  lg: 56,
};

export function NerisLogo({
  size = 'md',
  variant = 'emblem',
  tone = 'light',
  className = '',
}: NerisLogoProps) {
  const uid = useId().replace(/:/g, '');
  const px = SIZE_PX[size];
  const shieldGrad = `neris-shield-${uid}`;
  const ribbonGrad = `neris-ribbon-${uid}`;
  const accentGrad = `neris-accent-${uid}`;

  const mark = (
    <svg
      width={px}
      height={px}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="NERIS emblem"
      className="shrink-0 drop-shadow-xs"
    >
      <defs>
        <linearGradient id={shieldGrad} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#081C3A" />
          <stop offset="55%" stopColor="#0D3B7A" />
          <stop offset="100%" stopColor="#0B5E6F" />
        </linearGradient>
        <linearGradient id={ribbonGrad} x1="17" y1="18" x2="47" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#D9F4F0" />
        </linearGradient>
        <linearGradient id={accentGrad} x1="22" y1="16" x2="49" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="50%" stopColor="#2DD4BF" />
          <stop offset="100%" stopColor="#14B8A6" />
        </linearGradient>
      </defs>

      {/* Architectural Shield / Crest Base */}
      <path
        d="M32 4L55 11.5V30.8C55 44.8 45.2 55.6 32 60C18.8 55.6 9 44.8 9 30.8V11.5L32 4Z"
        fill={`url(#${shieldGrad})`}
      />
      {/* Subtle Inner Horizon Rim */}
      <path
        d="M32 6.8L52.2 13.4V30.6C52.2 43.1 43.5 52.8 32 56.9C20.5 52.8 11.8 43.1 11.8 30.6V13.4L32 6.8Z"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.2"
      />

      {/* Subtle Open Knowledge Arc beneath the N */}
      <path
        d="M17.5 45.5C22.2 48.2 27 49.5 32 49.5C37 49.5 41.8 48.2 46.5 45.5"
        stroke="rgba(45, 212, 191, 0.45)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* Left Pillar (Trusted Source Pillar) */}
      <rect x="18.5" y="19" width="6.2" height="24" rx="2.4" fill={`url(#${ribbonGrad})`} />

      {/* Right Pillar (Decision Pillar) */}
      <rect x="39.3" y="19" width="6.2" height="24" rx="2.4" fill={`url(#${accentGrad})`} />

      {/* Interconnected Reuse Diagonal Ribbon forming the geometric N */}
      <path
        d="M21.8 20.5L42.2 41.5"
        stroke={`url(#${ribbonGrad})`}
        strokeWidth="5.8"
        strokeLinecap="round"
      />

      {/* Luminous Intelligence Beacon Node at the Summit */}
      <circle cx="42.4" cy="18.8" r="3.1" fill="#5EEAD4" />
      <circle cx="42.4" cy="18.8" r="1.3" fill="#FFFFFF" />
    </svg>
  );

  if (variant === 'emblem') {
    return <span className={`inline-flex items-center justify-center ${className}`}>{mark}</span>;
  }

  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      {mark}
      <div className="leading-none">
        <div
          className={`font-display font-bold tracking-tight ${
            size === 'sm' ? 'text-base' : size === 'lg' ? 'text-xl' : 'text-lg'
          } ${tone === 'dark' ? 'text-white' : 'text-[#0B1F3A]'}`}
        >
          NERIS
        </div>
        <div
          className={`text-[10px] font-medium tracking-wide mt-0.5 ${
            tone === 'dark' ? 'text-teal-300' : 'text-slate-500'
          }`}
        >
          Education Intelligence
        </div>
      </div>
    </div>
  );
}
