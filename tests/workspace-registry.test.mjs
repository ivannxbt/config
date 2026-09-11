import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const scripts = resolve(import.meta.dirname, '../scripts');
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'workspace-registry-'));
  mkdirSync(join(root, 'alpha', 'node_modules'), { recursive: true });
  writeFileSync(join(root, 'projects.manifest.yaml'), JSON.stringify({
    version: 1,
    workspace: { name: 'fixture', root: '.', policy: 'inventory-only', generatedArtifacts: ['node_modules'] },
    projects: [{ id: 'alpha', path: 'alpha', kind: 'repository', owner: 'needs-confirmation', technology: ['Node.js'], activity: 'review', validation: 'No command.' }],
    managedWorktrees: []
  }));
  writeFileSync(join(root, 'PROJECTS.md'), '# Fixture\n\n`alpha`\n');
  return root;
};

test('workspace manifest validator accepts a complete registry', () => {
  const root = fixture();
  try {
    const output = execFileSync(process.execPath, [join(scripts, 'validate-workspace-manifest.mjs'), '--root', root], { encoding: 'utf8' });
    assert.match(output, /valid: 1 registered top-level directories/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('workspace audit is read-only and reports regenerable artefacts', () => {
  const root = fixture();
  try {
    const output = execFileSync(process.execPath, [join(scripts, 'audit-workspace.mjs'), '--root', root, '--format', 'json'], { encoding: 'utf8' });
    const report = JSON.parse(output);
    assert.equal(report.policy, 'read-only; no files are changed or deleted');
    assert.equal(report.projects[0].id, 'alpha');
    assert.equal(report.artifacts[0].path, 'alpha/node_modules');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
