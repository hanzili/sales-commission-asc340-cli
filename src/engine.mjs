/**
 * SalesCommSheet — Exact Integer-Cent SaaS Commission & ASC 340-40 Engine.
 * Zero runtime dependencies. 100% math parity with SalesCommSheet (https://commissions.hanzilla.co).
 */

export const DEFAULT_TIERS = [
  {
    id: 'tier-1',
    label: '0%–50% Base / Decelerator',
    minAttainmentPct: 0,
    maxAttainmentPct: 50,
    ratePct: 8,
  },
  {
    id: 'tier-2',
    label: '50%–100% Core Quota',
    minAttainmentPct: 50,
    maxAttainmentPct: 100,
    ratePct: 10,
  },
  {
    id: 'tier-3',
    label: '100%–125% Accelerator',
    minAttainmentPct: 100,
    maxAttainmentPct: 125,
    ratePct: 15,
  },
  {
    id: 'tier-4',
    label: '125%+ Super-Accelerator',
    minAttainmentPct: 125,
    maxAttainmentPct: null,
    ratePct: 20,
  },
];

export const DEFAULT_PLAN_CONFIG = {
  companyName: 'CloudScale B2B SaaS Inc.',
  periodLabel: '2026 Q4 (Oct–Dec)',
  closeDate: '2026-12-31',
  acceleratorMode: 'marginal',
  commissionBasis: 'bookings',
  splitMode: 'overlay',
  tiers: DEFAULT_TIERS,
  multiYearMultiplier24Mo: 1.1,
  multiYearMultiplier36Mo: 1.25,
  discountGuardrailPct: 20,
  asc340: {
    enabled: true,
    benefitPeriodMonths: 36,
    practicalExpedientEnabled: true,
    employerPayrollTaxPct: 7.65,
    includePayrollTaxInCapitalization: true,
    amortizeMonthsInCurrentClose: 1,
  },
};

export function toCents(dollars) {
  if (!Number.isFinite(dollars)) return 0;
  return Math.round(dollars * 100);
}

export function fromCents(cents) {
  return Math.round(cents) / 100;
}

export function applyRateCents(amountCents, ratePct) {
  if (!Number.isFinite(amountCents) || !Number.isFinite(ratePct)) return 0;
  const rateBps = Math.round(ratePct * 100); // 7.65% -> 765 bps
  return Math.round((amountCents * rateBps) / 10000);
}

export function formatCurrency(cents, showDecimals = true) {
  const dollars = fromCents(cents);
  const abs = Math.abs(dollars);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  });
  return dollars < 0 ? `-$${formatted}` : `$${formatted}`;
}

export function formatPct(pct, decimals = 1) {
  if (!Number.isFinite(pct)) return '0.0%';
  return `${pct.toFixed(decimals)}%`;
}

export function sortTiers(tiers) {
  const clean = Array.isArray(tiers) && tiers.length > 0 ? tiers : DEFAULT_TIERS;
  return [...clean].sort((a, b) => a.minAttainmentPct - b.minAttainmentPct);
}

export function getMultiYearMultiplier(termMonths, config) {
  if (termMonths >= 36) return config.multiYearMultiplier36Mo;
  if (termMonths >= 24) return config.multiYearMultiplier24Mo;
  return 1.0;
}

export function getCoreBaseRatePct(tiers) {
  const sorted = sortTiers(tiers);
  const core = sorted.find(
    (t) =>
      t.minAttainmentPct <= 75 &&
      (t.maxAttainmentPct === null || t.maxAttainmentPct >= 75),
  );
  return core ? core.ratePct : sorted[0].ratePct;
}

export function findTierForAttainment(attainmentPct, tiers) {
  const sorted = sortTiers(tiers);
  let matched = sorted[0];
  for (const tier of sorted) {
    if (attainmentPct >= tier.minAttainmentPct) {
      matched = tier;
    }
  }
  return matched;
}

/**
 * Exact integer-cent Progressive Marginal Bracket Split calculator.
 * When a single deal crosses one or more quota tier boundaries, it splits
 * the deal credit dollar-for-dollar across each attainment bracket.
 */
