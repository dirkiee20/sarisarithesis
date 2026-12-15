'use client';

import { useEffect, useState } from 'react';
import Icon from '@/components/Icon';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/format';

// Reasons the owner app offers for adding or removing stock by hand.
const STOCK_REASONS = [
  ['restock', 'Restock (delivery)'],
  ['return', 'Customer return'],
  ['damaged', 'Damaged'],
  ['expired', 'Expired'],
  ['adjustment', 'Other correction'],
];
const REASON_LABELS = {
  sale: 'Sale', restock: 'Restock', adjustment: 'Correction', initial: 'Starting stock',
  return: 'Return', damaged: 'Damaged', expired: 'Expired', transfer: 'Transfer',
};
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const toForm = (p = {}) => ({
  name: p.name || '',
  category: p.category || '',
  barcode: p.barcode || '',
  description: p.description || '',
  costPrice: p.cost_price ?? '',
  sellingPrice: p.selling_price ?? '',
});

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the picture.'));
    reader.readAsDataURL(file);
  });

function ProductFields({ form, setForm, categories, idPrefix }) {
  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));
  const cost = Number(form.costPrice);
  const price = Number(form.sellingPrice);
  const marginText = price > 0 && Number.isFinite(cost) ? `${(((price - cost) / price) * 100).toFixed(0)}% margin` : '';
  return (
    <>
      <div className="form-group">
        <label className="form-label" htmlFor={`${idPrefix}-name`}>Name</label>
        <input id={`${idPrefix}-name`} className="form-input" value={form.name} onChange={set('name')} maxLength={120} />
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label" htmlFor={`${idPrefix}-category`}>Category</label>
          <input id={`${idPrefix}-category`} className="form-input" list={`${idPrefix}-categories`} value={form.category} onChange={set('category')} maxLength={60} placeholder="General" />
          <datalist id={`${idPrefix}-categories`}>
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor={`${idPrefix}-barcode`}>Barcode</label>
          <input id={`${idPrefix}-barcode`} className="form-input" value={form.barcode} onChange={set('barcode')} maxLength={64} placeholder="Optional" />
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label" htmlFor={`${idPrefix}-cost`}>Cost price (₱)</label>
          <input id={`${idPrefix}-cost`} className="form-input" type="number" min="0" step="0.01" value={form.costPrice} onChange={set('costPrice')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor={`${idPrefix}-price`}>Selling price (₱)</label>
          <input id={`${idPrefix}-price`} className="form-input" type="number" min="0" step="0.01" value={form.sellingPrice} onChange={set('sellingPrice')} />
          {marginText && <div className="form-hint">{marginText}</div>}
        </div>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor={`${idPrefix}-description`}>Description</label>
        <input id={`${idPrefix}-description`} className="form-input" value={form.description} onChange={set('description')} maxLength={500} placeholder="Optional" />
      </div>
    </>
  );
}

/** The fields that differ from the saved product, ready to send. */
function changedFields(form, product) {
  const out = {};
  const original = toForm(product);
  for (const key of ['name', 'category', 'barcode', 'description']) {
    if (String(form[key]).trim() !== String(original[key]).trim()) out[key] = form[key];
  }
  for (const key of ['costPrice', 'sellingPrice']) {
    if (Number(form[key]) !== Number(original[key])) out[key] = Number(form[key]);
  }
  return out;
}

