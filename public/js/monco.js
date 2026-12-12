'use strict';
/* monco.js — Roadmaps em modo monco: o roadmap de um projecto monco vive na fatia `roadmaps` do Supabase
 * (nimble-suite/docs/esquema-projecto.md §3.2), não no Drive.
 *
 * - limparFatia(): nunca confiar no que vem da base — só os campos conhecidos, ids únicos, caps; sem `share`
 *   (a partilha pública é do Drive e não existe num projecto).
 * - taxonomiaDe(): as tags da canvas da Casca (fatia `casca`), sugeridas ao etiquetar uma feature.
 * - store(): a costura. abrir() carrega projecto, fatias e acesso; ler() devolve a memória; escrever(dados) actualiza
 *   a memória e agenda gravar_fatia (debounce) com a versão lida. Conflito → fica à espera do humano
 *   (usarDeles / gravarPorCima); nunca grava por cima sozinho. Mesmo desenho do Taskboards e do Veredicto.
 *
 * Sem DOM: corre no browser (window.RMMonco) e no Node (testes). */
(function (raiz) {
  var COLS = ['now', 'next', 'later'];
  var TONES = ['success', 'info', 'warn', 'danger', 'secondary', 'contrast'];
  var LANGS = ['en', 'pt', 'es', 'fr', 'de', 'it', 'nl'];
  var RE_ID = /^[A-Za-z0-9_-]{1,24}$/;
  var RE_VERSAO = /^[0-9A-Za-z][0-9A-Za-z.-]{0,19}$/;
  var RE_COR = /^#[0-9a-f]{6}$/i;
  var LIM = { roadmaps: 20, itens: 100, releases: 50 };

  function texto(v, max) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''; }
  function inteiro(v) { var n = Math.floor(Number(v)); return isFinite(n) && n > 0 ? n : 0; }
  function url(v) { v = typeof v === 'string' ? v.trim() : ''; return /^https?:\/\/\S+$/i.test(v) ? v.slice(0, 200) : ''; }
  function idNovo(prefixo) { return (prefixo || '') + Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 7); }

  function item(it, vistos, novoId) {
    if (!it || typeof it !== 'object') return null;
    var title = texto(it.title, 80);
    if (!title) return null;
    var id = typeof it.id === 'string' && RE_ID.test(it.id) && !vistos[it.id] ? it.id : novoId('fea_');
    vistos[id] = true;
    return { id: id, title: title, description: texto(it.description, 280), tag: texto(it.tag, 20), tone: TONES.indexOf(it.tone) >= 0 ? it.tone : 'secondary', when: texto(it.when, 12) };
  }
  function entregues(lista, vistos, novoId) {
    return (Array.isArray(lista) ? lista : []).slice(0, LIM.itens).map(function (it) {
      var n = item(it, vistos, novoId);
      if (n) n.shippedAt = inteiro(it.shippedAt) || Date.now();
      return n;
    }).filter(Boolean);
  }

  function roadmap(raw, vistos, novoId) {
    if (!raw || typeof raw !== 'object') return null;
    var name = texto(raw.name, 40);
    if (!name) return null;
    var id = typeof raw.id === 'string' && RE_ID.test(raw.id) && !vistos[raw.id] ? raw.id : novoId('rmp_');
    vistos[id] = true;
    var r = { id: id, name: name, tagline: texto(raw.tagline, 140), url: url(raw.url) };
    COLS.forEach(function (c) { r[c] = (Array.isArray(raw[c]) ? raw[c] : []).slice(0, LIM.itens).map(function (it) { return item(it, vistos, novoId); }).filter(Boolean); });
    r.lang = LANGS.indexOf(raw.lang) >= 0 ? raw.lang : 'en';
    if (RE_VERSAO.test(raw.version || '')) r.version = raw.version;
    r.shipped = entregues(raw.shipped, vistos, novoId);
    r.releases = (Array.isArray(raw.releases) ? raw.releases : []).slice(0, LIM.releases).map(function (v) {
      return v && RE_VERSAO.test(v.version || '') ? { version: v.version, closedAt: inteiro(v.closedAt) || Date.now(), items: entregues(v.items, vistos, novoId) } : null;
    }).filter(Boolean);
    if (RE_COR.test(raw.color || '')) r.color = raw.color;
    if (inteiro(raw.updatedAt)) r.updatedAt = inteiro(raw.updatedAt);
    return r;
  }

  /* dados da fatia (ou um backup) → { current, roadmaps } limpos. Lixo → vazio. Nunca lança. */
  function limparFatia(dados, novoId) {
    novoId = novoId || idNovo;
    var d = dados && typeof dados === 'object' ? dados : {};
    var vistos = {};
    var lista = (Array.isArray(d.roadmaps) ? d.roadmaps : []).slice(0, LIM.roadmaps).map(function (r) { return roadmap(r, vistos, novoId); }).filter(Boolean);
    var current = lista.some(function (r) { return r.id === d.current; }) ? d.current : (lista[0] ? lista[0].id : '');
    return { current: current, roadmaps: lista };
  }

  /* o que se grava na fatia: o formato de exportação do Roadmaps (esquema §3.2) */
  function fatiaDe(dados) {
    var l = limparFatia(JSON.parse(JSON.stringify(dados || {})));
    return { app: 'roadmaps', version: 1, current: l.current, roadmaps: l.roadmaps };
  }

  /* as tags da taxonomia da canvas (fatia `casca`) */
  function taxonomiaDe(casca) {
    var t = casca && casca.canvas && Array.isArray(casca.canvas.taxonomia) ? casca.canvas.taxonomia : [];
    var out = [], vistos = {};
    t.forEach(function (x) {
      var s = texto(x, 20);
      if (s && !vistos[s.toLowerCase()]) { vistos[s.toLowerCase()] = true; out.push(s); }
    });
    return out.slice(0, 24);
  }

  /* ── a costura ──────────────────────────────────────────────────────────────
     opts: { atraso (ms, omissão 800), documento (visibilitychange; omissão window.document), agora } */
  function store(supa, projecto, opts) {
    opts = opts || {};
    var atraso = opts.atraso == null ? 800 : opts.atraso;
    var documento = opts.documento !== undefined ? opts.documento : raiz.document;
    var agora = opts.agora || function () { return Date.now(); };

    var st = {
      aberto: false, nome: '', podeEscrever: false, acesso: null,
      dados: { current: '', roadmaps: [] }, taxonomia: [], versao: 0, por: null, em: null, gravado: '',
      pendente: false, emVoo: null, conflito: null, erro: null
    };
    var timer = null;
    var ouvMudar = [], ouvEstado = [];
    var nomes = {};

    function eu() { var u = supa.utilizador(); return u ? u.id : null; }
    /* o que conta para gravar: os roadmaps (mudar de separador, `current`, não grava sozinho) */
    function assinatura(d) { return JSON.stringify(fatiaDe(d).roadmaps); }

    function nomeDe(conta) {
      if (!conta) return Promise.resolve('someone');
      if (conta === eu()) return Promise.resolve('you, in another tab or browser');
      if (nomes[conta]) return Promise.resolve(nomes[conta]);
      return supa.perfis([conta]).then(function (r) {
        var n = r && r[0] && r[0].nome ? String(r[0].nome) : 'someone';
        nomes[conta] = n; return n;
      }, function () { return 'someone'; });
    }

    function estado() {
      return {
        fase: st.conflito ? 'conflito' : st.erro ? 'erro' : st.emVoo ? 'a-gravar' : st.pendente ? 'por-gravar' : 'gravado',
        podeEscrever: st.podeEscrever, acesso: st.acesso, versao: st.versao, por: st.por, em: st.em,
        conflito: st.conflito ? { versao: st.conflito.versao, por: st.conflito.por, em: st.conflito.em, nome: st.conflito.nome } : null,
        erro: st.erro
      };
    }
    function emitir() { var e = estado(); ouvEstado.forEach(function (cb) { cb(e); }); }

    function marcarConflito(c) {
      clearTimeout(timer);
      st.conflito = { versao: c.versao, dados: c.dados, por: c.por || null, em: c.em || null, nome: null };
      var este = st.conflito;
      emitir();
      return nomeDe(este.por).then(function (n) { if (st.conflito === este) { este.nome = n; emitir(); } });
    }

    function porApp(fatias) {
      var por = {};
      (Array.isArray(fatias) ? fatias : []).forEach(function (f) { if (f && f.app) por[f.app] = f; });
      return por;
    }

    function adoptar(f) {
      st.dados = limparFatia(f && f.dados);
      st.gravado = assinatura(st.dados);
      st.versao = f ? Number(f.versao) || 0 : 0;
      st.por = f ? f.por || null : null;
      st.em = f ? f.em || null : null;
    }

    function abrir() {
      return Promise.all([supa.lerProjecto(projecto), supa.lerFatias(projecto), supa.listarMembros(projecto)]).then(function (r) {
        var p = r[0];
        if (!p) { var e = new Error('this project does not exist or you have no access to it'); e.codigo = 'sem-acesso'; throw e; }
        var u = eu();
        var m = (Array.isArray(r[2]) ? r[2] : []).filter(function (x) { return x && x.conta === u; })[0] || null;
        st.nome = String(p.nome || '');
        st.acesso = m ? m.acesso : null;
        st.podeEscrever = !!m && (m.acesso === 'dono' || m.acesso === 'editor') && Array.isArray(m.apps) && m.apps.indexOf('roadmaps') >= 0;
        var por = porApp(r[1]);
        adoptar(por.roadmaps);
        st.taxonomia = taxonomiaDe(por.casca && por.casca.dados);
        st.aberto = true;
        if (documento && documento.addEventListener) {
          documento.addEventListener('visibilitychange', function () { if (documento.visibilityState === 'visible') reler(); });
        }
        emitir();
        return { nome: st.nome, podeEscrever: st.podeEscrever, acesso: st.acesso, versao: st.versao };
      });
    }

    function ler() { return JSON.parse(JSON.stringify(st.dados)); }
    function taxonomia() { return st.taxonomia.slice(); }

    /* dados da interface → memória; só agenda gravação se os roadmaps mudaram */
    function escrever(dados) {
      if (!st.aberto || !st.podeEscrever) return false;
      st.dados = limparFatia(JSON.parse(JSON.stringify(dados || {})));
      if (assinatura(st.dados) === st.gravado && !st.pendente) return true;
      st.pendente = true;
      st.erro = null;
      if (!st.conflito) { clearTimeout(timer); timer = setTimeout(function () { gravar(); }, atraso); }
      emitir();
      return true;
    }

    function gravar(versaoForcada) {
      clearTimeout(timer);
      if (st.emVoo) return st.emVoo;
      if (!st.pendente || !st.podeEscrever || (st.conflito && versaoForcada == null)) return Promise.resolve(estado());
      var versao = versaoForcada != null ? versaoForcada : st.versao;
      var fatia = fatiaDe(st.dados);
      var assin = JSON.stringify(fatia.roadmaps);
      st.pendente = false;
      st.conflito = null;
      st.emVoo = supa.gravarFatia(projecto, 'roadmaps', fatia, versao).then(function (r) {
        st.emVoo = null;
        if (r && r.ok) {
          st.versao = Number(r.versao) || versao + 1;
          st.por = eu(); st.em = new Date(agora()).toISOString();
          st.gravado = assin;
          st.erro = null;
          if (assinatura(st.dados) !== assin) st.pendente = true;   // mudou durante o voo
        } else if (r && r.conflito) {
          st.pendente = true;
          marcarConflito(r);
        } else {
          st.pendente = true;
          st.erro = 'unexpected server response';
        }
      }, function (e) {
        st.emVoo = null;
        st.pendente = true;
        st.erro = e && e.message ? e.message : 'network error';
      }).then(function () {
        emitir();
        if (st.pendente && !st.conflito && !st.erro) return gravar();   // o que mudou durante o voo
        return estado();
      });
      emitir();
      return st.emVoo;
    }

    function usarDeles() {
      var c = st.conflito;
      if (!c) return ler();
      clearTimeout(timer);
      adoptar({ dados: c.dados, versao: c.versao, por: c.por, em: c.em });
      st.conflito = null; st.pendente = false; st.erro = null;
      emitir();
      return ler();
    }

    function gravarPorCima() {
      var c = st.conflito;
      if (!c) return gravar();
      return gravar(c.versao);
    }

    /* ao voltar ao separador: versão nova sem alterações locais → adoptar e avisar; com alterações por gravar →
       conflito (o humano escolhe). A taxonomia entra sempre. */
    function reler() {
      if (!st.aberto || st.emVoo) return Promise.resolve(null);
      return supa.lerFatias(projecto).then(function (fatias) {
        var por = porApp(fatias);
        st.taxonomia = taxonomiaDe(por.casca && por.casca.dados);
        var f = por.roadmaps;
        if (f && Number(f.versao) !== st.versao) {
          if (st.pendente || st.emVoo) { marcarConflito(f); return { conflito: true }; }
          adoptar(f);
          return nomeDe(st.por).then(function (n) {
            ouvMudar.forEach(function (cb) { cb(ler(), { versao: st.versao, nome: n }); });
            emitir();
            return { versao: st.versao, nome: n };
          });
        }
        return null;
      }, function () { return null; });
    }

    return {
      abrir: abrir, ler: ler, escrever: escrever, taxonomia: taxonomia,
      aoMudar: function (cb) { ouvMudar.push(cb); },
      aoEstado: function (cb) { ouvEstado.push(cb); },
      estado: estado,
      gravarJa: function () { return gravar(); },
      usarDeles: usarDeles, gravarPorCima: gravarPorCima, reler: reler,
      porGravar: function () { return st.pendente || !!st.emVoo; }
    };
  }

  var api = { limparFatia: limparFatia, fatiaDe: fatiaDe, taxonomiaDe: taxonomiaDe, idNovo: idNovo, store: store };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.RMMonco = api;
})(this);
