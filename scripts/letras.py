#!/usr/bin/env python3
"""Letras das músicas pelo LRCLIB (lrclib.net) — piloto de cobertura.

As letras têm direito autoral: ficam SÓ no cache local (~/.cache/music-br/letras), nunca no repositório.
Chave opcional do LRCLIB em ~/.config/music-br/lrclib-chave (aumenta o limite de consultas).

  python3 scripts/letras.py                  # piloto: 500 faixas sorteadas
  python3 scripts/letras.py --n 2000         # piloto maior
  python3 scripts/letras.py --embutidas      # também confere se o MP3 já traz a letra (tag USLT)
"""
import argparse
import collections
import json
import os
import random
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import playlist  # noqa: E402

RAIZ = playlist.RAIZ
CACHE = os.path.expanduser("~/.cache/music-br/letras")
CHAVE = os.path.expanduser("~/.config/music-br/lrclib-chave")
API = "https://lrclib.net/api/"
UA = "MusicBR/1.0"


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\(.*?\)|\[.*?\]", " ", s)  # (ao vivo), [remaster]…
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def cabecalhos():
    h = {"User-Agent": UA, "Accept": "application/json"}
    if os.path.exists(CHAVE):
        k = open(CHAVE).read().strip()
        if re.match(r"https?://", k):
            print("Aviso: o arquivo da chave do LRCLIB tem um endereço de site, não a chave. Seguindo sem chave.", flush=True)
        elif k:
            h["Lrclib-Api-Key"] = k
    return h


_H = None


def consulta(caminho, params):
    global _H
    _H = _H or cabecalhos()
    url = API + caminho + "?" + urllib.parse.urlencode(params)
    for t in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=_H), timeout=20) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 401:
                raise SystemExit("O LRCLIB recusou a chave (401). Confira o arquivo ~/.config/music-br/lrclib-chave.")
            if e.code == 429 or e.code >= 500:
                time.sleep(float(e.headers.get("Retry-After") or 2 * (t + 1)))
                continue
            raise
        except Exception:
            time.sleep(2 * (t + 1))
    return None


def parecido(a, b):
    a, b = norm(a), norm(b)
    return bool(a and b) and (a == b or a in b or b in a)


def buscar(f):
    """1) /api/get com artista + título + álbum + duração (casamento exato, ±2 s); 2) /api/search como reserva."""
    p = {"artist_name": f["artista"], "track_name": f["titulo"]}
    if f.get("album"):
        p["album_name"] = f["album"]
    if f.get("dur"):
        p["duration"] = f["dur"]
    r = consulta("get", p)
    if r:
        return r, "get"
    cands = consulta("search", {"track_name": f["titulo"], "artist_name": f["artista"]}) or []
    bons = [c for c in cands if parecido(c.get("trackName"), f["titulo"]) and parecido(c.get("artistName"), f["artista"])
            and (not f.get("dur") or not c.get("duration") or abs(c["duration"] - f["dur"]) <= 8)]
    bons.sort(key=lambda c: (not c.get("plainLyrics"), abs((c.get("duration") or 0) - (f.get("dur") or 0))))
    return (bons[0], "search") if bons else (None, None)


def letra_embutida(drive, arq_id):
    """O MP3 traz a letra na tag (USLT)? Lê só a tag ID3v2 (até 2 MB, por causa das capas embutidas)."""
    try:
        b = drive.trecho(arq_id, 0, 65535)
        if b[:3] != b"ID3":
            return False
        tam = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9])
        if tam > len(b):
            b = drive.trecho(arq_id, 0, min(tam, 2 * 1024 * 1024) - 1)
        return b"USLT" in b[:tam]  # ID3 v2.3/2.4
    except Exception:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=500)
    ap.add_argument("--semente", type=int, default=2026)
    ap.add_argument("--embutidas", action="store_true")
    a = ap.parse_args()
    os.makedirs(CACHE, exist_ok=True)

    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    nome_disco = {l[0]: dict(zip(cat["colunas"], l)).get("disco") for l in cat["discos"]}
    faixas = playlist.acervo()
    random.Random(a.semente).shuffle(faixas)
    amostra = faixas[: a.n]
    for f in amostra:
        f["album"] = nome_disco.get(f["disco"])

    saida = os.path.join(CACHE, "piloto.jsonl")
    feitos = {}
    if os.path.exists(saida):
        for l in open(saida, encoding="utf-8"):
            x = json.loads(l)
            feitos[x["arq"]] = x
    drive = None
    if a.embutidas:
        from drive_sa import Drive
        drive = Drive()

    inicio = time.time()
    with open(saida, "a", encoding="utf-8") as out:
        for k, f in enumerate(amostra, 1):
            if f["arq"] in feitos and (not a.embutidas or "embutida" in feitos[f["arq"]]):
                continue
            x = feitos.get(f["arq"]) or {}
            if not x:
                r, via = buscar(f)
                x = {"arq": f["arq"], "artista": f["artista"], "titulo": f["titulo"], "album": f["album"], "ano": f["ano"],
                     "estilo": f["estilo"], "dur": f["dur"], "via": via}
                if r:
                    x.update({"lrclib_id": r.get("id"), "lrclib_artista": r.get("artistName"), "lrclib_titulo": r.get("trackName"),
                              "instrumental": bool(r.get("instrumental")), "sincronizada": bool(r.get("syncedLyrics")),
                              "letra": r.get("plainLyrics")})
            if drive:
                x["embutida"] = letra_embutida(drive, f["arq"])
            feitos[f["arq"]] = x
            out.write(json.dumps(x, ensure_ascii=False) + "\n")
            out.flush()
            if k % 50 == 0:
                print(f"  {k}/{len(amostra)} · {int(time.time() - inicio)}s", flush=True)

    res = [feitos[f["arq"]] for f in amostra if f["arq"] in feitos]
    com = [x for x in res if x.get("letra")]
    print(f"\nfaixas: {len(res)} · com letra: {len(com)} ({100 * len(com) / max(1, len(res)):.0f}%) · "
          f"instrumentais: {sum(1 for x in res if x.get('instrumental'))} · sincronizadas: {sum(1 for x in com if x.get('sincronizada'))} · "
          f"via get/search: {sum(1 for x in com if x['via'] == 'get')}/{sum(1 for x in com if x['via'] == 'search')}")
    if a.embutidas:
        print(f"MP3 com letra embutida: {sum(1 for x in res if x.get('embutida'))} de {len(res)}")
    for chave, rot in (("estilo", "por estilo"), ("decada", "por década")):
        grupos = collections.defaultdict(lambda: [0, 0])
        for x in res:
            g = x.get("estilo") if chave == "estilo" else (f"{str(x['ano'])[:3]}0" if x.get("ano") else "?")
            grupos[g][0] += 1
            grupos[g][1] += bool(x.get("letra"))
        print(rot + ":", ", ".join(f"{g} {c}/{n}" for g, (n, c) in sorted(grupos.items(), key=lambda t: -t[1][0])[:12]))


if __name__ == "__main__":
    main()
