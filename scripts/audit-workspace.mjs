#!/usr/bin/env node
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, relative, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const valueFor = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index === -1 ? fallback : args[index + 1];
};
const root = resolve(valueFor('--root', resolve(import.meta.dirname, '../..')));
const format = valueFor('--format', 'markdown');
const manifestPath = resolve(root, valueFor('--manifest', 'projects.manifest.yaml'));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const artifactRules = {
  node_modules: ['Dependency installation', 'Run the project package-manager install command', 'low'],
  '.pnpm-store': ['Package-manager store', 'pnpm install', 'low'],
  '.next': ['Next.js build cache/output', 'Run the project build or development command', 'low'],
  dist: ['Build output', 'Run the project build command', 'medium'],
  build: ['Build output', 'Run the project build command', 'medium'],
  coverage: ['Test coverage output', 'Run the project test command', 'low'],
  'test-results': ['Test result output', 'Run the project test command', 'low'],
  'playwright-report': ['Playwright HTML report', 'Run the Playwright test command', 'low'],
  '.cache': ['Tool cache', 'Run the owning tool again', 'low'],
  '.expo': ['Expo local state', 'Run Expo again', 'low'],
  '.eve': ['Agent runtime snapshots', 'Unknown; preserve until the owning agent confirms they are disposable', 'high'],
  '.design-sync': ['Design-agent state', 'Unknown; preserve until the owning tool confirms it is disposable', 'high'],
  '.ds-sync': ['Design synchronization state', 'Unknown; preserve until the owning tool confirms it is disposable', 'high'],
  '.workflow-data': ['Workflow state', 'Unknown; preserve until the owning workflow confirms it is disposable', 'high'],
  '.playwright-mcp': ['Agent browser state', 'Unknown; preserve until the owning tool confirms it is disposable', 'high'],
  '.DS_Store': ['macOS Finder metadata', 'Finder recreates it', 'low']
};
const run = (command, commandArgs, cwd) => {
  const result = spawnSync(command, commandArgs, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
};
const directorySize = (path) => {
  const output = run('du', ['-sk', path], root);
  const kib = output ? Number(output.split(/\s+/)[0]) : NaN;
  return Number.isFinite(kib) ? kib * 1024 : null;
};
const gitSnapshot = (path) => {
  if (run('git', ['rev-parse', '--is-inside-work-tree'], path) !== 'true') return null;
  const lastCommit = run('git', ['log', '-1', '--format=%cs|%h|%s'], path);
  const scriptsPath = join(path, 'package.json');
  let scripts = [];
  try {
    scripts = Object.keys(JSON.parse(readFileSync(scriptsPath, 'utf8')).scripts ?? {}).filter((name) => /^(test|lint|build|check|typecheck)/.test(name));
  } catch {}
  return {
    branch: run('git', ['branch', '--show-current'], path) || '(detached)',
    changedFiles: (run('git', ['status', '--porcelain=v1'], path) || '').split('\n').filter(Boolean).length,
    lastCommit: lastCommit ? { date: lastCommit.split('|')[0], shortSha: lastCommit.split('|')[1], subject: lastCommit.split('|').slice(2).join('|') } : null,
    validationScripts: scripts
  };
};
const artifacts = [];
const scan = (path) => {
  let entries;
  try { entries = readdirSync(path, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const candidate = join(path, entry.name);
    if (artifactRules[entry.name]) {
      const [category, regenerate, risk] = artifactRules[entry.name];
      artifacts.push({ path: relative(root, candidate) || '.', category, regenerate, risk, sizeBytes: directorySize(candidate) });
      continue;
    }
    if (entry.name === '.git' || entry.isSymbolicLink() || !entry.isDirectory()) continue;
    scan(candidate);
  }
};

const projects = manifest.projects.map((project) => {
  const path = resolve(root, project.path);
  const snapshot = existsSync(path) ? gitSnapshot(path) : null;
  scan(path);
  return { ...project, exists: existsSync(path), git: snapshot };
});
const worktrees = [];
for (const group of manifest.managedWorktrees ?? []) {
  const repository = resolve(root, group.repositoryPath);
  const raw = existsSync(repository) ? run('git', ['worktree', 'list', '--porcelain'], repository) : null;
  const records = [];
  for (const block of (raw ?? '').split('\n\n').filter(Boolean)) {
    const values = Object.fromEntries(block.split('\n').map((line) => {
      const separator = line.indexOf(' ');
      return [line.slice(0, separator), line.slice(separator + 1)];
    }));
    if (values.worktree) records.push({ path: relative(root, values.worktree), branch: values.branch?.replace('refs/heads/', '') ?? '(detached)', head: values.HEAD });
  }
  worktrees.push({ repositoryPath: group.repositoryPath, classification: group.classification, records });
}
const report = { generatedAt: new Date().toISOString(), root, policy: 'read-only; no files are changed or deleted', projects, worktrees, artifacts: artifacts.sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)) };

if (format === 'json') {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('# Proyectos workspace audit');
  console.log(`Generated: ${report.generatedAt}`);
  console.log('\n**Mode:** read-only. This report does not authorize deletion.');
  console.log('\n## Registered projects');
  console.log('| ID | Exists | Git branch | Changed files | Last commit | Validation scripts |');
  console.log('| --- | --- | --- | ---: | --- | --- |');
  for (const project of projects) {
    const git = project.git;
    console.log(`| ${project.id} | ${project.exists ? 'yes' : 'no'} | ${git?.branch ?? 'not a repository'} | ${git?.changedFiles ?? '-'} | ${git?.lastCommit ? `${git.lastCommit.date} ${git.lastCommit.shortSha}` : '-'} | ${git?.validationScripts.join(', ') || '-'} |`);
  }
  console.log('\n## Managed worktrees');
  for (const group of worktrees) {
    console.log(`\n### ${group.repositoryPath}`);
    for (const record of group.records) console.log(`- \`${record.path}\` — \`${record.branch}\` (${record.head})`);
  }
  console.log('\n## Cleanup candidates (review only)');
  console.log('| Path | Category | Size | Regeneration | Risk |');
  console.log('| --- | --- | ---: | --- | --- |');
  for (const artifact of report.artifacts) {
    const size = artifact.sizeBytes === null ? 'unavailable' : `${(artifact.sizeBytes / 1024 / 1024).toFixed(1)} MB`;
    console.log(`| \`${artifact.path}\` | ${artifact.category} | ${size} | ${artifact.regenerate} | ${artifact.risk} |`);
  }
}
