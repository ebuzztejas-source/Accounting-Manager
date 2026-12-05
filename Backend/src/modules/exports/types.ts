export interface TableColumn {
  key: string;
  label: string;
  type?: 'text' | 'money' | 'date' | 'number' | undefined;
}

export interface TableTotals {
  label: string;
  values: Record<string, string | number>;
}

export interface TableData {
  sheetName: string;
  title: string;
  columns: TableColumn[];
  rows: Array<Record<string, unknown>>;
  totals?: TableTotals | undefined;
}

export interface CompanyProfile {
  name: string;
  legalName: string | null;
  tin: string | null;
  vrn: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  logoKey: string | null;
  letterheadKey: string | null;
  baseCurrency: string;
}
