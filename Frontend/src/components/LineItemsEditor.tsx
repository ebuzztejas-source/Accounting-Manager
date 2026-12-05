import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { LineItem } from '../api/types';
import { calculateLineAmounts, formatTZS } from '../lib/money';
import { MoneyInput } from './MoneyInput';

interface LineItemsEditorProps {
  items: LineItem[];
  onChange: (next: LineItem[]) => void;
  currency?: string;
  readOnly?: boolean;
}

const UNITS = ['m3', 'm2', 'm', 'ton', 'bag', 'Ltr', 'lot', 'hr', 'day', 'Unit'];

export function createEmptyLineItem(): LineItem {
  return {
    id: `li-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    description: '',
    qty: '1',
    unit: 'lot',
    unitPrice: '0.00',
    vatRate: '18',
    lineSubtotal: '0.00',
    vatAmount: '0.00',
    lineTotal: '0.00',
  };
}

export function LineItemsEditor({ items, onChange, currency = 'TZS', readOnly }: LineItemsEditorProps) {
  const updateRow = (index: number, patch: Partial<LineItem>) => {
    const next = items.map((row, idx) => {
      if (idx !== index) return row;
      const merged = { ...row, ...patch };
      const calc = calculateLineAmounts(merged.qty, merged.unitPrice, merged.vatRate);
      return { ...merged, ...calc };
    });
    onChange(next);
  };

  const addRow = () => {
    onChange([...items, createEmptyLineItem()]);
  };

  const removeRow = (index: number) => {
    if (items.length <= 1) return;
    onChange(items.filter((_, idx) => idx !== index));
  };

  const handleRowKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === 'Enter' && !readOnly) {
      e.preventDefault();
      if (index === items.length - 1) {
        addRow();
      }
    }
  };

  return (
    <div className="card-surface overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-slate-50 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-[#0F172A] uppercase tracking-wide">Line Items</h3>
        {!readOnly && (
          <span className="text-[11px] text-[#64748B]">Tip: Press Enter on a row to add the next line</span>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm min-w-[740px]">
          <thead className="bg-slate-50/70 border-b border-[#E2E8F0]">
            <tr>
              <th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">
                Description
              </th>
              <th scope="col" className="px-2 py-2 text-right text-xs font-semibold text-[#64748B] w-20">
                Qty
              </th>
              <th scope="col" className="px-2 py-2 text-left text-xs font-semibold text-[#64748B] w-24">
                Unit
              </th>
              <th scope="col" className="px-2 py-2 text-right text-xs font-semibold text-[#64748B] w-36">
                Unit Price
              </th>
              <th scope="col" className="px-2 py-2 text-left text-xs font-semibold text-[#64748B] w-28">
                VAT
              </th>
              <th scope="col" className="px-3 py-2 text-right text-xs font-semibold text-[#64748B] w-36">
                Line Total
              </th>
              {!readOnly && <th scope="col" className="px-2 py-2 w-10" aria-label="Remove" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {items.map((row, idx) => (
              <tr key={row.id} className="hover:bg-[#F1F5F9]/60">
                <td className="px-3 py-2">
                  <input
                    type="text"
                    disabled={readOnly}
                    aria-label={`Line ${idx + 1} description`}
                    value={row.description}
                    onChange={(e) => updateRow(idx, { description: e.target.value })}
                    onKeyDown={(e) => handleRowKeyDown(e, idx)}
                    placeholder="Work item, material, or service description"
                    className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50"
                  />
                </td>
                <td className="px-2 py-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={readOnly}
                    aria-label={`Line ${idx + 1} quantity`}
                    value={row.qty}
                    onChange={(e) => updateRow(idx, { qty: e.target.value.replace(/[^0-9.]/g, '') || '0' })}
                    onKeyDown={(e) => handleRowKeyDown(e, idx)}
                    className="w-full h-9 px-2 text-sm text-right tabular-nums bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50"
                  />
                </td>
                <td className="px-2 py-2">
                  <select
                    disabled={readOnly}
                    aria-label={`Line ${idx + 1} unit`}
                    value={row.unit}
                    onChange={(e) => updateRow(idx, { unit: e.target.value })}
                    className="w-full h-9 px-2 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-2">
                  <MoneyInput
                    disabled={readOnly}
                    ariaLabel={`Line ${idx + 1} unit price`}
                    value={row.unitPrice}
                    onChange={(val) => updateRow(idx, { unitPrice: val })}
                    onKeyDown={(e) => handleRowKeyDown(e, idx)}
                  />
                </td>
                <td className="px-2 py-2">
                  <select
                    disabled={readOnly}
                    aria-label={`Line ${idx + 1} VAT rate`}
                    value={row.vatRate}
                    onChange={(e) => updateRow(idx, { vatRate: e.target.value })}
                    className="w-full h-9 px-2 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50"
                  >
                    <option value="18">VAT 18%</option>
                    <option value="0">Exempt 0%</option>
                  </select>
                </td>
                <td className="px-3 py-2 text-right font-medium tabular-nums whitespace-nowrap">
                  {formatTZS(row.lineTotal, currency)}
                </td>
                {!readOnly && (
                  <td className="px-2 py-2 text-center">
                    <button
                      type="button"
                      disabled={items.length <= 1}
                      onClick={() => removeRow(idx)}
                      aria-label={`Remove line ${idx + 1}`}
                      className="p-1.5 text-[#64748B] hover:text-[#B91C1C] disabled:opacity-30 rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-slate-50/50">
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E5AA8] hover:text-[#174A8C]"
          >
            <Plus className="w-3.5 h-3.5" />
            Add line item
          </button>
        </div>
      )}
    </div>
  );
}
