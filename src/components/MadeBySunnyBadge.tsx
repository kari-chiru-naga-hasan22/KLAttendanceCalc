import React from "react";

interface MadeBySunnyBadgeProps {
  className?: string;
}

export const MadeBySunnyBadge: React.FC<MadeBySunnyBadgeProps> = ({ className = "" }) => {
  return (
    <div
      className={`inline-flex items-center gap-1 rounded-full border border-hairline dark:border-white/[0.08] bg-surface-1/80 dark:bg-white/[0.03] px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 select-none shadow-sm backdrop-blur-md transition-colors hover:border-hairline-strong dark:hover:border-white/20 ${className}`}
    >
      <span className="tracking-wide text-ink-secondary">
        Made by{" "}
        <span className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
          Sunny
        </span>
      </span>
    </div>
  );
};
