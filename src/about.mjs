// What a project is and what it is built with, read from its own metadata files.
import fs from 'node:fs/promises';
import { native } from './util.mjs';

// A tag is shown when one of these packages is listed. The order here is the order on screen.
const NPM = [['typescript', 'TypeScript'], ['react', 'React'], ['next', 'Next.js'], ['vue', 'Vue'], ['nuxt', 'Nuxt'], ['@angular/core', 'Angular'], ['svelte', 'Svelte'], ['electron', 'Electron'], ['express', 'Express'], ['@nestjs/core', 'NestJS'], ['vite', 'Vite'], ['tailwindcss', 'Tailwind CSS']];
const PYTHON = [['django', 'Django'], ['flask', 'Flask'], ['fastapi', 'FastAPI']];

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const xml = (text, tag) => (new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${tag}>`, 'i').exec(text)?.[1] ?? '').replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => entities[e]);
const toml = text => /^description\s*=\s*(["'])(.*?)\1\s*$/m.exec(text)?.[2] ?? '';

/** Reads one metadata file. Returns its technologies and its description, if it has one. */
function readPart(name, text) {
  if (name === 'package.json') {
    const j = JSON.parse(text), deps = { ...j.dependencies, ...j.devDependencies };
    return { tech: ['Node.js', ...NPM.filter(([d]) => d in deps).map(t => t[1])], description: j.description };
  }
  if (name === 'pyproject.toml' || name === 'requirements.txt') return { tech: ['Python', ...PYTHON.filter(([d]) => new RegExp(`(^|["'])\\s*${d}\\b`, 'im').test(text)).map(t => t[1])], description: name === 'pyproject.toml' && toml(text) };
  if (/\.(cs|fs|vb)proj$/.test(name)) return { tech: ['.NET', ...text.includes('Microsoft.NET.Sdk.Web') ? ['ASP.NET'] : []], description: xml(text, 'Description') };
  if (/\.slnx?$/.test(name)) return { tech: ['.NET'] };
  if (name === 'cargo.toml') return { tech: ['Rust'], description: toml(text) };
  if (name === 'go.mod') return { tech: ['Go'] };
  if (name === 'pom.xml') return { tech: ['Java', 'Maven'], description: xml(text.replace(/<(dependencies|build|profiles|parent)>[\s\S]*?<\/\1>/g, ''), 'description') };
  return { tech: ['Java', 'Gradle'] };
}

/** `parts` are the metadata files of a project. The description nearest the top wins. */
export async function about(dir, parts) {
  const tech = new Set(); let description = '';
  const ordered = [...parts].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)).slice(0, 40);
  for (const rel of ordered) {
    try {
      const found = readPart(rel.split('/').pop().toLowerCase(), (await fs.readFile(native(dir, rel), 'utf8')).replace(/^﻿/, ''));
      for (const t of found.tech) tech.add(t);
      if (!description && typeof found.description === 'string') description = found.description.trim().slice(0, 500);
    } catch { /* a file that can't be read or parsed tells nothing */ }
  }
  return { description, tech: [...tech] };
}
