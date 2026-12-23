import { Redis } from '@upstash/redis';
import crypto from 'crypto';

const redis = Redis.fromEnv();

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
    await redis.set(`tree:${id}`, JSON.stringify(payload));
    return res.status(201).json({ id, url: `/christmas/index.html?tree=${id}` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to save Christmas tree' });
  }
}
