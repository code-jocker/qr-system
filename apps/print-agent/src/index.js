import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
dotenv.config({ path: path.resolve(repoRoot, '.env') });
dotenv.config({ path: path.resolve(repoRoot, 'apps/print-agent/.env') });

const trimmed = (value, fallback = '') => (value === undefined || value === null || value === '' ? fallback : String(value).trim());

function parseStations(raw) {
  const allowed = new Set(['kitchen', 'bar', 'dessert', 'other', 'receipt', 'qr']);
  const list = trimmed(raw).split(',').map((s) => s.trim()).filter((s) => allowed.has(s));
  return list;
}

function parseArgs(raw) {
  const fallback = ['{file}'];
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) return parsed;
  } catch {
    // fall through to whitespace split
  }
  return raw.split(/\s+/).filter(Boolean);
}

const config = {
  apiUrl: trimmed(process.env.PRINT_API_URL, 'http://localhost:4000').replace(/\/$/, ''),
  token: trimmed(process.env.PRINT_TOKEN),
  agentId: trimmed(process.env.PRINT_AGENT_ID, `agent-${os.hostname()}`),
  stations: parseStations(process.env.PRINT_STATIONS || 'kitchen,bar,dessert,other,receipt,qr'),
  command: trimmed(process.env.PRINT_COMMAND),
  args: parseArgs(process.env.PRINT_ARGS_JSON),
  shell: ['1', 'true', 'yes'].includes(trimmed(process.env.PRINT_SHELL).toLowerCase()),
  pollMs: Math.max(1000, Number(trimmed(process.env.PRINT_POLL_MS, '2500')) || 2500),
  heartbeatMs: Math.max(5000, Number(trimmed(process.env.PRINT_HEARTBEAT_MS, '30000')) || 30000),
  tmpDir: path.resolve(trimmed(process.env.PRINT_TMP_DIR, path.join(os.tmpdir(), 'restroflow-print'))),
  printTimeoutMs: Math.max(5000, Number(trimmed(process.env.PRINT_TIMEOUT_MS, '30000')) || 30000),
};

let stopping = false;
let lastHeartbeatAt = 0;
let connectedLogged = false;
let authErrorLogged = false;

function log(...args) {
  const stamp = new Date().toISOString();
  console.log(`[print-agent ${stamp}]`, ...args);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiRequest(method, route, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${config.apiUrl}${route}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-print-token': config.token,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const message = data?.error?.message || data?.message || `HTTP ${response.status}`;
      const err = new Error(message);
      err.status = response.status;
      err.code = data?.error?.code || '';
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function heartbeat() {
  const data = await apiRequest('POST', '/api/print-agent/heartbeat', {
    agentId: config.agentId,
    stations: config.stations,
  });
  lastHeartbeatAt = Date.now();
  authErrorLogged = false;
  if (!connectedLogged) {
    log(`connected: branch "${data?.branch?.name || 'unknown'}" (${data?.tenant?.name || 'tenant'})`);
    connectedLogged = true;
  }
  return data;
}

function safeFileStem(value) {
  return String(value || 'job').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 60);
}

function writeTicketFile(job) {
  fs.mkdirSync(config.tmpDir, { recursive: true });
  const stem = safeFileStem(`${job.type}_${job._id}`);
  const file = path.join(config.tmpDir, `${stem}.txt`);
  // BOM + CRLF help Windows Notepad / PowerShell Out-Printer render accents correctly.
  fs.writeFileSync(file, `\uFEFF${job.payload.replace(/\r?\n/g, '\r\n')}`, 'utf8');
  return file;
}

function runPrintCommand(job, file) {
  if (!config.command || config.command.toLowerCase() === 'simulate') {
    log(`SIMULATE print job ${job._id} (${job.type}/${job.station}) -> ${file}`);
    console.log('----- ticket -----');
    console.log(job.payload);
    console.log('------------------');
    return Promise.resolve();
  }

  const args = config.args.map((arg) => arg.replaceAll('{file}', file).replaceAll('{type}', job.type).replaceAll('{station}', job.station));
  return new Promise((resolve, reject) => {
    let output = '';
    let settled = false;
    const child = spawn(config.command, args, {
      shell: config.shell,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`Print command timed out after ${config.printTimeoutMs}ms`));
    }, config.printTimeoutMs);

    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(output.trim());
      else reject(new Error(`Print command exited with code ${code}${output.trim() ? `: ${output.trim().slice(0, 300)}` : ''}`));
    });
  });
}

