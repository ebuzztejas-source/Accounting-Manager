# Payroll Statutory Rates

All payroll calculations read rates from the `statutory_rates` table. **Nothing is
hard-coded in the application.** The rows seeded by `db/migrations/001_schema.sql`
are **illustrative only** and must be verified and updated before running real
payroll.

## Table shape

```sql
statutory_rates (
  company_id     uuid,          -- NULL = default for all companies
  code           text,          -- 'PAYE' | 'NSSF' | 'SDL' | 'WCF'
  effective_from date,
  config         jsonb
)
```

One row per `(company, code, effective_from)` — enforced by a unique index.

## Config formats

**PAYE** — cumulative band table. For taxable income `T`, the applicable band is
the highest band whose `over` is **strictly less than** `T`:

```
PAYE = base + rate * (T - over)
```

```json
{"bands":[
  {"over":0,      "rate":0,    "base":0},
  {"over":270000, "rate":0.08, "base":0},
  {"over":520000, "rate":0.20, "base":20000},
  {"over":760000, "rate":0.25, "base":68000},
  {"over":1000000,"rate":0.30, "base":128000}
]}
```

`base` is the tax accumulated up to `over` (i.e. `base = previous band's base +
previous rate * (over - previous over)`). Keep bands sorted by `over`.

**NSSF**

```json
{"employee_rate": 0.10, "employer_rate": 0.10}
```

Rates are applied to gross pay. NSSF payable = employee + employer portions.

**SDL** (Skills and Development Levy — employer cost)

```json
{"rate": 0.035}
```

**WCF** (Workers Compensation Fund — employer cost)

```json
{"rate": 0.005}
```

## How rates are selected

For a payroll run with `pay_date = D`, the engine picks, per code, the row with
the **latest `effective_from <= D`**, preferring a company-specific row over the
`NULL` (default) row. This means:

- Historical runs are never recalculated when rates change.
- A new rate only affects runs whose pay date is on/after `effective_from`.
- To change rates, **insert a new row** with a later `effective_from`; do not
  update existing rows (past payroll must stay reproducible).

## Updating rates

1. Verify the current figures with the authorities:
   - **PAYE** — Tanzania Revenue Authority (TRA), monthly bands.
   - **NSSF** — National Social Security Fund, contribution rates and ceiling.
   - **SDL** — TRA / skills levy rules (4% of gross, employer).
   - **WCF** — Workers Compensation Fund, sector rate.
2. Insert a new row per code, e.g.:

```sql
INSERT INTO statutory_rates (company_id, code, effective_from, config)
VALUES (NULL, 'PAYE', '2025-07-01', '{"bands":[ ... ]}');
```

3. The backend logs a startup warning when the newest PAYE rate is older than
   18 months (`src/modules/payroll/rates-check.ts`).

## Calculation reference

```
gross            = basic + allowances + overtime
NSSF employee    = employee_rate * gross
NSSF employer    = employer_rate * gross
taxable income   = gross - NSSF employee
PAYE             = band.base + band.rate * (taxable - band.over)
SDL              = sdl.rate * gross          (employer cost)
WCF              = wcf.rate * gross          (employer cost)
advance recovery = min(monthly_recovery, outstanding) per open advance (FIFO)
net pay          = gross - NSSF employee - PAYE - other deductions - advance recovery
```

All amounts are `numeric(18,2)` computed with `Decimal` ROUND_HALF_UP.
