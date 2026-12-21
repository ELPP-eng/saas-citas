const express = require('express');
const pool = require('../db/pool');
const router = express.Router();

router.get('/', async (req, res) => {
  const { tenant_id } = req.query;
  if (!tenant_id) {
    return res.status(400).json({ error: 'tenant_id_required' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, tenant_id, name, duration_min, price_usd, active
       FROM services
       WHERE tenant_id = $1
       ORDER BY name ASC`,
      [tenant_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.post('/', async (req, res) => {
  const { tenant_id, name, duration_min, price_usd = 0 } = req.body;
  if (!tenant_id || !name || !duration_min) {
    return res.status(400).json({ error: 'tenant_id_name_and_duration_required' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO services (tenant_id, name, duration_min, price_usd)
       VALUES ($1, $2, $3, $4)
       RETURNING id, tenant_id, name, duration_min, price_usd, active`,
      [tenant_id, name, Number(duration_min), Number(price_usd)]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;