/** Edit one product: details and prices, this branch's stock, picture, removal. */
export function EditProductModal({ tenantId, branch, summary, categories, onClose, onChanged, onDeleted }) {
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(toForm(summary));
  const [imageUrl, setImageUrl] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [stockMode, setStockMode] = useState('count');
  const [count, setCount] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('restock');
  const [note, setNote] = useState('');
  const [removeFrom, setRemoveFrom] = useState(null);
  const removalBranch = detail?.product.branches.find((b) => b.branchId === removeFrom);
  const removeAll = removeFrom === 'all';
  const [fullHistory, setFullHistory] = useState(null);
  const [historyError, setHistoryError] = useState('');

  const product = detail?.product || summary;
  const branchStock = detail
    ? (detail.product.branches.find((b) => b.branchId === branch.id)?.stock ?? 0)
    : summary.stock;
  const otherBranches = (detail?.product.branches || []).filter((b) => b.branchId !== branch.id);

  const refresh = async () => {
    const fresh = await api.getStoreProduct(tenantId, summary.id, branch.id);
    setDetail(fresh);
    return fresh;
  };

  useEffect(() => {
    let url = null;
    let cancelled = false;
    api.getStoreProduct(tenantId, summary.id, branch.id)
      .then((fresh) => {
        if (cancelled) return;
        setDetail(fresh);
        setForm(toForm(fresh.product));
        if (fresh.product.image_updated_at) {
          api.getProductImageUrl(tenantId, summary.id).then((u) => {
            url = u;
            if (!cancelled) setImageUrl(u);
          }).catch(() => {});
        }
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [tenantId, summary.id, branch.id]);

  const run = async (label, work) => {
    setBusy(label);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const changes = detail ? changedFields(form, detail.product) : {};
  const dirty = Object.keys(changes).length > 0;

  const saveDetails = () => run('details', async () => {
    const res = await api.updateStoreProduct(tenantId, product.id, changes);
    await refresh();
    setForm(toForm(res.product));
    onChanged(`Saved ${res.product.name}. The change applies to every branch.`);
  });

  const saveStock = () => run('stock', async () => {
    const body = stockMode === 'count'
      ? { branchId: branch.id, count: Number(count) }
      : { branchId: branch.id, delta: Number(delta), reason, note: note || undefined };
    const res = await api.changeProductStock(tenantId, product.id, body);
    setCount('');
    setDelta('');
    setNote('');
    await refresh();
    onChanged(`${product.name}: stock in ${branch.name} is now ${res.stock}.`);
  });

  const uploadImage = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPG, PNG or WebP picture.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('The picture is too large. Use one under 2 MB.');
      return;
    }
    run('image', async () => {
      await api.setProductImage(tenantId, product.id, await readAsDataUrl(file));
      const url = await api.getProductImageUrl(tenantId, product.id);
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      setImageUrl(url);
      await refresh();
      onChanged(`Changed the picture of ${product.name}.`);
    });
  };

  const removeImage = () => run('image', async () => {
    await api.removeProductImage(tenantId, product.id);
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(null);
    await refresh();
    onChanged(`Removed the picture of ${product.name}.`);
  });

  const remove = () => run('delete', async () => {
    if (removeAll) {
      await api.deleteStoreProduct(tenantId, product.id);
      onDeleted(`Removed ${product.name} from every branch.`);
    } else if (removalBranch) {
      await api.removeBranchProduct(tenantId, removalBranch.branchId, product.id);
      onDeleted(`Removed ${product.name} from ${removalBranch.branchName} only.`);
    }
  });

  const stockReady = branch.isActive && (stockMode === 'count'
    ? count !== '' && Number(count) >= 0
    : delta !== '' && Number(delta) !== 0);

  return (
    <div className="modal-overlay" onClick={busy ? undefined : onClose}>
      <div className="modal modal-wide" onClick={(event) => event.stopPropagation()} role="dialog" aria-label={`Edit ${product.name}`}>
        <div className="modal-header">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <div className="product-photo">{imageUrl ? <img src={imageUrl} alt="" /> : 'No picture'}</div>
            <div>
              <div className="modal-title">{product.name}</div>
              <div className="muted" style={{ fontSize: 12.5 }}>{product.category} · {formatCurrency(product.selling_price)}</div>
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close" disabled={!!busy}><Icon name="close" /></button>
        </div>

        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}

        <div className="modal-section" style={{ borderTop: 'none', paddingTop: 0 }}>
          <div className="modal-section-title">Details and prices <span className="muted" style={{ fontWeight: 400 }}>· every branch</span></div>
          <ProductFields form={form} setForm={setForm} categories={categories} idPrefix="edit" />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {dirty && <button className="btn btn-ghost btn-sm" onClick={() => setForm(toForm(detail.product))} disabled={!!busy}>Undo</button>}
            <button className="btn btn-primary btn-sm" onClick={saveDetails} disabled={!dirty || !!busy}>
              {busy === 'details' ? 'Saving' : 'Save changes'}
            </button>
          </div>
        </div>

        <div className="modal-section">
          <div className="modal-section-title">
            Stock in {branch.name}: <span style={{ fontSize: 16 }}>{branchStock}</span>
            {otherBranches.length > 0 && (
              <span className="muted" style={{ fontWeight: 400 }}>
                {' '}· {otherBranches.map((b) => `${b.branchName} ${b.stock}`).join(', ')}
              </span>
            )}
          </div>
          {!branch.isActive ? (
            <div className="muted" style={{ fontSize: 13 }}>This branch is closed, so its stock can’t be changed.</div>
          ) : (
            <>
              <div className="segmented" style={{ marginBottom: 10 }}>
                <button className={stockMode === 'count' ? 'active' : ''} onClick={() => setStockMode('count')}>Set counted stock</button>
                <button className={stockMode === 'delta' ? 'active' : ''} onClick={() => setStockMode('delta')}>Add or remove</button>
              </div>
              {stockMode === 'count' ? (
                <div className="form-group">
                  <label className="form-label" htmlFor="stock-count">Units counted on the shelf</label>
                  <input id="stock-count" className="form-input" type="number" min="0" step="1" value={count} onChange={(e) => setCount(e.target.value)} placeholder={String(branchStock)} />
                  <div className="form-hint">Saved as a correction of the difference, so sales a phone made offline still come off when they arrive.</div>
                </div>
              ) : (
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label" htmlFor="stock-delta">Units (use − to remove)</label>
                    <input id="stock-delta" className="form-input" type="number" step="1" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="e.g. 24 or -2" />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="stock-reason">Reason</label>
                    <select id="stock-reason" className="form-select" value={reason} onChange={(e) => setReason(e.target.value)}>
                      {STOCK_REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label className="form-label" htmlFor="stock-note">Note</label>
                    <input id="stock-note" className="form-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Optional" />
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button className="btn btn-primary btn-sm" onClick={saveStock} disabled={!stockReady || !!busy}>
                  {busy === 'stock' ? 'Saving' : 'Update stock'}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="modal-section">
          <div className="modal-section-title">Picture <span className="muted" style={{ fontWeight: 400 }}>· every branch</span></div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label className="btn btn-ghost btn-sm" style={{ cursor: busy ? 'default' : 'pointer' }}>
              {product.image_updated_at ? 'Change picture' : 'Add picture'}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadImage} disabled={!!busy} hidden />
            </label>
            {product.image_updated_at && (
              <button className="btn btn-ghost btn-sm" onClick={removeImage} disabled={!!busy}>Remove picture</button>
            )}
            <span className="muted" style={{ fontSize: 12 }}>JPG, PNG or WebP, under 2 MB.</span>
          </div>
        </div>

        {detail && (detail.movements.length > 0 || detail.adminChanges.length > 0) && (
          <div className="modal-section">
            <div className="grid-2" style={{ gap: 16 }}>
              <div>
                <div className="modal-section-title">Recent stock changes here</div>
                <ul className="history-list">
                  {detail.movements.slice(0, 8).map((m) => (
                    <li key={m.id}>
                      <span>
                        <span className={m.delta > 0 ? 'delta-up' : 'delta-down'}>{m.delta > 0 ? `+${m.delta}` : m.delta}</span>{' '}
                        {REASON_LABELS[m.reason] || m.reason}
                        {m.user_name && <span className="muted"> · {m.user_name}</span>}
                      </span>
                      <span className="muted">{formatDateTime(m.occurred_at)}</span>
                    </li>
                  ))}
                  {detail.movements.length === 0 && <li className="muted">None yet.</li>}
                </ul>
                {detail.movements.length > 0 && (
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ marginTop: 8 }}
                    onClick={() => {
                      setHistoryError('');
                      api.getProductMovements(tenantId, summary.id, { branchId: branch.id, limit: 500 })
                        .then((d) => setFullHistory(d.movements))
                        .catch((e) => setHistoryError(e.message));
                    }}
                  >
                    See full stock history
                  </button>
                )}
                {historyError && <div className="error-banner" style={{ marginTop: 8 }}>{historyError}</div>}
              </div>
              <div>
                <div className="modal-section-title">Changes by admins</div>
                <ul className="history-list">
                  {detail.adminChanges.slice(0, 8).map((c) => (
                    <li key={c.id} style={{ display: 'block' }}>
                      <div>{c.summary}</div>
                      <div className="muted">{c.admin_name} · {formatDateTime(c.created_at)}</div>
                    </li>
                  ))}
                  {detail.adminChanges.length === 0 && <li className="muted">None yet.</li>}
                </ul>
              </div>
            </div>
          </div>
        )}

        {fullHistory && (
          <div className="modal-section" data-testid="full-stock-history">
            <div className="modal-section-title">
              Full stock history at {branch.name} <span className="muted" style={{ fontWeight: 400 }}>· {fullHistory.length} change{fullHistory.length === 1 ? '' : 's'}{fullHistory.length >= 500 ? ', newest 500' : ''}</span>
            </div>
            <div className="table-wrapper" style={{ maxHeight: 320, overflowY: 'auto' }}>
              <table>
                <thead>
                  <tr><th>When</th><th>Change</th><th>Reason</th><th>By</th><th>Reference</th></tr>
                </thead>
                <tbody>
                  {fullHistory.map((m) => (
                    <tr key={m.id}>
                      <td className="muted">{formatDateTime(m.occurred_at)}</td>
                      <td><span className={m.delta > 0 ? 'delta-up' : 'delta-down'}>{m.delta > 0 ? `+${m.delta}` : m.delta}</span></td>
                      <td>{REASON_LABELS[m.reason] || m.reason}</td>
                      <td>{m.user_name || '—'}</td>
                      <td className="muted">{m.reference || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setFullHistory(null)}>Hide full history</button>
          </div>
        )}

        <div className="modal-section">
          {removeFrom === null ? (
            <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }}
              onClick={() => setRemoveFrom('')} disabled={!!busy || !detail}>
              Remove product
            </button>
          ) : (
            <div className="warn-panel">
              <label className="form-label" htmlFor="remove-from">Where should {product.name} be removed?</label>
              <select id="remove-from" className="form-input" value={removeFrom} disabled={!!busy}
                onChange={(e) => setRemoveFrom(e.target.value)}>
                <option value="" disabled>Choose a branch or every branch</option>
                {detail.product.branches.map((b) => (
                  <option key={b.branchId} value={b.branchId} disabled={b.isActive === false}>
                    {b.branchName} only · {b.stock} in stock{b.isActive === false ? ' (closed)' : ''}
                  </option>
                ))}
                <option value="all">Every branch (delete from store)</option>
              </select>
              {removalBranch && (
                <p style={{ marginTop: 10 }}>
                  Remove <strong>{product.name}</strong> from <strong>{removalBranch.branchName}</strong> only?
                  {' '}This clears its stock there on the next sync. Other branches and past sales stay unchanged.
                  {detail.product.branches.length === 1 && ' The product will remain in the store catalog without a branch.'}
                </p>
              )}
              {removeAll && (
                <p style={{ marginTop: 10 }}>
                  Delete <strong>{product.name}</strong> from the store catalog and <strong>every branch</strong>?
                  {' '}It disappears from all phones on their next sync. Past sales stay unchanged.
                </p>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => setRemoveFrom(null)} disabled={!!busy}>Cancel</button>
                <button className="btn btn-primary btn-sm" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}
                  onClick={remove} disabled={!!busy || (!removeAll && !removalBranch)}>
                  {busy === 'delete' ? 'Removing…' : removeAll ? 'Remove from every branch' : 'Remove from branch'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="muted" style={{ fontSize: 12 }}>
          The owner gets a notice for each change, saying the RetailPro team made it.
        </div>
      </div>
    </div>
  );
}

/** Add a product to the store, with its starting stock in this branch. */
export function AddProductModal({ tenantId, branch, categories, onClose, onAdded }) {
  const [form, setForm] = useState(toForm());
  const [stock, setStock] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ready = form.name.trim() && form.costPrice !== '' && form.sellingPrice !== '' && Number(stock) >= 0;

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.addBranchProduct(tenantId, branch.id, {
        ...form,
        costPrice: Number(form.costPrice),
        sellingPrice: Number(form.sellingPrice),
        stock: Number(stock || 0),
      });
      onAdded(`Added ${res.product.name} with ${res.product.stock} in stock at ${branch.name}.`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={busy ? undefined : onClose}>
      <div className="modal modal-wide" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="Add product">
        <div className="modal-header">
          <div className="modal-title">Add product</div>
          <button className="modal-close" onClick={onClose} aria-label="Close" disabled={busy}><Icon name="close" /></button>
        </div>
        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
        <ProductFields form={form} setForm={setForm} categories={categories} idPrefix="add" />
        <div className="form-group">
          <label className="form-label" htmlFor="add-stock">Starting stock in {branch.name}</label>
          <input id="add-stock" className="form-input" type="number" min="0" step="1" value={stock} onChange={(e) => setStock(e.target.value)} />
          <div className="form-hint">Other branches start at 0. The owner gets a notice that the product was added.</div>
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={!ready || busy}>{busy ? 'Adding' : 'Add product'}</button>
        </div>
      </div>
    </div>
  );
}
