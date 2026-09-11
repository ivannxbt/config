#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';

const args = process.argv.slice(2);
const valueFor = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index === -1 ? fallback : args[index + 1];
};
const root = resolve(valueFor('--root', resolve(import.meta.dirname, '../..')));
const manifestPath = resolve(root, valueFor('--manifest', 'projects.manifest.yaml'));
const indexPath = resolve(root, valueFor('--index', 'PROJECTS.md'));
const errors = [];

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (error) {
  errors.push(`Cannot parse ${manifestPath}: ${error.message}`);
}

if (manifest) {
  if (manifest.version !== 1) errors.push('Manifest version must be 1.');
  if (!Array.isArray(manifest.projects) || manifest.projects.length === 0) {
    errors.push('Manifest must contain at least one project.');
  } else {
    const ids = new Set();
    for (const project of manifest.projects) {
      for (const key of ['id', 'path', 'kind', 'owner', 'technology', 'activity', 'validation']) {
        if (!project[key] || (Array.isArray(project[key]) && project[key].length === 0)) {
          errors.push(`Project ${project.id ?? '<unknown>'} is missing ${key}.`);
        }
      }
      if (ids.has(project.id)) errors.push(`Duplicate project id: ${project.id}.`);
      ids.add(project.id);
      const absolutePath = resolve(root, project.path);
      if (!existsSync(absolutePath) || !statSync(absolutePath).isDirectory()) {
        errors.push(`Registered path does not exist: ${project.path}.`);
      }
    }

    const registeredPaths = new Set(manifest.projects.map((project) => project.path));
    const ignored = new Set(['.git', '.DS_Store', '.claude', 'AGENTS.md', 'PROJECTS.md', 'projects.manifest.yaml']);
    const unregistered = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !ignored.has(entry.name))
      .map((entry) => entry.name)
      .filter((name) => !registeredPaths.has(name));
    if (unregistered.length) errors.push(`Unregistered top-level directories: ${unregistered.join(', ')}.`);

    for (const group of manifest.managedWorktrees ?? []) {
      if (!group.repositoryPath || !existsSync(resolve(root, group.repositoryPath))) {
        errors.push(`Managed-worktree repository does not exist: ${group.repositoryPath ?? '<unknown>'}.`);
      }
      for (const worktreeRoot of group.knownRoots ?? []) {
        if (!existsSync(resolve(root, worktreeRoot))) {
          errors.push(`Known worktree root does not exist: ${worktreeRoot}.`);
        }
      }
    }

    if (existsSync(indexPath)) {
      const index = readFileSync(indexPath, 'utf8');
      for (const project of manifest.projects) {
        if (!index.includes(`\`${project.id}\``)) errors.push(`PROJECTS.md does not reference project id ${project.id}.`);
      }
    } else {
      errors.push(`Directory index does not exist: ${relative(root, indexPath)}.`);
    }
  }
}

if (errors.length) {
  console.error(`Workspace manifest invalid (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Workspace manifest valid: ${manifest.projects.length} registered top-level directories.`);
}
