#!/usr/bin/env python3
"""Cria uma playlist a partir do catálogo enriquecido e grava em data/playlists.json.

As faixas vêm do inventário do Drive (data/catalogo/faixas-*.json) e os dados de artista
(estado, nascimento) do MusicBrainz/Wikidata (data/catalogo/mb-*.json). Cada faixa guarda o
id do arquivo no Drive, então o site toca direto, sem procurar a pasta.

Exemplos:
  python3 scripts/playlist.py --titulo "Anos 80" --anos 1980-1989 --n 30
  python3 scripts/playlist.py --titulo "30 min do Nordeste" --uf Bahia,Pernambuco,Ceará --minutos 30
  python3 scripts/playlist.py --apagar anos-80
"""
import argparse
import difflib
import glob
import gzip
import json
import os
import random
import re
import time
import unicodedata

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARQ = os.path.join(RAIZ, "data", "playlists.json")


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)


def slug(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:60] or "playlist"


def ler_playlists():
    try:
        return json.load(open(ARQ, encoding="utf-8"))
    except FileNotFoundError:
        return {"playlists": []}


def gravar_playlists(j):
    j["atualizado"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    with open(ARQ, "w", encoding="utf-8") as f:
        json.dump(j, f, ensure_ascii=False, indent=1)
        f.write("\n")


def _abrir(p):
    return gzip.open(p, "rt", encoding="utf-8") if p.endswith(".gz") else open(p, encoding="utf-8")


def discos_inventariados():
    """Discos com as faixas lidas no Drive: faixas-*.json(.gz) (piloto, acervo compactado) e faixas-acervo.jsonl
    (inventário em andamento, um disco por linha; vale a última linha de cada disco)."""
    pasta = os.path.join(RAIZ, "data", "catalogo")
    vistos = {}
    for p in sorted(glob.glob(os.path.join(pasta, "faixas-*.json")) + glob.glob(os.path.join(pasta, "faixas-*.json.gz"))):
        with _abrir(p) as f:
            for x in json.load(f)["discos"]:
                vistos[x["disco_id"]] = x
    for p in sorted(glob.glob(os.path.join(pasta, "faixas-*.jsonl"))):
        with open(p, encoding="utf-8") as f:
            for linha in f:
                try:
                    x = json.loads(linha)
                except ValueError:
                    continue
                if x.get("faixas") or x["disco_id"] not in vistos:
                    vistos[x["disco_id"]] = x
    return list(vistos.values())


def acervo():
    """Todas as faixas conhecidas, com os dados do disco e do artista."""
    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    discos = {l[0]: dict(zip(cat["colunas"], l)) for l in cat["discos"]}
    artistas = {}
    for p in sorted(glob.glob(os.path.join(RAIZ, "data", "catalogo", "mb-*.json")) + glob.glob(os.path.join(RAIZ, "data", "catalogo", "mb-*.json.gz"))):
        with _abrir(p) as f:
            arts = json.load(f).get("artistas", {})
        for nome, v in arts.items():
            if v and not v.get("erro"):
                artistas[norm(nome)] = v
    generos = {}  # gênero do artista (scripts/genero.py)
    for p in sorted(glob.glob(os.path.join(RAIZ, "data", "catalogo", "genero-*.json"))):
        with _abrir(p) as f:
            for nome, g in json.load(f).get("artistas", {}).items():
                generos[norm(nome)] = g
    faixas, vistos = [], set()
    for x in discos_inventariados():
            d = discos.get(x["disco_id"])
            if not d:
                continue  # disco saiu da planilha
            for pos, f in enumerate(x.get("faixas") or []):
                if f.get("erro") or not f.get("id") or f["id"] in vistos:
                    continue
                vistos.add(f["id"])
                artista = f.get("artista") if d["artista"] == "VA" and f.get("artista") else d["artista"]
                a = artistas.get(norm(artista)) or artistas.get(norm(d["artista"])) or {}
                g = generos.get(norm(artista)) or (generos.get(norm(d["artista"])) if artista == d["artista"] else None) or {}
                faixas.append({
                    "arq": f["id"], "disco": d["id"], "titulo": f.get("titulo") or f.get("arquivo"),
                    "artista": artista, "dur": round(f["duracao"]) if f.get("duracao") else None,
                    "ano": d.get("ano"), "estilo": d.get("estilo"), "uf": a.get("uf"),
                    "nascimento": a.get("nascimento"), "lugar": a.get("lugar"),
                    "genero": g.get("genero"), "mulheres": bool(g.get("mulheres")) or g.get("genero") in ("feminino", "grupo_feminino"),
                    "ordem": (int(str(f.get("faixa")).split("/")[0]) if str(f.get("faixa") or "").split("/")[0].isdigit() else 999, pos),
                })
    return faixas


def _parecido(a, b, minimo):
    a, b = norm(a), norm(b)
    if not a or not b:
        return False
    return a == b or (min(len(a), len(b)) >= 4 and (a in b or b in a)) or difflib.SequenceMatcher(None, a, b).ratio() >= minimo


def achar_discos(pedidos):
    """pedidos: [{"artista", "disco", "ano"}] → (ids dos discos achados, na ordem pedida; pedidos não achados).
    Acha pelo artista (aceita pequena diferença de grafia) e depois pelo nome do disco; se o nome não bater
    (ex.: "MPBC" na lista, "Nelson Ayres" na planilha), aceita o único disco do artista naquele ano."""
    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    discos = [dict(zip(cat["colunas"], l)) for l in cat["discos"]]
    achados, faltam = [], []
    for p in pedidos:
        do_artista = [d for d in discos if _parecido(d["artista"], p.get("artista"), 0.85)]
        ano = p.get("ano") or None
        cand = [d for d in do_artista if _parecido(d["disco"], p.get("disco"), 0.8) and (not ano or d["ano"] in (None, ano))]
        if not cand:
            cand = [d for d in do_artista if _parecido(d["disco"], p.get("disco"), 0.8)]
        if not cand and ano:
            no_ano = [d for d in do_artista if d["ano"] == ano]
            cand = no_ano if len(no_ano) == 1 else []
        if cand and cand[0]["id"] not in achados:
            achados.append(cand[0]["id"])
        elif not cand:
            faltam.append(p)
    return achados, faltam


def escolher(faixas, a):
    pool = faixas
    discos = getattr(a, "discos", None)  # ids de discos pedidos (lista)
    if discos:
        ordem_disco = {d: i for i, d in enumerate(discos)}
        pool = [f for f in pool if f["disco"] in ordem_disco]
        if getattr(a, "discos_inteiros", False):  # todas as músicas, disco a disco, na ordem das faixas
            out = sorted(pool, key=lambda f: (ordem_disco[f["disco"]], f["ordem"]))
            if a.ordem == "ano":
                out.sort(key=lambda f: (f["ano"] or 9999, ordem_disco[f["disco"]], f["ordem"]))
            return out
    if a.anos:
        ini, _, fim = a.anos.partition("-")
        ini, fim = int(ini), int(fim or ini)
        pool = [f for f in pool if f["ano"] and ini <= int(f["ano"]) <= fim]
    if a.uf:
        ufs = {norm(u) for u in a.uf.split(",")}
        pool = [f for f in pool if norm(f["uf"]) in ufs]
    if a.estilo:
        estilos = {norm(e) for e in a.estilo.split(",")}
        pool = [f for f in pool if norm(f["estilo"]) in estilos]
    if a.artista:
        alvo = {norm(x) for x in a.artista.split(",")}
        pool = [f for f in pool if norm(f["artista"]) in alvo]
    if getattr(a, "genero", None):  # feminino, masculino, grupo, grupo_feminino, misto ou com_mulheres
        alvos = {x.strip() for x in a.genero.split(",") if x.strip()}
        pool = [f for f in pool if f["genero"] in alvos or ("com_mulheres" in alvos and f["mulheres"])]
    if a.titulo_tem:
        r = re.compile(a.titulo_tem, re.I)
        pool = [f for f in pool if r.search(f["titulo"] or "")]
    if getattr(a, "palavras", None):  # qualquer uma das palavras no nome da música (sem acento, sem maiúscula)
        ws = [norm(w) for w in a.palavras if norm(w)]
        pool = [f for f in pool if any(w in norm(f["titulo"]) for w in ws)]
    pool = [f for f in pool if f["dur"] and 60 <= f["dur"] <= 600]  # sem vinhetas nem faixas enormes
    random.Random(a.semente).shuffle(pool)
    # discos pedidos: reparte as músicas entre eles; sem discos pedidos: 1 música por disco
    lim_disco = max(1, -(-a.n // len(discos))) if discos and not a.minutos else (3 if discos else 1)
    out, por_artista, por_disco, total = [], {}, {}, 0
    for f in pool:
        k = norm(f["artista"])
        if por_artista.get(k, 0) >= a.max_por_artista or por_disco.get(f["disco"], 0) >= lim_disco:
            continue
        if a.minutos and total + f["dur"] > a.minutos * 60 + 90:
            continue
        out.append(f)
        por_artista[k] = por_artista.get(k, 0) + 1
        por_disco[f["disco"]] = por_disco.get(f["disco"], 0) + 1
        total += f["dur"]
        if (a.minutos and total >= a.minutos * 60 - 60) or (not a.minutos and len(out) >= a.n):
            break
    if a.ordem == "ano":
        out.sort(key=lambda f: (f["ano"] or 9999))
    return out


def montar(a, j=None):
    """Escolhe as faixas e grava a playlist; devolve (playlist, total_em_segundos). a: argparse ou SimpleNamespace."""
    j = j or ler_playlists()
    if a.semente is None:
        a.semente = int(time.time())
    faixas = escolher(acervo(), a)
    if not faixas:
        return None, 0
    pid = a.id or slug(a.titulo)
    existentes = {p["id"] for p in j["playlists"]}
    base, k = pid, 2
    while pid in existentes and not a.id:
        pid, k = f"{base}-{k}", k + 1
    pl = {
        "id": pid, "titulo": a.titulo, "descricao": a.descricao, "pedido": a.pedido,
        "criada": time.strftime("%Y-%m-%d"), "capa": {"tipo": "mosaico"},
        "faixas": [{k: f[k] for k in ("arq", "disco", "titulo", "artista", "dur")} for f in faixas],
    }
    for extra in ("ref", "aviso"):
        if getattr(a, extra, None):
            pl[extra] = getattr(a, extra)
    j["playlists"] = [p for p in j["playlists"] if p["id"] != pid] + [pl]
    gravar_playlists(j)
    return pl, sum(f["dur"] or 0 for f in faixas)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--titulo")
    ap.add_argument("--descricao", default="")
    ap.add_argument("--pedido", default="", help="o pedido original, em texto livre")
    ap.add_argument("--id", help="endereço da playlist (padrão: tirado do título)")
    ap.add_argument("--anos", help="ex.: 1980-1985")
    ap.add_argument("--uf", help="estados separados por vírgula")
    ap.add_argument("--estilo", help="estilos separados por vírgula (MPB, ROCK-BRASIL...)")
    ap.add_argument("--artista", help="artistas separados por vírgula")
    ap.add_argument("--titulo-tem", help="expressão no nome da música")
    ap.add_argument("--genero", help="gênero do artista: feminino, masculino, grupo, grupo_feminino, misto, com_mulheres (vírgula)")
    ap.add_argument("--n", type=int, default=30)
    ap.add_argument("--minutos", type=int)
    ap.add_argument("--max-por-artista", type=int, default=1)
    ap.add_argument("--ordem", choices=["aleatoria", "ano"], default="aleatoria")
    ap.add_argument("--semente", type=int, default=None)
    ap.add_argument("--apagar", metavar="ID")
    a = ap.parse_args()

    j = ler_playlists()
    if a.apagar:
        antes = len(j["playlists"])
        j["playlists"] = [p for p in j["playlists"] if p["id"] != a.apagar]
        gravar_playlists(j)
        print("apagada" if len(j["playlists"]) < antes else "não achei", a.apagar)
        return
    if not a.titulo:
        ap.error("--titulo é obrigatório")
    pl, total = montar(a, j)
    if not pl:
        raise SystemExit("Nenhuma faixa atende a esse pedido com o catálogo atual.")
    print(f"playlist '{a.titulo}' ({pl['id']}): {len(pl['faixas'])} músicas, {total // 60} min")


if __name__ == "__main__":
    main()
