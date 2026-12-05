# 001: consultar garantias em uma data de referência

A listagem, o resumo e a exportação devem concordar sobre os prazos quando
a consulta precisar ser repetida em outro dia.

## Aceitação

- `list`, `expiring`, `summary` e `export-csv` aceitam
  `--as-of AAAA-MM-DD`. Sem a opção, mantêm a data UTC atual.
- O CSV aceita os mesmos filtros posicionais de status e busca de `list`.
  Mantém o formato, a ordem e a exclusão de notas de comprovantes.
- Datas impossíveis, opção repetida ou sem valor dão erro e não gravam.
- Testes pelo terminal conferem consistência e preservação do JSON.
