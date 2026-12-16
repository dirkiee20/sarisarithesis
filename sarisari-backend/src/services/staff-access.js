const pool = require('../config/database');

// Missing overrides preserve the original role rules on existing installations.
const features = ['checkout', 'products', 'stock', 'expenses', 'reports', 'discounts'];
function allowed(user, key) {
  if (user.role === 'owner') return true;
  if (user.role === 'manager' && key === 'reports') return true;
  if (!editable(user.role).includes(key)) return false;
  return user.feature_access?.[key] ?? !(user.role === 'cashier' && key === 'discounts');
}

function editable(role) {
  if (role === 'inventory') return ['products', 'stock'];
  if (role === 'cashier') return ['checkout','discounts'];
  if (role === 'manager') return features.filter(k => k !== 'reports');
  return [];
}
function access(user) {
  return Object.fromEntries(features.map(k => [k, allowed(user, k)]));
}
const permit = key => (req, res, next) => allowed(req.user, key)
  ? next() : res.status(403).json({ error: 'Ask your store owner for access to ' + key + '.' });

async function record(db, req, action, detail = '', branch = req.liveBranch?.id || req.user.branch_id) {
  await db.query(
    `INSERT INTO staff_activity(tenant_id, actor_id, actor_name, actor_role, branch_id, action, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [req.tenantId, req.user.id, req.user.full_name || req.user.email, req.user.role,
      branch || null, action, String(detail).slice(0, 500)]);
}

// Log only completed, non-sensitive operations. Never copy request bodies or tokens.
function auditRequests(req, res, next) {
  const send = res.json.bind(res);
  res.json = body => {
    if (res.statusCode >= 400 || !req.route || req.path === '/push') return send(body);
    const route = req.route.path;
    if (req.method === 'GET' && route !== '/report') return send(body);
    if (/progress|selling/.test(route)) return send(body);
    const action = req.baseUrl.endsWith('/users')
      ? (route === '/invite' ? 'Added staff member' : route.endsWith('/password') ? 'Reset staff password' : 'Updated staff member')
      : route === '/report' ? 'Viewed branch report' :
      (req.method === 'DELETE' ? 'Removed ' : req.method === 'PUT' ? 'Updated ' : 'Saved ') +
      (route.split('/').filter(x => x && !x.startsWith(':')).join(' ') || req.baseUrl.split('/').pop());
    const detail = body?.user?.full_name || body?.product?.name || body?.shift?.cashier_name || req.params.id || body?.expense?.id || '';
    record(pool, req, action, detail, req.params.branchId || req.branchScope || req.liveBranch?.id || req.user.branch_id)
      .catch(e => console.error('Activity log failed', e.message)).finally(() => send(body));
    return res;
  };
  next();
}
module.exports = { editable, features, access, allowed, permit, record, auditRequests };
