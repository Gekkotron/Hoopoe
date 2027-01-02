import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerTools } from '../src/tools.js';

// docs/users/mcp.md's Tools reference table must list exactly the tools this
// server registers: a tool added here without a doc row, or a row left behind
// for a tool that's gone, fails. backend/tests/mcp/ops.test.ts checks the same
// table against the ops the backend's buildOp handles. Skipped where the repo
// root is absent.
const docPath = fileURLToPath(new URL('../../docs/users/mcp.md', import.meta.url));

function registeredToolNames(): string[] {
  const names: string[] = [];
  const server = { tool: (name: string) => { names.push(name); } };
  registerTools(server as any, { rpc: async () => ({}) });
  return names;
}

describe.skipIf(!existsSync(docPath))('docs/users/mcp.md — Tools reference matches the registered tools', () => {
  it('lists every tool the server registers, and no other', () => {
    const doc = readFileSync(docPath, 'utf8');
    const table = doc.slice(doc.indexOf('## Tools reference'));
    const documented = [...table.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);

    const registered = registeredToolNames();
    expect(registered).toContain('reconcile_statement');
    expect([...documented].sort()).toEqual([...registered].sort());
  });
});
