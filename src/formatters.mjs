import { formatCurrency, formatPct, fromCents } from './engine.mjs';

export function csvEscape(v) {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function normalizeErpFormat(erp) {
  const s = String(erp || 'qbo').trim().toLowerCase();
  if (['qbo', 'quickbooks', 'quickbooksonline'].includes(s)) return 'qbo';
  if (s === 'xero') return 'xero';
  if (['netsuite', 'ns'].includes(s)) return 'netsuite';
  throw new RangeError(
    `Invalid --erp "${erp}". Expected "qbo", "xero", or "netsuite".`,
  );
}

/**
 * Formats full Sales Commission Close Report as crisp GitHub-flavored Markdown.
 */
export function formatCalculationMarkdown(summary, config) {
  const modeLabel =
    summary.acceleratorMode === 'marginal'
      ? 'Progressive Marginal Brackets'
      : 'Retroactive Cliff Rate';
  const basisLabel =
    summary.commissionBasis === 'bookings'
      ? 'Closed-Won Bookings'
      : 'Cash Collected';
  const splitLabel =
    summary.splitMode === 'shared'
      ? 'Shared Credit (AE + SDR = 100% ACV)'
      : 'Overlay Credit (AE 100% + SDR Split %)';

  const lines = [];
  lines.push('# Sales Commission Close & Quota Accelerator Report');
  lines.push('');
  lines.push(
    `- **Company:** ${summary.companyName} | **Period:** ${summary.periodLabel} | **Close Date:** \`${summary.closeDate}\``,
  );
  lines.push(
    `- **Plan Rules:** \`${modeLabel}\` | **Basis:** \`${basisLabel}\` | **Splits:** \`${splitLabel}\``,
  );
  lines.push(
    `- **Bookings & Attainment:** Gross ACV **${formatCurrency(summary.totalClosedAcvCents)}** | Clawbacks **${formatCurrency(summary.totalClawbackAcvCents)}** | Net Bookings **${formatCurrency(summary.netBookingsAcvCents)}** | Team Quota **${formatCurrency(summary.totalTeamQuotaCents)}** (**${formatPct(summary.teamAttainmentPct)}**)`,
  );
  lines.push(
    `- **Payroll & GL Tie-Out:** Net Rep Payout (CR 2120) **${formatCurrency(summary.totalNetRepPayoutCents)}** | Employer Payroll Tax (CR 2125) **${formatCurrency(summary.totalEmployerPayrollTaxCents)}** | Total Cash Outlay **${formatCurrency(summary.totalCashOutlayWithTaxCents)}** | JE Variance: **${formatCurrency(summary.balanceVarianceCents)}** (${summary.isBalanced ? 'BALANCED' : 'OUT OF BALANCE'})`,
  );
  if (summary.marginalVsRetroactiveDeltaCents !== 0) {
    lines.push(
      `- **Marginal vs. Retroactive Spread:** **${formatCurrency(summary.marginalVsRetroactiveDeltaCents)}** ${summary.acceleratorMode === 'marginal' ? '(saved vs. retroactive cliff)' : '(retroactive cliff true-up included)'}`,
    );
  }
  if (summary.totalDeferredUncollectedCents > 0) {
    lines.push(
      `- **Deferred Pending Cash Collection:** **${formatCurrency(summary.totalDeferredUncollectedCents)}** (unpaid deals held until cash receipt)`,
    );
  }
  lines.push('');

  lines.push('## Rep Commission Statements');
  lines.push('');
  lines.push(
    '| Rep | Role | Quota | Credited ACV | Attain % | Top Tier | Base + Retro | Multi-Yr + SPIFF | Clawback / Draw | Net Payout (2120) |',
  );
  lines.push(
    '| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |',
  );

  for (const st of summary.repStatements) {
    const baseAndRetro = st.baseCommissionCents + st.retroactiveTrueUpCents;
    const multiAndSpiff = st.multiYearUpliftCents + st.spiffsCents;
    const clawAndDraw =
      -st.clawbacksCents +
      st.newDrawAdvanceCents +
      st.nonRecoverableDrawTopUpCents -
      st.priorDrawRecoupedCents;
    lines.push(
      `| ${st.rep.name} | ${st.rep.role} | ${formatCurrency(st.quotaCents, false)} | ${formatCurrency(st.totalCreditedAcvCents, false)} | ${formatPct(st.attainmentPct)} | ${st.highestTierLabel} | ${formatCurrency(baseAndRetro)} | ${formatCurrency(multiAndSpiff)} | ${formatCurrency(clawAndDraw)} | **${formatCurrency(st.netCashPayoutCents)}** |`,
    );
  }

  const totalBaseRetro =
    summary.totalBaseCommissionsCents + summary.totalRetroactiveTrueUpCents;
  const totalMultiSpiff =
    summary.totalMultiYearUpliftCents + summary.totalSpiffsCents;
  const totalClawDraw =
    -summary.totalClawbacksCents +
    summary.totalNewDrawAdvancesCents +
    summary.totalNonRecoverableTopUpCents -
    summary.totalPriorDrawRecoupedCents;

  lines.push(
    `| **TOTAL** | **${summary.repStatements.length} Reps** | **${formatCurrency(summary.totalTeamQuotaCents, false)}** | **${formatCurrency(summary.totalClosedAcvCents, false)}** | **${formatPct(summary.teamAttainmentPct)}** | — | **${formatCurrency(totalBaseRetro)}** | **${formatCurrency(totalMultiSpiff)}** | **${formatCurrency(totalClawDraw)}** | **${formatCurrency(summary.totalNetRepPayoutCents)}** |`,
  );
  lines.push('');

  // Draw & Clawback Ledger (show if any rep has draws or clawbacks)
  const repsWithDrawsOrClawbacks = summary.repStatements.filter(
    (st) =>
      st.drawType !== 'none' ||
      st.priorDrawBalanceCents > 0 ||
      st.newDrawAdvanceCents > 0 ||
      st.priorDrawRecoupedCents > 0 ||
      st.nonRecoverableDrawTopUpCents > 0 ||
      st.clawbacksCents > 0,
  );
  if (repsWithDrawsOrClawbacks.length > 0) {
    lines.push('## Draw & Clawback Settlement Ledger');
    lines.push('');
    lines.push(
      '| Rep | Draw Policy | Opening 1180 | Gross Earned | Clawbacks | New Advance (DR 1180) | Recouped (CR 1180) | Non-Rec Top-Up (DR 6150) | Ending 1180 | Net Payout |',
    );
    lines.push(
      '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (const st of repsWithDrawsOrClawbacks) {
      lines.push(
        `| ${st.rep.name} | \`${st.drawType}\` | ${formatCurrency(st.priorDrawBalanceCents)} | ${formatCurrency(st.grossEarnedBeforeDrawCents)} | ${formatCurrency(-st.clawbacksCents)} | ${formatCurrency(st.newDrawAdvanceCents)} | ${formatCurrency(-st.priorDrawRecoupedCents)} | ${formatCurrency(st.nonRecoverableDrawTopUpCents)} | ${formatCurrency(st.endingDrawBalanceCents)} | **${formatCurrency(st.netCashPayoutCents)}** |`,
      );
    }
    lines.push('');
  }

  // Bracket-Crossing & Deal Audit Highlights
  const bracketCrossings = summary.allDealLines.filter(
    (d) => d.bracketSlices.length > 1,
  );
  if (bracketCrossings.length > 0) {
    lines.push('## Marginal Quota Bracket-Crossing Proof');
    lines.push('');
    lines.push(
      '| Deal ID | Rep | Credited ACV | Attainment Shift | Marginal Bracket Split | Base Comm | Multi-Yr | Net Comm |',
    );
    lines.push(
      '| --- | --- | ---: | --- | --- | ---: | ---: | ---: |',
    );
    for (const d of bracketCrossings) {
      const splitProof = d.bracketSlices
        .map(
          (b) =>
            `${formatCurrency(b.sliceCreditCents, false)} @ ${b.ratePct}% = ${formatCurrency(b.commissionCents)}`,
        )
        .join(' + ');
      lines.push(
        `| \`${d.dealId}\` | ${d.repName} | ${formatCurrency(d.creditedAcvCents, false)} | ${d.priorAttainmentPct.toFixed(1)}% -> ${d.postAttainmentPct.toFixed(1)}% | ${splitProof} | ${formatCurrency(d.baseCommissionCents)} | ${d.multiYearMultiplier.toFixed(2)}x | **${formatCurrency(d.netDealCommissionCents)}** |`,
      );
    }
    lines.push('');
  }

  // ASC 340-40 Snapshot
  lines.push('## ASC 340-40 Capitalization Snapshot');
  lines.push('');
  lines.push(
    `- **ASC 340-40 Status:** ${summary.asc340.enabled ? `Enabled (${summary.asc340.benefitPeriodMonths}-month customer benefit life)` : 'Disabled (100% immediate expense)'} | **Practical Expedient (<=12m):** \`${summary.asc340.practicalExpedientEnabled ? 'ON' : 'OFF'}\` | **Employer FICA:** \`${summary.asc340.employerPayrollTaxPct.toFixed(2)}%\``,
  );
  lines.push(
    `- **Capitalized Deferred Asset (DR 1450):** **${formatCurrency(summary.asc340.totalCapitalizedAssetCents)}** (Commissions ${formatCurrency(summary.asc340.capitalizedCommissionsCents)} + Payroll Tax ${formatCurrency(summary.asc340.capitalizedPayrollTaxCents)})`,
  );
  lines.push(
    `- **Immediate Commission Expense (DR 6150):** **${formatCurrency(summary.asc340.totalImmediateExpenseCents)}** (Practical Expedient <=12m ${formatCurrency(summary.asc340.practicalExpedientExpensedCents)} + SPIFFs/Non-Rec/Other ${formatCurrency(summary.asc340.otherImmediateExpensedCents)} + Expensed Tax ${formatCurrency(summary.asc340.immediateExpensedTaxCents)})`,
  );
  lines.push(
    `- **Current Period Amortization (DR 6155 / CR 1450):** **${formatCurrency(summary.asc340.currentPeriodAmortizationCents)}** | **Ending Deferred Asset (1450):** **${formatCurrency(summary.asc340.endingDeferredAssetCents)}**`,
  );

  if (config && config.discountGuardrailPct !== undefined) {
    const flagged = summary.allDealLines.filter(
      (d) => d.discountFlagged && d.creditRole === 'Primary AE',
    );
    if (flagged.length > 0) {
      lines.push('');
      lines.push(
        `> **Discount Guardrail Alert (>${config.discountGuardrailPct}%):** ${flagged.map((f) => `${f.dealId} (${f.accountName}, ${f.discountPct}% discount)`).join(', ')}`,
      );
    }
  }

  return lines.join('\n');
}

/**
 * Formats calculate output as CSV (view = "deals" or "reps").
 */
export function formatCalculationCsv(summary, view = 'deals') {
  if (view === 'reps') {
    const headers = [
      'Rep_ID',
      'Rep_Name',
      'Role',
      'Quota',
      'Credited_ACV',
      'Attainment_Pct',
      'Top_Tier_Reached',
      'Base_Commission',
      'MultiYear_Uplift',
      'Retro_TrueUp',
      'SPIFFs',
      'Clawbacks',
      'Gross_Earned_Before_Draw',
      'Draw_Type',
      'New_Draw_Advance_1180',
      'Prior_Draw_Recouped_1180',
      'NonRec_Draw_TopUp_6150',
      'Ending_Draw_Balance',
      'Net_Cash_Payout_2120',
      'Employer_Payroll_Tax_2125',
    ];
    const rows = summary.repStatements.map((s) =>
      [
        s.rep.id,
        s.rep.name,
        s.rep.role,
        fromCents(s.quotaCents).toFixed(2),
        fromCents(s.totalCreditedAcvCents).toFixed(2),
        s.attainmentPct.toFixed(2),
        s.highestTierLabel,
        fromCents(s.baseCommissionCents).toFixed(2),
        fromCents(s.multiYearUpliftCents).toFixed(2),
        fromCents(s.retroactiveTrueUpCents).toFixed(2),
        fromCents(s.spiffsCents).toFixed(2),
        (-fromCents(s.clawbacksCents)).toFixed(2),
        fromCents(s.grossEarnedBeforeDrawCents).toFixed(2),
        s.drawType,
        fromCents(s.newDrawAdvanceCents).toFixed(2),
        (-fromCents(s.priorDrawRecoupedCents)).toFixed(2),
        fromCents(s.nonRecoverableDrawTopUpCents).toFixed(2),
        fromCents(s.endingDrawBalanceCents).toFixed(2),
        fromCents(s.netCashPayoutCents).toFixed(2),
        fromCents(s.employerPayrollTaxCents).toFixed(2),
      ]
        .map(csvEscape)
        .join(','),
    );
    return `${[headers.join(','), ...rows].join('\n')}\n`;
  }

  const headers = [
    'Deal_ID',
    'Close_Date',
    'Account',
    'Rep_ID',
    'Rep_Name',
    'Credit_Role',
    'Deal_ACV',
    'Credited_ACV',
    'Term_Months',
    'MultiYear_Mult',
    'Discount_Pct',
    'Prior_Attainment_Pct',
    'Post_Attainment_Pct',
    'Base_Commission',
    'MultiYear_Uplift',
    'Retro_TrueUp',
    'SPIFF',
    'Clawback_Deduction',
    'Net_Deal_Commission',
    'ASC_340_40_Treatment',
    'Capitalized_Comm',
    'Capitalized_Tax',
    'Expensed_Comm',
  ];

  const rows = summary.allDealLines.map((d) =>
    [
      d.dealId,
      d.closeDate,
      d.accountName,
      d.repId,
      d.repName,
      d.creditRole,
      fromCents(d.acvCents).toFixed(2),
      fromCents(d.creditedAcvCents).toFixed(2),
      d.multiYearTermMonths,
      d.multiYearMultiplier.toFixed(2),
      d.discountPct,
      d.priorAttainmentPct.toFixed(2),
      d.postAttainmentPct.toFixed(2),
      fromCents(d.baseCommissionCents).toFixed(2),
      fromCents(d.multiYearUpliftCents).toFixed(2),
      fromCents(d.retroactiveTrueUpCents).toFixed(2),
      fromCents(d.spiffCents).toFixed(2),
      (-fromCents(d.clawbackDeductionCents)).toFixed(2),
      fromCents(d.netDealCommissionCents).toFixed(2),
      d.asc340Treatment,
      fromCents(d.capitalizedCommissionCents).toFixed(2),
      fromCents(d.capitalizedPayrollTaxCents).toFixed(2),
      fromCents(d.expensedCommissionCents).toFixed(2),
    ]
      .map(csvEscape)
      .join(','),
  );

  return `${[headers.join(','), ...rows].join('\n')}\n`;
}

/**
 * Formats ASC 340-40 Capitalization & Amortization Schedule as Markdown.
 */
export function formatAsc340Markdown(summary, options = {}) {
  const { fullSchedule = false } = options;
  const a = summary.asc340;
  const totalAmortCents = a.schedule.reduce(
    (s, m) => s + m.amortizationExpenseCents,
    0,
  );
  const terminalAssetCents =
    a.schedule.length > 0
      ? a.schedule[a.schedule.length - 1].endingAssetCents
      : 0;

  const lines = [];
  lines.push('# ASC 340-40 Deferred Sales Commission Capitalization & Amortization Schedule');
  lines.push('');
  lines.push(
    `- **Company:** ${summary.companyName} | **Period:** ${summary.periodLabel} | **Close Date:** \`${summary.closeDate}\``,
  );
  lines.push(
    `- **Policy:** ASC 340-40 \`${a.enabled ? 'ENABLED' : 'DISABLED'}\` | **Customer Benefit Period:** \`${a.benefitPeriodMonths} months\` | **<=12m Practical Expedient (ASC 340-40-25-4):** \`${a.practicalExpedientEnabled ? 'ENABLED' : 'DISABLED'}\``,
  );
  lines.push(
    `- **Employer Payroll Tax (FICA):** \`${a.employerPayrollTaxPct.toFixed(2)}%\` (${a.includePayrollTaxInCapitalization ? 'capitalized with incremental commission' : 'expensed immediately to 6150'})`,
  );
  lines.push('');

  lines.push('## Capitalization vs. Immediate Expense Summary');
  lines.push('');
  lines.push('| ASC 340-40 Line Item | Account | Amount |');
  lines.push('| --- | --- | ---: |');
  lines.push(
    `| Capitalized Incremental Commissions | 1450 | ${formatCurrency(a.capitalizedCommissionsCents)} |`,
  );
  lines.push(
    `| Capitalized Employer Payroll Tax (FICA) | 1450 | ${formatCurrency(a.capitalizedPayrollTaxCents)} |`,
  );
  lines.push(
    `| **Total Capitalized Commission Asset (DR 1450)** | **1450** | **${formatCurrency(a.totalCapitalizedAssetCents)}** |`,
  );
  lines.push(
    `| Practical Expedient Immediate Expense (<=12m) | 6150 | ${formatCurrency(a.practicalExpedientExpensedCents)} |`,
  );
  lines.push(
    `| SPIFFs, Non-Recoverable Draws & Non-Cap Deals | 6150 | ${formatCurrency(a.otherImmediateExpensedCents)} |`,
  );
  lines.push(
    `| Immediately Expensed Employer Payroll Tax | 6150 | ${formatCurrency(a.immediateExpensedTaxCents)} |`,
  );
  lines.push(
    `| **Total Immediate Commission Expense (DR 6150)** | **6150** | **${formatCurrency(a.totalImmediateExpenseCents)}** |`,
  );
  lines.push(
    `| Monthly Amortization Run-Rate | 6155 | ${formatCurrency(a.monthlyAmortizationRunRateCents)} |`,
  );
  lines.push(
    `| Current Period Amortization (${a.amortizeMonthsInCurrentClose} mo) | 6155 / 1450 | ${formatCurrency(a.currentPeriodAmortizationCents)} |`,
  );
  lines.push(
    `| **Ending Deferred Commission Asset (Post-Close)** | **1450** | **${formatCurrency(a.endingDeferredAssetCents)}** |`,
  );
  lines.push('');

  lines.push(`## Straight-Line Amortization Schedule (${a.schedule.length} Months)`);
  lines.push('');
  if (a.schedule.length === 0) {
    lines.push('_No capitalized commission asset to amortize under current settings._');
  } else {
    lines.push(
      '| Month # | Period | Beginning Asset (1450) | Amortization Expense (6155) | Ending Asset (1450) |',
    );
    lines.push('| ---: | --- | ---: | ---: | ---: |');

    const rowsToShow =
      fullSchedule || a.schedule.length <= 14
        ? a.schedule
        : [...a.schedule.slice(0, 6), null, ...a.schedule.slice(-3)];

    for (const m of rowsToShow) {
      if (m === null) {
        const hiddenCount = a.schedule.length - 9;
        lines.push(
          `| ... | _(${hiddenCount} middle months omitted; pass \`--full-schedule\` or \`--format csv\`)_ | ... | ... | ... |`,
        );
      } else {
        lines.push(
          `| ${m.monthIndex} | \`${m.periodLabel}\` | ${formatCurrency(m.beginningAssetCents)} | ${formatCurrency(m.amortizationExpenseCents)} | ${formatCurrency(m.endingAssetCents)} |`,
        );
      }
    }

    lines.push(
      `| **TOTAL** | **${a.schedule.length} Months** | **${formatCurrency(a.totalCapitalizedAssetCents)}** | **${formatCurrency(totalAmortCents)}** | **${formatCurrency(terminalAssetCents)}** |`,
    );
  }

  return lines.join('\n');
}

/**
 * Formats ASC 340-40 Amortization Schedule as CSV matching SalesCommSheet Excel Sheet 5.
 */
export function formatAsc340Csv(summary) {
  const headers = [
    'Month_Number',
    'Period',
    'Beginning_Deferred_Asset_1450',
    'Amortization_Expense_6155',
    'Ending_Deferred_Asset_1450',
  ];

  const rows =
    summary.asc340.schedule.length > 0
      ? summary.asc340.schedule.map((m) =>
          [
            m.monthIndex,
            m.periodLabel,
            fromCents(m.beginningAssetCents).toFixed(2),
            fromCents(m.amortizationExpenseCents).toFixed(2),
            fromCents(m.endingAssetCents).toFixed(2),
          ]
            .map(csvEscape)
            .join(','),
        )
      : [
          [0, summary.closeDate.slice(0, 7), '0.00', '0.00', '0.00']
            .map(csvEscape)
            .join(','),
        ];

  return `${[headers.join(','), ...rows].join('\n')}\n`;
}

/**
 * QuickBooks Online (QBO) Journal Entry CSV (exact match with SalesCommSheet exporters.ts).
 */
export function formatQboJournalCsv(summary) {
  const headers = [
    '*JournalNo',
    '*JournalDate',
    '*AccountName',
    'Debits',
    'Credits',
    'Description',
    'Name',
  ];
  const rows = summary.journalEntries.map((j) =>
    [
      j.jeId,
      j.date,
      `${j.accountNumber} ${j.accountName}`,
      j.debitCents > 0 ? fromCents(j.debitCents).toFixed(2) : '',
      j.creditCents > 0 ? fromCents(j.creditCents).toFixed(2) : '',
      j.memo,
      summary.companyName,
    ]
      .map(csvEscape)
      .join(','),
  );
  return `${[headers.join(','), ...rows].join('\n')}\n`;
}

/**
 * Xero Manual Journal CSV (exact match with SalesCommSheet exporters.ts).
 */
export function formatXeroJournalCsv(summary) {
  const headers = [
    '*Narration',
    '*Date',
    'Description',
    '*AccountCode',
    '*TaxRate',
    '*Amount',
    'TrackingName1',
    'TrackingOption1',
  ];
  const rows = summary.journalEntries.map((j) => {
    const signed =
      j.debitCents > 0 ? fromCents(j.debitCents) : -fromCents(j.creditCents);
    return [
      `${j.jeId} - ${j.jeDescription}`,
      j.date,
      j.memo,
      j.accountNumber,
      'Tax Exempt (0%)',
      signed.toFixed(2),
      'Department',
      j.department,
    ]
      .map(csvEscape)
      .join(',');
  });
  return `${[headers.join(','), ...rows].join('\n')}\n`;
}

/**
 * NetSuite Journal Entry CSV (exact match with SalesCommSheet exporters.ts).
 */
export function formatNetSuiteJournalCsv(summary) {
  const headers = [
    'External ID',
    'Date',
    'Subsidiary',
    'Memo',
    'Account',
    'Debit',
    'Credit',
    'Department',
    'Line Memo',
  ];
  const rows = summary.journalEntries.map((j) =>
    [
      `${j.jeId}-${summary.closeDate}`,
      j.date,
      summary.companyName,
      j.jeDescription,
      `${j.accountNumber} ${j.accountName}`,
      j.debitCents > 0 ? fromCents(j.debitCents).toFixed(2) : '',
      j.creditCents > 0 ? fromCents(j.creditCents).toFixed(2) : '',
      j.department,
      j.memo,
    ]
      .map(csvEscape)
      .join(','),
  );
  return `${[headers.join(','), ...rows].join('\n')}\n`;
}

/**
 * Dispatches ERP Journal Entry CSV formatting by target ERP ("qbo" | "xero" | "netsuite").
 */
export function formatJournalEntriesCsv(summary, erp = 'qbo') {
  const target = normalizeErpFormat(erp);
  if (target === 'xero') return formatXeroJournalCsv(summary);
  if (target === 'netsuite') return formatNetSuiteJournalCsv(summary);
  return formatQboJournalCsv(summary);
}

/**
 * Formats Balanced ERP Journal Entries as Markdown with tie-out proof.
 */
export function formatJournalEntriesMarkdown(summary, erp = 'qbo') {
  const target = normalizeErpFormat(erp);
  const erpLabels = {
    qbo: 'QuickBooks Online (QBO)',
    xero: 'Xero Manual Journal',
    netsuite: 'Oracle NetSuite',
  };
  const lines = [];
  lines.push(`# Balanced ERP Close Journal Entries (${erpLabels[target]})`);
  lines.push('');
  lines.push(
    `- **Company:** ${summary.companyName} | **Period:** ${summary.periodLabel} | **Close Date:** \`${summary.closeDate}\``,
  );
  lines.push(
    `- **GL Tie-Out:** Total Debits **${formatCurrency(summary.totalDebitsCents)}** | Total Credits **${formatCurrency(summary.totalCreditsCents)}** | Variance: **${formatCurrency(summary.balanceVarianceCents)}** (${summary.isBalanced ? 'BALANCED' : 'OUT OF BALANCE'})`,
  );
  lines.push('');
  lines.push(
    '| JE # | Date | Account | Debit | Credit | Department | Memo |',
  );
  lines.push('| --- | --- | --- | ---: | ---: | --- | --- |');
  for (const j of summary.journalEntries) {
    lines.push(
      `| \`${j.jeId}\` | \`${j.date}\` | ${j.accountNumber} ${j.accountName} | ${j.debitCents > 0 ? formatCurrency(j.debitCents) : ''} | ${j.creditCents > 0 ? formatCurrency(j.creditCents) : ''} | ${j.department} | ${j.memo} |`,
    );
  }
  lines.push(
    `| **TOTAL** | \`${summary.closeDate}\` | **${summary.isBalanced ? 'TIE-OUT BALANCED ($0.00)' : 'VARIANCE'}** | **${formatCurrency(summary.totalDebitsCents)}** | **${formatCurrency(summary.totalCreditsCents)}** | — | Variance: ${formatCurrency(summary.balanceVarianceCents)} |`,
  );
  return lines.join('\n');
}
