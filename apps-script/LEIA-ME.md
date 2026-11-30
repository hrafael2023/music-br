# Conexão automática do Google Drive

O login do Google feito pelo navegador vale só 1 hora. Este script, publicado na **sua** conta Google,
entrega ao site um acesso de **leitura** ao Drive sempre que o anterior está para vencer. Assim o site
fica conectado sem pedir login de novo.

- O script só responde a quem manda a **chave secreta**. A chave fica nas propriedades do script e nos seus aparelhos, nunca no GitHub.
- O acesso é só de leitura (`drive.readonly`), igual ao do login normal do site.
- Quem tiver o endereço **e** a chave consegue ler o Drive dessa conta. Guarde a chave como uma senha.

## Publicar (uma vez, uns 5 minutos)

1. Abra [script.google.com](https://script.google.com) com a conta Google que você usa no site (a que tem acesso à pasta MUSICBR) e clique em **Novo projeto**. Dê o nome **Music BR Drive**.
2. Em **Configurações do projeto** (engrenagem), marque **Mostrar arquivo de manifesto "appsscript.json" no editor**.
3. Volte ao **Editor**:
   - em `Código.gs`, apague tudo e cole o conteúdo de [`Codigo.gs`](Codigo.gs);
   - em `appsscript.json`, apague tudo e cole o conteúdo de [`appsscript.json`](appsscript.json);
   - salve (ícone de disquete);
   - em **Serviços** (o **+** ao lado de "Serviços", na barra da esquerda), adicione **Drive API** (versão v3). Isso liga a API do Drive no projeto do script; sem ela, o site mostra "A API do Google Drive está desligada".
4. **Chave:** no site, clique no botão do Drive (ou abra o endereço do site com `#/drive` no final) e clique em **Gerar**. Copie a chave e deixe essa janela aberta.
   No Apps Script, vá em **Configurações do projeto → Propriedades do script → Adicionar propriedade do script**: nome `CHAVE`, valor = a chave copiada. Salve.
5. **Autorizar:** no Editor, escolha a função `autorizar` na barra de cima e clique em **Executar**. O Google pede permissão:
   **Revisar permissões → sua conta → Avançado → Acessar Music BR Drive (não seguro) → Permitir**.
   (O aviso aparece porque o script é seu e não passou por verificação do Google.)
6. **Publicar:** **Implantar → Nova implantação → tipo App da Web**:
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa** (o site chama o script sem login; a chave é a proteção)
   - **Implantar** e copie o **URL do app da Web** (termina em `/exec`).
7. No site, cole o endereço, confira a chave e clique em **Salvar e testar**. Deve aparecer "Funcionando".

## No segundo aparelho

Abra o site com `#/drive` no final, cole o **mesmo endereço** e a **mesma chave** (no primeiro aparelho, o botão **Mostrar** exibe a chave) e clique em **Salvar e testar**.

## Trocar a chave ou desligar

- **Trocar a chave:** gere uma nova no site, grave em `CHAVE` no script e atualize nos aparelhos.
- **Desligar num aparelho:** botão do Drive → **Desconectar**.
- **Desligar de vez:** no Apps Script, **Implantar → Gerenciar implantações → Arquivar**.

## Se alterar o código do script

Depois de colar uma versão nova, use **Implantar → Gerenciar implantações → editar (lápis) → Versão: Nova versão → Implantar**. O endereço continua o mesmo.
