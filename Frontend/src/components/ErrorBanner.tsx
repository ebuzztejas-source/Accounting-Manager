import { useState } from 'react';
import { AlertTriangle, Check, Copy, RefreshCw } from 'lucide-react';
import { ApiClientError } from '../api/client';

interface ErrorBannerProps {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}

export function ErrorBanner({ error, onRetry, className }: ErrorBannerProps) {
  const [copied, setCopied] = useState(false);

  if (!error) return null;

  let message = 'Unable to complete the request.';
  let requestId = 'req_local';

  if (error instanceof ApiClientError) {
    message = error.payload.message;
    requestId = error.payload.requestId ?? 'req_local';
  } else if (error instanceof Error) {
    message = error.message;
  }

  const handleCopy = () => {
    navigator.clipboard?.writeText(requestId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      role="alert"
      className={`bg-[#FEE2E2] border border-red-200 rounded-[6px] px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${className ?? ''}`}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-medium text-[#B91C1C]">{message}</p>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-xs text-red-800 font-mono">Reference: {requestId}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 text-xs font-medium text-red-900 hover:underline"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy reference'}
            </button>
          </div>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-white border border-red-200 rounded-[6px] hover:bg-red-50"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}
