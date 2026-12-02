#!/usr/bin/env python3
"""Fase 2 (piloto): casa discos e artistas da planilha com MusicBrainz e Wikidata.

Para cada disco da amostra:
  - procura o release-group (álbum) no MusicBrainz por título + artista;
  - procura o artista no MusicBrainz (preferindo Brasil) e lê área, datas e link do Wikidata;
  - no Wikidata, pega local de nascimento (pessoa) ou de formação (banda) e o estado (UF).

Uso: python3 scripts/casar_mb.py --amostra 500
Saída: data/catalogo/mb-piloto.json
"""
import argparse
import difflib
import json
import os
import random
import sqlite3
import re
import time
import unicodedata
import urllib.parse
import urllib.error
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MB = "https://musicbrainz.org/ws/2/"
UA = "MusicBR-catalogo/0.1 (enriquecimento de acervo pessoal)"
_ultimo = [0.0]
CACHE_DIR = os.path.expanduser("~/.cache/music-br")
CACHE_DB = os.path.join(CACHE_DIR, "consultas.sqlite")
_db = {"c": None}


def _cache_db():
    """Respostas já consultadas (MusicBrainz/Wikidata), para rodar de novo sem repetir consultas."""
    if _db["c"] is None:
        os.makedirs(CACHE_DIR, exist_ok=True)
        c = sqlite3.connect(CACHE_DB)
        c.execute("CREATE TABLE IF NOT EXISTS r (url TEXT PRIMARY KEY, json TEXT)")
        antigo = os.path.join(CACHE_DIR, "consultas.json")
        if os.path.exists(antigo) and not c.execute("SELECT 1 FROM r LIMIT 1").fetchone():
            d = json.load(open(antigo, encoding="utf-8"))
            c.executemany("INSERT OR REPLACE INTO r VALUES (?, ?)", ((u, json.dumps(v)) for u, v in d.items()))
            c.commit()
            print("cache antigo importado:", len(d), "consultas", flush=True)
        _db["c"] = c
    return _db["c"]


def salvar_cache(forcar=False):  # cada resposta já é gravada na hora; mantido por compatibilidade
    if _db["c"] is not None:
        _db["c"].commit()


def nfc(s):
    return unicodedata.normalize("NFC", str(s or "")).strip()


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", s)  # tira [EP], (Remaster) etc.
    s = re.sub(r"\bvolume\b", "vol", s).replace("&", " e ")
    return re.sub(r"[^a-z0-9]+", "", s)


def parecido(a, b, minimo=0.9):
    a, b = norm(a), norm(b)
    return bool(a) and (a == b or difflib.SequenceMatcher(None, a, b).ratio() >= minimo)


SEP = re.compile(r"\s*(?:,|&|\+|/|\be\b|\bx\b|\bfeat\.?|\bft\.?|\bcom\b|\bpart\.?|\bvs\.?)\s*", re.I)


def partes(nome):
    """'Tião Carreiro & Pardinho' -> ['Tião Carreiro', 'Pardinho'] (duplas, parcerias, participações)."""
    ps = [x for x in SEP.split(nome) if x and len(x) > 1]
    return ps if len(ps) > 1 else []


FALHAS = {"n": 0}


class ErroConsulta(Exception):
    pass


def get(url, espera=1.25):
    """GET JSON respeitando ~1 req/s no MusicBrainz. Erro de rede/limite vira ErroConsulta (não "não achado")."""
    c = _cache_db()
    linha = c.execute("SELECT json FROM r WHERE url = ?", (url,)).fetchone()
    if linha:
        return json.loads(linha[0])
    r = _get(url, espera)
    c.execute("INSERT OR REPLACE INTO r VALUES (?, ?)", (url, json.dumps(r)))
    c.commit()
    return r


# "servidor ocupado" (503) do MusicBrainz é um limite geral, dividido com outros usuários: um pedido repetido
# pouco depois costuma passar. Esperas curtas, crescendo só se as recusas continuarem (antes: 5 s, 10 s, 15 s…).
ESPERAS_OCUPADO = [2, 2, 3, 3, 4, 6, 8, 10, 15, 20]
STATS = {"ocupado": 0, "erro_rede": 0, "pedidos": 0}


