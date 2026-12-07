#!/usr/bin/env python3
"""Cria uma playlist a partir de um pedido em linguagem natural (campo da página Playlists).

O Claude lê o pedido e devolve os filtros (anos, estados, estilos, artistas, palavras no título,
quantidade ou duração); o scripts/playlist.py escolhe as faixas e grava em data/playlists.json.
Se der errado, registra o motivo em "falhas" (o site mostra para quem pediu).

Roda na Action "Criar playlist", com o segredo ANTHROPIC_API_KEY do repositório.
  PEDIDO="30 músicas dos anos 80 de artistas da Bahia" REF=abc123 python3 scripts/playlist_ia.py
"""
import collections
import json
import os
import sys
import time
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playlist import achar_discos, acervo, gravar_playlists, ler_playlists, montar  # noqa: E402

MODELO = "claude-opus-5-5"

ESQUEMA = {
    "type": "object",
    "properties": {
        "titulo": {"type": "string", "description": "nome curto e bonito para a playlist, em português"},
        "descricao": {"type": "string", "description": "uma frase dizendo o que a playlist tem"},
        "ano_inicio": {"type": "integer", "description": "primeiro ano de lançamento aceito; 0 = sem limite"},
        "ano_fim": {"type": "integer", "description": "último ano de lançamento aceito; 0 = sem limite"},
        "estados": {"type": "array", "items": {"type": "string"},
                    "description": "estados brasileiros por extenso (ex.: 'Bahia', 'Rio de Janeiro'); vazio = qualquer"},
        "estilos": {"type": "array", "items": {"type": "string", "enum": ["MPB", "ROCK-BRASIL"]},
                    "description": "vazio = qualquer"},
        "artistas": {"type": "array", "items": {"type": "string"}, "description": "só quando o pedido nomeia artistas"},
        "generos_artista": {"type": "array", "items": {"type": "string", "enum": ["feminino", "masculino", "grupo", "grupo_feminino", "misto", "com_mulheres"]},
                            "description": "gênero do artista; vazio = qualquer. Mulheres = feminino; vozes/participação feminina = com_mulheres"},
        "discos": {"type": "array", "description": "só quando o pedido lista discos específicos (ou uma série com os discos listados)",
                   "items": {"type": "object", "additionalProperties": False, "required": ["artista", "disco", "ano"],
                             "properties": {"artista": {"type": "string"}, "disco": {"type": "string"},
                                            "ano": {"type": "integer", "description": "0 se o pedido não disser"}}}},
        "discos_inteiros": {"type": "boolean",
                            "description": "true quando o pedido quer TODAS as músicas dos discos listados (ou não fala em quantidade)"},
        "palavras_titulo": {"type": "array", "items": {"type": "string"},
                            "description": "palavras procuradas no NOME da música (sem acento importar); use para temas"},
        "quantidade": {"type": "integer", "description": "número de músicas; 0 quando o pedido fala em duração"},
        "minutos": {"type": "integer", "description": "duração total em minutos; 0 quando o pedido fala em quantidade"},
        "max_por_artista": {"type": "integer", "description": "máximo de músicas do mesmo artista (normalmente 1)"},
        "ordem": {"type": "string", "enum": ["aleatoria", "ano"]},
        "aviso": {"type": "string",
                  "description": "o que do pedido NÃO dá para atender com os dados disponíveis (vazio se tudo deu)"},
    },
    "required": ["titulo", "descricao", "ano_inicio", "ano_fim", "estados", "estilos", "artistas", "generos_artista",
                 "discos", "discos_inteiros", "palavras_titulo", "quantidade", "minutos", "max_por_artista", "ordem", "aviso"],
    "additionalProperties": False,
}


def resumo_acervo(faixas):
    """O que existe para filtrar: o Claude só deve pedir o que dá para atender."""
    anos = [int(f["ano"]) for f in faixas if f.get("ano")]
    ufs = collections.Counter(f["uf"] for f in faixas if f.get("uf"))
    estilos = collections.Counter(f["estilo"] for f in faixas if f.get("estilo"))
    generos = collections.Counter(f["genero"] or "desconhecido" for f in faixas)
    return (f"Faixas disponíveis: {len(faixas)} (só os discos já inventariados, não o acervo todo).\n"
            f"Anos de lançamento: {min(anos) if anos else '?'} a {max(anos) if anos else '?'}.\n"
            f"Estilos: {dict(estilos)}.\n"
            f"Estado de origem do artista conhecido em {sum(ufs.values())} faixas: {dict(ufs.most_common())}.\n"
            f"Gênero do artista por faixa: {dict(generos.most_common())}.\n")


