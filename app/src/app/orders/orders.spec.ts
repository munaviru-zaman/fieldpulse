import { cleanQty } from './new-order.page';
import { cartTotals, friendlyOrderError, nextStatuses } from './orders.service';

describe('cartTotals', () => {
  it('rounds per line like the database', () => {
    expect(
      cartTotals([
        { qty: 10, price: 32.5, taxRate: 18 },
        { qty: 2, price: 320, taxRate: 5 },
      ]),
    ).toEqual({ subtotal: 965, tax: 90.5, total: 1055.5 });
    expect(cartTotals([{ qty: 3, price: 0.335, taxRate: 12 }])).toEqual({ subtotal: 1.01, tax: 0.12, total: 1.13 });
    expect(cartTotals([])).toEqual({ subtotal: 0, tax: 0, total: 0 });
  });
});

describe('nextStatuses', () => {
  it('lets managers and admins move orders forward', () => {
    expect(nextStatuses('placed', 'manager', false)).toEqual(['confirmed', 'cancelled']);
    expect(nextStatuses('confirmed', 'admin', true)).toEqual(['dispatched', 'cancelled']);
    expect(nextStatuses('dispatched', 'admin', false)).toEqual(['delivered']);
    expect(nextStatuses('delivered', 'admin', false)).toEqual([]);
  });

  it('lets a rep only cancel their own order while it is placed', () => {
    expect(nextStatuses('placed', 'rep', true)).toEqual(['cancelled']);
    expect(nextStatuses('confirmed', 'rep', true)).toEqual([]);
    expect(nextStatuses('placed', 'manager', true)).toEqual(['cancelled']);
  });
});

describe('order helpers', () => {
  it('cleans typed quantities', () => {
    expect(cleanQty('2')).toBe(2);
    expect(cleanQty('1.2345')).toBe(1.235);
    expect(cleanQty('-1')).toBe(0);
    expect(cleanQty('abc')).toBe(0);
    expect(cleanQty(999999)).toBe(100000);
  });

  it('explains refusals', () => {
    expect(friendlyOrderError('line 2: product not found or no longer sold')).toBe(
      'Line 2: that product is no longer sold. Remove it and try again.',
    );
    expect(friendlyOrderError('cannot change an order from delivered to cancelled')).toBe(
      'This order has already moved on. Refresh to see its status.',
    );
  });
});
