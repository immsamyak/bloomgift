import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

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

    // Append a new gift to a public "collect / receive" wish tree
    if (req.method === 'POST' || req.method === 'PATCH') {
      if (record.mode !== 'collect') {
        return res.status(403).json({ error: 'This tree does not accept new gifts' });
      }
      const gift = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!gift || typeof gift !== 'object' || !gift.message) {
        return res.status(400).json({ error: 'Invalid gift payload' });
      }
      if (!Array.isArray(record.gifts)) record.gifts = [];
      if (record.gifts.length >= 25) {
        return res.status(409).json({ error: 'This tree is full (25 gifts max)' });
      }
      const cleanGift = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: String(gift.label || 'Gift').slice(0, 28),
        from: String(gift.from || 'A friend').slice(0, 32),
        message: String(gift.message).slice(0, 240),
        box: String(gift.box || '#c9243b').slice(0, 12),
        rib: String(gift.rib || '#f5d27a').slice(0, 12),
        shape: String(gift.shape || 'cube').slice(0, 12),
        spot: gift.spot ? String(gift.spot).slice(0, 20) : undefined,
        pos: Array.isArray(gift.pos) && gift.pos.length === 3 ? gift.pos.map(Number) : undefined,
        ang: typeof gift.ang === 'number' ? gift.ang : 0,
      };
      record.gifts.push(cleanGift);
      await redis.set(`tree:${id}`, JSON.stringify(record));
      return res.status(201).json({ ok: true, count: record.gifts.length });
    }

    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const isCollect = record.mode === 'collect';
    const isOwner = isCollect && owner && record.ownerKey && owner === record.ownerKey;
    const safeData = { ...record };
    delete safeData.ownerKey;

    // Hide secret messages on public collect trees unless opened with owner key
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