INSTRUCOES = """Você transforma pedidos de playlist em filtros para o acervo Music BR (música brasileira: MPB e rock brasileiro).

Dados que existem por faixa: nome da música, artista, disco, ano de lançamento do disco, estilo do disco (MPB ou ROCK-BRASIL), duração e, para parte dos artistas, o estado onde nasceu ou onde a banda se formou e o gênero do artista (feminino, masculino, grupo, grupo_feminino = banda só de mulheres, misto = dupla/parceria com homem e mulher). NÃO existem: letra, tema, gênero musical detalhado, humor/clima, compositor, popularidade.

Como preencher:
- Discos específicos: quando o pedido lista discos (ex.: "Djalma Corrêa – Baiafro (1978)"), ou uma série/coleção com os discos listados, preencha discos com artista, disco e ano de cada um, na ordem do pedido, copiando os nomes como vieram. Com discos preenchidos, deixe ano_inicio/ano_fim 0, estados, estilos, artistas, generos_artista e palavras_titulo vazios. discos_inteiros = true quando o pedido quer os discos completos ("todas as músicas", "os 11 discos", "a série") ou não fala em quantidade; aí quantidade e minutos = 0 e a ordem é a dos discos ("ano" só se o pedido pedir ordem cronológica). Se o pedido citar uma série sem listar os discos, não invente a lista: use palavras_titulo com o nome da série e explique no aviso.
- Década: "anos 80" = 1980 a 1989. Sem período no pedido: 0 e 0.
- Região: traduza para estados ("Nordeste" = os nove estados do Nordeste; "do Norte" = os sete do Norte).
- Tema (ex.: "que falem de futebol"): não há letras; use palavras_titulo com 4 a 12 palavras típicas do tema que apareceriam no NOME de músicas (ex.: futebol, gol, bola, flamengo, maracanã, torcida, campeão), evitando palavras curtas que aparecem dentro de outras. Explique no aviso que o tema foi buscado só nos títulos.
- Pedidos de clima/humor ("animado", "para dormir"): não dá para atender pelo clima; use estilo/época se ajudar e explique no aviso.
- Gênero: "artistas mulheres", "cantoras" = ["feminino"]; "vozes femininas", "com mulheres" = ["com_mulheres"]; "bandas" = ["grupo", "grupo_feminino"]; "bandas de mulheres" = ["grupo_feminino"]; "cantores" = ["masculino"]. Sem menção: vazio. O gênero é conhecido só para parte dos artistas: diga no aviso que artistas sem essa informação ficaram de fora.
- Quantidade x duração: preencha só um; sem nenhum dos dois, use quantidade 25.
- max_por_artista: 1, a não ser que o pedido seja de poucos artistas (aí use o necessário para chegar à quantidade).
- ordem "ano" quando o pedido sugerir cronologia; senão "aleatoria".
- titulo: curto, em português, sem aspas. descricao: uma frase.
- aviso: curto, em português, só se algo do pedido não puder ser atendido; senão string vazia."""


def registrar_falha(ref, pedido, motivo):
    j = ler_playlists()
    falhas = [f for f in j.get("falhas", []) if time.time() - f.get("t", 0) < 7 * 86400][-20:]
    falhas.append({"ref": ref, "pedido": pedido, "motivo": motivo, "t": int(time.time())})
    j["falhas"] = falhas
    gravar_playlists(j)
    print("falha:", motivo)


def interpretar(pedido, contexto):
    import anthropic  # instalado só na Action

    client = anthropic.Anthropic()
    resp = client.beta.messages.create(
        model=MODELO,
        max_tokens=4000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",  # se o modelo recusar, a API tenta outro automaticamente
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": ESQUEMA}},
        system=INSTRUCOES,
        messages=[{"role": "user", "content": contexto + "\nPedido: " + pedido}],
    )
    if resp.stop_reason == "refusal":
        raise RuntimeError("o pedido foi recusado pelo modelo")
    if resp.stop_reason == "max_tokens":
        raise RuntimeError("a resposta do modelo veio cortada")
    texto = next(b.text for b in resp.content if b.type == "text")
    return json.loads(texto)


def main():
    pedido = (os.environ.get("PEDIDO") or "").strip()[:2000]
    ref = (os.environ.get("REF") or "").strip()[:40]
    if not pedido:
        raise SystemExit("PEDIDO vazio")
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return registrar_falha(ref, pedido, "Falta configurar a chave da API da Anthropic no GitHub (segredo ANTHROPIC_API_KEY).")
    faixas = acervo()
    try:
        f = interpretar(pedido, resumo_acervo(faixas))
    except Exception as e:  # erro de rede, chave inválida, recusa...
        return registrar_falha(ref, pedido, f"Não consegui interpretar o pedido ({type(e).__name__}: {e}).")
    print("filtros:", json.dumps(f, ensure_ascii=False))
    discos, faltam = achar_discos(f.get("discos") or []) if f.get("discos") else ([], [])
    aviso = f["aviso"]
    if faltam:
        nomes = "; ".join(f"{x['artista']} – {x['disco']}" + (f" ({x['ano']})" if x.get("ano") else "") for x in faltam)
        aviso = (aviso + " " if aviso else "") + f"Não estão no acervo: {nomes}."
    if f.get("discos") and not discos:
        return registrar_falha(ref, pedido, "Nenhum dos discos pedidos está no acervo. " + aviso)
    inteiros = bool(discos) and bool(f.get("discos_inteiros"))
    a = SimpleNamespace(
        discos=discos or None, discos_inteiros=inteiros,
        titulo=f["titulo"] or "Playlist", descricao=f["descricao"], pedido=pedido, id=None, ref=ref, aviso=aviso,
        anos=(f"{f['ano_inicio'] or 1900}-{f['ano_fim'] or 2100}" if (f["ano_inicio"] or f["ano_fim"]) else None),
        uf=",".join(f["estados"]) or None, estilo=",".join(f["estilos"]) or None,
        artista=",".join(f["artistas"]) or None, titulo_tem=None, palavras=f["palavras_titulo"] or None,
        genero=",".join(f.get("generos_artista") or []) or None,
        n=max(1, min(f["quantidade"] or 25, 100)), minutos=min(f["minutos"], 300) or None,
        max_por_artista=(999 if discos else max(1, f["max_por_artista"] or 1)), ordem=f["ordem"], semente=None,
    )
    pl, total = montar(a)
    if not pl:
        return registrar_falha(ref, pedido, "Nenhuma música do acervo já inventariado atende a esse pedido."
                               + (" " + f["aviso"] if f["aviso"] else ""))
    print(f"playlist '{pl['titulo']}' ({pl['id']}): {len(pl['faixas'])} músicas, {total // 60} min")


if __name__ == "__main__":
    main()
