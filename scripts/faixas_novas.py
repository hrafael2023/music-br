#!/usr/bin/env python3
"""Músicas dos discos que entraram na planilha depois do inventário: lê as pastas deles no Drive,
junta em data/catalogo/faixas-acervo.json.gz e refaz o índice da busca (data/musicas.json).

Roda no fim do "Buscar novas inserções" (Action atualizar.yml), com a chave da conta de serviço no segredo
GOOGLE_CONTA_SERVICO; também roda no Mac. Sem a chave, só avisa e sai sem erro.

  python3 scripts/faixas_novas.py              # até 300 discos novos por vez
  python3 scripts/faixas_novas.py --max 50
"""
import argparse
import gzip
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ACERVO = os.path.join(RAIZ, "data", "catalogo", "faixas-acervo.json.gz")


def compacto(x):
    """Só o que o site e o gerador de playlists usam (mesmo formato do acervo compactado)."""
    fx = []
    for f in x.get("faixas") or []:
        g = {"id": f.get("id"), "titulo": f.get("titulo") or f.get("arquivo"), "duracao": f.get("duracao")}
        if f.get("faixa"):
            g["faixa"] = f["faixa"]
        if f.get("artista") and f["artista"] != x.get("artista"):
            g["artista"] = f["artista"]
        if f.get("erro"):
            g["erro"] = f["erro"]
        fx.append(g)
    return {"disco_id": x["disco_id"], "status": x.get("status"), "faixas": fx}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=300, help="no máximo N discos por vez (o resto fica para a próxima)")
    ap.add_argument("--paralelo", type=int, default=3)
    a = ap.parse_args()

    from drive_sa import CHAVE
    if not os.path.exists(CHAVE):
        print("Sem a chave da conta de serviço do Drive: as músicas dos discos novos ficam para depois.")
        return
    from drive_sa import Drive
    import inventario

    acervo = json.load(gzip.open(ACERVO, "rt", encoding="utf-8")) if os.path.exists(ACERVO) else {"discos": []}
    feitos = {x["disco_id"]: x for x in acervo["discos"]}
    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    discos = [dict(zip(cat["colunas"], l)) for l in cat["discos"]]
    novos = [d for d in discos if d["id"] not in feitos]
    print(f"discos na planilha: {len(discos)} · sem músicas no inventário: {len(novos)}" +
          (f" · desta vez: {a.max}" if len(novos) > a.max else ""), flush=True)
    if not novos:
        return
    novos = novos[: a.max]

    drive = Drive()
    loc = inventario.Localizador(drive)
    trava, res = threading.Lock(), []

    def um(d):
        try:
            r = inventario.processar(drive, loc, d)
        except Exception as e:
            r = {"disco_id": d["id"], "status": "erro: " + str(e)[:200], "faixas": []}
        with trava:
            res.append(r)
            print(f"  {d['artista']} — {d['disco']}: {len(r.get('faixas') or [])} músicas" + ("" if r.get("faixas") else f" ({r.get('status')})"), flush=True)

    with ThreadPoolExecutor(a.paralelo) as ex:
        list(ex.map(um, novos))

    # discos com erro de leitura não entram: tentam de novo na próxima vez
    ok = [compacto(r) for r in res if not str(r.get("status", "")).startswith("erro")]
    acervo["discos"].extend(ok)
    acervo["gerado"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    with gzip.open(ACERVO, "wt", encoding="utf-8", compresslevel=9) as g:
        json.dump(acervo, g, ensure_ascii=False, separators=(",", ":"))
    print(f"inventário: +{len(ok)} discos ({sum(len(x['faixas']) for x in ok)} músicas)", flush=True)

    import indice_musicas
    indice_musicas.main()


if __name__ == "__main__":
    main()
