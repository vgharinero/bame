import { redisStorage } from '../../storage/redis/dist/index.js';
import { loadClient } from './clients.mjs';

const url = process.env.BAME_REDIS_URL;
if (!url) throw new Error('Set BAME_REDIS_URL to a Redis for tests');
const { Redis } = loadClient('ioredis');

export default redisStorage(new Redis(url), { prefix: 'bame-contract' });
