#!/usr/bin/env python3
"""Dados dos artistas do acervo (estado, cidade, nascimento, gênero) em lote — sem depender do MusicBrainz lento.

  1. Wikidata em lote: músicos e bandas brasileiros (e itens com código do MusicBrainz) com nomes e apelidos;
     cada artista da planilha é casado pelo nome. Poucos minutos.
  2. Busca por nome no Wikidata para quem não casou (rápida).
  3. MusicBrainz só para o que sobrar, com 1 consulta por artista (a busca já traz tipo, gênero e origem).
     Grava o progresso a cada 200 artistas e continua de onde parou (cache em ~/.cache/music-br).
Saída: data/catalogo/mb-artistas.json  (o gerador de playlists e o genero.py já leem mb-*.json)

  python3 scripts/artistas_lote.py            # etapas 1 a 3
  python3 scripts/artistas_lote.py --sem-mb   # só Wikidata (minutos)
"""
import argparse
import collections
import hashlib
import json
import os
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import casar_mb as mb  # noqa: E402

RAIZ = mb.RAIZ
SAIDA = os.path.join(RAIZ, "data", "catalogo", "mb-artistas.json")
OFICIOS = " ".join("wd:" + q for q in sorted(mb.OFICIOS))
BANDAS = " ".join("wd:" + q for q in sorted(mb.BANDAS))
CONSULTAS = [
    "SELECT DISTINCT ?item WHERE { VALUES ?of { %s } ?item wdt:P27 wd:Q155 ; wdt:P106 ?of . }" % OFICIOS,
    "SELECT DISTINCT ?item WHERE { VALUES ?c { %s } ?item wdt:P31 ?c ; wdt:P495 wd:Q155 . }" % BANDAS,
    "SELECT DISTINCT ?item WHERE { ?item wdt:P434 ?mb ; wdt:P27 wd:Q155 . }",
    "SELECT DISTINCT ?item WHERE { ?item wdt:P434 ?mb ; wdt:P495 wd:Q155 . }",
    "SELECT DISTINCT ?item WHERE { ?item wdt:P434 ?mb ; wdt:P740 ?l . ?l wdt:P17 wd:Q155 . }",
]


def sparql(q):
    """Consulta SPARQL com cache em disco (o resultado muda pouco)."""
    arq = os.path.join(mb.CACHE_DIR, "sparql-" + hashlib.sha1(q.encode()).hexdigest()[:12] + ".json")
    if os.path.exists(arq) and time.time() - os.path.getmtime(arq) < 30 * 86400:
        return json.load(open(arq))
    for t in range(4):
        try:
            req = urllib.request.Request("https://query.wikidata.org/sparql",
                                         data=urllib.parse.urlencode({"query": q, "format": "json"}).encode(),
                                         headers={"User-Agent": mb.UA, "Accept": "application/sparql-results+json"})
            with urllib.request.urlopen(req, timeout=120) as r:
                ids = [b["item"]["value"].rsplit("/", 1)[-1] for b in json.load(r)["results"]["bindings"]]
            json.dump(ids, open(arq, "w"))
            return ids
        except Exception:
            time.sleep(10 * (t + 1))
    raise RuntimeError("Wikidata não respondeu à consulta em lote")


_nomes = {}


