const pool = require('../config/database');
const { requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { httpError, isUuid, resolveBranchScope } = require('../services/branch-scope');
const { record } = require('../services/staff-access');

module.exports = (router, transaction) => {
  const supervises = req => req.user.role === 'owner' || req.user.role === 'manager';
  router.get('/tasks', resolveBranchScope, asyncHandler(async (req, res) => {
    const staff = supervises(req) && req.query.userId ? req.query.userId : req.user.id;
    if (!isUuid(staff)) throw httpError(422, 'Select a staff member.');
    const { rows } = await pool.query(
      `SELECT id, title, status, created_at, updated_at FROM staff_tasks
       WHERE tenant_id=$1 AND assignee_id=$2
         AND ($3::uuid IS NULL OR assignee_id=$4 OR EXISTS (
           SELECT 1 FROM users u WHERE u.id=assignee_id AND u.tenant_id=$1 AND u.branch_id=$3 AND u.role IN ('inventory','cashier')))
       ORDER BY (status='open') DESC, updated_at DESC, id DESC`,
      [req.tenantId, staff, req.user.role==='manager'?req.branchScope:null,req.user.id]);
    res.json({ tasks: rows, position: req.user.position });
  }));

  router.post('/tasks', requireRole('owner','manager'), resolveBranchScope, asyncHandler(async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const staff = req.body?.userId;
    if (!isUuid(staff) || !title || title.length > 240) throw httpError(422, 'Check the staff member and task.');
    const task = await transaction(async db => {
      const { rows: [person] } = await db.query(
        "SELECT full_name,branch_id FROM users WHERE tenant_id=$1 AND id=$2 AND is_active AND role IN ('manager','cashier','inventory') AND ($3::uuid IS NULL OR (branch_id=$3 AND role <> 'manager')) FOR SHARE",
        [req.tenantId, staff,req.user.role==='manager'?req.branchScope:null]);
      if (!person) throw httpError(404, 'Active staff member not found.');
      const { rows: [row] } = await db.query(
        'INSERT INTO staff_tasks(tenant_id,assignee_id,title) VALUES ($1,$2,$3) RETURNING *',
        [req.tenantId, staff, title]);
      await record(db,req,'Assigned task',person.full_name + ' · ' + title,person.branch_id);
      return row;
    });
    res.status(201).json({ task });
  }));

  router.put('/tasks/:id', resolveBranchScope, asyncHandler(async (req, res) => {
    const status = req.body?.status;
    const owner = supervises(req);
    if (!isUuid(req.params.id) || !['open','done','cancelled'].includes(status)) throw httpError(422,'Invalid task update.');
    if (!owner && status !== 'done') throw httpError(403,'Only supervisors can reopen or cancel tasks.');
    const task = await transaction(async db => {
      const { rows: [row] } = await db.query(
        `UPDATE staff_tasks t SET status=$1, updated_at=now() FROM users u
         WHERE t.id=$2 AND t.tenant_id=$3 AND u.id=t.assignee_id AND u.tenant_id=t.tenant_id
         AND (($4 AND ($6::uuid IS NULL OR (u.branch_id=$6 AND u.role IN ('cashier','inventory'))))
              OR (t.assignee_id=$5 AND $1='done')) AND ((t.status='open') <> ($1='open'))
         RETURNING t.*,u.branch_id,u.full_name`,
        [status, req.params.id, req.tenantId, owner, req.user.id, req.user.role==='manager'?req.branchScope:null]);
      if (!row) throw httpError(404,'Task unavailable or already updated.');
      const action = {open:'Reopened task',done:'Completed task',cancelled:'Cancelled task'}[status];
      await record(db,req,action,row.full_name + ' · ' + row.title,row.branch_id);
      return row;
    });
    res.json({ task });
  }));
};
