// Points du mode crash. Chaque choc rapporte selon sa violence ; chaque voiture de plus prise dans la même série
// monte le multiplicateur ; les tonneaux donnent un bonus. La série est encaissée quand tout se calme, puis on repart.
// Le module de crash prévient par crash.onImpact(A, B, violence, proche) ; tout le reste se lit ici.

const fmt = (n) => Math.round(n).toLocaleString('en-US');
// >>> FRÔLER mode Near Miss : on marque en frôlant les voitures à vive allure ; le moindre contact fait perdre la série en cours
const CLES_TOP = { crash: 'lowsun.top', nearmiss: 'lowsun.top.nm' };
const NM_ECART = 1.6, NM_CALME = 3.5;      // écart latéral maximal (m) entre les carrosseries ; série encaissée après 3,5 s sans frôler
// <<< FRÔLER

export class Score {
  constructor({ crash, hud = true }) {
    this.crash = crash;
    this.total = 0; this.vu = 0;                 // total encaissé, total affiché (qui le rattrape)
    this.serie = null;                           // { pts, autos: Set, chocs, tours, calme, max }
    this.record = 0; this.meilleure = 0;
    this.roll0 = null; this.rollAcc = 0;
    this.pop = []; this.fin = 0;
    this.nSeries = 0;
    // partie en cours : tout repart de zéro à chaque voiture détruite (demande de Lovis)
    this.partie = this.nouvellePartie();
    this.remVues = 0; this.onFin = null;
    // FRÔLER : un classement par mode ; le mode du jeu (crash ou nearmiss) est posé par main.js. DÉFI : this.daily, posé par daily.js
    this.mode = 'crash'; this.daily = null; this.onDaily = null; this.tops = {};
    for (const m in CLES_TOP) { try { this.tops[m] = JSON.parse(localStorage.getItem(CLES_TOP[m]) || '[]').filter(x => x && x.s > 0).slice(0, 100); } catch { this.tops[m] = []; } }
    // classement mondial (fonction api/scores du site en ligne) : pseudo gardé sur l'appareil, modifiable dans le classement
    this.nom = '';
    try { this.nom = (localStorage.getItem('lowsun.nom') || '').slice(0, 12); } catch { /* rien */ }
    if (this.nom.length < 2) { this.nom = 'DRIVER' + (100 + Math.floor(Math.random() * 900)); try { localStorage.setItem('lowsun.nom', this.nom); } catch { /* rien */ } }
    // identifiant aléatoire de l'appareil : une seule ligne par joueur au classement mondial, même s'il change de pseudo (jamais affiché)
    try { this.pid = localStorage.getItem('lowsun.pid') || ''; } catch { this.pid = ''; }
    if (!/^[A-Za-z0-9_-]{12,40}$/.test(this.pid)) {
      const a = new Uint8Array(12); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; });
      this.pid = Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem('lowsun.pid', this.pid); } catch { /* rien */ }
    }
    this.mondes = {};      // classements mondiaux déjà lus, par nom (crash, nearmiss, daily-…)
    this.enLigne = !/^(localhost|127\.|192\.168\.)/.test(location.hostname) && location.protocol === 'https:';      // pas de classement mondial en local
    this.onEvent = null;                         // (nom) : 'choc_leger', 'choc_fort', 'tonneau', 'carambolage', 'record'
    try { this.record = +localStorage.getItem('lowsun.record') || 0; } catch { /* stockage indisponible */ }
    crash.onImpact = (A, B, sev, proche) => this.impact(A, B, sev, proche);
    this.el = hud ? { box: document.getElementById('score'), total: document.getElementById('sc-total'), serie: document.getElementById('sc-serie'),
      pts: document.getElementById('sc-pts'), mult: document.getElementById('sc-mult'), info: document.getElementById('sc-info'), pop: document.getElementById('sc-pop') } : null;
    if (this.el && !this.el.box) this.el = null;
    this.tAff = 0;
  }

  get top() { return this.tops[this.mode] || this.tops.crash; }
  get mult() { return this.serie ? Math.min(10, Math.max(1, this.serie.nm ? this.serie.n : this.serie.autos.size)) : 1; }
  nouvellePartie() { return { autos: 0, objets: 0, tours: 0, series: 0, max: 0, nm: 0, combo: 0, best: 9, vmax: 0 }; }
  // remet le score à zéro (nouvelle course, démo, changement de mode)
  remettre() { this.serie = null; this.total = 0; this.vu = 0; this.pop = []; this.fin = 0; this.partie = this.nouvellePartie(); this.remVues = this.crash.stats.remises || 0; }

  // >>> FRÔLER
  // Cherche les voitures qui viennent de croiser ou d'être doublées tout près, à bonne vitesse.
  guette() {
    const c = this.crash, w = c.world, p = w.p, actif = this.mode === 'nearmiss' && c.on && !c.playerDyn && !c.fadePhase && !this.demo;
    for (const t of w.traffic) {
      const ds = t.s - p.s, d0 = t._nm;
      t._nm = ds;
      if (!actif || t.body || d0 === undefined || (d0 > 0) === (ds > 0) || Math.abs(ds) > 10) continue;
      const vS = p.v * Math.cos(p.yaw - (p.derive2 || 0)), gap = Math.abs(t.d - p.d) - 1.88, dv = Math.abs(vS - t.cur * t.dir);      // DEUX SENS : vitesses le long du boulevard
      if (gap > NM_ECART || p.v < 14 || dv < 8) continue;
      this.frole(Math.max(0, gap), dv, t.dir * Math.sign(vS || 1) < 0, p.v);
    }
  }
  frole(gap, dv, enFace, v) {
    if (!this.serie) { this.serie = { nm: true, pts: 0, n: 0, best: 9, calme: 0, autos: new Set(), tours: 0, max: 0 }; this.nSeries++; }
    const S = this.serie;
    S.n++; S.calme = 0; S.best = Math.min(S.best, gap); S.max = Math.max(S.max, v);
    const pres = gap < 0.45 ? 3 : gap < 0.9 ? 2 : 1;
    const base = Math.round(25 * (dv / 10) * pres * (enFace ? 1.5 : 1)) * 10, g = base * this.mult;
    S.pts += g;
    const nom = pres === 3 ? 'Razor close' : pres === 2 ? 'Close call' : 'Near miss';
    this.dire(enFace ? `${nom} · oncoming` : nom, `+${fmt(g)}`);
    if (this.onFrole) this.onFrole(pres, S.n, enFace, v);
  }
  // un contact : la série en cours est perdue
  perdre(raison) {
    const S = this.serie;
    if (!S || !S.nm) return;
    this.serie = null;
    if (S.n > 0) this.dire(raison, `combo lost · ${fmt(S.pts)}`);
    if (S.n >= 3 && this.onPerdu) this.onPerdu(S);
  }
  // DÉFIS, POLICE : une prime versée tout de suite au total de la partie
  prime(pts, titre) {
    if (!(pts > 0) || !this.crash.on) return;
    this.total += pts; this.partie.primes = (this.partie.primes || 0) + pts;
    this.dire(titre, `+${fmt(pts)}`);
  }
  // CASCADE : un saut (temps en l'air) compte dans la série en cours, avec son multiplicateur ; en Near Miss, sans casser le combo
  cascade(pts, titre) {
    const c = this.crash;
    if (!c.on || !(pts > 0)) return 0;
    if (!this.serie) {
      this.serie = this.mode === 'nearmiss' ? { nm: true, pts: 0, n: 0, best: 9, calme: 0, autos: new Set(), tours: 0, max: 0 } : { pts: 0, autos: new Set(), chocs: 0, tours: 0, calme: 0, max: 0, objets: 0 };
      this.nSeries++; this.tonVus = c.stats.tonneaux || 0;
    }
    const S = this.serie, g = Math.round(pts * this.mult);
    S.pts += g; S.calme = 0; S.sauts = (S.sauts || 0) + 1;
    this.partie.sauts = (this.partie.sauts || 0) + 1;
    this.dire(titre, `+${fmt(g)}`);
    return g;
  }
  // <<< FRÔLER

  impact(A, B, sev, proche) {
    const c = this.crash;
    if (!c.on) return;
    const pb = c.pb, joueur = A === pb || B === pb;
    // POINTS : une voiture touchée par le joueur (même un léger accrochage) est « lancée » pendant 25 s : tout ce qu'elle percute compte,
    // et ce qu'elle percute est lancé à son tour (réaction en chaîne). Marqué avant le seuil : un petit coup qui la fait partir en toupie compte.
    const now = performance.now(), frais = (X) => X && X !== pb && X.parJoueur && now - X.parJoueur < 25000;
    if (joueur || frais(A) || frais(B)) { if (A && A !== pb) A.parJoueur = now; if (B && B !== pb) B.parJoueur = now; }
    if (sev < 1.2) return;
    if (this.mode === 'nearmiss') { if (joueur) this.perdre(sev > 9 ? 'Crash' : 'Contact'); return; }
    // POINTS : seul compte ce que le joueur a mis en branle. Une voiture qu'il percute est « lancée » (parJoueur), et celles qu'elle
    // percute à son tour aussi (réaction en chaîne). Deux voitures qui s'accrochent sans lui, au carrefour ou plus loin : rien.
    void proche;
    if (!(A && A.parJoueur === now) && !(B && B.parJoueur === now) && !joueur) return;      // rien à voir avec le joueur
    // une série s'ouvre sur un choc du joueur, ou sur un choc d'une voiture qu'il a lancée (même après que son propre choc a été encaissé)
    if (!this.serie) {
      this.serie = { pts: 0, autos: new Set(), chocs: 0, tours: 0, calme: 0, max: 0 };
      this.tonVus = c.stats.tonneaux || 0;
      this.nSeries++;
    }
    const S = this.serie;
    S.calme = 0; S.chocs++; S.max = Math.max(S.max, sev);
    let nouvelles = 0;
    for (const X of [A, B]) if (X && X !== pb && !S.autos.has(X)) { S.autos.add(X); nouvelles++; }
    const m = this.mult;
    const base = Math.round(40 * Math.pow(sev, 1.5) / 10) * 10;
    let gain = base * m;
    if (nouvelles) {
      gain += 1000 * S.autos.size * nouvelles;
      if (S.autos.size >= 2) this.dire(`${S.autos.size} cars`, `×${m}`);
      if (S.autos.size === 3 && this.onEvent) this.onEvent('carambolage');
    }
    S.pts += gain;
    if (sev > 22 && joueur) this.dire('Big hit', `+${fmt(base * m)}`);
    if (joueur && this.onEvent) this.onEvent(sev > 16 ? 'choc_fort' : (sev < 7 ? 'choc_leger' : ''));
  }

  // Un objet du décor ou un passant percuté : il compte dans la série en cours (ou en ouvre une), avec le multiplicateur.
  casse(pts, label) {
    const c = this.crash;
    if (!c.on || !(pts > 0)) return 0;
    // POINTS : cassé par une épave que le joueur n'a pas lancée, ça ne compte pas ; par une épave lancée, ça compte dans la série ouverte
    const par = this.auteur;
    if (par && par !== c.pb && !(par.parJoueur && performance.now() - par.parJoueur < 25000)) return 0;      // épave lancée par le joueur il y a moins de 25 s
    if (this.mode === 'nearmiss') { if (!par) this.perdre('Contact'); return 0; }      // FRÔLER : renverser le décor, c'est toucher
    if (!this.serie) { this.serie = { pts: 0, autos: new Set(), chocs: 0, tours: 0, calme: 0, max: 0, objets: 0 }; this.nSeries++; this.tonVus = c.stats.tonneaux || 0; }
    const S = this.serie, g = Math.round(pts * this.mult);
    S.calme = 0; S.objets = (S.objets || 0) + 1; S.pts += g;
    if (label) this.dire(label, `+${fmt(g)}`);
    return g;
  }

  dire(titre, detail) {
    this.pop.push({ titre, detail, t: 0 });
    if (this.pop.length > 3) this.pop.shift();
  }

  // dt réel (pas le temps ralenti du jeu)
  frame(dt) {
    const c = this.crash, S = this.serie;
    this.guette();      // FRÔLER
    if (S && S.nm) { S.calme += dt; if (S.calme > NM_CALME) this.encaisser(); }
    else if (S) {
      // tonneaux : chaque voiture qui se retourne près du joueur (compteur du module de crash)
      const nt = c.stats.tonneaux || 0;
      if (this.tonVus === undefined) this.tonVus = nt;
      while (this.tonVus < nt) {
        this.tonVus++; S.tours++;
        const g = 1500 * this.mult; S.pts += g; S.calme = 0;
        this.dire(S.tours > 1 ? `${S.tours} barrel rolls` : 'Barrel roll', `+${fmt(g)}`);
        if (S.tours === 1 && this.onEvent) this.onEvent('tonneau');
      }
      S.calme += dt;
      if (S.calme > 2.4 && !c.playerDyn) this.encaisser();
    }
    // la voiture vient d'être remise sur la route : la partie est finie
    const rem = c.stats.remises || 0;
    // DÉFI : pendant le défi du jour, une voiture détruite ne finit pas la partie (c'est le chrono qui la finit)
    if (rem !== this.remVues) { this.remVues = rem; if (this.daily) { if (this.serie && !this.serie.nm) this.encaisser(); else this.serie = null; } else this.finDePartie(); }
    for (const p of this.pop) p.t += dt;
    while (this.pop.length && this.pop[0].t > 2.2) this.pop.shift();
    if (this.fin > 0) this.fin -= dt;
    this.vu += (this.total - this.vu) * (1 - Math.exp(-dt * 5));
    if (this.total - this.vu < 6) this.vu = this.total;
    this.tAff -= dt;
    if (this.el && this.tAff <= 0) { this.tAff = 0.05; this.afficher(); }
  }

  encaisser() {
    const S = this.serie;
    this.serie = null; this.roll0 = null; this.rollAcc = 0;
    if (!S || S.pts <= 0) return;
    this.total += S.pts;
    const P = this.partie; P.autos += S.autos.size; P.objets += S.objets || 0; P.tours += S.tours; P.series++;
    if (S.nm) { P.nm += S.n; P.combo = Math.max(P.combo, S.n); P.best = Math.min(P.best, S.best); P.vmax = Math.max(P.vmax, S.max); } else P.max = Math.max(P.max, S.max);
    if (this.onBank) this.onBank(S);
    this.derniere = S; this.fin = 2.6;
    this.meilleure = Math.max(this.meilleure, S.pts);
    if (S.pts > this.record) { this.record = S.pts; try { localStorage.setItem('lowsun.record', String(S.pts)); } catch { /* rien */ } }
  }

  // Fin de partie : la voiture est détruite et remise sur la route. Le score est classé, le décompte s'affiche, tout repart de zéro.
  finDePartie() {
    if (this.demo) { this.serie = null; this.total = 0; this.vu = 0; this.partie = { autos: 0, objets: 0, tours: 0, series: 0, max: 0 }; return; }      // DÉMO : rien n'est classé
    if (this.serie) this.encaisser();
    const pts = Math.round(this.total), P = this.partie;
    // DÉFI : le défi du jour a son propre bilan (daily.js)
    if (this.daily) { this.daily = null; const D = this.onDaily; this.total = 0; this.vu = 0; this.partie = this.nouvellePartie(); this.derniere = null; this.fin = 0; if (this.el) this.el.serie.classList.remove('on', 'fin'); if (D) D(pts, P); return; }
    let rang = 0;
    if (pts > 0) {
      this.top.push(this.mode === 'nearmiss' ? { s: pts, t: Date.now(), nm: P.nm, c: P.combo } : { s: pts, t: Date.now(), a: P.autos, o: P.objets });
      this.top.sort((x, y) => y.s - x.s);
      this.top.length = Math.min(this.top.length, 100);
      rang = this.top.findIndex(x => x.s === pts) + 1;
      try { localStorage.setItem(CLES_TOP[this.mode] || CLES_TOP.crash, JSON.stringify(this.top)); } catch { /* stockage indisponible */ }
    }
    const f = document.getElementById('fin');
    if (f && pts > 0 && this.el) {
      const lignes = [];
      if (P.autos) lignes.push([P.autos > 1 ? 'Cars wrecked' : 'Car wrecked', P.autos]);
      if (P.objets) lignes.push(['Things smashed', P.objets]);
      if (P.tours) lignes.push([P.tours > 1 ? 'Barrel rolls' : 'Barrel roll', P.tours]);
      if (P.max > 0) lignes.push(['Biggest hit', Math.round(P.max * 3.6) + ' km/h']);
      if (P.nm) { lignes.length = 0; lignes.push(['Near misses', P.nm], ['Best combo', '×' + Math.min(10, P.combo) + (P.combo > 10 ? ` (${P.combo})` : '')], ['Closest pass', Math.round(P.best * 100) + ' cm'], ['Top speed', Math.round(P.vmax * 3.6) + ' km/h']); }
      f.innerHTML = '<div class="t">' + (this.mode === 'nearmiss' ? 'Near Miss · run over' : 'Run over') + '</div><div class="s"></div><div class="r"></div><div class="l"></div>';
      f.querySelector('.s').textContent = fmt(pts);
      f.querySelector('.r').textContent = rang ? (rang === 1 ? 'New best run' : `#${rang} of your top ${this.top.length}`) : '';
      const l = f.querySelector('.l');
      for (const [k, v] of lignes) { const d = document.createElement('div'); d.innerHTML = '<span></span><b></b>'; d.firstChild.textContent = k; d.lastChild.textContent = v; l.appendChild(d); }
      f.classList.add('on'); clearTimeout(this.tFin); this.tFin = setTimeout(() => f.classList.remove('on'), 5200);
      const ligneRang = f.querySelector('.r'), local = ligneRang.textContent;
      this.envoyer(pts, this.mode === 'nearmiss' ? P.nm : P.autos, this.mode === 'nearmiss' ? 'nearmiss' : 'crash').then((j) => { if (j && j.rang) ligneRang.textContent = `New best · World #${j.rang} · ${this.nom}`; else if (j && j.moi) ligneRang.textContent = `Your best: World #${j.moi}`; else if (j) ligneRang.textContent = local + ' · not in the world top 100 yet'; });
    }
    this.derniere = null; this.fin = 0;
    if (this.el) this.el.serie.classList.remove('on', 'fin');
    this.total = 0; this.vu = 0; this.partie = this.nouvellePartie();
    if (this.onFin) this.onFin(pts, rang);
    if (this.onEvent && rang === 1 && pts > 0) this.onEvent('record');
  }

  // Envoie une partie au classement mondial ; sans réseau ou hors du site en ligne, on reste sur le classement de l'appareil.
  // board : crash (par défaut), nearmiss, daily-AAAA-MM-JJ ; c : voitures (crash) ou frôlements (nearmiss)
  async envoyer(pts, c, board = 'crash') {
    if (!this.enLigne) return null;
    try {
      const r = await fetch('api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: this.nom, s: pts, c, board, pid: this.pid }) });
      if (!r.ok) return null;
      const j = await r.json();
      if (j && j.top) this.mondes[board] = j.top;
      return j;
    } catch { return null; }
  }
  async lireMonde(board = 'crash', per = 'all') {
    // PÉRIODES : meilleur du jour, du mois, de l'année (le classement de toujours : per = 'all')
    if (per && per !== 'all') {
      if (!this.enLigne) return null;
      const cle = board + '@' + per;
      try { const r = await fetch('api/scores?board=' + encodeURIComponent(board) + '&period=' + per + '&pid=' + encodeURIComponent(this.pid)); if (!r.ok) return null; const j = await r.json(); return (this.mondes[cle] = j.top || []); } catch { return null; }
    }
    if (!this.enLigne) return null;
    try { const r = await fetch('api/scores?board=' + encodeURIComponent(board) + '&pid=' + encodeURIComponent(this.pid)); if (!r.ok) return null; const j = await r.json(); return (this.mondes[board] = j.top || []); } catch { return null; }
  }
  get monde() { return this.mondes.crash || null; }

  // Classement : les 100 meilleures parties de tous les joueurs (ou, hors ligne, celles de cet appareil).
  // o : { board, titre, unite, local } ; par défaut, le classement du mode en cours (crash ou Near Miss)
  classement(montrer, o) {
    const b = document.getElementById('top');
    if (!b) return;
    const voir = montrer === undefined ? !b.classList.contains('on') : montrer;
    if (voir) {
      const nm = this.mode === 'nearmiss';
      o = o || (nm ? { board: 'nearmiss', titre: 'Near Miss · world top 100', unite: 'near misses', local: this.tops.nearmiss, titreLocal: 'Near Miss · top 100 on this device' }
                   : { board: 'crash', titre: 'World top 100', unite: 'cars', local: this.tops.crash, titreLocal: 'Top 100 runs on this device' });
      // PÉRIODES : onglets toujours / année / mois / jour, pour les classements crash et Near Miss (pas pour un défi du jour)
      const avecPer = this.enLigne && (o.board === 'crash' || o.board === 'nearmiss'), per = avecPer ? (this.periode || 'all') : 'all';
      const NOMS_PER = { all: 'All time', year: 'This year', month: 'This month', day: 'Today' };
      const dessiner = (L, mondial) => {
        b.innerHTML = '<div class="t"></div>' + (avecPer ? '<nav class="per">' + Object.keys(NOMS_PER).map(k => `<button data-per="${k}"${k === per ? ' class="on"' : ''}>${NOMS_PER[k]}</button>`).join('') + '</nav>' : '') +
          '<div class="n"><span>Your name</span><input maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false"></div><ol></ol><div class="c">L or tap outside the list to close</div>';
        b.querySelector('.t').textContent = mondial ? (per === 'all' ? o.titre : o.titre.replace('top 100', 'top 100 · ' + NOMS_PER[per].toLowerCase())) : (o.titreLocal || o.titre);
        for (const bt of b.querySelectorAll('.per button')) bt.addEventListener('click', (e) => { e.stopPropagation(); this.periode = bt.dataset.per; this.classement(true, o); });
        const inp = b.querySelector('input');
        inp.value = this.nom;
        for (const ev of ['keydown', 'keyup', 'pointerdown', 'touchstart']) inp.addEventListener(ev, (e) => e.stopPropagation());
        inp.addEventListener('input', () => {
          const v = inp.value.replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 12);
          if (v !== inp.value) inp.value = v;
          if (v.trim().length >= 2) { this.nom = v.trim(); try { localStorage.setItem('lowsun.nom', this.nom); } catch { /* rien */ } }
        });
        const ol = b.querySelector('ol');
        if (!L.length) { const li = document.createElement('li'); li.textContent = o.vide || (this.enLigne ? 'No runs yet. Be the first.' : 'No run yet. Go break something.'); li.className = 'v'; ol.appendChild(li); }
        L.forEach((x) => {
          const li = document.createElement('li'), d = new Date(x.t);
          li.innerHTML = '<b></b><i></i><span></span>'; li.firstChild.textContent = fmt(x.s);
          li.children[1].textContent = mondial ? x.n : '';
          if (mondial && (x.moi !== undefined ? x.moi : x.n === this.nom)) li.className = 'moi';      // sa propre ligne seulement
          const k = mondial ? x.c : (x.nm !== undefined ? x.nm : x.a);
          li.lastChild.textContent = `${k || 0} ${o.unite} · ${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`;
          ol.appendChild(li);
        });
      };
      const cle = per === 'all' ? o.board : o.board + '@' + per, cache = this.mondes[cle];
      if (cache) dessiner(cache, true); else if (per === 'all') dessiner(o.local || [], false); else dessiner([], true);
      this.lireMonde(o.board, per).then((L) => { if (L && b.classList.contains('on') && document.activeElement !== b.querySelector('input')) dessiner(L, true); });
    }
    b.classList.toggle('on', voir);
  }

  afficher() {
    const e = this.el, c = this.crash, S = this.serie, D = this.fin > 0 ? this.derniere : null;
    const on = c.on;
    if (e.box.classList.contains('on') !== on) e.box.classList.toggle('on', on);
    if (!on) return;
    const t = fmt(this.vu);
    if (e.total.textContent !== t) e.total.textContent = t;
    const actif = S || D;
    if (e.serie.classList.contains('on') !== !!actif) e.serie.classList.toggle('on', !!actif);
    e.serie.classList.toggle('fin', !S && !!D);
    if (actif) {
      const X = S || D, m = Math.min(10, Math.max(1, X.nm ? X.n : X.autos.size));
      e.pts.textContent = '+' + fmt(X.pts);
      e.mult.textContent = m > 1 ? '×' + m : '';
      const bouts = [];
      if (X.nm) bouts.push(X.n > 1 ? `${X.n} near misses` : X.n ? '1 near miss' : '', X.n ? `closest ${Math.round(X.best * 100)} cm` : '');
      if (X.sauts) bouts.push(X.sauts > 1 ? `${X.sauts} jumps` : '1 jump');      // FRÔLER
      if (X.autos.size) bouts.push(X.autos.size > 1 ? `${X.autos.size} cars` : '1 car');
      if (X.tours) bouts.push(X.tours > 1 ? `${X.tours} barrel rolls` : '1 barrel roll');
      if (X.objets) bouts.push(X.objets > 1 ? `${X.objets} things smashed` : '1 thing smashed');
      e.info.textContent = bouts.filter(Boolean).join(' · ');
    }
    const p = this.pop[this.pop.length - 1];
    const txt = p ? `${p.titre} ${p.detail}` : '';
    if (e.pop.textContent !== txt) { e.pop.textContent = txt; e.pop.classList.remove('on'); void e.pop.offsetWidth; if (txt) e.pop.classList.add('on'); }
  }

  etat() {
    const S = this.serie;
    return { total: this.total, serie: S ? S.pts : 0, mult: this.mult, autos: S ? S.autos.size : 0, tours: S ? S.tours : 0, series: this.nSeries, meilleure: this.meilleure, record: this.record };
  }
}
