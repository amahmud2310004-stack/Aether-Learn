import React from 'react';

export const AETHER_LOGO_SRC =
  '/assets/aistudio/Gemini_Generated_Image_g9c83og9c83og9c8_b7f47608.jpeg';

/**
 * Compact square icon emblem cropped strictly to the Rocket-A orbital mark
 * from the official AetherLearn logo (no bottom wordmark bleed).
 */
export function AetherEmblem({ size = 36 }: { size?: number }) {
  return (
    <span
      className="relative inline-flex items-center justify-center shrink-0 overflow-hidden rounded-xl bg-white border border-[#BDC9CB]/65 shadow-xs"
      style={{ width: size, height: size }}
    >
      <img
        src={AETHER_LOGO_SRC}
        alt="AetherLearn logo"
        draggable={false}
        className="w-full h-full object-cover select-none pointer-events-none brightness-[1.04] contrast-[1.05] mix-blend-multiply"
        style={{
          objectPosition: '50% 34%',
          transform: 'scale(2.38) translateY(10%)',
        }}
      />
    </span>
  );
}

/**
 * Full official AetherLearn logo lockup (Rocket-A emblem + wordmark + tagline)
 * seamlessly blended onto white card surfaces with zero cream box seam.
 */
export function AetherFullLogo({ className = 'w-56 h-30' }: { className?: string }) {
  return (
    <div
      className={`relative overflow-hidden mx-auto select-none pointer-events-none ${className}`}
    >
      <img
        src={AETHER_LOGO_SRC}
        alt="AetherLearn — Private Tutoring, Exams, Notes"
        draggable={false}
        className="w-full h-full object-contain brightness-[1.045] contrast-[1.06] mix-blend-multiply"
        style={{
          transform: 'scale(1.58)',
          transformOrigin: '50% 50%',
        }}
      />
    </div>
  );
}
