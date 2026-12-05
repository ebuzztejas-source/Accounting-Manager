import { calculateLineAmounts, mulMoney, subMoney, sumMoney } from '../../lib/money';
import { generateReceiptSvgDataUrl } from '../../lib/receiptPreview';
import type {
  AuditLogEntry,
  Bill,
  CashVoucher,
  Expense,
  ExportJob,
  Invoice,
  JournalEntry,
  LineItem,
  PaymentMade,
  PaymentReceived,
  PayrollLine,
  PayrollRun,
  Quotation,
  ReconciliationSession,
} from '../types';
import { SEED_CONTACTS, SEED_EMPLOYEES, SEED_PROJECTS } from './seedPart1';

function makeLine(
  id: string,
  description: string,
  qty: string,
  unit: string,
  unitPrice: string,
  vatRate = '18'
): LineItem {
  const calc = calculateLineAmounts(qty, unitPrice, vatRate);
  return {
    id,
    description,
    qty,
    unit,
    unitPrice,
    vatRate,
    ...calc,
  };
}

const mlimaClients = SEED_CONTACTS.filter((c) => c.companyId === 'comp-mlima' && c.type === 'client');
const mlimaSuppliers = SEED_CONTACTS.filter((c) => c.companyId === 'comp-mlima' && c.type === 'supplier');
const mlimaProjects = SEED_PROJECTS.filter((p) => p.companyId === 'comp-mlima');

export const SEED_QUOTATIONS: Quotation[] = [
  {
    id: 'qtn-1',
    companyId: 'comp-mlima',
    number: 'QTN-2026-001',
    clientId: mlimaClients[0].id,
    clientName: mlimaClients[0].name,
    projectId: mlimaProjects[1].id,
    projectName: mlimaProjects[1].name,
    siteId: mlimaProjects[1].sites[0].id,
    siteName: mlimaProjects[1].sites[0].name,
    issueDate: '2026-10-02',
    validUntil: '2026-11-01',
    currency: 'TZS',
    status: 'posted',
    convertedInvoiceId: 'inv-1',
    lineItems: [
      makeLine('ql-1', 'Excavation & culvert bed preparation (Class A concrete)', '180', 'm3', '145000.00', '18'),
      makeLine('ql-2', 'Reinforcement steel fixing Y16/Y12 bars', '14', 'ton', '2450000.00', '18'),
    ],
    subtotal: '60400000.00',
    vatTotal: '10872000.00',
    total: '71272000.00',
    notes: 'Includes dewatering pumps during wet trenching.',
    terms: 'Valid 30 days. 30% advance mobilisation upon LPO.',
    attachments: [],
    timeline: [
      { id: 't-1', label: 'Created draft', timestamp: '2026-10-02T09:10:00Z', actor: 'Amina Mwakyusa' },
      { id: 't-2', label: 'Posted & sent to client', timestamp: '2026-10-02T11:30:00Z', actor: 'Amina Mwakyusa' },
      { id: 't-3', label: 'Converted to INV-2026-001', timestamp: '2026-10-10T14:00:00Z', actor: 'Amina Mwakyusa' },
    ],
  },
  {
    id: 'qtn-2',
    companyId: 'comp-mlima',
    number: 'QTN-2026-002',
    clientId: mlimaClients[1].id,
    clientName: mlimaClients[1].name,
    projectId: mlimaProjects[0].id,
    projectName: mlimaProjects[0].name,
    siteId: mlimaProjects[0].sites[1].id,
    siteName: mlimaProjects[0].sites[1].name,
    issueDate: '2026-11-12',
    validUntil: '2026-12-12',
    currency: 'TZS',
    status: 'posted',
    lineItems: [
      makeLine('ql-3', 'Curtain wall aluminium glazing — Floors 4 to 6', '320', 'm2', '285000.00', '18'),
      makeLine('ql-4', 'MEP fire sprinkler riser installation', '1', 'lot', '18500000.00', '18'),
    ],
    subtotal: '109700000.00',
    vatTotal: '19746000.00',
    total: '129446000.00',
    notes: 'Variation order #04 pending NSSF board sign-off.',
    terms: 'Valid 30 days. Prices inclusive of scaffolding.',
    attachments: [],
    timeline: [
      { id: 't-4', label: 'Created draft', timestamp: '2026-11-12T08:45:00Z', actor: 'Grace Kilonzo' },
      { id: 't-5', label: 'Posted', timestamp: '2026-11-12T10:00:00Z', actor: 'Amina Mwakyusa' },
    ],
  },
  {
    id: 'qtn-3',
    companyId: 'comp-mlima',
    number: 'QTN-2026-003',
    clientId: mlimaClients[4].id,
    clientName: mlimaClients[4].name,
    projectId: mlimaProjects[0].id,
    projectName: mlimaProjects[0].name,
    issueDate: '2026-11-28',
    validUntil: '2026-12-28',
    currency: 'TZS',
    status: 'draft',
    lineItems: [
      makeLine('ql-5', 'Asphalt parking apron & kerbstones', '850', 'm2', '48000.00', '18'),
    ],
    subtotal: '40800000.00',
    vatTotal: '7344000.00',
    total: '48144000.00',
    notes: 'Awaiting quarry aggregate quote confirmation.',
    terms: 'Valid 30 days.',
    attachments: [],
    timeline: [{ id: 't-6', label: 'Created draft', timestamp: '2026-11-28T15:20:00Z', actor: 'Juma Bakari' }],
  },
];

