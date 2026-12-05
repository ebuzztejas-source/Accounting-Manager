export function generateReceiptSvgDataUrl(params: {
  supplier: string;
  tin: string;
  receiptNo: string;
  date: string;
  description: string;
  subtotal: string;
  vat: string;
  total: string;
}): string {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="560" viewBox="0 0 420 560">
  <rect width="420" height="560" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
  <rect x="0" y="0" width="420" height="12" fill="#0F2A43"/>
  <text x="210" y="48" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="700" fill="#0F172A" text-anchor="middle">${escape(params.supplier)}</text>
  <text x="210" y="68" font-family="Inter, Arial, sans-serif" font-size="11" fill="#64748B" text-anchor="middle">TRA EFD TAX INVOICE / RECEIPT</text>
  <text x="210" y="86" font-family="monospace" font-size="11" fill="#334155" text-anchor="middle">TIN: ${escape(params.tin)} | VRN: 40-029184-J</text>
  <line x1="28" y1="104" x2="392" y2="104" stroke="#CBD5E1" stroke-dasharray="4 4"/>
  <text x="28" y="128" font-family="Inter, Arial, sans-serif" font-size="11" fill="#64748B">Receipt No:</text>
  <text x="392" y="128" font-family="monospace" font-size="11" font-weight="600" fill="#0F172A" text-anchor="end">${escape(params.receiptNo)}</text>
  <text x="28" y="148" font-family="Inter, Arial, sans-serif" font-size="11" fill="#64748B">Date:</text>
  <text x="392" y="148" font-family="monospace" font-size="11" fill="#0F172A" text-anchor="end">${escape(params.date)}</text>
  <line x1="28" y1="166" x2="392" y2="166" stroke="#CBD5E1" stroke-dasharray="4 4"/>
  <text x="28" y="190" font-family="Inter, Arial, sans-serif" font-size="11" font-weight="600" fill="#0F172A">DESCRIPTION</text>
  <text x="392" y="190" font-family="Inter, Arial, sans-serif" font-size="11" font-weight="600" fill="#0F172A" text-anchor="end">AMOUNT (TZS)</text>
  <text x="28" y="218" font-family="Inter, Arial, sans-serif" font-size="12" fill="#0F172A">${escape(params.description.slice(0, 34))}</text>
  <text x="392" y="218" font-family="monospace" font-size="12" fill="#0F172A" text-anchor="end">${escape(params.subtotal)}</text>
  <line x1="28" y1="260" x2="392" y2="260" stroke="#E2E8F0"/>
  <text x="28" y="286" font-family="Inter, Arial, sans-serif" font-size="11" fill="#64748B">Subtotal (Excl. VAT)</text>
  <text x="392" y="286" font-family="monospace" font-size="11" fill="#0F172A" text-anchor="end">${escape(params.subtotal)}</text>
  <text x="28" y="308" font-family="Inter, Arial, sans-serif" font-size="11" fill="#64748B">VAT (18%)</text>
  <text x="392" y="308" font-family="monospace" font-size="11" fill="#0F172A" text-anchor="end">${escape(params.vat)}</text>
  <line x1="28" y1="324" x2="392" y2="324" stroke="#0F172A" stroke-width="1.5"/>
  <text x="28" y="350" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" fill="#0F172A">TOTAL PAID</text>
  <text x="392" y="350" font-family="monospace" font-size="14" font-weight="700" fill="#1E5AA8" text-anchor="end">TSh ${escape(params.total)}</text>
  <rect x="160" y="388" width="100" height="100" fill="#F8FAFC" stroke="#CBD5E1"/>
  <rect x="172" y="400" width="24" height="24" fill="#0F172A"/>
  <rect x="224" y="400" width="24" height="24" fill="#0F172A"/>
  <rect x="172" y="452" width="24" height="24" fill="#0F172A"/>
  <rect x="202" y="424" width="16" height="16" fill="#0F172A"/>
  <rect x="226" y="438" width="18" height="18" fill="#0F172A"/>
  <rect x="198" y="456" width="20" height="14" fill="#0F172A"/>
  <text x="210" y="514" font-family="monospace" font-size="10" fill="#64748B" text-anchor="middle">EFD VERIFIED · Z-REPORT #0492</text>
  <text x="210" y="534" font-family="Inter, Arial, sans-serif" font-size="10" fill="#94A3B8" text-anchor="middle">Tanzania Revenue Authority Fiscal Receipt</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