export function computeMarginalBrackets(
  priorCreditCents,
  dealCreditCents,
  quotaCents,
  tiers,
) {
  const sorted = sortTiers(tiers);
  if (dealCreditCents <= 0) return [];

  if (quotaCents <= 0) {
    const baseTier = sorted[0];
    return [
      {
        tierId: baseTier.id,
        tierLabel: baseTier.label,
        fromAttainmentPct: 0,
        toAttainmentPct: 0,
        sliceCreditCents: dealCreditCents,
        ratePct: baseTier.ratePct,
        commissionCents: applyRateCents(dealCreditCents, baseTier.ratePct),
      },
    ];
  }

  const slices = [];
  const startCents = Math.max(0, priorCreditCents);
  const endCents = startCents + dealCreditCents;
  let allocatedCents = 0;

  for (let i = 0; i < sorted.length; i++) {
    const tier = sorted[i];
    const isLast = i === sorted.length - 1 || tier.maxAttainmentPct === null;
    const tierStartCents = Math.round(
      (quotaCents * tier.minAttainmentPct) / 100,
    );
    const tierEndCents = isLast
      ? Number.MAX_SAFE_INTEGER
      : Math.round((quotaCents * (tier.maxAttainmentPct ?? 100)) / 100);

    const overlapStart = Math.max(startCents, tierStartCents);
    const overlapEnd = Math.min(endCents, tierEndCents);

    if (overlapEnd > overlapStart) {
      const sliceCreditCents = overlapEnd - overlapStart;
      allocatedCents += sliceCreditCents;
      slices.push({
        tierId: tier.id,
        tierLabel: tier.label,
        fromAttainmentPct: (overlapStart / quotaCents) * 100,
        toAttainmentPct: (overlapEnd / quotaCents) * 100,
        sliceCreditCents,
        ratePct: tier.ratePct,
        commissionCents: applyRateCents(sliceCreditCents, tier.ratePct),
      });
    }
  }

  // Reconcile any 1-cent boundary rounding gap on the final slice
  const gapCents = dealCreditCents - allocatedCents;
  if (gapCents !== 0 && slices.length > 0) {
    const last = slices[slices.length - 1];
    last.sliceCreditCents += gapCents;
    last.commissionCents = applyRateCents(last.sliceCreditCents, last.ratePct);
  }

  return slices;
}