def get_cache(url):
    """Só o que já está no cache (nenhuma consulta nova)."""
    linha = _cache_db().execute("SELECT json FROM r WHERE url = ?", (url,)).fetchone()
    return json.loads(linha[0]) if linha else None


def _get(url, espera):
    for t in range(len(ESPERAS_OCUPADO)):
        if "musicbrainz.org" in url:
            falta = espera - (time.time() - _ultimo[0])
            if falta > 0:
                time.sleep(falta)
        STATS["pedidos"] += 1
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=20) as r:
                _ultimo[0] = time.time()
                return json.load(r)
        except urllib.error.HTTPError as e:
            _ultimo[0] = time.time()
            if e.code == 429 or e.code >= 500:  # ocupado, fora do ar, tempo esgotado (522 do Cloudflare)…
                STATS["ocupado"] += 1
                time.sleep(ESPERAS_OCUPADO[t])
                continue
            if e.code == 404:
                return None
            raise
        except Exception:
            _ultimo[0] = time.time()
            STATS["erro_rede"] += 1
            time.sleep(ESPERAS_OCUPADO[t] + 1)
    FALHAS["n"] += 1
    raise ErroConsulta(url)


def q(s):
    return '"' + str(s).replace('"', " ").replace("\\", " ") + '"'


def _album(rg, d):
    ano_mb = (rg.get("first-release-date") or "")[:4]
    return {"mbid": rg["id"], "titulo": rg.get("title"), "primeiro_lancamento": rg.get("first-release-date"),
            "tipo": rg.get("primary-type"), "ano_confere": bool(d["ano"]) and ano_mb == str(d["ano"]),
            "artista_mbid": (rg.get("artist-credit") or [{}])[0].get("artist", {}).get("id")}


def titulo_limpo(disco):
    return re.sub(r"\s*\[[^\]]*\]\s*", " ", nfc(disco)).strip()


def busca_album(d):
    titulo, artista = titulo_limpo(d["disco"]), nfc(d["artista"])
    query = f"releasegroup:{q(titulo)}" + (f" AND artist:{q(artista)}" if artista != "VA" else "")
    j = get(MB + "release-group/?" + urllib.parse.urlencode({"query": query, "fmt": "json", "limit": 5}))
    nomes = [artista] + partes(artista)
    for rg in (j or {}).get("release-groups", []):
        if rg.get("score", 0) < 80 or not parecido(rg.get("title"), titulo):
            continue
        creditos = norm(" ".join(c.get("name", "") + " " + c.get("artist", {}).get("name", "") for c in rg.get("artist-credit", [])))
        if artista != "VA" and not any(norm(n) and norm(n) in creditos for n in nomes):
            continue
        return _album(rg, d)
    return None


_disco = {}


def discografia(mbid):
    """Todos os release-groups de um artista (até 300), para casar títulos que a busca não achou."""
    if mbid not in _disco:
        rgs, off = [], 0
        while off < 300:
            j = get(MB + "release-group?" + urllib.parse.urlencode({"artist": mbid, "fmt": "json", "limit": 100, "offset": off}))
            lote = (j or {}).get("release-groups", [])
            rgs += lote
            off += 100
            if len(lote) < 100 or off >= (j or {}).get("release-group-count", 0):
                break
        _disco[mbid] = rgs
    return _disco[mbid]


def album_na_discografia(d, mbid):
    titulo = titulo_limpo(d["disco"])
    melhor, nota = None, 0.0
    for rg in discografia(mbid):
        a, b = norm(rg.get("title")), norm(titulo)
        r = 1.0 if a == b else difflib.SequenceMatcher(None, a, b).ratio()
        if r > nota:
            melhor, nota = rg, r
    if melhor and nota >= 0.9:
        x = _album(melhor, d)
        x["artista_mbid"], x["via"] = mbid, "discografia"
        return x
    return None


