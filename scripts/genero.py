#!/usr/bin/env python3
"""Gênero dos artistas (para playlists como "só artistas mulheres").

Ordem das fontes, da mais confiável para a menos:
  1. MusicBrainz: tipo (pessoa/grupo) e gênero do artista — lido do cache local, sem consulta nova;
  2. Wikidata: "sexo ou gênero" (P21); para bandas, os integrantes (P527);
  3. Nome: palavras de grupo ("Os", "Banda", "Trio"…) e o primeiro nome pelo IBGE (Censo, "Nomes no Brasil"),
     só quando o nome é ≥ 90% de um sexo — marcado como estimativa.
Duplas e parcerias ("A & B") juntam os gêneros das partes: iguais → esse gênero; diferentes → "misto".

Uso:
  python3 scripts/genero.py                 # piloto (mb-piloto.json → genero-piloto.json)
  python3 scripts/genero.py --todos         # acervo (todos os artistas da planilha → genero-acervo.json)
"""
import argparse
import collections
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import casar_mb as mb  # noqa: E402  (cache SQLite, MusicBrainz/Wikidata, partes do nome)

RAIZ = mb.RAIZ
IBGE = "https://servicodados.ibge.gov.br/api/v2/censos/nomes/"
FEMININO_WD = {"Q6581072", "Q1052281"}  # mulher, mulher trans
MASCULINO_WD = {"Q6581097", "Q2449503"}  # homem, homem trans
GRUPO_MB = {"Group", "Orchestra", "Choir"}
PALAVRAS_GRUPO = {"os", "as", "banda", "grupo", "trio", "quarteto", "quinteto", "sexteto", "conjunto", "orquestra",
                  "coral", "coro", "duo", "dupla", "bloco", "regional", "the", "los", "las", "turma", "tribo", "familia",
                  "irmaos", "irmas", "big", "combo", "band", "brothers", "sisters", "cia", "companhia"}
TITULOS_F = {"dona", "madame", "irma", "tia", "vovo", "mae", "rainha", "princesa", "sinha", "mana"}
TITULOS_M = {"seu", "mestre", "padre", "frei", "dom", "irmao", "tio", "pai", "rei", "principe", "sinho", "doutor"}
IGNORAR = {"mc", "dj", "sr", "sra", "dr", "dra", "prof", "maestro", "cantor", "cantora", "pastor", "pastora", "o", "a", "de", "do", "da"}


def ascii_min(s):
    return unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()


def ibge(nome):
    """(frequência feminina, frequência masculina) do primeiro nome no Censo."""
    tot = []
    for sexo in ("F", "M"):
        j = mb.get(IBGE + urllib.parse.quote(nome) + "?" + urllib.parse.urlencode({"sexo": sexo})) or []
        tot.append(sum(r.get("frequencia", 0) for x in j for r in x.get("res", [])))
    return tuple(tot)


def pelo_nome(nome):
    palavras = [p for p in re.split(r"[^a-z0-9]+", ascii_min(nome)) if p]
    if not palavras:
        return None
    if palavras[0] in PALAVRAS_GRUPO or re.search(r"\b(e|&) (sua|seu|seus|suas|os|as) ", ascii_min(nome)) \
            or any(p in ("orquestra", "conjunto", "regional", "banda", "trio", "quarteto", "coral") for p in palavras):
        return {"genero": "grupo", "fonte": "nome"}  # "Fulano e Sua Orquestra", "Banda X", "Trio Y"
    for p in palavras[:2]:
        if p in TITULOS_F:
            return {"genero": "feminino", "fonte": "nome (título)"}
        if p in TITULOS_M:
            return {"genero": "masculino", "fonte": "nome (título)"}
    primeiro = next((p for p in palavras if p not in IGNORAR and not p.isdigit() and len(p) > 1), None)
    if not primeiro:
        return None
    f, m = ibge(primeiro)
    if f + m < 30:  # apelido com aumentativo/diminutivo: Thiagão → thiago, Joãozinho → joao, Rosinha → rosa
        for suf, troca in (("zinho", ""), ("zinha", ""), ("inho", "o"), ("inha", "a"), ("ao", "o"), ("ona", "a")):
            if primeiro.endswith(suf) and len(primeiro) > len(suf) + 2:
                f2, m2 = ibge(primeiro[: -len(suf)] + troca)
                if f2 + m2 >= 30:
                    f, m = f2, m2
                    break
    if f + m >= 30:
        if f / (f + m) >= 0.9:
            return {"genero": "feminino", "fonte": "nome (IBGE)", "estimativa": True}
        if m / (f + m) >= 0.9:
            return {"genero": "masculino", "fonte": "nome (IBGE)", "estimativa": True}
    return None


def integrantes(qid):
    """Gêneros dos integrantes de uma banda no Wikidata."""
    e = mb.entidades([qid])[0]
    membros = mb._valores(e, "P527")[:20]
    if not membros:
        return set()
    out = set()
    for m in mb.entidades(membros):
        g = set(mb._valores(m, "P21"))
        if g & FEMININO_WD:
            out.add("feminino")
        elif g & MASCULINO_WD:
            out.add("masculino")
    return out


