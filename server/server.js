/**
 * Thin API server for ROSCA frontend.
 * Does NOT import or modify any rosca-deployment code.
 * Only: reads deployment_info.txt from disk, proxies to Algorand REST API,
 * and runs the existing test script to execute full demo.
 */
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import fetch from 'node-fetch';
import { PORT, ALGOD_URL, DEPLOYMENT_INFO_PATH } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

function parseDeploymentInfo(content) {
  const lines = content.split('\n').filter(Boolean);
  const out = {};
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key === 'Application ID') out.appId = value;
    else if (key === 'Escrow Address') out.escrowAddress = value;
    else if (key === 'Creator Address') out.creatorAddress = value;
    else if (key === 'Weekly Amount') out.weeklyAmount = value;
    else if (key === 'AlgoExplorer') out.algoExplorerUrl = value;
  }
  return out;
}

/** GET /api/info - deployment info from deployment_info.txt */
app.get('/api/info', (req, res) => {
  try {
    const rawPath = path.resolve(__dirname, '..', 'rosca-deployment', 'deployment_info.txt');
    const content = fs.readFileSync(rawPath, 'utf8');
    const info = parseDeploymentInfo(content);
    return res.json({ ok: true, data: info });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Could not read deployment info', message: err.message });
  }
});

/** GET /api/application/:id - proxy to Algorand GET /v2/applications/:id */
app.get('/api/application/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const url = `${ALGOD_URL}/v2/applications/${id}`;
    const r = await fetch(url);
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json(data);
    return res.json({ ok: true, data });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/** GET /api/account/:address - proxy to Algorand GET /v2/accounts/:address */
app.get('/api/account/:address', async (req, res) => {
  try {
    const address = req.params.address;
    const url = `${ALGOD_URL}/v2/accounts/${address}`;
    const r = await fetch(url);
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json(data);
    return res.json({ ok: true, data });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/** GET /api/status - Algorand node status */
app.get('/api/status', async (req, res) => {
  try {
    const r = await fetch(`${ALGOD_URL}/v2/status`);
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json(data);
    return res.json({ ok: true, data });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/** POST /api/run-demo - runs full ROSCA flow (deploy, opt-in, start, payments, distribute, advance, early-payout) */
app.post('/api/run-demo', (req, res) => {
  const roscaDir = path.resolve(__dirname, '..', 'rosca-deployment');
  const scriptPath = path.join(roscaDir, 'scripts', 'test_contract.py');
  let stdout = '';
  let stderr = '';
  const proc = spawn('python', [scriptPath], {
    cwd: roscaDir,
    shell: true,
  });
  proc.stdout.on('data', (d) => { stdout += d.toString(); });
  proc.stderr.on('data', (d) => { stderr += d.toString(); });
  proc.on('close', (code) => {
    const combined = (stdout + stderr).trim();
    const payoutMatch = combined.match(/PAYOUT_RESULT:\s*(.+?)(?:\n|$)/g);
    const payoutResult = payoutMatch ? payoutMatch[payoutMatch.length - 1].replace(/^PAYOUT_RESULT:\s*/, '').trim() : null;
    if (payoutResult) {
      try {
        fs.writeFileSync(path.join(roscaDir, 'last_payout.txt'), payoutResult, 'utf8');
      } catch (_) {}
    }
    if (code === 0) {
      const successMatch = combined.match(/SUCCESS_MSG:\s*(.+?)(?:\n|$)/);
      const partialMatch = combined.match(/PARTIAL_SUCCESS:\s*(.+?)(?:\n|$)/);
      const isPartial = !!partialMatch && !successMatch;
      const message = (successMatch && successMatch[1].trim())
        ? successMatch[1].trim()
        : (partialMatch && partialMatch[1].trim())
          ? partialMatch[1].trim()
          : 'Demo completed. Circle started and flow executed.';
      return res.json({ ok: true, partial: isPartial, message, payoutResult: payoutResult || undefined });
    }
    return res.status(500).json({ ok: false, error: stderr || stdout || `Exit code ${code}` });
  });
  proc.on('error', (err) => {
    return res.status(500).json({ ok: false, error: err.message });
  });
});

/** GET /api/last-payout - last payout line saved by run-demo (so UI can show who got money even after refresh) */
app.get('/api/last-payout', (req, res) => {
  try {
    const payoutPath = path.resolve(__dirname, '..', 'rosca-deployment', 'last_payout.txt');
    const text = fs.readFileSync(payoutPath, 'utf8').trim();
    return res.json({ ok: true, payout: text || null });
  } catch {
    return res.json({ ok: true, payout: null });
  }
});

app.listen(PORT, () => {
  console.log(`ROSCA API server running at http://localhost:${PORT}`);
  console.log(`  GET /api/info`);
  console.log(`  GET /api/application/:id`);
  console.log(`  GET /api/account/:address`);
  console.log(`  GET /api/status`);
  console.log(`  POST /api/run-demo`);
  console.log(`  GET /api/last-payout`);
});
