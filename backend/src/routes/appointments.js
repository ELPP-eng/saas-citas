const express = require('express');
const pool = require('../db/pool');
const { verifyToken } = require('./auth');
const router = express.Router();

const ALLOWED_STATUSES = ['pending', 'confirmed', 'cancelled', 'completed'];

router.get('/', async (req, res) => {
  const { tenant_id, date, barber_id } = req.query;
  if (!tenant_id) {
    return res.status(400).json({ error: 'tenant_id_required' });
  }

  const conditions = ['a.tenant_id = $1'];
  const params = [tenant_id];

  if (date) {
    params.push(date);
    conditions.push(`(a.starts_at AT TIME ZONE 'America/Caracas')::date = $${params.length}::date`);
  }
  if (barber_id && barber_id !== 'all') {
    params.push(barber_id);
    conditions.push(`a.barber_id = $${params.length}`);
  }

  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.tenant_id, a.service_id, s.name AS service_name,
              a.barber_id, u.name AS barber_name,
              a.customer_name, a.customer_phone, a.starts_at, a.status, a.created_at
       FROM appointments a
       LEFT JOIN services s ON s.id = a.service_id
       LEFT JOIN staff_users u ON u.id = a.barber_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY a.starts_at ASC`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.post('/', async (req, res) => {
  const { tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at } = req.body;
  if (!tenant_id || !customer_phone || !starts_at) {
    return res.status(400).json({ error: 'tenant_id_customer_phone_and_starts_at_required' });
  }
  try {
    const conflictQuery = barber_id
      ? `SELECT id FROM appointments
         WHERE tenant_id = $1
           AND starts_at = $2
           AND barber_id = $3
           AND status IN ('pending', 'confirmed')
         LIMIT 1`
      : `SELECT id FROM appointments
         WHERE tenant_id = $1
           AND starts_at = $2
           AND status IN ('pending', 'confirmed')
         LIMIT 1`;

    const conflictParams = barber_id
      ? [tenant_id, starts_at, barber_id]
      : [tenant_id, starts_at];

    const conflict = await pool.query(conflictQuery, conflictParams);
    if (conflict.rows.length > 0) {
      return res.status(409).json({ error: 'slot_already_booked' });
    }

    const { rows } = await pool.query(
      `INSERT INTO appointments (tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at, status, created_at`,
      [tenant_id, service_id || null, barber_id || null, customer_name || null, customer_phone, starts_at]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.patch('/:id', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const session = verifyToken(token);
  if (!session) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const { id } = req.params;
  const { status, barber_id } = req.body;
  const tenantId = session.tenant_id;

  if (status && !ALLOWED_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'invalid_status' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE appointments
       SET status = COALESCE($1, status),
           barber_id = COALESCE($2, barber_id)
       WHERE id = $3 AND tenant_id = $4
       RETURNING id, tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at, status, created_at`,
      [status || null, barber_id || null, id, tenantId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'appointment_not_found' });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;