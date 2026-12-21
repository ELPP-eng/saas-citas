const express = require('express');
const pool = require('../db/pool');
const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, name, business_type, timezone, plan, created_at FROM tenants ORDER BY created_at DESC'
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.post('/', async (req, res) => {
  const { name, business_type, phone_number_id, timezone = 'America/Caracas', plan = 'starter' } = req.body;
  if (!name || !business_type) {
    return res.status(400).json({ error: 'name_and_business_type_required' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO tenants (name, business_type, phone_number_id, timezone, plan)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, business_type, timezone, plan, created_at`,
      [name, business_type, phone_number_id || null, timezone, plan]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;
