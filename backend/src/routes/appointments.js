const express = require('express');
const pool = require('../db/pool');
const { verifyToken } = require('./auth');
const router = express.Router();

// Listar citas (oculta canceladas y limpia las que ya pasaron hace más de 24 horas)
router.get('/', async (req, res) => {
  const { tenant_id, date, barber_id } = req.query;
  if (!tenant_id) {
    return res.status(400).json({ error: 'tenant_id_required' });
  }

  try {
    const params = [tenant_id];
    let where = `
      a.tenant_id = $1
      AND a.status != 'cancelled'
      AND a.starts_at >= NOW() - INTERVAL '24 hours'
    `;

    if (date) {
      params.push(date);
      where += ` AND (a.starts_at AT TIME ZONE 'America/Caracas')::date = $${params.length}::date`;
    }

    if (barber_id) {
      params.push(barber_id);
      where += ` AND a.barber_id = $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT
         a.id,
         a.tenant_id,
         a.barber_id,
         a.service_id,
         a.customer_name,
         a.customer_phone,
         a.starts_at,
         a.status,
         s.name AS service_name,
         s.price_usd,
         s.duration_min
       FROM appointments a
       LEFT JOIN services s ON s.id = a.service_id
       WHERE ${where}
       ORDER BY a.starts_at ASC`,
      params
    );

    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Crear una nueva cita (público para reservar.html)
router.post('/', async (req, res) => {
  const { tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at } = req.body;

  if (!tenant_id || !customer_phone || !starts_at) {
    return res.status(400).json({ error: 'missing_fields' });
  }

  try {
    // Verificar si ese horario ya está ocupado para ese barbero
    const checkParams = [tenant_id, starts_at];
    let checkWhere = `
      tenant_id = $1
      AND starts_at = $2::timestamptz
      AND status IN ('pending', 'confirmed')
    `;
    if (barber_id) {
      checkParams.push(barber_id);
      checkWhere += ` AND barber_id = $3`;
    }

    const existing = await pool.query(
      `SELECT id FROM appointments WHERE ${checkWhere} LIMIT 1`,
      checkParams
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'slot_already_booked' });
    }

    const { rows } = await pool.query(
      `INSERT INTO appointments (tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at, status)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz, 'pending')
       RETURNING *`,
      [
        tenant_id,
        service_id || null,
        barber_id || null,
        customer_name ? String(customer_name).trim() : null,
        String(customer_phone).trim(),
        starts_at
      ]
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Cambiar estado de la cita (Listo / Cancelar)
router.patch('/:id/status', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const session = verifyToken(token);
  if (!session) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const { status } = req.body;
  if (!['completed', 'cancelled', 'confirmed', 'pending'].includes(status)) {
    return res.status(400).json({ error: 'invalid_status' });
  }

  try {
    const params = [status, req.params.id, session.tenant_id];
    let extraWhere = '';

    // Si es barbero normal, solo puede modificar sus propias citas
    if (session.role === 'barber') {
      params.push(session.id);
      extraWhere = ' AND barber_id = $4';
    }

    const { rows } = await pool.query(
      `UPDATE appointments
       SET status = $1
       WHERE id = $2 AND tenant_id = $3${extraWhere}
       RETURNING id, status`,
      params
    );

    if (!rows.length) {
      return res.status(404).json({ error: 'appointment_not_found' });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;