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
