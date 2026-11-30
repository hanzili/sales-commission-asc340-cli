# sales-commission-asc340-cli

A zero-dependency, 100% offline Node.js CLI & ESM library (`sales-commission-asc340`) for SaaS RevOps teams, controllers, and payroll administrators automating **Sales Commission Calculations**, **ASC 340-40 Deferred Commission Capitalization & Amortization**, and **Balanced ERP Close Journal Entries** — with **zero CRM deal sheets, rep OTE plans, or payroll files uploaded to any server**:

1. **Exact Integer-Cent Commission Engine (`calculate`):** Computes **Progressive Marginal Bracket Splits** (splitting bracket-crossing deals dollar-for-dollar across quota tiers) vs. **Retroactive Cliff Rate** accelerators (with exact marginal-vs-retroactive spread reporting), **24-month (`1.10x`) / 36-month+ (`1.25x`) Multi-Year Contract Multipliers**, **Overlay vs. Shared SDR/SE Split Credits**, **Recoverable (`1180 Draw Receivable`) and Non-Recoverable (`6150 Commission Expense`) Ramp Draws**, **90-Day Churn Clawbacks** (never emitting negative paychecks), **SPIFFs**, **Discount Guardrails**, and **Cash-Collected Deferrals**. Auto-detects Salesforce & HubSpot CSV/TSV exports.
2. **ASC 340-40 Deferred Commission Capitalization & Amortization (`asc340`):** Separates incremental contract acquisition commissions from immediately expensed items (SPIFFs, non-recoverable draw top-ups, and optional **`<=12m` Practical Expedient under `ASC 340-40-25-4`**), calculates **Employer FICA / Payroll Tax Burden** (e.g., `7.65%`, configurable as capitalized or expensed), and builds straight-line amortization schedules (e.g., 36 months) absorbing rounding remainders in the final month so **`Total Amortization === Capitalized Asset`** and **`Ending Asset === $0.00`**.
3. **Balanced Close ERP Journal Entry Generator (`je`):** Emits ready-to-import month-end / quarter-end close journal entries (**`DR === CR` to exact `$0.00` variance**) covering Commission Accrual, ASC 340-40 Capitalization, Draw Receivable Advances/Recoupment, Payroll & FICA Accruals (`JE-COMM-01`), and Deferred Commission Amortization (`JE-COMM-02`) in **QuickBooks Online (`--erp qbo`)**, **Xero (`--erp xero`)**, or **Oracle NetSuite (`--erp netsuite`)** CSV formats (plus Markdown and JSON).

