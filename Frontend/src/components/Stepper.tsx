import { Check } from 'lucide-react';
import { cn } from '../lib/cn';

export interface StepItem {
  id: string;
  label: string;
  caption?: string;
}

interface StepperProps {
  steps: StepItem[];
  currentStepId: string;
  className?: string;
}

export function Stepper({ steps, currentStepId, className }: StepperProps) {
  const currentIndex = Math.max(
    0,
    steps.findIndex((s) => s.id === currentStepId)
  );

  return (
    <ol className={cn('flex items-center w-full gap-2 overflow-x-auto', className)}>
      {steps.map((step, idx) => {
        const completed = idx < currentIndex;
        const current = idx === currentIndex;
        return (
          <li key={step.id} className="flex items-center gap-2 flex-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={cn(
                  'w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 border',
                  completed
                    ? 'bg-[#15803D] border-[#15803D] text-white'
                    : current
                      ? 'bg-[#1E5AA8] border-[#1E5AA8] text-white'
                      : 'bg-white border-[#E2E8F0] text-[#64748B]'
                )}
              >
                {completed ? <Check className="w-3.5 h-3.5" /> : idx + 1}
              </span>
              <div className="min-w-0">
                <div className={cn('text-xs font-semibold truncate', current || completed ? 'text-[#0F172A]' : 'text-[#64748B]')}>
                  {step.label}
                </div>
                {step.caption && <div className="text-[11px] text-[#64748B] truncate">{step.caption}</div>}
              </div>
            </div>
            {idx < steps.length - 1 && (
              <div className={cn('h-px flex-1 min-w-4', completed ? 'bg-[#15803D]' : 'bg-[#E2E8F0]')} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
