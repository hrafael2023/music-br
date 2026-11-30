/**
 * Music BR — mantém o Google Drive conectado no site sem pedir login a cada hora.
 *
 * O site chama este script (publicado como App da Web) e recebe um acesso de LEITURA ao Drive,
 * válido por até 1 hora; perto de vencer, pede outro. Só responde a quem manda a chave secreta
 * gravada em "Configurações do projeto → Propriedades do script → CHAVE" (mínimo 24 caracteres).
 * Passo a passo: apps-script/LEIA-ME.md
 */
function doPost(e) {
  var chave = PropertiesService.getScriptProperties().getProperty('CHAVE') || '';
  var pedido = {};
  try { pedido = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { /* corpo inválido */ }
  if (chave.length < 24 || !iguais(String(pedido.chave || ''), chave)) {
    Utilities.sleep(800); // atrasa tentativas de adivinhar a chave
    return resposta({ erro: 'chave' });
  }
  var token = ScriptApp.getOAuthToken();
  var restam = 3000;
  try {
    var info = JSON.parse(UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token),
      { muteHttpExceptions: true }).getContentText() || '{}');
    if (info.expires_in) restam = Number(info.expires_in);
  } catch (err) { /* sem a validade exata: o site renova antes */ }
  return resposta({ token: token, expira_em: restam });
}

// abrir o endereço no navegador só mostra que o script está no ar (não entrega nada)
function doGet() { return resposta({ ok: true, servico: 'Music BR' }); }

// rode esta função UMA vez pelo editor (botão Executar) para autorizar a leitura do Drive
function autorizar() { Logger.log('Drive ok: ' + DriveApp.getRootFolder().getName()); }

function iguais(a, b) { // comparação em tempo constante
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function resposta(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
