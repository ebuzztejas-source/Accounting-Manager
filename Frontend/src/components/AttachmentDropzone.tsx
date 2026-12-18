import React, { useRef, useState } from 'react';
import { Eye, FileText, Pencil, Trash2, Upload } from 'lucide-react';
import type { AttachmentItem } from '../api/types';
import { generateReceiptSvgDataUrl } from '../lib/receiptPreview';

interface AttachmentDropzoneProps {
  label: string;
  required?: boolean;
  value: AttachmentItem | null;
  onChange: (item: AttachmentItem | null) => void;
  error?: string;
  readOnly?: boolean;
  helperText?: string;
  /** Opens the preview/manage dialog for a persisted attachment. */
  onPreviewItem?: (item: AttachmentItem) => void;
  /** Deletes a persisted (already-uploaded) attachment; return false to keep it. */
  onRemoveItem?: (item: AttachmentItem) => Promise<boolean | void>;
}

export function AttachmentDropzone({
  label,
  required,
  value,
  onChange,
  error,
  readOnly,
  helperText,
  onPreviewItem,
  onRemoveItem,
}: AttachmentDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const handleFile = (file: File) => {
    setProgress(25);
    const reader = new FileReader();
    reader.onload = () => {
      setProgress(85);
      setTimeout(() => {
        const previewUrl =
          typeof reader.result === 'string' && file.type.startsWith('image/')
            ? reader.result
            : generateReceiptSvgDataUrl({
                supplier: 'Uploaded Supplier Document',
                tin: '100-000-000',
                receiptNo: file.name,
                date: '2026-12-04',
                description: file.name,
                subtotal: '0.00',
                vat: '0.00',
                total: '0.00',
              });
        onChange({
          id: `att-${Date.now()}`,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          uploadedAt: new Date().toISOString(),
          previewUrl,
          file,
        });
        setProgress(null);
      }, 180);
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  return (
    <div>
      <label className="block text-xs font-medium text-[#0F172A] mb-1">
        {label}
        {required && <span className="text-[#B91C1C] ml-0.5">*</span>}
      </label>

      {value ? (
        <div className="border border-[#E2E8F0] rounded-[6px] bg-white p-3 flex items-center gap-4">
          <div className="w-16 h-20 rounded border border-[#E2E8F0] bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center">
            {value.mimeType.startsWith('image/') && value.previewUrl ? (
              <img src={value.previewUrl} alt={value.fileName} className="w-full h-full object-cover" />
            ) : (
              <FileText className="w-6 h-6 text-[#1E5AA8]" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-[#0F172A] truncate">{value.fileName}</div>
            <div className="text-xs text-[#64748B] mt-0.5">
              {(value.sizeBytes / 1024).toFixed(1)} KB · Uploaded
            </div>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-1 shrink-0">
              {onPreviewItem ? (
                <>
                  <button
                    type="button"
                    onClick={() => onPreviewItem(value)}
                    className="p-1.5 text-[#64748B] hover:text-[#1E5AA8] rounded-[6px]"
                    aria-label="Preview attachment"
                    title="Preview"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onPreviewItem(value)}
                    className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-[6px]"
                    aria-label="Rename attachment"
                    title="Rename"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  if (value.file || !onRemoveItem) {
                    onChange(null);
                    return;
                  }
                  void onRemoveItem(value)
                    .then((ok) => {
                      if (ok !== false) onChange(null);
                    })
                    .catch(() => undefined);
                }}
                className="p-1.5 text-[#64748B] hover:text-[#B91C1C] rounded-[6px]"
                aria-label="Remove attachment"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
          className={`border border-dashed rounded-[6px] p-4 text-center bg-slate-50/70 ${
            error ? 'border-[#B91C1C] bg-red-50/40' : 'border-[#CBD5E1]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/*,.pdf"
            className="hidden"
            disabled={readOnly}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
            }}
          />
          <Upload className="w-5 h-5 text-[#64748B] mx-auto mb-1.5" />
          <div className="text-xs text-[#0F172A] font-medium">
            Drag and drop receipt photo or PDF, or{' '}
            <button
              type="button"
              disabled={readOnly}
              onClick={() => inputRef.current?.click()}
              className="text-[#1E5AA8] hover:underline font-semibold"
            >
              browse file
            </button>
          </div>
          {helperText && <div className="text-[11px] text-[#64748B] mt-1">{helperText}</div>}
          {progress !== null && (
            <div className="mt-2.5 max-w-xs mx-auto bg-slate-200 h-1.5 rounded-full overflow-hidden">
              <div className="bg-[#1E5AA8] h-full transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
      )}
      {error && <p className="text-xs text-[#B91C1C] mt-1">{error}</p>}
    </div>
  );
}