// Generate 25 realistic Invoices for Mlima Construction Ltd + 3 for Kilimani Builders Co
const INVOICE_WORK_ITEMS = [
  'Interim Payment Certificate (IPC) — Substructure Concrete Works',
  'Superstructure Column & Slab Pour (Grade C30)',
  'Reinforced Box Culvert Wingwall Construction',
  'Elevated Water Tank Ring Beam & Formwork',
  'External Storm Drainage & Gabion Protection',
  'Electrical First-Fix Conduit & Distribution Boards',
  'Plumbing & Borehole Pump House Commissioning',
  'Blockwork Partitioning & Sand-Cement Plastering',
];

export const SEED_INVOICES: Invoice[] = [
  ...Array.from({ length: 25 }, (_, i) => {
    const idx = i + 1;
    const client = mlimaClients[i % mlimaClients.length];
    const project = mlimaProjects[i % mlimaProjects.length];
    const site = project.sites[i % project.sites.length];
    const monthNum = 4 + Math.floor(i / 3); // Apr to Dec 2026
    const dayNum = Math.min(28, 3 + (i * 3) % 24);
    const issueDate = `2026-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    const dueMonth = monthNum === 12 ? 12 : monthNum + 1;
    const dueDate = `2026-${String(dueMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    const qty = String(15 + (i % 8) * 5);
    const unitPrice = String((450000 + (i % 6) * 185000).toFixed(2));
    const line1 = makeLine(`il-${idx}-1`, INVOICE_WORK_ITEMS[i % INVOICE_WORK_ITEMS.length], qty, 'm3', unitPrice, '18');
    const line2 = makeLine(`il-${idx}-2`, 'Site mobilisation, testing & QA certification', '1', 'lot', String((1200000 + (i % 4) * 450000).toFixed(2)), '18');
    const lineItems = [line1, line2];
    const subtotal = sumMoney(lineItems.map((l) => l.lineSubtotal));
    const vatTotal = sumMoney(lineItems.map((l) => l.vatAmount));
    const total = sumMoney(lineItems.map((l) => l.lineTotal));

    let status: Invoice['status'] = 'paid';
    let paidAmount = total;
    if (idx === 25) {
      status = 'draft';
      paidAmount = '0.00';
    } else if (idx === 24) {
      status = 'void';
      paidAmount = '0.00';
    } else if (idx >= 21) {
      status = 'posted';
      paidAmount = '0.00';
    } else if (idx === 19 || idx === 20) {
      status = 'partially_paid';
      paidAmount = mulMoney(total, '0.45');
    } else if (idx === 16 || idx === 17 || idx === 18) {
      status = 'overdue';
      paidAmount = idx === 17 ? mulMoney(total, '0.25') : '0.00';
    }

    const balanceDue = status === 'void' ? '0.00' : subMoney(total, paidAmount);

    return {
      id: `inv-${idx}`,
      companyId: 'comp-mlima',
      number: `INV-2026-${String(idx).padStart(3, '0')}`,
      clientId: client.id,
      clientName: client.name,
      projectId: project.id,
      projectName: project.name,
      siteId: site.id,
      siteName: site.name,
      issueDate,
      dueDate,
      currency: 'TZS',
      status,
      lineItems,
      subtotal,
      vatTotal,
      total,
      paidAmount,
      balanceDue,
      notes: `Certificate IPC-${String(idx).padStart(2, '0')} verified by site resident engineer.`,
      terms: 'Payment due within 30 days via TISS/EFT to CRDB Corporate Account.',
      attachments: [],
      voidReason: status === 'void' ? 'Superseded by revised quantity measurement' : undefined,
      timeline: [
        { id: `it-${idx}-1`, label: 'Draft created', timestamp: `${issueDate}T09:00:00Z`, actor: 'Amina Mwakyusa' },
        ...(status !== 'draft'
          ? [{ id: `it-${idx}-2`, label: 'Posted to ledger', timestamp: `${issueDate}T14:20:00Z`, actor: 'Amina Mwakyusa' }]
          : []),
        ...(status === 'paid'
          ? [{ id: `it-${idx}-3`, label: 'Paid in full', timestamp: `${dueDate}T11:00:00Z`, actor: 'System' }]
          : []),
      ],
    };
  }),
  // Kilimani Builders Co invoices
  {
    id: 'inv-k1',
    companyId: 'comp-kilimani',
    number: 'KBI-2026-001',
    clientId: 'con-k1',
    clientName: 'Arusha International Conference Centre',
    projectId: 'prj-k1',
    projectName: 'AICC Conference Hall Refurbishment',
    siteId: 'site-k1a',
    siteName: 'Main Auditorium Wing',
    issueDate: '2026-11-05',
    dueDate: '2026-11-19',
    currency: 'TZS',
    status: 'overdue',
    lineItems: [makeLine('ilk-1', 'Acoustic wall panelling & suspended ceiling grid', '140', 'm2', '120000.00', '18')],
    subtotal: '16800000.00',
    vatTotal: '3024000.00',
    total: '19824000.00',
    paidAmount: '5000000.00',
    balanceDue: '14824000.00',
    notes: 'IPC #02 — Auditorium acoustic works.',
    terms: 'Net 14 days.',
    attachments: [],
    timeline: [{ id: 'itk-1', label: 'Posted', timestamp: '2026-11-05T10:00:00Z', actor: 'Kelvin Shao' }],
  },
  {
    id: 'inv-k2',
    companyId: 'comp-kilimani',
    number: 'KBI-2026-002',
    clientId: 'con-k2',
    clientName: 'Kilimanjaro Christian Medical Centre',
    projectId: 'prj-k2',
    projectName: 'KCMC Outpatient Ward Extension',
    siteId: 'site-k2a',
    siteName: 'Triage & Pharmacy Wing',
    issueDate: '2026-11-24',
    dueDate: '2026-12-08',
    currency: 'TZS',
    status: 'posted',
    lineItems: [makeLine('ilk-2', 'Reinforced concrete floor slab & terrazzo finish', '95', 'm2', '110000.00', '18')],
    subtotal: '10450000.00',
    vatTotal: '1881000.00',
    total: '12331000.00',
    paidAmount: '0.00',
    balanceDue: '12331000.00',
    notes: 'Progress certificate #01.',
    terms: 'Net 14 days.',
    attachments: [],
    timeline: [{ id: 'itk-2', label: 'Posted', timestamp: '2026-11-24T12:15:00Z', actor: 'Kelvin Shao' }],
  },
];

// Generate 20 Bills for Mlima Construction Ltd + 2 for Kilimani
const BILL_DESCRIPTIONS = [
  'Portland Cement 42.5N (50kg bags)',
  'Deformed High-Tensile Steel Rebar Y16/Y12',
  'Bulk Automotive Gasoil (Diesel) for Site Generators',
  'Crushed Granite Aggregate 12mm & 20mm',
  'Marine Plywood Formwork & Cypress Timber',
  'Mobile Crane & Excavator Hire (Monthly)',
];

export const SEED_BILLS: Bill[] = [
  ...Array.from({ length: 20 }, (_, i) => {
    const idx = i + 1;
    const supplier = mlimaSuppliers[i % mlimaSuppliers.length];
    const project = mlimaProjects[i % mlimaProjects.length];
    const site = project.sites[i % project.sites.length];
    const monthNum = 5 + Math.floor(i / 3);
    const dayNum = Math.min(28, 2 + (i * 4) % 25);
    const issueDate = `2026-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    const dueMonth = Math.min(12, monthNum + 1);
    const dueDate = `2026-${String(dueMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    const desc = BILL_DESCRIPTIONS[i % BILL_DESCRIPTIONS.length];
    const qty = String(40 + (i % 5) * 25);
    const unitPrice = String((24500 + (i % 4) * 18000).toFixed(2));
    const line = makeLine(`bl-${idx}-1`, desc, qty, i % 6 === 2 ? 'Ltr' : 'Unit', unitPrice, '18');
    const subtotal = line.lineSubtotal;
    const vatTotal = line.vatAmount;
    const total = line.lineTotal;

    let status: Bill['status'] = 'paid';
    let paidAmount = total;
    if (idx === 20) {
      status = 'draft';
      paidAmount = '0.00';
    } else if (idx >= 18) {
      status = 'posted';
      paidAmount = '0.00';
    } else if (idx === 17) {
      status = 'partially_paid';
      paidAmount = mulMoney(total, '0.50');
    } else if (idx === 15 || idx === 16) {
      status = 'overdue';
      paidAmount = '0.00';
    }
    const balanceDue = subMoney(total, paidAmount);
    const supplierBillNo = `EFD-${supplier.name.slice(0, 3).toUpperCase()}-26${String(idx).padStart(3, '0')}`;

    const receiptUrl = generateReceiptSvgDataUrl({
      supplier: supplier.name,
      tin: supplier.tin,
      receiptNo: supplierBillNo,
      date: issueDate,
      description: desc,
      subtotal,
      vat: vatTotal,
      total,
    });

    return {
      id: `bill-${idx}`,
      companyId: 'comp-mlima',
      number: `BILL-2026-${String(idx).padStart(3, '0')}`,
      supplierBillNumber: supplierBillNo,
      supplierId: supplier.id,
      supplierName: supplier.name,
      projectId: project.id,
      projectName: project.name,
      siteId: site.id,
      siteName: site.name,
      issueDate,
      dueDate,
      currency: 'TZS',
      status,
      lineItems: [line],
      subtotal,
      vatTotal,
      total,
      paidAmount,
      balanceDue,
      notes: `Delivered to ${site.name}. GRN signed by site storekeeper.`,
      terms: 'Net 30 days.',
      receiptAttachment: {
        id: `att-b-${idx}`,
        fileName: `${supplierBillNo}.svg`,
        mimeType: 'image/svg+xml',
        sizeBytes: 42800,
        uploadedAt: `${issueDate}T16:00:00Z`,
        previewUrl: receiptUrl,
      },
      attachments: [],
      timeline: [
        { id: `bt-${idx}-1`, label: 'Bill recorded with EFD receipt', timestamp: `${issueDate}T16:00:00Z`, actor: 'Juma Bakari' },
        ...(status !== 'draft' ? [{ id: `bt-${idx}-2`, label: 'Posted', timestamp: `${issueDate}T17:10:00Z`, actor: 'Amina Mwakyusa' }] : []),
      ],
    };
  }),
  {
    id: 'bill-k1',
    companyId: 'comp-kilimani',
    number: 'KBB-2026-001',
    supplierBillNumber: 'SIMBA-INV-8821',
    supplierId: 'con-k3',
    supplierName: 'Tanga Cement PLC (Simba Cement)',
    projectId: 'prj-k1',
    projectName: 'AICC Conference Hall Refurbishment',
    siteId: 'site-k1a',
    siteName: 'Main Auditorium Wing',
    issueDate: '2026-11-10',
    dueDate: '2026-12-10',
    currency: 'TZS',
    status: 'posted',
    lineItems: [makeLine('blk-1', 'Simba Cement 42.5R (320 bags)', '320', 'Bag', '19500.00', '18')],
    subtotal: '6240000.00',
    vatTotal: '1123200.00',
    total: '7363200.00',
    paidAmount: '0.00',
    balanceDue: '7363200.00',
    notes: 'Dispatched to AICC site store.',
    terms: 'Net 30 days.',
    receiptAttachment: {
      id: 'att-bk1',
      fileName: 'SIMBA-INV-8821.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: 38100,
      uploadedAt: '2026-11-10T14:00:00Z',
      previewUrl: generateReceiptSvgDataUrl({
        supplier: 'Tanga Cement PLC (Simba Cement)',
        tin: '100-029-410',
        receiptNo: 'SIMBA-INV-8821',
        date: '2026-11-10',
        description: 'Simba Cement 42.5R (320 bags)',
        subtotal: '6240000.00',
        vat: '1123200.00',
        total: '7363200.00',
      }),
    },
    attachments: [],
    timeline: [{ id: 'btk-1', label: 'Posted', timestamp: '2026-11-10T14:00:00Z', actor: 'Kelvin Shao' }],
  },
];

// 30 Expenses for Mlima Construction Ltd
const EXPENSE_TEMPLATES = [
  { desc: 'Diesel fuel refill for tipper trucks', accId: 'acc-5030', accName: 'Fuel, Diesel & Plant Hire', sup: 'Puma Energy Tanzania Ltd' },
  { desc: 'Site PPE helmets, boots & reflective vests', accId: 'acc-5200', accName: 'Site Office, Safety & Utilities', sup: 'Dar Hardware & Timber Supplies Ltd' },
  { desc: 'Concrete cube compressive strength lab test', accId: 'acc-5200', accName: 'Site Office, Safety & Utilities', sup: 'TANROADS Central Materials Lab' },
  { desc: 'Subcontractor plumbing gang dayworks', accId: 'acc-5020', accName: 'Subcontractor Works', sup: 'Mwanza Plumbing Contractors' },
  { desc: 'Site water bowser & electricity token', accId: 'acc-5200', accName: 'Site Office, Safety & Utilities', sup: 'TANESCO Prepaid' },
  { desc: 'Binding wire, nails & formwork oil', accId: 'acc-5010', accName: 'Cement, Steel & Structural Materials', sup: 'Dar Hardware & Timber Supplies Ltd' },
];

export const SEED_EXPENSES: Expense[] = Array.from({ length: 30 }, (_, i) => {
  const idx = i + 1;
  const tpl = EXPENSE_TEMPLATES[i % EXPENSE_TEMPLATES.length];
  const project = mlimaProjects[i % mlimaProjects.length];
  const site = project.sites[i % project.sites.length];
  const monthNum = 5 + Math.floor(i / 4);
  const dayNum = Math.min(28, 1 + (i * 2) % 27);
  const date = `2026-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
  const subtotal = String((180000 + (i % 7) * 145000).toFixed(2));
  const vatAmount = mulMoney(subtotal, '0.18');
  const total = sumMoney([subtotal, vatAmount]);
  const status: Expense['status'] = idx >= 28 ? 'draft' : idx >= 25 ? 'approved' : 'paid';

  return {
    id: `exp-${idx}`,
    companyId: 'comp-mlima',
    number: `EXP-2026-${String(idx).padStart(3, '0')}`,
    date,
    supplierName: tpl.sup,
    projectId: project.id,
    projectName: project.name,
    siteId: site.id,
    siteName: site.name,
    accountId: tpl.accId,
    accountName: tpl.accName,
    paidFromAccountId: 'bnk-3',
    description: `${tpl.desc} — ${site.name}`,
    subtotal,
    vatAmount,
    total,
    status,
    approvedBy: status !== 'draft' ? 'Amina Mwakyusa' : undefined,
    approvedAt: status !== 'draft' ? `${date}T13:00:00Z` : undefined,
    paidAt: status === 'paid' ? `${date}T16:15:00Z` : undefined,
    receiptAttachment: {
      id: `att-e-${idx}`,
      fileName: `EFD-EXP-${String(idx).padStart(3, '0')}.svg`,
      mimeType: 'image/svg+xml',
      sizeBytes: 34200,
      uploadedAt: `${date}T10:30:00Z`,
      previewUrl: generateReceiptSvgDataUrl({
        supplier: tpl.sup,
        tin: '108-775-430',
        receiptNo: `EFD-E${String(idx).padStart(4, '0')}`,
        date,
        description: tpl.desc,
        subtotal,
        vat: vatAmount,
        total,
      }),
    },
    notes: 'EFD fiscal receipt attached and verified.',
  };
});

// 8 Cash Vouchers
const VOUCHER_PURPOSES = [
  'Casual labour site offloading (12 workers)',
  'Emergency welding electrodes & grinding discs',
  'Municipal council site inspection facilitation fee',
  'Courier & courier dispatch of tender drawings to Dodoma',
  'Site drinking water & first-aid kit replenishment',
  'Diesel jerrycans for concrete vibrator',
  'Generator spark plugs & oil filter replacement',
  'Survey pegs, mason line & marking paint',
];

export const SEED_VOUCHERS: CashVoucher[] = Array.from({ length: 8 }, (_, i) => {
  const idx = i + 1;
  const project = mlimaProjects[i % mlimaProjects.length];
  const site = project.sites[i % project.sites.length];
  const date = `2026-${String(10 + Math.floor(i / 4)).padStart(2, '0')}-${String(4 + i * 3).padStart(2, '0')}`;
  const amount = String((85000 + i * 45000).toFixed(2));
  const status: CashVoucher['status'] = idx >= 7 ? 'draft' : idx >= 5 ? 'approved' : 'paid';

  return {
    id: `cv-${idx}`,
    companyId: 'comp-mlima',
    number: `CV-2026-${String(idx).padStart(3, '0')}`,
    date,
    payeeName: i % 2 === 0 ? 'Peter Lyimo (Site Foreman)' : 'Juma Bakari (Stores)',
    projectId: project.id,
    projectName: project.name,
    siteId: site.id,
    siteName: site.name,
    accountId: 'acc-5200',
    accountName: 'Site Office, Safety & Utilities',
    purpose: VOUCHER_PURPOSES[i],
    amount,
    status,
    preparedBy: 'Juma Bakari',
    approvedBy: status !== 'draft' ? 'Amina Mwakyusa' : undefined,
    approvedAt: status !== 'draft' ? `${date}T11:15:00Z` : undefined,
    paidAt: status === 'paid' ? `${date}T15:00:00Z` : undefined,
    receiptAttachment:
      idx <= 5
        ? {
            id: `att-cv-${idx}`,
            fileName: `CV-RCPT-${idx}.svg`,
            mimeType: 'image/svg+xml',
            sizeBytes: 29400,
            uploadedAt: `${date}T15:05:00Z`,
            previewUrl: generateReceiptSvgDataUrl({
              supplier: 'Petty Cash Imprest Receipt',
              tin: '104-892-311',
              receiptNo: `CV-2026-${String(idx).padStart(3, '0')}`,
              date,
              description: VOUCHER_PURPOSES[i],
              subtotal: amount,
              vat: '0.00',
              total: amount,
            }),
          }
        : null,
    notes: 'Disbursed from site petty cash box.',
  };
});

export const SEED_PAYMENTS_RECEIVED: PaymentReceived[] = [
  {
    id: 'pr-1',
    companyId: 'comp-mlima',
    number: 'PAY-2026-001',
    clientId: mlimaClients[0].id,
    clientName: mlimaClients[0].name,
    date: '2026-11-18',
    bankAccountId: 'bnk-1',
    bankAccountName: 'CRDB Corporate TZS',
    method: 'bank_transfer',
    reference: 'TISS-BOT-994821',
    amount: '15000000.00',
    unallocatedAmount: '0.00',
    allocations: [
      {
        documentId: 'inv-19',
        documentNumber: 'INV-2026-019',
        documentDate: '2026-10-08',
        totalAmount: '32000000.00',
        balanceBefore: '32000000.00',
        allocatedAmount: '15000000.00',
      },
    ],
    notes: 'Partial settlement of IPC #19',
  },
  {
    id: 'pr-2',
    companyId: 'comp-mlima',
    number: 'PAY-2026-002',
    clientId: mlimaClients[1].id,
    clientName: mlimaClients[1].name,
    date: '2026-11-26',
    bankAccountId: 'bnk-2',
    bankAccountName: 'NMB Project Escrow',
    method: 'bank_transfer',
    reference: 'NMB-EFT-442910',
    amount: '24500000.00',
    unallocatedAmount: '0.00',
    allocations: [
      {
        documentId: 'inv-14',
        documentNumber: 'INV-2026-014',
        documentDate: '2026-09-12',
        totalAmount: '24500000.00',
        balanceBefore: '24500000.00',
        allocatedAmount: '24500000.00',
      },
    ],
    notes: 'Full payment received via NMB escrow.',
  },
];

export const SEED_PAYMENTS_MADE: PaymentMade[] = [
  {
    id: 'pm-1',
    companyId: 'comp-mlima',
    number: 'PM-2026-001',
    supplierId: mlimaSuppliers[0].id,
    supplierName: mlimaSuppliers[0].name,
    date: '2026-11-20',
    bankAccountId: 'bnk-1',
    bankAccountName: 'CRDB Corporate TZS',
    method: 'bank_transfer',
    reference: 'CRDB-EFT-77120',
    amount: '8500000.00',
    unallocatedAmount: '0.00',
    allocations: [
      {
        documentId: 'bill-12',
        documentNumber: 'BILL-2026-012',
        documentDate: '2026-09-25',
        totalAmount: '8500000.00',
        balanceBefore: '8500000.00',
        allocatedAmount: '8500000.00',
      },
    ],
    notes: 'Bulk cement batch #12 settlement.',
  },
];

export const SEED_JOURNALS: JournalEntry[] = [
  {
    id: 'jrn-1',
    companyId: 'comp-mlima',
    number: 'JRN-2026-001',
    date: '2026-11-30',
    reference: 'DEPR-NOV-26',
    memo: 'Monthly depreciation & retention accrual adjustment',
    status: 'posted',
    lines: [
      { id: 'jl-1', accountId: 'acc-5200', accountCode: '5200', accountName: 'Site Office, Safety & Utilities', description: 'Plant & machinery monthly depreciation', projectId: 'prj-1', projectName: 'Dodoma Office Block', debit: '3850000.00', credit: '0.00' },
      { id: 'jl-2', accountId: 'acc-1500', accountCode: '1500', accountName: 'Plant, Machinery & Vehicles', description: 'Accumulated depreciation — November 2026', projectId: 'prj-1', projectName: 'Dodoma Office Block', debit: '0.00', credit: '3850000.00' },
    ],
    totalDebit: '3850000.00',
    totalCredit: '3850000.00',
    createdBy: 'Amina Mwakyusa',
    createdAt: '2026-11-30T17:30:00Z',
  },
  {
    id: 'jrn-2',
    companyId: 'comp-mlima',
    number: 'JRN-2026-002',
    date: '2026-12-02',
    reference: 'RET-DOD-04',
    memo: '5% Defect liability retention reclassification — Dodoma Office Block',
    status: 'draft',
    lines: [
      { id: 'jl-3', accountId: 'acc-1200', accountCode: '1200', accountName: 'Retention Receivable', description: '5% retention on IPC #21', projectId: 'prj-1', projectName: 'Dodoma Office Block', debit: '2150000.00', credit: '0.00' },
      { id: 'jl-4', accountId: 'acc-1100', accountCode: '1100', accountName: 'Accounts Receivable (Trade Debtors)', description: 'Transfer from trade debtors', projectId: 'prj-1', projectName: 'Dodoma Office Block', debit: '0.00', credit: '2150000.00' },
    ],
    totalDebit: '2150000.00',
    totalCredit: '2150000.00',
    createdBy: 'baraka.ngowi',
    createdAt: '2026-12-02T10:15:00Z',
  },
];

export const SEED_RECONCILIATIONS: ReconciliationSession[] = [
  {
    id: 'rec-1',
    companyId: 'comp-mlima',
    bankAccountId: 'bnk-1',
    bankAccountName: 'CRDB Corporate TZS',
    statementDate: '2026-11-30',
    statementEndingBalance: '69850000.00',
    openingClearedBalance: '56200000.00',
    status: 'in_progress',
    statementLines: [
      { id: 'sl-1', bankAccountId: 'bnk-1', date: '2026-11-08', description: 'TISS CR NSSF REAL ESTATE IPC-18', reference: 'NSSF-88412', amount: '18500000.00', cleared: true, matchedLedgerTxId: 'lt-1', confidence: 98 },
      { id: 'sl-2', bankAccountId: 'bnk-1', date: '2026-11-12', description: 'EFT DR TWIGA CEMENT PLC', reference: 'TWG-44901', amount: '-7200000.00', cleared: true, matchedLedgerTxId: 'lt-2', confidence: 96 },
      { id: 'sl-3', bankAccountId: 'bnk-1', date: '2026-11-18', description: 'TISS CR TANROADS DODOMA', reference: 'TISS-BOT-994821', amount: '15000000.00', cleared: false, confidence: 95 },
      { id: 'sl-4', bankAccountId: 'bnk-1', date: '2026-11-22', description: 'EFT DR KAMAL STEEL MILLS', reference: 'KML-19204', amount: '-9800000.00', cleared: false, confidence: 91 },
      { id: 'sl-5', bankAccountId: 'bnk-1', date: '2026-11-28', description: 'CRDB MONTHLY ACCOUNT MAINT & TISS FEE', reference: 'CHG-NOV26', amount: '-85000.00', cleared: false },
      { id: 'sl-6', bankAccountId: 'bnk-1', date: '2026-11-29', description: 'RTGS CR KIBO COMMERCIAL HOLDINGS', reference: 'KIBO-2026-11', amount: '235000.00', cleared: false },
      { id: 'sl-7', bankAccountId: 'bnk-1', date: '2026-11-30', description: 'EFT DR PUMA ENERGY FUEL', reference: 'PMA-8831', amount: '-3000000.00', cleared: false, confidence: 88 },
    ],
    ledgerTransactions: [
      { id: 'lt-1', bankAccountId: 'bnk-1', date: '2026-11-08', description: 'Payment Received: NSSF Real Estate (INV-2026-018)', reference: 'NSSF-88412', amount: '18500000.00', cleared: true, matchedStatementLineId: 'sl-1' },
      { id: 'lt-2', bankAccountId: 'bnk-1', date: '2026-11-12', description: 'Payment Made: Twiga Cement PLC (BILL-2026-011)', reference: 'TWG-44901', amount: '-7200000.00', cleared: true, matchedStatementLineId: 'sl-2' },
      { id: 'lt-3', bankAccountId: 'bnk-1', date: '2026-11-18', description: 'Payment Received: TANROADS Dodoma (PAY-2026-001)', reference: 'TISS-BOT-994821', amount: '15000000.00', cleared: false },
      { id: 'lt-4', bankAccountId: 'bnk-1', date: '2026-11-22', description: 'Payment Made: Kamal Steel Mills (BILL-2026-014)', reference: 'KML-19204', amount: '-9800000.00', cleared: false },
      { id: 'lt-5', bankAccountId: 'bnk-1', date: '2026-11-29', description: 'Receipt: Kibo Commercial (Retention release)', reference: 'KIBO-2026-11', amount: '235000.00', cleared: false },
      { id: 'lt-6', bankAccountId: 'bnk-1', date: '2026-11-30', description: 'Payment Made: Puma Energy Tanzania', reference: 'PMA-8831', amount: '-3000000.00', cleared: false },
    ],
  },
  {
    id: 'rec-0',
    companyId: 'comp-mlima',
    bankAccountId: 'bnk-2',
    bankAccountName: 'NMB Project Escrow',
    statementDate: '2026-11-30',
    statementEndingBalance: '42100000.00',
    openingClearedBalance: '42100000.00',
    status: 'completed',
    completedAt: '2026-12-01T14:20:00Z',
    completedBy: 'Amina Mwakyusa',
    statementLines: [],
    ledgerTransactions: [],
  },
];

// Tanzania PAYE progressive bands (monthly TZS)
export function calculateTanzaniaPaye(taxableIncomeStr: string): string {
  const taxable = Number(taxableIncomeStr);
  if (taxable <= 270000) return '0.00';
  let tax = 0;
  if (taxable <= 520000) {
    tax = (taxable - 270000) * 0.08;
  } else if (taxable <= 760000) {
    tax = 20000 + (taxable - 520000) * 0.2;
  } else if (taxable <= 1000000) {
    tax = 68000 + (taxable - 760000) * 0.25;
  } else {
    tax = 128000 + (taxable - 1000000) * 0.3;
  }
  return tax.toFixed(2);
}

const mlimaEmployees = SEED_EMPLOYEES.filter((e) => e.companyId === 'comp-mlima');

export function buildPayrollLine(
  emp: (typeof SEED_EMPLOYEES)[number],
  overtime = '0.00',
  otherDeductions = '0.00',
  advanceRecovery = '0.00'
): PayrollLine {
  const allowances = sumMoney([emp.housingAllowance, emp.transportAllowance]);
  const grossPay = sumMoney([emp.basicSalary, allowances, overtime]);
  const nssfEmployee = mulMoney(grossPay, '0.10');
  const nssfEmployer = mulMoney(grossPay, '0.10');
  const taxable = subMoney(grossPay, nssfEmployee);
  const paye = calculateTanzaniaPaye(taxable);
  const sdl = mulMoney(grossPay, '0.035');
  const wcf = mulMoney(grossPay, '0.005');
  const totalDeductions = sumMoney([nssfEmployee, paye, advanceRecovery, otherDeductions]);
  const netPay = subMoney(grossPay, totalDeductions);

  return {
    id: `pl-${emp.id}`,
    employeeId: emp.id,
    employeeNo: emp.employeeNo,
    employeeName: emp.fullName,
    roleTitle: emp.roleTitle,
    basicSalary: emp.basicSalary,
    allowances,
    overtime,
    grossPay,
    nssfEmployee,
    nssfEmployer,
    paye,
    sdl,
    wcf,
    advanceRecovery,
    otherDeductions,
    netPay,
  };
}

const initialPayrollLines: PayrollLine[] = mlimaEmployees.map((emp) => {
  const adv = emp.id === 'emp-4' ? '300000.00' : emp.id === 'emp-6' ? '150000.00' : '0.00';
  const ot = emp.id === 'emp-4' ? '180000.00' : '0.00';
  return buildPayrollLine(emp, ot, '0.00', adv);
});

export const SEED_PAYROLL_RUNS: PayrollRun[] = [
  {
    id: 'payrun-1',
    companyId: 'comp-mlima',
    number: 'PR-2026-11',
    periodLabel: 'November 2026',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    payDate: '2026-11-28',
    status: 'approved',
    approvedBy: 'Amina Mwakyusa',
    approvedAt: '2026-11-27T16:00:00Z',
    lines: initialPayrollLines,
    totalGross: sumMoney(initialPayrollLines.map((l) => l.grossPay)),
    totalNssfEmployee: sumMoney(initialPayrollLines.map((l) => l.nssfEmployee)),
    totalPaye: sumMoney(initialPayrollLines.map((l) => l.paye)),
    totalAdvanceRecovery: sumMoney(initialPayrollLines.map((l) => l.advanceRecovery)),
    totalNet: sumMoney(initialPayrollLines.map((l) => l.netPay)),
    totalSdl: sumMoney(initialPayrollLines.map((l) => l.sdl)),
    totalWcf: sumMoney(initialPayrollLines.map((l) => l.wcf)),
  },
];

export const SEED_EXPORTS: ExportJob[] = [
  { id: 'expj-1', companyId: 'comp-mlima', title: 'VAT Return Schedule — Nov 2026', format: 'xlsx', reportType: 'vat', createdAt: '2026-12-04T07:45:00Z', createdBy: 'Amina Mwakyusa', status: 'done', progress: 100, fileSize: '284 KB' },
  { id: 'expj-2', companyId: 'comp-mlima', title: 'Profit & Loss by Project (FY 2026)', format: 'pdf', reportType: 'pnl', createdAt: '2026-12-03T16:12:00Z', createdBy: 'baraka.ngowi', status: 'done', progress: 100, fileSize: '412 KB' },
  { id: 'expj-3', companyId: 'comp-mlima', title: 'TRA Statutory NSSF & PAYE Batch', format: 'csv', reportType: 'statutory', createdAt: '2026-12-04T08:10:00Z', createdBy: 'Rehema Salim', status: 'running', progress: 65 },
  { id: 'expj-4', companyId: 'comp-mlima', title: 'Full General Ledger Audit Dump', format: 'xlsx', reportType: 'ledger', createdAt: '2026-12-01T10:00:00Z', createdBy: 'Amina Mwakyusa', status: 'failed', progress: 40, errorMessage: 'Export worker timed out on attachment packaging. Retry available.' },
];

export const SEED_AUDIT_LOGS: AuditLogEntry[] = [
  {
    id: 'aud-1',
    companyId: 'comp-mlima',
    timestamp: '2026-12-04T08:30:00Z',
    userId: 'usr-1',
    userName: 'Amina Mwakyusa',
    recordType: 'Invoice',
    recordId: 'inv-23',
    recordLabel: 'INV-2026-023',
    action: 'post',
    summary: 'Posted invoice INV-2026-023 for Dodoma Office Block',
    changes: [
      { field: 'status', before: 'draft', after: 'posted' },
      { field: 'postedAt', before: '—', after: '04 Dec 2026, 08:30' },
    ],
  },
  {
    id: 'aud-2',
    companyId: 'comp-mlima',
    timestamp: '2026-12-03T16:45:00Z',
    userId: 'usr-3',
    userName: 'Juma Bakari',
    recordType: 'Bill',
    recordId: 'bill-19',
    recordLabel: 'BILL-2026-019',
    action: 'create',
    summary: 'Recorded supplier bill BILL-2026-019 with EFD receipt',
    changes: [
      { field: 'supplierBillNumber', before: '—', after: 'EFD-TWI-26019' },
      { field: 'total', before: '0.00', after: '10,325,000.00' },
    ],
  },
  {
    id: 'aud-3',
    companyId: 'comp-mlima',
    timestamp: '2026-12-02T14:10:00Z',
    userId: 'usr-1',
    userName: 'Amina Mwakyusa',
    recordType: 'CashVoucher',
    recordId: 'cv-5',
    recordLabel: 'CV-2026-005',
    action: 'approve',
    summary: 'Approved petty cash voucher CV-2026-005',
    changes: [
      { field: 'status', before: 'draft', after: 'approved' },
      { field: 'approvedBy', before: '—', after: 'Amina Mwakyusa' },
    ],
  },
  {
    id: 'aud-4',
    companyId: 'comp-mlima',
    timestamp: '2026-12-01T14:20:00Z',
    userId: 'usr-1',
    userName: 'Amina Mwakyusa',
    recordType: 'Reconciliation',
    recordId: 'rec-0',
    recordLabel: 'NMB Project Escrow (Nov 2026)',
    action: 'reconcile',
    summary: 'Completed November 2026 bank reconciliation with 0.00 difference',
    changes: [
      { field: 'status', before: 'in_progress', after: 'completed' },
      { field: 'difference', before: '450,000.00', after: '0.00' },
    ],
  },
  {
    id: 'aud-5',
    companyId: 'comp-mlima',
    timestamp: '2026-11-27T16:00:00Z',
    userId: 'usr-1',
    userName: 'Amina Mwakyusa',
    recordType: 'PayrollRun',
    recordId: 'payrun-1',
    recordLabel: 'PR-2026-11 (November 2026)',
    action: 'approve',
    summary: 'Approved November 2026 payroll run for 6 employees',
    changes: [
      { field: 'status', before: 'draft', after: 'approved' },
      { field: 'totalNet', before: '—', after: '11,842,500.00' },
    ],
  },
];
