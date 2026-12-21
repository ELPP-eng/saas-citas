const express = require('express');
const pool = require('../db/pool');
const router = express.Router();

function timeToMinutes(t) {
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(mins) {
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

router.get('/', async (req, res) => {
  const { tenant_id, date, barber_id } = req.query;
  if (!tenant_id || !date) {
    return res.status(400).json({ error: 'tenant_id_and_date_required' });
  }

  try {
    // 1. Generar bloques base (09:00 a 18:00 cada 30 min, igual que en tu vista)
    const baseSlots = [];
    for (let m = 9 * 60; m <= 18 * 60; m += 30) {
      baseSlots.push(minutesToTime(m));
    }

    // 2. Buscar bloqueos del staff para ese día
    const offParams = [tenant_id, date];
    let offWhere = 'tenant_id = $1 AND day_date = $2::date';
    if (barber_id) {
      offParams.push(barber_id);
      offWhere += ' AND barber_id = $3';
    }

    const { rows: timeOffRows } = await pool.query(
      `SELECT barber_id, all_day, start_time, end_time
       FROM staff_time_off
       WHERE ${offWhere}`,
      offParams
    );

    // Si hay bloqueo de todo el día para el barbero consultado (o sin filtro de barbero)
    const fullDayBlocked = timeOffRows.some(r => r.all_day);

    // 3. Buscar citas ya ocupadas en ese día (hora Caracas)
    const apptParams = [tenant_id, date];
    let apptWhere = `tenant_id = $1
      AND (starts_at AT TIME ZONE 'America/Caracas')::date = $2::date
      AND status IN ('pending', 'confirmed')`;
    if (barber_id) {
      apptParams.push(barber_id);
      apptWhere += ' AND barber_id = $3';
    }

    const { rows: bookedRows } = await pool.query(
      `SELECT starts_at FROM appointments WHERE ${apptWhere}`,
      apptParams
    );

    const bookedTimes = new Set(
      bookedRows.map(r =>
        new Date(r.starts_at).toLocaleTimeString('en-GB', {
          timeZone: 'America/Caracas',
          hour: '2-digit',
          minute: '2-digit'
        })
      )
    );

    // 4. Armar slots con ISO en -04:00 (America/Caracas)
    const slots = baseSlots.map(time => {
      const slotMin = timeToMinutes(time);
      const blockedByRange = timeOffRows.some(r => {
        if (r.all_day || !r.start_time || !r.end_time) return false;
        return slotMin >= timeToMinutes(r.start_time) && slotMin < timeToMinutes(r.end_time);
      });
      const available = !fullDayBlocked && !blockedByRange && !bookedTimes.has(time);

      return {
        time,
        iso: `${date}T${time}:00-04:00`,
        available
      };
    });

    res.json({
      date,
      closed: fullDayBlocked,
      slots
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;