import { Redis } from '@upstash/redis';
import crypto from 'crypto';

const redis = Redis.fromEnv();

function hashPasscode(passcode, salt) {
  return crypto.createHash('sha256').update(`${salt}:${passcode}`).digest('hex');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.gifts)) {
      return res.status(400).json({ error: 'Invalid tree payload' });
    }
    const id = crypto.randomBytes(6).toString('base64url');
    const mode = payload.mode === 'collect' ? 'collect' : 'send';
    const rawPass = typeof payload.ownerPasscode === 'string' ? payload.ownerPasscode.trim() : '';
    const record = { ...payload, mode };
    delete record.ownerPasscode; // never store plaintext passcode

    if (mode === 'collect') {
      const ownerKey = crypto.randomBytes(8).toString('base64url');
      record.ownerKey = ownerKey;
      if (rawPass.length >= 4 && rawPass.length <= 32) {
        const salt = crypto.randomBytes(8).toString('hex');
        record.passSalt = salt;
        record.passHash = hashPasscode(rawPass, salt);
      }
      await redis.set(`tree:${id}`, JSON.stringify(record));
      return res.status(201).json({
        id,
        mode,
        hasPasscode: !!record.passHash,
        url: `/christmas/index.html?board=${id}`,
        ownerUrl: `/christmas/index.html?board=${id}&owner=${ownerKey}`,
      });
    }

    await redis.set(`tree:${id}`, JSON.stringify(record));
    return res.status(201).json({ id, mode, url: `/christmas/index.html?tree=${id}` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to save Christmas tree' });
  }
}