def de_grupo(qid):
    r = {"genero": "grupo"}
    gs = integrantes(qid) if qid else set()
    if gs == {"feminino"}:
        r["genero"] = "grupo_feminino"
    if "feminino" in gs:
        r["mulheres"] = True
    return r


def individual(nome, v):
    v = v or {}
    if v.get("mbid") or v.get("genero_mb") or v.get("tipo"):
        # o que já veio da busca do MusicBrainz; senão, só o cache (nenhuma consulta nova ao MusicBrainz)
        a = (mb.get_cache(mb.MB + f"artist/{v['mbid']}?" + urllib.parse.urlencode({"inc": "url-rels", "fmt": "json"})) if v.get("mbid") else None) or {}
        tipo, gen = a.get("type") or (v.get("tipo") if v.get("fonte") != "wikidata-lote" else None), a.get("gender") or v.get("genero_mb")
        if tipo in GRUPO_MB:
            return dict(de_grupo(v.get("wikidata")), fonte="musicbrainz")
        if tipo == "Person" and gen in ("Female", "Male"):
            return {"genero": "feminino" if gen == "Female" else "masculino", "fonte": "musicbrainz"}
    if v.get("wikidata"):
        e = mb.entidades([v["wikidata"]])[0]
        p31, p21 = set(mb._valores(e, "P31")), set(mb._valores(e, "P21"))
        if p21 & FEMININO_WD:
            return {"genero": "feminino", "fonte": "wikidata"}
        if p21 & MASCULINO_WD:
            return {"genero": "masculino", "fonte": "wikidata"}
        if p31 & mb.BANDAS:
            return dict(de_grupo(v["wikidata"]), fonte="wikidata")
    return pelo_nome(nome) or {"genero": "desconhecido"}


def classificar(nome, v):
    v = v or {}
    if re.search(r"\b(e|&) (sua|seu|seus|suas) ", ascii_min(nome)):  # "Fulano e Sua Orquestra": é um grupo, não uma dupla
        return individual(nome, v) if v.get("mbid") and not v.get("parcial") else {"genero": "grupo", "fonte": "nome"}
    partes = mb.partes(nome)
    if len(partes) < 2 or (v.get("mbid") and not v.get("parcial")):
        return individual(nome, v)
    # dupla/parceria: cada parte por si (a parte que casou no MusicBrainz usa esses dados)
    gs = [individual(p, v if v.get("parcial") == p else None) for p in partes[:4]]
    tipos = {g["genero"] for g in gs}
    if "desconhecido" in tipos:
        return {"genero": "desconhecido", "partes": [g["genero"] for g in gs]}
    if tipos <= {"feminino", "grupo_feminino"}:
        gen = "feminino"
    elif tipos == {"masculino"}:
        gen = "masculino"
    else:
        gen = "misto"
    r = {"genero": gen, "fonte": "partes", "partes": [g["genero"] for g in gs]}
    if any(g.get("estimativa") for g in gs):
        r["estimativa"] = True
    if any(g["genero"] in ("feminino", "grupo_feminino") or g.get("mulheres") for g in gs):
        r["mulheres"] = True
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--todos", action="store_true")
    a = ap.parse_args()
    cat = os.path.join(RAIZ, "data", "catalogo")
    # acervo: junta todos os arquivos de artistas (mb-acervo, mb-artistas…); piloto: só o do piloto
    arqs = sorted(f for f in os.listdir(cat) if f.startswith("mb-") and f.endswith(".json")) if a.todos else ["mb-piloto.json"]
    dados_mb, todos_nomes = {}, set()
    for f in arqs:
        if os.path.exists(os.path.join(cat, f)):
            for n, v in json.load(open(os.path.join(cat, f), encoding="utf-8")).get("artistas", {}).items():
                todos_nomes.add(mb.nfc(n))
                if v and not v.get("erro"):
                    dados_mb[mb.nfc(n)] = v
    if a.todos:
        planilha = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
        i = planilha["colunas"].index("artista")
        nomes = sorted({mb.nfc(l[i]) for l in planilha["discos"]} - {"VA"})
    else:
        nomes = sorted(todos_nomes)
    inicio, out = time.time(), {}
    for k, nome in enumerate(nomes, 1):
        v = dados_mb.get(nome)
        if v and v.get("erro"):
            v = None
        try:
            out[nome] = classificar(nome, v)
        except mb.ErroConsulta:
            out[nome] = {"genero": "desconhecido", "erro": "consulta falhou"}
        if k % 500 == 0 or k == len(nomes):
            print(f"{k}/{len(nomes)} artistas · {int(time.time() - inicio)}s", flush=True)
    saida = os.path.join(cat, "genero-acervo.json" if a.todos else "genero-piloto.json")
    json.dump({"gerado": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "artistas": out},
              open(saida, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    cont = collections.Counter(x["genero"] for x in out.values())
    fontes = collections.Counter(x.get("fonte", "—") for x in out.values())
    print("gêneros:", dict(cont.most_common()))
    print("fontes:", dict(fontes.most_common()))
    print("com mulheres (inclui grupos e parcerias):", sum(1 for x in out.values() if x["genero"] in ("feminino", "grupo_feminino") or x.get("mulheres")))
    print("estimados pelo nome:", sum(1 for x in out.values() if x.get("estimativa")))
    print("salvo em", os.path.relpath(saida, RAIZ))


if __name__ == "__main__":
    main()
