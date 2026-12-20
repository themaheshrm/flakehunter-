export function LogoMark({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#18181b" />
      <path d="M8 21.5l5-11 4.2 8 2.2-4 4.6 7" fill="none" stroke="#a78bfa" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="24" cy="21.5" r="1.6" fill="#4ade80" />
    </svg>
  );
}