def _procura_artista(nome, so_brasil=False):
    j = get(MB + "artist/?" + urllib.parse.urlencode({"query": f"artist:{q(nome)}", "fmt": "json", "limit": 5}))
    paises = ("BR",) if so_brasil else (None, "BR")
    candidatos = [a for a in (j or {}).get("artists", []) if a.get("score", 0) >= 80 and a.get("country") in paises and
                  (norm(a.get("name")) == norm(nome) or any(norm(x.get("name")) == norm(nome) for x in a.get("aliases", [])))]
    candidatos.sort(key=lambda a: (a.get("country") != "BR", (a.get("area") or {}).get("name") != "Brazil", -a.get("score", 0)))
    return candidatos[0]["id"] if candidatos else None


def busca_artista(nome, mbid=None):
    nome, parcial = nfc(nome), None
    if not mbid:
        mbid = _procura_artista(nome)
        if not mbid:  # dupla ou parceria: tenta o primeiro nome
            for p in partes(nome)[:1]:
                mbid = _procura_artista(p, so_brasil=len(p.split()) == 1)
                parcial = p if mbid else None
        if not mbid:
            return None
    a = get(MB + f"artist/{mbid}?" + urllib.parse.urlencode({"inc": "url-rels", "fmt": "json"}))
    if not a:
        return None
    wd = next((r["url"]["resource"].rsplit("/", 1)[-1] for r in a.get("relations", [])
               if r.get("type") == "wikidata" and r.get("url")), None)
    r = {"mbid": mbid, "nome": a.get("name"), "tipo": a.get("type"), "pais": a.get("country"),
         "area": (a.get("area") or {}).get("name"), "area_inicio": (a.get("begin-area") or {}).get("name"),
         "inicio": (a.get("life-span") or {}).get("begin"), "fim": (a.get("life-span") or {}).get("end"), "wikidata": wd,
         "fonte": "musicbrainz"}
    if parcial:
        r["parcial"] = parcial
    return r


WD_API = "https://www.wikidata.org/w/api.php?"
UF_CLASSES = {"Q485258", "Q20617590"}  # unidade federativa / estado do Brasil (o Wikidata usa as duas)
_ent = {}


def entidades(ids):
    """Busca entidades do Wikidata (claims + rótulo pt/en), 50 por chamada, guardando em memória."""
    falta = [x for x in dict.fromkeys(ids) if x and x not in _ent]
    for i in range(0, len(falta), 50):
        j = get(WD_API + urllib.parse.urlencode({"action": "wbgetentities", "ids": "|".join(falta[i:i + 50]),
                                                  "props": "claims|labels", "languages": "pt|en", "format": "json"}))
        for qid, e in ((j or {}).get("entities") or {}).items():
            _ent[qid] = e
    return [_ent.get(x) for x in ids]


def _valores(e, prop):
    out = []
    for c in ((e or {}).get("claims") or {}).get(prop, []):
        v = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if isinstance(v, dict) and v.get("id"):
            out.append(v["id"])
        elif isinstance(v, dict) and v.get("time"):
            out.append(v["time"])
    return out


def _rotulo(e):
    l = (e or {}).get("labels") or {}
    return (l.get("pt") or l.get("en") or {}).get("value")


def eh_estado(e):
    """Estado brasileiro: pela classe no Wikidata ou, como reserva, lugar do Brasil com nome de estado."""
    if UF_CLASSES & set(_valores(e, "P31")):
        return True
    return BRASIL in _valores(e, "P17") and norm(_rotulo(e)) in {norm(x) for x in ESTADOS} and not {"Q515", "Q3184121"} & set(_valores(e, "P31"))


def subir_uf(lugares):
    """{lugar_qid: uf_qid}: sobe "localizado em" (P131) até um estado, no máximo 6 níveis, um nível por rodada."""
    lugares = [x for x in dict.fromkeys(lugares) if x]
    entidades(lugares)
    atual, uf = {l: [l] for l in lugares}, {}
    for _ in range(6):
        proximos = {}
        for l, nivel in atual.items():
            for x in nivel:
                if eh_estado(_ent.get(x)):
                    uf[l] = x
                    break
            else:
                proximos[l] = [p for x in nivel for p in _valores(_ent.get(x), "P131")]
        atual = {l: v for l, v in proximos.items() if v and l not in uf}
        if not atual:
            break
        entidades([x for v in atual.values() for x in v])
    return uf


