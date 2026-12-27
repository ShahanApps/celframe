import React from "react";
import type { WorkspaceTab } from "../types";

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenExport: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "generate", label: "Generate" },
  { id: "photo", label: "Photo" },
  { id: "library", label: "Library" },
  { id: "editor", label: "Editor" },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenExport,
}) => {
  return (
    <header className="h-14 shrink-0 border-b border-white/[0.08] bg-[#0B0C0E] px-6 flex items-center justify-between gap-8">
      {/* Zone 1: Single-element brand wordmark */}
      <button
        type="button"
        onClick={() => onSelectTab("editor")}
        className="font-display text-lg font-bold tracking-tight text-[#F9FAFB] whitespace-nowrap shrink-0 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] rounded"
      >
        CelFrame
      </button>

      {/* Zone 2: Clean single-line navigation links */}
      <nav aria-label="Primary workspace navigation" className="flex items-center gap-7">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] rounded ${
                isActive ? "text-[#F9FAFB]" : "text-[#9CA3AF] hover:text-[#E5E7EB]"
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute left-0 right-0 -bottom-[17px] h-[2px] bg-[#F97316]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenExport}
          className="px-4 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#F97316] rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0C0E]"
        >
          Export Video
        </button>
      </div>
    </header>
  );
};
