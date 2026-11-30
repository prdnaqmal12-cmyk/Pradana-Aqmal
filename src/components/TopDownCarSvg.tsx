import React from "react";

export function ParkirKuLogo({ className = "w-8 h-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="10" fill="#10B981" />
      <rect x="4" y="4" width="32" height="32" rx="7" stroke="#ECFDF5" strokeOpacity="0.35" strokeWidth="1.5" />
      <path
        d="M14 28V12H21.5C24.8 12 27 14 27 17C27 20 24.8 22 21.5 22H17.5V28H14ZM17.5 19H21.2C22.7 19 23.6 18.2 23.6 17C23.6 15.8 22.7 15 21.2 15H17.5V19Z"
        fill="#FFFFFF"
      />
      <path
        d="M25.5 25.5L28 28M28 28L30.5 25.5M28 28V22"
        stroke="#0F172A"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TopDownCarSvg({
  color = "#E11D48",
  className = "w-10 h-16",
}: {
  color?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 112"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Bayangan mobil */}
      <rect x="8" y="8" width="48" height="98" rx="14" fill="#0F172A" fillOpacity="0.12" />
      {/* Roda */}
      <rect x="6" y="20" width="5" height="16" rx="2" fill="#1E293B" />
      <rect x="53" y="20" width="5" height="16" rx="2" fill="#1E293B" />
      <rect x="6" y="74" width="5" height="16" rx="2" fill="#1E293B" />
      <rect x="53" y="74" width="5" height="16" rx="2" fill="#1E293B" />
      {/* Bodi Utama */}
      <rect x="10" y="6" width="44" height="98" rx="14" fill={color} />
      <rect
        x="11"
        y="7"
        width="42"
        height="96"
        rx="13"
        stroke="#FFFFFF"
        strokeOpacity="0.35"
        strokeWidth="1.5"
      />
      {/* Kap Mesin */}
      <path
        d="M15 16C15 12 19 10 32 10C45 10 49 12 49 16L47 32H17L15 16Z"
        fill="#FFFFFF"
        fillOpacity="0.14"
      />
      {/* Kaca Depan */}
      <path d="M16 31H48L45 45H19L16 31Z" fill="#0F172A" fillOpacity="0.82" />
      {/* Atap */}
      <rect x="19" y="46" width="26" height="28" rx="5" fill="#FFFFFF" fillOpacity="0.22" />
      {/* Kaca Belakang */}
      <path d="M19 75H45L47 86H17L19 75Z" fill="#0F172A" fillOpacity="0.78" />
      {/* Spion */}
      <rect x="5" y="34" width="6" height="4" rx="1.5" fill={color} />
      <rect x="53" y="34" width="6" height="4" rx="1.5" fill={color} />
      {/* Lampu Depan */}
      <rect x="14" y="7" width="9" height="3.5" rx="1.5" fill="#FEF08A" />
      <rect x="41" y="7" width="9" height="3.5" rx="1.5" fill="#FEF08A" />
      {/* Lampu Belakang */}
      <rect x="14" y="100" width="9" height="3" rx="1.5" fill="#FCA5A5" />
      <rect x="41" y="100" width="9" height="3" rx="1.5" fill="#FCA5A5" />
    </svg>
  );
}
