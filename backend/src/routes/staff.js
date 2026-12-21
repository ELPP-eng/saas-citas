const express = require('express');
const pool = require('../db/pool');
const { verifyToken } = require('./auth');
const router = express.Router();

// Pública para reservar.html (solo datos no sensibles)
router.get('/public', async (req, res) => {
  const { tenant_id } = req.query;
  if (!tenant_id) {
    return res.status(400).json({ error: 'tenant_id_required' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, name, role
       FROM staff_users
       WHERE tenant_id = $1 AND active = true AND role IN ('barber', 'owner')
       ORDER BY name ASC`,
      [tenant_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

// Privada para admin.html
router.get('/', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const session = verifyToken(token);
  if (!session) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, name, username, role
       FROM staff_users
       WHERE tenant_id = $1 AND active = true
       ORDER BY name ASC`,
      [session.tenant_id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;