BRASIL = "Q155"
BANDAS = {"Q215380", "Q2088357", "Q5741069", "Q9212979", "Q56816954", "Q105543609", "Q641066", "Q1415313"}
OFICIOS = {"Q177220", "Q639669", "Q36834", "Q753110", "Q488205", "Q855091", "Q386854", "Q2252262", "Q130857",
           "Q158852", "Q1259917", "Q584301", "Q806349", "Q486748", "Q1075651", "Q12800682", "Q2643890", "Q1198887"}
MUSICAL = re.compile(r"cant|m[uú]sic|banda|compos|grupo|rapper|sambista|viol|guitarr|dupla|duo\b|singer|band\b|percuss|pian|instrument|dj\b|mc\b|forr|sertanej", re.I)


def wd_busca(nome):
    """Procura o artista direto no Wikidata (para quem não está no MusicBrainz): só aceita brasileiro e ligado à música."""
    j = get(WD_API + urllib.parse.urlencode({"action": "wbsearchentities", "search": nfc(nome), "language": "pt",
                                              "uselang": "pt", "type": "item", "limit": 7, "format": "json"}))
    res = [r for r in (j or {}).get("search", [])
           if norm((r.get("match") or {}).get("text")) == norm(nome) or norm(r.get("label")) == norm(nome)]
    entidades([r["id"] for r in res])
    for r in res:
        e = _ent.get(r["id"])
        desc = r.get("description") or ""
        brasileiro = BRASIL in _valores(e, "P27") + _valores(e, "P495") + _valores(e, "P17") or "brasileir" in desc.lower()
        musical = bool(BANDAS & set(_valores(e, "P31"))) or bool(OFICIOS & set(_valores(e, "P106"))) or bool(MUSICAL.search(desc))
        if len(nfc(nome).split()) == 1:  # nome de uma palavra: muita gente com o mesmo nome
            brasileiro = BRASIL in _valores(e, "P27") + _valores(e, "P495")
            musical = bool(BANDAS & set(_valores(e, "P31"))) or bool(OFICIOS & set(_valores(e, "P106")))
        if brasileiro and musical:
            return r["id"]
    return None


ESTADOS = ["Acre", "Alagoas", "Amapá", "Amazonas", "Bahia", "Ceará", "Distrito Federal", "Espírito Santo", "Goiás",
           "Maranhão", "Mato Grosso", "Mato Grosso do Sul", "Minas Gerais", "Pará", "Paraíba", "Paraná", "Pernambuco",
           "Piauí", "Rio de Janeiro", "Rio Grande do Norte", "Rio Grande do Sul", "Rondônia", "Roraima", "Santa Catarina",
           "São Paulo", "Sergipe", "Tocantins"]
_uf_nome = {}


def uf_de_lugar(nome):
    """UF a partir do nome de um lugar (área do MusicBrainz, ex.: 'Rio de Janeiro', 'Taubaté'). Só lugares do Brasil."""
    if not nome or norm(nome) in ("brazil", "brasil"):
        return None
    if nome not in _uf_nome:
        uf = None
        # cidade/estado com o mesmo nome (Rio de Janeiro, São Paulo) ou outro lugar: procura no Wikidata, só no Brasil
        j = get(WD_API + urllib.parse.urlencode({"action": "wbsearchentities", "search": nome, "language": "pt",
                                                  "uselang": "pt", "type": "item", "limit": 5, "format": "json"}))
        ids = [r["id"] for r in (j or {}).get("search", [])]
        entidades(ids)
        no_br = [x for x in ids if BRASIL in _valores(_ent.get(x), "P17")]
        if no_br:
            u = subir_uf(no_br[:1]).get(no_br[0])
            uf = _rotulo(_ent.get(u)) if u else None
        if not uf:
            uf = next((e for e in ESTADOS if norm(e) == norm(nome)), None)
        _uf_nome[nome] = uf
    return _uf_nome[nome]


