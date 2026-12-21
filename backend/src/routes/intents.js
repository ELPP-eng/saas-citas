const express = require('express');
const crypto = require('crypto');
const pool = require('../db/pool');
const router = express.Router();

function makeCode() {
  const num = crypto.randomInt(1000, 9999);
  return `CITA-${num}`;
}

// Crear borrador desde reservar.html
router.post('/', async (req, res) => {
  const { tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at } = req.body;
  if (!tenant_id || !customer_phone || !starts_at) {
    return res.status(400).json({ error: 'tenant_id_customer_phone_and_starts_at_required' });
  }

  try {
    // Validar conflicto previo antes de emitir el código
    const conflictQuery = barber_id
      ? `SELECT id FROM appointments
         WHERE tenant_id = $1 AND starts_at = $2 AND barber_id = $3
           AND status IN ('pending', 'confirmed') LIMIT 1`
      : `SELECT id FROM appointments
         WHERE tenant_id = $1 AND starts_at = $2
           AND status IN ('pending', 'confirmed') LIMIT 1`;
    const conflictParams = barber_id ? [tenant_id, starts_at, barber_id] : [tenant_id, starts_at];
    const conflict = await pool.query(conflictQuery, conflictParams);
    if (conflict.rows.length > 0) {
      return res.status(409).json({ error: 'slot_already_booked' });
    }

    let code = makeCode();
    for (let i = 0; i < 5; i++) {
      const exists = await pool.query('SELECT 1 FROM appointment_intents WHERE code = $1', [code]);
      if (exists.rows.length === 0) break;
      code = makeCode();
    }

    const { rows } = await pool.query(
      `INSERT INTO appointment_intents
         (code, tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, code, tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at, status, expires_at`,
      [code, tenant_id, service_id || null, barber_id || null, customer_name || null, customer_phone, starts_at]
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Consultar borrador por código (útil para el bot)
router.get('/:code', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT i.*, s.name AS service_name, u.name AS barber_name
       FROM appointment_intents i
       LEFT JOIN services s ON s.id = i.service_id
       LEFT JOIN staff_users u ON u.id = i.barber_id
       WHERE i.code = $1`,
      [req.params.code.toUpperCase()]
    );
    if (!rows.length) return res.status(404).json({ error: 'intent_not_found' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Confirmar borrador (llamado por el bot cuando el cliente responde CONFIRMAR)
router.post('/:code/confirm', async (req, res) => {
  const code = req.params.code.toUpperCase();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT * FROM appointment_intents
       WHERE code = $1 FOR UPDATE`,
      [code]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'intent_not_found' });
    }

    const intent = rows[0];
    if (intent.status === 'confirmed') {
      await client.query('ROLLBACK');
      return res.json({ ok: true, already_confirmed: true, intent });
    }
    if (new Date(intent.expires_at) < new Date()) {
      await client.query(`UPDATE appointment_intents SET status = 'expired' WHERE id = $1`, [intent.id]);
      await client.query('COMMIT');
      return res.status(410).json({ error: 'intent_expired' });
    }

    const conflictQuery = intent.barber_id
      ? `SELECT id FROM appointments
         WHERE tenant_id = $1 AND starts_at = $2 AND barber_id = $3
           AND status IN ('pending', 'confirmed') LIMIT 1`
      : `SELECT id FROM appointments
         WHERE tenant_id = $1 AND starts_at = $2
           AND status IN ('pending', 'confirmed') LIMIT 1`;
    const conflictParams = intent.barber_id
      ? [intent.tenant_id, intent.starts_at, intent.barber_id]
      : [intent.tenant_id, intent.starts_at];

    const conflict = await client.query(conflictQuery, conflictParams);
    if (conflict.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'slot_already_booked' });
    }

    const apptRes = await client.query(
      `INSERT INTO appointments
         (tenant_id, service_id, barber_id, customer_name, customer_phone, starts_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')
       RETURNING *`,
      [
        intent.tenant_id,
        intent.service_id,
        intent.barber_id,
        intent.customer_name,
        intent.customer_phone,
        intent.starts_at
      ]
    );

    await client.query(`UPDATE appointment_intents SET status = 'confirmed' WHERE id = $1`, [intent.id]);
    await client.query('COMMIT');

    res.status(201).json({ ok: true, appointment: apptRes.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  } finally {
    client.release();
  }
});

module.exports = router;