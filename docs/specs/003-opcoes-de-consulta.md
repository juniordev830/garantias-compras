# Opções desconhecidas nas consultas

Um erro de digitação em uma opção não deve se parecer com uma pesquisa válida sem resultados.

- Antes de `--`, uma opção iniciada por `--` que não pertença ao comando gera erro, sem relatório.
- `--as-of` continua disponível nas consultas; `--by-day` só em `expiring`.
- Depois de `--` os argumentos são posicionais literais. Uma busca como `--modelo` continua possível em `list` e `export-csv`.
- Consultas não alteram o catálogo nem mudam os formatos das saídas válidas.
