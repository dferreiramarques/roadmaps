'use strict';
/* monco-sync.js — Roadmaps aberto a partir de um projecto monco (/app?projecto=<uuid>).
 *
 * Substitui window.RMSync (sync.js, Google + Drive) por um objecto com a mesma interface, ligado à fatia `roadmaps`
 * do projecto no Supabase (js/monco.js). Assim o app.js quase não muda: chama RMSync.changed(), RMSync.start()…
 * como sempre.
 *
 * Sessão: a Casca tem a sessão completa; esta aba recebe só um token de acesso no #hash (guardado no sessionStorage)
 * e volta à Casca (?ir=roadmaps) para um novo quando está a expirar — nunca com alterações por gravar.
 * Sem projecto no endereço, este ficheiro não faz nada. */
(function () {
  var projecto = new URLSearchParams(location.search).get('projecto');
  if (!projecto) return;

  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  var ROT = { 'gravado': 'Saved to project', 'por-gravar': 'Unsaved…', 'a-gravar': 'Saving…', 'conflito': 'Conflict', 'erro': 'Not saved' };
  var SYNC = { 'gravado': 'synced', 'por-gravar': 'syncing', 'a-gravar': 'syncing', 'conflito': 'error', 'erro': 'error' };
  var cfg = window.ROADMAPS_MONCO || {};
  var id = String(projecto).toLowerCase();
  var casca = String(cfg.cascaUrl || 'https://nimble.monco.io').replace(/\/+$/, '');
  var supa = null, store = null, nome = '', soLeitura = true, acesso = null, utilizador = null, vigia = null;
  var hooks = { getData: function () { return { roadmaps: [], current: '' }; }, applyData: function () {}, onStatus: function () {}, onGate: function () {}, onSignedIn: function () {}, toast: function () {} };

  var salvo = {};
  var armazem = (function () {
    try { var s = window.sessionStorage; s.setItem('mb-teste', '1'); s.removeItem('mb-teste'); return s; }
    catch (e) { return { getItem: function (k) { return k in salvo ? salvo[k] : null; }, setItem: function (k, v) { salvo[k] = String(v); }, removeItem: function (k) { delete salvo[k]; } }; }
  })();

  var $ = function (s) { return document.querySelector(s); };
  function mk(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function urlCasca() { return casca + '/app#/p/' + encodeURIComponent(id) + '/apps'; }

  /* a porta faz de ecrã «a abrir / não abre»: sem os botões do Google em modo monco */
  function porta(titulo, msg, comCasca) {
    hooks.onGate(msg || '', 'monco');
    $('#gate-title').textContent = titulo;
    var lede = $('#gate-lede'); if (lede) lede.hidden = true;
    $('#gate-btn').hidden = true;
    $('#gate-switch').hidden = true;
    var a = $('#gate-casca');
    if (!a) {
      a = mk('a', 'btn btn--primary btn--lg', 'Back to the Casca');
      a.id = 'gate-casca';
      $('#gate-msg').before(a);
    }
    a.href = urlCasca();
    a.hidden = !comCasca;
    document.title = titulo + ' · Roadmaps';
  }

  /* um salto à Casca por tentativa: de volta sem sessão em menos de 15 s → dizê-lo (sem ciclo de redirecções) */
  function pedirSessao(motivo) {
    var agora = Date.now(), ult = Number(armazem.getItem('mb-ir') || 0);
    if (agora - ult < 15000) return porta('Can’t open the project', (motivo ? motivo + ' ' : '') + 'Couldn’t get the session from the Casca — open the project there and try again.', true);
    armazem.setItem('mb-ir', String(agora));
    var tema = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    location.replace(casca + '/app?ir=roadmaps&projecto=' + encodeURIComponent(id) + '&tema=' + tema);
  }

  function vigiar() {
    if (vigia || !supa.soAcesso()) return;
    vigia = setInterval(function () {
      if (supa.expiraEm() > 120000) return;
      if (store && store.porGravar()) return;
      pedirSessao('');
    }, 15000);
  }

  function ha(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return '';
    var min = Math.round((Date.now() - t) / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return min + ' min ago';
    if (min < 60 * 24) return Math.round(min / 60) + ' h ago';
    return 'on ' + new Date(t).toLocaleDateString();
  }

  function renderEstado(e) {
    if (!store) return;
    e = e || store.estado();
    if (soLeitura) hooks.onStatus('synced', 'View only');
    else hooks.onStatus(SYNC[e.fase], ROT[e.fase] + (e.fase === 'gravado' && e.versao ? ' · v' + e.versao : ''));
    var b = $('#monco-aviso');
    b.textContent = '';
    function botao(texto, primario, fn) { var x = mk('button', 'btn btn--sm ' + (primario ? 'btn--primary' : 'btn--outline'), texto); x.type = 'button'; x.addEventListener('click', fn); return x; }
    function acoes(lista) { var d = mk('div', 'mbanner__actions'); lista.forEach(function (x) { d.appendChild(x); }); return d; }
    if (e.conflito) {
      var c = e.conflito, u = supa.utilizador();
      var quem = u && c.por === u.id ? 'You saved from another tab or browser' : (c.nome || '…') + ' saved';
      b.appendChild(mk('p', null, quem + ' ' + ha(c.em) + ' (version ' + c.versao + ') after you opened the project. Your changes are not saved yet.'));
      b.appendChild(acoes([
        botao('Use their version', false, function () { hooks.applyData(store.usarDeles()); hooks.toast('Version ' + store.estado().versao + ' loaded'); }),
        botao('Save over it', true, function () { store.gravarPorCima(); })
      ]));
    } else if (e.erro) {
      b.appendChild(mk('p', null, 'Couldn’t save to the project: ' + e.erro));
      b.appendChild(acoes([botao('Try again', true, function () { store.gravarJa(); })]));
    } else if (soLeitura) {
      b.appendChild(mk('p', null, acesso === 'leitor' ? 'View only: you are a reader in this project.' : 'View only: your access to this project doesn’t include Roadmaps.'));
    }
    b.hidden = !b.firstChild;
  }

  function abrir() {
    var s = RMMonco.store(supa, id);
    s.abrir().then(function (info) {
      store = s;
      nome = info.nome;
      acesso = info.acesso;
      soLeitura = !info.podeEscrever;
      document.body.classList.toggle('is-ro', soLeitura);
      $('#monco-strip').hidden = false;
      $('#monco-nome').textContent = info.nome;
      MoncoBarra.montar($('#mb'), { atual: 'roadmaps', cascaUrl: casca, projecto: id });
      var u = supa.utilizador() || {};
      utilizador = { email: u.email || '', name: (u.email || '').split('@')[0] || 'monco' };
      s.aoEstado(renderEstado);
      s.aoMudar(function (novo, i) { hooks.applyData(novo); if (i && i.nome) hooks.toast('Version ' + i.versao + ' loaded — saved by ' + i.nome); });
      hooks.applyData(s.ler());
      hooks.onSignedIn(utilizador);
      renderEstado();
      vigiar();
    }, function (e) {
      if (e && e.status === 401) return pedirSessao('The session expired.');
      porta('Can’t open the project', (e && e.message) || 'unknown error', true);
    });
  }

  function start() {
    document.body.classList.add('is-monco');
    porta('Opening the project…', '', false);
    if (!UUID.test(id)) { porta('Can’t open the project', 'The address doesn’t carry a valid project.', true); return Promise.resolve('signedout'); }
    if (!cfg.supabaseUrl || !window.Supa || !window.RMMonco || !window.MoncoBarra) { porta('Can’t open the project', 'The monco configuration is missing.', true); return Promise.resolve('signedout'); }
    supa = Supa.criar({ url: cfg.supabaseUrl, key: cfg.supabaseKey, storage: armazem });
    var tema = supa.lerTema(location.hash);
    if (tema && window.NimbleTheme) NimbleTheme.set(tema);   // segue o tema da Casca
    var limparHash = function () { history.replaceState(null, '', location.pathname + location.search); };
    var passo = supa.lerHash(location.hash)
      ? supa.entrarComHash(location.hash).then(function () { armazem.removeItem('mb-ir'); limparHash(); })
      : Promise.resolve();
    return passo.then(function () {
      if (!supa.utilizador()) { pedirSessao(''); return 'signedout'; }
      abrir();
      return 'running';
    }, function (e) { limparHash(); porta('Can’t open the project', 'The session from the Casca failed: ' + e.message, true); return 'signedout'; });
  }

  window.addEventListener('beforeunload', function (ev) {
    if (store && store.porGravar()) { store.gravarJa(); ev.preventDefault(); ev.returnValue = ''; }
  });

  function ShareError() {}
  function AuthError() {}
  var semPartilha = function () { return Promise.reject(new Error('Sharing is off in monco projects.')); };

  window.RMSync = {
    monco: true,
    init: function (h) { for (var k in h) hooks[k] = h[k]; },
    start: start,
    changed: function () { if (store && !soLeitura) store.escrever(hooks.getData()); },
    signIn: function () { location.href = urlCasca(); },
    /* «sair» num projecto = voltar à Casca, depois de gravar */
    signOut: function () {
      var ir = function () { location.href = urlCasca(); return false; };
      return store && store.porGravar() ? store.gravarJa().then(ir, ir) : Promise.resolve(ir());
    },
    user: function () { return utilizador; },
    retryBoot: start,
    share: { create: semPartilha, revoke: semPartilha, hasScope: function () { return false; }, queueRevoke: function () {}, publish: function () {}, ShareError: ShareError, AuthError: AuthError },
    isReady: function () { return !!store; },
    isOffline: function () { return false; },
    hasUnsynced: function () { return !!store && store.porGravar(); },
    localData: function () { return null; },
    readOnly: function () { return soLeitura; },
    projectName: function () { return nome; },
    taxonomy: function () { return store ? store.taxonomia() : []; }
  };
})();
