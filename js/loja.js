/* =====================================================================
   LIU E LUI SEMIJOIAS
   O catálogo e as regras de frete vêm do banco (Supabase), alimentados
   pelo painel da loja. Aqui dentro: montagem dos cards, filtro por
   categoria, sacola, frete por CEP e envio do pedido pelo WhatsApp.

   A sacola fica só no navegador da cliente. Nada é cobrado pelo site:
   o pedido vira uma mensagem de WhatsApp e a loja confirma por lá.

   As chaves abaixo são públicas de propósito. Com elas só dá para LER
   o que está publicado — quem decide isso são as regras do banco.
   ===================================================================== */
(function () {
  "use strict";

  var WHATSAPP  = "5519993864890";
  var URL_BANCO = "https://usgguljynvqorgzmaokh.supabase.co";
  var CHAVE     = "sb_publishable_iX1zDJp44BpBbcFseJxztQ_KX8HWhU5";
  var CHAVE_ENTREGA = "liuelui-entrega";
  var CHAVE_SACOLA  = "liuelui-sacola";
  var MAX_POR_PECA  = 9;

  var ROTULOS = {
    brincos: "Brincos", colares: "Colares",
    aneis: "Anéis",     pulseiras: "Pulseiras"
  };

  var el = function (id) { return document.getElementById(id); };

  var grade   = el("gradeProdutos");
  var filtros = el("filtros");
  var aviso   = el("semResultado");
  var vitrine = el("bestScroller");
  var secaoVendidos = el("mais-vendidos");
  var blocoFrete = el("frete");

  var pecas  = [];
  var regras = [];
  var freteLigado = false;
  var gratisAcima = null;
  var entrega = null;   // { cep, cidade, uf, modo: "entrega" | "retirada" }
  var sacola  = [];     // [{ id, qtd }]
  var recadoCep = "";   // mensagem passageira da consulta de CEP
  var modoFrete = "regras";   // "regras" (tabela da loja) ou "superfrete" (transportadora)
  var cotacao = null;   // { chave, estado: "carregando" | "pronto" | "falhou", opcoes: [] }
  var banco = null;     // cliente do banco, guardado ao carregar o catálogo

  /* ------------------------------------------------- utilidades */

  function emReais(v) {
    return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function semAcento(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  }

  function elemento(tag, classe, texto) {
    var e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }

  function guardar(chave, valor) {
    try {
      if (valor === null) localStorage.removeItem(chave);
      else localStorage.setItem(chave, JSON.stringify(valor));
    } catch (e) { /* navegação privada: segue sem lembrar */ }
  }

  function ler(chave) {
    try { return JSON.parse(localStorage.getItem(chave) || "null"); }
    catch (e) { return null; }
  }

  function pecaPorId(id) {
    for (var i = 0; i < pecas.length; i++) if (pecas[i].id === id) return pecas[i];
    return null;
  }

  /* ------------------------------------------------- estoque */

  // Quantas unidades a cliente pode pôr na sacola. Peça sem estoque
  // informado não tem controle: vale só o limite geral.
  function limiteDaPeca(id) {
    var p = pecaPorId(id);
    if (p && semPreco(p)) return 0;
    if (!p || p.estoque === null || p.estoque === undefined) return MAX_POR_PECA;
    return Math.max(0, Math.min(MAX_POR_PECA, p.estoque));
  }

  function esgotada(p) { return p.estoque === 0; }

  // Peça cadastrada sem preço não é vendida pelo site: a cliente consulta
  // o valor pelo WhatsApp. Evita pedido de R$ 0,00.
  function semPreco(p) { return !(Number(p.preco) > 0); }

  function emPromocao(p) { return !semPreco(p) && Number(p.preco_antigo) > Number(p.preco); }

  function linkConsulta(p) {
    return "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(
      "Olá! Qual é o valor desta peça? " + p.nome + "\n" + linkDaPeca(p.id));
  }

  // preço atual e, em promoção, o antigo riscado ao lado
  function precoEmElemento(caixa, p) {
    caixa.textContent = "";
    if (semPreco(p)) { caixa.textContent = "Consulte o valor"; return; }
    if (emPromocao(p)) {
      var antigo = elemento("s", "preco-antigo", emReais(p.preco_antigo));
      antigo.setAttribute("aria-label", "De " + emReais(p.preco_antigo));
      caixa.appendChild(antigo);
      caixa.appendChild(document.createTextNode(" "));
    }
    caixa.appendChild(document.createTextNode(emReais(p.preco)));
  }

  /* ------------------------------------------------- favoritas */

  var CHAVE_FAVORITAS = "liuelui-favoritas";
  var favoritas = [];

  function ehFavorita(id) { return favoritas.indexOf(id) !== -1; }

  function pintarCoracoes() {
    document.querySelectorAll(".favorito[data-id]").forEach(function (b) {
      var sim = ehFavorita(b.dataset.id);
      b.classList.toggle("ativo", sim);
      b.setAttribute("aria-pressed", sim ? "true" : "false");
      if (b.classList.contains("favorito-texto")) {
        b.textContent = sim ? "♥ Nas suas favoritas" : "♡ Guardar nas favoritas";
      } else {
        b.textContent = sim ? "♥" : "♡";
        b.setAttribute("aria-label", sim ? "Tirar das favoritas" : "Guardar nas favoritas");
      }
    });
    var filtroFav = filtros && filtros.querySelector('[data-categoria="favoritas"]');
    if (filtroFav) filtroFav.hidden = favoritas.length === 0;
  }

  function alternarFavorita(id) {
    var i = favoritas.indexOf(id);
    if (i === -1) favoritas.push(id); else favoritas.splice(i, 1);
    guardar(CHAVE_FAVORITAS, favoritas.length ? favoritas : null);
    // quem está vendo só as favoritas vê a peça sair na hora
    if (filtroAtual.categoria === "favoritas") {
      if (!favoritas.length) escolherCategoria("todos"); else desenharGrade();
    }
    pintarCoracoes();
  }

  function lerFavoritas() {
    var g = ler(CHAVE_FAVORITAS);
    favoritas = Array.isArray(g) ? g.filter(function (id) { return !!pecaPorId(id); }) : [];
  }

  function avisoDeEstoque(p) {
    if (p.estoque === 0) return "Esgotada";
    if (p.estoque === 1) return "Última unidade";
    return "";
  }

  /* ------------------------------------------------- sacola: contas */

  function itemDaSacola(id) {
    for (var i = 0; i < sacola.length; i++) if (sacola[i].id === id) return sacola[i];
    return null;
  }

  function quantidadeTotal() {
    return sacola.reduce(function (s, it) { return s + it.qtd; }, 0);
  }

  function subtotal() {
    return sacola.reduce(function (s, it) {
      var p = pecaPorId(it.id);
      return s + (p ? Number(p.preco) * it.qtd : 0);
    }, 0);
  }

  function regraDeRetirada() {
    return regras.filter(function (r) { return r.escopo === "retirada"; })[0] || null;
  }

  // A regra mais específica ganha: lista de cidades, depois estado,
  // depois a regra geral do Brasil.
  function regraParaDestino(cidade, uf) {
    var c = semAcento(cidade), i, r;
    for (i = 0; i < regras.length; i++) {
      r = regras[i];
      if (r.escopo === "cidades" && (!r.uf || r.uf === uf) &&
          (r.cidades || []).some(function (x) { return semAcento(x) === c; })) return r;
    }
    for (i = 0; i < regras.length; i++) {
      r = regras[i];
      if (r.escopo === "estado" && r.uf === uf) return r;
    }
    for (i = 0; i < regras.length; i++) {
      if (regras[i].escopo === "brasil") return regras[i];
    }
    return null;
  }

  // Frete do pedido inteiro: um valor só, não importa quantas peças.
  // Devolve null quando não há CEP informado ou a loja não entrega lá.
  function fretePedido() {
    if (!freteLigado || !entrega) return null;
    if (entrega.modo === "retirada") {
      var ret = regraDeRetirada();
      return ret ? { valor: 0, retirada: true, regra: ret } : null;
    }
    if (modoFrete === "superfrete") {
      var op = opcaoEscolhida();
      if (!op) return null;
      var semCusto = gratisAcima !== null && subtotal() >= gratisAcima;
      return { valor: semCusto ? 0 : op.valor, gratis: semCusto, servico: op.id, nome: op.nome,
               regra: { rotulo: op.nome, prazo: op.prazo } };
    }
    var regra = regraParaDestino(entrega.cidade, entrega.uf);
    if (!regra) return null;
    var gratis = gratisAcima !== null && subtotal() >= gratisAcima;
    return { valor: gratis ? 0 : Number(regra.valor), gratis: gratis, regra: regra };
  }

  // numero: número do pedido registrado no painel (ou null, se o registro
  // falhou). dados: o que a cliente preencheu, para a loja não precisar
  // perguntar de novo.
  /* ------------------------------------------------- cotação na transportadora */

  // A cotação depende do CEP e do que está na sacola (o peso muda o preço).
  function chaveDaCotacao() {
    return entrega.cep + "|" + sacola.map(function (it) { return it.id + "x" + it.qtd; }).sort().join(",");
  }

  function opcaoEscolhida() {
    if (!cotacao || cotacao.estado !== "pronto" || !cotacao.opcoes.length) return null;
    // com frete grátis quem paga é a loja: vale sempre a opção mais barata
    if (gratisAcima !== null && sacola.length && subtotal() >= gratisAcima) return cotacao.opcoes[0];
    for (var i = 0; i < cotacao.opcoes.length; i++) {
      if (cotacao.opcoes[i].id === entrega.servico) return cotacao.opcoes[i];
    }
    return cotacao.opcoes[0];   // a mais barata
  }

  // Pede a cotação quando o CEP ou a sacola mudam. Quando a resposta chega,
  // redesenha tudo; como a chave já é a mesma, não pede de novo.
  function garantirCotacao() {
    if (modoFrete !== "superfrete" || !freteLigado || !banco || !entrega || entrega.modo !== "entrega") return;
    var chave = chaveDaCotacao();
    if (cotacao && cotacao.chave === chave) return;
    cotacao = { chave: chave, estado: "carregando", opcoes: [] };

    var itens = sacola.map(function (it) { return { id: it.id, qtd: it.qtd }; });
    Promise.resolve(banco.functions.invoke("frete", { body: { acao: "cotar", cep: entrega.cep, itens: itens } }))
      .then(function (r) {
        var lista = r && !r.error && r.data && Array.isArray(r.data.opcoes) ? r.data.opcoes : [];
        return lista;
      }, function () { return []; })
      .then(function (lista) {
        if (!cotacao || cotacao.chave !== chave) return;   // já mudou de CEP ou de sacola
        cotacao = { chave: chave, estado: lista.length ? "pronto" : "falhou", opcoes: lista };
        atualizarTudo();
      });
  }

  function mensagemDoPedido(numero, dados) {
    var linhas = [numero ? "Olá! Fiz o pedido nº " + numero + " pelo site:" : "Olá! Quero fazer este pedido:", ""];
    sacola.forEach(function (it) {
      var p = pecaPorId(it.id);
      if (p) linhas.push(it.qtd + "x " + p.nome + " — " + emReais(Number(p.preco) * it.qtd));
    });
    linhas.push("");

    var f = fretePedido();
    if (f && f.retirada) {
      linhas.push("Total: " + emReais(subtotal()));
      linhas.push("Vou retirar na loja.");
    } else if (f) {
      linhas.push("Subtotal: " + emReais(subtotal()));
      linhas.push("Entrega para " + entrega.cidade + "/" + entrega.uf + " (CEP " + entrega.cep + "): " +
                  (f.nome ? f.nome + ", " : "") +
                  (f.valor === 0 ? "frete grátis" : "frete " + emReais(f.valor)));
      linhas.push("Total: " + emReais(subtotal() + f.valor));
    } else {
      linhas.push("Total: " + emReais(subtotal()));
    }

    if (dados) {
      linhas.push("");
      linhas.push("Nome: " + dados.nome);
      if (dados.endereco) linhas.push("Endereço: " + dados.endereco);
      if (dados.observacao) linhas.push("Observação: " + dados.observacao);
    }
    return linhas.join("\n");
  }

  /* ------------------------------------------------- sacola: ações */

  function mudarQuantidade(id, qtd) {
    var it = itemDaSacola(id);
    qtd = Math.min(qtd, limiteDaPeca(id));
    if (qtd <= 0) {
      sacola = sacola.filter(function (x) { return x.id !== id; });
    } else if (it) {
      it.qtd = qtd;
    } else {
      sacola.push({ id: id, qtd: qtd });
    }
    guardar(CHAVE_SACOLA, sacola.length ? sacola : null);
    atualizarTudo();
  }

  // Ao carregar: joga fora o que não está mais publicado ou esgotou, e
  // reduz a quantidade ao que a loja ainda tem. Preço e nome sempre vêm
  // do banco, nunca do que ficou guardado no navegador.
  function reconciliarSacola() {
    var salva = ler(CHAVE_SACOLA);
    sacola = [];
    if (Array.isArray(salva)) {
      salva.forEach(function (it) {
        var q = parseInt(it && it.qtd, 10);
        if (it && pecaPorId(it.id) && q > 0 && !itemDaSacola(it.id)) {
          q = Math.min(q, limiteDaPeca(it.id));
          if (q > 0) sacola.push({ id: it.id, qtd: q });
        }
      });
    }
    guardar(CHAVE_SACOLA, sacola.length ? sacola : null);
  }

  /* ------------------------------------------------- telas */

  function atualizarTudo() {
    garantirCotacao();
    atualizarBotoes();
    atualizarBarra();
    desenharSacola();
    mostrarFrete();
  }

  function atualizarBotoes() {
    document.querySelectorAll(".adicionar[data-id]").forEach(function (b) {
      var dentro = !!itemDaSacola(b.dataset.id);
      var grande = b.classList.contains("peca-adicionar");
      var peca = pecaPorId(b.dataset.id);
      if (peca && esgotada(peca) && !dentro) {
        b.disabled = true;
        b.classList.remove("na-sacola");
        b.textContent = "Esgotada";
        b.setAttribute("aria-pressed", "false");
        return;
      }
      b.disabled = false;
      b.classList.toggle("na-sacola", dentro);
      b.textContent = dentro ? (grande ? "Na sacola · ver sacola" : "Na sacola")
                             : (grande ? "Adicionar à sacola" : "Adicionar");
      b.setAttribute("aria-pressed", dentro ? "true" : "false");
    });
  }

  function atualizarBarra() {
    var barra = el("sacolaBarra");
    if (!barra) return;
    var n = quantidadeTotal();
    barra.hidden = n === 0;
    document.body.classList.toggle("com-sacola", n > 0);
    if (n > 0) {
      el("sacolaResumo").textContent = (n === 1 ? "1 peça" : n + " peças") + " · " + emReais(subtotal());
    }
  }

  function desenharSacola() {
    var lista = el("sacolaItens");
    if (!lista) return;
    lista.textContent = "";

    if (!sacola.length) {
      lista.appendChild(elemento("p", "sacola-vazia", "Sua sacola está vazia. Toque em “Adicionar” nas peças que quiser."));
    }

    sacola.forEach(function (it) {
      var p = pecaPorId(it.id);
      if (!p) return;

      var linha = elemento("div", "sacola-item");
      var img = document.createElement("img");
      img.src = p.foto_url || "img/favicon.png";
      img.alt = "";
      linha.appendChild(img);

      var info = elemento("div", "sacola-info");
      info.appendChild(elemento("div", "sacola-nome", p.nome));
      info.appendChild(elemento("div", "sacola-preco", emReais(Number(p.preco) * it.qtd)));
      if (p.estoque !== null && p.estoque !== undefined && it.qtd >= p.estoque) {
        info.appendChild(elemento("div", "sacola-limite",
          p.estoque === 1 ? "Última unidade" : "Só temos " + p.estoque + " unidades"));
      }

      var qtd = elemento("div", "sacola-qtd");
      var menos = elemento("button", null, "−");
      menos.type = "button";
      menos.setAttribute("aria-label", "Diminuir quantidade de " + p.nome);
      menos.addEventListener("click", function () { mudarQuantidade(it.id, it.qtd - 1); });
      var num = elemento("span", null, String(it.qtd));
      var mais = elemento("button", null, "+");
      mais.type = "button";
      mais.disabled = it.qtd >= limiteDaPeca(it.id);
      mais.setAttribute("aria-label", "Aumentar quantidade de " + p.nome);
      mais.addEventListener("click", function () { mudarQuantidade(it.id, it.qtd + 1); });
      qtd.appendChild(menos); qtd.appendChild(num); qtd.appendChild(mais);
      info.appendChild(qtd);
      linha.appendChild(info);

      var tirar = elemento("button", "sacola-tirar", "Tirar");
      tirar.type = "button";
      tirar.addEventListener("click", function () { mudarQuantidade(it.id, 0); });
      linha.appendChild(tirar);

      lista.appendChild(linha);
    });

    // totais
    var tot = el("sacolaTotais");
    tot.textContent = "";
    var f = fretePedido();

    function linhaTotal(rotulo, valor, forte) {
      var d = elemento("div", "sacola-linha" + (forte ? " forte" : ""));
      d.appendChild(elemento("span", null, rotulo));
      d.appendChild(elemento("span", null, valor));
      tot.appendChild(d);
    }

    if (sacola.length) {
      if (f && !f.retirada) {
        linhaTotal("Subtotal", emReais(subtotal()));
        linhaTotal("Frete", f.valor === 0 ? "Grátis" : emReais(f.valor));
        linhaTotal("Total", emReais(subtotal() + f.valor), true);
      } else {
        linhaTotal("Total", emReais(subtotal()), true);
      }
    }

    el("sacolaEnviar").hidden = !sacola.length;

    // dados da cliente: o endereço só é pedido quando há entrega calculada
    var dados = el("sacolaDados");
    if (dados) {
      dados.hidden = !sacola.length;
      var comEndereco = !!(f && !f.retirada);
      el("pedEndereco").hidden = !comEndereco;
      if (comEndereco) {
        el("pedCidade").textContent = entrega.cidade + "/" + entrega.uf + " · CEP " + entrega.cep;
        if (!el("pedRua").value && entrega.logradouro) el("pedRua").value = entrega.logradouro;
        if (!el("pedBairro").value && entrega.bairro) el("pedBairro").value = entrega.bairro;
      }
    }

    var blocoCep = el("sacolaFrete");
    if (blocoCep) blocoCep.hidden = !freteLigado || !sacola.length;
  }

  /* ------------------------------------------------- frete: telas */

  // O resultado aparece em dois lugares (acima da vitrine e dentro da
  // sacola), sempre com o mesmo conteúdo.
  function mostrarFrete() {
    document.querySelectorAll(".frete-resultado").forEach(function (saida) {
      saida.textContent = "";
      if (!freteLigado) return;

      if (recadoCep) { saida.textContent = recadoCep; return; }
      if (!entrega) return;

      var ret = regraDeRetirada();

      if (entrega.modo === "retirada" && ret) {
        saida.appendChild(elemento("strong", null, "Retirada na loja: grátis"));
        if (ret.prazo) saida.appendChild(document.createTextNode(" · " + ret.prazo));
        saida.appendChild(botaoTroca("Prefiro receber em casa", "entrega"));
        return;
      }

      if (modoFrete === "superfrete") {
        mostrarOpcoesDeEnvio(saida);
        if (ret) saida.appendChild(botaoTroca("Prefiro retirar na loja (grátis)", "retirada"));
        return;
      }

      var regra = regraParaDestino(entrega.cidade, entrega.uf);
      if (!regra) {
        saida.appendChild(document.createTextNode(
          "Ainda não temos entrega para " + entrega.cidade + "/" + entrega.uf +
          ". Chame a gente no WhatsApp para combinar."));
      } else {
        var f = fretePedido();
        var gratisAgora = f && f.gratis && sacola.length > 0;
        saida.appendChild(elemento("strong", null,
          "Entrega para " + entrega.cidade + "/" + entrega.uf + ": " +
          (gratisAgora ? "frete grátis" : emReais(regra.valor))));
        if (regra.prazo) saida.appendChild(document.createTextNode(" · " + regra.prazo));

        if (gratisAcima !== null && !gratisAgora) {
          var falta = gratisAcima - subtotal();
          saida.appendChild(elemento("span", "frete-gratis",
            sacola.length && falta > 0
              ? "Faltam " + emReais(falta) + " para o frete grátis"
              : "Frete grátis em pedidos a partir de " + emReais(gratisAcima)));
        }
      }
      if (ret) saida.appendChild(botaoTroca("Prefiro retirar na loja (grátis)", "retirada"));
    });

    document.querySelectorAll(".cep-campo").forEach(function (c) {
      if (entrega && document.activeElement !== c) c.value = entrega.cep;
    });
  }

  // Lista as opções da transportadora; a cliente toca na que preferir.
  function mostrarOpcoesDeEnvio(saida) {
    saida.appendChild(elemento("strong", null, "Entrega para " + entrega.cidade + "/" + entrega.uf));

    if (!cotacao || cotacao.estado === "carregando") {
      saida.appendChild(elemento("span", "frete-gratis", "Calculando o frete…"));
      return;
    }
    if (cotacao.estado === "falhou") {
      saida.appendChild(elemento("span", "frete-gratis",
        "Não consegui calcular o frete agora. Envie o pedido que combinamos o valor pelo WhatsApp."));
      return;
    }

    var gratisAgora = gratisAcima !== null && sacola.length > 0 && subtotal() >= gratisAcima;
    var escolhida = opcaoEscolhida();
    var lista = elemento("span", "frete-opcoes");
    (gratisAgora ? [escolhida] : cotacao.opcoes).forEach(function (op) {
      var b = elemento("button", "frete-opcao" + (op === escolhida ? " ativa" : ""));
      b.type = "button";
      b.setAttribute("aria-pressed", op === escolhida ? "true" : "false");
      b.appendChild(elemento("b", null, op.nome));
      b.appendChild(document.createTextNode(" " + (gratisAgora ? "grátis" : emReais(op.valor)) +
                                            (op.prazo ? " · " + op.prazo : "")));
      b.addEventListener("click", function () {
        entrega.servico = op.id;
        guardar(CHAVE_ENTREGA, entrega);
        atualizarTudo();
      });
      lista.appendChild(b);
    });
    saida.appendChild(lista);

    if (!sacola.length) {
      saida.appendChild(elemento("span", "frete-gratis", "Valor estimado para uma peça. O frete certo aparece na sacola."));
    } else if (gratisAcima !== null && !gratisAgora) {
      saida.appendChild(elemento("span", "frete-gratis",
        "Faltam " + emReais(gratisAcima - subtotal()) + " para o frete grátis"));
    }
  }

  function botaoTroca(texto, modo) {
    var b = elemento("button", "frete-troca", texto);
    b.type = "button";
    b.addEventListener("click", function () {
      entrega.modo = modo;
      guardar(CHAVE_ENTREGA, entrega);
      atualizarTudo();
    });
    return b;
  }

  function iniciarFrete() {
    document.querySelectorAll(".frete-form").forEach(function (form) {
      var campo = form.querySelector(".cep-campo");
      if (!campo) return;

      // máscara 00000-000 enquanto digita
      campo.addEventListener("input", function () {
        var d = campo.value.replace(/\D/g, "").slice(0, 8);
        campo.value = d.length > 5 ? d.slice(0, 5) + "-" + d.slice(5) : d;
      });

      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var d = campo.value.replace(/\D/g, "");
        if (d.length !== 8) {
          recadoCep = "Digite o CEP com 8 números.";
          mostrarFrete();
          return;
        }
        recadoCep = "Consultando o CEP…";
        mostrarFrete();

        fetch("https://viacep.com.br/ws/" + d + "/json/")
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!j || j.erro || !j.localidade) {
              entrega = null;
              guardar(CHAVE_ENTREGA, null);
              recadoCep = "Não encontrei esse CEP. Confira os números.";
            } else {
              entrega = { cep: d.slice(0, 5) + "-" + d.slice(5), cidade: j.localidade, uf: j.uf, modo: "entrega",
                          logradouro: j.logradouro || "", bairro: j.bairro || "" };
              // CEP novo: a rua e o bairro antigos não valem mais
              if (el("pedRua")) { el("pedRua").value = ""; el("pedBairro").value = ""; }
              guardar(CHAVE_ENTREGA, entrega);
              recadoCep = "";
            }
            atualizarTudo();
          })
          .catch(function () {
            recadoCep = "Não consegui consultar o CEP agora. Envie o pedido que combinamos o frete pelo WhatsApp.";
            atualizarTudo();
          });
      });
    });
  }

  function ativarFrete(config, lista) {
    regras = lista || [];
    gratisAcima = config && config.frete_gratis_acima !== null && config.frete_gratis_acima !== undefined
      ? Number(config.frete_gratis_acima) : null;
    modoFrete = config && config.frete_modo === "superfrete" ? "superfrete" : "regras";
    freteLigado = !!(config && config.frete_ativo) && (regras.length > 0 || modoFrete === "superfrete");

    if (blocoFrete) blocoFrete.hidden = !freteLigado;

    // retoma o CEP da última visita; o valor é recalculado com as regras de hoje
    entrega = null;
    if (freteLigado) {
      var salvo = ler(CHAVE_ENTREGA);
      if (salvo && salvo.cep && salvo.cidade && salvo.uf) entrega = salvo;
    }
    atualizarTudo();
  }

  /* ------------------------------------------------- um card */

  function cartao(p) {
    var art = elemento("article", "pcard");
    art.dataset.categoria = p.categoria;

    // a foto e o nome levam à página da peça
    var moldura = elemento("a", "frame");
    moldura.href = "#peca=" + p.id;
    moldura.setAttribute("aria-label", "Ver " + p.nome);
    var img = document.createElement("img");
    img.src = p.foto_url || "img/favicon.png";
    img.alt = p.nome;
    img.loading = "lazy";
    moldura.appendChild(img);
    var estoqueTxt = avisoDeEstoque(p);
    if (estoqueTxt) {
      moldura.appendChild(elemento("span", "tag tag-estoque" + (esgotada(p) ? " esgotada" : ""), estoqueTxt));
    }
    else if (emPromocao(p)) moldura.appendChild(elemento("span", "tag tag-promo", "Promoção"));
    else if (novidades[p.id]) moldura.appendChild(elemento("span", "tag tag-novidade", "Novidade"));
    if (esgotada(p)) art.classList.add("pcard-esgotada");
    art.appendChild(moldura);

    // coração fica sobre a foto, fora do link, para o toque não abrir a peça
    var coracao = elemento("button", "favorito favorito-card", "♡");
    coracao.type = "button";
    coracao.dataset.id = p.id;
    coracao.addEventListener("click", function () { alternarFavorita(p.id); });
    art.appendChild(coracao);

    var meta = elemento("div", "meta");
    meta.appendChild(elemento("span", "cat", ROTULOS[p.categoria] || p.categoria));
    var titulo = elemento("h3");
    var linkNome = elemento("a", null, p.nome);
    linkNome.href = "#peca=" + p.id;
    titulo.appendChild(linkNome);
    meta.appendChild(titulo);

    var linha = elemento("div", "row");
    var preco = elemento("span", "price");
    precoEmElemento(preco, p);
    linha.appendChild(preco);

    if (semPreco(p)) {
      var consulta = elemento("a", "adicionar", "Consultar");
      consulta.href = linkConsulta(p);
      consulta.target = "_blank";
      consulta.rel = "noopener";
      linha.appendChild(consulta);
    } else {
      var botao = elemento("button", "adicionar", "Adicionar");
      botao.type = "button";
      botao.dataset.id = p.id;
      botao.addEventListener("click", function () {
        // já está na sacola: o toque abre a sacola em vez de somar sem querer
        if (itemDaSacola(p.id)) abrirSacola();
        else mudarQuantidade(p.id, 1);
      });
      linha.appendChild(botao);
    }

    meta.appendChild(linha);
    art.appendChild(meta);
    return art;
  }

  /* ------------------------------------------------- página de uma peça */

  var estadoCatalogo = "carregando";   // "carregando" | "pronto" | "falhou"

  function idDaPeca() {
    var m = /^#peca=(.+)$/.exec(location.hash);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function linkDaPeca(id) {
    return location.origin + location.pathname + "#peca=" + id;
  }

  function trocarFotoDaPeca(url, miniatura) {
    el("pecaFoto").src = url;
    el("pecaMiniaturas").querySelectorAll("button").forEach(function (b) {
      var escolhida = b === miniatura;
      b.classList.toggle("ativa", escolhida);
      b.setAttribute("aria-pressed", escolhida ? "true" : "false");
    });
  }

  function desenharPeca() {
    var id = idDaPeca();
    if (!id || !el("peca")) return;

    var espera = el("pecaEspera"), corpo = el("pecaCorpo"),
        sumiu = el("pecaSumiu"), parecidas = el("pecaParecidas");

    if (estadoCatalogo === "carregando") {
      espera.hidden = false; corpo.hidden = true; sumiu.hidden = true; parecidas.hidden = true;
      return;
    }

    var p = estadoCatalogo === "pronto" ? pecaPorId(id) : null;
    espera.hidden = true;
    corpo.hidden = !p;
    sumiu.hidden = !!p;
    parecidas.hidden = true;
    if (!p) return;

    document.title = p.nome + " | Liu e Lui Semijoias";

    el("pecaCat").textContent = ROTULOS[p.categoria] || p.categoria;
    el("pecaNome").textContent = p.nome;
    precoEmElemento(el("pecaPreco"), p);
    var est = el("pecaEstoque");
    est.textContent = avisoDeEstoque(p);
    est.hidden = !est.textContent;
    est.classList.toggle("esgotada", esgotada(p));

    var desc = el("pecaDescricao");
    desc.textContent = p.descricao || "";
    desc.hidden = !p.descricao;

    // fotos: a principal primeiro, depois as extras
    var fotos = [p.foto_url || "img/favicon.png"].concat(p.fotos_extras || []);
    var foto = el("pecaFoto");
    foto.alt = p.nome;
    var minis = el("pecaMiniaturas");
    minis.textContent = "";
    minis.hidden = fotos.length < 2;
    fotos.forEach(function (url, i) {
      var b = elemento("button");
      b.type = "button";
      b.setAttribute("aria-label", "Foto " + (i + 1) + " de " + fotos.length);
      var im = document.createElement("img");
      im.src = url; im.alt = ""; im.loading = "lazy";
      b.appendChild(im);
      b.addEventListener("click", function () { trocarFotoDaPeca(url, b); });
      minis.appendChild(b);
    });
    trocarFotoDaPeca(fotos[0], minis.firstChild);

    var botao = el("pecaAdicionar");
    botao.dataset.id = p.id;
    botao.hidden = semPreco(p);
    var consultar = el("pecaConsultar");
    consultar.hidden = !semPreco(p);
    consultar.href = linkConsulta(p);
    el("pecaFavorito").dataset.id = p.id;

    el("pecaDuvida").href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(
      "Olá! Tenho uma dúvida sobre esta peça: " + p.nome +
      (semPreco(p) ? "" : " (" + emReais(p.preco) + ")") + "\n" + linkDaPeca(p.id));
    el("pecaCopiado").textContent = "";

    // até 4 peças da mesma categoria
    var outras = pecas.filter(function (x) { return x.categoria === p.categoria && x.id !== p.id; }).slice(0, 4);
    var gradeOutras = el("pecaParecidasGrade");
    gradeOutras.textContent = "";
    outras.forEach(function (x) { gradeOutras.appendChild(cartao(x)); });
    gradeOutras.style.gridTemplateColumns =
      outras.length < 4 ? "repeat(" + outras.length + ", minmax(0, 300px))" : "";
    parecidas.hidden = outras.length === 0;

    atualizarBotoes();
    pintarCoracoes();
  }

  function iniciarPeca() {
    if (!el("peca")) return;

    el("pecaFavorito").addEventListener("click", function () {
      if (this.dataset.id) alternarFavorita(this.dataset.id);
    });

    el("pecaAdicionar").addEventListener("click", function () {
      var id = this.dataset.id;
      if (!id) return;
      if (itemDaSacola(id)) abrirSacola();
      else mudarQuantidade(id, 1);
    });

    el("pecaCompartilhar").addEventListener("click", function () {
      var id = idDaPeca(), p = id && pecaPorId(id);
      if (!p) return;
      var link = linkDaPeca(id), aviso = el("pecaCopiado");
      // no celular abre o menu de compartilhar; no computador copia
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        navigator.share({ title: p.nome + " | Liu e Lui", url: link }).catch(function () {});
        return;
      }
      var copiar = navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(link)
        : Promise.reject();
      copiar.then(function () { aviso.textContent = "Link copiado."; },
                  function () { aviso.textContent = link; });
    });

    window.addEventListener("hashchange", desenharPeca);
    desenharPeca();
  }

  /* ------------------------------------------------- sacola: abrir/fechar */

  function abrirSacola() {
    var d = el("sacola");
    if (d && !d.open) d.showModal();
  }

  /* ------------------------------------------------- enviar o pedido */

  function erroPedido(texto, campo) {
    el("pedErro").textContent = texto;
    if (campo) campo.focus();
    return null;
  }

  function cpfValido(c) {
    if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
    for (var t = 9; t < 11; t++) {
      var soma = 0;
      for (var i = 0; i < t; i++) soma += Number(c[i]) * (t + 1 - i);
      if ((soma * 10) % 11 % 10 !== Number(c[t])) return false;
    }
    return true;
  }

  function lerDadosDaCliente() {
    var nome = el("pedNome").value.trim();
    var tel = el("pedTelefone").value.replace(/\D/g, "");
    if (nome.length < 2) return erroPedido("Escreva o seu nome.", el("pedNome"));
    if (tel.length < 10 || tel.length > 11) return erroPedido("Escreva o seu WhatsApp com DDD.", el("pedTelefone"));

    var dados = { nome: nome, telefone: tel, observacao: el("pedObs").value.trim(), endereco: "" };
    var f = fretePedido();
    var envio = { modo: "combinar" };
    if (f && f.retirada) {
      envio.modo = "retirada";
    } else if (f) {
      var rua = el("pedRua").value.trim(), num = el("pedNumero").value.trim(),
          comp = el("pedComplemento").value.trim(), bairro = el("pedBairro").value.trim();
      if (!rua) return erroPedido("Escreva a rua da entrega.", el("pedRua"));
      if (!num) return erroPedido("Escreva o número da casa ou do prédio.", el("pedNumero"));
      if (!bairro) return erroPedido("Escreva o bairro.", el("pedBairro"));
      // a transportadora só aceita etiqueta com nome e sobrenome
      if (nome.split(/\s+/).filter(function (p) { return p.length > 1; }).length < 2) {
        return erroPedido("Para a entrega, escreva o nome completo (nome e sobrenome).", el("pedNome"));
      }
      var cpf = el("pedCpf").value.replace(/\D/g, "");
      if (!cpfValido(cpf)) return erroPedido("Confira o CPF: ele precisa ter 11 números válidos.", el("pedCpf"));
      dados.cpf = cpf;
      envio = { modo: "entrega", cep: entrega.cep, cidade: entrega.cidade, uf: entrega.uf,
                logradouro: rua, numero: num, complemento: comp, bairro: bairro };
      if (f.servico) envio.servico = f.servico;
      dados.endereco = rua + ", " + num + (comp ? " (" + comp + ")" : "") + " — " + bairro + ", " +
                       entrega.cidade + "/" + entrega.uf + ", CEP " + entrega.cep;
    } else if (entrega && entrega.modo === "entrega") {
      envio.cep = entrega.cep; envio.cidade = entrega.cidade; envio.uf = entrega.uf;
    }
    el("pedErro").textContent = "";
    return { dados: dados, envio: envio };
  }

  function mostrarFeito(numero, mensagem) {
    el("feitoTitulo").textContent = numero ? "Pedido nº " + numero + " registrado" : "Falta só enviar";
    el("feitoTexto").textContent = numero
      ? "Agora envie a mensagem pelo WhatsApp para a loja confirmar e combinar o pagamento."
      : "Não consegui registrar o pedido no sistema, mas ele já está escrito: envie pelo WhatsApp que a loja atende do mesmo jeito.";
    el("feitoWhats").href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(mensagem);
    document.querySelector("#sacola .sacola-corpo").hidden = true;
    el("sacolaPe").hidden = true;
    el("sacolaFeito").hidden = false;
    el("feitoWhats").focus();
  }

  function voltarDaConfirmacao() {
    document.querySelector("#sacola .sacola-corpo").hidden = false;
    el("sacolaPe").hidden = false;
    el("sacolaFeito").hidden = true;
  }

  function enviarPedido() {
    var lido = lerDadosDaCliente();
    if (!lido || !sacola.length) return;
    // campo-isca preenchido: é robô. Nada é enviado.
    if (el("pedSite") && el("pedSite").value) return;

    var botao = el("sacolaEnviar");
    botao.disabled = true;
    botao.textContent = "Registrando…";

    var itens = sacola.map(function (it) { return { id: it.id, qtd: it.qtd }; });
    var cliente = { nome: lido.dados.nome, telefone: lido.dados.telefone, observacao: lido.dados.observacao };
    if (lido.dados.cpf) cliente.cpf = lido.dados.cpf;
    var registro;
    if (!banco) {
      registro = Promise.resolve({ error: true });
    } else if (lido.envio.servico) {
      // frete da transportadora: o servidor confere o valor antes de gravar
      registro = banco.functions.invoke("frete", {
        body: { acao: "pedido", cliente: cliente, itens: itens, entrega: lido.envio } });
    } else {
      registro = banco.rpc("criar_pedido", { p_cliente: cliente, p_itens: itens, p_entrega: lido.envio });
    }

    Promise.resolve(registro)
      .then(function (r) { return r && !r.error && r.data ? r.data.numero : null; }, function () { return null; })
      .then(function (numero) {
        // a mensagem é montada antes de esvaziar a sacola
        var mensagem = mensagemDoPedido(numero, lido.dados);
        mostrarFeito(numero, mensagem);
        if (numero) {
          sacola = [];
          guardar(CHAVE_SACOLA, null);
          el("pedObs").value = "";
          atualizarBotoes();
          atualizarBarra();
        }
        botao.disabled = false;
        botao.textContent = "Enviar pedido";
      });
  }

  function iniciarSacola() {
    var d = el("sacola");
    if (!d) return;
    el("sacolaEnviar").addEventListener("click", enviarPedido);
    el("sacolaDados").addEventListener("submit", function (ev) { ev.preventDefault(); enviarPedido(); });
    el("feitoFechar").addEventListener("click", function () { d.close(); });
    el("sacolaDados").addEventListener("input", function () { el("pedErro").textContent = ""; });
    d.addEventListener("close", function () {
      if (!el("sacolaFeito").hidden) { voltarDaConfirmacao(); desenharSacola(); }
    });
    el("pedTelefone").addEventListener("input", function () {
      var n = this.value.replace(/\D/g, "").slice(0, 11);
      this.value = n.length > 6 ? "(" + n.slice(0, 2) + ") " + n.slice(2, n.length - 4) + "-" + n.slice(-4)
                 : n.length > 2 ? "(" + n.slice(0, 2) + ") " + n.slice(2) : n;
    });
    el("pedCpf").addEventListener("input", function () {
      var n = this.value.replace(/\D/g, "").slice(0, 11);
      this.value = n.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
                    .replace(/\.(\d{3})(\d{1,2})$/, ".$1-$2");
    });
    el("sacolaAbrir").addEventListener("click", abrirSacola);
    el("sacolaFechar").addEventListener("click", function () { d.close(); });
    el("sacolaContinuar").addEventListener("click", function () {
      d.close();
      // "continuar escolhendo" leva de volta às peças, esteja onde estiver
      if (document.body.dataset.abaAtual !== "catalogo") location.hash = "#catalogo";
    });
    // toque fora da caixa fecha
    d.addEventListener("click", function (ev) { if (ev.target === d) d.close(); });
  }

  /* ------------------------------------------------- recados na grade */

  function recado(titulo, texto) {
    var caixa = elemento("div", "recado-catalogo");
    caixa.appendChild(elemento("p", "recado-titulo", titulo));
    caixa.appendChild(elemento("p", null, texto));

    var a = elemento("a", "btn-v", "Falar pelo WhatsApp");
    a.href = "https://wa.me/" + WHATSAPP;
    a.target = "_blank";
    a.rel = "noopener";
    caixa.appendChild(a);

    grade.textContent = "";
    grade.style.gridTemplateColumns = "";
    grade.style.justifyContent = "";
    grade.appendChild(caixa);
    if (filtros) filtros.hidden = true;
    if (blocoFrete) blocoFrete.hidden = true;
    if (aviso) aviso.hidden = true;
    if (secaoVendidos) secaoVendidos.hidden = true;
  }

  /* ------------------------------------------------- desenhar vitrine */

  var filtroAtual = { categoria: "todos", busca: "", ordem: "loja" };
  var novidades = {};   // ids das peças cadastradas há pouco

  // "Novidade" só faz sentido quando é exceção: se quase tudo for novo
  // (catálogo recém-montado), a etiqueta não aparece em nenhuma.
  function marcarNovidades() {
    novidades = {};
    var limite = Date.now() - 21 * 24 * 60 * 60 * 1000;
    var novas = pecas.filter(function (p) { return p.criado_em && new Date(p.criado_em).getTime() > limite; });
    if (novas.length && novas.length <= Math.max(1, Math.floor(pecas.length / 3))) {
      novas.forEach(function (p) { novidades[p.id] = true; });
    }
  }

  function pecasFiltradas() {
    var termo = semAcento(filtroAtual.busca);
    var lista = pecas.filter(function (p) {
      var c = filtroAtual.categoria;
      if (c === "promo") { if (!emPromocao(p)) return false; }
      else if (c === "favoritas") { if (!ehFavorita(p.id)) return false; }
      else if (c !== "todos" && p.categoria !== c) return false;
      return !termo || semAcento(p.nome).indexOf(termo) !== -1;
    });
    // peça sem preço vai sempre para o fim quando a ordem é por valor
    if (filtroAtual.ordem === "menor") lista.sort(function (a, b) {
      return (semPreco(a) - semPreco(b)) || Number(a.preco) - Number(b.preco); });
    if (filtroAtual.ordem === "maior") lista.sort(function (a, b) {
      return (semPreco(a) - semPreco(b)) || Number(b.preco) - Number(a.preco); });
    if (filtroAtual.ordem === "novas") lista.sort(function (a, b) { return new Date(b.criado_em) - new Date(a.criado_em); });
    return lista;
  }

  function desenharGrade() {
    var lista = pecasFiltradas();
    grade.textContent = "";
    lista.forEach(function (p) { grade.appendChild(cartao(p)); });

    // A grade é de 4 colunas. Com uma ou duas peças isso deixaria um vão
    // enorme à direita, como se o site estivesse quebrado; então a grade
    // encolhe e centraliza enquanto houver poucas peças.
    if (lista.length && lista.length < 4) {
      grade.style.gridTemplateColumns = "repeat(" + lista.length + ", minmax(0, 300px))";
      grade.style.justifyContent = "center";
    } else {
      grade.style.gridTemplateColumns = "";
      grade.style.justifyContent = "";
    }
    if (aviso) aviso.hidden = lista.length > 0;
    atualizarBotoes();
    pintarCoracoes();
  }

  function escolherCategoria(c) {
    filtroAtual.categoria = c;
    if (filtros) {
      filtros.querySelectorAll(".filtro").forEach(function (b) {
        b.classList.toggle("ativo", b.dataset.categoria === c);
      });
    }
    desenharGrade();
  }

  // Blocos da página inicial: um por categoria que tem peça, com a foto
  // da primeira peça dela.
  function desenharCategorias() {
    var secao = el("categorias"), caixa = el("categoriasGrade");
    if (!secao || !caixa) return;
    caixa.textContent = "";
    var quantas = 0;
    Object.keys(ROTULOS).forEach(function (c) {
      var doTipo = pecas.filter(function (p) { return p.categoria === c; });
      if (!doTipo.length) return;
      quantas++;
      var a = elemento("a", "categoria-bloco");
      a.href = "#catalogo";
      var img = document.createElement("img");
      img.src = doTipo[0].foto_url || "img/favicon.png";
      img.alt = "";
      img.loading = "lazy";
      a.appendChild(img);
      var legenda = elemento("span", "categoria-legenda");
      legenda.appendChild(elemento("b", null, ROTULOS[c]));
      legenda.appendChild(elemento("small", null, doTipo.length === 1 ? "1 peça" : doTipo.length + " peças"));
      a.appendChild(legenda);
      a.addEventListener("click", function () { escolherCategoria(c); });
      caixa.appendChild(a);
    });
    secao.hidden = quantas < 2;
  }

  function desenhar() {
    marcarNovidades();
    lerFavoritas();
    desenharGrade();
    desenharCategorias();

    // Só mostra o filtro de uma categoria que realmente tem peça. Assim
    // ninguém clica em "Anéis" e encontra a vitrine vazia.
    var existentes = {};
    pecas.forEach(function (p) { existentes[p.categoria] = true; });

    if (filtros) {
      filtros.hidden = false;
      filtros.querySelectorAll(".filtro").forEach(function (b) {
        var c = b.dataset.categoria;
        if (c === "promo") b.hidden = !pecas.some(emPromocao);
        else if (c === "favoritas") b.hidden = favoritas.length === 0;
        else b.hidden = c !== "todos" && !existentes[c];
      });
    }
    // busca e ordenação só ajudam quando há bastante peça
    var ferramentas = el("catalogoFerramentas");
    if (ferramentas) ferramentas.hidden = pecas.length < 6;

    var destaques = pecas.filter(function (p) { return p.destaque; });
    if (vitrine) {
      vitrine.textContent = "";
      destaques.slice(0, 8).forEach(function (p) { vitrine.appendChild(cartao(p)); });
    }
    // sem nenhuma peça marcada, a seção inteira sai do ar em vez de
    // ficar um trilho vazio
    if (secaoVendidos) secaoVendidos.hidden = destaques.length === 0;
    var linkMenu = document.querySelector('a[href="#mais-vendidos"]');
    if (linkMenu && linkMenu.parentElement) {
      linkMenu.parentElement.hidden = destaques.length === 0;
    }
  }

  /* ------------------------------------------------- filtro, busca e ordem */

  function iniciarFiltros() {
    if (filtros) {
      filtros.addEventListener("click", function (ev) {
        var botao = ev.target.closest(".filtro");
        if (botao) escolherCategoria(botao.dataset.categoria);
      });
    }
    var busca = el("buscaCatalogo"), ordem = el("ordemCatalogo");
    if (busca) busca.addEventListener("input", function () { filtroAtual.busca = busca.value; desenharGrade(); });
    if (ordem) ordem.addEventListener("change", function () { filtroAtual.ordem = ordem.value; desenharGrade(); });
  }

  /* ------------------------------------------------- carregar do banco */

  function carregar() {
    if (!grade) return;

    if (!window.supabase) {
      estadoCatalogo = "falhou";
      desenharPeca();
      recado("Não foi possível carregar o catálogo",
             "Atualize a página. Se continuar assim, fale com a gente que mostramos as peças por lá.");
      return;
    }

    var sb = window.supabase.createClient(URL_BANCO, CHAVE);
    banco = sb;

    sb.from("produtos")
      .select("id,nome,categoria,preco,preco_antigo,foto_url,fotos_extras,descricao,estoque,destaque,ordem,criado_em")
      .eq("publicado", true)
      .order("ordem", { ascending: true })
      .order("criado_em", { ascending: false })
      .then(function (r) {
        if (r.error) throw r.error;
        pecas = r.data || [];

        estadoCatalogo = "pronto";

        if (!pecas.length) {
          desenharPeca();
          recado("Estamos atualizando o catálogo",
                 "As peças voltam para cá em breve. Enquanto isso, chame a gente no WhatsApp que mostramos tudo por lá.");
          return;
        }
        desenhar();
        reconciliarSacola();
        atualizarTudo();
        desenharPeca();
        carregarFrete(sb);
      })
      .catch(function () {
        estadoCatalogo = "falhou";
        desenharPeca();
        recado("O catálogo não carregou agora",
               "Pode ser a conexão. Tente de novo em alguns minutos ou fale com a gente pelo WhatsApp.");
      });
  }

  // O frete é um extra: se ele falhar, o catálogo e a sacola continuam
  // funcionando e o pedido segue pelo WhatsApp sem o valor do frete.
  /* ------------------------------------------------- textos da loja */

  // Benefícios, dúvidas, política de troca e dados da empresa vêm do
  // painel. O que a loja não preencheu simplesmente não aparece.
  function mostrarTextosDaLoja(config, temRetirada) {
    config = config || {};

    var itens = [];
    if (config.frete_ativo) itens.push(["Envio para todo o Brasil", "Frete calculado na sacola, pelo seu CEP"]);
    if (temRetirada) itens.push(["Retirada grátis", "Na loja, no Tivoli Shopping"]);
    if (config.garantia_curta) itens.push(["Garantia", config.garantia_curta]);
    if (config.pagamento_curto) itens.push(["Pagamento", config.pagamento_curto]);
    var faixa = el("beneficios"), lista = el("beneficiosLista");
    if (faixa && lista) {
      lista.textContent = "";
      itens.forEach(function (par) {
        var li = elemento("li");
        li.appendChild(elemento("b", null, par[0]));
        li.appendChild(elemento("span", null, par[1]));
        lista.appendChild(li);
      });
      faixa.hidden = itens.length < 2;
    }

    var faq = Array.isArray(config.faq) ? config.faq.filter(function (q) { return q && q.p && q.r; }) : [];
    var caixa = el("duvidasLista");
    if (caixa) {
      caixa.textContent = "";
      faq.forEach(function (q) {
        var d = elemento("details", "duvida");
        d.appendChild(elemento("summary", null, q.p));
        d.appendChild(elemento("p", null, q.r));
        caixa.appendChild(d);
      });
      el("duvidas").hidden = faq.length === 0;
    }

    if (el("trocas")) {
      el("trocasTexto").textContent = config.politica_troca || "";
      el("trocas").hidden = !config.politica_troca;
    }
    // sem conteúdo, o link correspondente some do rodapé
    document.querySelectorAll('a[href="#duvidas"]').forEach(function (a) { a.hidden = faq.length === 0; });
    document.querySelectorAll('a[href="#trocas"]').forEach(function (a) { a.hidden = !config.politica_troca; });

    var empresa = [config.razao_social, config.cnpj ? "CNPJ " + config.cnpj : ""].filter(Boolean).join(" · ");
    if (el("rodapeEmpresa")) {
      el("rodapeEmpresa").textContent = empresa;
      el("rodapeEmpresa").hidden = !empresa;
    }
    if (el("privacidadeQuem")) {
      el("privacidadeQuem").textContent = "Quem cuida dos seus dados é a loja Liu e Lui Semijoias" +
        (empresa ? " (" + empresa + ")" : "") + ", no Tivoli Shopping, em Santa Bárbara d'Oeste/SP.";
    }
    if (config.pagamento_curto && el("rodapePagamento")) {
      el("rodapePagamento").textContent = "Pagamento: " + config.pagamento_curto + ".";
    }
  }

  function carregarFrete(sb) {
    Promise.all([
      sb.from("config_loja").select("frete_ativo,frete_gratis_acima,frete_modo,razao_social,cnpj,garantia_curta,pagamento_curto,politica_troca,faq").limit(1),
      sb.from("frete_regras").select("rotulo,escopo,cidades,uf,valor,prazo,ordem").eq("ativo", true).order("ordem")
    ]).then(function (rs) {
      if (rs[0].error || rs[1].error) return;
      mostrarTextosDaLoja((rs[0].data || [])[0],
        (rs[1].data || []).some(function (r) { return r.escopo === "retirada"; }));
      ativarFrete((rs[0].data || [])[0], rs[1].data);
    }).catch(function () { /* fica sem frete */ });
  }

  function iniciar() {
    iniciarFiltros();
    iniciarFrete();
    iniciarSacola();
    iniciarPeca();
    mostrarTextosDaLoja(null, false);   // estado inicial; os textos chegam com o banco
    carregar();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else {
    iniciar();
  }
})();
