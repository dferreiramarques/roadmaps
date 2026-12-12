'use strict';
// Roadmaps em modo monco: a limpeza da fatia `roadmaps` e o store (gravar_fatia com versão, conflito, leitor).
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../public/js/monco.js');

const PROJ = '5e3e47e0-0000-4000-8000-000000000001';
const EU = { id: 'u-eu', email: 'eu@monco.io' };
const TODAS = ['casca', 'roadmaps', 'taskboards', 'diagramico', 'veredicto'];

/* Supabase falso em memória: as chamadas que o store usa */
function supaFalso(o = {}) {
  const st = {
    fatias: o.fatias || [
      { app: 'roadmaps', dados: { app: 'roadmaps', version: 1, current: null, roadmaps: [] }, versao: 1, por: null, em: null },
      { app: 'casca', dados: { canvas: { nome: 'Receitas', taxonomia: ['Pesquisa', ' pesquisa ', 'Partilha', 7] } }, versao: 3 }
    ],
    membros: o.membros || [{ conta: EU.id, acesso: 'editor', apps: TODAS }],
    gravacoes: [],
    falhar: false
  };
  return {
    st,
    utilizador: () => EU,
    perfis: () => Promise.resolve([{ conta: 'u-ana', nome: 'Ana' }]),
    lerProjecto: () => Promise.resolve(o.semProjecto ? null : { id: PROJ, nome: 'Receitas' }),
    lerFatias: () => Promise.resolve(JSON.parse(JSON.stringify(st.fatias))),
    listarMembros: () => Promise.resolve(st.membros),
    gravarFatia: (p, app, dados, versaoLida) => {
      if (st.falhar) return Promise.reject(new Error('falha de rede'));
      st.gravacoes.push({ app, dados, versaoLida });
      const f = st.fatias.find(x => x.app === app);
      if (f.versao !== versaoLida) return Promise.resolve({ ok: false, conflito: true, versao: f.versao, dados: f.dados, por: f.por, em: f.em });
      f.dados = dados; f.versao++; f.por = EU.id; f.em = new Date().toISOString();
      return Promise.resolve({ ok: true, versao: f.versao });
    }
  };
}

const rm = (extra = {}) => ({ id: 'rmp_a1', name: 'Receitas', now: [{ id: 'fea_1', title: 'Pesquisa por ingredientes' }], next: [], later: [], shipped: [], releases: [], ...extra });
const espera = ms => new Promise(r => setTimeout(r, ms));
const opts = { atraso: 5, documento: null };

test('limparFatia: lixo dá vazio e nunca lança', () => {
  for (const x of [null, undefined, 42, 'x', {}, { roadmaps: 'x' }, { roadmaps: [null, 3, { name: '' }] }]) assert.deepEqual(M.limparFatia(x), { current: '', roadmaps: [] });
});

test('limparFatia: campos conhecidos com caps; share e o resto caem', () => {
  const { roadmaps: [r], current } = M.limparFatia({ current: 'nao-existe', roadmaps: [{
    id: 'rmp_a1', name: '  Receitas  ', tagline: 'x'.repeat(200), url: 'javascript:alert(1)', lang: 'pt', version: '1.2.0', color: '#00FF00',
    share: { fileId: 'abcdefghijkl' }, lixo: 1, updatedAt: '17',
    now: [{ id: 'fea_1', title: ' A ', tone: 'roxo', tag: 'Beta', when: 'Q1 2027', x: 1 }, { title: '' }, null],
    next: [{ id: 'fea_1', title: 'id repetido' }], later: 'x',
    shipped: [{ id: 'fea_9', title: 'Feito', shippedAt: 5 }],
    releases: [{ version: '1.0.0', closedAt: 9, items: [{ id: 'fea_8', title: 'Velho' }] }, { version: 'má versão!' }]
  }] });
  assert.equal(current, 'rmp_a1');
  assert.equal(r.name, 'Receitas');
  assert.equal(r.tagline.length, 140);
  assert.equal(r.url, '');
  assert.equal(r.lang, 'pt');
  assert.equal(r.color, '#00FF00');
  assert.equal(r.updatedAt, 17);
  assert.equal(r.share, undefined);
  assert.equal(r.lixo, undefined);
  assert.deepEqual(r.now, [{ id: 'fea_1', title: 'A', description: '', tag: 'Beta', tone: 'secondary', when: 'Q1 2027' }]);
  assert.equal(r.next.length, 1);
  assert.match(r.next[0].id, /^fea_/);
  assert.notEqual(r.next[0].id, 'fea_1');
  assert.deepEqual(r.later, []);
  assert.equal(r.shipped[0].shippedAt, 5);
  assert.equal(r.releases.length, 1);
  assert.equal(r.releases[0].items[0].id, 'fea_8');
});

test('fatiaDe e taxonomiaDe', () => {
  const f = M.fatiaDe({ current: 'rmp_a1', roadmaps: [rm({ share: { fileId: 'x' } })] });
  assert.equal(f.app, 'roadmaps');
  assert.equal(f.version, 1);
  assert.equal(f.current, 'rmp_a1');
  assert.equal(f.roadmaps[0].share, undefined);
  assert.deepEqual(M.taxonomiaDe({ canvas: { taxonomia: ['Pesquisa', ' pesquisa ', 'Partilha', 7, 'x'.repeat(40)] } }), ['Pesquisa', 'Partilha', 'x'.repeat(20)]);
  assert.deepEqual(M.taxonomiaDe(null), []);
});

