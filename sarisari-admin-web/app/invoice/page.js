'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/format';

/** One subscription payment's invoice, ready to print or save as PDF. */
export default function InvoicePage() {
  return (
    <Suspense fallback={null}>
      <InvoiceView />
    </Suspense>
  );
}

function InvoiceView() {
  const id = useSearchParams().get('id');
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    api.getInvoice(id).then((r) => setInvoice(r.invoice)).catch((err) => setError(err.message));
  }, [id]);

  return (
    <AppShell
      title={invoice ? `Invoice ${invoice.invoiceNumber}` : 'Invoice'}
      actions={invoice && (
        <button className="btn btn-primary no-print" onClick={() => window.print()}>Print or save as PDF</button>
      )}
    >
      {error && <div className="error-banner">{error}</div>}
      {!error && !invoice && <div className="spinner" />}
      {invoice && <InvoiceSheet invoice={invoice} />}
    </AppShell>
  );
}

function InvoiceSheet({ invoice }) {
  const { issuer, customer } = invoice;
  const vat = invoice.vatAmount > 0;
  return (
    <div className="card invoice-sheet">
      <div className="invoice-head">
        <div>
          <div className="invoice-issuer">{issuer.name}</div>
          {issuer.address && <div className="muted">{issuer.address}</div>}
          <div className="muted">
            {issuer.taxTypeLabel} · TIN {issuer.tin || 'not set'}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="invoice-title">{vat ? 'Sales invoice' : 'Invoice'}</div>
          <div className="muted">No. {invoice.invoiceNumber}</div>
          <div className="muted">{formatDate(invoice.issuedAt)}</div>
        </div>
      </div>

      <div className="grid-2 invoice-parties">
        <div>
          <div className="info-row-label">Billed to</div>
          <div className="cell-title">{customer.name}</div>
          {customer.address && <div className="muted">{customer.address}</div>}
          <div className="muted">TIN {customer.tin || 'not provided'}</div>
          {customer.email && <div className="muted">{customer.email}</div>}
        </div>
        <div>
          <div className="info-row-label">For</div>
          <div className="cell-title">{invoice.purposeText}</div>
          <div className="muted">
            Paid by {invoice.method}{invoice.reference ? ` · ref ${invoice.reference}` : ''}
          </div>
        </div>
      </div>

      <table className="invoice-lines">
        <thead>
          <tr><th>Description</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.description}>
              <td>{line.description}</td>
              <td className="num">{formatCurrency(line.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {vat ? (
            <>
              <tr><td>VATable sales</td><td className="num">{formatCurrency(invoice.vatableSales)}</td></tr>
              <tr><td>VAT ({invoice.vatRate}%)</td><td className="num">{formatCurrency(invoice.vatAmount)}</td></tr>
            </>
          ) : (
            <tr><td>Sales (no VAT)</td><td className="num">{formatCurrency(invoice.nonVatSales)}</td></tr>
          )}
          <tr className="invoice-total">
            <td>Total paid</td>
            <td className="num">{formatCurrency(invoice.totalAmount)}</td>
          </tr>
        </tfoot>
      </table>

      {invoice.notes?.map((note) => (
        <div key={note} className="invoice-note">{note}</div>
      ))}
    </div>
  );
}
