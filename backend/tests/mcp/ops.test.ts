import { describe, it, expect } from 'vitest';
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