def wikidata(qids):
    """Local de nascimento (P19) ou de formação (P740), data de nascimento (P569) e a UF (subindo por P131)."""
    out = {}
    itens = dict(zip(qids, entidades(qids)))
    lugares = {q: (_valores(e, "P19") or _valores(e, "P740") or [None])[0] for q, e in itens.items()}
    uf_lugar = subir_uf(lugares.values())
    uf = {q: uf_lugar[l] for q, l in lugares.items() if l in uf_lugar}
    for q, e in itens.items():
        r = {}
        if lugares.get(q):
            r["lugar"] = _rotulo(_ent.get(lugares[q]))
        if q in uf:
            r["uf"] = _rotulo(_ent.get(uf[q]))
        nasc = _valores(e, "P569")
        if nasc:
            r["nascimento"] = nasc[0].lstrip("+")[:10]
        out[q] = r
    salvar_cache(True)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--amostra", type=int, default=500)
    ap.add_argument("--semente", type=int, default=2026)
    ap.add_argument("--saida", default=os.path.join(RAIZ, "data", "catalogo", "mb-piloto.json"))
    ap.add_argument("--so-wikidata", action="store_true", help="refaz só a etapa do Wikidata usando o arquivo de saída")
    ap.add_argument("--todos", action="store_true",
                    help="acervo inteiro, só álbuns (saída data/catalogo/albuns-mb.json): os artistas vêm de mb-artistas.json "
                         "(scripts/artistas_lote.py); grava a cada 200 discos e continua de onde parou")
    a = ap.parse_args()
    if a.todos and a.saida.endswith("mb-piloto.json"):
        a.saida = os.path.join(RAIZ, "data", "catalogo", "albuns-mb.json")
    if a.so_wikidata:
        salvo = json.load(open(a.saida, encoding="utf-8"))
        return finalizar(a, salvo["albuns"], salvo["artistas"])
    cat = json.load(open(os.path.join(RAIZ, "data", "musicbr.json"), encoding="utf-8"))
    discos = [dict(zip(cat["colunas"], l)) for l in cat["discos"]]
    if not a.todos:
        random.Random(a.semente).shuffle(discos)  # mesma amostra do inventário
        discos = discos[: a.amostra]

    inicio, albuns, artistas = time.time(), [], {}
    feitos = {}
    if a.todos:
        arq = os.path.join(RAIZ, "data", "catalogo", "mb-artistas.json")
        artistas = {n: v for n, v in json.load(open(arq, encoding="utf-8"))["artistas"].items()} if os.path.exists(arq) else {}
        if os.path.exists(a.saida):  # continua de onde parou (refaz só os que falharam)
            feitos = {x["disco_id"]: x for x in json.load(open(a.saida, encoding="utf-8"))["albuns"] if not x.get("erro")}
        print(f"discos: {len(discos)} · já feitos: {len(feitos)} · artistas conhecidos: {sum(1 for v in artistas.values() if v)}", flush=True)
    for k, d in enumerate(discos, 1):
        nome = nfc(d["artista"])
        if d["id"] in feitos:
            albuns.append(feitos[d["id"]])
            continue
        try:
            alb, erro = busca_album(d), None
        except ErroConsulta:
            alb, erro = None, "consulta falhou"
        if nome != "VA" and nome not in artistas and not a.todos:
            try:
                artistas[nome] = busca_artista(nome, alb and alb.get("artista_mbid"))
            except ErroConsulta:
                artistas[nome] = {"erro": "consulta falhou"}
        art = artistas.get(nome)
        if not alb and not erro and art and art.get("mbid"):
            try:
                alb = album_na_discografia(d, art["mbid"])
            except ErroConsulta:
                erro = "consulta falhou"
        albuns.append({"disco_id": d["id"], "artista": nome, "disco": nfc(d["disco"]), "ano": d["ano"], "mb": alb, "erro": erro})
        if k % (200 if a.todos else 25) == 0 or k == len(discos):
            ok = sum(1 for x in albuns if x["mb"])
            if a.todos:
                salvar_cache(True)
                gravar(a, albuns, {})
            seg = time.time() - inicio
            print(f"{k}/{len(discos)} discos · {ok} álbuns casados · {sum(1 for v in artistas.values() if v)}/{len(artistas)} artistas · "
                  f"{seg / 3600:.1f} h · faltam ~{(len(discos) - k) * seg / k / 3600:.1f} h · "
                  f"pedidos {STATS['pedidos']} (ocupado {STATS['ocupado']}, rede {STATS['erro_rede']})", flush=True)

    salvar_cache(True)
    if a.todos:  # artistas já foram tratados pelo artistas_lote.py
        gravar(a, albuns, {})
        print("pronto:", sum(1 for x in albuns if x["mb"]), "de", len(albuns), "álbuns casados ·", os.path.relpath(a.saida, RAIZ), flush=True)
        return
    gravar(a, albuns, artistas)  # se o Wikidata falhar, o MusicBrainz já está salvo
    finalizar(a, albuns, artistas)


