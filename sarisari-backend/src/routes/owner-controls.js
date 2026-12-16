const pool = require('../config/database');
const { requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { editable, features, access, record } = require('../services/staff-access');
const { getTaxSettings } = require('../services/tax.service');
const { httpError, isUuid, resolveBranchScope } = require('../services/branch-scope');
const owner = requireRole('owner');
async function transaction(work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally { db.release(); }
}
module.exports = router => {
  require('./staff-tasks')(router, transaction);
  router.get('/activity', owner, asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT a.*, b.name AS branch FROM staff_activity a
       LEFT JOIN branches b ON b.id=a.branch_id AND b.tenant_id=a.tenant_id
       WHERE a.tenant_id=$1 AND ($2::text IS NULL OR a.actor_id::text=$2)
         AND ($3::bigint IS NULL OR a.id < $3) ORDER BY a.id DESC LIMIT 50`,
      [req.tenantId, req.query.userId || null, /^\d+$/.test(req.query.before) ? req.query.before : null]);
    res.json({ activity: rows });
  }));
  router.put('/:id/access', requireRole('owner','manager'), resolveBranchScope, asyncHandler(async (req, res) => {
    const patch = req.body?.access;
    if (!isUuid(req.params.id) || !patch || typeof patch !== 'object' || Array.isArray(patch) ||
        Object.entries(patch).some(([k,v]) => !features.includes(k) || typeof v !== 'boolean')) {
      throw httpError(422, 'Invalid feature access.');
    }
    const result = await transaction(async db => {
      const { rows: [target] } = await db.query(
        "SELECT role,branch_id FROM users WHERE tenant_id=$1 AND id=$2 AND role <> 'owner' FOR UPDATE",
        [req.tenantId,req.params.id]);
      if (!target) throw httpError(404, 'Staff member not found.');
      if (req.user.role === 'manager' && (target.branch_id !== req.branchScope || target.role !== 'inventory'))
        throw httpError(403, 'Managers can assign inventory work to inventory staff in their own branch.');
      const valid = editable(target.role);
      if (req.body.reset !== true && Object.keys(patch).some(k=>!valid.includes(k)))
        throw httpError(422,'These permissions are fixed by the staff role.');
      const { rows: [staff] } = await db.query(
        `UPDATE users SET feature_access = CASE WHEN $4 THEN
          CASE WHEN position IS NOT NULL AND role='cashier' THEN '{"checkout":false}'::jsonb ELSE '{}'::jsonb END
          ELSE feature_access || $1::jsonb END
         WHERE tenant_id=$2 AND id=$3 AND role IN ('cashier','manager','inventory') RETURNING *`,
        [patch, req.tenantId, req.params.id, req.body.reset === true]);
      if (!staff) throw httpError(404, 'Staff member not found.');
      if (!access(staff).checkout && (await db.query(
        "SELECT 1 FROM shifts WHERE user_id=$1 AND status='open'", [staff.id])).rowCount) {
        throw httpError(409, 'End this staff member’s shift before disabling checkout.');
      }
      const permissions = access(staff);
      await record(db, req, 'Changed staff access', staff.full_name + ' · ' +
        Object.entries(permissions).map(([k,v]) => k + (v ? ' on' : ' off')).join(', '), staff.branch_id);
      return permissions;
    });
    res.json({ access: result });
  }));
  router.get('/pos-settings', owner, asyncHandler(async (req, res) => {
    const tax = await getTaxSettings();
    res.json({ ...req.user.pos_settings, vatRate: tax.vatRate, taxType: req.user.tax_type });
  }));
  router.put('/pos-settings', owner, asyncHandler(async (req, res) => {
    const { discounts, paper, autoPrint } = req.body;
    if (![58,80].includes(paper) || typeof autoPrint !== 'boolean' || !Array.isArray(discounts) || discounts.length > 40)
      throw httpError(422, 'Invalid receipt or discount settings.');
    const names = new Set();
    const rules = discounts.map(rule => {
      const name = typeof rule?.name === 'string' ? rule.name.trim() : '';
      if (!name || name.length > 50 || names.has(name.toLowerCase()) ||
          !['percent','fixed','senior','pwd','bogo'].includes(rule.type) ||
          (['senior','pwd'].includes(rule.type) && (rule.value !== 20 || rule.barcode)) ||
          (rule.type === 'bogo' && rule.value !== 1) ||
          (rule.barcode != null && (typeof rule.barcode !== 'string' || !rule.barcode.trim() || rule.barcode.length > 64)) ||
          Math.abs(rule.value * 100 - Math.round(rule.value * 100)) > 1e-7 ||
          !Number.isFinite(rule.value) || rule.value <= 0 || rule.value > (rule.type === 'fixed' ? 999999 : 100) ||
          typeof rule.enabled !== 'boolean') throw httpError(422, 'Check discount names and amounts.');
      names.add(name.toLowerCase());
      return { name, ...(rule.barcode ? {barcode:rule.barcode.trim()} : {}), type: rule.type, value: rule.value, enabled: rule.enabled };
    });
    const settings = { discounts: rules, paper, autoPrint };
    await transaction(async db => {
      await db.query('UPDATE tenants SET pos_settings=$1 WHERE id=$2', [settings, req.tenantId]);
      await record(db, req, 'Updated discounts and printing', paper + ' mm · ' +
        rules.filter(r => r.enabled).map(r => r.name + ' ' + r.value).join(', '));
    });
    res.json(settings);
  }));
};
