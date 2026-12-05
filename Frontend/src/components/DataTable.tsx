import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { TableSkeleton } from './Skeleton';
import { EmptyState } from './EmptyState';
import { ErrorBanner } from './ErrorBanner';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
  widthClass?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: DataTableColumn<T>[];
  getRowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => React.ReactNode;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  totalCount?: number;
}

export function DataTable<T>({
  rows,
  columns,
  getRowKey,
  onRowClick,
  rowActions,
  loading,
  error,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your filters or create a new record.',
  emptyActionLabel,
  onEmptyAction,
  hasMore,
  loadingMore,
  onLoadMore,
  totalCount,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const getter = col.sortValue;
    return [...rows].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      if (av < bv) return sortDir === 'asc' ? -1 : 1;
      if (av > bv) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [rows, columns, sortKey, sortDir]);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  if (loading) {
    return <TableSkeleton rows={6} cols={columns.length} />;
  }

  if (error) {
    return <ErrorBanner error={error} onRetry={onRetry} />;
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        actionLabel={emptyActionLabel}
        onAction={onEmptyAction}
      />
    );
  }

  return (
    <div className="card-surface overflow-hidden">
      <div className="overflow-x-auto max-h-[68vh]">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b border-[#E2E8F0]">
            <tr>
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                const alignCls =
                  col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left';
                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={cn(
                      'px-3.5 py-2.5 text-xs font-semibold text-[#64748B] whitespace-nowrap select-none',
                      alignCls,
                      col.widthClass
                    )}
                  >
                    {col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className={cn(
                          'inline-flex items-center gap-1 hover:text-[#0F172A]',
                          col.align === 'right' && 'flex-row-reverse'
                        )}
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="w-3 h-3 text-[#1E5AA8]" />
                          ) : (
                            <ArrowDown className="w-3 h-3 text-[#1E5AA8]" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-50" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
              {rowActions && (
                <th scope="col" className="px-3.5 py-2.5 text-xs font-semibold text-[#64748B] text-right whitespace-nowrap w-20">
                  Actions
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] bg-white">
            {sortedRows.map((row) => (
              <tr
                key={getRowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  'h-[40px] transition-colors hover:bg-[#F1F5F9]',
                  onRowClick && 'cursor-pointer'
                )}
              >
                {columns.map((col) => {
                  const alignCls =
                    col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left';
                  return (
                    <td key={col.key} className={cn('px-3.5 py-2 text-[#0F172A] align-middle', alignCls)}>
                      {col.render(row)}
                    </td>
                  );
                })}
                {rowActions && (
                  <td
                    className="px-3.5 py-2 text-right align-middle"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {rowActions(row)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(hasMore || totalCount !== undefined) && (
        <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-slate-50/70 flex items-center justify-between text-xs text-[#64748B]">
          <span>
            Showing <span className="font-medium text-[#0F172A] tabular-nums">{rows.length}</span>
            {totalCount !== undefined ? (
              <>
                {' '}
                of <span className="font-medium text-[#0F172A] tabular-nums">{totalCount}</span>
              </>
            ) : null}
          </span>
          {hasMore && onLoadMore && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="px-3 py-1.5 text-xs font-medium text-[#1E5AA8] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-60"
            >
              {loadingMore ? 'Loading more...' : 'Load more'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
