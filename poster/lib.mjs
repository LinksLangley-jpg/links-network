// Shared helpers: client config, private keys file, Graph API calls. Keys are never printed.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

export const GRAPH = 'https://graph.facebook.com/v23.0';
const here = path.dirname(new URL(import.meta.url).pathname);

export function client(name) {
  const all = JSON.parse(readFileSync(path.join(here, 'clients.json'), 'utf8'));
  const c = all[name];
  if (!c) throw new Error(`Unknown client "${name}". Known: ${Object.keys(all).join(', ')}`);
  // "~/..." = home folder (office Mac); a plain path is relative to the project folder (cloud)
  const dir = c.dir.startsWith('~') ? c.dir.replace(/^~/, os.homedir()) : path.resolve(here, '..', c.dir);
  return { ...c, name, dir, envFile: path.join(dir, '.secrets/meta.env') };
}

export function readEnv(file) {
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
}

export function writeEnv(file, env) {
  const body = ['# Meta keys for this client. NEVER paste these into a chat or commit them.',
    ...Object.entries(env).map(([k, v]) => `${k}=${v}`)].join('\n') + '\n';
  writeFileSync(file, body, { mode: 0o600 });
}

// Graph call that never leaks the token into errors.
export async function graph(method, pathOrUrl, params = {}, token) {
  const url = pathOrUrl.startsWith('http') ? new URL(pathOrUrl) : new URL(`${GRAPH}/${pathOrUrl}`);
  let body;
  if (method === 'GET') { for (const [k, v] of Object.entries({ ...params, access_token: token })) url.searchParams.set(k, v); }
  else if (params instanceof FormData) { params.set('access_token', token); body = params; }
  else body = new URLSearchParams({ ...params, access_token: token });
  const r = await fetch(url, { method, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Graph ${method} ${url.pathname}: ${j.error?.message || r.status}`);
  return j;
}

// "2026-11-02T10:30" in a time zone -> unix seconds. Uses macOS's own time-zone rules: Node's bundled copy is stale
// (it still had Vancouver on UTC-8 in Nov 2026 while the Mac correctly says UTC-7), which booked every post an hour late.
export function unixAt(local, tz) {
  const out = execFileSync('date', ['-j', '-f', '%Y-%m-%dT%H:%M:%S', local + ':00', '+%s'], { env: { ...process.env, TZ: tz } });
  return Number(String(out).trim());
}
