# Garantias e Compras

**Navegação** · [Funcionalidades implementadas](#funcionalidades-implementadas) · [Executar](#executar) · [Editar uma compra existente](#editar-uma-compra-existente) · [Código e estudo](docs/ENGENHARIA_REVERSA.md)

Organizador local em **Node.js 20+**, sem dependências externas, para cadastrar compras e acompanhar prazos de garantia.

## Funcionalidades implementadas

- Cadastro de compras com ID, nome, loja, data de compra, prazo e valor em centavos.
- Validação de datas reais, incluindo anos bissextos, e rejeição de dados inválidos.
- Listagem ordenada por vencimento com pesquisa por ID, produto ou loja. A busca
  ignora maiúsculas e minúsculas e reconhece a mesma letra acentuada mesmo quando
  o texto vem de fontes com representações Unicode diferentes.
- Consulta de garantias vencidas, próximas de vencer e ainda válidas, inclusive por intervalo de vencimento.
- Anexo local opcional de comprovante binário por compra, com recuperação explícita sem sobrescrever arquivos.
- Atualização e remoção por funções puras na biblioteca, com edição de compras pelo terminal.
- Resumo de prazos, valor total e próxima data de vencimento, com opção restrita a contagens.
- Persistência **local** em JSON versionado, com gravação via arquivo temporário.
- Testes da biblioteca, armazenamento e comandos de terminal.
- Exportação CSV de compras e prazos para planilhas, com proteção contra fórmulas e sem incluir anotações de comprovantes.

**Limitações:** não faz upload para servidores, não envia notificações e não possui interface gráfica. O campo `receiptNote` registra uma anotação textual independente do anexo local. Este é um MVP de uso pessoal, não um serviço de nuvem.

## Arquitetura e fluxo local

<!-- mapa-arquitetura: referencia-2026-12-17 -->
```mermaid
flowchart TD
    subgraph MAPA["Fluxo do projeto"]
        user(["Pessoa no terminal"])
        subgraph interaction ["INTERFACE E EXPORTAÇÃO"]
            cli("Comandos, opções, resumo sem detalhes, por mês ou cobertura de anexos e erros discretos<br/>src/cli.js")
            csv("Exportação CSV e proteção visual<br/>src/export.js · report-text.js")
            cli -->|"executa export-csv"| csv
            receipt("Anexo opaco e recuperação segura<br/>src/receipt.js")
            cli -->|"anexa ou extrai sob pedido"| receipt
        end
        subgraph rules ["REGRAS E PRAZOS"]
            catalog("Regras do catálogo, filtros por data e resumo<br/>src/catalog.js")
            warranty("Datas de garantia<br/>src/warranty.js")
            catalog -->|"calcula prazos"| warranty
            catalog -->|"valida anexo e SHA-256"| receipt
        end
        subgraph data ["PERSISTÊNCIA LOCAL"]
            storage("Leitura e atualização com bloqueio<br/>Recusa aliases na escrita<br/>src/storage.js")
            json[("Catálogo local<br/>JSON sem campos duplicados")]
            storage <-->|"lê e substitui"| json
            stable("Leitura limitada e conferência de metadados<br/>src/stable-read.js")
            storage -->|"confere leitura"| stable
            receipt -->|"confere leitura"| stable
            backup[("Cópia validada JSON")]
            storage -->|"backup exclusivo"| backup
        end
        user -->|"envia comando"| cli
        cli -->|"consulta, simula remoção ou altera"| storage
        storage -->|"valida registros"| catalog
        cli -->|"opera e consulta"| catalog
        csv -->|"lista compras filtradas"| catalog
        subgraph distribution ["DISTRIBUIÇÃO INTERNA"]
            sources("Fontes permitidas") --> pack("Leitura limitada e reconferência<br/>scripts/package.py")
            pack --> candidate("ZIP e manifesto SHA-256<br/>publicação exclusiva")
        end
        data ~~~ rules
    end

    classDef blue fill:#f0f4ff,stroke:#5975a2,color:#17243b
    classDef green fill:#effbf4,stroke:#537b66,color:#17243b
    classDef peach fill:#fff6eb,stroke:#95664c,color:#17243b
    classDef rose fill:#fff1f7,stroke:#975d80,color:#17243b
    class cli,csv,receipt blue
    class catalog,warranty green
    class storage,json,backup,stable peach
    class sources,pack,candidate green
    class user rose
    style interaction fill:#dce7fa,stroke:#5975a2,color:#17243b,rx:12px,ry:12px
    style rules fill:#dceee5,stroke:#537b66,color:#17243b,rx:12px,ry:12px
    style data fill:#f5e6d9,stroke:#95664c,color:#17243b,rx:12px,ry:12px
    style MAPA fill:#e4e8fb,stroke:#9b8cba,color:#232642,rx:14,ry:14
    linkStyle default stroke:#51466e,stroke-width:2px
```

A [CLI](src/cli.js) usa a camada de [armazenamento](src/storage.js) para ler o JSON
e gravar alterações sob trava, via arquivo temporário. As [regras do catálogo](src/catalog.js)
validam, filtram e resumem os registros usando o [cálculo de prazos](src/warranty.js).
O [exportador](src/export.js) reaproveita a listagem filtrada e devolve CSV ao terminal,
sem modificar o catálogo. O [módulo de comprovantes](src/receipt.js) lê bytes limitados de arquivos regulares, valida o conteúdo e permite recuperar uma cópia para um novo caminho. Ambos compartilham a [leitura verificada](src/stable-read.js), que recusa diferenças nos metadados do descritor durante a leitura. Todo o fluxo é local, sem servidor.

## Executar

```bash
npm test
node src/cli.js help
```

Exemplo com **dados fictícios**, em Bash (Linux, macOS, WSL ou Git Bash).
A demonstração usa um catálogo temporário para não gravar no seu catálogo
real, mesmo que você já tenha configurado outro caminho:

```bash
(
  set -e
  demo="$(mktemp -d)"
  export GX_WARRANTY_CATALOG="$demo/compras.json"

  node src/cli.js add compra-001 "Teclado sem fio" "Loja Exemplo" 2026-11-01 365 15990 "Recibo fictício"
  node src/cli.js add compra-002 "Mouse USB" "Loja Exemplo" 2026-10-01 90 4990
  node src/cli.js list --as-of 2026-11-25
  node src/cli.js edit compra-001 product "Teclado sem fio compacto" priceCents 14990
  node src/cli.js show compra-001 --as-of 2026-11-25 --json
  node src/cli.js expiring 60 --as-of 2026-11-25 --by-day
  node src/cli.js summary --as-of 2026-11-25
  node src/cli.js export-csv --as-of 2026-11-25 > "$demo/garantias.csv"
  node src/cli.js remove compra-002 --simular
  node src/cli.js remove compra-002
  printf 'Arquivos da demonstração: %s\n' "$demo"
)
```

A listagem mostra duas compras, com o mouse vencendo primeiro. Após a
edição, `show` exibe o teclado compacto com valor de 14990 centavos.
O resumo por dia mostra só um vencimento na janela, em 2026-12-30.
A data fixa torna o exemplo repetível. No fim, o comando imprime o local
dos arquivos fictícios; a variável não fica definida na sessão externa.

O valor `15990` representa **R$ 159,90** (centavos), evitando erros de digitação com vírgula e ponto. Datas seguem `AAAA-MM-DD` e prazos são dias corridos, até dez anos (3650 dias). Um cadastro novo ou uma alteração de data ou prazo não pode produzir um vencimento depois de `9999-12-31`. Registros antigos continuam acessíveis e podem ter o prazo corrigido sem alterar os demais registros.

Em `expiring [DIAS]`, omita `DIAS` para usar 30 dias. Um argumento vazio
ou inválido é rejeitado antes de ler o catálogo.


Acrescente `--sem-valor` a `summary` para compartilhar contagens e o próximo
vencimento sem o total investido. Funciona tanto em texto como com `--json`
e não altera o cadastro.

Para compartilhar exclusivamente contagens, use `summary --somente-contagens`
(com `--json` quando necessário). A saída contém apenas total, ativas, vencendo
e vencidas, sem valor, datas, IDs, nomes ou notas. Os filtros permanecem ativos;
a opção não altera o catálogo e não elimina possíveis inferências a partir dos
próprios totais. Pode ser combinada com `--sem-valor` sem mudar o resultado.

Para descobrir lacunas nos comprovantes anexados, sem divulgar compras:

```bash
node src/cli.js summary --receipt-coverage-json --as-of 2026-12-31 --within-days 30
```

O objeto JSON contém `total`, `attached`, `missing` e `byStatus`,
com contagens de anexos presentes e ausentes em cada estado exclusivo
(`expired`, `expiring`, `valid`), incluindo zeros. Os filtros de busca,
status, data e período são aplicados à seleção validada. A presença indica
somente anexo registrado e validado pelo catálogo; não comprova origem,
legibilidade, validade fiscal ou cobertura contratual. Notas de recibo não
contam como anexos. Não são retornados IDs, nomes, datas, preços ou bytes
de comprovantes; os totais não garantem anonimização. O catálogo permanece
intacto e não se combina esse formato com os outros formatos de resumo.

Para planejar vencimentos por mês, use:

```bash
node src/cli.js summary --by-month-json --as-of 2026-12-31 --within-days 60
```

A resposta é um array JSON em ordem cronológica, com `mes`, `total`,
`active` (inclui vencendo), `expiring` e `expired` por mês **de vencimento**.
A janela, busca e demais filtros são aplicados antes da agregação; meses
sem compras são omitidos e uma seleção vazia retorna `[]`. Os estados
refletem a data de referência, não estados históricos em cada mês.
O formato omite IDs, produtos, vendedores, notas, anexos, preços e dias
individuais. Meses e contagens podem revelar informações agregadas.
Não combine com `--json`, `--somente-contagens` ou `--sem-valor`, pois o
formato já é JSON somente com contagens e mês. A consulta valida o
catálogo inteiro e não modifica os dados.

## Simular uma remoção

`node src/cli.js remove ID --simular` verifica a existência da compra, informa
se há comprovante anexado e valida a serialização do catálogo restante (limite
de 1 MB). Não cria trava, não grava o catálogo nem exibe dados da compra.
A prévia é uma consulta pontual: não reserva a operação nem confirma permissões
de escrita; a remoção efetiva valida novamente sob bloqueio. A remoção real
exclui também o comprovante embutido, mas não apaga arquivos originais ou
backups anteriores.

## Validar o catálogo sem exibir compras

`node src/cli.js validate` verifica um arquivo existente indicado por
`GX_WARRANTY_CATALOG` (ou o caminho padrão). Testa o JSON, o limite de tamanho,
a estrutura, os registros e campos desconhecidos que impediriam uma edição
segura. Retorna a contagem de compras e código 0 se válido; arquivo ausente
ou inválido retorna código diferente de zero. Não cria nem grava o arquivo,
nem imprime produtos, vendedores, preços ou notas.

## Consultar uma compra pelo ID

Use `node src/cli.js show ID [--as-of AAAA-MM-DD]` para consultar uma compra
sem editar o catálogo. O ID deve corresponder por inteiro, com maiúsculas e
minúsculas preservadas. A saída mostra a data da compra, o prazo original em
dias (`garantia`), vencimento, dias restantes, status e preço, mas não inclui a
anotação do comprovante. Use `--as-of` para avaliar a garantia em outra data.

Para ler a mesma compra em um script, use `--json`. No catálogo de demonstração
acima, execute `node src/cli.js show compra-001 --as-of 2026-11-25 --json` com
`GX_WARRANTY_CATALOG` apontando para o arquivo de teste. O JSON usa
`priceCents` como inteiro e não inclui a anotação do comprovante. O
produto, o vendedor e o preço ainda são visíveis; não publique a saída real.

## Editar uma compra existente

Use `node src/cli.js edit ID CAMPO VALOR [CAMPO VALOR ...]` para corrigir o cadastro sem excluir a compra:

```bash
node src/cli.js edit compra-001 seller "Nova Loja"
node src/cli.js edit compra-001 warrantyDays 730
node src/cli.js edit compra-001 priceCents 14990
node src/cli.js edit compra-001 purchaseDate 2026-11-02 warrantyDays 180
```

Campos permitidos: `product`, `seller`, `purchaseDate`, `warrantyDays`, `priceCents` e `receiptNote`. O identificador (`id`) não pode ser alterado. Assim como em `show`, `edit` e `remove` ignoram espaços nas pontas do ID, mas distinguem maiúsculas de minúsculas. Campos inválidos, números fora do limite, datas inexistentes e identificadores ausentes causam erro **sem gravar alterações** no JSON local. Valores monetários permanecem em centavos.

Ao informar vários pares no mesmo comando, o catálogo só grava a compra
depois de validar todos os campos juntos. Se um par faltar ou um campo
se repetir, nada é gravado. Veja os [critérios de edição](docs/specs/002-edicao-de-campos-juntos.md).

## Anexar e recuperar um comprovante local

Exemplo completo com uma compra e arquivo **fictícios**:

```bash
(
  set -e
  demo="$(mktemp -d)"
  export GX_WARRANTY_CATALOG="$demo/compras.json"
  node src/cli.js add compra-001 "Teclado" "Loja Fictícia" 2026-11-01 365 15990
  printf 'Comprovante fictício' > "$demo/recibo.bin"
  node src/cli.js attach compra-001 "$demo/recibo.bin"
  node src/cli.js extract-receipt compra-001 "$demo/copia.bin"
  cmp "$demo/recibo.bin" "$demo/copia.bin"
  node src/cli.js detach compra-001
  printf 'Arquivos da demonstração: %s\n' "$demo"
)
```

O exemplo define `GX_WARRANTY_CATALOG` apenas na subsessão. Cada compra aceita um arquivo
regular não vazio de até 256 KiB. Os bytes são opacos (não executados, abertos
nem interpretados); não se registra o caminho original ou nome do arquivo. Alterações detectadas no arquivo durante a leitura recusam o anexo sem gravar no catálogo.
O campo opcional `receiptAttachment` guarda Base64 e SHA-256, verificados
antes de ler ou editar o catálogo. Compras antigas sem anexo continuam válidas.
O limite global de 1 MB do JSON inclui os anexos e pode impedir novos anexos
mesmo quando cada arquivo respeita o limite individual.

O anexo não aparece nas consultas, resumos ou CSV. `attach` não substitui
anexos existentes; `detach` remove explicitamente o anexo do catálogo,
sem apagar o arquivo original ou cópias extraídas. A extração cria um arquivo
restrito em pasta existente com suporte a hard links, sem substituir destinos
existentes, inclusive links simbólicos, nem gravar no catálogo. Escolha
caminhos em diretórios locais sob seu controle. O catálogo e seus backups
contêm o conteúdo do comprovante em claro (Base64 não é criptografia);
versões anteriores que não conhecem esse campo podem recusar edição.
Não publique nem compartilhe arquivos reais. O SHA-256 verifica integridade,
não autenticidade ou validade fiscal.

## Exportar planilha CSV

O comando abaixo escreve **CSV UTF-8** na saída padrão; o redirecionamento cria (ou substitui) o arquivo **somente no seu computador**:

```bash
node src/cli.js export-csv > garantias.csv
```

O arquivo inclui ID, produto, vendedor, data da compra, dias de garantia, preço em centavos, vencimento, dias restantes e status. O campo de anotação do comprovante não é exportado. A saída segue a ordem de vencimento, com proteção contra fórmulas em células de texto. Preserve o CSV fora do repositório, pois contém dados comerciais.

Para exportar sem a coluna `vendedor`, acrescente `--sem-vendedor` a
`export-csv`. A busca (inclusive por vendedor) e os demais filtros não mudam.
O arquivo ainda pode conter informações sensíveis nas outras colunas; confira
antes de compartilhá-lo.

Use `--sem-valor` para omitir a coluna `valor_centavos`. Pode ser combinado com
`--sem-vendedor` para compartilhar prazos sem preço nem vendedor. As opções
não alteram o catálogo ou o CSV padrão. Se uma coluna incluída contiver um
escape JSON com Unicode incompleto, a exportação retorna erro sem emitir
uma planilha parcial nem alterar o arquivo original.

## Onde os dados ficam

Por padrão, o catálogo é armazenado em:

```text
~/.gx-garantias/compras.json
```

É possível configurar outro caminho local usando a variável de ambiente `GX_WARRANTY_CATALOG`. O arquivo é criado com permissões restritas em sistemas compatíveis. Não envie catálogos reais ao GitHub; eles podem conter informações pessoais e comerciais.

O JSON aceita até 1 MB em UTF-8 válido. O caminho precisa apontar para um arquivo regular: pastas e pipes nomeados não são catálogos e são recusados na leitura. Se a leitura detectar bytes inválidos,
consultas e alterações falham sem sobrescrever o catálogo original. O descritor é conferido antes e depois da leitura (tamanho, identidade, vínculos, modo e datas de modificação/alteração); se houver diferença detectável, consultas, backup e alterações falham sem publicar dados e podem ser repetidos. Campos JSON duplicados em qualquer objeto (inclusive nomes equivalentes por escapes Unicode) também são recusados antes de consultas, backup ou alterações; o arquivo ambíguo permanece intacto, para correção consciente de qual valor manter.
Se o arquivo tiver campos desconhecidos na raiz ou em uma compra, as consultas
continuam disponíveis. Os comandos de escrita recusam a alteração para não
descartar esses dados ao regravar o catálogo.

Os comandos de escrita (`add`, `edit`, `remove`, `attach`, `detach`) usam uma trava no diretório ao lado do JSON para não sobrescrever atualizações de outro terminal. Se o catálogo estiver em uso, o comando falha sem gravar; aguarde e tente de novo. Consultas e exportações não exigem a trava; se uma substituição concorrente invalidar os metadados do descritor durante a leitura, repita o comando. Use um único caminho para o catálogo, em disco local. Edições e a simulação de remoção recusam segmentos de caminho `..` antes da normalização: um diretório anterior inexistente ou um link simbólico poderia redirecionar a gravação a outro catálogo. Indique o caminho direto do arquivo; consultas e backup mantêm o comportamento anterior. A validação para edição e as operações de escrita recusam catálogos com múltiplos links físicos (hard links): substituir apenas um nome deixaria o outro com a versão antiga, inclusive com comprovantes removidos nesta versão. Consultas e backup ainda podem ler esses arquivos; preserve uma cópia independente usando `backup` em destino novo e use essa cópia para edição. A operação não apaga aliases ou cópias antigas. Antes de publicar uma atualização, o escritor compara os bytes (ou a ausência) do catálogo com a leitura original e recusa alterações externas detectadas, inclusive criação ou remoção durante a operação. O temporário é limpo e a versão externa é preservada. A conferência não é uma comparação e troca atômica: a trava não coordena versões antigas, edição manual do JSON ou sincronização em rede, e o diretório deve permanecer confiável.

Se o processo for interrompido à força, a pasta vazia `compras.json.lock` (ou `<caminho-do-catálogo>.lock`) pode permanecer. Só remova essa pasta depois de confirmar que nenhum processo está usando o catálogo. Preserve o arquivo JSON.

## API de biblioteca

```js
import {
  addPurchase, listWarranties, summarizeWarranties,
} from './src/catalog.js';

const catalog = addPurchase([], {
  id: 'item-1',
  product: 'Notebook de teste',
  seller: 'Loja Fictícia',
  purchaseDate: '2026-11-01',
  warrantyDays: 365,
  priceCents: 250000,
});
console.log(listWarranties(catalog));
console.log(summarizeWarranties(catalog));
```

Funções de mutação retornam **novos arrays**, sem alterar a lista original. A API rejeita listas com posições vazias: passe uma lista de compras sem lacunas. A compatibilidade da função antiga `daysUntilWarrantyExpires` foi mantida.

## Qualidade

```bash
npm test
```

O GitHub Actions executa os testes em pushes e pull requests. A branch principal permanece intacta até revisão e merge autorizado.

## Backup e recuperação (v0.1.1)

`node src/cli.js backup DESTINO` copia os bytes exatos de um catálogo existente e
válido, incluindo anexos, para um arquivo novo em uma pasta local já existente.
O catálogo original não é modificado. A cópia é publicada apenas depois da escrita
completa e sincronização do arquivo, sem substituir qualquer destino existente.
O arquivo novo tem modo 0600 em sistemas POSIX. A publicação usa hard link na
mesma pasta; sistemas de arquivos sem suporte recusam o comando.

Para recuperar, aponte `GX_WARRANTY_CATALOG` para a cópia e execute `validate`,
`list` ou `extract-receipt`. Preserve essa cópia antes de executar comandos
de edição. Em caso de versão incompatível, volte a usar a versão anterior do
código; o formato JSON schema 1 não mudou. Não substitua o catálogo ativo
enquanto houver processos utilizando-o. O backup não é automático e não garante
recuperação após falha física do disco; mantenha cópias independentes em local seguro.

A leitura recusa links simbólicos no componente final do caminho do catálogo;
use pastas sob controle do usuário. Não há defesa contra alterações maliciosas
em diretórios-pai nem garantia de durabilidade do diretório após perda de energia.
A validação de backup preserva campos adicionais em vez de descartá-los;
edições continuam recusando campos opacos. A cópia é rejeitada se a leitura detectar alteração no arquivo, inclusive em caso de substituição concorrente; repita o comando. A conferência de metadados não constitui snapshot transacional contra editores externos e depende do sistema de arquivos e de diretórios confiáveis.

## Candidato de distribuição e medição

A versão 0.1.1 pode ser empacotada **para validação interna**, sem publicação e sem
incluir dados, anexos, dependências instaladas ou credenciais:

```sh
python3 scripts/package.py garantias-compras-0.1.1.zip
python3 scripts/verify-package.py
node scripts/benchmark.mjs
```

O segundo comando verifica duas compilações do ZIP, manifesto SHA-256 e fluxo de
cadastro, anexo, backup e recuperação no pacote extraído. O empacotador recusa
arquivos não regulares, links simbólicos, múltiplos links físicos e alterações
detectadas por comparação de identidade e metadados no início e fim da leitura.
Cada fonte está limitada a 2.000.000 bytes; todo o conjunto é reconferido
antes de publicar o ZIP temporário completo, com CRC verificado. A publicação
usa link físico exclusivo, não substitui o destino e exige suporte a links
físicos no sistema de arquivos do destino.
Essas verificações não bloqueiam escritores externos nem garantem um snapshot
atômico do projeto; use diretórios de trabalho confiáveis. O terceiro mede a
mediana de cinco amostras após aquecimento, incluindo leitura, resumo e CSV com
dados fictícios. No Linux/Node 24.24.0 em ambiente compartilhado de teste,
mediram-se 1,69 ms/100, 12,73 ms/1.000 e 32,63 ms/3.000 registros. Esses números
não são garantia de desempenho em outros ambientes. A CI repete os comandos
com Node 22; a aplicação não depende de Python, usado apenas no empacotamento.

## Segurança e privacidade

Erros por identificador inexistente, cadastro repetido ou catálogo inválido não exibem o identificador em STDERR. A saída de consulta textual e CSV substitui controles C0/C1, DEL, controles de direção bidirecional e separadores Unicode de linha/parágrafo por espaços, sem modificar o catálogo. A consulta JSON mantém os valores originais, escapando esses controles (o leitor que decodifica o JSON precisa tratar a apresentação). Caracteres de junção usados em escritas e emojis são preservados; isso não garante que todos os textos sejam visualmente inequívocos. No CSV, a limpeza antecede a proteção de fórmulas; a confirmação de cadastro utiliza o identificador normalizado. Relatórios bem-sucedidos ainda podem conter dados pessoais, portanto não compartilhe saídas sem revisão.

Armazene recibos e dados reais apenas em ambiente controlado. Não há criptografia em repouso, contas de usuário ou backup automático. Evite sincronizar o JSON com repositórios públicos.

## Licença

Ainda não definida.

## Documentação para manutenção

O [guia de validação](docs/GUIA_DE_VALIDACAO.md) contém testes de regressão, pontos críticos e critérios para revisar a próxima alteração.
A função de compatibilidade `daysUntilWarrantyExpires` exige uma data atual válida (`Date`) e rejeita resultados que ultrapassariam os limites de data do JavaScript, em vez de devolver um prazo inválido.
Os campos `id`, `product` e `seller` devem ser strings; `receiptNote` pode ser omitido, mas, quando presente, também deve ser texto. Objetos e arrays não são mais convertidos silenciosamente para valores como `[object Object]`.

## Código e roteiro de estudo

Como deve se comportar um vencimento no próprio dia ao calcular dias restantes? O [guia de engenharia reversa](docs/ENGENHARIA_REVERSA.md) reúne o mapa dos módulos e uma pergunta técnica baseada no projeto.

Mantido por [João Junior](https://github.com/juniordev830).


## Repetir uma consulta pela data

`list`, `expiring`, `summary` e `export-csv` aceitam
`--as-of AAAA-MM-DD`. Sem a opção, usam a data UTC atual.
Use `expiring --by-day` para ver apenas a quantidade de garantias que vence em cada dia, em ordem de vencimento. A janela inclui a data de referência e o último dia; sem a opção, a lista continua detalhada por compra.
Para usar a contagem em scripts, execute
`node src/cli.js expiring 60 --as-of 2026-12-01 --by-day-json`.
A saída contém apenas `vencimento` e `quantidade` para cada dia com garantias,
sem nomes, valores ou notas. Sem vencimentos na janela, retorna `[]`.
Use apenas uma das opções `--by-day` ou `--by-day-json` por consulta.
Para restringir antes de agrupar, informe os dias e uma busca por produto,
vendedor ou ID, por exemplo:
`node src/cli.js expiring 30 teclado --as-of 2026-12-01 --by-day-json`.
O JSON mantém só a data de vencimento e a quantidade das compras compatíveis.

Você pode aplicar ao CSV os mesmos filtros de status e busca da listagem:

```sh
node src/cli.js list expiring teclado --as-of 2026-12-01
node src/cli.js summary --as-of 2026-12-01
node src/cli.js export-csv expiring teclado --as-of 2026-12-01 > garantias.csv
```

Em `list` e `export-csv`, use `--within-days DIAS` para mudar a janela de
vencimento usada na classificação (padrão: 30 dias). A janela aceita de
0 a 3650 dias, inclui a data de referência e o último dia, e não altera
a data de vencimento cadastrada:

```sh
node src/cli.js export-csv expiring --within-days 60 --as-of 2026-12-01 > garantias.csv
```

O `summary` aceita os mesmos filtros de status e busca (ID, produto ou
vendedor), além de `--within-days`. As contagens, o investimento e o próximo
vencimento refletem somente a seleção. Por exemplo:

```sh
node src/cli.js summary expiring "Loja Exemplo" --within-days 60 --as-of 2026-12-01
```

Sem filtros, o resumo continua abrangendo todas as compras, com a janela
padrão de 30 dias.

Se a busca começar com `--`, coloque-a depois do separador `--` para
que seja interpretada como texto literal, por exemplo
`node src/cli.js list all -- --modelo`. Informe as opções antes do separador.
Uma opção desconhecida gera erro em vez de um relatório vazio.

Na listagem detalhada, quebras de linha em produto ou vendedor aparecem
como espaços para manter uma compra por linha.

Para uma consulta retrospectiva, acrescente `--only-purchased` a `list`,
`expiring`, `summary` ou `export-csv`. A consulta exclui compras posteriores
à data de referência, mas inclui as feitas no próprio dia. Sem essa opção,
as compras futuras continuam sendo exibidas de acordo com os demais filtros.

Use `--expires-between INICIO FIM` em `list`, `expiring`, `summary` ou
`export-csv` para selecionar uma faixa de datas de vencimento, inclusive
nas duas extremidades, no formato AAAA-MM-DD. As datas são civis UTC.
A faixa é uma seleção adicional: não redefine a classificação por status
nem a janela de `expiring`; combine com `--within-days` ou o número de
dias de `expiring` quando necessário.

```sh
node src/cli.js list all --expires-between 2026-12-31 2027-01-31 --as-of 2026-12-31
node src/cli.js summary --expires-between 2026-12-31 2027-01-31 --somente-contagens --json
node src/cli.js expiring 60 --expires-between 2026-12-31 2027-01-31 --as-of 2026-12-31 --by-day-json
```

Intervalo invertido, data inválida e opção repetida são recusados sem
escrever no catálogo. A API JavaScript usa a opção
`expiresBetween: ['2026-12-31', '2027-01-31']` nos três relatórios.
Uma faixa de um único dia também é válida.

A consulta usa os cadastros atuais, não restaura o histórico de edições.
O JSON não é alterado, e o CSV não inclui notas de comprovantes.
Veja a [especificação](docs/specs/001-data-de-referencia.md).


Para usar o resumo em scripts, acrescente `--json` ao comando `summary`.
Por padrão, a saída usa os mesmos filtros do resumo em texto e inclui contagens, investimento
total em centavos (`totalPriceCents`) e o próximo vencimento (`nextExpiration`,
ou `null` se não houver), sem nomes de produtos, lojas ou notas. A consulta não
altera o catálogo. Sem `--json`, a saída continua em texto.
