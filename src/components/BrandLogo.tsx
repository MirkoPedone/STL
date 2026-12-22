import React from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 28, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="fl-bg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#142033" />
        <stop offset="100%" stopColor="#090d14" />
      </linearGradient>
      <linearGradient id="fl-top" x1="14" y1="12" x2="50" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#7dd3fc" />
        <stop offset="100%" stopColor="#38bdf8" />
      </linearGradient>
      <linearGradient id="fl-left" x1="12" y1="22" x2="32" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#0284c7" />
        <stop offset="100%" stopColor="#0369a1" />
      </linearGradient>
      <linearGradient id="fl-right" x1="32" y1="26" x2="52" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1e3a5f" />
        <stop offset="100%" stopColor="#0f213a" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#fl-bg)" stroke="#2b3d57" strokeWidth="2" />
    <polygon points="32,12 51,22.5 32,33 13,22.5" fill="url(#fl-top)" />
    <polygon points="13,22.5 32,33 32,53 13,42.5" fill="url(#fl-left)" />
    <polygon points="51,22.5 51,42.5 32,53 32,33" fill="url(#fl-right)" />
    <path d="M16.5,31.5 L28.5,38.1" stroke="#bae6fd" strokeWidth="2" strokeLinecap="round" opacity="0.72" />
    <path d="M16.5,37.8 L28.5,44.4" stroke="#7dd3fc" strokeWidth="2" strokeLinecap="round" opacity="0.52" />
    <path
      d="M32,12 L51,22.5 L32,33 L13,22.5 Z"
      stroke="#e0f2fe"
      strokeWidth="1.2"
      strokeLinejoin="round"
      opacity="0.75"
    />
    <circle cx="32" cy="22.5" r="3" fill="#090d14" stroke="#e0f2fe" strokeWidth="1.5" />
  </svg>
);
