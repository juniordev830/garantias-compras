# Desenvolvimento e validação — Garantias de Compras

## Estado implementado

Núcleo JavaScript de controle de garantias de produtos, sem interface final.

## Estrutura relevante

`src/warranty.js`, `test/warranty.test.js`, `package.json`.

## Como reproduzir verificações

`npm test`.

Os exemplos devem usar entradas fictícias. Registrar explicitamente o que foi de fato executado no ambiente e comparar com o CI.

## Regressão prioritária

Cobrir datas inválidas, vencimento em ano bissexto, compra futura, garantia expirada, cobertura de limite e registro duplicado.

## Próximos limites a resolver

Manter cálculo isolado e testado antes de acrescentar avisos automáticos, anexos de nota fiscal e persistência.

## Revisão de contribuição

- [ ] Mudança melhora uma regra, teste ou integração real.
- [ ] Cenários de entrada, saída e erro estão documentados.
- [ ] Nada de dados pessoais, credenciais ou arquivos gerados versionados.
- [ ] PR separado antes de alterar a principal.

## Comprovantes locais

Execute `node --test test/receipt-cli.test.js` e a suíte completa. Os testes usam arquivos fictícios temporários e validam anexo de bytes, edição preservando anexo, extração exclusiva, recusa de links simbólicos e arquivos não regulares, recusa de mutação quando há múltiplos hard links para o catálogo (sem separar os aliases nem deixar cópia antiga silenciosa), limites individual e global, SHA-256, remoção explícita e privacidade dos relatórios. Uma falha não altera o catálogo anterior. Nenhum arquivo é executado ou interpretado. Backups contêm os anexos em claro; não há autenticação nem criptografia.

## Backup local

`node --test test/backup-cli.test.js` valida cópia exata com comprovante
fictício, recuperação por apontamento do catálogo, recusa de destino existente,
catálogo ausente ou corrompido e links no componente final. O backup não
substitui o arquivo original. Em POSIX, arquivos novos usam 0600; catálogos
e cópias antigas devem ter suas permissões revisadas pelo proprietário.
O armazenamento permanece em claro. Execute também
`python3 scripts/verify-package.py` para validar o candidato isolado, incluindo recusa de links, limite de 2.000.000 bytes por fonte, alterações
detectadas nas fontes fictícias durante e depois da leitura, preservação de
destino existente e verificação CRC, e
`node scripts/benchmark.mjs` para obter medições locais.


## Atualizações e integridade

Execute `node --test test/storage.test.js` para reproduzir alteração,
remoção e criação externa do catálogo durante uma atualização. A operação
recusa mudanças detectadas antes da publicação, limpa o temporário e preserva
a versão externa; uma nova tentativa pode adquirir a trava. A comparação
não é atômica com a substituição e não coordena editores externos.

A prévia `remove ID --simular` aplica a mesma validação do catálogo e do
limite serializado da remoção real, indicando comprovante presente sem
exibir seus dados. Os testes verificam preservação de bytes, mtime e
entradas do diretório, campos desconhecidos e catálogo compacto cujo
resultado serializado excederia 1 MB. A prévia não garante escrita futura.

Verifique também campos JSON duplicados na raiz, nas compras e em objetos aninhados, inclusive nomes equivalentes após decodificar escapes Unicode: validação, consultas, exportações e alterações devem falhar sem modificar bytes ou divulgar valores, e o backup validado não deve criar arquivo.

Teste leituras com uma alteração externa de mesmo tamanho depois de obter bytes do descritor, determinando um mtime diferente. Consulta, validação, backup, atualização e leitura de comprovante devem recusar a leitura, sem publicar cópia, alterar a versão externa ou deixar temporários/travas.


## Recorte inclusivo por vencimento

`node --test --test-name-pattern="expiration interval" test/catalog.test.js test/cli.test.js`
verifica os limites do intervalo, virada de ano, interseção com os demais filtros,
consistência entre CLI, resumo, CSV e agrupamento por dia, preservação dos bytes
e recusa de datas inválidas, intervalos invertidos e argumentos repetidos.
