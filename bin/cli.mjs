#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PLAN_CONFIG,
  formatAsc340Csv,
  formatAsc340Markdown,
  formatCalculationCsv,
  formatCalculationMarkdown,
  formatJournalEntriesCsv,
  formatJournalEntriesMarkdown,
  mergePlanConfig,
  normalizeErpFormat,
  parseDealsCsvOrTsv,
  parsePlanJson,
  runCommissionEngine,
} from '../src/index.mjs';

const VERSION = '1.0.0';

function printHelp() {
  console.log(`sales-commission-asc340 v${VERSION}
Zero-dependency, 100% offline Node.js CLI for SaaS sales commission calculations,
marginal bracket vs. retroactive cliff quota accelerators, multi-year multipliers,
SDR/SE split credits, recoverable/non-recoverable draws, 90-day churn clawbacks,
cash-collected deferrals, ASC 340-40 deferred commission capitalization & amortization,
and balanced QBO / Xero / NetSuite ERP close journal entries (DR === CR to $0.00).

USAGE:
  sales-commission-asc340 <command> <deals.csv> [options]

COMMANDS:
  calculate <deals.csv>         Compute rep statements, marginal/retroactive quota accelerators,
                                multi-year uplift, SDR/SE splits, draws, clawbacks & deferrals
  asc340 <deals.csv>            Compute ASC 340-40 deferred commission capitalization asset,
                                employer FICA burden, <=12m practical expedient & amortization schedule
  je <deals.csv>                Generate balanced close ERP journal entries (DR === CR to $0.00)
                                in QuickBooks Online, Xero, or NetSuite CSV format

PLAN & RULE OPTIONS (all commands):
  --plan <plan.json>            JSON plan config + rep roster (quotas, draws, tiers, ASC 340-40)
  --accelerator <mode>          marginal | retroactive (overrides plan.json)
  --basis <basis>               bookings | cash_collected (overrides plan.json)
  --split-mode <mode>           overlay | shared (overrides plan.json)
  --practical-expedient         Enable <=12m practical expedient (ASC 340-40-25-4)
  --no-practical-expedient      Disable <=12m practical expedient (capitalize <=12m deals too)
  --asc340                      Enable ASC 340-40 capitalization (default: true)
  --no-asc340                   Disable ASC 340-40 capitalization (expense 100% to 6150)
  --benefit-months <N>          Customer benefit amortization period in months (default: 36)
  --fica-pct <N>                Employer FICA / payroll tax % (default: 7.65)
  --include-fica-cap            Capitalize employer FICA alongside incremental commissions
  --no-include-fica-cap         Expense employer FICA immediately to 6150
  --amort-months <N>            Months to amortize in current close JE-COMM-02 (default: 1)
  --company <name>              Company / entity name override
  --period <label>              Close period label override (e.g., "2026 Q4 (Oct–Dec)")
  --close-date <YYYY-MM-DD>     Close date override (default: "2026-12-31")

COMMAND-SPECIFIC OPTIONS:
  --format <fmt>                calculate/asc340: markdown | json | csv (default: "markdown")
                                je: csv | markdown | json (default: "csv")
  --view <deals|reps>           CSV view for calculate --format csv (default: "deals")
  --full-schedule               Print all amortization months in asc340 markdown output
  --erp <qbo|xero|netsuite>     Target ERP CSV format for je command (default: "qbo")
  --fail-on-variance            Exit with code 2 if JE Debit/Credit variance != $0.00 (CI gate)

COMMON OPTIONS:
  -o, --output <path>           Write output to file instead of stdout
  -h, --help                    Show help
  -v, --version                 Show version

EXAMPLES:
  sales-commission-asc340 calculate samples/deals.csv --plan samples/plan.json
  sales-commission-asc340 calculate samples/deals.csv --plan samples/plan.json --accelerator retroactive
  sales-commission-asc340 calculate samples/deals.csv --plan samples/plan.json --basis cash_collected --format json
  sales-commission-asc340 asc340 samples/deals.csv --plan samples/plan.json --full-schedule
  sales-commission-asc340 asc340 samples/deals.csv --plan samples/plan.json --no-practical-expedient --format csv
  sales-commission-asc340 je samples/deals.csv --plan samples/plan.json --erp qbo
  sales-commission-asc340 je samples/deals.csv --plan samples/plan.json --erp xero -o out/xero_je.csv
  sales-commission-asc340 je samples/deals.csv --plan samples/plan.json --erp netsuite --format markdown`);
}

function parseBoolOption(val, defaultVal) {
  if (val === undefined) return defaultVal;
  if (typeof val === 'boolean') return val;
  const s = String(val).toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  throw new RangeError(`Invalid boolean value "${val}". Expected true or false.`);
}

