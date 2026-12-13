# VAT on subscriptions

The platform charges stores for Pro (₱299 a month) and Enterprise (₱999 a month).
The admin web decides how tax applies to those charges.

## Settings (admin web → Settings → Tax)

- **Platform registration**: VAT-registered or Non-VAT.
- **VAT on plan prices**: added on top (default) or included in the price.
  Ignored when the platform is Non-VAT.
- **VAT rate**: 12% by default.
- **Business name, TIN and address**: printed on every invoice.

## What a store pays

| Setting | Pro, 1 month | Enterprise, 1 month |
| --- | --- | --- |
| VAT-registered, added on top | ₱299 + ₱35.88 = ₱334.88 | ₱999 + ₱119.88 = ₱1,118.88 |
| VAT-registered, included | ₱299 (VAT ₱32.04 inside) | ₱999 (VAT ₱107.04 inside) |
| Non-VAT | ₱299 | ₱999 |

Several months multiply the plan price first, then VAT applies:
3 months of Pro is ₱897 + ₱107.64 = ₱1,004.64.

The plan-change rules still hold: an upgrade pays the full price of the new plan,
and VAT is added to that price.

Every confirmed payment stores the amount paid, its VAT and its net amount.
The VAT is always worked out from the amount actually paid, so an old payment
keeps the split it had when it was paid.

## Invoices

Each confirmed payment has an invoice numbered `SSP-` plus the first eight
characters of the payment id. It shows the platform's name, TIN and address,
the store's name and TIN, the plan, the purpose (new subscription, renewal,
upgrade or downgrade), the period, the VATable sales, the VAT and the total.
A Non-VAT invoice says it is not valid for claim of input tax.

- Owner app: Billing → tap a payment → the invoice, with Download PDF (share sheet on a phone, a download on the web) and a button that copies it.
- Admin web: a store's Billing → Invoice → print or save as PDF.
- API: `GET /api/subscription/invoices/:id` (owner) and
  `GET /api/admin/payments/:id/invoice` (admin).

## Monthly report

Admin web → Reports → **Subscription sales and VAT by month** lists each month's
payments, paying stores, net sales, VAT and total paid, with the quarter for
filing. The figures are an estimate to check with an accountant.