async function processJob(job) {
  log(`claimed job ${job._id} (${job.type} / station ${job.station}${job.printer ? ` / printer ${job.printer}` : ''})`);
  let file = '';
  try {
    file = writeTicketFile(job);
    await runPrintCommand(job, file);
    await apiRequest('POST', `/api/print-agent/jobs/${job._id}/complete`, {
      agentId: config.agentId,
      claimToken: job.claimToken,
      success: true,
    });
    log(`printed job ${job._id}`);
    return true;
  } catch (err) {
    const message = err?.message || 'Print failed';
    log(`job ${job._id} failed: ${message}`);
    try {
      await apiRequest('POST', `/api/print-agent/jobs/${job._id}/complete`, {
        agentId: config.agentId,
        claimToken: job.claimToken,
        success: false,
        error: message.slice(0, 450),
      });
    } catch (reportErr) {
      log(`could not report failure for job ${job._id}: ${reportErr.message}`);
    }
    return false;
  } finally {
    if (file) {
      fs.promises.unlink(file).catch(() => {});
    }
  }
}

async function tick() {
  if (Date.now() - lastHeartbeatAt >= config.heartbeatMs) {
    await heartbeat();
  }
  const data = await apiRequest('POST', '/api/print-agent/claim', {
    agentId: config.agentId,
    stations: config.stations,
  });
  if (data?.job) {
    await processJob(data.job);
    return true;
  }
  return false;
}

function validateConfig() {
  if (!config.token) {
    console.error('[print-agent] PRINT_TOKEN is missing. Create a print agent under Manager → Printing and paste its token into .env.');
    process.exit(1);
  }
  if (!config.stations.length) {
    config.stations = ['kitchen', 'bar', 'dessert', 'other', 'receipt', 'qr'];
  }
}

async function main() {
  validateConfig();
  log(`starting ${config.agentId} -> ${config.apiUrl}`);
  log(`stations: ${config.stations.join(', ')} | command: ${config.command || 'simulate'} | poll: ${config.pollMs}ms`);
  if (!config.command || config.command.toLowerCase() === 'simulate') {
    log('PRINT_COMMAND is not set to a real printer command; running in SIMULATE mode (tickets are logged, not printed).');
  }

  let backoffUntil = 0;
  while (!stopping) {
    try {
      if (Date.now() < backoffUntil) {
        await sleep(Math.min(config.pollMs, 1000));
        continue;
      }
      if (Date.now() - lastHeartbeatAt >= config.heartbeatMs) {
        await heartbeat();
      }
      const worked = await tick();
      if (!worked) await sleep(config.pollMs);
    } catch (err) {
      const status = err.status || 0;
      if (status === 401 || status === 403) {
        if (!authErrorLogged) {
          console.error(`[print-agent] authentication/plan problem (${status} ${err.code || ''}): ${err.message}`);
          console.error('[print-agent] check PRINT_TOKEN, branch status and plan printing feature. Retrying in 15s.');
          authErrorLogged = true;
        }
        backoffUntil = Date.now() + 15000;
      } else if (status === 400 && err.code === 'VALIDATION_ERROR') {
        log(`request validation failed: ${err.message}`);
        backoffUntil = Date.now() + config.pollMs * 2;
      } else {
        log(`network/API error: ${err.message}. Retrying...`);
        backoffUntil = Date.now() + Math.min(10000, config.pollMs * 2);
      }
      await sleep(Math.min(config.pollMs, 1500));
    }
  }
}

function shutdown(signal) {
  log(`received ${signal}, stopping...`);
  stopping = true;
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

main().catch((err) => {
  console.error('[print-agent] fatal:', err);
  process.exit(1);
});
