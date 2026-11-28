const assert = require('node:assert/strict');
const test = require('node:test');

const invoice = require('../lib/invoice');
const orders = require('../lib/orders');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function billedOrder(items, coupon = '') {
  const billed = pricing.computeTotals(items, coupon);
  const db = { nextOrderId: 1001, orders: [] };
  const order = orders.add(db, {
    date: '28/11/2026',
    items,
    coupon,
    subtotal: billed.subtotal,
    discount: billed.discount,
    tax: billed.tax,
    total: billed.total,
  });
  return { billed, order };
}

function mixedSlabSale() {
  // Checkout snapshots the HSN code on each line and omits gstRate.
  return billedOrder([
    { id: 1, name: 'Rice', sku: 'RICE', hsn: '1006', price: 500, qty: 2 },
    { id: 2, name: 'Ghee', sku: 'GHEE', hsn: '0405', price: 1000, qty: 1 },
  ], 'SAVE10');
}

test('invoice and checkout agree for a sale at the default rate without a coupon', () => {
  const { billed, order } = billedOrder([{ name: 'Item', price: 100, qty: 2 }]);
  const { rows, ...figures } = invoice.computeInvoiceFigures(order);
  assert.deepEqual(figures, {
    subtotal: 200, discount: 0, tax: 36, cgst: 18, sgst: 18, total: 236,
  });
  assert.equal(order.total, 236);
  assert.equal(billed.tax, 36);
  assert.equal(rows[0].gstPercent, 18);
  assert.equal(rows[0].lineTax, 36);
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('checkout caps the coupon and apportions the discount across mixed GST slabs', () => {
  const { billed, order } = mixedSlabSale();
  assert.deepEqual(billed, {
    subtotal: 2000, discount: 150, taxable: 1850, tax: 157.25,
    cgst: 78.63, sgst: 78.62, total: 2007.25,
    lines: [
      { id: 1, name: 'Rice', hsn: '1006', gstPercent: 5, gross: 1000,
        discount: 75, taxable: 925, tax: 46.25, net: 971.25 },
      { id: 2, name: 'Ghee', hsn: '0405', gstPercent: 12, gross: 1000,
        discount: 75, taxable: 925, tax: 111, net: 1036 },
    ],
  });
  assert.equal(order.total, 2007.25);
  assert.equal(order.tax, 157.25);

});

test('invoice applies checkout GST after a flat coupon', () => {
  const { order } = billedOrder([{ name: 'Item', price: 300, qty: 1 }], 'FLAT50');
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual([order.discount, order.tax, order.total], [50, 45, 295]);
  assert.deepEqual([figures.discount, figures.tax, figures.total], [50, 45, 295]);
});

test('invoice and checkout agree on stored percentage, decimal, and zero GST rates', () => {
  const { billed, order } = billedOrder([
    { name: 'Percent rate', price: 200, qty: 1, gstRate: 5 },
    { name: 'Decimal rate', price: 200, qty: 1, gstRate: 0.05 },
    { name: 'Zero rate', price: 200, qty: 1, gstRate: 0 },
  ]);
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual(billed.lines.map(({ gstPercent, tax }) => [gstPercent, tax]), [
    [5, 10], [5, 10], [0, 0],
  ]);
  assert.deepEqual(figures.rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]), [
    [5, 10], [5, 10], [0, 0],
  ]);
  assert.deepEqual([order.tax, order.total], [20, 620]);
  assert.deepEqual([figures.tax, figures.total], [20, 620]);
});

test('invoice uses checkout line rounding and CGST/SGST split', () => {
  const { billed, order } = billedOrder([
    { name: 'Small line', price: 0.25, qty: 1 },
    { name: 'Second small line', price: 0.25, qty: 1 },
  ]);
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual(billed.lines.map((line) => line.tax), [0.05, 0.05]);
  assert.deepEqual(figures.rows.map((row) => row.lineTax), [0.05, 0.05]);
  assert.deepEqual([billed.tax, billed.cgst, billed.sgst, billed.total], [0.1, 0.05, 0.05, 0.6]);
  assert.deepEqual([figures.tax, figures.cgst, figures.sgst, figures.total], [0.1, 0.05, 0.05, 0.6]);
});

test('GST reconciliation matches the corrected invoice and skips cancelled orders', () => {
  const { order } = mixedSlabSale();
  const cancelled = { ...order, id: 1002, status: 'cancelled' };
  const result = reports.getGstReconciliation({ orders: [order, cancelled] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.deepEqual(
    result.rows.map(({ orderId, ledgerTax, invoiceTax, delta, matched }) =>
      [orderId, ledgerTax, invoiceTax, delta, matched]),
    [[1001, 157.25, 157.25, 0, true]],
  );
});

test('GST reconciliation catches a tax-only mismatch using independently calculated invoice figures', () => {
  const { order } = mixedSlabSale();
  const historical = { ...order, subtotal: 2100, discount: 200, tax: 160 };
  const figures = invoice.computeInvoiceFigures(historical);
  assert.deepEqual([figures.subtotal, figures.discount, figures.tax, figures.total], [
    2000, 150, 157.25, 2007.25,
  ]);
  assert.deepEqual(figures.rows.map((row) => row.lineTax), [46.25, 111]);

  const result = reports.getGstReconciliation({ orders: [historical] });
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.rows[0].delta, 0);
  assert.equal(result.rows[0].matched, false);
  assert.match(invoice.render(historical), /Invoice GST \(157\.25\) differs from billed GST \(160\.00\)/);
});

test('invoice warns when the total differs even though GST matches', () => {
  const { order } = mixedSlabSale();
  const historical = { ...order, total: 2010 };
  assert.equal(invoice.computeInvoiceFigures(historical).total, 2007.25);
  assert.match(invoice.render(historical), /Invoice total \(2007\.25\) differs from billed total \(2010\.00\)/);
});

test('invoice rejects a stored discount above subtotal and uses the checkout coupon cap', () => {
  const { order } = mixedSlabSale();
  const figures = invoice.computeInvoiceFigures({ ...order, discount: 2100 });
  assert.deepEqual([figures.discount, figures.tax, figures.total], [150, 157.25, 2007.25]);
  assert.deepEqual(figures.rows.map((row) => row.lineTax), [46.25, 111]);
});

test('invoice matches the billed total and GST breakdown for a mixed HSN sale with a coupon', () => {
  const { order } = mixedSlabSale();
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual({
    total: figures.total,
    discount: figures.discount,
    tax: figures.tax,
    cgst: figures.cgst,
    sgst: figures.sgst,
    lines: figures.rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]),
  }, {
    total: order.total,
    discount: order.discount,
    tax: order.tax,
    cgst: 78.63,
    sgst: 78.62,
    lines: [[5, 46.25], [12, 111]],
  });

  const html = invoice.render(order);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td[^>]*>[^\d]*157\.25/);
  assert.match(html, /Invoice Total<\/td><td[^>]*>[^\d]*2007\.25/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});
