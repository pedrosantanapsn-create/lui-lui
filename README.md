# Site Liu e Lui Semijoias

Este repositório guarda o site da loja em dois ramos:

- **gh-pages**: o site e o painel da loja (HTML, CSS e JavaScript). É o que está publicado em
  https://pedrosantanapsn-create.github.io/lui-lui/
- **main** (este ramo): apenas o apoio ao site:
  - `.github/workflows/acorda-banco.yml`: rotina que usa o banco quatro vezes ao dia para ele não ser pausado;
  - `.github/workflows/vigia-site.yml`: rotina que confere de hora em hora se o site, o banco e o frete respondem;
  - `INCIDENTE.md`: o que fazer quando algo der errado;
  - `supabase/functions/frete/`: função de servidor que consulta a SuperFrete (cotação e etiqueta).

A primeira versão do site, um servidor Node hospedado no Render, foi retirada em dezembro de 2026.
Nenhuma senha, chave ou token deve ser gravado neste repositório: segredos ficam nas configurações
do Supabase.