def gravar(a, albuns, artistas):
    os.makedirs(os.path.dirname(a.saida), exist_ok=True)
    tmp = a.saida + ".tmp"
    json.dump({"gerado": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "semente": a.semente,
               "albuns": albuns, "artistas": artistas}, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    os.replace(tmp, a.saida)


def finalizar(a, albuns, artistas):
    # 1) quem não tem Wikidata (ou nem está no MusicBrainz): procura direto no Wikidata pelo nome
    for nome, v in list(artistas.items()):
        if (v or {}).get("erro") or (v and v.get("wikidata")):
            continue
        try:
            qid = wd_busca(nome) or next((x for x in (wd_busca(p) for p in partes(nome)[:1]) if x), None)
        except ErroConsulta:
            continue
        if not qid:
            continue
        if v:
            v["wikidata"], v["wikidata_via"] = qid, "busca"
        else:
            artistas[nome] = {"wikidata": qid, "fonte": "wikidata"}
    # 2) local de nascimento/formação, nascimento e UF pelo Wikidata
    qids = sorted({v["wikidata"] for v in artistas.values() if v and v.get("wikidata")})
    wd = wikidata(qids)
    for v in artistas.values():
        if v and v.get("wikidata"):
            v.update(wd.get(v["wikidata"], {}))
    # 3) sem UF ainda: usa a área de origem do MusicBrainz (ex.: banda "formada no Rio de Janeiro")
    for v in artistas.values():
        if not v or v.get("uf") or v.get("erro"):
            continue
        for lugar in (v.get("area_inicio"), v.get("area")):
            try:
                uf = uf_de_lugar(lugar)
            except ErroConsulta:
                uf = None
            if uf:
                v["uf"], v["uf_via"] = uf, "area-musicbrainz"
                v.setdefault("lugar", lugar)
                break
    salvar_cache(True)
    gravar(a, albuns, artistas)

    n_art = len(artistas)
    com = lambda f: sum(1 for v in artistas.values() if v and not v.get("erro") and f(v))
    print("\n=== resumo ===")
    print(f"consultas que falharam (não contam como 'não achado'): {FALHAS['n']}")
    print(f"álbuns casados no MusicBrainz: {sum(1 for x in albuns if x['mb'])}/{len(albuns)} (erro: {sum(1 for x in albuns if x.get('erro'))})")
    print(f"  com ano igual ao da planilha: {sum(1 for x in albuns if x['mb'] and x['mb']['ano_confere'])}")
    print(f"artistas (sem VA) no MusicBrainz: {com(lambda v: v.get('mbid'))}/{n_art} · só no Wikidata: {com(lambda v: v.get('fonte') == 'wikidata')}")
    print(f"  com link Wikidata: {com(lambda v: v.get('wikidata'))}")
    print(f"  com local de nascimento/formação: {com(lambda v: v.get('lugar'))}")
    print(f"  com estado (UF) brasileiro: {com(lambda v: v.get('uf'))}")
    print(f"  com área de origem no MusicBrainz: {com(lambda v: v.get('area_inicio'))}")
    print("salvo em", os.path.relpath(a.saida, RAIZ))


if __name__ == "__main__":
    main()
