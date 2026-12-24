import { describe, it, expect } from 'vitest';
import { computeFormulas } from './index';

describe('computeFormulas', () => {
  describe('spec invoice example', () => {
    it('computes subtotal, tax and total', () => {
      const input = {
        items: [
          { description: 'Website redesign', quantity: 24, unit_price: 150 },
        ],
        tax_rate: 20,
        subtotal: '=sum(items, quantity * unit_price)',
        tax: '=round(subtotal * tax_rate / 100, 2)',
        total: '=subtotal + tax',
      };

      const { data, diagnostics } = computeFormulas(input);

      expect(diagnostics).toEqual([]);
      expect(data.subtotal).toBe(3600);
      expect(data.tax).toBe(720);
      expect(data.total).toBe(4320);
      expect(data.items).toEqual([
        { description: 'Website redesign', quantity: 24, unit_price: 150 },
      ]);
      // Input is not mutated.
      expect(input.subtotal).toBe('=sum(items, quantity * unit_price)');
    });

    it('sums multiple items', () => {
      const { data, diagnostics } = computeFormulas({
        items: [
          { quantity: 2, unit_price: 10.5 },
          { quantity: 3, unit_price: 4.25 },
        ],
        total: '=sum(items, quantity * unit_price)',
      });

      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(33.75);
    });
  });

  describe('decimal arithmetic and operators', () => {
    it('computes 0.1 + 0.2 as 0.3 exactly', () => {
      const { data, diagnostics } = computeFormulas({ total: '=0.1 + 0.2' });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(0.3);
    });

    it('handles more decimal cases without float drift', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=0.3 - 0.1',
        b: '=0.1 * 0.2',
        c: '=1.1 + 2.2',
        d: '=1.005 * 100',
        left: 0.1,
        right: 0.2,
        sum: '=left + right',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(0.2);
      expect(data.b).toBe(0.02);
      expect(data.c).toBe(3.3);
      expect(data.d).toBe(100.5);
      expect(data.sum).toBe(0.3);
    });

    it('respects precedence and associativity', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=2 + 3 * 4',
        b: '=2 * 3 + 4 * 5',
        c: '=10 - 4 - 3',
        d: '=8 / 4 / 2',
        e: '=20 / 2 + 3 * 4',
        f: '=1 + 2 * 3 - 4 / 2',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(14);
      expect(data.b).toBe(26);
      expect(data.c).toBe(3);
      expect(data.d).toBe(1);
      expect(data.e).toBe(22);
      expect(data.f).toBe(5);
    });

    it('evaluates parentheses', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=(2 + 3) * 4',
        b: '=2 * (3 + (4 - 1))',
        c: '=10 / (2 + 3)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(20);
      expect(data.b).toBe(12);
      expect(data.c).toBe(2);
    });

    it('evaluates unary minus', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=-5 + 2',
        b: '=-(2 + 3)',
        c: '=3 * -2',
        d: '=--5',
        e: '=-2 * -3',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(-3);
      expect(data.b).toBe(-5);
      expect(data.c).toBe(-6);
      expect(data.d).toBe(5);
      expect(data.e).toBe(6);
    });

    it('supports division', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=10 / 4',
        b: '=7 / 2',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(2.5);
      expect(data.b).toBe(3.5);
    });
  });

  describe('\\= escape', () => {
    it('turns \\= into a literal starting with =', () => {
      const { data, diagnostics } = computeFormulas({
        note: '\\=1 + 2',
        nested: { value: '\\==not a formula' },
        plain: 'just text',
      });
      expect(diagnostics).toEqual([]);
      expect(data.note).toBe('=1 + 2');
      expect(data.nested).toEqual({ value: '==not a formula' });
      expect(data.plain).toBe('just text');
    });

    it('does not compute escaped formulas', () => {
      const { data, diagnostics } = computeFormulas({
        amount: '\\=10 * 2',
      });
      expect(diagnostics).toEqual([]);
      expect(data.amount).toBe('=10 * 2');
    });
  });

  describe('references and nested data', () => {
    it('resolves dotted paths from the document root', () => {
      const { data, diagnostics } = computeFormulas({
        subtotal: 200,
        recipient: { discount: 10, rate: 5 },
        net: '=subtotal - recipient.discount',
        fee: '=subtotal * recipient.rate / 100',
      });
      expect(diagnostics).toEqual([]);
      expect(data.net).toBe(190);
      expect(data.fee).toBe(10);
    });

    it('computes formulas nested in objects and arrays', () => {
      const { data, diagnostics } = computeFormulas({
        pricing: { base: 100, total: '=pricing.base * 2' },
        items: [
          { amount: '=2 + 3' },
          { amount: '=4 * 5' },
        ],
      });
      expect(diagnostics).toEqual([]);
      expect(data.pricing).toEqual({ base: 100, total: 200 });
      expect(data.items).toEqual([{ amount: 5 }, { amount: 20 }]);
    });

    it('supports references into arrays with numeric segments', () => {
      const { data, diagnostics } = computeFormulas({
        items: [{ price: 12 }, { price: 8 }],
        total: '=items.0.price + items.1.price',
      });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(20);
    });

    it('uses YAML numbers directly and rejects numeric strings', () => {
      const { data, diagnostics } = computeFormulas({
        tax_rate: 20,
        base: 50,
        tax: '=base * tax_rate / 100',
        numeric_text: '20',
        bad: '=base + numeric_text',
      });
      expect(data.tax).toBe(10);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0].code).toBe('formula-not-a-number');
      expect(diagnostics[0].path).toBe('bad');
      expect(data.bad).toBe('=base + numeric_text');
    });

    it('reports the nested field path for element formula errors', () => {
      const { data, diagnostics } = computeFormulas({
        items: [{ amount: '=missing + 1' }],
      });
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({
        severity: 'error',
        code: 'formula-unknown-field',
        path: 'items.0.amount',
      });
      expect(data.items).toEqual([{ amount: '=missing + 1' }]);
    });
  });

  describe('formulas referencing formulas', () => {
    it('evaluates dependencies on demand regardless of order', () => {
      const { data, diagnostics } = computeFormulas({
        c: '=b * 2',
        b: '=a + 5',
        a: '=2 + 3',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(5);
      expect(data.b).toBe(10);
      expect(data.c).toBe(20);
    });

    it('memoizes dependencies shared by several formulas', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=10 + 5',
        b: '=a * 2',
        c: '=a * 3',
      });
      expect(diagnostics).toEqual([]);
      expect(data.b).toBe(30);
      expect(data.c).toBe(45);
    });

    it('references formulas nested in objects by dotted path', () => {
      const { data, diagnostics } = computeFormulas({
        grand: '=pricing.total + 1',
        pricing: { base: 100, total: '=pricing.base * 2' },
      });
      expect(diagnostics).toEqual([]);
      expect(data.grand).toBe(201);
      expect(data.pricing).toEqual({ base: 100, total: 200 });
    });
  });

  describe('sum', () => {
    it('lets element fields shadow root fields', () => {
      const { data, diagnostics } = computeFormulas({
        quantity: 100,
        unit_price: 1,
        items: [
          { quantity: 2, unit_price: 3 },
          { quantity: 4, unit_price: 5 },
        ],
        total: '=sum(items, quantity * unit_price)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(26);
    });

    it('falls back to root fields when an element lacks a field', () => {
      const { data, diagnostics } = computeFormulas({
        fee: 10,
        items: [{ quantity: 2 }, { quantity: 3 }],
        total: '=sum(items, quantity * fee)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(50);
    });

    it('supports nested element and root paths', () => {
      const { data, diagnostics } = computeFormulas({
        discount: 2,
        order: {
          items: [
            { pricing: { price: 10 } },
            { pricing: { price: 20 } },
          ],
        },
        total: '=sum(order.items, pricing.price - discount)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(26);
    });

    it('returns 0 for an empty list', () => {
      const { data, diagnostics } = computeFormulas({
        items: [],
        total: '=sum(items, quantity * unit_price)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(0);
    });
  });

  describe('round', () => {
    it('rounds 10.005 to 10.01 using ROUND_HALF_UP', () => {
      const { data, diagnostics } = computeFormulas({
        total: '=round(10.005, 2)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.total).toBe(10.01);
    });

    it('rounds ties half up and handles places expressions', () => {
      const { data, diagnostics } = computeFormulas({
        places: 1,
        a: '=round(2.25, 1)',
        b: '=round(2.5, 0)',
        c: '=round(1.2345, places + 1)',
        d: '=round(-2.5, 0)',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(2.3);
      expect(data.b).toBe(3);
      expect(data.c).toBe(1.23);
      expect(data.d).toBe(-3);
    });

    it('does not round formula results implicitly', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=1 / 4',
        b: '=10 / 3',
      });
      expect(diagnostics).toEqual([]);
      expect(data.a).toBe(0.25);
      expect(data.b).toBe(10 / 3);
    });
  });

  describe('error diagnostics', () => {
    function expectError(
      data: Record<string, unknown>,
      code: string,
      path: string,
    ) {
      const result = computeFormulas(data);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({
        severity: 'error',
        code,
        path,
      });
      expect(result.diagnostics[0].message).toEqual(expect.any(String));
      expect(result.diagnostics[0].message.length).toBeGreaterThan(0);
      return result;
    }

    it('reports formula-syntax and keeps the original string', () => {
      const cases: Record<string, unknown>[] = [
        { bad: '=1 +' },
        { bad: '=1 + * 2' },
        { bad: '=(1 + 2' },
        { bad: '=1 2' },
        { bad: '=' },
        { bad: '=1 @ 2' },
        { bad: '=.' },
        { bad: '=recipient.' },
      ];
      for (const data of cases) {
        const result = expectError(data, 'formula-syntax', 'bad');
        expect(result.data.bad).toBe(data.bad);
      }
    });

    it('reports formula-unknown-field', () => {
      const { data } = expectError(
        { total: '=missing + 1' },
        'formula-unknown-field',
        'total',
      );
      expect(data.total).toBe('=missing + 1');
    });

    it('reports formula-unknown-field for a missing dotted path', () => {
      expectError(
        { recipient: { name: 'Acme' }, total: '=recipient.discount' },
        'formula-unknown-field',
        'total',
      );
    });

    it('reports formula-not-a-number for strings, booleans and objects', () => {
      const cases: Record<string, unknown>[] = [
        { label: '10', total: '=label * 2' },
        { flag: true, total: '=flag + 1' },
        { nothing: null, total: '=nothing + 1' },
        { address: { zip: '12345' }, total: '=address * 2' },
        { list: [1, 2], total: '=list + 1' },
        { places: '2', total: '=round(1.23, places)' },
      ];
      for (const data of cases) {
        const result = expectError(data, 'formula-not-a-number', 'total');
        expect(result.data.total).toBe(data.total);
      }
    });

    it('reports formula-division-by-zero', () => {
      const { data } = expectError(
        { total: '=10 / 0' },
        'formula-division-by-zero',
        'total',
      );
      expect(data.total).toBe('=10 / 0');
    });

    it('reports formula-division-by-zero for computed zero divisors', () => {
      expectError(
        { total: '=10 / (2 - 2)' },
        'formula-division-by-zero',
        'total',
      );
    });

    it('reports formula-unknown-function', () => {
      const { data } = expectError(
        { total: '=median(1, 2)' },
        'formula-unknown-function',
        'total',
      );
      expect(data.total).toBe('=median(1, 2)');
    });

    it('reports formula-bad-arguments for invalid call arguments', () => {
      const cases: Record<string, unknown>[] = [
        { items: [{ a: 1 }], total: '=sum(items)' },
        { items: [{ a: 1 }], total: '=sum(items, a, 2)' },
        { total: '=sum(1, 2)' },
        { items: 5, total: '=sum(items, a)' },
        { items: [1, 2], total: '=sum(items, 1)' },
        { total: '=round(1.23)' },
        { total: '=round(1.23, 2, 3)' },
        { total: '=round(1.23, 0.5)' },
        { total: '=round(1.23, -1)' },
      ];
      for (const data of cases) {
        const result = expectError(data, 'formula-bad-arguments', 'total');
        expect(result.data.total).toBe(data.total);
      }
    });

    it('reports formula-bad-arguments when sum list is a formula', () => {
      expectError(
        { list: '=1 + 2', total: '=sum(list, x)' },
        'formula-bad-arguments',
        'total',
      );
    });
  });

  describe('cycles', () => {
    it('reports a self-cycle', () => {
      const { data, diagnostics } = computeFormulas({ a: '=a + 1' });
      expect(data.a).toBe('=a + 1');
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({
        severity: 'error',
        code: 'formula-cycle',
        path: 'a',
      });
      expect(diagnostics[0].message).toContain('a -> a');
    });

    it('reports a cycle of two and leaves both formulas as strings', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=b + 1',
        b: '=a + 1',
      });
      expect(data).toEqual({ a: '=b + 1', b: '=a + 1' });
      expect(diagnostics).toHaveLength(2);
      expect(diagnostics.every((d) => d.code === 'formula-cycle')).toBe(true);
      expect(diagnostics.map((d) => d.path)).toEqual(['a', 'b']);
      expect(diagnostics[0].message).toContain('a -> b -> a');
      expect(diagnostics[1].message).toContain('b -> a -> b');
    });

    it('reports a cycle of three', () => {
      const { data, diagnostics } = computeFormulas({
        a: '=b',
        b: '=c',
        c: '=a',
      });
      expect(data).toEqual({ a: '=b', b: '=c', c: '=a' });
      expect(diagnostics).toHaveLength(3);
      expect(diagnostics.every((d) => d.code === 'formula-cycle')).toBe(true);
      expect(diagnostics.map((d) => d.path)).toEqual(['a', 'b', 'c']);
      expect(diagnostics[0].message).toContain('a -> b -> c -> a');
      expect(diagnostics[1].message).toContain('b -> c -> a -> b');
      expect(diagnostics[2].message).toContain('c -> a -> b -> c');
    });

    it('reports cycles that start partway through the stack', () => {
      const { data, diagnostics } = computeFormulas({
        entry: '=a',
        a: '=b',
        b: '=a',
      });
      expect(data.entry).toBe('=a');
      expect(data.a).toBe('=b');
      expect(data.b).toBe('=a');
      expect(diagnostics.map((d) => [d.path, d.code])).toEqual([
        ['entry', 'formula-cycle'],
        ['a', 'formula-cycle'],
        ['b', 'formula-cycle'],
      ]);
      expect(diagnostics[0].message).toContain('a -> b -> a');
    });
  });

  describe('error propagation between formulas', () => {
    it('keeps a dependent formula as a string when its dependency fails', () => {
      const { data, diagnostics } = computeFormulas({
        total: '=subtotal + 1',
        subtotal: '=missing * 2',
      });
      expect(data.total).toBe('=subtotal + 1');
      expect(data.subtotal).toBe('=missing * 2');
      expect(diagnostics).toHaveLength(2);
      expect(diagnostics.map((d) => [d.path, d.code])).toEqual([
        ['total', 'formula-unknown-field'],
        ['subtotal', 'formula-unknown-field'],
      ]);
    });
  });
});

describe('formulas inside list items', () => {
  it('use the fields of their own item before those of the document', () => {
    const { data, diagnostics } = computeFormulas({
      price: 100,
      tax: 20,
      items: [
        { price: 2, quantity: 3, net: '=price * quantity', gross: '=net * (100 + tax) / 100' },
        { price: 5, quantity: 1, net: '=price * quantity', gross: '=net * (100 + tax) / 100' },
      ],
      total: '=sum(items, gross)',
    })
    expect(diagnostics).toEqual([])
    expect(data.items).toMatchObject([{ net: 6, gross: 7.2 }, { net: 5, gross: 6 }])
    expect(data.total).toBe(13.2)
  })

  it('still use a document field the item does not have', () => {
    const { data } = computeFormulas({ rate: 90, items: [{ hours: 2, amount: '=hours * rate' }] })
    expect(data.items).toEqual([{ hours: 2, amount: 180 }])
  })

  it('report a cycle within one item', () => {
    const { diagnostics } = computeFormulas({ items: [{ a: '=b', b: '=a' }] })
    expect(diagnostics.map(diagnostic => diagnostic.code)).toEqual(['formula-cycle', 'formula-cycle'])
  })
})