test('store: abrir lê o roadmap, a taxonomia e o acesso', async () => {
  const supa = supaFalso();
  supa.st.fatias[0].dados.roadmaps = [rm()];
  const s = M.store(supa, PROJ, opts);
  const info = await s.abrir();
  assert.deepEqual(info, { nome: 'Receitas', podeEscrever: true, acesso: 'editor', versao: 1 });
  assert.equal(s.ler().roadmaps[0].now[0].id, 'fea_1');
  assert.deepEqual(s.taxonomia(), ['Pesquisa', 'Partilha']);
});

test('store: projecto sem acesso → erro claro', async () => {
  const s = M.store(supaFalso({ semProjecto: true }), PROJ, opts);
  await assert.rejects(s.abrir(), e => e.codigo === 'sem-acesso');
});

test('store: grava com a versão lida; mudar só de separador não grava', async () => {
  const supa = supaFalso();
  const s = M.store(supa, PROJ, opts);
  await s.abrir();
  s.escrever({ current: 'rmp_a1', roadmaps: [rm()] });
  assert.equal(s.estado().fase, 'por-gravar');
  await espera(20);
  assert.equal(supa.st.gravacoes.length, 1);
  assert.equal(supa.st.gravacoes[0].versaoLida, 1);
  assert.equal(supa.st.gravacoes[0].app, 'roadmaps');
  assert.equal(s.estado().fase, 'gravado');
  assert.equal(s.estado().versao, 2);
  s.escrever({ current: 'outro', roadmaps: [rm()] });
  await espera(20);
  assert.equal(supa.st.gravacoes.length, 1);
});

test('store: conflito fica à espera; usar a versão deles ou gravar por cima', async () => {
  const supa = supaFalso();
  const s = M.store(supa, PROJ, opts);
  await s.abrir();
  supa.st.fatias[0].versao = 5;
  supa.st.fatias[0].dados = { roadmaps: [rm({ name: 'Deles' })] };
  supa.st.fatias[0].por = 'u-ana';
  s.escrever({ roadmaps: [rm({ name: 'Meu' })] });
  await espera(20);
  assert.equal(s.estado().fase, 'conflito');
  assert.equal(s.estado().conflito.versao, 5);
  assert.equal(s.estado().conflito.nome, 'Ana');
  s.escrever({ roadmaps: [rm({ name: 'Meu 2' })] });
  await espera(20);
  assert.equal(supa.st.gravacoes.length, 1, 'não grava sozinho por cima');
  await s.gravarPorCima();
  assert.equal(s.estado().fase, 'gravado');
  assert.equal(supa.st.fatias[0].dados.roadmaps[0].name, 'Meu 2');

  supa.st.fatias[0].versao = 9;
  supa.st.fatias[0].dados = { roadmaps: [rm({ name: 'Outra vez deles' })] };
  s.escrever({ roadmaps: [rm({ name: 'Meu 3' })] });
  await espera(20);
  assert.equal(s.estado().fase, 'conflito');
  const d = s.usarDeles();
  assert.equal(d.roadmaps[0].name, 'Outra vez deles');
  assert.equal(s.estado().fase, 'gravado');
  assert.equal(s.estado().versao, 9);
});

test('store: leitor (ou editor sem roadmaps) não grava', async () => {
  for (const membros of [[{ conta: EU.id, acesso: 'leitor', apps: TODAS }], [{ conta: EU.id, acesso: 'editor', apps: ['taskboards'] }]]) {
    const supa = supaFalso({ membros });
    const s = M.store(supa, PROJ, opts);
    const info = await s.abrir();
    assert.equal(info.podeEscrever, false);
    assert.equal(s.escrever({ roadmaps: [rm()] }), false);
    await espera(20);
    assert.equal(supa.st.gravacoes.length, 0);
  }
});

test('store: falha de rede guarda o pendente e deixa tentar de novo', async () => {
  const supa = supaFalso();
  const s = M.store(supa, PROJ, opts);
  await s.abrir();
  supa.st.falhar = true;
  s.escrever({ roadmaps: [rm()] });
  await espera(20);
  assert.equal(s.estado().fase, 'erro');
  assert.ok(s.porGravar());
  supa.st.falhar = false;
  await s.gravarJa();
  assert.equal(s.estado().fase, 'gravado');
  assert.equal(supa.st.fatias[0].dados.roadmaps[0].name, 'Receitas');
});

test('store: reler adopta versão nova sem alterações locais e avisa quem gravou', async () => {
  const supa = supaFalso();
  const s = M.store(supa, PROJ, opts);
  await s.abrir();
  const avisos = [];
  s.aoMudar((d, i) => avisos.push([d.roadmaps[0].name, i.versao, i.nome]));
  supa.st.fatias[0].versao = 4;
  supa.st.fatias[0].por = 'u-ana';
  supa.st.fatias[0].dados = { roadmaps: [rm({ name: 'Novo' })] };
  supa.st.fatias[1].dados.canvas.taxonomia = ['Social'];
  await s.reler();
  assert.deepEqual(avisos, [['Novo', 4, 'Ana']]);
  assert.deepEqual(s.taxonomia(), ['Social']);
});