function parseNumberOption(val, flagName) {
  const n = Number(val);
  if (!Number.isFinite(n)) {
    throw new RangeError(`Invalid numeric value "${val}" for --${flagName}.`);
  }
  return n;
}

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  const booleanKeys = new Set([
    'help',
    'version',
    'practical-expedient',
    'no-practical-expedient',
    'asc340',
    'no-asc340',
    'include-fica-cap',
    'no-include-fica-cap',
    'full-schedule',
    'fail-on-variance',
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      flags.help = true;
    } else if (token === '-v' || token === '--version') {
      flags.version = true;
    } else if (token === '-o' || token === '--output') {
      flags.output = argv[++i];
    } else if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (booleanKeys.has(key)) {
          if (
            next !== undefined &&
            ['true', 'false', '1', '0', 'yes', 'no'].includes(
              next.toLowerCase(),
            )
          ) {
            flags[key] = ['true', '1', 'yes'].includes(next.toLowerCase());
            i += 1;
          } else {
            flags[key] = true;
          }
        } else if (next === undefined || next.startsWith('-')) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i += 1;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { flags, positionals };
}

function readFileUtf8(filePath, label) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error(`Missing required ${label} file path.`);
  }
  const resolved = path.resolve(filePath);
  return fs.readFileSync(resolved, 'utf8');
}

function writeOut(content, outputPath) {
  if (outputPath) {
    const resolved = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, content, 'utf8');
  } else {
    process.stdout.write(content);
  }
}

function applyCliOverrides(baseConfig, flags) {
  const cfg = mergePlanConfig(baseConfig);
  const asc340 = { ...cfg.asc340 };

  if (flags.accelerator !== undefined) {
    const mode = String(flags.accelerator).toLowerCase();
    if (!['marginal', 'retroactive'].includes(mode)) {
      throw new RangeError(
        `Invalid --accelerator "${flags.accelerator}". Expected "marginal" or "retroactive".`,
      );
    }
    cfg.acceleratorMode = mode;
  }

  if (flags.basis !== undefined) {
    const basis = String(flags.basis).toLowerCase().replace('-', '_');
    if (!['bookings', 'cash_collected'].includes(basis)) {
      throw new RangeError(
        `Invalid --basis "${flags.basis}". Expected "bookings" or "cash_collected".`,
      );
    }
    cfg.commissionBasis = basis;
  }

  if (flags['split-mode'] !== undefined) {
    const splitMode = String(flags['split-mode']).toLowerCase();
    if (!['overlay', 'shared'].includes(splitMode)) {
      throw new RangeError(
        `Invalid --split-mode "${flags['split-mode']}". Expected "overlay" or "shared".`,
      );
    }
    cfg.splitMode = splitMode;
  }

  if (flags['no-practical-expedient']) {
    asc340.practicalExpedientEnabled = false;
  } else if (flags['practical-expedient'] !== undefined) {
    asc340.practicalExpedientEnabled = parseBoolOption(
      flags['practical-expedient'],
      true,
    );
  }

  if (flags['no-asc340']) {
    asc340.enabled = false;
  } else if (flags.asc340 !== undefined) {
    asc340.enabled = parseBoolOption(flags.asc340, true);
  }

  if (flags['no-include-fica-cap']) {
    asc340.includePayrollTaxInCapitalization = false;
  } else if (flags['include-fica-cap'] !== undefined) {
    asc340.includePayrollTaxInCapitalization = parseBoolOption(
      flags['include-fica-cap'],
      true,
    );
  }

  if (flags['benefit-months'] !== undefined) {
    asc340.benefitPeriodMonths = Math.max(
      1,
      Math.round(parseNumberOption(flags['benefit-months'], 'benefit-months')),
    );
  }

  if (flags['fica-pct'] !== undefined) {
    asc340.employerPayrollTaxPct = Math.max(
      0,
      parseNumberOption(flags['fica-pct'], 'fica-pct'),
    );
  }

  if (flags['amort-months'] !== undefined) {
    asc340.amortizeMonthsInCurrentClose = Math.max(
      0,
      Math.round(parseNumberOption(flags['amort-months'], 'amort-months')),
    );
  }

  if (flags.company !== undefined) {
    cfg.companyName = String(flags.company);
  }
  if (flags.period !== undefined) {
    cfg.periodLabel = String(flags.period);
  }
  if (flags['close-date'] !== undefined) {
    const dt = String(flags['close-date']);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) {
      throw new RangeError(
        `Invalid --close-date "${dt}". Expected YYYY-MM-DD (e.g., 2026-12-31).`,
      );
    }
    cfg.closeDate = dt;
  }

  cfg.asc340 = asc340;
  return cfg;
}

function loadAndRun(dealsPath, flags) {
  let baseConfig = DEFAULT_PLAN_CONFIG;
  let planReps = [];

  if (flags.plan) {
    const parsedPlan = parsePlanJson(readFileUtf8(flags.plan, 'plan JSON'));
    baseConfig = parsedPlan.config;
    planReps = parsedPlan.reps;
  }

  const config = applyCliOverrides(baseConfig, flags);
  const rawDeals = readFileUtf8(dealsPath, 'deals CSV/TSV');
  const parsedDeals = parseDealsCsvOrTsv(rawDeals, planReps);

  if (parsedDeals.deals.length === 0) {
    const reason = parsedDeals.warnings[0] || `No valid deals found in "${dealsPath}".`;
    throw new Error(reason);
  }

  const summary = runCommissionEngine(
    parsedDeals.allReps,
    parsedDeals.deals,
    config,
  );

  return {
    config,
    parsedDeals,
    summary,
  };
}

