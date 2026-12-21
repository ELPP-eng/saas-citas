const express = require('express');
const pool = require('../db/pool');
const { verifyToken } = require('./auth');
const router = express.Router();

function getSession(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  return verifyToken(token);
}

router.get('/', async (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'unauthorized' });

  const { date, barber_id } = req.query;
  const conditions = ['t.tenant_id = $1'];
  const params = [session.tenant_id];

  if (date) {
    params.push(date);
    conditions.push(`t.day_date = $${params.length}::date`);
  }
  if (barber_id && barber_id !== 'all') {
    params.push(barber_id);
    conditions.push(`t.barber_id = $${params.length}`);
  } else if (session.role === 'barber') {
    params.push(session.sub);
    conditions.push(`t.barber_id = $${params.length}`);
  }

  try {
    const { rows } = await pool.query(
      `SELECT t.id, t.barber_id, u.name AS barber_name, t.day_date,
              t.all_day, t.start_time, t.end_time, t.reason
       FROM staff_time_off t
       LEFT JOIN staff_users u ON u.id = t.barber_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.all_day DESC, t.start_time ASC NULLS FIRST`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.post('/', async (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'unauthorized' });

  const { day_date, all_day = true, start_time, end_time, reason, barber_id } = req.body;
  const targetBarberId = session.role === 'owner' && barber_id ? barber_id : session.sub;

  if (!day_date) return res.status(400).json({ error: 'day_date_required' });
  if (!all_day && (!start_time || !end_time)) {
    return res.status(400).json({ error: 'start_and_end_time_required' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO staff_time_off (tenant_id, barber_id, day_date, all_day, start_time, end_time, reason)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7)
       RETURNING id, barber_id, day_date, all_day, start_time, end_time, reason`,
      [
        session.tenant_id,
        targetBarberId,
        day_date,
        Boolean(all_day),
        all_day ? null : start_time,
        all_day ? null : end_time,
        reason ? String(reason).trim() : null
      ]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.delete('/:id', async (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'unauthorized' });

  try {
    const whereExtra = session.role === 'owner' ? '' : ' AND barber_id = $3';
    const params = session.role === 'owner'
      ? [req.params.id, session.tenant_id]
      : [req.params.id, session.tenant_id, session.sub];

    const { rowCount } = await pool.query(
      `DELETE FROM staff_time_off WHERE id = $1 AND tenant_id = $2${whereExtra}`,
      params
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;