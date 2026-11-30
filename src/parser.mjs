import { DEFAULT_PLAN_CONFIG, mergePlanConfig } from './engine.mjs';

function splitCsvLine(line, delimiter) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNumber(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const cleaned = String(val)
    .replace(/[$,%\s,]/g, '')
    .replace(/[()]/g, (m) => (m === '(' ? '-' : ''));
  if (cleaned === '') return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (
    ['true', 'yes', 'y', '1', 'paid', 'collected', 'clawback', 'churned'].includes(
      s,
    )
  ) {
    return true;
  }
  if (['false', 'no', 'n', '0', 'unpaid', 'pending', 'open'].includes(s)) {
    return false;
  }
  return fallback;
}

function normalizeHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function findColumn(headers, aliases) {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx !== -1) return idx;
  }
  for (const alias of aliases) {
    const idx = headers.findIndex((h) => h.includes(alias));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Parses Salesforce Opportunity / HubSpot Closed-Won Deal CSV or TSV exports
 * 100% locally. Auto-maps common CRM column headers and creates any unrecognized
 * AE/SDR reps with sensible default quotas.
 */
export function parseDealsCsvOrTsv(rawText, existingReps = []) {
  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      deals: [],
      newReps: [],
      allReps: [...existingReps],
      warnings: ['CSV/TSV requires a header row and at least one deal row.'],
    };
  }

  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length
      ? '\t'
      : ',';

  const rawHeaders = splitCsvLine(firstLine, delimiter);
  const normHeaders = rawHeaders.map(normalizeHeader);

  const idIdx = findColumn(normHeaders, [
    'dealid',
    'opportunityid',
    'oppid',
    'id',
    'recordid',
  ]);
  const dateIdx = findColumn(normHeaders, [
    'closedate',
    'date',
    'closed',
    'dealclosedate',
  ]);
  const acctIdx = findColumn(normHeaders, [
    'accountname',
    'account',
    'dealname',
    'opportunityname',
    'company',
    'customer',
  ]);
  const aeIdx = findColumn(normHeaders, [
    'aerepid',
    'aerep',
    'ae',
    'owner',
    'dealowner',
    'opportunityowner',
    'rep',
    'salesrep',
    'repname',
  ]);
  const splitRepIdx = findColumn(normHeaders, [
    'splitrepid',
    'splitrep',
    'sdr',
    'se',
    'overlayrep',
    'sdrname',
    'splitowner',
  ]);
  const splitPctIdx = findColumn(normHeaders, [
    'splitpct',
    'split',
    'sdrsplit',
    'splitpercent',
  ]);
  const acvIdx = findColumn(normHeaders, [
    'acvdollars',
    'acv',
    'arr',
    'amount',
    'dealvalue',
    'bookings',
  ]);
  const termIdx = findColumn(normHeaders, [
    'multiyeartermmonths',
    'termmonths',
    'termmths',
    'term',
    'contractmonths',
    'contractterm',
  ]);
  const discIdx = findColumn(normHeaders, [
    'discountpct',
    'discountpercent',
    'discount',
  ]);
  const clawIdx = findColumn(normHeaders, [
    'isclawback',
    'clawback',
    'churnclawback',
    'churn',
  ]);
  const clawOrigCommIdx = findColumn(normHeaders, [
    'clawbackoriginalcommissiondollars',
    'clawbackoriginalcommission',
    'clawbackcommission',
    'originalcommission',
  ]);
  const paidIdx = findColumn(normHeaders, [
    'paymentcollected',
    'collected',
    'paid',
    'cashcollected',
  ]);
  const spiffIdx = findColumn(normHeaders, ['spiffdollars', 'spiff', 'bonus']);

  if (acvIdx === -1) {
    return {
      deals: [],
      newReps: [],
      allReps: [...existingReps],
      warnings: [
        'Could not locate an ACV / ARR / Amount column. Include a header named ACV, ARR, or Amount.',
      ],
    };
  }

  const repByNameOrId = new Map();
  for (const r of existingReps) {
    repByNameOrId.set(r.id.toLowerCase(), r);
    repByNameOrId.set(r.name.toLowerCase(), r);
  }

  const newReps = [];
  const ensureRep = (rawName, defaultRole) => {
    const clean = String(rawName || '').trim();
    if (!clean) return existingReps[0]?.id || 'rep-imported-1';
    const found = repByNameOrId.get(clean.toLowerCase());
    if (found) return found.id;
    const slugId = `rep-${clean
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24)}-${newReps.length + 1}`;
    const created = {
      id: slugId,
      name: clean,
      role: defaultRole,
      quotaDollars: defaultRole === 'SDR' ? 120000 : 200000,
      baseSalaryDollars: defaultRole === 'SDR' ? 65000 : 110000,
      variableOteDollars: defaultRole === 'SDR' ? 35000 : 110000,
      drawType: 'none',
      drawAmountDollars: 0,
      priorDrawBalanceDollars: 0,
    };
    repByNameOrId.set(clean.toLowerCase(), created);
    repByNameOrId.set(slugId, created);
    newReps.push(created);
    return slugId;
  };

  const deals = [];
  const warnings = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const acv = parseNumber(cols[acvIdx], NaN);
    if (!Number.isFinite(acv) || acv === 0) {
      warnings.push(`Skipped row ${i + 1}: invalid or zero ACV amount.`);
      continue;
    }

    const rawId = idIdx >= 0 ? cols[idIdx] : '';
    const rawDate = dateIdx >= 0 ? cols[dateIdx] : '';
    const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : '2026-12-15';
    const accountName =
      (acctIdx >= 0 ? cols[acctIdx] : '') || `Imported Account #${i}`;
    const aeRaw = aeIdx >= 0 ? cols[aeIdx] : '';
    const aeRepId = ensureRep(
      aeRaw || existingReps[0]?.name || 'Imported AE',
      'AE',
    );

    const splitRaw = splitRepIdx >= 0 ? cols[splitRepIdx] : '';
    const splitPct =
      splitPctIdx >= 0
        ? parseNumber(cols[splitPctIdx], 0)
        : splitRaw
          ? 15
          : 0;
    const splitRepId = splitRaw && splitPct > 0 ? ensureRep(splitRaw, 'SDR') : '';

    const rawTerm = termIdx >= 0 ? parseNumber(cols[termIdx], 12) : 12;
    const multiYearTermMonths =
      rawTerm <= 5 && rawTerm > 0
        ? rawTerm * 12
        : Math.max(1, Math.round(rawTerm));
    const discountPct =
      discIdx >= 0 ? Math.max(0, parseNumber(cols[discIdx], 0)) : 0;
    const isClawback =
      acv < 0 || (clawIdx >= 0 ? parseBool(cols[clawIdx], false) : false);
    const rawClawOrigComm =
      clawOrigCommIdx >= 0 ? parseNumber(cols[clawOrigCommIdx], NaN) : NaN;
    const paymentCollected =
      paidIdx >= 0 ? parseBool(cols[paidIdx], true) : !isClawback;
    const spiffDollars =
      spiffIdx >= 0 ? Math.max(0, parseNumber(cols[spiffIdx], 0)) : 0;

    const deal = {
      id: rawId || `CSV-${1000 + i}`,
      closeDate: isoDate,
      accountName,
      aeRepId,
      splitRepId,
      splitPct: splitRepId ? Math.min(100, Math.max(0, splitPct)) : 0,
      acvDollars: Math.abs(acv),
      multiYearTermMonths,
      discountPct,
      isClawback,
      paymentCollected,
      spiffDollars,
    };

    if (Number.isFinite(rawClawOrigComm) && rawClawOrigComm > 0) {
      deal.clawbackOriginalCommissionDollars = rawClawOrigComm;
    }

    deals.push(deal);
  }

  return {
    deals,
    newReps,
    allReps: [...existingReps, ...newReps],
    warnings,
  };
}

