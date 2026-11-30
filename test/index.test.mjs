import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DEFAULT_PLAN_CONFIG,
  DEFAULT_TIERS,
  applyRateCents,
  buildAsc340Schedule,
  computeMarginalBrackets,
  formatAsc340Csv,
  formatJournalEntriesCsv,
  parseDealsCsvOrTsv,
  parsePlanJson,
  runCommissionEngine,
  toCents,
} from '../src/index.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const CLI_PATH = path.join(REPO_ROOT, 'bin', 'cli.mjs');
const SAMPLE_DEALS_PATH = path.join(REPO_ROOT, 'samples', 'deals.csv');
const SAMPLE_PLAN_PATH = path.join(REPO_ROOT, 'samples', 'plan.json');

function loadSampleDataset() {
  const planRaw = fs.readFileSync(SAMPLE_PLAN_PATH, 'utf8');
  const dealsRaw = fs.readFileSync(SAMPLE_DEALS_PATH, 'utf8');
  const { config, reps } = parsePlanJson(planRaw);
  const parsed = parseDealsCsvOrTsv(dealsRaw, reps);
  return { config, reps: parsed.allReps, deals: parsed.deals };
}

function runCliProc(args) {
  return execFileSync(process.execPath, [CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('sales-commission-asc340-cli — Integer-Cent Engine, ASC 340-40 & ERP JE Suite', () => {
  it('1. Splits a single deal crossing 100% quota boundary dollar-for-dollar (92% -> 114%)', () => {
    const slices = computeMarginalBrackets(
      toCents(184000),
      toCents(44000),
      toCents(200000),
      DEFAULT_TIERS,
    );
    assert.equal(slices.length, 2);
    assert.equal(slices[0].sliceCreditCents, toCents(16000));
    assert.equal(slices[0].ratePct, 10);
    assert.equal(slices[0].commissionCents, toCents(1600));
    assert.equal(slices[1].sliceCreditCents, toCents(28000));
    assert.equal(slices[1].ratePct, 15);
    assert.equal(slices[1].commissionCents, toCents(4200));
    assert.equal(
      slices.reduce((s, x) => s + x.commissionCents, 0),
      toCents(5800),
    );
  });

  it('2. Splits a single massive deal crossing ALL 4 tiers (0% -> 140% attainment)', () => {
    const slices = computeMarginalBrackets(
      0,
      toCents(140000),
      toCents(100000),
      DEFAULT_TIERS,
    );
    assert.equal(slices.length, 4);
    assert.equal(
      slices.reduce((s, x) => s + x.sliceCreditCents, 0),
      toCents(140000),
    );
    assert.equal(
      slices.reduce((s, x) => s + x.commissionCents, 0),
      toCents(15750),
    );
  });

  it('3. Preserves exact integer-cent precision on fractional rates (7.65% FICA & 0.85% bps)', () => {
    assert.equal(applyRateCents(toCents(10000), 7.65), toCents(765));
    assert.equal(applyRateCents(toCents(333.33), 7.65), 2550);
    assert.equal(applyRateCents(toCents(500000), 0.85), toCents(4250));
  });

  it('4. Retroactive Cliff mode applies final tier rate to all deals & computes exact delta vs. Marginal', () => {
    const rep = {
      id: 'r1',
      name: 'Alex',
      role: 'AE',
      quotaDollars: 100000,
      baseSalaryDollars: 100000,
      variableOteDollars: 100000,
      drawType: 'none',
      drawAmountDollars: 0,
      priorDrawBalanceDollars: 0,
    };
    const deals = [
      {
        id: 'D1',
        closeDate: '2026-10-10',
        accountName: 'Acme',
        aeRepId: 'r1',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 110000,
        multiYearTermMonths: 12,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const marginal = runCommissionEngine([rep], deals, {
      ...DEFAULT_PLAN_CONFIG,
      acceleratorMode: 'marginal',
    });
    const retro = runCommissionEngine([rep], deals, {
      ...DEFAULT_PLAN_CONFIG,
      acceleratorMode: 'retroactive',
    });
    assert.equal(marginal.totalNetRepPayoutCents, toCents(10500));
    assert.equal(retro.totalNetRepPayoutCents, toCents(16500));
    assert.equal(retro.totalRetroactiveTrueUpCents, toCents(6000));
    assert.equal(marginal.marginalVsRetroactiveDeltaCents, toCents(6000));
    assert.equal(retro.isBalanced, true);
  });

  it('5. Multi-year multipliers apply 1.10x (24m) and 1.25x (36m+) without inflating quota attainment', () => {
    const rep = {
      id: 'r1',
      name: 'Sam',
      role: 'Enterprise AE',
      quotaDollars: 200000,
      baseSalaryDollars: 120000,
      variableOteDollars: 120000,
      drawType: 'none',
      drawAmountDollars: 0,
      priorDrawBalanceDollars: 0,
    };
    const deals = [
      {
        id: 'D24',
        closeDate: '2026-10-05',
        accountName: 'TwoYear Co',
        aeRepId: 'r1',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 50000,
        multiYearTermMonths: 24,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
      {
        id: 'D36',
        closeDate: '2026-11-05',
        accountName: 'ThreeYear Co',
        aeRepId: 'r1',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 50000,
        multiYearTermMonths: 36,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const res = runCommissionEngine([rep], deals, DEFAULT_PLAN_CONFIG);
    assert.ok(Math.abs(res.repStatements[0].attainmentPct - 50.0) < 1e-6);
    assert.equal(res.totalBaseCommissionsCents, toCents(8000));
    assert.equal(res.totalMultiYearUpliftCents, toCents(1400));
    assert.equal(res.totalNetRepPayoutCents, toCents(9400));
    assert.equal(res.isBalanced, true);
  });

  it('6. Recoverable Draw books deficit to Account 1180 Draw Receivable and guarantees draw floor', () => {
    const rep = {
      id: 'r-ramp',
      name: 'Ramp AE',
      role: 'Ramp AE',
      quotaDollars: 100000,
      baseSalaryDollars: 80000,
      variableOteDollars: 80000,
      drawType: 'recoverable',
      drawAmountDollars: 5000,
      priorDrawBalanceDollars: 1000,
    };
    const deals = [
      {
        id: 'D1',
        closeDate: '2026-11-01',
        accountName: 'Beta',
        aeRepId: 'r-ramp',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 40000,
        multiYearTermMonths: 24,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const res = runCommissionEngine([rep], deals, DEFAULT_PLAN_CONFIG);
    const st = res.repStatements[0];
    assert.equal(st.grossEarnedBeforeDrawCents, toCents(3520));
    assert.equal(st.newDrawAdvanceCents, toCents(1480));
    assert.equal(st.endingDrawBalanceCents, toCents(2480));
    assert.equal(st.netCashPayoutCents, toCents(5000));
    assert.equal(res.isBalanced, true);
    const drawJe = res.journalEntries.find((j) => j.accountNumber === '1180');
    assert.equal(drawJe?.debitCents, toCents(1480));
  });

  it('7. Recoverable Draw recoups prior balance from excess earnings above floor (CR 1180)', () => {
    const rep = {
      id: 'r-recoup',
      name: 'Recoup AE',
      role: 'AE',
      quotaDollars: 100000,
      baseSalaryDollars: 90000,
      variableOteDollars: 90000,
      drawType: 'recoverable',
      drawAmountDollars: 4000,
      priorDrawBalanceDollars: 2000,
    };
    const deals = [
      {
        id: 'D1',
        closeDate: '2026-11-15',
        accountName: 'Mega',
        aeRepId: 'r-recoup',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 100000,
        multiYearTermMonths: 12,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const res = runCommissionEngine([rep], deals, DEFAULT_PLAN_CONFIG);
    const st = res.repStatements[0];
    assert.equal(st.priorDrawRecoupedCents, toCents(2000));
    assert.equal(st.endingDrawBalanceCents, 0);
    assert.equal(st.netCashPayoutCents, toCents(7000));
    assert.equal(res.isBalanced, true);
  });

  it('8. Non-Recoverable Draw expenses top-up immediately to 6150 (NOT 1450 & NOT 1180)', () => {
    const rep = {
      id: 'r-nonrec',
      name: 'New Hire',
      role: 'Ramp AE',
      quotaDollars: 100000,
      baseSalaryDollars: 90000,
      variableOteDollars: 90000,
      drawType: 'non_recoverable',
      drawAmountDollars: 6000,
      priorDrawBalanceDollars: 0,
    };
    const deals = [
      {
        id: 'D1',
        closeDate: '2026-11-10',
        accountName: 'Gamma',
        aeRepId: 'r-nonrec',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 25000,
        multiYearTermMonths: 24,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const res = runCommissionEngine([rep], deals, DEFAULT_PLAN_CONFIG);
    const st = res.repStatements[0];
    assert.equal(st.nonRecoverableDrawTopUpCents, toCents(3800));
    assert.equal(st.endingDrawBalanceCents, 0);
    assert.equal(st.netCashPayoutCents, toCents(6000));
    assert.equal(res.asc340.capitalizedCommissionsCents, toCents(2200));
    assert.equal(res.asc340.otherImmediateExpensedCents, toCents(3800));
    assert.equal(
      res.journalEntries.some((j) => j.accountNumber === '1180'),
      false,
    );
    assert.equal(res.isBalanced, true);
  });

  it('9. 90-Day Churn Clawback deducts commission, reverses ASC 340-40 asset, and never emits negative payroll', () => {
    const rep = {
      id: 'r-claw',
      name: 'Enterprise AE',
      role: 'Enterprise AE',
      quotaDollars: 200000,
      baseSalaryDollars: 130000,
      variableOteDollars: 130000,
      drawType: 'none',
      drawAmountDollars: 0,
      priorDrawBalanceDollars: 0,
    };
    const deals = [
      {
        id: 'D-WIN',
        closeDate: '2026-10-12',
        accountName: 'Good Corp',
        aeRepId: 'r-claw',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 50000,
        multiYearTermMonths: 12,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
      {
        id: 'D-CHURN',
        closeDate: '2026-12-01',
        accountName: 'Churned Corp',
        aeRepId: 'r-claw',
        splitRepId: '',
        splitPct: 0,
        acvDollars: 60000,
        multiYearTermMonths: 24,
        discountPct: 0,
        isClawback: true,
        clawbackOriginalCommissionDollars: 6000,
        paymentCollected: false,
        spiffDollars: 0,
      },
    ];
    const res = runCommissionEngine([rep], deals, DEFAULT_PLAN_CONFIG);
    const st = res.repStatements[0];
    assert.equal(st.clawbacksCents, toCents(6000));
    assert.equal(st.netCashPayoutCents, 0);
    assert.equal(st.newDrawAdvanceCents, toCents(2000));
    assert.equal(res.isBalanced, true);
  });

  it('10. Shared vs. Overlay SDR/SE Split divides ACV to the exact cent', () => {
    const reps = [
      {
        id: 'ae',
        name: 'AE',
        role: 'AE',
        quotaDollars: 100000,
        baseSalaryDollars: 100000,
        variableOteDollars: 100000,
        drawType: 'none',
        drawAmountDollars: 0,
        priorDrawBalanceDollars: 0,
      },
      {
        id: 'sdr',
        name: 'SDR',
        role: 'SDR',
        quotaDollars: 100000,
        baseSalaryDollars: 60000,
        variableOteDollars: 30000,
        drawType: 'none',
        drawAmountDollars: 0,
        priorDrawBalanceDollars: 0,
      },
    ];
    const deals = [
      {
        id: 'D-SPLIT',
        closeDate: '2026-11-01',
        accountName: 'Split Co',
        aeRepId: 'ae',
        splitRepId: 'sdr',
        splitPct: 15,
        acvDollars: 33333.33,
        multiYearTermMonths: 24,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const shared = runCommissionEngine(reps, deals, {
      ...DEFAULT_PLAN_CONFIG,
      splitMode: 'shared',
    });
    const overlay = runCommissionEngine(reps, deals, {
      ...DEFAULT_PLAN_CONFIG,
      splitMode: 'overlay',
    });

    const sharedSum =
      shared.repStatements[0].totalCreditedAcvCents +
      shared.repStatements[1].totalCreditedAcvCents;
    assert.equal(sharedSum, toCents(33333.33));
    assert.equal(
      overlay.repStatements[0].totalCreditedAcvCents,
      toCents(33333.33),
    );
    assert.equal(overlay.repStatements[1].totalCreditedAcvCents, toCents(5000));
    assert.equal(shared.isBalanced, true);
    assert.equal(overlay.isBalanced, true);
  });

  it('11. Cash-Collected basis defers unpaid deals while maintaining $0.00 GL balance', () => {
    const { config, reps, deals } = loadSampleDataset();
    const res = runCommissionEngine(reps, deals, {
      ...config,
      commissionBasis: 'cash_collected',
    });
    assert.ok(res.totalDeferredUncollectedCents > 0);
    const unpaidLines = res.allDealLines.filter((d) => d.deferredUntilCash);
    assert.ok(unpaidLines.length > 0);
    assert.equal(res.isBalanced, true);
    assert.equal(res.balanceVarianceCents, 0);
  });

  it('12. ASC 340-40 Practical Expedient expenses <=12m contracts immediately and capitalizes 24m/36m contracts', () => {
    const { reps } = loadSampleDataset();
    const rep = reps[0];
    const deals = [
      {
        id: 'D12',
        closeDate: '2026-10-10',
        accountName: 'Annual Co',
        aeRepId: rep.id,
        splitRepId: '',
        splitPct: 0,
        acvDollars: 50000,
        multiYearTermMonths: 12,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
      {
        id: 'D36',
        closeDate: '2026-10-20',
        accountName: 'MultiYear Co',
        aeRepId: rep.id,
        splitRepId: '',
        splitPct: 0,
        acvDollars: 50000,
        multiYearTermMonths: 36,
        discountPct: 0,
        isClawback: false,
        paymentCollected: true,
        spiffDollars: 0,
      },
    ];
    const withExpedient = runCommissionEngine([rep], deals, DEFAULT_PLAN_CONFIG);
    assert.equal(
      withExpedient.asc340.practicalExpedientExpensedCents,
      toCents(4000),
    );
    assert.equal(withExpedient.asc340.capitalizedCommissionsCents, toCents(5000));
    assert.equal(
      withExpedient.asc340.capitalizedPayrollTaxCents,
      applyRateCents(toCents(5000), 7.65),
    );
    assert.equal(withExpedient.isBalanced, true);

    const withoutExpedient = runCommissionEngine([rep], deals, {
      ...DEFAULT_PLAN_CONFIG,
      asc340: {
        ...DEFAULT_PLAN_CONFIG.asc340,
        practicalExpedientEnabled: false,
      },
    });
    assert.equal(withoutExpedient.asc340.practicalExpedientExpensedCents, 0);
    assert.equal(
      withoutExpedient.asc340.capitalizedCommissionsCents,
      toCents(9000),
    );
    assert.equal(withoutExpedient.isBalanced, true);
  });

  it('13. ASC 340-40 36-month amortization schedule absorbs remainder in final month so total === asset', () => {
    const assetCents = 1000000;
    const sched = buildAsc340Schedule(assetCents, 36, '2026-12-31');
    assert.equal(sched.length, 36);
    const totalAmort = sched.reduce(
      (s, m) => s + m.amortizationExpenseCents,
      0,
    );
    assert.equal(totalAmort, assetCents);
    assert.equal(sched[35].endingAssetCents, 0);
  });

  it('14. Sample Q4 SaaS Team Dataset matches SalesCommSheet to the exact cent (132% Super-Accel, Draw 1180, Clawback, SDR Splits & $0.00 JE)', () => {
    const { config, reps, deals } = loadSampleDataset();
    const summary = runCommissionEngine(reps, deals, config);
    assert.equal(summary.repStatements.length, 4);

    const maya = summary.repStatements.find((r) => r.rep.id === 'rep-maya');
    assert.ok(Math.abs(maya.attainmentPct - 132.0) < 1e-4);
    assert.ok(maya.highestTierLabel.includes('125%+'));
    assert.equal(maya.netCashPayoutCents, toCents(43481.25));

    const jordan = summary.repStatements.find((r) => r.rep.id === 'rep-jordan');
    assert.equal(jordan.newDrawAdvanceCents, toCents(3076));
    assert.equal(jordan.endingDrawBalanceCents, toCents(4576));
    assert.equal(jordan.netCashPayoutCents, toCents(10000));

    const elena = summary.repStatements.find((r) => r.rep.id === 'rep-elena');
    assert.equal(elena.clawbacksCents, toCents(4500));
    assert.equal(elena.netCashPayoutCents, toCents(30782.5));

    const devon = summary.repStatements.find((r) => r.rep.id === 'rep-devon');
    assert.equal(
      devon.dealLines.some((d) => d.creditRole === 'Split SDR/SE'),
      true,
    );
    assert.equal(devon.netCashPayoutCents, toCents(10768.1));

    assert.equal(summary.totalNetRepPayoutCents, toCents(95031.85));
    assert.equal(summary.totalEmployerPayrollTaxCents, toCents(7034.67));
    assert.equal(summary.asc340.totalCapitalizedAssetCents, toCents(79103.25));
    assert.equal(summary.isBalanced, true);
    assert.equal(summary.balanceVarianceCents, 0);
    assert.equal(summary.totalDebitsCents, summary.totalCreditsCents);
  });

  it('15. Employer FICA capitalization toggle shifts payroll tax cleanly between Account 1450 and Account 6150', () => {
    const { config, reps, deals } = loadSampleDataset();
    const capOn = runCommissionEngine(reps, deals, {
      ...config,
      asc340: { ...config.asc340, includePayrollTaxInCapitalization: true },
    });
    const capOff = runCommissionEngine(reps, deals, {
      ...config,
      asc340: { ...config.asc340, includePayrollTaxInCapitalization: false },
    });
    assert.ok(capOn.asc340.capitalizedPayrollTaxCents > 0);
    assert.equal(capOff.asc340.capitalizedPayrollTaxCents, 0);
    assert.equal(
      capOn.totalEmployerPayrollTaxCents,
      capOff.totalEmployerPayrollTaxCents,
    );
    assert.equal(capOn.isBalanced, true);
    assert.equal(capOff.isBalanced, true);
  });

  it('16. Salesforce/HubSpot CSV & TSV parser maps columns, creates missing reps, and flags negative clawbacks', () => {
    const { reps } = loadSampleDataset();
    const csv = [
      'Opportunity ID,Close Date,Account Name,Opportunity Owner,SDR,Split %,Amount,Term Months,Discount %,Payment Collected,SPIFF',
      'SF-901,2026-11-15,Orbital Tech,Maya Chen,Devon Brooks,15,$80000,24,10%,Yes,$500',
      'SF-902,2026-12-01,Nova Labs,New Rep Taylor,,0,-$25000,12,0%,No,0',
    ].join('\n');
    const parsed = parseDealsCsvOrTsv(csv, reps);
    assert.equal(parsed.deals.length, 2);
    assert.equal(parsed.newReps.length, 1);
    assert.equal(parsed.newReps[0].name, 'New Rep Taylor');
    assert.equal(parsed.deals[0].aeRepId, 'rep-maya');
    assert.equal(parsed.deals[0].splitRepId, 'rep-devon');
    assert.equal(parsed.deals[0].acvDollars, 80000);
    assert.equal(parsed.deals[1].isClawback, true);
    assert.equal(parsed.deals[1].acvDollars, 25000);
  });

  it('17. Disabling ASC 340-40 routes 100% of commissions to 6150 Commission Expense with zero 1450/6155 lines', () => {
    const { config, reps, deals } = loadSampleDataset();
    const res = runCommissionEngine(reps, deals, {
      ...config,
      asc340: { ...config.asc340, enabled: false },
    });
    assert.equal(res.asc340.totalCapitalizedAssetCents, 0);
    assert.equal(res.asc340.schedule.length, 0);
    assert.equal(
      res.journalEntries.some((j) => j.accountNumber === '1450'),
      false,
    );
    assert.equal(
      res.journalEntries.some((j) => j.accountNumber === '6155'),
      false,
    );
    assert.equal(res.isBalanced, true);
  });

  it('18. ERP journal formatters emit valid QBO, Xero, and NetSuite CSV headers and exact balanced lines', () => {
    const { config, reps, deals } = loadSampleDataset();
    const summary = runCommissionEngine(reps, deals, config);

    const qbo = formatJournalEntriesCsv(summary, 'qbo').trim().split('\n');
    assert.equal(
      qbo[0],
      '*JournalNo,*JournalDate,*AccountName,Debits,Credits,Description,Name',
    );
    assert.equal(qbo.length - 1, summary.journalEntries.length);

    const xero = formatJournalEntriesCsv(summary, 'xero').trim().split('\n');
    assert.equal(
      xero[0],
      '*Narration,*Date,Description,*AccountCode,*TaxRate,*Amount,TrackingName1,TrackingOption1',
    );
    assert.equal(xero.length - 1, summary.journalEntries.length);

    const netsuite = formatJournalEntriesCsv(summary, 'netsuite')
      .trim()
      .split('\n');
    assert.equal(
      netsuite[0],
      'External ID,Date,Subsidiary,Memo,Account,Debit,Credit,Department,Line Memo',
    );
    assert.equal(netsuite.length - 1, summary.journalEntries.length);

    const ascCsv = formatAsc340Csv(summary).trim().split('\n');
    assert.equal(
      ascCsv[0],
      'Month_Number,Period,Beginning_Deferred_Asset_1450,Amortization_Expense_6155,Ending_Deferred_Asset_1450',
    );
    assert.equal(ascCsv.length - 1, 36);
  });

  it('19. CLI end-to-end: calculate, asc340, and je commands emit valid JSON, CSV, and Markdown with overrides', () => {
    const calcJson = JSON.parse(
      runCliProc([
        'calculate',
        SAMPLE_DEALS_PATH,
        '--plan',
        SAMPLE_PLAN_PATH,
        '--format',
        'json',
        '--fail-on-variance',
      ]),
    );
    assert.equal(calcJson.summary.isBalanced, true);
    assert.equal(calcJson.summary.totalNetRepPayoutCents, toCents(95031.85));

    const retroJson = JSON.parse(
      runCliProc([
        'calculate',
        SAMPLE_DEALS_PATH,
        '--plan',
        SAMPLE_PLAN_PATH,
        '--accelerator',
        'retroactive',
        '--format',
        'json',
      ]),
    );
    assert.ok(
      retroJson.summary.totalNetRepPayoutCents >
        calcJson.summary.totalNetRepPayoutCents,
    );
    assert.equal(retroJson.summary.isBalanced, true);

    const ascJson = JSON.parse(
      runCliProc([
        'asc340',
        SAMPLE_DEALS_PATH,
        '--plan',
        SAMPLE_PLAN_PATH,
        '--no-practical-expedient',
        '--format',
        'json',
      ]),
    );
    assert.equal(ascJson.asc340.practicalExpedientEnabled, false);
    assert.equal(ascJson.asc340.practicalExpedientExpensedCents, 0);
    assert.equal(ascJson.asc340.schedule.length, 36);

    const jeXero = runCliProc([
      'je',
      SAMPLE_DEALS_PATH,
      '--plan',
      SAMPLE_PLAN_PATH,
      '--erp',
      'xero',
      '--fail-on-variance',
    ]);
    assert.ok(jeXero.startsWith('*Narration,*Date,Description,*AccountCode'));

    const jeMd = runCliProc([
      'je',
      SAMPLE_DEALS_PATH,
      '--plan',
      SAMPLE_PLAN_PATH,
      '--erp',
      'netsuite',
      '--format',
      'markdown',
    ]);
    assert.ok(jeMd.includes('Oracle NetSuite'));
    assert.ok(jeMd.includes('TIE-OUT BALANCED ($0.00)'));
  });

  it('20. CLI supports --output file writing, --view reps CSV, --version, and clean error exit on bad args', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comm-cli-test-'));
    const outFile = path.join(tmpDir, 'reps.csv');
    try {
      runCliProc([
        'calculate',
        SAMPLE_DEALS_PATH,
        '--plan',
        SAMPLE_PLAN_PATH,
        '--format',
        'csv',
        '--view',
        'reps',
        '-o',
        outFile,
      ]);
      const content = fs.readFileSync(outFile, 'utf8').trim().split('\n');
      assert.ok(content[0].startsWith('Rep_ID,Rep_Name,Role,Quota'));
      assert.equal(content.length, 5); // header + 4 reps

      const versionOut = runCliProc(['--version']).trim();
      assert.equal(versionOut, '1.0.0');

      assert.throws(() => {
        runCliProc(['je', SAMPLE_DEALS_PATH, '--erp', 'invalid-erp']);
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
