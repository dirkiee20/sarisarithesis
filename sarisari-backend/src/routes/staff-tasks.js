const pool = require('../config/database');
const { requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { httpError, isUuid } = require('../services/branch-scope');
const { record } = require('../services/staff-access');

module.exports = (router, transaction) => {
  router.get('/tasks', asyncHandler(async (req, res) => {
    const staff = req.user.role === 'owner' ? req.query.userId : req.user.id;
    if (!isUuid(staff)) throw httpError(422, 'Select a staff member.');
    const { rows } = await pool.query(
      `SELECT id, title, status, created_at, updated_at FROM staff_tasks
       WHERE tenant_id=$1 AND assignee_id=$2
       ORDER BY (status='open') DESC, updated_at DESC, id DESC`,
      [req.tenantId, staff]);
    res.json({ tasks: rows, position: req.user.position });
  }));

  router.post('/tasks', requireRole('owner'), asyncHandler(async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const staff = req.body?.userId;
    if (!isUuid(staff) || !title || title.length > 240) throw httpError(422, 'Check the staff member and task.');
    const task = await transaction(async db => {
      const { rows: [person] } = await db.query(
        "SELECT full_name,branch_id FROM users WHERE tenant_id=$1 AND id=$2 AND is_active AND role IN ('manager','cashier') FOR SHARE",
        [req.tenantId, staff]);
      if (!person) throw httpError(404, 'Active staff member not found.');
      const { rows: [row] } = await db.query(
        'INSERT INTO staff_tasks(tenant_id,assignee_id,title) VALUES ($1,$2,$3) RETURNING *',
        [req.tenantId, staff, title]);
      await record(db,req,'Assigned task',person.full_name + ' · ' + title,person.branch_id);
      return row;
    });
    res.status(201).json({ task });
  }));

  router.put('/tasks/:id', asyncHandler(async (req, res) => {
    const status = req.body?.status;
    const owner = req.user.role === 'owner';
    if (!isUuid(req.params.id) || !['open','done','cancelled'].includes(status)) throw httpError(422,'Invalid task update.');
    if (!owner && status !== 'done') throw httpError(403,'Only owners can reopen or cancel tasks.');
    const task = await transaction(async db => {
      const { rows: [row] } = await db.query(
        `UPDATE staff_tasks t SET status=$1, updated_at=now() FROM users u
         WHERE t.id=$2 AND t.tenant_id=$3 AND u.id=t.assignee_id AND u.tenant_id=t.tenant_id
         AND ($4 OR t.assignee_id=$5) AND ((t.status='open') <> ($1='open'))
         RETURNING t.*,u.branch_id,u.full_name`,
        [status, req.params.id, req.tenantId, owner, req.user.id]);
      if (!row) throw httpError(404,'Task unavailable or already updated.');
      const action = {open:'Reopened task',done:'Completed task',cancelled:'Cancelled task'}[status];
      await record(db,req,action,row.full_name + ' · ' + row.title,row.branch_id);
      return row;
    });
    res.json({ task });
  }));
};