def nomes_e_dados(qids):
    """Rótulos e apelidos (pt/en/es) + afirmações, 50 itens por chamada, com cache."""
    falta = [q for q in qids if q not in _nomes]
    for i in range(0, len(falta), 50):
        j = mb.get(mb.WD_API + urllib.parse.urlencode({
            "action": "wbgetentities", "ids": "|".join(falta[i:i + 50]), "props": "claims|labels|aliases",
            "languages": "pt|en|es", "format": "json"}))
        for qid, e in ((j or {}).get("entities") or {}).items():
            _nomes[qid] = e
            mb._ent.setdefault(qid, e)  # reaproveitado por mb.wikidata()
        if (i // 50) % 40 == 0:
            print(f"  wikidata: {min(i + 50, len(falta))}/{len(falta)} itens", flush=True)


def rotulos(e):
    out = set()
    for l in (e.get("labels") or {}).values():
        out.add(l.get("value"))
    for lista in (e.get("aliases") or {}).values():
        for a in lista:
            out.add(a.get("value"))
    return {x for x in out if x}


def registro_wd(qid, parcial=None):
    e = _nomes.get(qid) or {}
    p31 = set(mb._valores(e, "P31"))
    r = {"wikidata": qid, "mbid": _mbid(e),
         "nome": mb._rotulo(e), "tipo": "Person" if "Q5" in p31 else "Group", "fonte": "wikidata-lote"}
    if parcial:
        r["parcial"] = parcial
    return r


def _mbid(e):
    for c in ((e or {}).get("claims") or {}).get("P434", []):
        v = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if isinstance(v, str):
            return v
    return None


def escolher(cands):
    """Vários itens com o mesmo nome: prefere o que tem código do MusicBrainz, depois pessoa/banda com ofício de música."""
    def nota(q):
        e = _nomes.get(q) or {}
        return (0 if _mbid(e) else 1, 0 if set(mb._valores(e, "P106")) & mb.OFICIOS or set(mb._valores(e, "P31")) & mb.BANDAS else 1)
    return sorted(cands, key=nota)[0]


def busca_mb_rapida(nome, so_brasil=False):
    """1 consulta: a busca do MusicBrainz já traz tipo, gênero, país e origem."""
    j = mb.get(mb.MB + "artist/?" + urllib.parse.urlencode({"query": f"artist:{mb.q(nome)}", "fmt": "json", "limit": 5}))
    paises = ("BR",) if so_brasil else (None, "BR")
    cands = [a for a in (j or {}).get("artists", []) if a.get("score", 0) >= 80 and a.get("country") in paises and
             (mb.norm(a.get("name")) == mb.norm(nome) or any(mb.norm(x.get("name")) == mb.norm(nome) for x in a.get("aliases", [])))]
    if not cands:
        return None
    cands.sort(key=lambda a: (a.get("country") != "BR", (a.get("area") or {}).get("name") != "Brazil", -a.get("score", 0)))
    a = cands[0]
    return {"mbid": a["id"], "nome": a.get("name"), "tipo": a.get("type"), "pais": a.get("country"),
            "genero_mb": a.get("gender"), "area": (a.get("area") or {}).get("name"),
            "area_inicio": (a.get("begin-area") or {}).get("name"),
            "inicio": (a.get("life-span") or {}).get("begin"), "fim": (a.get("life-span") or {}).get("end"),
            "fonte": "musicbrainz-busca"}


def gravar(artistas):
    tmp = SAIDA + ".tmp"
    json.dump({"gerado": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "artistas": artistas},
              open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    os.replace(tmp, SAIDA)


def completar_local(artistas, nomes):
    """Cidade/estado/nascimento pelo Wikidata; estado pela área do MusicBrainz quando faltar."""
    qids = sorted({artistas[n]["wikidata"] for n in nomes if artistas.get(n) and artistas[n].get("wikidata")})
    if qids:
        wd = mb.wikidata(qids)
        for n in nomes:
            v = artistas.get(n)
            if v and v.get("wikidata"):
                v.update(wd.get(v["wikidata"], {}))
    for n in nomes:
        v = artistas.get(n)
        if not v or v.get("uf"):
            continue
        for lugar in (v.get("area_inicio"), v.get("area")):
            try:
                uf = mb.uf_de_lugar(lugar)
            except mb.ErroConsulta:
                uf = None
            if uf:
                v["uf"], v["uf_via"] = uf, "area-musicbrainz"
                v.setdefault("lugar", lugar)
                break


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sem-mb", action="store_true", help="só as etapas do Wikidata")
    ap.add_argument("--busca-wd", action="store_true",
                    help="também procura por nome no Wikidata quem não casou (lento: ~2 consultas por artista; no piloto achou ~2%%)")
    a = ap.parse_args()
    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    i = cat["colunas"].index("artista")
    nomes = sorted({mb.nfc(l[i]) for l in cat["discos"]} - {"VA", ""})
    anterior = json.load(open(SAIDA, encoding="utf-8"))["artistas"] if os.path.exists(SAIDA) else {}
    print(f"artistas na planilha: {len(nomes)} · já com dados: {sum(1 for n in nomes if anterior.get(n))}", flush=True)

    # 1) Wikidata em lote
    qids = set()
    for q in CONSULTAS:
        qids |= set(sparql(q))
    print("itens do Wikidata (músicos/bandas brasileiros):", len(qids), flush=True)
    nomes_e_dados(sorted(qids))
    indice = collections.defaultdict(list)
    for qid in qids:
        for r in rotulos(_nomes.get(qid) or {}):
            indice[mb.norm(r)].append(qid)

    artistas = dict(anterior)
    casados = 0
    for n in nomes:
        if artistas.get(n):
            continue
        c = indice.get(mb.norm(n))
        if c:
            artistas[n] = registro_wd(escolher(c)); casados += 1
            continue
        for p in mb.partes(n)[:1]:  # dupla/parceria: primeiro nome (nome de uma palavra só se tiver 1 candidato)
            c = indice.get(mb.norm(p))
            if c and (len(p.split()) > 1 or len(c) == 1):
                artistas[n] = registro_wd(escolher(c), parcial=p); casados += 1
    print("casados pelo lote do Wikidata:", casados, flush=True)

    # 2) busca por nome no Wikidata (opcional: lenta e acha pouco)
    extra = 0
    for k, n in enumerate([n for n in nomes if not artistas.get(n)] if a.busca_wd else [], 1):
        try:
            qid = mb.wd_busca(n)
        except mb.ErroConsulta:
            qid = None
        if qid:
            artistas[n] = {"wikidata": qid, "fonte": "wikidata-busca"}; extra += 1
        if k % 500 == 0:
            print(f"  busca no wikidata: {k} nomes · {extra} achados", flush=True)
    print("achados pela busca no Wikidata:", extra, flush=True)
    completar_local(artistas, nomes)
    gravar(artistas)
    print("salvo (etapas do Wikidata):", sum(1 for n in nomes if artistas.get(n)), "artistas com dados", flush=True)
    if a.sem_mb:
        return

    # 3) MusicBrainz, 1 consulta por artista, só para quem ainda não tem dados
    falta = [n for n in nomes if n not in artistas]  # None = já consultado e não achado: não repete
    print("MusicBrainz para:", len(falta), "artistas", flush=True)
    inicio, achados = time.time(), 0
    for k, n in enumerate(falta, 1):
        try:
            r = busca_mb_rapida(n)
            if not r:
                for p in mb.partes(n)[:1]:
                    r = busca_mb_rapida(p, so_brasil=len(p.split()) == 1)
                    if r:
                        r["parcial"] = p
        except mb.ErroConsulta:
            r = None
        if r:
            artistas[n] = r; achados += 1
        else:
            artistas[n] = None  # consultado e não achado (não repete)
        if k % 200 == 0 or k == len(falta):
            bloco = falta[max(0, k - 200):k]
            completar_local(artistas, bloco)
            gravar(artistas)
            seg = time.time() - inicio
            print(f"  musicbrainz: {k}/{len(falta)} · {achados} achados · {seg / 3600:.1f} h · faltam ~{(len(falta) - k) * seg / k / 3600:.1f} h · "
                  f"ocupado {mb.STATS['ocupado']}", flush=True)
    com = sum(1 for n in nomes if artistas.get(n))
    print(f"pronto: {com}/{len(nomes)} artistas com dados · com estado: {sum(1 for n in nomes if (artistas.get(n) or {}).get('uf'))}", flush=True)


if __name__ == "__main__":
    main()