function addMonthsToYearMonth(baseDateIso, offsetMonths) {
  const parts = String(baseDateIso || '2026-12-31').split('-');
  const baseYear = Number(parts[0]) || 2026;
  const baseMonth = (Number(parts[1]) || 12) - 1; // 0-indexed
  const d = new Date(Date.UTC(baseYear, baseMonth + offsetMonths, 1));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function buildAsc340Schedule(
  totalCapitalizedAssetCents,
  benefitPeriodMonths,
  closeDateIso,
) {
  const months = Math.max(1, Math.min(120, Math.round(benefitPeriodMonths)));
  if (totalCapitalizedAssetCents <= 0) {
    return [];
  }

  const baseMonthlyCents = Math.floor(totalCapitalizedAssetCents / months);
  let remainingCents = totalCapitalizedAssetCents;
  const schedule = [];

  for (let i = 0; i < months; i++) {
    const isLast = i === months - 1;
    const amortCents = isLast ? remainingCents : baseMonthlyCents;
    const beginningAssetCents = remainingCents;
    const endingAssetCents = beginningAssetCents - amortCents;
    schedule.push({
      monthIndex: i + 1,
      periodLabel: addMonthsToYearMonth(closeDateIso, i),
      beginningAssetCents,
      amortizationExpenseCents: amortCents,
      endingAssetCents,
    });
    remainingCents = endingAssetCents;
  }

  return schedule;
}

function pushSignedJeLine(
  lines,
  jeId,
  jeDescription,
  date,
  accountNumber,
  accountName,
  signedDebitCents,
  memo,
  department,
) {
  if (signedDebitCents === 0) return;
  if (signedDebitCents > 0) {
    lines.push({
      jeId,
      jeDescription,
      date,
      accountNumber,
      accountName,
      debitCents: signedDebitCents,
      creditCents: 0,
      memo,
      department,
    });
  } else {
    lines.push({
      jeId,
      jeDescription,
      date,
      accountNumber,
      accountName,
      debitCents: 0,
      creditCents: Math.abs(signedDebitCents),
      memo,
      department,
    });
  }
}

export function mergePlanConfig(partial = {}) {
  const baseAsc = DEFAULT_PLAN_CONFIG.asc340;
  const incomingAsc = partial.asc340 || {};
  return {
    ...DEFAULT_PLAN_CONFIG,
    ...partial,
    tiers:
      Array.isArray(partial.tiers) && partial.tiers.length > 0
        ? partial.tiers
        : DEFAULT_PLAN_CONFIG.tiers,
    asc340: {
      ...baseAsc,
      ...incomingAsc,
    },
  };
}

export function runCommissionEngine(
  reps,
  deals,
  inputConfig = DEFAULT_PLAN_CONFIG,
) {
  const config = mergePlanConfig(inputConfig);
  const sortedTiers = sortTiers(config.tiers);
  const coreBaseRatePct = getCoreBaseRatePct(sortedTiers);
  const taxPct = Math.max(0, config.asc340.employerPayrollTaxPct || 0);

  // Build rep lookup
  const repMap = new Map();
  for (const r of reps) {
    repMap.set(r.id, r);
  }

  // Sort deals deterministically by closeDate ascending, then id ascending
  const orderedDeals = [...deals].sort((a, b) => {
    const d = a.closeDate.localeCompare(b.closeDate);
    return d !== 0 ? d : a.id.localeCompare(b.id);
  });

  // Expand deals into per-rep credit entries (handling AE + SDR/SE split)
  const creditsByRep = new Map();
  for (const r of reps) {
    creditsByRep.set(r.id, []);
  }

  let totalClosedAcvCents = 0;
  let totalClawbackAcvCents = 0;

  for (const deal of orderedDeals) {
    const acvCents = Math.max(0, toCents(deal.acvDollars));
    const spiffCents = deal.isClawback
      ? 0
      : Math.max(0, toCents(deal.spiffDollars));

    if (deal.isClawback) {
      totalClawbackAcvCents += acvCents;
    } else {
      totalClosedAcvCents += acvCents;
    }

    const hasValidSplit =
      Boolean(deal.splitRepId) &&
      deal.splitRepId !== deal.aeRepId &&
      deal.splitPct > 0 &&
      repMap.has(deal.splitRepId);

    const clampedSplitPct = hasValidSplit
      ? Math.min(100, Math.max(0, deal.splitPct))
      : 0;

    const splitAcvCents = hasValidSplit
      ? Math.round((acvCents * clampedSplitPct) / 100)
      : 0;
    const aeAcvCents =
      hasValidSplit && config.splitMode === 'shared'
        ? acvCents - splitAcvCents
        : acvCents;

    if (repMap.has(deal.aeRepId)) {
      creditsByRep.get(deal.aeRepId).push({
        deal,
        repId: deal.aeRepId,
        creditRole: 'Primary AE',
        creditedAcvCents: aeAcvCents,
        spiffCents,
      });
    }

    if (hasValidSplit && splitAcvCents > 0) {
      creditsByRep.get(deal.splitRepId).push({
        deal,
        repId: deal.splitRepId,
        creditRole: 'Split SDR/SE',
        creditedAcvCents: splitAcvCents,
        spiffCents: 0,
      });
    }
  }

  const repStatements = [];
  const allDealLines = [];
  const clawbackLines = [];

  let totalTeamQuotaCents = 0;
  let totalBaseCommissionsCents = 0;
  let totalMultiYearUpliftCents = 0;
  let totalRetroactiveTrueUpCents = 0;
  let totalSpiffsCents = 0;
  let totalClawbacksCents = 0;
  let totalDeferredUncollectedCents = 0;
  let totalNewDrawAdvancesCents = 0;
  let totalPriorDrawRecoupedCents = 0;
  let totalNonRecoverableTopUpCents = 0;
  let totalNetRepPayoutCents = 0;
  let totalEmployerPayrollTaxCents = 0;
  let marginalVsRetroactiveDeltaCents = 0;

  let capitalizedCommissionsCents = 0;
  let capitalizedPayrollTaxCents = 0;
  let practicalExpedientExpensedCents = 0;
  let otherImmediateExpensedCents = 0;
  let immediateExpensedTaxCents = 0;

  for (const rep of reps) {
    const quotaCents = Math.max(0, toCents(rep.quotaDollars));
    totalTeamQuotaCents += quotaCents;
    const entries = creditsByRep.get(rep.id) || [];

    // First pass: accumulate closed-won attainment (bookings) & marginal brackets
    let cumulativeAcvCents = 0;
    const tempLines = [];

    for (const entry of entries) {
      const { deal, creditedAcvCents } = entry;
      const deferredUntilCash =
        !deal.isClawback &&
        config.commissionBasis === 'cash_collected' &&
        !deal.paymentCollected;

      if (deal.isClawback) {
        const currentAttainment =
          quotaCents > 0 ? (cumulativeAcvCents / quotaCents) * 100 : 0;
        let clawbackDeductionCents = 0;
        if (
          deal.clawbackOriginalCommissionDollars !== undefined &&
          deal.clawbackOriginalCommissionDollars > 0
        ) {
          const fullOverride = toCents(deal.clawbackOriginalCommissionDollars);
          clawbackDeductionCents =
            entry.creditRole === 'Split SDR/SE'
              ? Math.round((fullOverride * deal.splitPct) / 100)
              : config.splitMode === 'shared' &&
                  deal.splitRepId &&
                  deal.splitPct > 0
                ? fullOverride - Math.round((fullOverride * deal.splitPct) / 100)
                : fullOverride;
        } else {
          clawbackDeductionCents = applyRateCents(
            creditedAcvCents,
            coreBaseRatePct,
          );
        }

        tempLines.push({
          entry,
          priorAttainmentPct: currentAttainment,
          postAttainmentPct: currentAttainment,
          bracketSlices: [],
          marginalBaseCents: 0,
          multiYearMultiplier: 1.0,
          deferredUntilCash: false,
          clawbackDeductionCents,
        });
      } else {
        const priorCents = cumulativeAcvCents;
        const postCents = priorCents + creditedAcvCents;
        const priorAttainmentPct =
          quotaCents > 0 ? (priorCents / quotaCents) * 100 : 0;
        const postAttainmentPct =
          quotaCents > 0 ? (postCents / quotaCents) * 100 : 0;
        const bracketSlices = computeMarginalBrackets(
          priorCents,
          creditedAcvCents,
          quotaCents,
          sortedTiers,
        );
        const marginalBaseCents = bracketSlices.reduce(
          (acc, s) => acc + s.commissionCents,
          0,
        );
        const multiYearMultiplier = getMultiYearMultiplier(
          deal.multiYearTermMonths,
          config,
        );

        cumulativeAcvCents = postCents;
        tempLines.push({
          entry,
          priorAttainmentPct,
          postAttainmentPct,
          bracketSlices,
          marginalBaseCents,
          multiYearMultiplier,
          deferredUntilCash,
          clawbackDeductionCents: 0,
        });
      }
    }

    const finalAttainmentPct =
      quotaCents > 0 ? (cumulativeAcvCents / quotaCents) * 100 : 0;
    const finalTier = findTierForAttainment(finalAttainmentPct, sortedTiers);

    let repBaseCommissionCents = 0;
    let repMultiYearUpliftCents = 0;
    let repRetroTrueUpCents = 0;
    let repSpiffsCents = 0;
    let repClawbacksCents = 0;
    let repDeferredUncollectedCents = 0;
    let repHypotheticalRetroDeltaCents = 0;
    let repPayrollTaxCents = 0;

    const dealLines = [];

    for (const item of tempLines) {
      const { entry, bracketSlices, marginalBaseCents, multiYearMultiplier } =
        item;
      const { deal, creditedAcvCents, spiffCents } = entry;
      const discountFlagged = deal.discountPct > config.discountGuardrailPct;

      if (deal.isClawback) {
        const clawCents = item.clawbackDeductionCents;
        repClawbacksCents += clawCents;

        const isPracticalExpedient =
          config.asc340.practicalExpedientEnabled &&
          deal.multiYearTermMonths <= 12 &&
          config.asc340.benefitPeriodMonths <= 12;
        const reverseFromCap = config.asc340.enabled && !isPracticalExpedient;

        const taxOnClaw = applyRateCents(clawCents, taxPct);
        const capComm = reverseFromCap ? -clawCents : 0;
        const capTax =
          reverseFromCap && config.asc340.includePayrollTaxInCapitalization
            ? -taxOnClaw
            : 0;
        const expComm = reverseFromCap ? 0 : -clawCents;
        const expTax =
          reverseFromCap && config.asc340.includePayrollTaxInCapitalization
            ? 0
            : -taxOnClaw;

        capitalizedCommissionsCents += capComm;
        capitalizedPayrollTaxCents += capTax;
        if (isPracticalExpedient) {
          practicalExpedientExpensedCents += expComm;
        } else {
          otherImmediateExpensedCents += expComm;
        }
        immediateExpensedTaxCents += expTax;
        repPayrollTaxCents += capTax + expTax;

        const auditLine = {
          dealId: deal.id,
          closeDate: deal.closeDate,
          accountName: deal.accountName,
          repId: rep.id,
          repName: rep.name,
          creditRole: entry.creditRole,
          acvCents: toCents(deal.acvDollars),
          creditedAcvCents,
          multiYearTermMonths: deal.multiYearTermMonths,
          multiYearMultiplier: 1.0,
          discountPct: deal.discountPct,
          discountFlagged,
          isClawback: true,
          paymentCollected: deal.paymentCollected,
          deferredUntilCash: false,
          priorAttainmentPct: item.priorAttainmentPct,
          postAttainmentPct: item.postAttainmentPct,
          bracketSlices: [],
          baseCommissionCents: 0,
          multiYearUpliftCents: 0,
          retroactiveTrueUpCents: 0,
          spiffCents: 0,
          clawbackDeductionCents: clawCents,
          netDealCommissionCents: -clawCents,
          effectiveRatePct:
            creditedAcvCents > 0 ? -(clawCents / creditedAcvCents) * 100 : 0,
          asc340Eligible: reverseFromCap,
          asc340Treatment: 'CLAWBACK_REVERSAL',
          capitalizedCommissionCents: capComm,
          capitalizedPayrollTaxCents: capTax,
          expensedCommissionCents: expComm,
          expensedPayrollTaxCents: expTax,
        };

        dealLines.push(auditLine);
        allDealLines.push(auditLine);
        clawbackLines.push(auditLine);
        continue;
      }

      // Compute hypothetical retroactive vs marginal on this deal
      const retroBaseCents = applyRateCents(
        creditedAcvCents,
        finalTier.ratePct,
      );
      const marginalWithMultiYear = Math.round(
        marginalBaseCents * multiYearMultiplier,
      );
      const retroWithMultiYear = Math.round(
        retroBaseCents * multiYearMultiplier,
      );

      const isRetroMode = config.acceleratorMode === 'retroactive';
      const activeBaseCents = marginalBaseCents;
      const activeRetroTrueUpCents = isRetroMode
        ? retroBaseCents - marginalBaseCents
        : 0;
      const activePreMultiYear = activeBaseCents + activeRetroTrueUpCents;
      const activeTotalWithMultiYear = Math.round(
        activePreMultiYear * multiYearMultiplier,
      );
      const activeMultiYearUpliftCents =
        activeTotalWithMultiYear - activePreMultiYear;

      if (item.deferredUntilCash) {
        repDeferredUncollectedCents += activeTotalWithMultiYear + spiffCents;
        const auditLine = {
          dealId: deal.id,
          closeDate: deal.closeDate,
          accountName: deal.accountName,
          repId: rep.id,
          repName: rep.name,
          creditRole: entry.creditRole,
          acvCents: toCents(deal.acvDollars),
          creditedAcvCents,
          multiYearTermMonths: deal.multiYearTermMonths,
          multiYearMultiplier,
          discountPct: deal.discountPct,
          discountFlagged,
          isClawback: false,
          paymentCollected: false,
          deferredUntilCash: true,
          priorAttainmentPct: item.priorAttainmentPct,
          postAttainmentPct: item.postAttainmentPct,
          bracketSlices,
          baseCommissionCents: activeBaseCents,
          multiYearUpliftCents: activeMultiYearUpliftCents,
          retroactiveTrueUpCents: activeRetroTrueUpCents,
          spiffCents,
          clawbackDeductionCents: 0,
          netDealCommissionCents: 0,
          effectiveRatePct:
            creditedAcvCents > 0
              ? (activeTotalWithMultiYear / creditedAcvCents) * 100
              : 0,
          asc340Eligible: false,
          asc340Treatment: 'DEFERRED_PENDING_CASH',
          capitalizedCommissionCents: 0,
          capitalizedPayrollTaxCents: 0,
          expensedCommissionCents: 0,
          expensedPayrollTaxCents: 0,
        };
        dealLines.push(auditLine);
        allDealLines.push(auditLine);
        continue;
      }

      repHypotheticalRetroDeltaCents +=
        retroWithMultiYear - marginalWithMultiYear;
      repBaseCommissionCents += activeBaseCents;
      repMultiYearUpliftCents += activeMultiYearUpliftCents;
      repRetroTrueUpCents += activeRetroTrueUpCents;
      repSpiffsCents += spiffCents;

      // ASC 340-40 Capitalization vs. Practical Expedient classification:
      // ASC 340-40-25-4 practical expedient allows immediate expensing if amortization period <= 12 months.
      const effectiveContractAmortMonths =
        config.asc340.practicalExpedientEnabled && deal.multiYearTermMonths <= 12
          ? Math.min(deal.multiYearTermMonths, config.asc340.benefitPeriodMonths)
          : config.asc340.benefitPeriodMonths;
      const qualifiesForPracticalExpedient =
        config.asc340.practicalExpedientEnabled &&
        effectiveContractAmortMonths <= 12;
      const shouldCapitalize =
        config.asc340.enabled && !qualifiesForPracticalExpedient;

      const dealIncrementalCommCents = activeTotalWithMultiYear;
      const dealTaxCents = applyRateCents(dealIncrementalCommCents, taxPct);
      const spiffTaxCents = applyRateCents(spiffCents, taxPct);

      const capComm = shouldCapitalize ? dealIncrementalCommCents : 0;
      const capTax =
        shouldCapitalize && config.asc340.includePayrollTaxInCapitalization
          ? dealTaxCents
          : 0;
      const expComm =
        (shouldCapitalize ? 0 : dealIncrementalCommCents) + spiffCents;
      const expTax =
        (shouldCapitalize && config.asc340.includePayrollTaxInCapitalization
          ? 0
          : dealTaxCents) + spiffTaxCents;

      capitalizedCommissionsCents += capComm;
      capitalizedPayrollTaxCents += capTax;
      if (!shouldCapitalize && qualifiesForPracticalExpedient) {
        practicalExpedientExpensedCents += dealIncrementalCommCents;
        otherImmediateExpensedCents += spiffCents;
      } else {
        otherImmediateExpensedCents += expComm;
      }
      immediateExpensedTaxCents += expTax;
      repPayrollTaxCents += capTax + expTax;

      const auditLine = {
        dealId: deal.id,
        closeDate: deal.closeDate,
        accountName: deal.accountName,
        repId: rep.id,
        repName: rep.name,
        creditRole: entry.creditRole,
        acvCents: toCents(deal.acvDollars),
        creditedAcvCents,
        multiYearTermMonths: deal.multiYearTermMonths,
        multiYearMultiplier,
        discountPct: deal.discountPct,
        discountFlagged,
        isClawback: false,
        paymentCollected: deal.paymentCollected,
        deferredUntilCash: false,
        priorAttainmentPct: item.priorAttainmentPct,
        postAttainmentPct: item.postAttainmentPct,
        bracketSlices,
        baseCommissionCents: activeBaseCents,
        multiYearUpliftCents: activeMultiYearUpliftCents,
        retroactiveTrueUpCents: activeRetroTrueUpCents,
        spiffCents,
        clawbackDeductionCents: 0,
        netDealCommissionCents: dealIncrementalCommCents + spiffCents,
        effectiveRatePct:
          creditedAcvCents > 0
            ? (dealIncrementalCommCents / creditedAcvCents) * 100
            : 0,
        asc340Eligible: shouldCapitalize,
        asc340Treatment: shouldCapitalize
          ? 'CAPITALIZE_ASC_340_40'
          : qualifiesForPracticalExpedient
            ? 'EXPENSE_PRACTICAL_EXPEDIENT'
            : 'EXPENSE_IMMEDIATE',
        capitalizedCommissionCents: capComm,
        capitalizedPayrollTaxCents: capTax,
        expensedCommissionCents: expComm,
        expensedPayrollTaxCents: expTax,
      };

      dealLines.push(auditLine);
      allDealLines.push(auditLine);
    }

    // Draw & Clawback Settlement Math (Exact Cent Identity)
    const grossEarnedBeforeDrawCents =
      repBaseCommissionCents +
      repMultiYearUpliftCents +
      repRetroTrueUpCents +
      repSpiffsCents -
      repClawbacksCents;

    const drawFloorCents =
      rep.drawType === 'none' ? 0 : Math.max(0, toCents(rep.drawAmountDollars));
    const priorDrawBalanceCents = Math.max(
      0,
      toCents(rep.priorDrawBalanceDollars),
    );

    let newDrawAdvanceCents = 0;
    let priorDrawRecoupedCents = 0;
    let nonRecoverableDrawTopUpCents = 0;

    if (rep.drawType === 'recoverable') {
      if (grossEarnedBeforeDrawCents < drawFloorCents) {
        newDrawAdvanceCents = drawFloorCents - grossEarnedBeforeDrawCents;
      } else {
        const excessAboveFloor = grossEarnedBeforeDrawCents - drawFloorCents;
        priorDrawRecoupedCents = Math.min(
          priorDrawBalanceCents,
          excessAboveFloor,
        );
      }
    } else if (rep.drawType === 'non_recoverable') {
      if (grossEarnedBeforeDrawCents < drawFloorCents) {
        nonRecoverableDrawTopUpCents =
          drawFloorCents - grossEarnedBeforeDrawCents;
      }
      // Non-recoverable draw top-up is NOT incremental to obtaining a contract -> expense to 6150
      if (nonRecoverableDrawTopUpCents > 0) {
        const topUpTax = applyRateCents(nonRecoverableDrawTopUpCents, taxPct);
        otherImmediateExpensedCents += nonRecoverableDrawTopUpCents;
        immediateExpensedTaxCents += topUpTax;
        repPayrollTaxCents += topUpTax;
      }
    } else {
      // No draw: if prior draw balance exists, recoup against positive earnings; if negative earnings (clawback), record receivable
      if (grossEarnedBeforeDrawCents < 0) {
        newDrawAdvanceCents = -grossEarnedBeforeDrawCents;
      } else if (priorDrawBalanceCents > 0) {
        priorDrawRecoupedCents = Math.min(
          priorDrawBalanceCents,
          grossEarnedBeforeDrawCents,
        );
      }
    }

    const endingDrawBalanceCents =
      rep.drawType === 'non_recoverable'
        ? 0
        : priorDrawBalanceCents + newDrawAdvanceCents - priorDrawRecoupedCents;

    const netCashPayoutCents =
      grossEarnedBeforeDrawCents +
      newDrawAdvanceCents +
      nonRecoverableDrawTopUpCents -
      priorDrawRecoupedCents;

    const marginalOnlyNetPayoutCents =
      config.acceleratorMode === 'marginal'
        ? netCashPayoutCents
        : netCashPayoutCents - repRetroTrueUpCents;

    totalBaseCommissionsCents += repBaseCommissionCents;
    totalMultiYearUpliftCents += repMultiYearUpliftCents;
    totalRetroactiveTrueUpCents += repRetroTrueUpCents;
    totalSpiffsCents += repSpiffsCents;
    totalClawbacksCents += repClawbacksCents;
    totalDeferredUncollectedCents += repDeferredUncollectedCents;
    totalNewDrawAdvancesCents += newDrawAdvanceCents;
    totalPriorDrawRecoupedCents += priorDrawRecoupedCents;
    totalNonRecoverableTopUpCents += nonRecoverableDrawTopUpCents;
    totalNetRepPayoutCents += netCashPayoutCents;
    totalEmployerPayrollTaxCents += repPayrollTaxCents;
    marginalVsRetroactiveDeltaCents += repHypotheticalRetroDeltaCents;

    repStatements.push({
      rep,
      quotaCents,
      totalCreditedAcvCents: cumulativeAcvCents,
      attainmentPct: finalAttainmentPct,
      highestTierLabel: finalTier.label,
      retroactiveRatePct: finalTier.ratePct,
      dealCount: dealLines.filter((d) => !d.isClawback).length,
      clawbackCount: dealLines.filter((d) => d.isClawback).length,
      baseCommissionCents: repBaseCommissionCents,
      multiYearUpliftCents: repMultiYearUpliftCents,
      retroactiveTrueUpCents: repRetroTrueUpCents,
      spiffsCents: repSpiffsCents,
      clawbacksCents: repClawbacksCents,
      deferredUncollectedCents: repDeferredUncollectedCents,
      grossEarnedBeforeDrawCents,
      drawType: rep.drawType,
      drawFloorCents,
      priorDrawBalanceCents,
      newDrawAdvanceCents,
      priorDrawRecoupedCents,
      nonRecoverableDrawTopUpCents,
      endingDrawBalanceCents,
      netCashPayoutCents,
      employerPayrollTaxCents: repPayrollTaxCents,
      marginalOnlyNetPayoutCents,
      retroactiveComparisonDeltaCents: repHypotheticalRetroDeltaCents,
      dealLines,
    });
  }

  // ASC 340-40 Capitalized Asset & Amortization Schedule
  const totalCapitalizedAssetCents =
    capitalizedCommissionsCents + capitalizedPayrollTaxCents;
  const totalImmediateExpenseCents =
    practicalExpedientExpensedCents +
    otherImmediateExpensedCents +
    immediateExpensedTaxCents;

  const schedule = config.asc340.enabled
    ? buildAsc340Schedule(
        Math.max(0, totalCapitalizedAssetCents),
        config.asc340.benefitPeriodMonths,
        config.closeDate,
      )
    : [];

  const monthsToAmortizeNow = Math.max(
    0,
    Math.min(
      schedule.length,
      Math.round(config.asc340.amortizeMonthsInCurrentClose || 1),
    ),
  );
  const currentPeriodAmortizationCents = schedule
    .slice(0, monthsToAmortizeNow)
    .reduce((acc, m) => acc + m.amortizationExpenseCents, 0);
  const monthlyAmortizationRunRateCents =
    schedule.length > 0 ? schedule[0].amortizationExpenseCents : 0;
  const endingDeferredAssetCents = Math.max(
    0,
    totalCapitalizedAssetCents - currentPeriodAmortizationCents,
  );

  const asc340 = {
    enabled: config.asc340.enabled,
    benefitPeriodMonths: config.asc340.benefitPeriodMonths,
    practicalExpedientEnabled: config.asc340.practicalExpedientEnabled,
    employerPayrollTaxPct: taxPct,
    includePayrollTaxInCapitalization:
      config.asc340.includePayrollTaxInCapitalization,
    amortizeMonthsInCurrentClose: monthsToAmortizeNow,
    capitalizedCommissionsCents,
    capitalizedPayrollTaxCents,
    totalCapitalizedAssetCents,
    practicalExpedientExpensedCents,
    otherImmediateExpensedCents,
    immediateExpensedTaxCents,
    totalImmediateExpenseCents,
    monthlyAmortizationRunRateCents,
    currentPeriodAmortizationCents,
    endingDeferredAssetCents,
    schedule,
  };

  // Build Balanced Month-End / Q4 Close ERP Adjusting Journal Entries (Debit === Credit to $0.00)
  const journalEntries = [];
  const je1Id = 'JE-COMM-01';
  const je1Desc = `${config.periodLabel} Commission Accrual, ASC 340-40 Capitalization & Draw Settlement`;

  pushSignedJeLine(
    journalEntries,
    je1Id,
    je1Desc,
    config.closeDate,
    '1450',
    'Capitalized Deferred Commissions — ASC 340-40',
    totalCapitalizedAssetCents,
    `Incremental commissions (${formatCurrency(
      capitalizedCommissionsCents,
    )}) + capitalized payroll tax (${formatCurrency(
      capitalizedPayrollTaxCents,
    )}) amortized over ${config.asc340.benefitPeriodMonths}m`,
    'Sales & Marketing',
  );

  pushSignedJeLine(
    journalEntries,
    je1Id,
    je1Desc,
    config.closeDate,
    '6150',
    'Commission Expense',
    totalImmediateExpenseCents,
    `Practical expedient <=12m (${formatCurrency(
      practicalExpedientExpensedCents,
    )}), SPIFFs/non-rec draws (${formatCurrency(
      otherImmediateExpensedCents,
    )}) & expensed payroll tax (${formatCurrency(immediateExpensedTaxCents)})`,
    'Sales & Marketing',
  );

  if (totalNewDrawAdvancesCents > 0) {
    journalEntries.push({
      jeId: je1Id,
      jeDescription: je1Desc,
      date: config.closeDate,
      accountNumber: '1180',
      accountName: 'Draw Receivable',
      debitCents: totalNewDrawAdvancesCents,
      creditCents: 0,
      memo: 'Recoverable ramp draw advances / clawback receivables due from reps',
      department: 'Sales & Marketing',
    });
  }

  if (totalPriorDrawRecoupedCents > 0) {
    journalEntries.push({
      jeId: je1Id,
      jeDescription: je1Desc,
      date: config.closeDate,
      accountNumber: '1180',
      accountName: 'Draw Receivable',
      debitCents: 0,
      creditCents: totalPriorDrawRecoupedCents,
      memo: 'Prior recoverable draw balance recouped against earned commissions',
      department: 'Sales & Marketing',
    });
  }

  if (totalNetRepPayoutCents !== 0) {
    pushSignedJeLine(
      journalEntries,
      je1Id,
      je1Desc,
      config.closeDate,
      '2120',
      'Accrued Commissions Payable',
      -totalNetRepPayoutCents,
      `Net commission payout accrued for ${config.periodLabel} payroll run`,
      'Sales & Marketing',
    );
  }

  if (totalEmployerPayrollTaxCents !== 0) {
    pushSignedJeLine(
      journalEntries,
      je1Id,
      je1Desc,
      config.closeDate,
      '2125',
      'Accrued Employer Payroll Taxes Payable',
      -totalEmployerPayrollTaxCents,
      `Employer FICA/payroll tax accrual (${taxPct.toFixed(2)}%) on earned commissions`,
      'Sales & Marketing',
    );
  }

  // JE #2: ASC 340-40 Deferred Commission Amortization
  if (currentPeriodAmortizationCents > 0) {
    const je2Id = 'JE-COMM-02';
    const je2Desc = `${config.periodLabel} ASC 340-40 Deferred Commission Amortization (${monthsToAmortizeNow} mo)`;
    journalEntries.push({
      jeId: je2Id,
      jeDescription: je2Desc,
      date: config.closeDate,
      accountNumber: '6155',
      accountName: 'Amortization of Deferred Commissions',
      debitCents: currentPeriodAmortizationCents,
      creditCents: 0,
      memo: `Straight-line ASC 340-40 amortization (${monthsToAmortizeNow}/${config.asc340.benefitPeriodMonths} months)`,
      department: 'Sales & Marketing',
    });
    journalEntries.push({
      jeId: je2Id,
      jeDescription: je2Desc,
      date: config.closeDate,
      accountNumber: '1450',
      accountName: 'Capitalized Deferred Commissions — ASC 340-40',
      debitCents: 0,
      creditCents: currentPeriodAmortizationCents,
      memo: 'Accumulated amortization credit against ASC 340-40 contract asset',
      department: 'Sales & Marketing',
    });
  }

  const totalDebitsCents = journalEntries.reduce(
    (sum, line) => sum + line.debitCents,
    0,
  );
  const totalCreditsCents = journalEntries.reduce(
    (sum, line) => sum + line.creditCents,
    0,
  );
  const balanceVarianceCents = totalDebitsCents - totalCreditsCents;

  const netBookingsAcvCents = totalClosedAcvCents - totalClawbackAcvCents;
  const teamAttainmentPct =
    totalTeamQuotaCents > 0
      ? (totalClosedAcvCents / totalTeamQuotaCents) * 100
      : 0;

  return {
    companyName: config.companyName,
    periodLabel: config.periodLabel,
    closeDate: config.closeDate,
    acceleratorMode: config.acceleratorMode,
    commissionBasis: config.commissionBasis,
    splitMode: config.splitMode,
    totalClosedAcvCents,
    totalClawbackAcvCents,
    netBookingsAcvCents,
    totalTeamQuotaCents,
    teamAttainmentPct,
    totalBaseCommissionsCents,
    totalMultiYearUpliftCents,
    totalRetroactiveTrueUpCents,
    totalSpiffsCents,
    totalClawbacksCents,
    totalDeferredUncollectedCents,
    totalNewDrawAdvancesCents,
    totalPriorDrawRecoupedCents,
    totalNonRecoverableTopUpCents,
    totalNetRepPayoutCents,
    totalEmployerPayrollTaxCents,
    totalCashOutlayWithTaxCents:
      totalNetRepPayoutCents + totalEmployerPayrollTaxCents,
    marginalVsRetroactiveDeltaCents,
    repStatements,
    allDealLines,
    clawbackLines,
    asc340,
    journalEntries,
    totalDebitsCents,
    totalCreditsCents,
    isBalanced: balanceVarianceCents === 0,
    balanceVarianceCents,
  };
}
