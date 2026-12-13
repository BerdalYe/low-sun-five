// Low Sun: the Cloudflare Worker. The files are served as they are (assets, see wrangler.toml): the website at /, the game at /game/.
// The Worker only answers what isn't a file: the leaderboards (scores.js, D1 database), at /game/api/scores (the game asks with a
// relative path) and at /api/scores (older copies of the game, and the website).
import { onRequestGet, onRequestPost, CORS } from './scores.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/scores' || url.pathname === '/game/api/scores') {
      if (request.method === 'GET') return onRequestGet({ request, env });
      if (request.method === 'POST') return onRequestPost({ request, env });
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });      // PORTALS: the browser asks first
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST, OPTIONS' } });
    }
    return env.ASSETS.fetch(request);
  },
};
