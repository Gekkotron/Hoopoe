import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildOp } from '../../src/http/routes/mcp/ops.js';

describe('buildOp — splits ops', () => {
  it('get_splits is a read GET on /api/transactions/:id/splits', () => {
    expect(buildOp('get_splits', { id: 42 })).toEqual({
      method: 'GET', url: '/api/transactions/42/splits', write: false,
    });
  });

  it('set_splits is a write PUT carrying only the splits', () => {
    const splits = [
      { categoryId: 1, amount: '-19.50', memo: 'moto' },
      { categoryId: 2, amount: '-30.00' },
    ];
    expect(buildOp('set_splits', { id: 42, splits })).toEqual({
      method: 'PUT', url: '/api/transactions/42/splits', payload: { splits }, write: true,
    });
  });

  it('clear_splits is a write DELETE on /api/transactions/:id/splits', () => {
    expect(buildOp('clear_splits', { id: 42 })).toEqual({
      method: 'DELETE', url: '/api/transactions/42/splits', write: true,
    });
  });

  it.each(['get_splits', 'set_splits', 'clear_splits'])('%s encodes a crafted id instead of routing it', (op) => {
    const { url } = buildOp(op, { id: '5/../x', splits: [] });
    expect(url).toBe('/api/transactions/5%2F..%2Fx/splits');
    expect(url.match(/\//g)).toHaveLength(4);
  });

  it('set_splits ignores extra caller fields in the payload', () => {
    const built = buildOp('set_splits', { id: 1, splits: [], url: '/evil', method: 'DELETE' });
    expect(built.payload).toEqual({ splits: [] });
    expect(built.url).toBe('/api/transactions/1/splits');
  });
});

// docs/users/mcp.md tells users what a read-only token can and cannot do.
// Keep it in step with buildOp's write flags: every tool in the doc's Tools
// reference table must be named on the right side of the "Read-only by
// default" paragraph and, if it writes, in the "Tools that change data" list.
// The table must also list exactly the ops buildOp handles, so an op added to
// buildOp without a doc row fails here (mcp/tests/doc-tools.test.ts checks the
// same table against the tools the MCP server registers).
//
// The doc sits outside backend/, which the Docker test image (build context
// ./backend) does not copy: the suite is skipped there, and every read happens
// inside the tests so a missing doc can't fail the rest of this file.
const docPath = fileURLToPath(new URL('../../../docs/users/mcp.md', import.meta.url));
const opsSource = fileURLToPath(new URL('../../src/http/routes/mcp/ops.ts', import.meta.url));

const named = (text: string) => new Set([...text.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));

function readDoc() {
  const doc = readFileSync(docPath, 'utf8');
  const table = doc.slice(doc.indexOf('## Tools reference'));
  const tools = [...table.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);
  const writes = new Set(tools.filter((t) => buildOp(t, { id: 1, splits: [] }).write));
  const reads = tools.filter((t) => !writes.has(t));

  const start = doc.indexOf('### Read-only by default');
  const section = doc.slice(start, doc.indexOf('\n#', start + 1)).replace(/\s+/g, ' ');
  const but = section.indexOf(' but ');
  const cut = section.indexOf(' are refused');
  const allowed = named(section.slice(0, but));
  const refused = named(section.slice(but, cut));

  const changeList = table.replace(/\s+/g, ' ').match(/Tools that change data \(([^)]*)\)/);
  return { tools, writes, reads, start, but, cut, allowed, refused, changeList };
}

// The ops buildOp's switch handles, read from its source: buildOp has no list
// of its ops to import, and probing can't discover a name nobody wrote down.
function buildOpCases(): string[] {
  return [...readFileSync(opsSource, 'utf8').matchAll(/^\s*case '([a-z_]+)':/gm)].map((m) => m[1]);
}

describe.skipIf(!existsSync(docPath))('docs/users/mcp.md — read-only wording matches buildOp', () => {
  it('finds the tools table and both halves of the paragraph', () => {
    const { tools, start, but, cut, changeList } = readDoc();
    expect(tools.length).toBeGreaterThan(0);
    expect(start).toBeGreaterThan(-1);
    expect(but).toBeGreaterThan(-1);
    expect(cut).toBeGreaterThan(but);
    expect(changeList).not.toBeNull();
  });

  it('lists exactly the ops buildOp handles in the Tools reference table', () => {
    const cases = buildOpCases();
    expect(cases).toContain('reconcile_statement');
    for (const op of cases) expect(() => buildOp(op, { id: 1, splits: [] }), op).not.toThrow();
    expect([...readDoc().tools].sort()).toEqual([...cases].sort());
  });

  it('names every read tool, get_splits included, as allowed on a read-only token', () => {
    const { reads, allowed, refused } = readDoc();
    expect(reads).toContain('get_splits');
    for (const t of reads) {
      expect(allowed, t).toContain(t);
      expect(refused, t).not.toContain(t);
    }
  });

  it('names every write tool as refused on a read-only token', () => {
    const { writes, allowed, refused } = readDoc();
    for (const t of writes) {
      expect(refused, t).toContain(t);
      expect(allowed, t).not.toContain(t);
    }
  });

  it('lists exactly the write tools under "Tools that change data"', () => {
    const { writes, changeList } = readDoc();
    expect(named(changeList?.[1] ?? '')).toEqual(writes);
  });
});
