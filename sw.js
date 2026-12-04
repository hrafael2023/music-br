/* Service worker do Music BR (para o site poder ser instalado como app).
   Estratégia: rede primeiro — sempre pega a versão nova; a cópia guardada só é usada sem internet.
   Não guarda nada do Google (Drive, login): isso passa direto. */
var VERSAO = "v3.73";
var CACHE = "mbr-app-" + VERSAO;
var BASICO = ["./", "index.html", "manifest.webmanifest", "assets/icone.svg",
  "assets/icones/icone-192.png", "assets/icones/icone-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(BASICO); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (nomes) {
    return Promise.all(nomes.filter(function (n) { return n.indexOf("mbr-app-") === 0 && n !== CACHE; })
      .map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

/* Áudio do Drive tocando enquanto baixa: o player pede "drive-audio/<id>" (mesmo site) e o service worker
   busca no Drive com a autorização guardada pela página (Cache "mbr-sessao"), repassando os dados conforme
   chegam e atendendo pedidos de trechos (Range) para avançar/voltar na música. */
var SESSAO = "mbr-sessao";
function audioDrive(req, url) {
  var id = decodeURIComponent(url.pathname.split("/drive-audio/")[1] || "");
  var tam = Number(url.searchParams.get("tam")) || 0;
  var range = req.headers.get("range");
  return caches.open(SESSAO).then(function (c) { return c.match("/mbr-token"); })
    .then(function (r) { return r ? r.text() : ""; })
    .then(function (token) {
      var cab = { Authorization: "Bearer " + token };
      if (range && tam) cab.Range = range; // sem o tamanho não dá para montar o Content-Range: manda o arquivo inteiro
      return fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media&supportsAllDrives=true", { headers: cab });
    })
    .then(function (r) {
      if (!r.ok) return new Response("", { status: r.status === 401 ? 401 : r.status });
      var h = new Headers({ "Content-Type": r.headers.get("content-type") || "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
      var cr = r.headers.get("content-range");
      if (r.status === 206) {
        if (!cr && tam) { // o Google nem sempre deixa ler o Content-Range: recalcula pelo pedido e pelo tamanho
          var m = /bytes=(\d+)-(\d*)/.exec(range || "") || [];
          var ini = Number(m[1]) || 0, fim = m[2] ? Math.min(Number(m[2]), tam - 1) : tam - 1;
          cr = "bytes " + ini + "-" + fim + "/" + tam;
          h.set("Content-Length", String(fim - ini + 1));
        }
        if (cr) h.set("Content-Range", cr);
      } else if (tam) h.set("Content-Length", String(tam));
      var len = r.headers.get("content-length");
      if (len && !h.has("Content-Length")) h.set("Content-Length", len);
      return new Response(r.body, { status: r.status, headers: h });
    })
    .catch(function () { return new Response("", { status: 502 }); });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.indexOf("/drive-audio/") >= 0) { e.respondWith(audioDrive(req, url)); return; }
  if (url.origin !== self.location.origin) return; // Google, fontes etc.: direto na rede
  e.respondWith(fetch(req).then(function (resp) {
    if (resp.ok && resp.type === "basic") {
      var copia = resp.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copia); });
    }
    return resp;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: req.mode === "navigate" }).then(function (r) {
      return r || caches.match("index.html");
    });
  }));
});
