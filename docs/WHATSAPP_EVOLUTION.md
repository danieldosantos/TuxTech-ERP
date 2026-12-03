# Configurar o WhatsApp com a Evolution API

Cada empresa terá sua própria conexão de WhatsApp no mesmo ERP. Faça a configuração com o usuário **administrador da empresa** e o celular com acesso à internet.

Antes de começar, a [stack atualizada deve estar instalada](../README.md#estrutura-e-implantação), com a Evolution API em funcionamento e na mesma rede Docker do Node-RED.

## 1. Crie a conexão da empresa

No ERP, selecione a empresa desejada e abra **Administração → Minha empresa**. Confira se está na empresa correta e clique em **Criar WhatsApp da empresa**.

O ERP gera um nome baseado no cadastro da empresa (por exemplo, `tuxtech-1-a3b4c5d6`), com identificadores para evitar nomes repetidos, cria a instância na Evolution e configura automaticamente o recebimento de mensagens. Não é necessário cadastrar o nome da instância manualmente na Evolution.

Se a empresa já possui uma conexão cadastrada, use **Recuperar conexão WhatsApp** para reutilizá-la.

## 2. Conecte o celular pelo QR Code

No painel da empresa, use **Conectar / gerar QR Code** caso o QR Code ainda não esteja aparecendo.

No celular com o WhatsApp da empresa, abra **Aparelhos conectados → Conectar um aparelho** e escaneie o QR Code exibido no ERP. Se ele expirar, gere outro pelo mesmo botão.

## 3. Confirme a conexão e teste

Clique em **Atualizar status** e confirme que a conexão está **Conectada**. Envie uma mensagem de outro celular para o número da empresa e confira se ela aparece no atendimento dessa empresa no ERP.

Para configurar outra empresa, selecione-a no ERP e repita os três passos com o WhatsApp correspondente. Cada empresa deve usar seu próprio número; não conecte o mesmo WhatsApp em empresas diferentes.

Se houver falha de rede durante a criação, repita a operação: o ERP reutiliza o vínculo reservado. Se o WhatsApp desconectar, volte ao painel da empresa e use **Conectar / gerar QR Code**.

Instâncias já existentes mantêm o nome atual e o histórico. O nome da empresa é usado nas novas instâncias; alterações posteriores no cadastro não renomeiam a conexão.

Para remover uma conexão, use **Excluir instância** no painel da empresa e confirme. Isso desconecta o WhatsApp e remove os dados da instância na Evolution; o histórico salvo no ERP é mantido. Depois, você pode criar uma nova instância com o nome atual da empresa. Apenas administradores da empresa podem excluir.
