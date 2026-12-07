/* Music BR — site estático que lê data/musicbr.json (gerado da planilha). */
(function () {
  "use strict";
  var CFG = window.MUSICBR || {};
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var app = $("#app");
  var fmt = new Intl.NumberFormat("pt-BR");
  var n = function (x) { return fmt.format(x); };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
  function ls(fn) { try { return fn(); } catch (e) { return null; } }

  /* ---------- dados ---------- */
  var DB = { discos: [], porId: {}, artistas: {}, atualizado: null, playlists: [] };
  var TIPOS = ["EP", "SINGLE", "DEMO", "BOOTLEG", "OST", "SPLIT", "MIXTAPE", "DELUXE", "BOX", "DVD"];

  function tipoDe(titulo) {
    var m = String(titulo).match(/\[([^\]]+)\]/g) || [];
    for (var i = 0; i < m.length; i++) {
      var t = m[i].slice(1, -1).toUpperCase();
      if (TIPOS.indexOf(t) >= 0) return t;
    }
    return "ÁLBUM";
  }

  function carregar() {
    // logo depois de uma atualização, pula o cache do GitHub Pages para pegar o catálogo novo
    var recente = ls(function () { var v = sessionStorage.getItem("mbr-recente"); sessionStorage.removeItem("mbr-recente"); return v; });
    return fetch("data/musicbr.json" + (recente ? "?t=" + Date.now() : ""), { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("Não consegui ler o catálogo (" + r.status + ").");
      return r.json();
    }).then(function (j) {
      DB.atualizado = j.atualizado;
      DB.discos = j.discos.map(function (l, i) {
        var d = { id: l[0], estilo: l[1], letra: l[2], artista: l[3], ano: l[4], disco: l[5], musicas: l[6] || 0, ordem: i };
        d.tipo = tipoDe(d.disco);
        d.busca = norm(d.artista + " " + d.disco);
        DB.porId[d.id] = d;
        (DB.artistas[d.artista] = DB.artistas[d.artista] || []).push(d);
        return d;
      });
    }).then(carregarPlaylists);
  }

  /* ---------- playlists ----------
   * Criadas pelo Claude (scripts/playlist.py) em data/playlists.json. Editar (capa / apagar) roda a
   * Action "Editar playlist" com o token do GitHub; enquanto o site não republica, a edição fica
   * guardada neste aparelho e já aparece aplicada. */
  var CHAVE_PEND = "mbr-pl-pendentes";
  function carregarPlaylists() {
    return fetch("data/playlists.json?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : { playlists: [] }; })
      .catch(function () { return { playlists: [] }; })
      .then(function (j) { DB.playlists = aplicarPendentes(j.playlists || []); });
  }
  function pendentes() { return ls(function () { return JSON.parse(localStorage.getItem(CHAVE_PEND)); }) || []; }
  function aplicarPendentes(pls) {
    var resta = [];
    pendentes().forEach(function (e) {
      if (Date.now() - e.t > 30 * 60e3) return; // se a Action não publicou em 30 min, vale o que está no site
      var pl = pls.filter(function (p) { return p.id === e.id; })[0];
      if (!pl) return; // já apagada (ou nunca existiu)
      if (e.acao === "apagar") { pls = pls.filter(function (p) { return p !== pl; }); resta.push(e); }
      else if (JSON.stringify(pl.capa) !== JSON.stringify(e.capa)) { pl.capa = e.capa; resta.push(e); }
    });
    ls(function () { localStorage.setItem(CHAVE_PEND, JSON.stringify(resta)); });
    return pls;
  }
  function acharPl(id) { return DB.playlists.filter(function (p) { return p.id === id; })[0]; }
  function mmss(s) { s = Math.round(s || 0); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  function duracaoTotal(s) {
    var m = Math.round((s || 0) / 60);
    return m >= 60 ? Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0") : m + " min";
  }
  // faixas da playlist no formato do player (cada uma com o seu disco)
  function itensPl(pl) {
    return pl.faixas.map(function (f) {
      return { id: f.arq, exibir: titleCase(desembaralha(f.titulo || "")), artista: f.artista, dur: f.dur,
               d: DB.porId[f.disco] || { id: f.disco, disco: "", artista: f.artista } };
    });
  }
  function discosDaPl(pl) {
    var vistos = {}, out = [];
    pl.faixas.forEach(function (f) { var d = DB.porId[f.disco]; if (d && !vistos[d.id]) { vistos[d.id] = 1; out.push(d); } });
    return out;
  }
  function matizPl(id) { var h = 0; for (var k = 0; k < id.length; k++) h = (h * 31 + id.charCodeAt(k)) % 360; return h; }
  function capaTexto(pl) { return '<div class="capa ok pl-texto" style="--h:' + matizPl(pl.id) + '"><span>' + esc(pl.titulo) + "</span></div>"; }
  function capaPl(pl, tipo) {
    var c = tipo || pl.capa || { tipo: "mosaico" };
    if (c.tipo === "disco" && DB.porId[c.disco]) return capa(DB.porId[c.disco]);
    if (c.tipo === "texto") return capaTexto(pl);
    var ds = discosDaPl(pl);
    if (ds.length >= 4) return '<div class="capa ok pl-mosaico">' + ds.slice(0, 4).map(capa).join("") + "</div>";
    return ds.length ? capa(ds[0]) : capaTexto(pl);
  }
  function totalPl(pl) { return pl.faixas.reduce(function (s, f) { return s + (f.dur || 0); }, 0); }
  function cardPl(pl) {
    return '<div class="card-disco card-pl"><a class="card-pl-link" href="#/playlist/' + encodeURIComponent(pl.id) + '">' + capaPl(pl) +
      '<div class="t">' + esc(pl.titulo) + '</div><div class="y">' + n(pl.faixas.length) + " músicas · " + duracaoTotal(totalPl(pl)) + "</div></a>" +
      '<button type="button" class="pl-mais" data-editar-pl="' + esc(pl.id) + '" title="Editar playlist" aria-label="Editar playlist ' + esc(pl.titulo) + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button></div>';
  }
  function paginaPlaylists() {
    var pls = DB.playlists.slice().reverse(); // mais novas primeiro
    app.innerHTML = '<section class="painel-box"><div class="secao-topo"><div><h2>' + n(pls.length) + (pls.length === 1 ? " Playlist" : " Playlists") + "</h2></div></div>" +
      '<form class="pl-criar" id="pl-criar" autocomplete="off"><label class="rotulo" for="pl-pedido">Criar playlist</label>' +
      '<div class="pl-criar-linha"><textarea id="pl-pedido" rows="2" maxlength="2000" placeholder="Peça do seu jeito. Ex.: 30 músicas dos anos 80 de artistas da Bahia; 45 minutos de rock brasileiro em ordem cronológica"></textarea>' +
      '<button type="submit" class="btn" id="pl-criar-btn">Criar</button></div>' +
      '<div id="pc-token-box" class="dlg-token" hidden><label>Token do GitHub <small>(o mesmo do botão de atualizar)</small>' +
      '<input id="pc-token" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…"></label></div>' +
      '<p class="pc-status" id="pc-status" role="status"></p></form>' +
      (pls.length ? avisoDrive("Entre com a conta Google que tem acesso à pasta MUSICBR para ver as capas e ouvir as playlists.") +
        '<div class="grade-capas">' + pls.map(cardPl).join("") + "</div>"
        : '<div class="vazio">Nenhuma playlist ainda. Escreva um pedido acima e ela aparece aqui.</div>') + "</section>";
    ligarCriar();
    hidratarCapas();
  }

  /* criar playlist em linguagem natural: roda a Action "Criar playlist" (o Claude interpreta o pedido),
     acompanha até o fim e espera o site publicar a playlist nova */
  var criando = null; // { pedido, status, tipo } enquanto um pedido está em andamento
  function statusCriar(t, tipo) {
    if (criando) { criando.status = t; criando.tipo = tipo; }
    var el = $("#pc-status");
    if (el) { el.textContent = t; el.className = "pc-status " + (tipo || ""); }
  }
  function ligarCriar() {
    var form = $("#pl-criar");
    if (!form) return;
    $("#pc-token-box").hidden = !!tokenGH();
    if (criando) {
      $("#pl-pedido").value = criando.pedido;
      ocupado($("#pl-criar-btn"), "Criando…");
      statusCriar(criando.status, criando.tipo);
    }
    $("#pl-pedido").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (criando) return;
      var pedido = $("#pl-pedido").value.trim();
      if (pedido.length < 4) return statusCriar("Escreva o que você quer ouvir.", "erro");
      criarPlaylist(pedido);
    });
  }
  async function criarPlaylist(pedido) {
    var token = tokenGH() || ($("#pc-token") ? $("#pc-token").value.trim() : "");
    if (!token) { $("#pc-token-box").hidden = false; $("#pc-token").focus(); return statusCriar("Cole o token do GitHub para criar.", "erro"); }
    var ref = Math.random().toString(36).slice(2, 10);
    criando = { pedido: pedido, status: "", tipo: "" };
    ocupado($("#pl-criar-btn"), "Criando…");
    try {
      statusCriar("Enviando o pedido…");
      var inicio = new Date(Date.now() - 10000).toISOString();
      var d = await ghApi("actions/workflows/criar-playlist.yml/dispatches", token, { method: "POST", body: JSON.stringify({
        ref: "main", inputs: { pedido: pedido, ref: ref }, return_run_details: true }) });
      if (d.status === 403 || d.status === 404) throw Object.assign(new Error("O token não tem permissão para rodar ações no music-br (Actions: Read and write)."), { token: true });
      if (!d.ok) throw new Error("GitHub respondeu " + d.status + ".");
      ls(function () { localStorage.setItem(CHAVE_GH, token); });
      if ($("#pc-token-box")) $("#pc-token-box").hidden = true;
      var runId = null;
      try { runId = (await d.json()).workflow_run_id || null; } catch (e) { /* sem corpo: acha pela lista */ }
      var t0 = Date.now(), run = null;
      while (Date.now() - t0 < 8 * 60 * 1000) {
        await espera(4000);
        var seg = Math.round((Date.now() - t0) / 1000);
        if (runId) run = await (await ghApi("actions/runs/" + runId, token)).json();
        else {
          var l = await (await ghApi("actions/workflows/criar-playlist.yml/runs?event=workflow_dispatch&per_page=1&created=%3E%3D" + encodeURIComponent(inicio), token)).json();
          run = (l.workflow_runs || [])[0] || null;
          if (run) runId = run.id;
        }
        statusCriar(run && run.status !== "queued" ? "O Claude está montando a playlist… " + seg + "s" : "Na fila do GitHub… " + seg + "s");
        if (run && run.status === "completed") break;
      }
      if (!run || run.status !== "completed") throw new Error("Está demorando mais que o normal. Confira a aba Actions do repositório.");
      if (run.conclusion !== "success") throw new Error("A criação falhou (" + run.conclusion + "). Detalhes: " + run.html_url);
      // a Action terminou: espera o site publicar a playlist (ou o motivo da falha)
      var t1 = Date.now();
      while (Date.now() - t1 < 5 * 60 * 1000) {
        statusCriar("Publicando… " + Math.round((Date.now() - t1) / 1000) + "s");
        await espera(5000);
        var j = null;
        try { j = await (await fetch("data/playlists.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (e) { continue; }
        var falha = (j.falhas || []).filter(function (f) { return f.ref === ref; })[0];
        if (falha) throw new Error(falha.motivo);
        var nova = (j.playlists || []).filter(function (p) { return p.ref === ref; })[0];
        if (nova) {
          DB.playlists = aplicarPendentes(j.playlists);
          criando = null;
          location.hash = "#/playlist/" + encodeURIComponent(nova.id);
          return;
        }
      }
      throw new Error("A playlist foi criada, mas o site ainda não publicou. Recarregue a página em um minuto.");
    } catch (e) {
      if (e.token) { ls(function () { localStorage.removeItem(CHAVE_GH); }); if ($("#pc-token-box")) { $("#pc-token-box").hidden = false; $("#pc-token").value = ""; } }
      var msg = e.message;
      criando = null;
      statusCriar(msg, "erro");
      livre($("#pl-criar-btn"));
    }
  }
  function paginaPlaylist(id) {
    var pl = acharPl(id);
    if (!pl) { app.innerHTML = '<div class="vazio">Playlist não encontrada. Ela pode ter sido apagada. <a href="#/playlists">Ver as playlists</a></div>'; return; }
    var itens = itensPl(pl), data = (pl.criada || "").split("-").reverse().join("/");
    app.innerHTML = '<div class="voltar-linha">' + botaoVoltar("#/playlists") + "</div>" +
      '<section class="painel-box"><div class="ficha"><div class="ficha-capa">' + capaPl(pl) + '</div><div class="ficha-info">' +
      '<span class="rotulo">Playlist</span><h1>' + esc(pl.titulo) + "</h1>" +
      (pl.descricao ? '<p class="pl-desc">' + esc(pl.descricao) + "</p>" : "") +
      (pl.pedido ? '<p class="pl-pedido">Pedido: “' + esc(pl.pedido) + "”</p>" : "") +
      (pl.aviso ? '<p class="pl-aviso">' + esc(pl.aviso) + "</p>" : "") +
      '<div class="meta"><span>' + n(itens.length) + (itens.length === 1 ? " música" : " músicas") + "</span><span>" + duracaoTotal(totalPl(pl)) + "</span>" +
      (data ? "<span>criada em " + data + "</span>" : "") + "</div>" +
      '<div class="acoes"><button type="button" class="btn" id="pl-ouvir">▶ Ouvir a playlist</button>' +
      '<button type="button" class="btn sec" data-editar-pl="' + esc(pl.id) + '">Editar</button></div></div></div>' +
      (avisoDrive("Entre com a conta Google que tem acesso à pasta MUSICBR para ouvir esta playlist.") ? '<div class="faixas-vazio">' + avisoDrive("Entre com a conta Google que tem acesso à pasta MUSICBR para ouvir esta playlist.") + "</div>" : "") +
      '<div id="faixas"><ol class="faixas pl-faixas">' + itens.map(function (f, k) {
        var linkArt = DB.artistas[f.artista] ? urlArtista(f.artista) : urlArtista(f.d.artista);
        return '<li data-i="' + k + '" data-id="' + esc(f.id) + '"><span class="n">' + (k + 1) + '</span><span class="pf-t"><b>' + esc(f.exibir) + "</b>" +
          '<small><a href="' + linkArt + '">' + esc(f.artista) + "</a>" + (f.d.disco ? ' · <a href="' + urlDisco(f.d) + '">' + esc(f.d.disco) + "</a>" + (f.d.ano ? " · " + f.d.ano : "") : "") + "</small></span>" +
          '<span class="tam">' + (f.dur ? mmss(f.dur) : "") + "</span></li>";
      }).join("") + "</ol></div></section>";
    $$("#faixas li").forEach(function (li) {
      li.onclick = function (e) { if (e.target.closest("a")) return; Player.tocarLista(pl, itens, Number(li.dataset.i)); };
    });
    $("#pl-ouvir").onclick = function () { Player.tocarLista(pl, itens, 0); };
    Player.marcar();
    hidratarCapas();
  }

  /* editar playlist: trocar a capa ou apagar */
  var plEditando = null, capaEscolhida = null;
  function abrirEditarPl(id) {
    var pl = acharPl(id);
    if (!pl) return;
    plEditando = pl; capaEscolhida = pl.capa || { tipo: "mosaico" };
    $("#pe-nome").textContent = pl.titulo + " · " + n(pl.faixas.length) + " músicas";
    $("#pe-token-box").hidden = !!tokenGH();
    msgPl("");
    var apagar = $("#pe-apagar");
    apagar.classList.remove("confirmar"); apagar.textContent = "Apagar playlist"; apagar.disabled = false;
    $("#pe-salvar").disabled = false;
    var opcoes = [{ tipo: "mosaico", rot: "Mosaico" }, { tipo: "texto", rot: "Só o nome" }]
      .concat(discosDaPl(pl).slice(0, 30).map(function (d) { return { tipo: "disco", disco: d.id, rot: d.disco }; }));
    $("#pe-capas").innerHTML = opcoes.map(function (o, k) {
      var c = o.tipo === "disco" ? { tipo: "disco", disco: o.disco } : { tipo: o.tipo };
      return '<button type="button" data-k="' + k + '" aria-pressed="' + (JSON.stringify(c) === JSON.stringify(capaEscolhida)) + '" title="' + esc(o.rot) + '">' +
        capaPl(pl, c) + "<span>" + esc(o.rot) + "</span></button>";
    }).join("");
    $$("#pe-capas button").forEach(function (b) {
      b.onclick = function () {
        var o = opcoes[Number(b.dataset.k)];
        capaEscolhida = o.tipo === "disco" ? { tipo: "disco", disco: o.disco } : { tipo: o.tipo };
        $$("#pe-capas button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      };
    });
    $("#dlg-pl").showModal();
    hidratarCapas();
  }
  function msgPl(t, tipo) { $("#pe-msg").textContent = t; $("#pe-msg").className = "dlg-msg " + (tipo || ""); }
  async function salvarPl(acao) {
    var pl = plEditando, token = tokenGH() || $("#pe-token").value.trim();
    if (!token) { $("#pe-token-box").hidden = false; $("#pe-token").focus(); return msgPl("Cole o token do GitHub para salvar.", "erro"); }
    $("#pe-salvar").disabled = true; $("#pe-apagar").disabled = true;
    msgPl("Salvando…");
    try {
      var r = await ghApi("actions/workflows/playlist.yml/dispatches", token, { method: "POST", body: JSON.stringify({
        ref: "main", inputs: { acao: acao, id: pl.id, capa: acao === "capa" ? JSON.stringify(capaEscolhida) : "" } }) });
      if (r.status === 403 || r.status === 404) throw Object.assign(new Error("O token não tem permissão para rodar ações no music-br (Actions: Read and write)."), { token: true });
      if (!r.ok) throw new Error("GitHub respondeu " + r.status + ".");
      ls(function () { localStorage.setItem(CHAVE_GH, token); });
      var p = pendentes().filter(function (e) { return e.id !== pl.id; });
      p.push({ acao: acao, id: pl.id, capa: acao === "capa" ? capaEscolhida : null, t: Date.now() });
      ls(function () { localStorage.setItem(CHAVE_PEND, JSON.stringify(p)); });
      if (acao === "apagar") DB.playlists = DB.playlists.filter(function (x) { return x !== pl; });
      else pl.capa = capaEscolhida;
      $("#dlg-pl").close();
      if (acao === "apagar") { if (location.hash === "#/playlists") rota(); else location.hash = "#/playlists"; }
      else rota();
    } catch (e) {
      if (e.token) { ls(function () { localStorage.removeItem(CHAVE_GH); }); $("#pe-token-box").hidden = false; $("#pe-token").value = ""; }
      msgPl(e.message, "erro");
      $("#pe-salvar").disabled = false; $("#pe-apagar").disabled = false;
    }
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-editar-pl]");
    if (b) { e.preventDefault(); abrirEditarPl(b.getAttribute("data-editar-pl")); }
  });
  $("#dlg-pl form").addEventListener("submit", function (e) { e.preventDefault(); salvarPl("capa"); });
  $("#pe-fechar").addEventListener("click", function () { $("#dlg-pl").close(); });
  $("#pe-apagar").addEventListener("click", function () {
    var b = this;
    if (!b.classList.contains("confirmar")) { b.classList.add("confirmar"); b.textContent = "Clique de novo para apagar"; return; }
    salvarPl("apagar");
  });

  var memoStats = null;
  function stats() {
    if (memoStats) return memoStats;
    var s = { discos: DB.discos.length, musicas: 0, artistas: 0, anos: {}, decadas: {}, estilos: {}, tipos: {}, semAno: 0, min: 9999, max: 0, va: 0 };
    DB.discos.forEach(function (d) {
      s.musicas += d.musicas;
      var e = s.estilos[d.estilo] = s.estilos[d.estilo] || { discos: 0, musicas: 0 };
      e.discos++; e.musicas += d.musicas;
      s.tipos[d.tipo] = (s.tipos[d.tipo] || 0) + 1;
      if (d.artista === "VA") s.va++;
      if (d.ano) {
        var a = s.anos[d.ano] = s.anos[d.ano] || { discos: 0, musicas: 0 };
        a.discos++; a.musicas += d.musicas;
        var dec = Math.floor(d.ano / 10) * 10;
        var dd = s.decadas[dec] = s.decadas[dec] || { discos: 0, musicas: 0 };
        dd.discos++; dd.musicas += d.musicas;
        if (d.ano < s.min) s.min = d.ano;
        if (d.ano > s.max) s.max = d.ano;
      } else s.semAno++;
    });
    var arts = Object.keys(DB.artistas).map(function (nome) {
      var ds = DB.artistas[nome];
      return { nome: nome, discos: ds.length, musicas: ds.reduce(function (t, d) { return t + d.musicas; }, 0) };
    });
    s.artistas = arts.length;
    s.listaArtistas = arts;
    s.topDiscos = arts.filter(function (a) { return a.nome !== "VA"; }).sort(function (a, b) { return b.discos - a.discos || b.musicas - a.musicas; });
    s.topMusicas = arts.filter(function (a) { return a.nome !== "VA"; }).sort(function (a, b) { return b.musicas - a.musicas; });
    return (memoStats = s);
  }

  /* ---------- pedaços de HTML ---------- */
  function urlArtista(nome) { return "#/artista/" + encodeURIComponent(nome); }
  function urlDisco(d) { return "#/disco/" + d.id; }
  function iniciais(d) { return (d.artista.replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/).slice(0, 2).map(function (p) { return p[0]; }).join("") || "♪"); }
  function capa(d) { return '<div class="capa" data-capa="' + d.id + '" data-ini="' + esc(iniciais(d)) + '"></div>'; }
  function card(d, semArtista, i) {
    return '<a class="card-disco" href="' + urlDisco(d) + '">' + (i != null ? '<span class="idx">' + String(i + 1).padStart(2, "0") + "</span>" : "") + capa(d) +
      '<div class="t">' + esc(d.disco) + "</div>" +
      (semArtista ? "" : '<div class="a">' + esc(d.artista) + "</div>") +
      '<div class="y">' + (d.ano || "s/ ano") + " · " + n(d.musicas) + " faixas</div></a>";
  }
  function avisoDrive(texto) {
    if (!DriveBR.configurado()) {
      return '<div class="aviso-drive"><span>Capas e player vêm do Google Drive privado. O login do Google ainda não foi configurado neste site.</span></div>';
    }
    if (DriveBR.conectado()) return "";
    return '<div class="aviso-drive"><span>' + (texto || "Entre com a conta Google que tem acesso à pasta MUSICBR para ver as capas e ouvir os discos.") +
      '</span><button type="button" class="btn" data-conectar>Conectar Drive</button></div>';
  }

  // barras horizontais de uma série (um tom só)
  function hbar(linhas, chave, rot) {
    var max = Math.max.apply(null, linhas.map(function (l) { return l[chave]; })) || 1;
    return '<div class="hbar">' + linhas.map(function (l) {
      var nome = l.link ? '<a class="nome" href="' + l.link + '">' + esc(l.nome) + "</a>" : '<span class="nome">' + esc(l.nome) + "</span>";
      return nome + '<div class="trilho" data-tip="<b>' + esc(l.nome) + "</b><br>" + n(l[chave]) + " " + rot + '"><div class="b" style="width:' + (l[chave] / max * 100).toFixed(2) + '%"></div></div>' +
        '<span class="n">' + n(l[chave]) + "</span>";
    }).join("") + "</div>";
  }
  // colunas (por ano/década)
  function colunas(chaves, valor, rotulo, unidade, altura) {
    var vals = chaves.map(valor);
    var max = Math.max.apply(null, vals) || 1;
    var html = '<div class="colunas"' + (altura ? ' style="height:' + altura + 'px"' : "") + ">" + chaves.map(function (k, i) {
      return '<div class="c" data-tip="<b>' + esc(rotulo(k)) + "</b><br>" + n(vals[i]) + " " + unidade + '"><i style="height:' + (vals[i] / max * 100).toFixed(2) + '%"></i></div>';
    }).join("") + "</div>";
    var meio = chaves[Math.floor(chaves.length / 2)];
    // gráfico + eixo numa área com rolagem horizontal: no celular/tablet cada coluna tem largura mínima
    // e o gráfico rola de lado em vez de alargar a página
    return '<div class="colunas-rolagem"><div class="colunas-in" style="--min:' + (chaves.length * 7) + 'px">' + html +
      '<div class="eixo"><span>' + esc(rotulo(chaves[0])) + "</span><span>" + esc(rotulo(meio)) + "</span><span>" + esc(rotulo(chaves[chaves.length - 1])) + "</span></div></div></div>";
  }

  function kpis(s, comShuffle) {
    return '<div class="kpis">' +
      kpi(n(s.discos), "Discos", n(s.tipos["ÁLBUM"] || 0) + " álbuns, " + n(s.discos - (s.tipos["ÁLBUM"] || 0)) + " EPs, singles e outros", "#/discos") +
      kpi(n(s.musicas), "Músicas", "média de " + (s.musicas / s.discos).toFixed(1).replace(".", ",") + " por disco", "#/numeros?m=musicas") +
      kpi(n(s.artistas), "Artistas", n(s.va) + " coletâneas (VA)", "#/artistas") +
      (comShuffle ? '<button type="button" class="kpi kpi-shuffle" id="shuffle-geral"><span class="v"><svg class="ic-aleatorio" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3.5c2.2 0 3.6 1 4.8 2.8l2.4 4.4C14.9 16 16.3 17 18.5 17H21"/><path d="M3 17h3.5c2.2 0 3.6-1 4.8-2.8l.2-.4"/><path d="M15.2 9.2l.3-.4C16.7 7.6 17.6 7 18.5 7H21"/><path d="m18 4 3 3-3 3M18 14l3 3-3 3"/></svg>Shuffle</span>' +
        '<span class="r">Todo o acervo</span><span class="s" id="shuffle-geral-msg">músicas em ordem aleatória</span></button>'
        : kpi(s.min + "–" + s.max, "Anos de lançamento", n(s.semAno) + " discos sem ano", "#/numeros")) + "</div>";
    function kpi(v, r, sub, link) { return '<a class="kpi" href="' + link + '"><span class="v">' + v + '</span><span class="r">' + r + '</span><span class="s">' + sub + "</span></a>"; }
  }

  function decadasHTML(s, medida) {
    var ks = Object.keys(s.decadas).map(Number).sort(function (a, b) { return a - b; });
    return colunas(ks, function (k) { return s.decadas[k][medida]; }, function (k) { return "anos " + String(k).slice(-2) + " (" + k + ")"; }, medida === "discos" ? "discos" : "músicas", 180)
      .replace(/<div class="eixo">[\s\S]*?<\/div>(?=<\/div><\/div>$)/, '<div class="eixo">' + ks.map(function (k) { return "<span>" + String(k).slice(-2) + "</span>"; }).join("") + "</div>");
  }

  function tiposHTML(s) {
    var tip = Object.keys(s.tipos).map(function (k) { return { nome: k === "ÁLBUM" ? "Álbum" : k, discos: s.tipos[k], link: "#/discos?tipo=" + encodeURIComponent(k) }; })
      .sort(function (a, b) { return b.discos - a.discos; });
    return '<div class="painel"><h3>Por tipo de lançamento</h3>' + hbar(tip, "discos", "discos") +
      '<p class="nota">Tipo lido da etiqueta no nome do disco, como [EP] ou [SINGLE].</p></div>';
  }

  // Voltar: volta para a página anterior do site; se a pessoa chegou direto pelo link, vai para a página "de cima".
  var pilha = [location.hash || "#/"]; // páginas visitadas nesta aba, para saber se "voltar" fica dentro do site
  function botaoVoltar(acima) {
    return '<button type="button" class="voltar" data-voltar="' + esc(acima) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>Voltar</button>';
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-voltar]");
    if (!b) return;
    if (pilha.length > 1) history.back(); else location.hash = b.getAttribute("data-voltar");
  });

  /* ---------- páginas ---------- */
  function paginaInicio() {
    var s = stats();
    var ultimos = DB.discos.slice(-12).reverse();
    var top = s.topDiscos.slice(0, 10).map(function (a) { return { nome: a.nome, discos: a.discos, link: urlArtista(a.nome) }; });
    app.innerHTML =
      '<section class="painel-box"><div class="abertura"><span class="rotulo">Acervo de música brasileira</span>' +
      '<p class="sub">Milhares de faixas e álbuns organizados para consulta rápida. Digite um nome ou palavra-chave abaixo para começar.</p>' +
      '<form class="busca-grande" data-busca role="search" autocomplete="off"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>' +
      '<input type="search" name="q" placeholder="Artista, música, disco ou ano (1977, anos 70)" aria-label="Buscar no acervo"><button class="btn" type="submit">Buscar</button></form>' +
      "</div>" + kpis(s, true) + "</section>" +
      '<section class="painel-box"><div class="secao-topo"><div><span class="rotulo">Novidades</span><h2>Adicionados recentemente</h2></div>' +
      '<a class="mais" href="#/discos">Ver todos os discos</a></div>' + avisoDrive() +
      '<div class="grade-capas">' + ultimos.map(function (d, i) { return card(d, false, i); }).join("") + "</div></section>" +
      '<section class="painel-box"><div class="secao-topo"><div><span class="rotulo">Dashboard</span><h2>Resumo do acervo</h2></div><a class="mais" href="#/numeros">Ver todos os números</a></div>' +
      '<div class="paineis tres"><div class="painel"><h3>Discos por década de lançamento</h3>' + decadasHTML(s, "discos") +
      '<p class="nota">' + n(s.semAno) + ' discos sem ano não entram no gráfico.</p></div>' + tiposHTML(s) + "</div>" +
      '<div class="paineis"><div class="painel" style="grid-column:1/-1"><h3>Artistas com mais discos</h3>' + hbar(top, "discos", "discos") +
      '<p class="nota">Sem contar as coletâneas de vários artistas (VA, ' + n(s.va) + " discos).</p></div></div></section>";
    hidratarCapas();
  }

  function paginaNumeros(params) {
    var s = stats();
    var medida = params.get("m") === "musicas" ? "musicas" : "discos";
    var rot = medida === "discos" ? "discos" : "músicas";
    var anos = [];
    for (var a = s.min; a <= s.max; a++) anos.push(a);
    var topD = s.topDiscos.slice(0, 25).map(function (x) { return { nome: x.nome, v: x.discos, link: urlArtista(x.nome) }; });
    var topM = s.topMusicas.slice(0, 25).map(function (x) { return { nome: x.nome, v: x.musicas, link: urlArtista(x.nome) }; });
    app.innerHTML =
      '<section class="painel-box"><div class="secao-topo"><div><span class="rotulo">Dashboard</span><h2>Números do acervo</h2></div>' +
      '<div class="filtros"><label class="muted" for="medida">Medir por</label><select id="medida"><option value="discos">discos</option><option value="musicas">músicas</option></select></div></div>' +
      kpis(s) +
      '<div class="paineis"><div class="painel" style="grid-column:1/-1"><h3>' + (medida === "discos" ? "Discos" : "Músicas") + " por ano de lançamento</h3>" +
      colunas(anos, function (k) { return (s.anos[k] || {})[medida] || 0; }, String, rot, 220) +
      '<p class="nota">Passe o mouse nas colunas para ver o número de cada ano. ' + n(s.semAno) + " discos estão sem ano.</p></div></div>" +
      '<div class="paineis"><div class="painel"><h3>Por década</h3>' + decadasHTML(s, medida) + "</div>" +
      tabelaDecadas(s) + "</div>" +
      '<div class="paineis"><div class="painel"><h3>Top 25 artistas por discos</h3>' + hbar(topD, "v", "discos") + "</div>" +
      '<div class="painel"><h3>Top 25 artistas por músicas</h3>' + hbar(topM, "v", "músicas") + "</div></div>" +
      '<div class="paineis um">' + tiposHTML(s) + "</div></section>";
    // anos antigos têm pouquíssimos discos: o gráfico que rola começa mostrando o fim (anos recentes)
    $$(".colunas-rolagem").forEach(function (el) { el.scrollLeft = el.scrollWidth; });
    $("#medida").value = medida;
    $("#medida").onchange = function () { location.hash = "#/numeros" + (this.value === "musicas" ? "?m=musicas" : ""); };
  }
  function tabelaDecadas(s) {
    var ks = Object.keys(s.decadas).map(Number).sort(function (a, b) { return b - a; });
    return '<div class="painel"><h3>Tabela por década</h3><table class="lista lista-compacta"><thead><tr><th>Década</th><th class="num">Discos</th><th class="num">Músicas</th></tr></thead><tbody>' +
      ks.map(function (k) { return '<tr><td><a href="#/discos?q=' + k + 's">' + k + "s</a></td><td class=\"num\">" + n(s.decadas[k].discos) + '</td><td class="num">' + n(s.decadas[k].musicas) + "</td></tr>"; }).join("") +
      '<tr><td class="muted">sem ano</td><td class="num">' + n(s.semAno) + '</td><td class="num"></td></tr></tbody></table></div>';
  }

  // "1977" → ano; "1970s", "70s", "anos 70" → década; o resto é texto (artista ou disco)
  function interpretar(q) {
    var f = { texto: [], ano: null, dec: null };
    var t = norm(q).replace(/anos\s+(\d{2})\b/g, "$1s");
    t.split(/\s+/).filter(Boolean).forEach(function (p) {
      var m;
      if (/^(19|20)\d\d$/.test(p)) f.ano = Number(p);
      else if ((m = p.match(/^((19|20)\d)0s$/))) f.dec = Number(m[1]) * 10;
      else if ((m = p.match(/^(\d)0s$/))) f.dec = (Number(m[1]) >= 3 ? 1900 : 2000) + Number(m[1]) * 10;
      else f.texto.push(p);
    });
    return f;
  }

  var POR_PAGINA = 100;
  // busca: artistas cujo nome tem todas as palavras buscadas (acima dos discos)
  var MOSTRA_ARTISTAS = 15;
  function artistasDaBusca(f) {
    if (!f.texto.length) return ""; // busca só por ano/década: só discos
    var alvo = f.texto.join(" ");
    var achados = Object.keys(DB.artistas).filter(function (nome) {
      var nn = norm(nome);
      return f.texto.every(function (t) { return nn.indexOf(t) >= 0; });
    }).map(function (nome) {
      var nn = norm(nome).trim();
      var palavras = nn.split(/[^a-z0-9]+/);
      var inicioDePalavra = f.texto.every(function (t) { return palavras.some(function (w) { return w.indexOf(t) === 0; }); });
      // ordem: nome idêntico, começa com a busca, alguma palavra começa com a busca, contém no meio de uma palavra
      return { nome: nome, discos: DB.artistas[nome].length, peso: nn === alvo ? 0 : nn.indexOf(alvo) === 0 ? 1 : inicioDePalavra ? 2 : 3 };
    }).sort(function (a, b) { return a.peso - b.peso || b.discos - a.discos || a.nome.localeCompare(b.nome, "pt-BR"); });
    if (!achados.length) return "";
    var cols = Math.min(3, achados.length);
    return '<section class="painel-box busca-artistas" style="--cols:' + cols + '"><div class="secao-topo"><div><h2>' + n(achados.length) + (achados.length === 1 ? " Artista" : " Artistas") + "</h2></div></div>" +
      '<div class="artistas-cab" aria-hidden="true">' + achados.slice(0, cols).map(function () { return "<div><span>Artista</span><span>Discos</span></div>"; }).join("") + "</div>" +
      '<div class="artistas">' + achados.map(function (a, i) {
        return '<a href="' + urlArtista(a.nome) + '"' + (i >= MOSTRA_ARTISTAS ? ' class="extra"' : "") + ">" + esc(a.nome) +
          '<span title="' + a.discos + (a.discos === 1 ? " disco" : " discos") + '">' + a.discos + "</span></a>";
      }).join("") + "</div>" +
      (achados.length > MOSTRA_ARTISTAS ? '<div class="ver-mais"><button type="button" class="btn sec" id="ver-artistas">Ver todos os ' + n(achados.length) + " artistas</button></div>" : "") +
      "</section>";
  }

  /* busca: músicas pelo nome (índice data/musicas.json, gerado do inventário do Drive; carrega só na primeira busca de texto).
     Cada linha: título, disco, 3 últimos caracteres do arquivo no Drive e, em coletâneas, o artista da faixa. */
  var MUSICAS = null, MOSTRA_MUSICAS = 15, LIMITE_MUSICAS = 300;
  function carregarMusicas() {
    if (!MUSICAS) {
      MUSICAS = fetch("data/musicas.json?v=" + encodeURIComponent(DB.atualizado || ""))
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("índice de músicas indisponível")); })
        .then(function (j) {
          var cru = j.m.split("\n"), nor = norm(j.m).split("\n"), out = [], artN = {};
          for (var k = 0; k < cru.length; k++) {
            var c = cru[k].split("\t"), cn = nor[k].split("\t"), d = DB.porId[j.discos[c[1]]];
            if (!d) continue;
            var art = c[3] || d.artista;
            out.push({ t: c[0], tn: cn[0], d: d, fim: c[2], art: art, an: c[3] ? cn[3] : (artN[d.artista] || (artN[d.artista] = norm(d.artista))) });
          }
          return out;
        })
        .catch(function (e) { MUSICAS = null; throw e; });
    }
    return MUSICAS;
  }
  function acharMusicas(todas, f) {
    var alvo = f.texto.join(" "), achadas = [], total = 0;
    for (var k = 0; k < todas.length; k++) {
      var m = todas[k], noTitulo = 0, ok = true;
      if (f.ano && m.d.ano !== f.ano) continue;
      if (f.dec && !(m.d.ano >= f.dec && m.d.ano < f.dec + 10)) continue;
      for (var w = 0; w < f.texto.length; w++) {
        if (m.tn.indexOf(f.texto[w]) >= 0) noTitulo++;
        else if (m.an.indexOf(f.texto[w]) < 0) { ok = false; break; }
      }
      if (!ok || !noTitulo) continue; // pelo menos uma palavra no nome da música (só o artista já aparece em "Artistas")
      total++;
      // ordem: nome idêntico, começa com a busca, todas as palavras no nome, parte no artista
      var peso = m.tn === alvo ? 0 : m.tn.indexOf(alvo) === 0 ? 1 : noTitulo === f.texto.length ? 2 : 3;
      if (achadas.length < 5000) achadas.push({ m: m, peso: peso });
    }
    achadas.sort(function (a, b) {
      return a.peso - b.peso || a.m.tn.localeCompare(b.m.tn) || (a.m.d.ano || 9999) - (b.m.d.ano || 9999);
    });
    return { total: total, lista: achadas.slice(0, LIMITE_MUSICAS).map(function (a) { return a.m; }) };
  }
  function musicasDaBusca(f, hash) {
    var box = $("#busca-musicas");
    if (!box || !f.texto.length) return;
    box.innerHTML = '<section class="painel-box busca-musicas"><div class="faixas-vazio">Procurando músicas…</div></section>';
    carregarMusicas().then(function (todas) {
      if (location.hash !== hash) return;
      var r = acharMusicas(todas, f);
      if (!r.total) { box.innerHTML = ""; return; }
      box.innerHTML = '<section class="painel-box busca-musicas"><div class="secao-topo"><div><h2>' + n(r.total) + (r.total === 1 ? " Música" : " Músicas") + "</h2></div></div>" +
        '<ol class="faixas">' + r.lista.map(function (m, k) {
          return '<li data-k="' + k + '"' + (k >= MOSTRA_MUSICAS ? ' class="extra"' : "") + '><span class="n">' + (k + 1) + "</span>" +
            '<span class="mb-t"><b>' + esc(titleCase(desembaralha(m.t))) + "</b><small>" + esc(m.art) + " · " + esc(m.d.disco) + "</small></span>" +
            '<span class="tam">' + (m.d.ano || "") + "</span></li>";
        }).join("") + "</ol>" +
        (r.lista.length > MOSTRA_MUSICAS ? '<div class="ver-mais"><button type="button" class="btn sec" id="ver-musicas">Ver ' +
          (r.total > r.lista.length ? "as " + n(r.lista.length) + " primeiras de " + n(r.total) : "todas as " + n(r.total)) + " músicas</button></div>" : "") +
        "</section>";
      var ver = $("#ver-musicas");
      if (ver) ver.onclick = function () { $(".busca-musicas").classList.add("aberta"); ver.parentNode.remove(); };
      $$(".busca-musicas li").forEach(function (li) { li.onclick = function () { tocarMusica(r.lista[Number(li.dataset.k)], li); }; });
    }).catch(function () { box.innerHTML = ""; });
  }
  // toca a música dentro do disco dela (lista a pasta no Drive e acha o arquivo); sem Drive, abre a página do disco
  function tocarMusica(m, li) {
    if (!DriveBR.conectado()) { location.hash = urlDisco(m.d); return; }
    li.classList.add("carregando-faixa");
    DriveBR.disco(m.d).then(function (info) {
      li.classList.remove("carregando-faixa");
      if (!info || !info.faixas.length) { location.hash = urlDisco(m.d); return; }
      nomesDoDisco(info.faixas, m.d.artista);
      var cands = [];
      info.faixas.forEach(function (f, k) { if (f.id.slice(-3) === m.fim) cands.push(k); });
      var alvo = norm(desembaralha(m.t)), k = cands.length === 1 ? cands[0] : -1;
      if (k < 0) {
        (cands.length ? cands : info.faixas.map(function (_, j) { return j; })).some(function (j) {
          if (norm(nomeExibido(info.faixas[j], m.d.artista)).indexOf(alvo) >= 0) { k = j; return true; }
          return false;
        });
      }
      if (k < 0) { location.hash = urlDisco(m.d); return; }
      Player.tocar(m.d, info.faixas, k);
    }).catch(function () { li.classList.remove("carregando-faixa"); location.hash = urlDisco(m.d); });
  }
  function paginaDiscos(params) {
    var q = params.get("q") || "", tipo = params.get("tipo") || "";
    var ordem = params.get("ordem") || "recentes", pag = Math.max(1, Number(params.get("p")) || 1);
    var vista = ls(function () { return localStorage.getItem("mbr-vista"); }) === "lista" ? "lista" : "grade"; // padrão: grade com capas
    $("#q").value = q;
    var f = interpretar(q);
    var lista = DB.discos.filter(function (d) {
      if (tipo && d.tipo !== tipo) return false;
      if (f.ano && d.ano !== f.ano) return false;
      if (f.dec && !(d.ano >= f.dec && d.ano < f.dec + 10)) return false;
      for (var i = 0; i < f.texto.length; i++) if (d.busca.indexOf(f.texto[i]) < 0) return false;
      return true;
    });
    var cmp = {
      recentes: function (a, b) { return b.ordem - a.ordem; },
      artista: function (a, b) { return a.artista.localeCompare(b.artista, "pt-BR") || (a.ano || 0) - (b.ano || 0); },
      disco: function (a, b) { return a.disco.localeCompare(b.disco, "pt-BR"); },
      ano: function (a, b) { return (b.ano || 0) - (a.ano || 0) || a.artista.localeCompare(b.artista, "pt-BR"); },
      antigos: function (a, b) { return (a.ano || 9999) - (b.ano || 9999) || a.artista.localeCompare(b.artista, "pt-BR"); },
      faixas: function (a, b) { return b.musicas - a.musicas; }
    }[ordem] || function () { return 0; };
    lista.sort(cmp);
    var paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
    if (pag > paginas) pag = paginas;
    var parte = lista.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);
    var s = stats();
    function opt(v, r, atual) { return '<option value="' + esc(v) + '"' + (v === atual ? " selected" : "") + ">" + esc(r) + "</option>"; }
    app.innerHTML = artistasDaBusca(f) + '<div id="busca-musicas"></div><section class="painel-box"><div class="secao-topo"><div><h2>' + n(lista.length) + (lista.length === 1 ? " Disco" : " Discos") + "</h2></div></div>" +
      '<div class="filtros">' +
      '<select id="f-tipo" aria-label="Tipo">' + opt("", "Todos os tipos", tipo) + Object.keys(s.tipos).sort(function (a, b) { return a === "ÁLBUM" ? -1 : b === "ÁLBUM" ? 1 : a.localeCompare(b); }).map(function (k) { return opt(k, k, tipo); }).join("") + "</select>" +
      '<select id="f-ordem" aria-label="Ordem">' + opt("recentes", "Inseridos por último", ordem) + opt("artista", "Artista (A–Z)", ordem) + opt("disco", "Disco (A–Z)", ordem) +
      opt("ano", "Mais novos", ordem) + opt("antigos", "Mais antigos", ordem) + opt("faixas", "Mais faixas", ordem) + "</select>" +
      '<div class="vistas" role="group" aria-label="Visualização">' +
      '<button type="button" data-vista="grade" title="Grade com capas" aria-label="Grade com capas" aria-pressed="' + (vista === "grade") + '"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/></svg></button>' +
      '<button type="button" data-vista="lista" title="Lista" aria-label="Lista" aria-pressed="' + (vista === "lista") + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".6"/><circle cx="4" cy="12" r=".6"/><circle cx="4" cy="18" r=".6"/></svg></button>' +
      "</div></div>" +
      (lista.length && vista === "grade" ? avisoDrive() + '<div class="grade-capas">' + parte.map(function (d, i) { return card(d, false, (pag - 1) * POR_PAGINA + i); }).join("") + "</div>" + paginacao(pag, paginas)
      : lista.length ? '<table class="lista"><thead><tr><th>Ano</th><th>Disco</th><th>Artista</th><th class="num">Faixas</th></tr></thead><tbody>' +
        parte.map(function (d) {
          return '<tr><td class="ano">' + (d.ano || "—") + '</td><td><a href="' + urlDisco(d) + '">' + esc(d.disco) + "</a></td>" +
            '<td><a href="' + urlArtista(d.artista) + '">' + esc(d.artista) + '</a></td><td class="num">' + d.musicas + "</td></tr>";
        }).join("") + "</tbody></table>" + paginacao(pag, paginas)
        : '<div class="vazio">Nenhum disco encontrado. Para discos, tente o nome do artista ou um ano como 1977.</div>') + "</section>";

    function ir(mud) {
      var p = new URLSearchParams(params);
      Object.keys(mud).forEach(function (k) { if (mud[k]) p.set(k, mud[k]); else p.delete(k); });
      if (!("p" in mud)) p.delete("p");
      location.hash = "#/discos" + (p.toString() ? "?" + p : "");
    }
    $("#f-tipo").onchange = function () { ir({ tipo: this.value }); };
    var verTodos = $("#ver-artistas");
    if (verTodos) verTodos.onclick = function () { $(".busca-artistas").classList.add("aberta"); verTodos.remove(); };
    musicasDaBusca(f, location.hash);
    $("#f-ordem").onchange = function () { ir({ ordem: this.value === "recentes" ? "" : this.value }); };
    $$(".vistas button").forEach(function (b) {
      b.onclick = function () { ls(function () { localStorage.setItem("mbr-vista", b.dataset.vista); }); paginaDiscos(params); };
    });
    if (vista === "grade") hidratarCapas();
    $$(".paginas button[data-p]").forEach(function (b) { b.onclick = function () { ir({ p: b.dataset.p === "1" ? "" : b.dataset.p }); window.scrollTo(0, 0); }; });
  }
  function paginacao(atual, total) {
    if (total <= 1) return "";
    var ps = [1], i;
    for (i = Math.max(2, atual - 2); i <= Math.min(total - 1, atual + 2); i++) ps.push(i);
    ps.push(total);
    var html = '<nav class="paginas" aria-label="Páginas"><button data-p="' + (atual - 1) + '"' + (atual === 1 ? " disabled" : "") + ">← anterior</button>";
    var ult = 0;
    ps.forEach(function (p) {
      if (p - ult > 1) html += '<span class="muted">…</span>';
      html += '<button data-p="' + p + '"' + (p === atual ? ' aria-current="page"' : "") + ">" + p + "</button>";
      ult = p;
    });
    return html + '<button data-p="' + (atual + 1) + '"' + (atual === total ? " disabled" : "") + ">próxima →</button></nav>";
  }

  function paginaArtistas(params) {
    var s = stats();
    var letras = {};
    s.listaArtistas.forEach(function (a) {
      var l = norm(a.nome).charAt(0).toUpperCase();
      if (!/[A-Z]/.test(l)) l = "#";
      (letras[l] = letras[l] || []).push(a);
    });
    var todas = Object.keys(letras).sort(function (a, b) { return a === "#" ? -1 : b === "#" ? 1 : a.localeCompare(b); });
    var atual = params.get("l") || "A";
    if (!letras[atual]) atual = todas[0];
    var lista = letras[atual].sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR"); });
    app.innerHTML = '<section class="painel-box"><div class="secao-topo"><div><h2>' + n(s.artistas) + " Artistas</h2></div></div>" +
      '<nav class="letras" aria-label="Letra inicial">' + todas.map(function (l) {
        return '<a href="#/artistas?l=' + encodeURIComponent(l) + '"' + (l === atual ? ' class="ativo"' : "") + ">" + l + "</a>";
      }).join("") + "</nav>" +
      '<div class="artistas-cab" aria-hidden="true">' + [1, 2, 3].map(function () { return "<div><span>Artista</span><span>Discos</span></div>"; }).join("") + "</div>" +
      '<div class="artistas">' + lista.map(function (a) {
        return '<a href="' + urlArtista(a.nome) + '">' + esc(a.nome) + '<span title="' + a.discos + (a.discos === 1 ? " disco" : " discos") + '">' + a.discos + "</span></a>";
      }).join("") + "</div></section>";
  }

  // mesmas ordens da página Discos
  var ORDENS = [["recentes", "Inseridos por último"], ["artista", "Artista (A–Z)"], ["disco", "Disco (A–Z)"], ["ano", "Mais novos"], ["antigos", "Mais antigos"], ["faixas", "Mais faixas"]];
  function comparador(ordem) {
    return {
      recentes: function (a, b) { return b.ordem - a.ordem; },
      artista: function (a, b) { return a.artista.localeCompare(b.artista, "pt-BR") || (a.ano || 0) - (b.ano || 0); },
      disco: function (a, b) { return a.disco.localeCompare(b.disco, "pt-BR"); },
      ano: function (a, b) { return (b.ano || 0) - (a.ano || 0) || a.artista.localeCompare(b.artista, "pt-BR"); },
      antigos: function (a, b) { return (a.ano || 9999) - (b.ano || 9999) || a.artista.localeCompare(b.artista, "pt-BR"); },
      faixas: function (a, b) { return b.musicas - a.musicas; }
    }[ordem] || function () { return 0; };
  }
  function ordemTipos(a, b) { return a === "ÁLBUM" ? -1 : b === "ÁLBUM" ? 1 : a.localeCompare(b); }

  function paginaArtista(nome, params) {
    params = params || new URLSearchParams();
    if (!DB.artistas[nome]) { // planilha mistura acento junto/separado (NFC/NFD): acha pelo nome normalizado
      var alvo = nome.normalize("NFC");
      nome = Object.keys(DB.artistas).filter(function (k) { return k.normalize("NFC") === alvo; })[0] || nome;
    }
    var todos = DB.artistas[nome] || [];
    if (!todos.length) { app.innerHTML = '<div class="vazio">Artista não encontrado.</div>'; return; }
    var tipo = params.get("tipo") || "", ordem = params.get("ordem") || "recentes";
    var ds = todos.slice().sort(function (a, b) { return (a.ano || 9999) - (b.ano || 9999) || a.disco.localeCompare(b.disco, "pt-BR"); });
    var tiposArtista = {};
    todos.forEach(function (d) { tiposArtista[d.tipo] = 1; });
    var mostrados = todos.filter(function (d) { return !tipo || d.tipo === tipo; }).sort(comparador(ordem));
    function opt(v, r, atual) { return '<option value="' + esc(v) + '"' + (v === atual ? " selected" : "") + ">" + esc(r) + "</option>"; }
    var mus = ds.reduce(function (t, d) { return t + d.musicas; }, 0);
    var anos = ds.filter(function (d) { return d.ano; }).map(function (d) { return d.ano; });
    var letra = norm(nome).charAt(0).toUpperCase();
    if (!/[A-Z]/.test(letra)) letra = "#";
    var periodo = anos.length ? Math.min.apply(null, anos) + (Math.max.apply(null, anos) !== Math.min.apply(null, anos) ? "–" + Math.max.apply(null, anos) : "") : "";
    app.innerHTML = '<div class="voltar-linha">' + botaoVoltar("#/artistas?l=" + encodeURIComponent(letra)) + "</div>" +
      '<section class="painel-box"><div class="ficha-info"><span class="rotulo">Artista</span><h1>' + esc(nome) + "</h1>" +
      '<div class="acoes acoes-artista"><button type="button" class="btn" id="ouvir-tudo" title="Todas as músicas do artista, em ordem aleatória">' +
      '<svg class="ic-aleatorio" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3.5c2.2 0 3.6 1 4.8 2.8l2.4 4.4C14.9 16 16.3 17 18.5 17H21"/><path d="M3 17h3.5c2.2 0 3.6-1 4.8-2.8l.2-.4"/><path d="M15.2 9.2l.3-.4C16.7 7.6 17.6 7 18.5 7H21"/><path d="m18 4 3 3-3 3M18 14l3 3-3 3"/></svg>Shuffle</button>' +
      '<span class="acoes-msg" id="ouvir-msg" role="status"></span></div></div>' +
      '<div class="ficha-dados"><div><b>' + n(ds.length) + "</b><span>" + (ds.length === 1 ? "disco" : "discos") + "</span></div><div><b>" + n(mus) + "</b><span>músicas</span></div>" +
      "<div><b>" + (periodo || "—") + "</b><span>período</span></div><div><b>" + n(ds.filter(function (d) { return d.tipo === "ÁLBUM"; }).length) + "</b><span>álbuns</span></div></div></section>" +
      '<section class="painel-box"><div class="secao-topo"><div><h2>Discografia</h2></div></div>' +
      '<div class="filtros">' +
      '<select id="a-tipo" aria-label="Tipo">' + opt("", "Todos os tipos", tipo) + Object.keys(tiposArtista).sort(ordemTipos).map(function (k) { return opt(k, k, tipo); }).join("") + "</select>" +
      '<select id="a-ordem" aria-label="Ordem">' + ORDENS.filter(function (o) { return o[0] !== "artista"; }).map(function (o) { return opt(o[0], o[1], ordem); }).join("") + "</select>" +
      "</div>" + avisoDrive() +
      (mostrados.length ? '<div class="grade-capas">' + mostrados.map(function (d, i) { return card(d, true, i); }).join("") + "</div>"
        : '<div class="vazio">Nenhum disco desse tipo.</div>') + "</section>";
    function ir(mud) {
      var p = new URLSearchParams(params);
      Object.keys(mud).forEach(function (k) { if (mud[k]) p.set(k, mud[k]); else p.delete(k); });
      var qs = p.toString();
      location.hash = urlArtista(nome) + (qs ? "?" + qs : "");
    }
    $("#ouvir-tudo").onclick = function () { ouvirTudo(nome, todos, this); };
    $("#a-tipo").onchange = function () { ir({ tipo: this.value }); };
    $("#a-ordem").onchange = function () { ir({ ordem: this.value === "recentes" ? "" : this.value }); };
    hidratarCapas();
  }

  /* shuffle de todo o acervo: sorteia um disco (fora coletâneas), abre a pasta no Drive e sorteia uma música.
     Começa a tocar na primeira e mantém sempre 10 músicas à frente da que está tocando. */
  var acervo = null; // { fila, buscando }
  function sortearFaixa(tentativas) {
    tentativas = tentativas || 0;
    var d = DB.discos[Math.floor(Math.random() * DB.discos.length)];
    if (!d || d.artista === "VA" || d.musicas < 1) return tentativas < 30 ? sortearFaixa(tentativas + 1) : Promise.resolve(null);
    return DriveBR.disco(d).then(function (info) {
      if (!info || !info.faixas || !info.faixas.length) throw new Error("sem faixas");
      nomesDoDisco(info.faixas, d.artista);
      var f = info.faixas[Math.floor(Math.random() * info.faixas.length)];
      return { id: f.id, tam: f.tam, exibir: nomeExibido(f, d.artista), artista: d.artista, d: d };
    }).catch(function (e) {
      if (e && e.semLogin) throw e;
      return tentativas < 30 ? sortearFaixa(tentativas + 1) : null; // pasta não achada: sorteia outro disco
    });
  }
  function encherAcervo(pos) {
    var a = acervo;
    if (!a || a.buscando) return;
    var falta = (pos + 1 + JANELA_ACERVO) - a.fila.length;
    if (falta <= 0) return;
    a.buscando = true;
    var vistos = {};
    a.fila.forEach(function (f) { vistos[f.id] = 1; });
    var pedidos = [];
    for (var k = 0; k < Math.min(falta, 4); k++) pedidos.push(sortearFaixa()); // 4 pastas por vez
    Promise.all(pedidos).then(function (novos) {
      if (a !== acervo) return;
      novos.forEach(function (f) { if (f && !vistos[f.id]) { vistos[f.id] = 1; a.fila.push(f); } });
      Player.atualizarFila();
    }).catch(function () { /* sem login: para de buscar */ }).then(function () {
      a.buscando = false;
      if (a === acervo && Player.posicao() >= 0) encherAcervo(Player.posicao());
    });
  }
  var JANELA_ACERVO = 10;
  function shuffleGeral(btn) {
    var msg = $("#shuffle-geral-msg");
    if (btn.disabled) return;
    btn.disabled = true;
    var original = msg ? msg.textContent : "";
    if (msg) msg.textContent = "Sorteando…";
    (DriveBR.conectado() || DriveBR.auto() ? Promise.resolve() : DriveBR.conectar()).then(function () {
      return sortearFaixa();
    }).then(function (primeira) {
      if (!primeira) throw new Error("Não achei músicas no Drive.");
      acervo = { fila: [primeira], buscando: false };
      var a = acervo;
      Player.tocarLista({ id: "acervo", titulo: "Todo o acervo", rotulo: "Tocando do acervo · aleatório",
        aoAvancar: function (pos) { if (a === acervo) encherAcervo(pos); } }, acervo.fila, 0);
      if (msg) msg.textContent = original;
    }).catch(function (e) {
      if (msg && msg.isConnected) msg.textContent = e.message;
    }).then(function () { btn.disabled = false; });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("#shuffle-geral");
    if (b) shuffleGeral(b);
  });

  function embaralhar(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  var ouvindoTudo = false;
  function ouvirTudo(nome, discos, btn) {
    if (ouvindoTudo) return;
    ouvindoTudo = true;
    var original = btn.innerHTML, msg = $("#ouvir-msg"), itens = [], feitos = 0, k = 0, falhas = 0;
    btn.disabled = true; msg.textContent = ""; msg.className = "acoes-msg";
    function pinta(t) { if (btn.isConnected) btn.textContent = t; }
    function proximo() {
      if (k >= discos.length) return Promise.resolve();
      var d = discos[k++];
      return DriveBR.disco(d).then(function (info) {
        if (!info || !info.faixas || !info.faixas.length) return;
        nomesDoDisco(info.faixas, d.artista);
        info.faixas.forEach(function (f) { itens.push({ id: f.id, tam: f.tam, exibir: nomeExibido(f, d.artista), artista: d.artista, d: d }); });
      }, function (e) { if (e && e.semLogin) throw e; falhas++; }).then(function () {
        feitos++;
        pinta("Procurando " + feitos + " de " + discos.length + " discos…");
        return proximo();
      });
    }
    (DriveBR.conectado() ? Promise.resolve() : DriveBR.conectar()).then(function () {
      pinta("Procurando os discos…");
      return Promise.all([proximo(), proximo(), proximo(), proximo()]); // 4 pastas por vez
    }).then(function () {
      if (!itens.length) throw new Error("Não achei as músicas deste artista no Drive.");
      Player.tocarLista({ id: "artista:" + nome, titulo: nome, rotulo: "Tocando do artista · aleatório" }, embaralhar(itens), 0);
      if (falhas && msg.isConnected) msg.textContent = n(itens.length) + " músicas (" + falhas + (falhas === 1 ? " disco não foi achado" : " discos não foram achados") + " no Drive).";
    }).catch(function (e) {
      if (msg.isConnected) { msg.textContent = e.message; msg.className = "acoes-msg erro"; }
    }).then(function () {
      ouvindoTudo = false;
      if (btn.isConnected) { btn.disabled = false; btn.innerHTML = original; }
    });
  }

  function paginaDisco(id) {
    var d = DB.porId[id];
    if (!d) { app.innerHTML = '<div class="vazio">Disco não encontrado. Ele pode ter sido apagado ou renomeado na planilha.</div>'; return; }
    var outros = (DB.artistas[d.artista] || []).filter(function (x) { return x !== d; })
      .sort(function (a, b) { return (a.ano || 9999) - (b.ano || 9999); }).slice(0, 12);
    app.innerHTML = '<div class="voltar-linha">' + botaoVoltar(urlArtista(d.artista)) + "</div>" +
      '<section class="painel-box"><div class="ficha"><div class="ficha-capa">' + capa(d) + '</div><div class="ficha-info">' +
      '<span class="rotulo">' + (d.tipo === "ÁLBUM" ? "Álbum" : esc(d.tipo)) + "</span>" +
      "<h1>" + esc(d.disco) + '</h1><div class="artista"><a href="' + urlArtista(d.artista) + '">' + esc(d.artista) + "</a></div>" +
      '<div class="meta"><span>' + (d.ano || "sem ano") + "</span><span>" + n(d.musicas) + (d.musicas === 1 ? " faixa" : " faixas") + "</span></div>" +
      '<div class="acoes" id="acoes"></div></div></div>' +
      '<div id="faixas">' + (avisoDrive("Entre com a conta Google que tem acesso à pasta MUSICBR para ouvir este disco.") ? '<div class="faixas-vazio">' + avisoDrive("Entre com a conta Google que tem acesso à pasta MUSICBR para ouvir este disco.") + "</div>" : "") + "</div></section>" +
      (outros.length ? '<section class="painel-box"><div class="secao-topo"><div><span class="rotulo">Discografia</span><h2>Mais de ' + esc(d.artista) + '</h2></div><a class="mais" href="' + urlArtista(d.artista) + '">Ver todos</a></div><div class="grade-capas">' +
        outros.map(function (x, i) { return card(x, true, i); }).join("") + "</div></section>" : "");
    hidratarCapas();
    if (!DriveBR.conectado()) return;
    var box = $("#faixas");
    box.innerHTML = '<div class="faixas-vazio">Procurando o disco no Drive…</div>';
    DriveBR.disco(d).then(function (info) {
      if (location.hash !== urlDisco(d)) return;
      if (!info) { box.innerHTML = '<div class="faixas-vazio">Não achei a pasta deste disco no Drive (caminho esperado: ' + esc(d.estilo + "/" + d.letra + "/" + d.artista + "/" + (d.ano ? d.ano + " - " : "") + d.disco) + ").</div>"; return; }
      $("#acoes").innerHTML = (info.faixas.length ? '<button type="button" class="btn" id="tocar-tudo">▶ Ouvir o disco</button>' : "") +
        '<a class="btn sec" href="https://drive.google.com/drive/folders/' + info.pasta + '" target="_blank" rel="noopener">Abrir pasta no Drive ↗</a>';
      if (!info.faixas.length) { box.innerHTML = '<div class="faixas-vazio">A pasta existe, mas o Drive ainda não mostra arquivos de áudio nela para esta conta.</div>'; return; }
      nomesDoDisco(info.faixas, d.artista);
      box.innerHTML = '<ol class="faixas">' + info.faixas.map(function (f, i) {
        return '<li data-i="' + i + '" data-id="' + f.id + '"><span class="n">' + (i + 1) + "</span><span>" + esc(nomeExibido(f, d.artista)) + '</span><span class="tam">' + (f.tam ? (f.tam / 1048576).toFixed(1).replace(".", ",") + " MB" : "") + "</span></li>";
      }).join("") + "</ol>";
      $$("#faixas li").forEach(function (li) { li.onclick = function () { Player.tocar(d, info.faixas, Number(li.dataset.i)); }; });
      $("#tocar-tudo").onclick = function () { Player.tocar(d, info.faixas, 0); };
      Player.marcar();
    }).catch(function (e) { box.innerHTML = '<div class="faixas-vazio">' + esc(e.message) + "</div>"; });
  }
  // "03 - Artista - Música.mp3" → "Música" (tira número, extensão e o nome do artista repetido)
  function nomeFaixa(nome, artista) {
    var t = desembaralha(nome).replace(/\.[a-z0-9]{2,4}$/i, "").replace(/^(.* \/ )?\d{1,3}(\s*[-.)_]\s*|\s+)/, "$1");
    if (artista) {
      var m = t.match(/^(.* \/ )?(.+?)\s+[-–]\s+(.+)$/);
      if (m && norm(m[2]) === norm(artista)) t = (m[1] || "") + m[3];
    }
    return t || nome;
  }

  /* ---------- nome das faixas ----------
   * Regra (vale para o disco inteiro):
   *  1. disco de um artista só (inclusive dupla/parceria em que todas as faixas são dos mesmos):
   *     mostra só a música, em Title Case;
   *  2. disco com artistas diferentes entre as faixas (coletâneas etc.): "Artista - Música".
   * O prefixo "X - " só conta como artista quando é o artista do disco ou quando o padrão se
   * repete no disco (assim "Asa Branca - Ao Vivo" não vira artista "Asa Branca"). */
  var MINUSCULAS = ["a", "o", "as", "os", "e", "é", "de", "da", "do", "das", "dos", "d'", "em", "no", "na", "nos", "nas",
    "um", "uma", "por", "pra", "pro", "para", "com", "sem", "ao", "aos", "à", "às", "que", "se", "nem", "ou", "num", "numa",
    "of", "the", "and", "in", "on", "to", "for", "y", "del", "la", "el", "los", "las"];
  function titleCase(s) {
    var palavras = String(s).replace(/\s+/g, " ").trim().split(" ");
    // nome inteiro em MAIÚSCULAS (2+ palavras): trata como texto normal, sem preservar "siglas"
    var tudoMaiusculo = palavras.length > 1 && String(s) === String(s).toUpperCase() && /[A-ZÀ-Þ]{2}/.test(s);
    return palavras.map(function (p, i) {
      return p.replace(/^([("'“‘¿¡]*)(.*)$/, function (_, abre, w) {
        if (!w) return abre;
        var letras = w.replace(/[^A-Za-zÀ-ÿ]/g, "");
        var minus = w.toLowerCase();
        // siglas curtas em maiúsculas (DJ, MPB, SP) e palavras com maiúsculas no meio (McCartney) ficam como estão
        if (!tudoMaiusculo && letras.length > 1 && letras.length <= 4 && letras === letras.toUpperCase() && /[A-Z]/.test(letras)) return abre + w;
        if (/[a-zà-ÿ][A-ZÀ-Þ]/.test(w)) return abre + w;
        // numeral romano (II, IV, XII)
        // numeral romano: em nome normal, qualquer um em maiúsculas; em nome todo em MAIÚSCULAS, só os inequívocos
        if (letras === letras.toUpperCase() && (tudoMaiusculo ? /^(II|III|IV|VII|VIII|IX|XI|XII|XIII|XIV|XV|XX)$/.test(letras)
                                                             : /^[IVXLCDM]{1,4}$/.test(letras) && letras.length > 1)) return abre + w;
        var anterior = i > 0 ? palavras[i - 1] : "";
        var depoisDeQuebra = i === 0 || /[:.!?(\-–\/]$/.test(anterior);
        if (!depoisDeQuebra && MINUSCULAS.indexOf(minus.replace(/[^a-zà-ÿ']/g, "")) >= 0) return abre + minus;
        // maiúscula na primeira letra e depois de hífen ("Coca-Cola")
        return abre + minus.replace(/(^|-)([a-zà-ÿ])/g, function (_, h, c) { return h + c.toUpperCase(); });
      });
    }).join(" ");
  }
  // Nomes de arquivo gravados em CP850 (DOS/Windows antigo) e lidos como MacRoman: "N∆o" → "Não",
  // "Tentaá∆o" → "Tentação". Só converte quando há um símbolo que não aparece em título de verdade.
  var MOJIBAKE = {"Ä": "Ç", "Å": "ü", "Ç": "é", "É": "â", "Ñ": "ä", "Ö": "à", "Ü": "å", "á": "ç", "à": "ê", "â": "ë", "ä": "è", "ã": "ï", "å": "î", "ç": "ì", "é": "Ä", "è": "Å", "ê": "É", "ë": "æ", "í": "Æ", "ì": "ô", "î": "ö", "ï": "ò", "ñ": "û", "ó": "ù", "ò": "ÿ", "ô": "Ö", "ö": "Ü", "õ": "ø", "ú": "£", "ù": "Ø", "û": "×", "ü": "ƒ", "†": "á", "°": "í", "¢": "ó", "£": "ú", "§": "ñ", "•": "Ñ", "¶": "ª", "ß": "º", "®": "¿", "©": "®", "™": "¬", "´": "½", "¨": "¼", "≠": "¡", "Æ": "«", "Ø": "»", "∞": "░", "±": "▒", "≤": "▓", "≥": "│", "¥": "┤", "µ": "Á", "∂": "Â", "∑": "À", "∏": "©", "π": "╣", "∫": "║", "ª": "╗", "º": "╝", "Ω": "¢", "æ": "¥", "ø": "┐", "¿": "└", "¡": "┴", "¬": "┬", "√": "├", "ƒ": "─", "≈": "┼", "∆": "ã", "«": "Ã", "»": "╚", "…": "╔", " ": "╩", "À": "╦", "Ã": "╠", "Õ": "═", "Œ": "╬", "œ": "¤", "–": "ð", "—": "Ð", "“": "Ê", "”": "Ë", "‘": "È", "’": "ı", "÷": "Í", "◊": "Î", "ÿ": "Ï", "Ÿ": "┘", "⁄": "┌", "€": "█", "‹": "▄", "›": "¦", "ﬁ": "Ì", "ﬂ": "▀", "‡": "Ó", "·": "ß", "‚": "Ô", "„": "Ò", "‰": "õ", "Â": "Õ", "Ê": "µ", "Á": "þ", "Ë": "Þ", "È": "Ú", "Í": "Û", "Î": "Ù", "Ï": "ý", "Ì": "Ý", "Ó": "¯", "Ô": "´", "": "­", "Ò": "±", "Ú": "‗", "Û": "¾", "Ù": "¶", "ı": "§", "ˆ": "÷", "˜": "¸", "¯": "°", "˘": "¨", "˙": "·", "˚": "¹", "¸": "³", "˝": "²", "˛": "■", "ˇ": " "};
  var MARCA_MOJIBAKE = /[∆∑∂‰‡†÷‚]/;
  function desembaralha(s) {
    if (!MARCA_MOJIBAKE.test(s)) return s;
    // nomes vindos de Mac guardam acentos decompostos ("a" + acento): junta antes de converter
    return String(s).normalize("NFC").split("").map(function (c) { return MOJIBAKE[c] || c; }).join("");
  }
  // "CD1 / 03 - Artista - Música_.mp3" → { sub: "CD1 / ", nome: "Artista - Música" }
  function baseFaixa(nome) {
    nome = desembaralha(nome);
    var sub = "", m = String(nome).match(/^(.* \/ )(.*)$/);
    if (m) { sub = m[1]; nome = m[2]; }
    nome = nome.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_+/g, " ")
      .replace(/^\s*(?:(?:cd|disco|disc)\s*\d+\s*[-.]\s*)?(?:\d{1,2}[-.](?=\d))?\d{1,3}(?:\s*[-.)]\s*|\s+)/i, "").replace(/\s+/g, " ").trim();
    return { sub: sub, nome: nome };
  }
  function separa(nome) {
    var m = nome.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    return m ? { art: m[1].trim(), mus: m[2].trim() } : null;
  }
  function nomesDoDisco(faixas, artistaDisco) {
    var bases = faixas.map(function (f) { return baseFaixa(f.nome); });
    var partes = bases.map(function (b) { return separa(b.nome); });
    var nArt = norm(artistaDisco), contaArt = {}, contaMus = {}, comPrefixo = 0;
    partes.forEach(function (p) {
      if (!p) return;
      comPrefixo++;
      var a = norm(p.art), m = norm(p.mus);
      contaArt[a] = (contaArt[a] || 0) + 1;
      contaMus[m] = (contaMus[m] || 0) + 1;
    });
    var total = faixas.length || 1;
    // lado direito repetido ("Ao Vivo", "Remaster") em boa parte: não é "Artista - Música"
    var sufixoRepetido = Object.keys(contaMus).some(function (k) { return contaMus[k] >= Math.max(2, comPrefixo * 0.5); });
    var ehArtista = function (a) {
      return a === nArt || (nArt && (a.indexOf(nArt) >= 0 || nArt.indexOf(a) >= 0)) || contaArt[a] >= 2 || artistaDisco === "VA";
    };
    var artistas = Object.keys(contaArt).filter(ehArtista);
    var variosArtistas = !sufixoRepetido && comPrefixo >= total * 0.5 && artistas.length >= 2;
    faixas.forEach(function (f, i) {
      var b = bases[i], p = partes[i];
      if (p && !sufixoRepetido && ehArtista(norm(p.art))) {
        f.exibir = b.sub + (variosArtistas ? p.art + " - " + titleCase(p.mus) : titleCase(p.mus));
      } else {
        f.exibir = b.sub + titleCase(b.nome || f.nome);
      }
    });
    return faixas;
  }
  function nomeExibido(f, artista) { return f.exibir || nomeFaixa(f.nome, artista); }
  window.MusicBRNomes = { nomesDoDisco: nomesDoDisco, titleCase: titleCase, desembaralha: desembaralha }; // usado nos testes

  /* ---------- capas do Drive ---------- */
  function fundo(d) { return d ? '<div class="hero-fundo" data-fundo="' + d.id + '"></div>' : ""; }
  function hidratarCapas() {
    if (!DriveBR.conectado()) return;
    $$("[data-fundo]:not([data-ok])").forEach(function (el) {
      el.setAttribute("data-ok", "1");
      var d = DB.porId[el.dataset.fundo];
      if (d) DriveBR.capa(d).then(function (url) { if (url) el.style.backgroundImage = 'url("' + url + '")'; }, function () { el.removeAttribute("data-ok"); });
    });
    $$(".capa[data-capa]:not([data-ok])").forEach(function (el) {
      el.setAttribute("data-ok", "1");
      if (observadorCapas) observadorCapas.observe(el); else carregarCapa(el);
    });
  }
  function carregarCapa(el) {
    var d = DB.porId[el.dataset.capa];
    if (!d || !el.isConnected) return;
    DriveBR.capa(d).then(function (url) {
      if (!url) return;
      el.innerHTML = '<img alt="" src="' + url + '">';
      el.classList.add("ok");
    }).catch(function () { el.removeAttribute("data-ok"); });
  }
  // capa só é buscada quando o card chega perto da tela (grades com 100 discos não baixam tudo de uma vez)
  var observadorCapas = window.IntersectionObserver ? new IntersectionObserver(function (itens) {
    itens.forEach(function (it) {
      if (!it.isIntersecting) return;
      observadorCapas.unobserve(it.target);
      carregarCapa(it.target);
    });
  }, { rootMargin: "400px 0px" }) : null;

  /* ---------- player ---------- */
  // Mini player fixo no rodapé + tela cheia (abre ao tocar no mini player, como nos apps de música).
  var Player = (function () {
    var audio = $("#audio"), box = $("#player"), full = $("#full"), fila = [], i = -1, disco = null, lista = null, pedido = 0, capaMostrada = null;
    function discoDe(f) { return (f && f.d) || disco; }
    function artistaDe(f) { return (f && f.artista) || (discoDe(f) || {}).artista || ""; }
    function fmtT(s) { s = Math.floor(s || 0); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
    function marcar() {
      var id = fila[i] ? fila[i].id : null;
      $$("#faixas li, #full-lista li").forEach(function (li) { li.classList.toggle("atual", li.dataset.id === id); });
    }
    function tocar(d, faixas, k) {
      lista = null; disco = d; fila = faixas;
      montarFila();
      ir(k);
    }
    function tocarLista(pl, itens, k) {
      lista = pl; disco = null; fila = itens;
      montarFila();
      ir(k);
    }
    // cabeçalho da tela cheia e, numa playlist, a lista de todas as músicas abaixo do player
    function montarFila() {
      $("#full-de-rot").textContent = lista ? (lista.rotulo || "Tocando da playlist") : "Tocando do disco";
      $("#full-disco").textContent = lista ? lista.titulo : disco.disco;
      var caixa = $("#full-lista");
      full.classList.toggle("com-lista", !!lista);
      if (!lista) { caixa.hidden = true; caixa.innerHTML = ""; return; }
      caixa.hidden = false;
      if (lista.rotulo) return pintarJanela(); // shuffle do artista: só 10 músicas, andando junto com a reprodução
      caixa.innerHTML = '<div class="full-lista-cab"><span>Nesta playlist</span><span>' + n(fila.length) + " músicas</span></div>" + itensFila(0, fila.length);
      ligarFila();
    }
    var JANELA = 10;
    function itensFila(ini, fim) {
      return "<ol>" + fila.slice(ini, fim).map(function (f, j) {
        var k = ini + j;
        return '<li data-i="' + k + '" data-id="' + esc(f.id) + '"><span class="n">' + (k + 1) + '</span><span class="t"><b>' + esc(f.exibir) +
          "</b><small>" + esc(artistaDe(f)) + '</small></span><span class="dur">' + (f.dur ? mmss(f.dur) : "") + "</span></li>";
      }).join("") + "</ol>";
    }
    function ligarFila() { $$("#full-lista li").forEach(function (li) { li.onclick = function () { ir(Number(li.dataset.i)); }; }); }
    // a música atual no topo e as 9 seguintes
    function pintarJanela() {
      var ini = Math.max(0, i), fim = Math.min(fila.length, ini + JANELA), resta = fila.length - ini - 1;
      $("#full-lista").innerHTML = '<div class="full-lista-cab"><span>Na fila</span><span>' +
        (resta > 0 ? n(resta) + " a seguir" : "última música") + "</span></div>" + itensFila(ini, fim);
      ligarFila();
      marcar();
    }
    // capa do disco da faixa atual (numa playlist muda a cada música)
    function mostrarCapa(d) {
      if (capaMostrada === d) return;
      capaMostrada = d;
      $("#pl-capa").innerHTML = capa(d);
      $("#full-capa").innerHTML = capa(d);
      DriveBR.capa(d).then(function (u) {
        if (!u || d !== capaMostrada) return;
        var img = '<div class="capa ok"><img alt="" src="' + u + '"></div>';
        $("#pl-capa").innerHTML = img;
        $("#full-capa").innerHTML = img;
      }, function () {});
    }
    function ir(k) {
      if (k < 0 || k >= fila.length) return;
      i = k;
      if (lista && lista.rotulo) pintarJanela();
      if (lista && lista.aoAvancar) lista.aoAvancar(i);
      var f = fila[i], meu = ++pedido, d = discoDe(f), art = artistaDe(f), nome = nomeExibido(f, d.artista);
      mostrarCapa(d);
      $("#full-artista").textContent = art;
      $("#full-artista").href = DB.artistas[art] ? urlArtista(art) : urlArtista(d.artista);
      box.hidden = false; document.body.classList.add("tocando");
      botoesNavegacao();
      titulo($("#pl-titulo"), nome);
      titulo($("#full-titulo"), nome);
      marcar();
      letraDaFaixa(f);
      var li =$('#faixas li[data-id="' + f.id + '"]');
      if (li) li.classList.add("carregando-faixa");
      $("#pl-sub").textContent = "carregando… · " + art;
      full.classList.add("baixando");
      trocando = true; // até a próxima faixa carregar, ignora a posição da anterior (o pause ainda avisa a posição antiga)
      audio.pause(); // a música anterior para na hora
      zerarTempo();
      // toca enquanto baixa (service worker); sem ele, baixa o arquivo inteiro antes
      DriveBR.urlStream(f).then(function (u) { streaming = !!u; return u || DriveBR.audio(f.id); }).then(function (url) {
        if (li) li.classList.remove("carregando-faixa");
        if (meu !== pedido) return;
        full.classList.remove("baixando");
        $("#pl-sub").textContent = art + (d.disco ? " — " + d.disco : "");
        tentouInteiro = false;
        audio.src = url;
        audio.play().catch(function () {});
        if (!streaming && fila[i + 1]) DriveBR.audio(fila[i + 1].id).catch(function () {}); // já baixa a próxima
        if ("mediaSession" in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({ title: nome, artist: art, album: lista ? lista.titulo : d.disco });
        }
      }).catch(function (e) {
        if (li) li.classList.remove("carregando-faixa");
        if (meu === pedido) { $("#pl-sub").textContent = e.message; full.classList.remove("baixando"); }
      });
    }
    // escreve o nome da faixa; se não couber, liga a rolagem lenta (velocidade fixa, ~35 px/s)
    function titulo(b, t) {
      b.classList.remove("mover");
      b.innerHTML = '<span class="rolar"><span>' + esc(t) + "</span></span>";
      b.title = t;
      requestAnimationFrame(function () {
        if (!b.clientWidth) return; // escondido (tela cheia fechada): mede de novo ao abrir
        var largura = b.firstChild.scrollWidth;
        if (largura <= b.clientWidth + 1) return;
        b.firstChild.innerHTML = "<span>" + esc(t) + '</span><span aria-hidden="true">' + esc(t) + "</span>";
        b.style.setProperty("--dur", Math.max(6, (largura + 48) / 35).toFixed(1) + "s");
        b.classList.add("mover");
      });
    }
    function retitular() { if (fila[i]) { var t = nomeExibido(fila[i], discoDe(fila[i]).artista); titulo($("#pl-titulo"), t); titulo($("#full-titulo"), t); } }

    /* ---------- letra ----------
       1) LRCLIB (aberto, sem chave; traz a versão sincronizada quando existe); 2) a letra gravada no próprio MP3.
       Nada é guardado no site: a letra é buscada na hora, para a música que está tocando. */
    var painel = $("#letra"), corpo = $("#letra-corpo"), memoLetra = {}, letraAberta = false, letraAtual = null, linhaAtual = -1, mexeuEm = 0;
    var sincLigada = ls(function () { return localStorage.getItem("mbr-letra-sinc"); }) !== "0";
    function normL(s) { return norm(s).replace(/\(.*?\)|\[.*?\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim(); }
    function parecidoL(a, b) { a = normL(a); b = normL(b); return !!a && !!b && (a === b || a.indexOf(b) >= 0 || b.indexOf(a) >= 0); }
    function lrclib(caminho, p) {
      // nomes da planilha às vezes vêm com o acento separado da letra (NFD): o LRCLIB só acha na forma composta (NFC)
      Object.keys(p).forEach(function (k) { if (typeof p[k] === "string") p[k] = p[k].normalize("NFC"); });
      return fetch("https://lrclib.net/api/" + caminho + "?" + new URLSearchParams(p), { headers: { "Lrclib-Client": "MusicBR/1.0" } })
        .then(function (r) { return r.status === 404 ? null : r.ok ? r.json() : Promise.reject(new Error("LRCLIB " + r.status)); });
    }
    function lerLrc(txt) { // "[01:23.45] verso" → [{ t: 83.45, txt: "verso" }]
      var out = [];
      String(txt || "").split("\n").forEach(function (l) {
        var m, tempos = [], re = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
        while ((m = re.exec(l))) tempos.push(Number(m[1]) * 60 + Number(m[2]));
        var verso = l.replace(re, "").trim();
        tempos.forEach(function (t) { out.push({ t: t, txt: verso }); });
      });
      return out.sort(function (a, b) { return a.t - b.t; });
    }
    function deLrclib(r) {
      if (!r) return null;
      if (r.instrumental) return { instrumental: true, fonte: "lrclib" };
      if (!r.plainLyrics && !r.syncedLyrics) return null;
      var linhas = r.syncedLyrics ? lerLrc(r.syncedLyrics) : null;
      return { texto: r.plainLyrics || linhas.map(function (x) { return x.txt; }).join("\n"), linhas: linhas && linhas.length ? linhas : null, fonte: "lrclib" };
    }
    function buscarLetra(f) {
      if (memoLetra[f.id]) return memoLetra[f.id];
      var d = discoDe(f), art = artistaDe(f), nome = nomeExibido(f, d.artista), p = { artist_name: art, track_name: nome };
      if (d.disco) p.album_name = d.disco;
      if (f.dur) p.duration = Math.round(f.dur);
      memoLetra[f.id] = lrclib("get", p).then(function (r) {
        return deLrclib(r) || lrclib("search", { track_name: nome, artist_name: art }).then(function (lista) {
          var bons = (lista || []).filter(function (c) {
            return parecidoL(c.trackName, nome) && parecidoL(c.artistName, art) && (!f.dur || !c.duration || Math.abs(c.duration - f.dur) <= 8);
          });
          bons.sort(function (a, b) { return (!a.plainLyrics - !b.plainLyrics) || (!a.syncedLyrics - !b.syncedLyrics); });
          return deLrclib(bons[0]);
        });
      }).catch(function () { return null; }).then(function (x) {
        return x || DriveBR.letraEmbutida(f).then(function (t) { return t ? { texto: t, linhas: null, fonte: "arquivo" } : null; }, function () { return null; });
      });
      return memoLetra[f.id];
    }
    // ao trocar de música: já procura a letra (o ícone fica apagado quando não há)
    // sem letra (ou instrumental): o botão fica rebaixado e desabilitado, e a tela de letra fecha
    function semLetra(nao) {
      $$(".bt-letra").forEach(function (b) {
        b.classList.toggle("sem-letra", nao);
        b.disabled = nao;
        b.title = nao ? "Sem letra para esta música" : "Letra";
      });
    }
    function letraDaFaixa(f) {
      semLetra(false);
      buscarLetra(f).then(function (x) {
        if (fila[i] !== f) return;
        var nao = !x || !!x.instrumental;
        semLetra(nao);
        if (nao) fecharLetra();
      });
      if (letraAberta) pintarLetra();
    }
    function pintarLetra() {
      var f = fila[i];
      if (!f) return;
      $("#letra-titulo").textContent = nomeExibido(f, discoDe(f).artista);
      $("#letra-artista").textContent = artistaDe(f);
      corpo.className = "letra-corpo";
      corpo.innerHTML = '<p class="letra-msg">Procurando a letra…</p>';
      $("#letra-fonte").textContent = "";
      $("#letra-sinc").hidden = true;
      letraAtual = null; linhaAtual = -1;
      buscarLetra(f).then(function (x) {
        if (fila[i] !== f || !letraAberta) return;
        letraAtual = x;
        if (!x) { corpo.innerHTML = '<p class="letra-msg">Não encontramos a letra desta música.</p>'; return; }
        if (x.instrumental) { corpo.innerHTML = '<p class="letra-msg">Música instrumental.</p>'; return; }
        var temSinc = !!x.linhas, sinc = temSinc && sincLigada;
        $("#letra-sinc").hidden = !temSinc;
        $("#letra-sinc").setAttribute("aria-pressed", String(sincLigada));
        corpo.className = "letra-corpo" + (sinc ? " sinc" : "");
        corpo.innerHTML = sinc
          ? x.linhas.map(function (l, k) { return '<p data-k="' + k + '"' + (l.txt ? ">" + esc(l.txt) : ' class="pausa">') + "</p>"; }).join("")
          : x.texto.split("\n").map(function (l) { return l.trim() ? "<p>" + esc(l) + "</p>" : '<p class="pausa"></p>'; }).join("");
        $("#letra-fonte").innerHTML = x.fonte === "lrclib" ? 'Letra: <a href="https://lrclib.net" target="_blank" rel="noopener">LRCLIB</a>' : "Letra gravada no arquivo da música";
        corpo.scrollTop = 0;
        acompanhar(true);
      });
    }
    // letra sincronizada: destaca o verso que está tocando e rola até ele (pausa a rolagem se a pessoa mexer na letra)
    function acompanhar(forcar) {
      if (!letraAberta || !letraAtual || !letraAtual.linhas || !sincLigada || trocando) return;
      var t = audio.currentTime + 0.3, L = letraAtual.linhas, k = -1;
      for (var j = 0; j < L.length && L[j].t <= t; j++) k = j;
      if (k === linhaAtual && !forcar) return;
      linhaAtual = k;
      var agora = null;
      $$("p[data-k]", corpo).forEach(function (p) {
        var pk = Number(p.dataset.k);
        p.classList.toggle("ja", pk < k);
        p.classList.toggle("agora", pk === k);
        if (pk === k) agora = p;
      });
      if (agora && Date.now() - mexeuEm > 4000) corpo.scrollTo({ top: Math.max(0, agora.offsetTop - corpo.clientHeight * 0.35), behavior: forcar ? "auto" : "smooth" });
    }
    ["wheel", "touchmove"].forEach(function (ev) { corpo.addEventListener(ev, function () { mexeuEm = Date.now(); }, { passive: true }); });
    corpo.addEventListener("click", function (e) { // tocar num verso pula para ele
      var p = e.target.closest("p[data-k]");
      if (p && letraAtual && letraAtual.linhas && audio.duration) { audio.currentTime = letraAtual.linhas[Number(p.dataset.k)].t; mexeuEm = 0; }
    });
    function abrirLetra() {
      if (!fila.length) return;
      abrirFull();
      letraAberta = true;
      painel.hidden = false;
      void painel.offsetWidth;
      painel.classList.add("aberto");
      full.classList.add("com-letra");
      $$(".bt-letra").forEach(function (b) { b.classList.add("ativo"); b.setAttribute("aria-pressed", "true"); });
      pintarLetra();
    }
    function fecharLetra() {
      if (!letraAberta) return;
      letraAberta = false;
      painel.classList.remove("aberto");
      full.classList.remove("com-letra");
      $$(".bt-letra").forEach(function (b) { b.classList.remove("ativo"); b.setAttribute("aria-pressed", "false"); });
      setTimeout(function () { if (!letraAberta) painel.hidden = true; }, 300);
    }
    $$(".bt-letra").forEach(function (b) {
      b.addEventListener("click", function (e) { e.stopPropagation(); if (b.disabled) return; if (letraAberta) fecharLetra(); else abrirLetra(); });
    });
    $("#letra-voltar").onclick = fecharLetra;
    $("#letra-sinc").onclick = function () {
      sincLigada = !sincLigada;
      ls(function () { localStorage.setItem("mbr-letra-sinc", sincLigada ? "1" : "0"); });
      mexeuEm = 0;
      pintarLetra();
    };
    var larguraJanela = window.innerWidth, tResize;
    window.addEventListener("resize", function () { // no celular a barra do navegador dispara resize: só refaz se a largura mudou
      if (window.innerWidth === larguraJanela) return;
      larguraJanela = window.innerWidth;
      clearTimeout(tResize);
      tResize = setTimeout(retitular, 200);
    });

    /* tela cheia: abre ao tocar no mini player; fecha no X ou arrastando para baixo.
       Não trava a rolagem da página nem mexe no histórico ao abrir: no celular essas duas coisas
       fazem o navegador mostrar de novo a barra de endereço, e a tela "pula" logo depois de abrir. */
    var aberta = false;
    function abrirFull() {
      if (aberta || !fila.length) return;
      aberta = true;
      full.hidden = false;
      void full.offsetWidth; // força o navegador a desenhar a posição inicial antes de animar a subida
      full.classList.add("aberto");
      retitular();
    }
    function fecharFull() {
      if (!aberta) return;
      aberta = false;
      fecharLetra();
      full.classList.remove("aberto");
      full.style.transform = "";
      setTimeout(function () { if (!aberta) full.hidden = true; }, 320);
    }
    // se a página mudar com a tela cheia aberta (por exemplo, o "voltar" do celular), ela fecha
    window.addEventListener("hashchange", fecharFull);
    function irPara(destino) { fecharFull(); location.hash = destino; }
    $(".pl-agora").addEventListener("click", abrirFull);
    $("#full-x").onclick = function () { fecharFull(); };
    $("#full-artista").addEventListener("click", function (e) { e.preventDefault(); irPara(this.getAttribute("href")); });
    // arrastar para baixo fecha
    var y0 = null;
    full.addEventListener("touchstart", function (e) { y0 = full.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
    full.addEventListener("touchmove", function (e) {
      if (y0 == null) return;
      var dy = e.touches[0].clientY - y0;
      if (dy > 12) full.style.transform = "translateY(" + (dy - 12) + "px)"; // só segue o dedo depois de um arrasto claro (um toque não mexe a tela)
    }, { passive: true });
    full.addEventListener("touchend", function (e) {
      if (y0 == null) return;
      var dy = e.changedTouches[0].clientY - y0; y0 = null;
      if (dy > 110) fecharFull(); else full.style.transform = "";
    });

    // anterior/próxima ficam desabilitados quando não há faixa antes/depois neste disco
    function botoesNavegacao() {
      var semAnterior = i <= 0, semProxima = i >= fila.length - 1;
      ["#pl-ant", "#full-ant"].forEach(function (s) { $(s).disabled = semAnterior; });
      ["#pl-prox", "#full-prox"].forEach(function (s) { $(s).disabled = semProxima; });
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.setActionHandler("previoustrack", semAnterior ? null : anterior);
          navigator.mediaSession.setActionHandler("nexttrack", semProxima ? null : proxima);
        } catch (e) { /* navegador sem suporte a desligar a ação */ }
      }
    }
    function alternar() { if (audio.paused) audio.play().catch(function () {}); else audio.pause(); }
    function anterior() { if (i > 0) ir(i - 1); }
    function proxima() { ir(i + 1); }
    audio.addEventListener("play", function () { box.classList.add("tocando"); full.classList.add("tocando"); });
    audio.addEventListener("pause", function () { box.classList.remove("tocando"); full.classList.remove("tocando"); });
    audio.addEventListener("ended", function () { if (i + 1 < fila.length) ir(i + 1); });
    // streaming falhou (ex.: acesso vencido no meio): tenta uma vez baixando o arquivo inteiro
    var streaming = false, tentouInteiro = false;
    audio.addEventListener("error", function () {
      if (!streaming || tentouInteiro || !fila[i]) return;
      tentouInteiro = true;
      var meu = pedido, f = fila[i];
      $("#pl-sub").textContent = "carregando… · " + artistaDe(f);
      DriveBR.audio(f.id).then(function (url) {
        if (meu !== pedido) return;
        streaming = false;
        $("#pl-sub").textContent = artistaDe(f) + (discoDe(f).disco ? " — " + discoDe(f).disco : "");
        audio.src = url; audio.play().catch(function () {});
      }).catch(function (e) { if (meu === pedido) $("#pl-sub").textContent = e.message; });
    });
    function zerarTempo() {
      ["#pl-t", "#pl-d", "#full-t", "#full-d"].forEach(function (s) { $(s).textContent = "0:00"; });
      [$("#pl-pos"), $("#full-pos")].forEach(function (el) { el.value = 0; el.style.setProperty("--pos", "0%"); });
    }
    var trocando = false;
    audio.addEventListener("loadedmetadata", function () { trocando = false; });
    audio.addEventListener("timeupdate", function () {
      if (trocando) return;
      var t = fmtT(audio.currentTime), d = fmtT(audio.duration);
      $("#pl-t").textContent = t; $("#pl-d").textContent = d;
      $("#full-t").textContent = t; $("#full-d").textContent = d;
      if (audio.duration) {
        var v = Math.round(audio.currentTime / audio.duration * 1000), pct = (audio.currentTime / audio.duration * 100).toFixed(2) + "%";
        [$("#pl-pos"), $("#full-pos")].forEach(function (el) { el.value = v; el.style.setProperty("--pos", pct); });
      }
      acompanhar();
    });
    [$("#pl-pos"), $("#full-pos")].forEach(function (el) {
      el.addEventListener("input", function () { if (audio.duration) audio.currentTime = this.value / 1000 * audio.duration; });
    });
    $("#pl-play").onclick = alternar; $("#full-play").onclick = alternar;
    $("#pl-ant").onclick = anterior; $("#full-ant").onclick = anterior;
    $("#pl-prox").onclick = proxima; $("#full-prox").onclick = proxima;
    $("#pl-fechar").onclick = function (e) { e.stopPropagation(); fecharFull(); audio.pause(); box.hidden = true; document.body.classList.remove("tocando"); };
    if ("mediaSession" in navigator) {
      navigator.mediaSession.setActionHandler("previoustrack", anterior);
      navigator.mediaSession.setActionHandler("nexttrack", proxima);
    }
    // a fila cresceu (shuffle do acervo): redesenha a janela e reativa "próxima"
    function atualizarFila() { if (lista && lista.rotulo) pintarJanela(); botoesNavegacao(); }
    return { tocar: tocar, tocarLista: tocarLista, marcar: marcar, atualizarFila: atualizarFila, posicao: function () { return i; } };
  })();

  /* ---------- rotas ---------- */
  function rota() {
    var h = location.hash.replace(/^#\/?/, "");
    var partes = h.split("?"), caminho = partes[0], params = new URLSearchParams(partes[1] || "");
    var seg = caminho.split("/");
    $$(".menu a").forEach(function (a) { a.classList.toggle("ativo", a.dataset.rota === (seg[0] === "artista" ? "artistas" : seg[0] === "disco" ? "discos" : seg[0] === "playlist" ? "playlists" : seg[0])); });
    if (seg[0] !== "discos") $("#q").value = "";
    if (seg[0] === "discos") paginaDiscos(params);
    else if (seg[0] === "artistas") paginaArtistas(params);
    else if (seg[0] === "artista") paginaArtista(decodeURIComponent(seg.slice(1).join("/")), params);
    else if (seg[0] === "disco") paginaDisco(seg[1]);
    else if (seg[0] === "numeros") paginaNumeros(params);
    else if (seg[0] === "playlists") paginaPlaylists();
    else if (seg[0] === "playlist") paginaPlaylist(decodeURIComponent(seg[1] || ""));
    else if (seg[0] === "drive") { history.replaceState(null, "", "#/"); pilha[pilha.length - 1] = "#/"; paginaInicio(); abrirDrive(); }
    else if (seg[0] === "capas") {
      // vale uma vez: mostra o botão, abre a janela e troca o endereço por "#/" (senão cada atualização reabria tudo)
      history.replaceState(null, "", "#/");
      pilha[pilha.length - 1] = "#/";
      paginaInicio(); mostrarBotaoCapas(true); abrirCapas();
    }
    else paginaInicio();
    var plAtual = seg[0] === "playlist" ? acharPl(decodeURIComponent(seg[1] || "")) : null;
    document.title = (plAtual ? plAtual.titulo + " · " : "") + (seg[0] === "artista" ? decodeURIComponent(seg.slice(1).join("/")) + " · " : seg[0] === "disco" && DB.porId[seg[1]] ? DB.porId[seg[1]].disco + " · " : "") + "Music BR";
  }
  window.addEventListener("hashchange", function () {
    var h = location.hash || "#/";
    if (pilha.length > 1 && pilha[pilha.length - 2] === h) pilha.pop(); else pilha.push(h);
    var caminho = h.split("?")[0], mesmaPagina = caminho === ultimoCaminho; // só mudou filtro/ordem: não volta ao topo
    ultimoCaminho = caminho;
    rota(); if (!/^#\/discos/.test(location.hash) && !mesmaPagina) window.scrollTo(0, 0); });
  var ultimoCaminho = (location.hash || "#/").split("?")[0];

  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (form.id !== "busca" && !form.hasAttribute("data-busca")) return;
    e.preventDefault();
    var q = form.querySelector("input[type=search]").value.trim();
    location.hash = "#/discos" + (q ? "?q=" + encodeURIComponent(q) : "");
  });

  /* ---------- Drive: botão do topo ---------- */
  var botao = $("#drive-btn");
  function atualizarBotao() {
    if (!DriveBR.configurado()) { botao.hidden = true; return; }
    botao.hidden = false;
    var on = DriveBR.conectado();
    botao.classList.toggle("on", on);
    $("#drive-txt").textContent = on ? (DriveBR.auto() ? "Conectado · renova sozinho" : "Conectado") : "Conectar Drive";
    botao.title = on ? (DriveBR.auto() ? "Conectado (renova sozinho). Clique para ver as opções" : "Conectado. Clique para ver as opções") : "Entrar com a conta Google para ver capas e ouvir os discos";
  }
  function conectar() {
    DriveBR.conectar().then(function () { rota(); }).catch(function (e) { alert(e.message); });
  }
  // desconectado e sem conexão automática: entra direto; senão abre a janela do Drive
  botao.onclick = function () { if (!DriveBR.conectado() && !DriveBR.auto()) conectar(); else abrirDrive(); };
  // ao passar de desconectado para conectado (ex.: conexão automática ao abrir o site), redesenha a página
  var driveOn = DriveBR.conectado();
  DriveBR.aoMudar(function (on) { if (on && !driveOn) setTimeout(rota, 0); driveOn = on; });

  /* janela do Drive: status, conexão automática (Apps Script) e desconectar */
  function msgDrive(t, tipo) { $("#dv-msg").textContent = t; $("#dv-msg").className = "dlg-msg " + (tipo || ""); }
  function statusDrive() {
    var on = DriveBR.conectado(), min = Math.round(DriveBR.expiraEm() / 60000);
    $("#dv-status").textContent = !on ? (DriveBR.auto() ? "Desconectado · conexão automática ligada (tentando reconectar)" : "Desconectado")
      : DriveBR.auto() ? "Conectado · conexão automática ligada: renova sozinho"
      : "Conectado · o login vence em " + Math.max(0, min) + " min";
    $("#dv-sair").hidden = !on && !DriveBR.auto();
  }
  function abrirDrive() {
    var c = DriveBR.configAuto() || {};
    $("#dv-url").value = c.url || "";
    $("#dv-chave").value = c.chave || "";
    $("#dv-chave").type = "password"; $("#dv-ver").textContent = "Mostrar";
    msgDrive("");
    statusDrive();
    if (!$("#dlg-drive").open) $("#dlg-drive").showModal();
  }
  $("#dv-fechar").onclick = function () { $("#dlg-drive").close(); };
  $("#dv-ver").onclick = function () {
    var i = $("#dv-chave"), ver = i.type === "password";
    i.type = ver ? "text" : "password"; this.textContent = ver ? "Esconder" : "Mostrar";
  };
  $("#dv-gerar").onclick = function () {
    var b = new Uint8Array(24); crypto.getRandomValues(b);
    var k = btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    $("#dv-chave").value = k; $("#dv-chave").type = "text"; $("#dv-ver").textContent = "Esconder";
    msgDrive("Chave nova gerada. Copie e grave no script (Propriedades do script → CHAVE) antes de testar.", "ok");
  };
  $("#dv-sair").onclick = function () {
    DriveBR.desconectar();
    $("#dlg-drive").close();
    rota();
  };
  $("#dlg-drive form").addEventListener("submit", function (e) {
    e.preventDefault();
    var url = $("#dv-url").value.trim(), chave = $("#dv-chave").value.trim(), b = $("#dv-salvar");
    if (!url && !chave) { DriveBR.configurarAuto(""); statusDrive(); return msgDrive("Conexão automática desligada neste aparelho.", "ok"); }
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return msgDrive("O endereço deve ser o do App da Web: https://script.google.com/macros/s/…/exec", "erro");
    if (chave.length < 24) return msgDrive("A chave precisa ter pelo menos 24 caracteres. Use o botão Gerar.", "erro");
    ocupado(b, "Testando…"); msgDrive("");
    DriveBR.configurarAuto(url, chave).then(function () {
      statusDrive();
      msgDrive("Funcionando: o Drive vai se manter conectado neste aparelho.", "ok");
    }).catch(function (err) {
      DriveBR.configurarAuto(""); // não deixa uma configuração quebrada ligada
      statusDrive();
      msgDrive(err.message, "erro");
    }).then(function () { livre(b); });
  });
  document.addEventListener("click", function (e) { if (e.target.closest("[data-conectar]")) conectar(); });
  DriveBR.aoMudar(atualizarBotao);
  atualizarBotao();

  /* ---------- dicas (tooltip) ---------- */
  var dica = $("#dica");
  document.addEventListener("mousemove", function (e) {
    var el = e.target.closest && e.target.closest("[data-tip]");
    if (!el) { dica.classList.remove("on"); return; }
    dica.innerHTML = el.getAttribute("data-tip");
    var x = Math.min(e.clientX + 14, window.innerWidth - dica.offsetWidth - 8);
    dica.style.left = x + "px"; dica.style.top = (e.clientY - dica.offsetHeight - 10) + "px";
    dica.classList.add("on");
  });

  /* ---------- buscar novas inserções (manual) ----------
   * Dispara a Action "Atualizar catálogo" pela API do GitHub, acompanha até o fim
   * e espera o GitHub Pages servir o data/musicbr.json novo. O token fica só neste aparelho. */
  var REPO = "hrafael2023/music-br";
  var CHAVE_GH = "mbr-gh-token";
  var tokenGH = function () { return ls(function () { return localStorage.getItem(CHAVE_GH); }) || ""; };
  var espera = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function ghApi(caminho, token, opcoes) {
    opcoes = opcoes || {};
    var cab = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" };
    if (opcoes.body) cab["Content-Type"] = "application/json";
    return fetch("https://api.github.com/repos/" + REPO + "/" + caminho, { method: opcoes.method || "GET", body: opcoes.body, headers: cab, cache: "no-store" })
      .then(function (r) {
        if (r.status === 401) throw Object.assign(new Error("O GitHub recusou o token."), { token: true });
        return r;
      });
  }
  var PASSOS = ["Pedir a atualização ao GitHub", "Ler a planilha", "Publicar o site"];
  function passo(i, extra) {
    var ol = $("#at-passos");
    ol.hidden = false;
    ol.innerHTML = PASSOS.map(function (p, j) {
      return '<li class="' + (j < i ? "feito" : j === i ? "agora" : "") + '">' + (j < i ? "✓ " : "") + p + (j === i && extra ? " <small>" + esc(extra) + "</small>" : "") + "</li>";
    }).join("");
  }
  function msgAt(t, tipo) { $("#at-msg").textContent = t; $("#at-msg").className = "dlg-msg " + (tipo || ""); }
  var atualizando = false;

  function abrirAtualizar() {
    if (!atualizando) {
      $("#at-token-box").hidden = !!tokenGH();
      $("#at-passos").hidden = true;
      $("#at-ir").disabled = false;
      msgAt("");
    }
    $("#dlg-atualizar").showModal();
  }

  // botão "em andamento": desabilitado, com ícone girando e outro texto; livre() devolve o original
  function ocupado(b, texto) {
    if (!b || b.dataset.original) return;
    b.dataset.original = b.innerHTML;
    b.disabled = true;
    b.classList.add("ocupado");
    b.innerHTML = '<span class="giro" aria-hidden="true"></span>' + esc(texto);
  }
  function livre(b) {
    if (!b) return;
    if (b.dataset.original) { b.innerHTML = b.dataset.original; delete b.dataset.original; }
    b.disabled = false;
    b.classList.remove("ocupado");
  }

  async function rodarAtualizacao() {
    var token = tokenGH() || $("#at-token").value.trim();
    if (!token) { $("#at-token-box").hidden = false; $("#at-token").focus(); return msgAt("Cole o token do GitHub para continuar.", "erro"); }
    atualizando = true;
    ocupado($("#at-ir"), "Atualizando…");
    $("#atualizar").classList.add("girando"); $("#menu-btn").classList.add("girando");
    msgAt("");
    try {
      passo(0);
      var shaDe = async function () {
        var r = await ghApi("commits/main", token);
        if (r.status === 403 || r.status === 404) throw Object.assign(new Error("O token não tem acesso ao repositório music-br."), { token: true });
        if (!r.ok) throw new Error("GitHub respondeu " + r.status);
        return (await r.json()).sha;
      };
      var antes = await shaDe();
      var inicio = new Date(Date.now() - 10000).toISOString();
      var d = await ghApi("actions/workflows/atualizar.yml/dispatches", token, { method: "POST", body: JSON.stringify({ ref: "main", return_run_details: true }) });
      if (d.status === 403 || d.status === 404) throw Object.assign(new Error("O token não tem permissão para rodar a atualização. Edite o token no GitHub e dê a permissão Actions: Read and write no music-br."), { token: true });
      if (!d.ok) throw new Error("GitHub respondeu " + d.status);
      ls(function () { localStorage.setItem(CHAVE_GH, token); });
      $("#at-token-box").hidden = true;
      var runId = null;
      try { runId = (await d.json()).workflow_run_id || null; } catch (e) { /* sem corpo: acha pela lista */ }

      var t0 = Date.now(), run = null;
      while (Date.now() - t0 < 10 * 60 * 1000) {
        await espera(4000);
        var seg = Math.round((Date.now() - t0) / 1000);
        if (runId) run = await (await ghApi("actions/runs/" + runId, token)).json();
        else {
          var l = await (await ghApi("actions/workflows/atualizar.yml/runs?event=workflow_dispatch&per_page=1&created=%3E%3D" + encodeURIComponent(inicio), token)).json();
          run = (l.workflow_runs || [])[0] || null;
          if (run) runId = run.id;
        }
        passo(1, run ? (run.status === "queued" ? "na fila… " + seg + "s" : seg + "s") : "aguardando o GitHub… " + seg + "s");
        if (run && run.status === "completed") break;
      }
      if (!run || run.status !== "completed") throw new Error("A atualização está demorando mais que o normal. Confira a aba Actions do repositório.");
      if (run.conclusion !== "success") throw new Error("A atualização falhou (" + run.conclusion + "). Detalhes: " + run.html_url);

      if ((await shaDe()) === antes) {
        passo(3);
        msgAt("Nada novo na planilha. O site já está em dia.", "ok");
        return;
      }
      // houve commit: espera o GitHub Pages servir o catálogo novo
      var t1 = Date.now(), novo = null;
      while (Date.now() - t1 < 5 * 60 * 1000) {
        passo(2, Math.round((Date.now() - t1) / 1000) + "s");
        await espera(5000);
        try {
          var j = await (await fetch("data/musicbr.json?t=" + Date.now(), { cache: "no-store" })).json();
          if (j.atualizado !== DB.atualizado) { novo = j; break; }
        } catch (e) { /* ainda publicando */ }
      }
      passo(3);
      var dif = novo ? novo.discos.length - DB.discos.length : 0;
      msgAt(novo ? (dif > 0 ? n(dif) + (dif === 1 ? " disco novo" : " discos novos") + ". Recarregando…" : "Planilha atualizada. Recarregando…")
                 : "Atualizado. O site pode levar mais um minuto para mostrar; recarregando…", "ok");
      ls(function () { sessionStorage.setItem("mbr-recente", "1"); });
      await espera(1500);
      location.hash = "#/";
      location.reload();
    } catch (e) {
      if (e.token) {
        ls(function () { localStorage.removeItem(CHAVE_GH); });
        $("#at-token-box").hidden = false;
        $("#at-token").value = "";
      }
      msgAt(e.message, "erro");
    } finally {
      atualizando = false;
      livre($("#at-ir"));
      $("#atualizar").classList.remove("girando"); $("#menu-btn").classList.remove("girando");
    }
  }
  $("#atualizar").addEventListener("click", abrirAtualizar);
  $("#dlg-atualizar form").addEventListener("submit", function (e) { e.preventDefault(); if (!atualizando) rodarAtualizacao(); });
  $("#at-fechar").addEventListener("click", function () { $("#dlg-atualizar").close(); });

  /* ---------- carregar todas as capas neste aparelho ---------- */
  var CHAVE_ESCONDER = "mbr-capas-oculto", CHAVE_SEM = "mbr-sem-capa";
  var capasRodando = false, capasPausar = false, travaTela = null;
  function mostrarBotaoCapas(forcar) {
    if (forcar) ls(function () { localStorage.removeItem(CHAVE_ESCONDER); });
    $("#capas-btn").hidden = !DriveBR.configurado() || ls(function () { return localStorage.getItem(CHAVE_ESCONDER); }) === "1";
  }
  function semCapa() { return ls(function () { return JSON.parse(localStorage.getItem(CHAVE_SEM)); }) || {}; }
  function fmtN(n) { return Number(n).toLocaleString("pt-BR"); }
  function fmtTempo(s) {
    if (!isFinite(s) || s <= 0) return "";
    var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return h ? h + "h" + String(m).padStart(2, "0") : Math.max(1, m) + " min";
  }
  function pintarCapas(feitas, sem, total, extra) {
    var pc = total ? (feitas + sem) / total * 100 : 0;
    $("#cp-progresso").style.width = pc.toFixed(1) + "%";
    $("#cp-num").textContent = fmtN(feitas) + " de " + fmtN(total) + " capas neste aparelho" +
      (sem ? " · " + fmtN(sem) + " discos sem capa no Drive" : "") + (extra ? " · " + extra : "");
  }
  function contarCapas() {
    return DriveBR.capasGuardadas().then(function (ids) {
      var sem = semCapa(), feitas = 0, nSem = 0;
      DB.discos.forEach(function (d) { if (ids[d.id]) feitas++; else if (sem[d.id]) nSem++; });
      return { ids: ids, sem: sem, feitas: feitas, nSem: nSem };
    });
  }
  function abrirCapas() {
    var dlg = $("#dlg-capas");
    if (!dlg.open) dlg.showModal();
    if (capasRodando) return;
    $("#cp-msg").textContent = "";
    $("#cp-ir").textContent = DriveBR.conectado() ? "Iniciar" : "Conectar e iniciar";
    contarCapas().then(function (c) {
      pintarCapas(c.feitas, c.nSem, DB.discos.length);
      if (c.feitas + c.nSem >= DB.discos.length) { $("#cp-msg").textContent = "Pronto: todas as capas estão neste aparelho."; $("#cp-ir").textContent = "Verificar de novo"; }
      else if (c.feitas) $("#cp-ir").textContent = DriveBR.conectado() ? "Continuar" : "Conectar e continuar";
    });
  }
  function rodarCapas() {
    if (capasRodando) { capasPausar = true; $("#cp-ir").textContent = "Pausando…"; return; }
    var inicio = DriveBR.conectado() ? Promise.resolve() : DriveBR.conectar();
    inicio.then(function () {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); // pede para o navegador não apagar
      if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (t) { travaTela = t; }, function () {}); // tela não apaga
      return contarCapas();
    }).then(function (c) {
      if (c.feitas + c.nSem >= DB.discos.length && c.nSem) { c.sem = {}; c.nSem = 0; } // "Verificar de novo": tenta outra vez os sem capa
      capasRodando = true; capasPausar = false;
      $("#cp-ir").textContent = "Pausar";
      $("#cp-msg").textContent = "";
      var total = DB.discos.length, sem = c.sem, feitas = c.feitas, nSem = c.nSem, erros = 0;
      // mais recentes primeiro, como no site
      var fila = DB.discos.slice().reverse().filter(function (d) { return !c.ids[d.id] && !sem[d.id]; });
      var t0 = Date.now(), nesta = 0, i = 0, PARALELO = 6, parouPorLogin = false;
      function proximo() {
        if (capasPausar || parouPorLogin || i >= fila.length) return Promise.resolve();
        var d = fila[i++];
        return DriveBR.guardarCapaDisco(d).then(function (r) {
          if (r === "sem") { sem[d.id] = 1; nSem++; } else feitas++;
        }, function (e) {
          if (e && e.semLogin) { parouPorLogin = true; i--; return; }
          erros++;
        }).then(function () {
          nesta++;
          if (nesta % 6 === 0 || i >= fila.length) {
            var resta = (fila.length - i) * (Date.now() - t0) / 1000 / nesta;
            pintarCapas(feitas, nSem, total, fmtTempo(resta) ? "faltam ~" + fmtTempo(resta) : "");
            if (nesta % 60 === 0) ls(function () { localStorage.setItem(CHAVE_SEM, JSON.stringify(sem)); });
          }
          return proximo();
        });
      }
      var trilhas = [];
      for (var k = 0; k < PARALELO; k++) trilhas.push(proximo());
      return Promise.all(trilhas).then(function () {
        ls(function () { localStorage.setItem(CHAVE_SEM, JSON.stringify(sem)); });
        capasRodando = false;
        if (travaTela) { travaTela.release().catch(function () {}); travaTela = null; }
        pintarCapas(feitas, nSem, total);
        if (parouPorLogin) { $("#cp-msg").textContent = "O login do Google expirou (dura 1 hora). Clique para conectar de novo e continuar."; $("#cp-ir").textContent = "Conectar e continuar"; }
        else if (capasPausar) { $("#cp-msg").textContent = "Pausado. O que já foi baixado fica guardado."; $("#cp-ir").textContent = "Continuar"; }
        else { $("#cp-msg").textContent = "Pronto" + (erros ? ", com " + erros + " discos que falharam (clique em Continuar para tentar de novo)." : ": todas as capas estão neste aparelho. Você já pode esconder o botão."); $("#cp-ir").textContent = erros ? "Continuar" : "Verificar de novo"; }
        if (!parouPorLogin && !capasPausar) hidratarCapas();
      });
    }).catch(function (e) {
      capasRodando = false;
      $("#cp-msg").textContent = (e && e.message) || "Não consegui começar.";
      $("#cp-ir").textContent = "Tentar de novo";
    });
  }
  $("#capas-btn").addEventListener("click", abrirCapas);
  $("#dlg-capas form").addEventListener("submit", function (e) { e.preventDefault(); rodarCapas(); });
  $("#cp-fechar").addEventListener("click", function () { $("#dlg-capas").close(); });
  $("#cp-esconder").addEventListener("click", function () {
    ls(function () { localStorage.setItem(CHAVE_ESCONDER, "1"); });
    mostrarBotaoCapas();
    $("#dlg-capas").close(); // fecha na hora: o ícone some do topo
  });
  mostrarBotaoCapas();

  /* ---------- tema ---------- */
  /* ---------- menu lateral (engrenagem) ---------- */
  var gaveta = $("#gaveta");
  $("#menu-btn").onclick = function () { pintarTema(); gaveta.showModal(); };
  $("#gaveta-x").onclick = function () { gaveta.close(); };
  gaveta.addEventListener("click", function (e) { if (e.target === gaveta) gaveta.close(); }); // clique fora fecha
  // itens que abrem outra janela: o menu fecha antes
  $$("#gaveta [data-fecha-gaveta]").forEach(function (b) { b.addEventListener("click", function () { gaveta.close(); }, true); });
  function pintarTema() {
    var escuro = document.documentElement.dataset.tema === "escuro";
    $("#tema").setAttribute("aria-checked", String(escuro));
    $("#tema-txt").textContent = escuro ? "Ligado" : "Desligado";
  }

  $("#tema").onclick = function () {
    var r = document.documentElement;
    var escuroAgora = r.dataset.tema === "escuro"; // claro é o padrão
    r.dataset.tema = escuroAgora ? "claro" : "escuro";
    ls(function () { localStorage.setItem("mbr-tema", r.dataset.tema); });
    pintarTema();
  };


  /* ---------- app instalável (PWA) ---------- */
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }
  // o navegador avisa quando dá para instalar: mostra o botão "Instalar" no topo
  var pedidoInstalar = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    pedidoInstalar = e;
    $("#instalar").hidden = false;
  });
  $("#instalar").addEventListener("click", function () {
    if (!pedidoInstalar) return;
    pedidoInstalar.prompt();
    pedidoInstalar.userChoice.then(function () { pedidoInstalar = null; $("#instalar").hidden = true; });
  });
  window.addEventListener("appinstalled", function () { $("#instalar").hidden = true; });

  // altura do topo (muda entre desktop e celular): os cabeçalhos fixos de listas param logo abaixo dele
  function medirTopo() { document.documentElement.style.setProperty("--topo-h", $(".topo").offsetHeight + "px"); }
  medirTopo();
  window.addEventListener("resize", medirTopo);
  if (window.ResizeObserver) new ResizeObserver(medirTopo).observe($(".topo"));

  carregar().then(function () {
    if (DB.atualizado) {
      var dt = new Date(DB.atualizado);
      $("#atualizado").textContent = "dados de " + dt.toLocaleDateString("pt-BR") + " " + dt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    }
    rota();
  }).catch(function (e) { app.innerHTML = '<div class="vazio">' + esc(e.message) + "</div>"; });
})();