export function runCli(argv = process.argv.slice(2)) {
  if (
    argv.length === 0 ||
    argv[0] === '-h' ||
    argv[0] === '--help' ||
    argv[0] === 'help'
  ) {
    printHelp();
    return 0;
  }
  if (argv[0] === '-v' || argv[0] === '--version') {
    console.log(VERSION);
    return 0;
  }

  const command = argv[0].toLowerCase();
  const { flags, positionals } = parseFlags(argv.slice(1));
  if (flags.help) {
    printHelp();
    return 0;
  }

  try {
    if (command === 'calculate') {
      const dealsPath = positionals[0] || flags.deals || flags.input;
      if (!dealsPath) {
        throw new Error(
          'Provide a deals CSV path. Usage: sales-commission-asc340 calculate <deals.csv> [--plan plan.json]',
        );
      }

      const format = String(flags.format || 'markdown').toLowerCase();
      if (!['markdown', 'json', 'csv'].includes(format)) {
        throw new RangeError(
          `Invalid --format "${format}". Expected "markdown", "json", or "csv".`,
        );
      }
      const view = String(flags.view || 'deals').toLowerCase();
      if (!['deals', 'reps'].includes(view)) {
        throw new RangeError(
          `Invalid --view "${view}". Expected "deals" or "reps".`,
        );
      }

      const { config, parsedDeals, summary } = loadAndRun(dealsPath, flags);

      let output;
      if (format === 'json') {
        output = `${JSON.stringify(
          {
            warnings: parsedDeals.warnings,
            autoCreatedReps: parsedDeals.newReps,
            config,
            summary,
          },
          null,
          2,
        )}\n`;
      } else if (format === 'csv') {
        output = formatCalculationCsv(summary, view);
      } else {
        output = `${formatCalculationMarkdown(summary, config)}\n`;
      }

      writeOut(output, flags.output);

      if (flags['fail-on-variance'] && !summary.isBalanced) {
        return 2;
      }
      return 0;
    }

    if (command === 'asc340') {
      const dealsPath = positionals[0] || flags.deals || flags.input;
      if (!dealsPath) {
        throw new Error(
          'Provide a deals CSV path. Usage: sales-commission-asc340 asc340 <deals.csv> [--plan plan.json]',
        );
      }

      const format = String(flags.format || 'markdown').toLowerCase();
      if (!['markdown', 'json', 'csv'].includes(format)) {
        throw new RangeError(
          `Invalid --format "${format}". Expected "markdown", "json", or "csv".`,
        );
      }

      const { summary } = loadAndRun(dealsPath, flags);

      let output;
      if (format === 'json') {
        output = `${JSON.stringify(
          {
            companyName: summary.companyName,
            periodLabel: summary.periodLabel,
            closeDate: summary.closeDate,
            isBalanced: summary.isBalanced,
            balanceVarianceCents: summary.balanceVarianceCents,
            asc340: summary.asc340,
          },
          null,
          2,
        )}\n`;
      } else if (format === 'csv') {
        output = formatAsc340Csv(summary);
      } else {
        output = `${formatAsc340Markdown(summary, {
          fullSchedule: Boolean(flags['full-schedule']),
        })}\n`;
      }

      writeOut(output, flags.output);
      return 0;
    }

    if (command === 'je') {
      const dealsPath = positionals[0] || flags.deals || flags.input;
      if (!dealsPath) {
        throw new Error(
          'Provide a deals CSV path. Usage: sales-commission-asc340 je <deals.csv> [--plan plan.json] [--erp qbo|xero|netsuite]',
        );
      }

      const erp = normalizeErpFormat(flags.erp || 'qbo');
      const format = String(flags.format || 'csv').toLowerCase();
      if (!['csv', 'markdown', 'json'].includes(format)) {
        throw new RangeError(
          `Invalid --format "${format}". Expected "csv", "markdown", or "json".`,
        );
      }

      const { summary } = loadAndRun(dealsPath, flags);

      let output;
      if (format === 'json') {
        output = `${JSON.stringify(
          {
            erp,
            companyName: summary.companyName,
            periodLabel: summary.periodLabel,
            closeDate: summary.closeDate,
            totalDebitsCents: summary.totalDebitsCents,
            totalCreditsCents: summary.totalCreditsCents,
            isBalanced: summary.isBalanced,
            balanceVarianceCents: summary.balanceVarianceCents,
            journalEntries: summary.journalEntries,
          },
          null,
          2,
        )}\n`;
      } else if (format === 'markdown') {
        output = `${formatJournalEntriesMarkdown(summary, erp)}\n`;
      } else {
        output = formatJournalEntriesCsv(summary, erp);
      }

      writeOut(output, flags.output);

      if (flags['fail-on-variance'] && !summary.isBalanced) {
        return 2;
      }
      return 0;
    }

    throw new Error(
      `Unknown command "${command}". Run "sales-commission-asc340 --help" for usage.`,
    );
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  process.exitCode = runCli();
}
