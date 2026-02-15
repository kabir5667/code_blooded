/**
 * Start API server and frontend dev server so the project runs in one command.
 * No backend (rosca-deployment) files are modified.
 */
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname);

const serverDir = path.join(root, 'server');
const frontendDir = path.join(root, 'frontend');

function run(cmd, args, cwd, env = {}) {
  const child = spawn(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...env },
  });
  child.on('error', (err) => {
    console.error(err);
    process.exit(1);
  });
  child.on('exit', (code) => {
    if (code !== 0) process.exit(code);
  });
  return child;
}

// Start API server first
const api = run('npm', ['run', 'start'], serverDir);
api.stderr?.on('data', (d) => process.stderr.write(d));

// Give API a moment to bind, then start frontend
setTimeout(() => {
  run('npm', ['run', 'dev'], frontendDir);
}, 2000);
