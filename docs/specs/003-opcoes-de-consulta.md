# Opções desconhecidas nas consultas

Um erro de digitação em uma opção não deve se parecer com uma pesquisa válida sem resultados.

- Antes de `--`, uma opção iniciada por `--` que não pertença ao comando gera erro, sem relatório.
- `--as-of` continua disponível nas consultas; `--by-day` só em `expiring`.
- Depois de `--` os argumentos são posicionais literais. Uma busca como `--modelo` continua possível em `list` e `export-csv`.
- Consultas não alteram o catálogo nem mudam os formatos das saídas válidas.

## Resumo sem detalhes

- A opção `--somente-contagens` pertence exclusivamente a `summary` e não pode ser repetida.
- Em texto ou JSON, preserva os filtros e devolve apenas total, ativas, vencendo e vencidas; não imprime valores nem datas, mesmo quando a seleção está vazia.
- A combinação com `--sem-valor` é permitida e não muda os quatro campos.
- O catálogo permanece intacto. As contagens ainda podem revelar informações agregadas.


## Resumo mensal de vencimentos

- `summary --by-month-json` agrega a seleção pelos meses de vencimento, em ordem cronológica, sem meses vazios.
- Os campos são `mes`, `total`, `active`, `expiring`, `expired`; ativos incluem vencendo. Os estados são calculados na referência escolhida, não no passado.
- A seleção vazia produz `[]`; o catálogo completo é validado antes da agregação, mesmo quando registros não satisfazem os filtros.
- Não combina com `--json`, `--sem-valor`, `--somente-contagens` ou outra ocorrência de `--by-month-json`.
- O relatório não inclui detalhes por compra, mas não é anonimização garantida. Não modifica registros.

- `summary --receipt-coverage-json` conta anexos presentes e ausentes na seleção validada, por estado exclusivo, incluindo zeros; não inclui conteúdo, datas ou identificadores e não altera o catálogo. Não equivale a verificação fiscal. Não combina com outros formatos de resumo.
