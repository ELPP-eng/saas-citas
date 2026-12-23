const express = require('express');
const pool = require('../db/pool');
const { verifyToken } = require('./auth');
const router = express.Router();

// Obtener servicios (público para reservar.html; el dueño puede pedir inactivos)
router.get('/', async (req, res) => {
  const { tenant_id, include_inactive } = req.query;
  if (!tenant_id) {
    return res.status(400).json({ error: 'tenant_id_required' });
  }

  try {
    const showAll = include_inactive === 'true';
    const { rows } = await pool.query(
      `SELECT id, tenant_id, name, duration_min, price_usd, active
       FROM services
       WHERE tenant_id = $1 ${showAll ? '' : 'AND active = TRUE'}
       ORDER BY name ASC`,
      [tenant_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Crear nuevo servicio (solo owner)
router.post('/', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const session = verifyToken(token);
  if (!session || session.role !== 'owner') {
    return res.status(403).json({ error: 'forbidden' });
  }

  const { name, duration_min, price_usd } = req.body;
  if (!name || !duration_min || price_usd == null) {
    return res.status(400).json({ error: 'missing_fields' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO services (tenant_id, name, duration_min, price_usd, active)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING id, tenant_id, name, duration_min, price_usd, active`,
      [session.tenant_id, String(name).trim(), Number(duration_min), Number(price_usd)]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Editar servicio (nombre, duración, precio o estado activo — solo owner)
router.patch('/:id', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const session = verifyToken(token);
  if (!session || session.role !== 'owner') {
    return res.status(403).json({ error: 'forbidden' });
  }

  const { name, duration_min, price_usd, active } = req.body;

  try {
    const { rows } = await pool.query(
      `UPDATE services
       SET name = COALESCE($1, name),
           duration_min = COALESCE($2, duration_min),
           price_usd = COALESCE($3, price_usd),
           active = COALESCE($4, active)
       WHERE id = $5 AND tenant_id = $6
       RETURNING id, tenant_id, name, duration_min, price_usd, active`,
      [
        name != null ? String(name).trim() : null,
        duration_min != null ? Number(duration_min) : null,
        price_usd != null ? Number(price_usd) : null,
        active != null ? Boolean(active) : null,
        req.params.id,
        session.tenant_id
      ]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'service_not_found' });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;