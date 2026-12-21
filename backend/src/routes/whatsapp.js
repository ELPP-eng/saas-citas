const express = require('express');
const router = express.Router();

const VERIFY_TOKEN = process.env.WA_VERIFY_TOKEN || 'barberia_verify_2026';
const WA_TOKEN = process.env.WA_TOKEN;
const PHONE_NUMBER_ID = process.env.WA_PHONE_NUMBER_ID;
const API_BASE = process.env.API_BASE || 'http://127.0.0.1:3000';
const DEFAULT_TENANT_ID = 'cf438c34-4bc3-4fc6-a89c-1844e95ccf4d';

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}`;
}

async function sendWhatsAppText(to, body) {
  if (!WA_TOKEN || !PHONE_NUMBER_ID) return;
  await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WA_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body, preview_url: true }
    })
  });
}

async function sendConfirmButtons(to, code, summaryText) {
  if (!WA_TOKEN || !PHONE_NUMBER_ID) return;
  await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WA_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: summaryText },
        action: {
          buttons: [
            { type: 'reply', reply: { id: `CONFIRMAR:${code}`, title: 'Confirmar' } },
            { type: 'reply', reply: { id: `CANCELAR:${code}`, title: 'Cancelar' } }
          ]
        }
      }
    })
  });
}

// 1. Verificación del Webhook (Meta)
router.get('/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// 2. Recepción de mensajes y botones (Meta)
router.post('/whatsapp', async (req, res) => {
  res.sendStatus(200);

  console.log('WEBHOOK POST RECIBIDO:', JSON.stringify(req.body));

  try {
    const msg = req.body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!msg) return;

    const from = msg.from;
    const text = (
      msg.text?.body ||
      msg.interactive?.button_reply?.id ||
      ''
    ).trim();

    if (/^(CONFIRMAR|CANCELAR):CITA-\d{4}$/i.test(text)) {
      const [action, code] = text.toUpperCase().split(':');
      if (action === 'CONFIRMAR') {
        const r = await fetch(`${API_BASE}/api/appointment-intents/${code}/confirm`, {
          method: 'POST'
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok) {
          await sendWhatsAppText(from, `Listo, tu cita *${code}* quedó confirmada.`);
        } else if (r.status === 409) {
          await sendWhatsAppText(from, `Ese horario ya se ocupó. Escribe *agendar* para elegir otro.`);
        } else if (r.status === 410) {
          await sendWhatsAppText(from, `La solicitud *${code}* venció. Escribe *agendar* para crear una nueva.`);
        } else {
          await sendWhatsAppText(from, data.error || `No se pudo confirmar *${code}*.`);
        }
      } else {
        const r = await fetch(`${API_BASE}/api/appointment-intents/${code}/cancel`, {
          method: 'POST'
        });
        if (r.ok) {
          await sendWhatsAppText(from, `Solicitud *${code}* cancelada.`);
        } else {
          await sendWhatsAppText(from, `No se pudo cancelar *${code}*.`);
        }
      }
      return;
    }

    const codeMatch = text.toUpperCase().match(/\bCITA-\d{4}\b/);
    if (codeMatch) {
      const code = codeMatch[0];
      const r = await fetch(`${API_BASE}/api/appointment-intents/${code}`);
      if (!r.ok) {
        await sendWhatsAppText(from, `No encontré la solicitud *${code}*.`);
        return;
      }
      const intent = await r.json();
      const summary =
        `Solicitud *${code}*:\n` +
        `• Fecha: ${intent.date || intent.appointment_date || '-'}\n` +
        `• Hora: ${intent.time || intent.start_time || '-'}\n` +
        `• Estado: ${intent.status || 'PENDING'}`;
      await sendConfirmButtons(from, code, summary);
      return;
    }

    if (/\b(cita|agendar|reservar|turno|hola)\b/i.test(text)) {
      const baseUrl = getPublicBaseUrl(req);
      const url = `${baseUrl}/reservar.html?tenant_id=${DEFAULT_TENANT_ID}&phone=${encodeURIComponent(from)}`;
      await sendWhatsAppText(
        from,
        `¡Hola! Elige tu barbero, servicio, día y hora aquí:\n${url}`
      );
    }
  } catch (err) {
    console.error('Error en /webhook/whatsapp:', err);
  }
});

module.exports = router;