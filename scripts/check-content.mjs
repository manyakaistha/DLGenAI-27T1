import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'content-workflow-'));
const yamlPath = path.join(workspace, 'public', 'content', 'site.yaml');
const fixture = `site:\n  title: Test site\nnavigation: []\nannouncements:\n  - id: update-1\n    title: Original title\n    body: Details\n    date: 2026-12-13\n    history: []\nmilestones:\n  - id: launch\n    title: Launch\n    summary: Ready\n    status: planned\n    due: 2026-12-20\n    history: []\nresources:\n  - id: guide\n    title: Guide\n    description: Help\n    url: https://example.com/\n    category: docs\n    history: []\nsections: []\nfaqs: []\n`;
await fs.mkdir(path.dirname(yamlPath), { recursive: true });
await fs.writeFile(yamlPath, fixture);
await fs.writeFile(path.join(workspace, 'index.html'), '<!doctype html><title>Test site</title>');

const server = spawn(process.execPath, [path.join(scriptsDir, 'dev.mjs')], {
  cwd: workspace,
  env: { ...process.env, PORT: '0', WORKSPACE_ROOT: workspace },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
let errors = '';
server.stdout.setEncoding('utf8');
server.stderr.setEncoding('utf8');
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { errors += chunk; });

async function waitForServer() {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    if (match) return `http://127.0.0.1:${match[1]}`;
    if (server.exitCode !== null) throw new Error(`Server exited early: ${errors}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`Server did not start: ${errors}`);
}

async function cli(answer, value) {
  const child = spawn(process.execPath, [path.join(scriptsDir, 'update.mjs'), '--collection', 'announcements', '--id', 'update-1', '--field', 'title', '--value', value], {
    cwd: workspace,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdin.end(`${answer}\n`);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  assert.equal(code, 0, `CLI failed: ${stderr}`);
  assert.match(stdout, /Do you want to add a strikethrough\?/);
}

try {
  const base = await waitForServer();
  const page = await fetch(`${base}/`);
  const pageText = await page.text();
  assert.equal(page.status, 200, pageText);
  assert.match(pageText, /Test site/);
  const initial = await fetch(`${base}/api/content`);
  assert.equal(initial.status, 200);
  assert.equal((await initial.json()).announcements[0].title, 'Original title');
  const raw = await fetch(`${base}/content/site.yaml`);
  assert.match(await raw.text(), /title: Original title/);

  let response = await fetch(`${base}/api/update`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collection: 'announcements', id: 'update-1', field: 'title', value: 'Updated without history', strikethrough: false }),
  });
  assert.equal(response.status, 200);
  let content = await (await fetch(`${base}/api/content`)).json();
  assert.equal(content.announcements[0].title, 'Updated without history');
  assert.deepEqual(content.announcements[0].history, []);

  response = await fetch(`${base}/api/update`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collection: 'announcements', id: 'update-1', field: 'title', value: 'Updated with history', strikethrough: true }),
  });
  assert.equal(response.status, 200);
  content = await (await fetch(`${base}/api/content`)).json();
  assert.equal(content.announcements[0].title, 'Updated with history');
  assert.deepEqual(content.announcements[0].history, [{ field: 'title', value: 'Updated without history', date: new Date().toISOString().slice(0, 10) }]);

  response = await fetch(`${base}/api/update`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collection: 'resources', id: 'guide', field: 'url', value: 'javascript:alert(1)', strikethrough: false }),
  });
  assert.equal(response.status, 400);
  response = await fetch(`${base}/api/update`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collection: 'announcements', id: 'update-1', field: 'title', value: 'Bad', strikethrough: 'no' }),
  });
  assert.equal(response.status, 400);

  await cli('no', 'CLI no history');
  content = await (await fetch(`${base}/api/content`)).json();
  assert.equal(content.announcements[0].title, 'CLI no history');
  const previousCount = content.announcements[0].history.length;
  await cli('yes', 'CLI with history');
  content = await (await fetch(`${base}/api/content`)).json();
  assert.equal(content.announcements[0].title, 'CLI with history');
  assert.equal(content.announcements[0].history.length, previousCount + 1);
  assert.equal(content.announcements[0].history.at(-1).value, 'CLI no history');
  assert.equal((await fetch(`${base}/private/../../README.md`)).status, 404);
  console.log('Content workflow integration check passed (HTTP API, YAML persistence, validation, and CLI choices).');
} finally {
  server.kill('SIGTERM');
  await new Promise((resolve) => server.once('close', resolve));
  await fs.rm(workspace, { recursive: true });
}
