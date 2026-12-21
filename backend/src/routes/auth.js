const express = require('express');
const crypto = require('crypto');
const pool = require('../db/pool');
const router = express.Router();

const SECRET = process.env.AUTH_SECRET || 'dev-secret-cambia-esto-en-prod';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = (stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (data.exp && Date.now() > data.exp) return null;
  return data;
}

router.post('/register-staff', async (req, res) => {
  const { tenant_id, name, username, password, role = 'barber' } = req.body;
  if (!tenant_id || !name || !username || !password) {
    return res.status(400).json({ error: 'missing_fields' });
  }
  if (!['owner', 'barber'].includes(role)) {
    return res.status(400).json({ error: 'invalid_role' });
  }
  try {
    const password_hash = hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO staff_users (tenant_id, name, username, password_hash, role)
       VALUES ($1, $2, LOWER(TRIM($3)), $4, $5)
       RETURNING id, tenant_id, name, username, role, active, created_at`,
      [tenant_id, name.trim(), username, password_hash, role]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'username_already_exists' });
    }
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.post('/login', async (req, res) => {
  const { tenant_id, username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'username_and_password_required' });
  }
  try {
    const query = tenant_id
      ? `SELECT id, tenant_id, name, username, password_hash, role, active
         FROM staff_users WHERE tenant_id = $1 AND username = LOWER(TRIM($2)) LIMIT 1`
      : `SELECT id, tenant_id, name, username, password_hash, role, active
         FROM staff_users WHERE username = LOWER(TRIM($1)) LIMIT 1`;
    const params = tenant_id ? [tenant_id, username] : [username];
    const { rows } = await pool.query(query, params);

    const user = rows[0];
    if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'invalid_credentials' });
    }

    const token = signToken({
      sub: user.id,
      tenant_id: user.tenant_id,
      username: user.username,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7
    });

    res.json({
      token,
      user: {
        id: user.id,
        tenant_id: user.tenant_id,
        name: user.name,
        username: user.username,
        role: user.role
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

router.verifyToken = verifyToken;
module.exports = router;
