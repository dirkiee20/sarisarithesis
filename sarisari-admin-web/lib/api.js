const USE_API_PROXY = process.env.NEXT_PUBLIC_USE_API_PROXY !== 'false';
const API_URL = USE_API_PROXY
  ? ''
  : process.env.NEXT_PUBLIC_API_URL ||
    'https://sarisari-backend-production.up.railway.app';

const getToken = () => {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('admin_token');
};

const request = async (path, options = {}) => {
  const token = getToken();
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const data = await response.json();

  if (response.status === 401 && token && typeof window !== 'undefined') {
    // Session expired or revoked: return to sign-in instead of showing errors.
    localStorage.removeItem('admin_token');
    localStorage.removeItem('admin_data');
    window.location.href = '/login';
  }

  if (!response.ok) {
    const error = new Error(data.error || `HTTP ${response.status}`);
    error.code = data.code;
    error.status = response.status;
    throw error;
  }

  return data;
};

/** Query string from an object, leaving out empty values. */
const qs = (params = {}) => {
  const text = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '')
  ).toString();
  return text ? `?${text}` : '';
};

/** A file behind admin sign-in, as an object URL for an <img> or a link. */
const fetchBlobUrl = async (path) => {
  const token = getToken();
  const response = await fetch(`${API_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try { message = (await response.json()).error || message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  return URL.createObjectURL(await response.blob());
};

/** The receipt screenshot for a payment, as an object URL for an <img>. */
const fetchReceiptUrl = async (submissionId) => {
  const token = getToken();
  const response = await fetch(`${API_URL}/api/admin/payment-submissions/${submissionId}/receipt`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try { message = (await response.json()).error || message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  return URL.createObjectURL(await response.blob());
};

export const api = {
  getPaymentReceiptUrl: fetchReceiptUrl,
  adminLogin: (email, password) =>
    request('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  getPlatformStats: () => request('/api/admin/platform-stats'),
  getAdminAiOverview: () => request('/api/admin/ai/overview'),

  getTenants: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/admin/tenants${qs ? `?${qs}` : ''}`);
  },

  getAllTenants: async (params = {}) => {
    const limit = params.limit || 100;
    const firstPage = await api.getTenants({ ...params, page: 1, limit });
    const tenants = [...(firstPage.tenants || [])];
    const totalPages = firstPage.pagination?.totalPages || 1;

    for (let page = 2; page <= totalPages; page += 1) {
      const nextPage = await api.getTenants({ ...params, page, limit });
      tenants.push(...(nextPage.tenants || []));
    }

    return tenants;
  },

  getTenantById: (id) => request(`/api/admin/tenants/${id}`),
  getTenantAiInsights: (id) => request(`/api/admin/tenants/${id}/ai-insights`),

  getUsers: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/admin/users${qs ? `?${qs}` : ''}`);
  },

  deleteTenant: (id, confirm) =>
    request(`/api/admin/tenants/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirm }),
    }),

  updateTenantSubscription: (id, data) =>
    request(`/api/admin/tenants/${id}/subscription`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  // A store's staff (not the owner): deactivate, role, branch, reset link.
  updateTenantStaff: (tenantId, userId, data) =>
    request(`/api/admin/tenants/${tenantId}/staff/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  createStaffResetLink: (tenantId, userId) =>
    request(`/api/admin/tenants/${tenantId}/staff/${userId}/reset-link`, { method: 'POST' }),

  // The rest of what the owner can do for their store. Every change is in
  // the audit log and told to the owner; reading utang, sales and stock
  // history is logged too.
  addTenantStaff: (tenantId, data) =>
    request(`/api/admin/tenants/${tenantId}/staff`, { method: 'POST', body: JSON.stringify(data) }),
  addTenantBranch: (tenantId, data) =>
    request(`/api/admin/tenants/${tenantId}/branches`, { method: 'POST', body: JSON.stringify(data) }),
  updateTenantBranch: (tenantId, branchId, data) =>
    request(`/api/admin/tenants/${tenantId}/branches/${branchId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  updateTenantStore: (tenantId, data) =>
    request(`/api/admin/tenants/${tenantId}/store`, { method: 'PATCH', body: JSON.stringify(data) }),
  getTenantShifts: (tenantId, params = {}) => request(`/api/admin/tenants/${tenantId}/shifts${qs(params)}`),
  closeTenantShift: (tenantId, shiftId, data) =>
    request(`/api/admin/tenants/${tenantId}/shifts/${shiftId}/close`, { method: 'POST', body: JSON.stringify(data) }),
  getTenantExpenses: (tenantId, params = {}) => request(`/api/admin/tenants/${tenantId}/expenses${qs(params)}`),
  addTenantExpense: (tenantId, data) =>
    request(`/api/admin/tenants/${tenantId}/expenses`, { method: 'POST', body: JSON.stringify(data) }),
  updateTenantExpense: (tenantId, expenseId, data) =>
    request(`/api/admin/tenants/${tenantId}/expenses/${expenseId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTenantExpense: (tenantId, expenseId) =>
    request(`/api/admin/tenants/${tenantId}/expenses/${expenseId}`, { method: 'DELETE' }),
  getTenantUtang: (tenantId, params = {}) => request(`/api/admin/tenants/${tenantId}/utang${qs(params)}`),
  getTenantUtangCustomer: (tenantId, customerId) => request(`/api/admin/tenants/${tenantId}/utang/${customerId}`),
  getTenantSales: (tenantId, params = {}) => request(`/api/admin/tenants/${tenantId}/sales${qs(params)}`),
  getProductMovements: (tenantId, productId, params = {}) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}/movements${qs(params)}`),

  // Products synced by the store's cashier app
  getTenantProducts: (id, params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, value]) => value)
    ).toString();
    return request(`/api/admin/tenants/${id}/products${qs ? `?${qs}` : ''}`);
  },

  // A branch's products, editable like in the owner app. Prices, names and
  // pictures are shared by the store's branches; stock is per branch.
  getBranchProducts: (tenantId, branchId) =>
    request(`/api/admin/tenants/${tenantId}/branches/${branchId}/products`),
  addBranchProduct: (tenantId, branchId, data) =>
    request(`/api/admin/tenants/${tenantId}/branches/${branchId}/products`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getStoreProduct: (tenantId, productId, branchId) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}${branchId ? `?branchId=${branchId}` : ''}`),
  updateStoreProduct: (tenantId, productId, data) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  removeBranchProduct: (tenantId, branchId, productId) =>
    request(`/api/admin/tenants/${tenantId}/branches/${branchId}/products/${productId}`, { method: 'DELETE' }),
  deleteStoreProduct: (tenantId, productId) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}`, { method: 'DELETE' }),
  changeProductStock: (tenantId, productId, data) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}/stock`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  setProductImage: (tenantId, productId, image) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}/image`, {
      method: 'PUT',
      body: JSON.stringify({ image }),
    }),
  removeProductImage: (tenantId, productId) =>
    request(`/api/admin/tenants/${tenantId}/products/${productId}/image`, { method: 'DELETE' }),
  /** The product's picture as an object URL for an <img>, or null when it has none. */
  getProductImageUrl: async (tenantId, productId) => {
    const token = getToken();
    const response = await fetch(`${API_URL}/api/admin/tenants/${tenantId}/products/${productId}/image`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return URL.createObjectURL(await response.blob());
  },

  // Tax
  updateTenantTax: (id, data) =>
    request(`/api/admin/tenants/${id}/tax`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  getTenantTaxSummary: (id, params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/admin/tenants/${id}/tax-summary${qs ? `?${qs}` : ''}`);
  },
  getInvoice: (paymentId) => request(`/api/admin/payments/${paymentId}/invoice`),
  getTaxSettings: () => request('/api/admin/settings/tax'),
  saveTaxSettings: (data) =>
    request('/api/admin/settings/tax', { method: 'PUT', body: JSON.stringify(data) }),

  // Billing and rules
  getPolicies: () => request('/api/admin/policies'),
  getPlanSettings: () => request('/api/admin/settings/plans'),
  savePlanSettings: (data) =>
    request('/api/admin/settings/plans', { method: 'PUT', body: JSON.stringify(data) }),
  cancelScheduledPlanChange: () => request('/api/admin/settings/plans/scheduled', { method: 'DELETE' }),
  getRuleSettings: () => request('/api/admin/settings/rules'),
  cancelScheduledRuleChange: () => request('/api/admin/settings/rules/scheduled', { method: 'DELETE' }),
  saveRuleSettings: (data) =>
    request('/api/admin/settings/rules', { method: 'PUT', body: JSON.stringify(data) }),
  getSettingsHistory: (key) =>
    request(`/api/admin/settings/history${key ? `?key=${encodeURIComponent(key)}` : ''}`),
  recordPayment: (id, data) =>
    request(`/api/admin/tenants/${id}/payments`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  recordViolation: (id, data) =>
    request(`/api/admin/tenants/${id}/violations`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  resolveViolation: (violationId, data) =>
    request(`/api/admin/violations/${violationId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  runEnforcement: () => request('/api/admin/enforcement/run', { method: 'POST' }),

  // System health (system monitoring)
  getSystemHealth: () => request('/api/admin/system/health'),
  getSyncStatus: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
    return request(`/api/admin/system/sync${qs ? `?${qs}` : ''}`);
  },
  getSystemErrors: () => request('/api/admin/system/errors'),
  getJobRuns: () => request('/api/admin/system/jobs'),
  getInterruptions: () => request('/api/admin/system/interruptions'),
  getHealthSamples: (hours = 24) => request(`/api/admin/system/samples?hours=${hours}`),

  // Payments sent from the owner app
  getPaymentSubmissions: (status = 'pending') =>
    request(`/api/admin/payment-submissions?status=${status}`),
  confirmPaymentSubmission: (id) =>
    request(`/api/admin/payment-submissions/${id}/confirm`, { method: 'POST' }),
  rejectPaymentSubmission: (id, reason) =>
    request(`/api/admin/payment-submissions/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  getBillingSettings: () => request('/api/admin/settings/billing'),
  saveBillingSettings: (data) =>
    request('/api/admin/settings/billing', { method: 'PUT', body: JSON.stringify(data) }),

  // Support tickets
  getTickets: (params = {}) => request(`/api/admin/support${qs(params)}`),
  getTicket: (id) => request(`/api/admin/support/${id}`),
  updateTicket: (id, data) =>
    request(`/api/admin/support/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  addTicketMessage: (id, data) =>
    request(`/api/admin/support/${id}/messages`, { method: 'POST', body: JSON.stringify(data) }),
  createResetLink: (id) =>
    request(`/api/admin/support/${id}/reset-link`, { method: 'POST' }),
  getTicketAttachmentUrl: (id) => fetchBlobUrl(`/api/admin/support/attachments/${id}`),

  // Subscribers
  getSubscribers: (params = {}) => request(`/api/admin/subscribers${qs(params)}`),
  getSubscriber: (id) => request(`/api/admin/subscribers/${id}`),
  subscriberAction: (id, action, data = {}) =>
    request(`/api/admin/subscribers/${id}/${action}`, { method: 'POST', body: JSON.stringify(data) }),
  requestTransfer: (id, data) =>
    request(`/api/admin/subscribers/${id}/transfers`, { method: 'POST', body: JSON.stringify(data) }),
  cancelTransfer: (transferId) =>
    request(`/api/admin/transfers/${transferId}/cancel`, { method: 'POST' }),

  // Announcements
  getAnnouncements: () => request('/api/admin/announcements'),
  getAnnouncementReaders: (id) => request(`/api/admin/announcements/${id}/readers`),
  createAnnouncement: (data) =>
    request('/api/admin/announcements', { method: 'POST', body: JSON.stringify(data) }),
  updateAnnouncement: (id, data) =>
    request(`/api/admin/announcements/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  endAnnouncement: (id) => request(`/api/admin/announcements/${id}/cancel`, { method: 'POST' }),

  // System health
  getSystemHealth: () => request('/api/admin/system/health'),
  getSyncStatus: (params = {}) => request(`/api/admin/system/sync${qs(params)}`),
  getSystemErrors: () => request('/api/admin/system/errors'),
  getSystemCrashes: (days = 7) => request(`/api/admin/system/crashes?days=${days}`),
  getJobRuns: () => request('/api/admin/system/jobs'),
  getInterruptions: () => request('/api/admin/system/interruptions'),
  getHealthSamples: (hours = 24) => request(`/api/admin/system/samples?hours=${hours}`),

  // Backup & recovery
  getBackups: () => request('/api/admin/backups'),
  recordBackupTest: (data) =>
    request('/api/admin/backups/verifications', { method: 'POST', body: JSON.stringify(data) }),
  assessRecoveryImpact: (data) =>
    request('/api/admin/recovery-requests/impact', { method: 'POST', body: JSON.stringify(data) }),
  createRecoveryRequest: (data) =>
    request('/api/admin/recovery-requests', { method: 'POST', body: JSON.stringify(data) }),
  decideRecoveryRequest: (id, action, note) =>
    request(`/api/admin/recovery-requests/${id}/${action}`, { method: 'POST', body: JSON.stringify({ note }) }),

  // Admin accounts and audit log
  getMe: () => request('/api/admin/me'),
  getAdminAccounts: () => request('/api/admin/accounts'),
  createAdminAccount: (data) =>
    request('/api/admin/accounts', { method: 'POST', body: JSON.stringify(data) }),
  updateAdminAccount: (id, data) =>
    request(`/api/admin/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  changeMyPassword: (currentPassword, newPassword) =>
    request('/api/admin/me/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }),
  getAuditLog: (params = {}) => request(`/api/admin/audit${qs(params)}`),

  // Reports
  getReportTypes: () => request('/api/admin/reports'),
  getReport: (type, params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, value]) => value)
    ).toString();
    return request(`/api/admin/reports/${type}${qs ? `?${qs}` : ''}`);
  },
};

export default api;
