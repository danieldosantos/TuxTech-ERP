'use strict';
function validate(env) {
  if (env.TUXTECH_PRODUCTION !== 'true') return;
  if (!/^https:\/\//.test(env.TUXTECH_PUBLIC_URL || '')) throw Error('Produção exige URL HTTPS.');
  for (const key of ['TUXTECH_PG_PASSWORD', 'TUXTECH_EDITOR_PASSWORD', 'NODE_RED_CREDENTIAL_SECRET', 'TUXTECH_SETUP_TOKEN', 'TUXTECH_EVOLUTION_API_KEY', 'TUXTECH_WEBHOOK_KEY']) {
    if (String(env[key] || '').length < 24 || /PREENCHA_/.test(env[key])) throw Error('Configure credencial de produção: ' + key);
  }
  if (env.TUXTECH_ALLOW_PRIVATE_WEBHOOK === 'true') throw Error('Produção exige autenticação explícita do webhook.');
}
module.exports = {validate};
