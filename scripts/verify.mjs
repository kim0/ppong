#!/usr/bin/env node
import {execSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = new Set(process.argv.slice(2));
const preflightOnly = args.has('--preflight-only');
const runAll = args.has('--all');
const benchMode = args.has('--bench');

const root = process.cwd();
const outDir = preflightOnly
  ? path.join(root, '.verify', 'scratch')
  : path.join(root, '.verify', 'receipts');
const outFile = preflightOnly
  ? path.join(outDir, 'preflight.json')
  : path.join(outDir, 'latest.json');

fs.mkdirSync(outDir, {recursive: true});

function hasBinary(cmd) {
  try {
    execSync(`command -v ${cmd}`, {stdio: 'ignore'});
    return true;
  } catch {
    return false;
  }
}

function collectBundleMetrics() {
  const assetsDir = path.join(root, 'dist', 'assets');
  if (!fs.existsSync(assetsDir)) return null;
  const files = fs
    .readdirSync(assetsDir)
    .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
    .sort();
  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  const chunks = files.map((file) => {
    const buf = fs.readFileSync(path.join(assetsDir, file));
    const gz = zlib.gzipSync(buf, {level: 9});
    totalRawBytes += buf.length;
    totalGzipBytes += gz.length;
    return {
      file,
      rawBytes: buf.length,
      gzipBytes: gz.length,
    };
  });
  return {
    chunkCount: chunks.length,
    totalRawBytes,
    totalGzipBytes,
    totalGzipKb: Number((totalGzipBytes / 1024).toFixed(2)),
    chunks,
  };
}

function loadBaselineBudgets() {
  const baselinePath = path.join(root, 'bench', 'baseline.json');
  if (!fs.existsSync(baselinePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  } catch {
    return null;
  }
}

const steps = [];

function runStep(name, cmd, optional = false) {
  const start = Date.now();
  try {
    execSync(cmd, {stdio: 'inherit', cwd: root});
    steps.push({name, cmd, status: 'pass', durationMs: Date.now() - start});
    return true;
  } catch (err) {
    const status = optional ? 'skipped' : 'fail';
    steps.push({
      name,
      cmd,
      status,
      durationMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    });
    return optional;
  }
}

let ok = true;

if (hasBinary('oxfmt')) {
  ok = runStep('fmt:check', 'npm run fmt:check') && ok;
} else {
  steps.push({name: 'fmt:check', cmd: 'oxfmt', status: 'skipped', reason: 'oxfmt not installed'});
}

if (hasBinary('oxlint')) {
  ok = runStep('lint:oxc', 'npm run lint:oxc') && ok;
} else {
  steps.push({name: 'lint:oxc', cmd: 'oxlint', status: 'skipped', reason: 'oxlint not installed'});
}

if (ok || runAll) {
  ok = runStep('typecheck', 'npm run typecheck') && ok;
}
if (ok || runAll) {
  ok = runStep('check:wgsl', 'npm run check:wgsl') && ok;
}

if (!preflightOnly && (ok || runAll)) {
  ok = runStep('test:unit', 'npm run test:unit') && ok;
}
if (!preflightOnly && (ok || runAll)) {
  ok = runStep('build', 'npm run build') && ok;
}

const bundle = !preflightOnly ? collectBundleMetrics() : null;
const baseline = loadBaselineBudgets();

if (bundle) {
  console.log(
    `Bundle report: ${bundle.chunkCount} chunks, ${bundle.totalGzipKb} kB gzip (${(bundle.totalRawBytes / 1024).toFixed(1)} kB raw)`,
  );
  for (const c of bundle.chunks) {
    console.log(
      `  - ${c.file}: ${(c.rawBytes / 1024).toFixed(2)} kB raw / ${(c.gzipBytes / 1024).toFixed(2)} kB gzip`,
    );
  }
}

const receipt = {
  timestamp: new Date().toISOString(),
  mode: preflightOnly ? 'preflight' : benchMode ? 'bench' : 'full',
  ok,
  targetFps: baseline?.targetFps ?? 120,
  budgets: baseline
    ? {
        desktopFrameMsP95: baseline.desktop?.budgetFrameMsP95 ?? 8.33,
        desktopCpuStepMsP95: baseline.desktop?.budgetCpuStepMsP95 ?? 2.0,
      }
    : null,
  bundle,
  steps,
};

fs.writeFileSync(outFile, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
console.log(`Verification receipt written to ${path.relative(root, outFile)}`);

if (!ok) {
  process.exit(1);
}