> **Prefer an interactive 100% browser-local SaaS commission workbench with drag-and-drop Salesforce/HubSpot CSV import, live quota attainment & ASC 340-40 charts, 6-sheet Excel (`.xlsx`) close workbooks, and printable zero-watermark PDF rep payout statements?** Use **[SalesCommSheet (`https://commissions.hanzilla.co`)](https://commissions.hanzilla.co)**.

## Quick Usage

Requires Node.js `>= 18.0.0` (zero runtime dependencies — no `npm install` needed).

```bash
# 1. Calculate Q4 rep commission statements, marginal bracket splits, draws & clawbacks
node bin/cli.mjs calculate samples/deals.csv --plan samples/plan.json
node bin/cli.mjs calculate samples/deals.csv --plan samples/plan.json --accelerator retroactive
node bin/cli.mjs calculate samples/deals.csv --plan samples/plan.json --basis cash_collected --format json
node bin/cli.mjs calculate samples/deals.csv --plan samples/plan.json --format csv --view reps -o out/rep_payouts.csv

# 2. Compute ASC 340-40 capitalization asset, employer FICA burden & 36-month amortization schedule
node bin/cli.mjs asc340 samples/deals.csv --plan samples/plan.json
node bin/cli.mjs asc340 samples/deals.csv --plan samples/plan.json --full-schedule
node bin/cli.mjs asc340 samples/deals.csv --plan samples/plan.json --no-practical-expedient --format csv -o out/asc340.csv

# 3. Generate balanced close ERP journal entries (DR === CR to $0.00)
node bin/cli.mjs je samples/deals.csv --plan samples/plan.json --erp qbo --fail-on-variance
node bin/cli.mjs je samples/deals.csv --plan samples/plan.json --erp xero -o out/xero_je.csv
node bin/cli.mjs je samples/deals.csv --plan samples/plan.json --erp netsuite --format markdown
```

### Verified Terminal Output (`calculate`, `asc340`, & `je`)

```markdown
# Sales Commission Close & Quota Accelerator Report

- **Company:** CloudScale B2B SaaS Inc. | **Period:** 2026 Q4 (Oct–Dec) | **Close Date:** `2026-12-31`
- **Plan Rules:** `Progressive Marginal Brackets` | **Basis:** `Closed-Won Bookings` | **Splits:** `Overlay Credit (AE 100% + SDR Split %)`
- **Bookings & Attainment:** Gross ACV **$745,000.00** | Clawbacks **$45,000.00** | Net Bookings **$700,000.00** | Team Quota **$820,000.00** (**90.9%**)
- **Payroll & GL Tie-Out:** Net Rep Payout (CR 2120) **$95,031.85** | Employer Payroll Tax (CR 2125) **$7,034.67** | Total Cash Outlay **$102,066.52** | JE Variance: **$0.00** (BALANCED)
- **Marginal vs. Retroactive Spread:** **$58,752.90** (saved vs. retroactive cliff)

## Rep Commission Statements

| Rep | Role | Quota | Credited ACV | Attain % | Top Tier | Base + Retro | Multi-Yr + SPIFF | Clawback / Draw | Net Payout (2120) |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Maya Chen | Senior AE | $250,000 | $330,000 | 132.0% | 125%+ Super-Accelerator | $35,375.00 | $8,106.25 | $0.00 | **$43,481.25** |
| Jordan Patel | Ramp AE | $150,000 | $82,000 | 54.7% | 50%–100% Core Quota | $6,700.00 | $224.00 | $3,076.00 | **$10,000.00** |
| Elena Rostova | Enterprise AE | $300,000 | $315,000 | 105.0% | 100%–125% Accelerator | $29,250.00 | $6,032.50 | -$4,500.00 | **$30,782.50** |
| Devon Brooks | SDR | $120,000 | $102,600 | 85.5% | 50%–100% Core Quota | $9,060.00 | $1,708.10 | $0.00 | **$10,768.10** |
| **TOTAL** | **4 Reps** | **$820,000** | **$745,000** | **90.9%** | — | **$80,385.00** | **$16,070.85** | **-$1,424.00** | **$95,031.85** |
```

```markdown
# ASC 340-40 Deferred Sales Commission Capitalization & Amortization Schedule

- **Company:** CloudScale B2B SaaS Inc. | **Period:** 2026 Q4 (Oct–Dec) | **Close Date:** `2026-12-31`
- **Policy:** ASC 340-40 `ENABLED` | **Customer Benefit Period:** `36 months` | **<=12m Practical Expedient (ASC 340-40-25-4):** `ENABLED`
- **Employer Payroll Tax (FICA):** `7.65%` (capitalized with incremental commission)

## Capitalization vs. Immediate Expense Summary

| ASC 340-40 Line Item | Account | Amount |
| --- | --- | ---: |
| Capitalized Incremental Commissions | 1450 | $73,481.85 |
| Capitalized Employer Payroll Tax (FICA) | 1450 | $5,621.40 |
| **Total Capitalized Commission Asset (DR 1450)** | **1450** | **$79,103.25** |
| Practical Expedient Immediate Expense (<=12m) | 6150 | $13,974.00 |
| SPIFFs, Non-Recoverable Draws & Non-Cap Deals | 6150 | $4,500.00 |
| Immediately Expensed Employer Payroll Tax | 6150 | $1,413.27 |
| **Total Immediate Commission Expense (DR 6150)** | **6150** | **$19,887.27** |
| Monthly Amortization Run-Rate | 6155 | $2,197.31 |
| Current Period Amortization (1 mo) | 6155 / 1450 | $2,197.31 |
| **Ending Deferred Commission Asset (Post-Close)** | **1450** | **$76,905.94** |
```

```csv
*JournalNo,*JournalDate,*AccountName,Debits,Credits,Description,Name
JE-COMM-01,2026-12-31,1450 Capitalized Deferred Commissions — ASC 340-40,79103.25,,"Incremental commissions ($73,481.85) + capitalized payroll tax ($5,621.40) amortized over 36m",CloudScale B2B SaaS Inc.
JE-COMM-01,2026-12-31,6150 Commission Expense,19887.27,,"Practical expedient <=12m ($13,974.00), SPIFFs/non-rec draws ($4,500.00) & expensed payroll tax ($1,413.27)",CloudScale B2B SaaS Inc.
JE-COMM-01,2026-12-31,1180 Draw Receivable,3076.00,,Recoverable ramp draw advances / clawback receivables due from reps,CloudScale B2B SaaS Inc.
JE-COMM-01,2026-12-31,2120 Accrued Commissions Payable,,95031.85,Net commission payout accrued for 2026 Q4 (Oct–Dec) payroll run,CloudScale B2B SaaS Inc.
JE-COMM-01,2026-12-31,2125 Accrued Employer Payroll Taxes Payable,,7034.67,Employer FICA/payroll tax accrual (7.65%) on earned commissions,CloudScale B2B SaaS Inc.
JE-COMM-02,2026-12-31,6155 Amortization of Deferred Commissions,2197.31,,Straight-line ASC 340-40 amortization (1/36 months),CloudScale B2B SaaS Inc.
JE-COMM-02,2026-12-31,1450 Capitalized Deferred Commissions — ASC 340-40,,2197.31,Accumulated amortization credit against ASC 340-40 contract asset,CloudScale B2B SaaS Inc.
```

## Programmatic Library API

```js
import fs from 'node:fs';
import {
  formatAsc340Csv,
  formatJournalEntriesCsv,
  fromCents,
  parseDealsCsvOrTsv,
  parsePlanJson,
  runCommissionEngine,
} from './src/index.mjs';

const { config, reps } = parsePlanJson(fs.readFileSync('samples/plan.json', 'utf8'));
const { deals, allReps } = parseDealsCsvOrTsv(
  fs.readFileSync('samples/deals.csv', 'utf8'),
  reps,
);

// 1. Run integer-cent commission, draw, clawback & ASC 340-40 engine
const summary = runCommissionEngine(allReps, deals, config);
console.log(
  fromCents(summary.totalNetRepPayoutCents),      // 95031.85
  fromCents(summary.asc340.totalCapitalizedAssetCents), // 79103.25
  summary.isBalanced,                             // true ($0.00 variance)
);

// 2. Export 36-month ASC 340-40 amortization schedule CSV
const asc340Csv = formatAsc340Csv(summary);

// 3. Export balanced ERP journal entries (qbo | xero | netsuite)
const qboCsv = formatJournalEntriesCsv(summary, 'qbo');
const xeroCsv = formatJournalEntriesCsv(summary, 'xero');
const netsuiteCsv = formatJournalEntriesCsv(summary, 'netsuite');
```

## Important Non-Legal, Non-Payroll-Tax & Non-CPA Disclaimer

`sales-commission-asc340-cli` is an **offline sales commission calculation, ASC 340-40 workpaper modeling, and ERP close-automation utility** — it is **not** a law firm, payroll tax advisor, CPA firm, or formal GAAP/IFRS audit attestation.

- Sales compensation plans — including draw recoverability, clawback enforceability, state wage-and-hour timing rules (e.g., California Labor Code §2751), and payroll tax withholding — require review by qualified employment counsel and payroll professionals.
- ASC 340-40 determinations — including whether commissions are strictly incremental, renewal commission commensurability, customer benefit-period estimation, impairment testing, and practical expedient elections — require documented management judgment and review by a qualified CPA or technical accounting advisor.
- Always reconcile generated payout statements, amortization schedules, and journal entries against executed sales compensation agreements, CRM records, and your general ledger trial balance before running payroll or posting to production books.
- All records in `samples/deals.csv` and `samples/plan.json` are 100% synthetic fictional test data.

## Running Tests

```bash
npm test
# or
node --test
```

## License

MIT — see [LICENSE](LICENSE).