const VALID_ACCELERATOR_MODES = new Set(['marginal', 'retroactive']);
const VALID_COMMISSION_BASES = new Set(['bookings', 'cash_collected']);
const VALID_SPLIT_MODES = new Set(['overlay', 'shared']);
const VALID_DRAW_TYPES = new Set(['none', 'recoverable', 'non_recoverable']);

/**
 * Parses a plan.json file specifying commission plan rules, tiers, ASC 340-40 settings,
 * and optional rep roster (with quotas and draw configurations).
 */
export function parsePlanJson(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid plan JSON: ${err.message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Plan JSON must be a JSON object.');
  }

  const { reps: rawReps, ...planFields } = parsed;
  const config = mergePlanConfig(planFields);

  if (!VALID_ACCELERATOR_MODES.has(config.acceleratorMode)) {
    throw new RangeError(
      `Invalid acceleratorMode "${config.acceleratorMode}". Expected "marginal" or "retroactive".`,
    );
  }
  if (!VALID_COMMISSION_BASES.has(config.commissionBasis)) {
    throw new RangeError(
      `Invalid commissionBasis "${config.commissionBasis}". Expected "bookings" or "cash_collected".`,
    );
  }
  if (!VALID_SPLIT_MODES.has(config.splitMode)) {
    throw new RangeError(
      `Invalid splitMode "${config.splitMode}". Expected "overlay" or "shared".`,
    );
  }

  const reps = Array.isArray(rawReps)
    ? rawReps.map((r, idx) => {
        const drawType = r.drawType || 'none';
        if (!VALID_DRAW_TYPES.has(drawType)) {
          throw new RangeError(
            `Invalid drawType "${drawType}" for rep "${r.name || r.id || idx}". Expected "none", "recoverable", or "non_recoverable".`,
          );
        }
        return {
          id: String(r.id || `rep-${idx + 1}`),
          name: String(r.name || r.id || `Rep ${idx + 1}`),
          role: String(r.role || 'AE'),
          quotaDollars: Number(r.quotaDollars) || 0,
          baseSalaryDollars: Number(r.baseSalaryDollars) || 0,
          variableOteDollars: Number(r.variableOteDollars) || 0,
          drawType,
          drawAmountDollars: Number(r.drawAmountDollars) || 0,
          priorDrawBalanceDollars: Number(r.priorDrawBalanceDollars) || 0,
        };
      })
    : [];

  return {
    config: {
      ...DEFAULT_PLAN_CONFIG,
      ...config,
      asc340: {
        ...DEFAULT_PLAN_CONFIG.asc340,
        ...config.asc340,
      },
    },
    reps,
  };
}
