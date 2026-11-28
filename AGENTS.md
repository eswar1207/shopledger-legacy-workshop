# ShopLedger

ShopLedger handles wholesale and retail billing, inventory, and khata (customer credit).

## Stack

- Node.js with CommonJS, Express 4, and body-parser for JSON requests.
- Plain HTML, CSS, and browser JavaScript in `public/`.
- File-backed storage in `data/db.json`, read and written by `lib/store.js`.

## Module map

| Path | Responsibility |
| --- | --- |
| `server.js`, `config.js` | Serve the UI, mount the API and printable invoice route, and define runtime and business settings. |
| `public/` | Point-of-sale cart, order register, khata, and audit views. |
| `routes/products.js`, `routes/orders.js` | Catalog and coupons, order creation, lookup, and cancellation. |
| `routes/customers.js`, `routes/reports.js` | Customer settlements, dashboard, GST reconciliation, cart preview, and data export. |
| `lib/orders.js`, `lib/inventory.js`, `lib/dates.js` | Order records, stock operations, and date helpers. |
| `lib/pricing.js`, `lib/coupons.js`, `lib/tax.js` | Checkout totals, discounts, and GST. |
| `lib/ledger.js`, `lib/invoice.js`, `lib/reports.js` | Khata bookkeeping, printable invoices, and report calculations. |
| `lib/store.js`, `data/db.json` | JSON persistence and recent audit events. |

## Commands

| Command | Current behavior |
| --- | --- |
| `npm start` | Runs `node server.js` on `PORT` or port 3000 by default. |
| `npm test` | Runs a placeholder that prints an error and exits with status 1. |

## Change rules

- Write characterization tests that capture existing behavior before changing it.
- Change only the module the ticket is about.
- Tests must never read from or write to `data/db.json`. Use isolated fixtures or in-memory data.
- Add no dependencies.
