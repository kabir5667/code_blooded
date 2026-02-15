import { apiUrl, API_BASE_URL } from './config';

/**
 * All backend communication via HTTP only.
 */
export async function getInfo() {
  const r = await fetch(apiUrl('/api/info'));
  const json = await r.json();
  if (!r.ok) throw new Error(json.error || json.message || 'Failed to load info');
  return json.data;
}

export async function getApplication(appId) {
  const r = await fetch(apiUrl(`/api/application/${appId}`));
  const json = await r.json();
  if (!r.ok) throw new Error(json.message || json.error || 'Failed to load application');
  return json.data || json;
}

export async function getAccount(address) {
  const r = await fetch(apiUrl(`/api/account/${encodeURIComponent(address)}`));
  const json = await r.json();
  if (!r.ok) throw new Error(json.message || json.error || 'Failed to load account');
  return json.data || json;
}

export async function getStatus() {
  const r = await fetch(apiUrl('/api/status'));
  const json = await r.json();
  if (!r.ok) throw new Error(json.message || json.error || 'Failed to load status');
  return json.data || json;
}

export async function getLastPayout() {
  const r = await fetch(apiUrl('/api/last-payout'));
  const json = await r.json();
  if (!r.ok) return null;
  return json.payout || null;
}

export async function runDemo() {
  let r;
  try {
    r = await fetch(apiUrl('/api/run-demo'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch (err) {
    throw new Error('Cannot reach API. Is the server running at ' + API_BASE_URL + '?');
  }
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (_) {
    throw new Error(r.status ? `Server error ${r.status}. ${text.slice(0, 120)}` : 'Invalid response from server.');
  }
  if (!r.ok) throw new Error(json.error || json.message || 'Demo failed');
  return json;
}

/**
 * Decode base64 global state key to readable name (contract uses UTF-8 key names).
 */
function decodeKey(keyB64) {
  try {
    const binary = atob(keyB64);
    return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return keyB64;
  }
}

export function decodeGlobalState(params) {
  if (!params || !Array.isArray(params)) return {};
  const out = {};
  for (const p of params) {
    const name = decodeKey(p.key);
    const val = p.value;
    // Algorand API: type 1 = bytes, type 2 = uint64
    if (val.type === 1) out[name] = val.bytes;
    else if (val.type === 2) out[name] = val.uint;
  }
  return out;
}

export function circleStatusLabel(circleActive) {
  const n = Number(circleActive);
  if (n === 0) return 'Not started';
  if (n === 1) return 'Active';
  if (n === 2) return 'Frozen';
  if (Number.isFinite(n)) return `Status ${n}`;
  return '—';
}

/**
 * Get creator's paid_this_round from app local state (0 or 1). Returns 0 if not found.
 */
export function getCreatorPaidThisRound(account, appId) {
  if (!account || !appId) return 0;
  const apps = account['apps-local-state'] || [];
  const app = apps.find((a) => String(a.id) === String(appId));
  if (!app) return 0;
  const keyValue = app['key-value'] || [];
  for (const kv of keyValue) {
    const keyName = decodeKey(kv.key);
    if (keyName === 'paid_this_round') {
      const v = kv.value;
      if (v && v.type === 2 && v.uint !== undefined) return Number(v.uint);
      return 0;
    }
  }
  return 0;
}
