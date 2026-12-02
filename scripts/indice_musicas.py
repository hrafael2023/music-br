#!/usr/bin/env python3
"""Índice de músicas para a busca do site: data/musicas.json (gerado do inventário das faixas do Drive).

Formato compacto (carregado só quando alguém busca um texto):
  {"gerado": "...", "discos": [id_do_disco, ...],
   "m": "titulo\\tíndice_do_disco\\tfim_do_id\\tartista_da_faixa\\n..."}
fim_do_id = 3 últimos caracteres do arquivo no Drive: ao clicar, o site lista a pasta do disco e acha a faixa por eles.
artista_da_faixa só vem preenchido em coletâneas (VA).

  python3 scripts/indice_musicas.py
"""
import gzip
import json
import os
import time
import unicodedata

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def limpo(s):
    return unicodedata.normalize("NFC", str(s or "")).replace("\t", " ").replace("\n", " ").strip()


def main():
    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    col = cat["colunas"]
    discos = {l[0]: dict(zip(col, l)) for l in cat["discos"]}
    inv = json.load(gzip.open(os.path.join(RAIZ, "data", "catalogo", "faixas-acervo.json.gz"), "rt", encoding="utf-8"))["discos"]
    ids, pos, linhas = [], {}, []
    for x in inv:
        d = discos.get(x["disco_id"])
        if not d:
            continue  # saiu da planilha
        for f in x.get("faixas") or []:
            if f.get("erro") or not f.get("id") or not f.get("titulo"):
                continue
            if x["disco_id"] not in pos:
                pos[x["disco_id"]] = len(ids)
                ids.append(x["disco_id"])
            art = limpo(f.get("artista")) if d.get("artista") == "VA" else ""
            linhas.append("\t".join([limpo(f["titulo"]), str(pos[x["disco_id"]]), f["id"][-3:], art]).rstrip("\t"))
    saida = os.path.join(RAIZ, "data", "musicas.json")
    json.dump({"gerado": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "discos": ids, "m": "\n".join(linhas)},
              open(saida, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    bruto = os.path.getsize(saida)
    comp = len(gzip.compress(open(saida, "rb").read(), 9))
    print(f"{len(linhas)} músicas de {len(ids)} discos · {bruto / 1e6:.1f} MB ({comp / 1e6:.1f} MB comprimido) · {os.path.relpath(saida, RAIZ)}")


if __name__ == "__main__":
    main()
