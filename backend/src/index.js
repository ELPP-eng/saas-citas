require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const pool = require('./db/pool');
const authRouter = require('./routes/auth');
const staffRouter = require('./routes/staff');
const timeOffRouter = require('./routes/timeOff');
const intentsRouter = require('./routes/intents');
const tenantsRouter = require('./routes/tenants');
const servicesRouter = require('./routes/services');
const appointmentsRouter = require('./routes/appointments');
const availabilityRouter = require('./routes/availability');
const whatsappRouter = require('./routes/whatsapp');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

app.get('/health', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS now');
    res.json({ ok: true, db_time: result.rows[0].now });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: 'db_error' });
  }
});

app.use('/api/auth', authRouter);
app.use('/api/staff', staffRouter);
app.use('/api/time-off', timeOffRouter);
app.use('/api/appointment-intents', intentsRouter);
app.use('/api/tenants', tenantsRouter);
app.use('/api/services', servicesRouter);
app.use('/api/appointments', appointmentsRouter);
app.use('/api/availability', availabilityRouter);
app.use('/webhook', whatsappRouter);

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`API lista en http://localhost:${port}`));