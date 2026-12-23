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

// Fecha y hora actual en America/Caracas
function getNowCaracas() {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); // YYYY-MM-DD
  const timeStr = now.toLocaleTimeString('en-GB', {
    timeZone: 'America/Caracas',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  return { dateStr, nowMin: timeToMinutes(timeStr) };
}

router.get('/', async (req, res) => {
  const { tenant_id, date, barber_id, service_id } = req.query;
  if (!tenant_id || !date) {
    return res.status(400).json({ error: 'tenant_id_and_date_required' });
  }

  try {
    // 1. Obtener duración del servicio (30 min por defecto)
    let step = 30;
    if (service_id) {
      const svcRes = await pool.query(
        `SELECT duration_min FROM services WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
        [service_id, tenant_id]
      );
      if (svcRes.rows.length > 0 && Number(svcRes.rows[0].duration_min) > 0) {
        step = Math.max(15, Number(svcRes.rows[0].duration_min));
      }
    }

    // 2. Generar bloques base (09:00 a 20:00 según la duración del servicio)
    const startMin = 9 * 60;
    const endMin = 20 * 60;
    const baseSlots = [];
    for (let m = startMin; m <= endMin - step; m += step) {
      baseSlots.push(minutesToTime(m));
    }

    // 3. Buscar bloqueos del staff para ese día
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

    const fullDayBlocked = timeOffRows.some(r => r.all_day);

    // 4. Buscar citas ya ocupadas en ese día (hora Caracas)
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

    // 5. Hora actual para bloquear horas que ya pasaron si la fecha es hoy
    const { dateStr: todayCaracas, nowMin } = getNowCaracas();
    const isToday = date === todayCaracas;
    const isPastDay = date < todayCaracas;

    // 6. Armar slots con ISO en -04:00 (America/Caracas)
    const slots = baseSlots.map(time => {
      const slotMin = timeToMinutes(time);
      const blockedByRange = timeOffRows.some(r => {
        if (r.all_day || !r.start_time || !r.end_time) return false;
        return slotMin >= timeToMinutes(r.start_time) && slotMin < timeToMinutes(r.end_time);
      });
      const alreadyPassed = isPastDay || (isToday && slotMin <= nowMin);
      const available = !fullDayBlocked && !blockedByRange && !bookedTimes.has(time) && !alreadyPassed;

      return {
        time,
        iso: `${date}T${time}:00-04:00`,
        available
      };
    });

    res.json({
      date,
      duration_min: step,
      closed: fullDayBlocked || isPastDay,
      slots
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'db_error' });
  }
});

module.exports = router;