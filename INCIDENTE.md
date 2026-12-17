# O que fazer quando algo der errado

Este roteiro serve para quem cuida do site da Liu e Lui. Ele não substitui a
orientação de um advogado: em caso de vazamento de dados de clientes, procure um.

## 1. Chegou e-mail do GitHub dizendo que uma rotina falhou

| Rotina que falhou | O que quer dizer | O que fazer |
|---|---|---|
| Vigia do site: página da loja | A página não abriu | Abrir o site no celular. Se abrir, foi instabilidade passageira. Se não abrir, conferir https://www.githubstatus.com |
| Vigia do site: catálogo no banco | O banco não respondeu | Entrar em https://supabase.com/dashboard/project/usgguljynvqorgzmaokh. Se aparecer "Project paused", clicar em **Resume project** e aguardar alguns minutos |
| Vigia do site: função de frete | A cotação de frete está fora | O site continua aceitando pedidos; o frete é combinado na conversa. Conferir https://status.supabase.com |
| Acorda o banco | O banco ficou sem uso ou está pausado | Mesmo passo do catálogo |

Uma falha isolada que volta sozinha na hora seguinte não exige ação.

## 2. Suspeita de acesso indevido ao painel

1. Trocar a senha do painel (aba **Conta**).
2. No Supabase, em Authentication > Users, encerrar as sessões do usuário.
3. Conferir na aba **Peças** e na aba **Frete** se algo foi alterado.
4. Anotar data, hora e o que foi visto (ver item 4).

## 3. Suspeita de vazamento de dados de clientes (nome, telefone, endereço, CPF)

1. **Conter**: trocar a senha do painel; no Supabase, gerar novas chaves se houver
   indício de que uma chave secreta vazou; trocar o token da SuperFrete.
2. **Avaliar**: quais dados, de quantas pessoas, de que período.
3. **Comunicar**: se o incidente puder trazer risco ou dano relevante aos clientes,
   a loja (controladora dos dados) deve comunicar a ANPD e as pessoas afetadas em
   até **3 dias úteis** a partir do momento em que souber que dados pessoais foram
   atingidos (Lei nº 13.709/2018, art. 48, e Resolução CD/ANPD nº 15/2024). Para
   agentes de pequeno porte, a Resolução CD/ANPD nº 2/2022 prevê prazo em dobro;
   confirme o enquadramento da loja com o contador ou advogado. O formulário fica
   em https://www.gov.br/anpd (Comunicação de Incidente de Segurança).
4. **Registrar**: guardar o registro do incidente por no mínimo 5 anos, mesmo que
   não tenha sido necessário comunicar a ANPD.

## 4. O que anotar em qualquer incidente

- data e hora em que foi percebido e por quem;
- o que aconteceu e o que foi afetado;
- o que foi feito e quando;
- se houve dado pessoal envolvido, quais e de quantas pessoas.

## 5. Contatos e endereços

- Site: https://pedrosantanapsn-create.github.io/lui-lui/
- Painel: https://pedrosantanapsn-create.github.io/lui-lui/admin.html
- Banco: https://supabase.com/dashboard/project/usgguljynvqorgzmaokh
- SuperFrete: https://web.superfrete.com
- Rotinas automáticas: https://github.com/pedrosantanapsn-create/lui-lui/actions

Nunca anote senhas, chaves ou tokens neste arquivo: o repositório é público.
