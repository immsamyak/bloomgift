import { Redis } from '@upstash/redis';
import crypto from 'crypto';

const redis = Redis.fromEnv();

function hashPasscode(passcode, salt) {
  return crypto.createHash('sha256').update(`${salt}:${passcode}`).digest('hex');
}

function safeEqualHex(a, b) {
  const ab = Buffer.from(a, 'hex'), bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function stripSecrets(record) {
  const safe = { ...record };
  delete safe.ownerKey;
  delete safe.passSalt;
  delete safe.passHash;
  safe.hasPasscode = !!record.passHash;
  return safe;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();

  const { id, owner } = req.query;
  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Missing tree id' });
  }

  try {
    const raw = await redis.get(`tree:${id}`);
    if (!raw) return res.status(404).json({ error: 'Christmas tree not found' });
    const record = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (req.method === 'POST' || req.method === 'PATCH') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Invalid request body' });
      }

      // Unlock owner access via secret passcode
      if (body.action === 'unlock') {
        if (record.mode !== 'collect' || !record.passHash || !record.passSalt) {
          return res.status(403).json({ error: 'No owner passcode is set for this tree' });
        }
        const pass = typeof body.passcode === 'string' ? body.passcode.trim() : '';
        if (!pass || !safeEqualHex(hashPasscode(pass, record.passSalt), record.passHash)) {
          return res.status(401).json({ error: 'Incorrect passcode' });
        }
        return res.status(200).json({
          ok: true,
          isOwner: true,
          ownerUrl: `/christmas/index.html?board=${id}&owner=${record.ownerKey}`,
          data: stripSecrets(record),
        });
      }

      // Append a new gift to a public "collect / receive" wish tree
      if (record.mode !== 'collect') {
        return res.status(403).json({ error: 'This tree does not accept new gifts' });
      }
      if (!body.message) {
        return res.status(400).json({ error: 'Invalid gift payload' });
      }
      if (!Array.isArray(record.gifts)) record.gifts = [];
      if (record.gifts.length >= 25) {
        return res.status(409).json({ error: 'This tree is full (25 gifts max)' });
      }
      const cleanGift = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: String(body.label || 'Gift').slice(0, 28),
        from: String(body.from || 'A friend').slice(0, 32),
        message: String(body.message).slice(0, 240),
        box: String(body.box || '#c9243b').slice(0, 12),
        rib: String(body.rib || '#f5d27a').slice(0, 12),
        shape: String(body.shape || 'cube').slice(0, 12),
        spot: body.spot ? String(body.spot).slice(0, 20) : undefined,
        pos: Array.isArray(body.pos) && body.pos.length === 3 ? body.pos.map(Number) : undefined,
        ang: typeof body.ang === 'number' ? body.ang : 0,
      };
      record.gifts.push(cleanGift);
      await redis.set(`tree:${id}`, JSON.stringify(record));
      return res.status(201).json({ ok: true, count: record.gifts.length });
    }

    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const isCollect = record.mode === 'collect';
    const isOwner = isCollect && owner && record.ownerKey && owner === record.ownerKey;
    const safeData = stripSecrets(record);

    if (isCollect && !isOwner) {
      safeData.gifts = (record.gifts || []).map(g => ({
        id: g.id,
        box: g.box,
        rib: g.rib,
        shape: g.shape,
        spot: g.spot,
        pos: g.pos,
        ang: g.ang,
        from: g.from || '',
        locked: true,
      }));
    }

    return res.status(200).json({ id, isOwner: !!isOwner, data: safeData });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to access Christmas tree' });
  }
}
