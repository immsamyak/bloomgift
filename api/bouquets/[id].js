import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { id } = req.query;
  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Missing bouquet id' });
  }

  try {
    const raw = await redis.get(`bouquet:${id}`);
    if (!raw) return res.status(404).json({ error: 'Bouquet not found' });
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return res.status(200).json({ id, data });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to load bouquet' });
  }
}
