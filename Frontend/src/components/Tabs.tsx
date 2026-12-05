import { cn } from '../lib/cn';

export interface TabItem {
  id: string;
  label: string;
  count?: number;
}

interface TabsProps {
  tabs: TabItem[];
  activeTab: string;
  onChange: (id: string) => void;
  className?: string;
}

export function Tabs({ tabs, activeTab, onChange, className }: TabsProps) {
  return (
    <div className={cn('border-b border-[#E2E8F0] flex items-center gap-6 overflow-x-auto', className)} role="tablist">
      {tabs.map((tab) => {
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cn(
              'py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5',
              active
                ? 'border-[#1E5AA8] text-[#1E5AA8]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            )}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className="text-xs tabular-nums text-[#64748B]">({tab.count})</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
