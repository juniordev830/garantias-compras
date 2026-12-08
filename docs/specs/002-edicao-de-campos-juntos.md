# Corrigir vários campos de uma compra juntos

Há correções que mudam data e prazo ao mesmo tempo. Gravar em comandos
separados pode deixar um estado intermediário ou exigir uma ordem artificial.

## Critérios de aceitação

- `edit ID CAMPO VALOR [CAMPO VALOR ...]` aceita os campos já editáveis
  e valida os novos valores conjuntamente, sem exigir ordem entre os pares.
- Pares incompletos, repetidos ou com campo/valor inválido são recusados.
  O ID não muda. Qualquer falha preserva o catálogo anterior em bytes.
- Uma operação usa a trava e a gravação já existentes uma única vez.
  O formato JSON e a confirmação para edição de um campo permanecem iguais.
