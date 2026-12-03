// Low Sun : le Worker Cloudflare. Les fichiers du jeu sont servis tels quels (assets, voir wrangler.toml) ;
// le Worker ne répond qu'à ce qui n'est pas un fichier : /api/scores, les classements (scores.js, base D1).
import { onRequestGet, onRequestPost } from './scores.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/scores') {
      if (request.method === 'GET') return onRequestGet({ request, env });
      if (request.method === 'POST') return onRequestPost({ request, env });
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
    }
    return env.ASSETS.fetch(request);
  },
};
