#!/usr/bin/env python3
"""Dados dos artistas e discos que entraram na planilha depois do enriquecimento em lote.

  - artistas novos: MusicBrainz (1 busca; se não achar, a primeira parte de uma parceria) e, se nada,
    busca pelo nome no Wikidata; depois cidade/estado/nascimento pelo Wikidata → data/catalogo/mb-artistas.json
  - gênero dos artistas novos (scripts/genero.py) → data/catalogo/genero-acervo.json
  - discos novos: álbum no MusicBrainz → data/catalogo/albuns-mb.json (o ano continua sendo o da planilha)

Roda no fim do "Buscar novas inserções" (Action atualizar.yml). Não precisa de chave: só consultas públicas.
Artistas e discos já consultados não são consultados de novo (mesmo os que não foram achados).

  python3 scripts/dados_novos.py              # até 300 artistas e 300 discos por vez
  python3 scripts/dados_novos.py --max 50
"""
import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import casar_mb as mb  # noqa: E402
import artistas_lote  # noqa: E402
import genero  # noqa: E402

CAT = os.path.join(mb.RAIZ, "data", "catalogo")
ARTISTAS = os.path.join(CAT, "mb-artistas.json")
GENERO = os.path.join(CAT, "genero-acervo.json")
ALBUNS = os.path.join(CAT, "albuns-mb.json")


def ler(arq, chave, vazio):
    return json.load(open(arq, encoding="utf-8"))[chave] if os.path.exists(arq) else vazio


def gravar(arq, dados):
    dados = dict(dados, gerado=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    tmp = arq + ".tmp"
    json.dump(dados, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    os.replace(tmp, arq)


def um_artista(n):
    try:
        r = artistas_lote.busca_mb_rapida(n)
        if not r:
            for p in mb.partes(n)[:1]:
                if p != n:
                    r = artistas_lote.busca_mb_rapida(p, so_brasil=len(p.split()) == 1)
                    if r:
                        r["parcial"] = p
        if not r:
            qid = mb.wd_busca(n)
            if qid:
                r = {"wikidata": qid, "fonte": "wikidata-busca"}
    except mb.ErroConsulta:
        return "erro"
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=300, help="no máximo N artistas e N discos por vez (o resto fica para a próxima)")
    a = ap.parse_args()

    cat = json.load(open(os.path.join(mb.RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    discos = [dict(zip(cat["colunas"], l)) for l in cat["discos"]]
    nomes = sorted({mb.nfc(d["artista"]) for d in discos} - {"VA", ""})

    # 1) artistas
    artistas = ler(ARTISTAS, "artistas", {})
    novos = [n for n in nomes if n not in artistas][: a.max]
    print(f"artistas na planilha: {len(nomes)} · novos: {len(novos)}", flush=True)
    feitos = []
    for n in novos:
        r = um_artista(n)
        if r == "erro":
            print(f"  {n}: consulta falhou (tenta de novo na próxima vez)", flush=True)
            continue
        artistas[n] = r  # None = consultado e não achado
        feitos.append(n)
    if feitos:
        try:
            artistas_lote.completar_local(artistas, feitos)
        except mb.ErroConsulta:
            pass
        gravar(ARTISTAS, {"artistas": artistas})
        for n in feitos:
            v = artistas[n] or {}
            info = ", ".join(x for x in (v.get("tipo"), v.get("lugar"), v.get("uf")) if x) or ("achado" if v else "não achado")
            print(f"  {n}: {info}", flush=True)

    # 2) gênero dos artistas sem classificação
    generos = ler(GENERO, "artistas", {})
    sem = [n for n in nomes if n not in generos and n in artistas][: a.max]
    for n in sem:
        v = artistas.get(n)
        try:
            generos[n] = genero.classificar(n, v if v and not v.get("erro") else None)
        except mb.ErroConsulta:
            continue
        print(f"  gênero de {n}: {generos[n]['genero']}", flush=True)
    if sem:
        gravar(GENERO, {"artistas": generos})

    # 3) discos (álbum no MusicBrainz)
    salvo = json.load(open(ALBUNS, encoding="utf-8")) if os.path.exists(ALBUNS) else {"albuns": [], "artistas": {}}
    ja = {x["disco_id"] for x in salvo["albuns"] if not x.get("erro")}
    salvo["albuns"] = [x for x in salvo["albuns"] if not x.get("erro")]  # os que falharam entram de novo abaixo
    faltam = [d for d in discos if d["id"] not in ja][: a.max]
    print(f"discos na planilha: {len(discos)} · sem consulta no MusicBrainz: {len(faltam)}", flush=True)
    for d in faltam:
        nome = mb.nfc(d["artista"])
        try:
            alb, erro = mb.busca_album(d), None
            art = artistas.get(nome)
            if not alb and art and art.get("mbid"):
                alb = mb.album_na_discografia(d, art["mbid"])
        except mb.ErroConsulta:
            alb, erro = None, "consulta falhou"
        salvo["albuns"].append({"disco_id": d["id"], "artista": nome, "disco": mb.nfc(d["disco"]), "ano": d["ano"], "mb": alb, "erro": erro})
        print(f"  {nome} — {d['disco']}: " + ("achado" if alb else erro or "não achado"), flush=True)
    if faltam:
        gravar(ALBUNS, salvo)
    mb.salvar_cache(True)


if __name__ == "__main__":
    main()
