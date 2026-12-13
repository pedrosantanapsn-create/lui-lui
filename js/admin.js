// Painel da loja Liu e Lui.
// Este código ficava dentro do admin.html. Foi para um arquivo próprio para
// a página poder proibir qualquer script embutido (ver a política de
// segurança no <head> do admin.html).

// O painel mostra dados de clientes. Se alguma página tentar exibi-lo
// dentro de uma moldura (para enganar quem clica), ele se recusa a abrir.
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location = window.self.location.href; } catch (e) { /* fica escondido */ }
  throw new Error("O painel não abre dentro de outra página.");
}
(function () {
  "use strict";

  // Estas duas chaves são públicas de propósito: elas só permitem o que as
  // regras do banco deixarem. Quem manda é o cadastro de administradores.
  var URL_BANCO = "https://usgguljynvqorgzmaokh.supabase.co";
  var CHAVE     = "sb_publishable_iX1zDJp44BpBbcFseJxztQ_KX8HWhU5";
  var sb = window.supabase.createClient(URL_BANCO, CHAVE);

  var LARG = 900, ALT = 1125;   // 4:5, a moldura do card no site
  var ROTULOS = { brincos: "Brincos", colares: "Colares", aneis: "Anéis", pulseiras: "Pulseiras" };

  var el = function (id) { return document.getElementById(id); };
  var itens = [];               // todas as peças, como vieram do banco
  var config = {};              // configuração do frete, para o resumo
  var emEdicao = null;          // id da peça sendo editada, ou null
  var fotoNova = null;          // blob preparado, se o usuário escolheu foto
  var fotoHerdada = null;       // ao duplicar, a cópia reaproveita a foto
  var extras = [];              // fotos além da principal: { url } já salva ou { blob } nova
  var MAX_EXTRAS = 4;

  function mostrar(caixa, texto, tipo) {
    caixa.textContent = texto || "";
    caixa.className = "aviso" + (texto ? " " + (tipo || "erro") : "");
  }

  function emReais(v) {
    return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function semAcento(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }

  function traduzErro(e) {
    var m = (e && (e.message || e.error_description)) || "Algo deu errado.";
    if (/Invalid login credentials/i.test(m)) return "E-mail ou senha incorretos.";
    if (/Email not confirmed/i.test(m))       return "Confirme o e-mail pelo link que a Supabase enviou e tente de novo.";
    if (/Failed to fetch|NetworkError/i.test(m)) return "Sem conexão com o banco. Verifique a internet.";
    if (/should be different/i.test(m))       return "A senha nova precisa ser diferente da atual.";
    if (/row-level security|violates row-level/i.test(m))
      return "Esta conta ainda não tem permissão para editar o catálogo.";
    return m;
  }

  // ======================================================== entrar / sair

  el("formEntrar").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = el("btnEntrar");
    btn.disabled = true;
    mostrar(el("avisoEntrar"), "");
    sb.auth.signInWithPassword({ email: el("email").value.trim(), password: el("senha").value })
      .then(function (r) { if (r.error) throw r.error; })
      .catch(function (e) { mostrar(el("avisoEntrar"), traduzErro(e)); })
      .finally(function () { btn.disabled = false; });
  });

  el("btnSair").addEventListener("click", function () { sb.auth.signOut(); });

  var usuarioAtual = null;
  sb.auth.onAuthStateChange(function (_evento, sessao) { aplicarSessao(sessao); });
  sb.auth.getSession().then(function (r) { aplicarSessao(r.data.session); });

  function aplicarSessao(sessao) {
    var dentro = !!sessao;
    el("entrar").hidden = dentro;
    el("barra").hidden  = !dentro;
    el("painel").hidden = !dentro;
    // a troca de senha também dispara este evento; só recarrega tudo
    // quando de fato entrou outra pessoa
    var quem = dentro ? sessao.user.email : null;
    if (dentro && quem !== usuarioAtual) {
      el("conta").textContent = "Conectada como " + quem;
      carregar();
      carregarFrete();
      carregarPedidos();
    }
    usuarioAtual = quem;
  }

  // ======================================================== abas

  function irPara(aba) {
    document.querySelectorAll(".aba").forEach(function (b) {
      b.setAttribute("aria-selected", b.dataset.aba === aba ? "true" : "false");
    });
    document.querySelectorAll("[data-painel]").forEach(function (s) {
      s.hidden = s.dataset.painel !== aba;
    });
    try { sessionStorage.setItem("liuelui-aba", aba); } catch (e) {}
    window.scrollTo(0, 0);
  }

  document.querySelectorAll(".aba").forEach(function (b) {
    b.addEventListener("click", function () { irPara(b.dataset.aba); });
  });

  document.querySelectorAll("[data-ir]").forEach(function (b) {
    b.addEventListener("click", function () {
      irPara("pecas");
      if (b.dataset.ir === "nova") abrir(null);
    });
  });

  try {
    var ultima = sessionStorage.getItem("liuelui-aba");
    if (ultima && document.querySelector('[data-painel="' + ultima + '"]')) irPara(ultima);
  } catch (e) {}

  // ======================================================== peças

  function carregar() {
    mostrar(el("avisoPainel"), "");
    return sb.from("produtos").select("*").order("ordem").order("criado_em", { ascending: false })
      .then(function (r) {
        if (r.error) throw r.error;
        itens = r.data || [];
        desenharLista();
        desenharResumo();
      })
      .catch(function (e) {
        mostrar(el("avisoPainel"), traduzErro(e));
        mostrar(el("avisoInicio"), traduzErro(e));
      });
  }

  ["busca", "filtroCategoria", "filtroSituacao"].forEach(function (id) {
    el(id).addEventListener("input", desenharLista);
  });

  function filtrados() {
    var termo = semAcento(el("busca").value.trim());
    var cat = el("filtroCategoria").value;
    var sit = el("filtroSituacao").value;
    return itens.filter(function (it) {
      if (termo && semAcento(it.nome).indexOf(termo) === -1) return false;
      if (cat && it.categoria !== cat) return false;
      if (sit === "site" && !it.publicado) return false;
      if (sit === "escondidas" && it.publicado) return false;
      if (sit === "destaque" && !it.destaque) return false;
      return true;
    });
  }

  function botao(texto, classe, acao) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn pequeno " + classe;
    b.textContent = texto;
    b.addEventListener("click", acao);
    return b;
  }

  function selo(texto, classe) {
    var s = document.createElement("span");
    s.className = "selo " + classe;
    s.textContent = texto;
    return s;
  }

  function desenharLista() {
    var lista = el("lista");
    var mostrados = filtrados();
    lista.textContent = "";

    el("contagem").textContent = itens.length
      ? (mostrados.length === itens.length
          ? itens.length + (itens.length === 1 ? " peça cadastrada" : " peças cadastradas")
          : "Mostrando " + mostrados.length + " de " + itens.length)
      : "";

    if (!mostrados.length) {
      var p = document.createElement("p");
      p.className = "vazio-lista";
      p.textContent = itens.length
        ? "Nenhuma peça com esse filtro."
        : "Nenhuma peça cadastrada ainda. Toque em “+ Nova peça” para começar.";
      lista.appendChild(p);
      return;
    }

    mostrados.forEach(function (it) {
      var linha = document.createElement("div");
      linha.className = "peca" + (it.publicado ? "" : " fora");

      var img = document.createElement("img");
      img.src = it.foto_url || "img/favicon.png";
      img.alt = "";
      linha.appendChild(img);

      var info = document.createElement("div");

      if (!it.publicado) info.appendChild(selo("Escondida", "escondido"));
      if (it.destaque)   info.appendChild(selo("Mais vendidos", "destaque"));
      if (!(Number(it.preco) > 0)) info.appendChild(selo("Sem preço", "semvalor"));
      else if (Number(it.preco_antigo) > Number(it.preco)) info.appendChild(selo("Promoção", "promo"));
      if (it.estoque === 0) info.appendChild(selo("Esgotada", "esgotada"));
      else if (it.estoque === 1) info.appendChild(selo("Última unidade", "ultima"));

      var nome = document.createElement("div");
      nome.className = "nome";
      nome.textContent = it.nome;
      info.appendChild(nome);

      var det = document.createElement("div");
      det.className = "det";
      det.textContent = (ROTULOS[it.categoria] || it.categoria) + " · " + emReais(it.preco) +
        (it.estoque === null || it.estoque === undefined ? "" :
          " · " + (it.estoque === 1 ? "1 unidade" : it.estoque + " unidades"));
      info.appendChild(det);

      var acoes = document.createElement("div");
      acoes.className = "acoes";
      acoes.appendChild(botao("Editar", "vazio", function () { abrir(it); }));
      // baixa rápida, só para quem controla a quantidade desta peça
      if (it.estoque > 0) {
        acoes.appendChild(botao("Vendi uma", "vazio", function () {
          alterar(it, { estoque: it.estoque - 1 });
        }));
      }
      // o atalho mais usado: a peça acabou no estoque, some do site com um toque
      acoes.appendChild(botao(it.publicado ? "Esconder" : "Mostrar no site", "vazio", function () {
        alterar(it, { publicado: !it.publicado });
      }));
      acoes.appendChild(botao(it.destaque ? "Tirar dos mais vendidos" : "Pôr nos mais vendidos", "vazio", function () {
        alterar(it, { destaque: !it.destaque });
      }));
      acoes.appendChild(botao("Duplicar", "vazio", function () { duplicar(it); }));
      if (it.publicado) {
        var copia = botao("Copiar link", "vazio", function () {
          var link = location.href.replace(/admin\.html.*$/, "") + "#peca=" + it.id;
          var feito = function () {
            copia.textContent = "Link copiado";
            setTimeout(function () { copia.textContent = "Copiar link"; }, 1800);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(link).then(feito, function () { prompt("Copie o link da peça:", link); });
          } else {
            prompt("Copie o link da peça:", link);
          }
        });
        acoes.appendChild(copia);
      }
      acoes.appendChild(botao("Apagar", "perigo", function () { apagar(it); }));
      info.appendChild(acoes);

      linha.appendChild(info);
      lista.appendChild(linha);
    });
  }

  function alterar(item, dados) {
    mostrar(el("avisoPainel"), "");
    sb.from("produtos").update(dados).eq("id", item.id)
      .then(function (r) {
        if (r.error) throw r.error;
        return carregar();
      })
      .catch(function (e) { mostrar(el("avisoPainel"), traduzErro(e)); });
  }

  // ======================================================== início (resumo)

  function desenharResumo() {
    var noSite = itens.filter(function (i) { return i.publicado; });
    el("nNoSite").textContent     = noSite.length;
    el("nEscondidas").textContent = itens.length - noSite.length;
    el("nDestaque").textContent   = noSite.filter(function (i) { return i.destaque; }).length;

    var caixa = el("porCategoria");
    caixa.textContent = "";
    Object.keys(ROTULOS).forEach(function (c) {
      var d = document.createElement("div");
      var b = document.createElement("b");
      b.textContent = noSite.filter(function (i) { return i.categoria === c; }).length;
      d.appendChild(b);
      d.appendChild(document.createTextNode(ROTULOS[c]));
      caixa.appendChild(d);
    });

    // lista do que merece atenção
    var avisos = [];
    var pedidosNovos = (pedidos || []).filter(function (p) { return p.status === "novo"; }).length;
    if (pedidosNovos) {
      avisos.push([pedidosNovos + (pedidosNovos === 1 ? " pedido novo esperando" : " pedidos novos esperando") +
                   " na aba Pedidos.", false]);
    }
    if (!noSite.length) {
      avisos.push(["O catálogo está vazio. O site mostra um recado pedindo para a cliente chamar no WhatsApp.", false]);
    }
    var vazias = Object.keys(ROTULOS).filter(function (c) {
      return !noSite.some(function (i) { return i.categoria === c; });
    });
    if (noSite.length && vazias.length) {
      avisos.push(["Sem peças em: " + vazias.map(function (c) { return ROTULOS[c]; }).join(", ") +
                   ". O filtro dessas categorias fica escondido no site.", false]);
    }
    if (noSite.length && !noSite.some(function (i) { return i.destaque; })) {
      avisos.push(["Nenhuma peça marcada em “Mais vendidos”. Essa seção não aparece no site.", false]);
    }
    var semFoto = noSite.filter(function (i) { return !i.foto_url; }).length;
    if (semFoto) avisos.push([semFoto + (semFoto === 1 ? " peça no site está sem foto." : " peças no site estão sem foto."), false]);
    var esgotadas = noSite.filter(function (i) { return i.estoque === 0; }).length;
    if (esgotadas) avisos.push([esgotadas + (esgotadas === 1
      ? " peça no site está esgotada. Ela aparece com o aviso “Esgotada”; se não vai repor, esconda."
      : " peças no site estão esgotadas. Elas aparecem com o aviso “Esgotada”; as que não vai repor, esconda."), false]);
    var gratis = noSite.filter(function (i) { return Number(i.preco) === 0; }).length;
    if (gratis) avisos.push([gratis + (gratis === 1
      ? " peça no site está sem preço. Ela aparece como “Consulte o valor” e não entra na sacola."
      : " peças no site estão sem preço. Elas aparecem como “Consulte o valor” e não entram na sacola."), false]);

    avisos.push([config.frete_ativo
      ? (config.frete_modo === "superfrete" ? "O frete do site é calculado pela SuperFrete." : "O cálculo de frete está ligado no site.")
      : "O cálculo de frete está desligado. O pedido chega sem valor de frete.", !!config.frete_ativo]);

    if (avisos.length === 1 && noSite.length) avisos.unshift(["Catálogo em ordem: todas as categorias têm peça.", true]);

    var ul = el("pendencias");
    ul.textContent = "";
    avisos.forEach(function (a) {
      var li = document.createElement("li");
      var s = document.createElement("span");
      s.className = "sinal" + (a[1] ? " bom" : "");
      li.appendChild(s);
      li.appendChild(document.createTextNode(a[0]));
      ul.appendChild(li);
    });
  }

  // ======================================================== formulário da peça

  el("btnNova").addEventListener("click", function () { abrir(null); });
  el("btnFechar").addEventListener("click", fechar);
  el("btnCancelar").addEventListener("click", fechar);
  el("btnSalvar").addEventListener("click", salvar);

  function abrir(item, comoCopia) {
    emEdicao = item && !comoCopia ? item.id : null;
    fotoNova = null;
    fotoHerdada = comoCopia && item ? item.foto_url : null;
    el("formTitulo").textContent = comoCopia ? "Nova peça (cópia)" : (item ? "Editar peça" : "Nova peça");
    el("nome").value      = item ? item.nome : "";
    el("categoria").value = item ? item.categoria : "brincos";
    el("preco").value     = item ? item.preco : "";
    el("precoAntigo").value = item && item.preco_antigo ? item.preco_antigo : "";
    el("ordem").value     = item ? item.ordem : 0;
    el("pesoG").value     = item && item.peso_g ? item.peso_g : "";
    el("estoque").value   = item && item.estoque !== null && item.estoque !== undefined ? item.estoque : "";
    el("publicado").checked = item ? (comoCopia ? true : item.publicado) : true;
    el("destaque").checked  = item && !comoCopia ? item.destaque : false;
    // sem src o navegador desenha a moldura vazia; com src="" ele mostra
    // o ícone de imagem quebrada
    if (item && item.foto_url) el("previa").src = item.foto_url;
    else el("previa").removeAttribute("src");
    el("arquivo").value = "";
    el("descricao").value = item && item.descricao ? item.descricao : "";
    el("contaDescricao").textContent = el("descricao").value.length;
    extras = (item && item.fotos_extras ? item.fotos_extras : []).map(function (u) { return { url: u }; });
    el("arquivosExtras").value = "";
    desenharExtras();
    mostrar(el("avisoForm"), comoCopia ? "Cópia de “" + item.nome + "”. Troque o nome e, se quiser, a foto." : "", "ok");
    el("dlg").showModal();
  }

  function duplicar(item) { abrir(item, true); }
  function fechar() { el("dlg").close(); }

  el("arquivo").addEventListener("change", function () {
    var f = this.files && this.files[0];
    if (!f) { fotoNova = null; return; }
    mostrar(el("avisoForm"), "Preparando a foto…", "ok");
    prepararFoto(f)
      .then(function (blob) {
        fotoNova = blob;
        el("previa").src = URL.createObjectURL(blob);
        mostrar(el("avisoForm"), "");
      })
      .catch(function () {
        fotoNova = null;
        mostrar(el("avisoForm"), "Não consegui ler essa imagem. Tente outra foto.");
      });
  });

  el("descricao").addEventListener("input", function () {
    el("contaDescricao").textContent = this.value.length;
  });

  function desenharExtras() {
    var caixa = el("extras");
    caixa.textContent = "";
    extras.forEach(function (x, i) {
      var d = document.createElement("div");
      d.className = "extra";
      var img = document.createElement("img");
      img.alt = "Foto extra " + (i + 1);
      img.src = x.url || (x.previa = x.previa || URL.createObjectURL(x.blob));
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = "×";
      b.setAttribute("aria-label", "Tirar a foto extra " + (i + 1));
      b.addEventListener("click", function () {
        extras.splice(i, 1);
        desenharExtras();
      });
      d.appendChild(img); d.appendChild(b);
      caixa.appendChild(d);
    });
    el("arquivosExtras").disabled = extras.length >= MAX_EXTRAS;
  }

  el("arquivosExtras").addEventListener("change", function () {
    var escolhidos = Array.prototype.slice.call(this.files || []);
    this.value = "";
    if (!escolhidos.length) return;
    var vagas = MAX_EXTRAS - extras.length;
    var sobrou = escolhidos.length > vagas;
    mostrar(el("avisoForm"), "Preparando as fotos…", "ok");
    Promise.all(escolhidos.slice(0, vagas).map(function (f) {
      return prepararFoto(f).then(function (b) { return { blob: b }; }, function () { return null; });
    })).then(function (prontas) {
      var boas = prontas.filter(Boolean);
      extras = extras.concat(boas);
      desenharExtras();
      if (boas.length < prontas.length) mostrar(el("avisoForm"), "Uma das imagens não pôde ser lida e ficou de fora.");
      else if (sobrou) mostrar(el("avisoForm"), "Cabem até " + MAX_EXTRAS + " fotos extras. As que passaram disso ficaram de fora.");
      else mostrar(el("avisoForm"), "");
    });
  });

  // Corta em 4:5 pelo centro e reduz para 900x1125. Assim a foto do celular,
  // que costuma ter 4 MB, chega ao site com uns 150 KB e no enquadramento certo.
  function prepararFoto(arquivo) {
    return new Promise(function (ok, falha) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement("canvas");
        c.width = LARG; c.height = ALT;
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#FBEEF2";
        ctx.fillRect(0, 0, LARG, ALT);
        var escala = Math.max(LARG / img.width, ALT / img.height);
        var w = img.width * escala, h = img.height * escala;
        ctx.drawImage(img, (LARG - w) / 2, (ALT - h) / 2, w, h);
        URL.revokeObjectURL(img.src);
        c.toBlob(function (b) { b ? ok(b) : falha(); }, "image/jpeg", 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(img.src); falha(); };
      img.src = URL.createObjectURL(arquivo);
    });
  }

  function salvar() {
    var nome = el("nome").value.trim();
    var preco = parseFloat(el("preco").value);

    if (!nome)          return mostrar(el("avisoForm"), "Falta o nome da peça.");
    if (!(preco >= 0))  return mostrar(el("avisoForm"), "Falta o preço.");
    var antigoTxt = el("precoAntigo").value.trim();
    var precoAntigo = antigoTxt === "" ? null : parseFloat(antigoTxt.replace(",", "."));
    if (precoAntigo !== null && !(precoAntigo > preco)) {
      return mostrar(el("avisoForm"), "O preço antigo precisa ser maior que o preço atual. Deixe em branco se não for promoção.");
    }
    var estoqueTxt = el("estoque").value.trim();
    var estoque = estoqueTxt === "" ? null : parseInt(estoqueTxt, 10);
    if (estoque !== null && !(estoque >= 0)) return mostrar(el("avisoForm"), "A quantidade disponível precisa ser 0 ou mais. Deixe em branco para não controlar.");
    if (!emEdicao && !fotoNova && !fotoHerdada) return mostrar(el("avisoForm"), "Escolha uma foto da peça.");

    var repetida = itens.some(function (i) {
      return i.id !== emEdicao && semAcento(i.nome.trim()) === semAcento(nome);
    });
    if (repetida) return mostrar(el("avisoForm"), "Já existe uma peça com esse nome. Use um nome diferente para a cliente não confundir no pedido.");

    var btn = el("btnSalvar");
    btn.disabled = true;
    mostrar(el("avisoForm"), "Salvando…", "ok");

    var antes = emEdicao ? (itens.filter(function (i) { return i.id === emEdicao; })[0] || {}) : {};
    var fotoAntiga = antes.foto_url || null;
    var extrasAntigas = antes.fotos_extras || [];
    var descricao = el("descricao").value.trim();
    var extrasFinais = [];

    enviarExtras()
      .then(function (lista) { extrasFinais = lista; return enviarFoto(); })
      .then(function (url) {
        var dados = {
          preco_antigo: precoAntigo,
          descricao: descricao || null,
          estoque: estoque,
          peso_g: parseInt(el("pesoG").value, 10) > 0 ? parseInt(el("pesoG").value, 10) : null,
          fotos_extras: extrasFinais,
          nome: nome,
          categoria: el("categoria").value,
          preco: preco,
          publicado: el("publicado").checked,
          destaque: el("destaque").checked,
          ordem: parseInt(el("ordem").value, 10) || 0
        };
        if (url) dados.foto_url = url;
        else if (!emEdicao && fotoHerdada) dados.foto_url = fotoHerdada;

        var trocouFoto = !!url && !!fotoAntiga;
        var idEditado = emEdicao;
        return (emEdicao
          ? sb.from("produtos").update(dados).eq("id", emEdicao)
          : sb.from("produtos").insert(dados)
        ).then(function (r) {
          if (r.error) throw r.error;
          // arquivos que deixaram de ser usados saem do armazenamento
          var sobras = extrasAntigas.filter(function (u) { return extrasFinais.indexOf(u) === -1; });
          if (trocouFoto) sobras.push(fotoAntiga);
          return Promise.all(sobras.map(function (u) { return removerFotoSeSobrou(u, idEditado); }));
        });
      })
      .then(function () {
        fechar();
        return carregar();
      })
      .catch(function (e) { mostrar(el("avisoForm"), traduzErro(e)); })
      .finally(function () { btn.disabled = false; });
  }

  function enviarArquivo(blob) {
    var nome = Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".jpg";
    return sb.storage.from("fotos").upload(nome, blob, { contentType: "image/jpeg" })
      .then(function (r) {
        if (r.error) throw r.error;
        return sb.storage.from("fotos").getPublicUrl(nome).data.publicUrl;
      });
  }

  function enviarFoto() {
    return fotoNova ? enviarArquivo(fotoNova) : Promise.resolve(null);
  }

  // Devolve a lista final de endereços, na ordem da tela. As que já
  // estavam salvas passam direto; as novas sobem agora e ficam marcadas
  // como salvas, para não subirem de novo se o resto do salvamento falhar.
  function enviarExtras() {
    return Promise.all(extras.map(function (x) {
      if (x.url) return x.url;
      return enviarArquivo(x.blob).then(function (u) { x.url = u; return u; });
    }));
  }

  // Apaga o arquivo da foto só se nenhuma outra peça o usa (uma cópia
  // feita com Duplicar divide a foto com a original). Falha aqui não
  // atrapalha nada: sobra apenas um arquivo sem uso no armazenamento.
  function removerFotoSeSobrou(url, idIgnorado) {
    if (!url) return Promise.resolve();
    var marca = "/object/public/fotos/";
    var pos = url.indexOf(marca);
    if (pos === -1) return Promise.resolve();
    var emUso = itens.some(function (i) {
      return i.id !== idIgnorado &&
             (i.foto_url === url || (i.fotos_extras || []).indexOf(url) !== -1);
    });
    if (emUso) return Promise.resolve();
    return sb.storage.from("fotos").remove([decodeURIComponent(url.slice(pos + marca.length))])
      .then(function () {}, function () {});
  }

  function apagar(item) {
    if (!confirm("Apagar “" + item.nome + "” do site? Isso não pode ser desfeito.\n\nSe for só para tirar do ar por enquanto, use o botão Esconder.")) return;
    sb.from("produtos").delete().eq("id", item.id)
      .then(function (r) {
        if (r.error) throw r.error;
        return Promise.all([item.foto_url].concat(item.fotos_extras || []).map(function (u) {
          return removerFotoSeSobrou(u, item.id);
        }));
      })
      .then(function () { return carregar(); })
      .catch(function (e) { mostrar(el("avisoPainel"), traduzErro(e)); });
  }

  // ======================================================== frete

  var ONDE = {
    retirada: "Quando a cliente escolhe buscar na loja.",
    cidades:  "Vale para as cidades listadas abaixo.",
    estado:   "Vale para o restante do estado.",
    brasil:   "Vale para todos os outros estados."
  };

  function carregarFrete() {
    mostrar(el("avisoFrete"), "");
    Promise.all([
      sb.from("config_loja").select("*").limit(1),
      sb.from("frete_regras").select("*").order("ordem")
    ]).then(function (rs) {
      if (rs[0].error) throw rs[0].error;
      if (rs[1].error) throw rs[1].error;
      config = (rs[0].data || [])[0] || {};
      el("freteAtivo").checked = !!config.frete_ativo;
      preencherEmbalagem();
      preencherLoja();
      var marcados = String(config.sf_servicos || "1,2,17").split(",");
      document.querySelectorAll(".sf-servico").forEach(function (c) { c.checked = marcados.indexOf(c.value) !== -1; });
      el("freteAcrescimo").value = Number(config.frete_acrescimo) > 0 ? config.frete_acrescimo : "";
      el("freteGratis").value = config.frete_gratis_acima === null || config.frete_gratis_acima === undefined ? "" : config.frete_gratis_acima;
      // da tabela antiga da loja, só a retirada continua valendo
      desenharRegras((rs[1].data || []).filter(function (r) { return r.escopo === "retirada"; }));
      desenharResumo();
    }).catch(function (e) { mostrar(el("avisoFrete"), traduzErro(e)); });
  }

  function campoRegra(rotuloTexto, tipo, valor, classe) {
    var g = document.createElement("div");
    g.className = "grupo";
    var l = document.createElement("label");
    l.textContent = rotuloTexto;
    var i = document.createElement("input");
    i.className = "campo " + classe;
    i.type = tipo;
    if (tipo === "number") { i.min = "0"; i.step = "0.01"; i.inputMode = "decimal"; }
    i.value = valor === null || valor === undefined ? "" : valor;
    l.appendChild(i);
    g.appendChild(l);
    return g;
  }

  function desenharRegras(lista) {
    var caixa = el("regras");
    caixa.textContent = "";
    lista.forEach(function (r) {
      var d = document.createElement("div");
      d.className = "regra";
      d.dataset.id = r.id;

      var n = document.createElement("p");
      n.className = "regra-nome";
      n.textContent = r.rotulo;
      d.appendChild(n);

      var o = document.createElement("p");
      o.className = "regra-onde";
      o.textContent = ONDE[r.escopo] || "";
      d.appendChild(o);

      if (r.escopo === "cidades") {
        d.appendChild(campoRegra("Cidades (separadas por vírgula)", "text", (r.cidades || []).join(", "), "r-cidades"));
      }

      var dupla = document.createElement("div");
      dupla.className = "dupla";
      if (r.escopo !== "retirada") dupla.appendChild(campoRegra("Valor (R$)", "number", r.valor, "r-valor"));
      dupla.appendChild(campoRegra("Prazo", "text", r.prazo, "r-prazo"));
      d.appendChild(dupla);

      var m = document.createElement("label");
      m.className = "marca";
      var c = document.createElement("input");
      c.type = "checkbox";
      c.className = "r-ativo";
      c.checked = !!r.ativo;
      m.appendChild(c);
      m.appendChild(document.createTextNode("Oferecer esta opção"));
      d.appendChild(m);

      caixa.appendChild(d);
    });
  }

  el("btnSalvarFrete").addEventListener("click", function () {
    var btn = this;
    var gratis = el("freteGratis").value.trim();
    var gratisNum = gratis === "" ? null : parseFloat(gratis);
    if (gratisNum !== null && !(gratisNum > 0)) {
      return mostrar(el("avisoFrete"), "O valor do frete grátis precisa ser maior que zero, ou ficar vazio.");
    }

    var trabalhos = [];
    var invalido = false;
    document.querySelectorAll("#regras .regra").forEach(function (d) {
      var dados = {
        prazo: d.querySelector(".r-prazo").value.trim() || null,
        ativo: d.querySelector(".r-ativo").checked
      };
      var v = d.querySelector(".r-valor");
      if (v) {
        dados.valor = parseFloat(v.value);
        if (!(dados.valor >= 0)) invalido = true;
      }
      var c = d.querySelector(".r-cidades");
      if (c) {
        dados.cidades = c.value.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
      }
      trabalhos.push(sb.from("frete_regras").update(dados).eq("id", d.dataset.id));
    });
    if (invalido) return mostrar(el("avisoFrete"), "Confira os valores: algum está vazio ou negativo.");

    var servicos = Array.prototype.slice.call(document.querySelectorAll(".sf-servico:checked")).map(function (c) { return c.value; });
    var acrescimo = parseFloat(el("freteAcrescimo").value.replace(",", ".")) || 0;
    var modo = "superfrete";
    if (el("freteAtivo").checked) {
      if (!servicos.length) return mostrar(el("avisoFrete"), "Marque pelo menos um serviço da SuperFrete.");
      if (acrescimo < 0) return mostrar(el("avisoFrete"), "O acréscimo não pode ser negativo.");
      if (!config.cep_origem) return mostrar(el("avisoFrete"), "Antes, preencha e salve o CEP de origem no bloco “Embalagem e origem”, logo abaixo.");
    }
    var novaConfig = { frete_ativo: el("freteAtivo").checked, frete_gratis_acima: gratisNum,
                       frete_modo: modo, frete_acrescimo: acrescimo };
    if (servicos.length) novaConfig.sf_servicos = servicos.join(",");
    var configAntiga = config;
    trabalhos.push(sb.from("config_loja").update(novaConfig).eq("id", true));

    btn.disabled = true;
    mostrar(el("avisoFrete"), "Salvando…", "ok");
    Promise.all(trabalhos).then(function (rs) {
      rs.forEach(function (r) { if (r.error) throw r.error; });
      config = Object.assign({}, configAntiga, novaConfig);
      desenharResumo();
      mostrar(el("avisoFrete"), "Frete salvo. O site já está usando os valores novos.", "ok");
    }).catch(function (e) { mostrar(el("avisoFrete"), traduzErro(e)); })
      .finally(function () { btn.disabled = false; });
  });


  // ======================================================== embalagem

  var REMETENTE = [["remNome", "rem_nome"], ["remLogradouro", "rem_logradouro"], ["remNumero", "rem_numero"],
                   ["remComplemento", "rem_complemento"], ["remBairro", "rem_bairro"], ["remCidade", "rem_cidade"],
                   ["remUf", "rem_uf"]];

  function valorOuVazio(v) { return v === null || v === undefined ? "" : v; }

  function preencherEmbalagem() {
    el("cepOrigem").value     = valorOuVazio(config.cep_origem);
    el("cxComprimento").value = valorOuVazio(config.caixa_comprimento_cm);
    el("cxLargura").value     = valorOuVazio(config.caixa_largura_cm);
    el("cxAltura").value      = valorOuVazio(config.caixa_altura_cm);
    el("cxPeso").value        = valorOuVazio(config.caixa_peso_g);
    el("pesoPadrao").value    = valorOuVazio(config.peso_padrao_g);
    REMETENTE.forEach(function (par) { el(par[0]).value = valorOuVazio(config[par[1]]); });
  }

  el("cepOrigem").addEventListener("input", function () {
    var d = this.value.replace(/\D/g, "").slice(0, 8);
    this.value = d.length > 5 ? d.slice(0, 5) + "-" + d.slice(5) : d;
  });

  el("btnSalvarEmbalagem").addEventListener("click", function () {
    var btn = this;
    function numero(id, inteiro) {
      var t = el(id).value.trim();
      if (t === "") return null;
      var n = inteiro ? parseInt(t, 10) : parseFloat(t.replace(",", "."));
      return n >= 0 ? n : NaN;
    }
    var cep = el("cepOrigem").value.trim();
    if (cep && !/^\d{5}-\d{3}$/.test(cep)) return mostrar(el("avisoEmbalagem"), "O CEP precisa ter 8 números.");
    var dados = {
      cep_origem: cep || null,
      caixa_comprimento_cm: numero("cxComprimento"),
      caixa_largura_cm: numero("cxLargura"),
      caixa_altura_cm: numero("cxAltura"),
      caixa_peso_g: numero("cxPeso", true),
      peso_padrao_g: numero("pesoPadrao", true)
    };
    REMETENTE.forEach(function (par) {
      var t = el(par[0]).value.trim();
      dados[par[1]] = t ? (par[1] === "rem_uf" ? t.toUpperCase() : t) : null;
    });
    if (dados.rem_uf && !/^[A-Z]{2}$/.test(dados.rem_uf)) return mostrar(el("avisoEmbalagem"), "O estado é a sigla com duas letras, como SP.");
    var ruim = Object.keys(dados).some(function (k) { return typeof dados[k] === "number" && isNaN(dados[k]); });
    if (ruim) return mostrar(el("avisoEmbalagem"), "Confira os números: algum está negativo ou não é um número.");
    ["caixa_comprimento_cm", "caixa_largura_cm", "caixa_altura_cm", "peso_padrao_g"].forEach(function (k) {
      if (dados[k] === 0) dados[k] = null;
    });

    btn.disabled = true;
    mostrar(el("avisoEmbalagem"), "Salvando…", "ok");
    sb.from("config_loja").update(dados).eq("id", true)
      .then(function (r) {
        if (r.error) throw r.error;
        config = Object.assign({}, config, dados);
        mostrar(el("avisoEmbalagem"), "Embalagem salva.", "ok");
      })
      .catch(function (e) { mostrar(el("avisoEmbalagem"), traduzErro(e)); })
      .finally(function () { btn.disabled = false; });
  });

  // ======================================================== informações da loja

  function linhaDuvida(q) {
    var d = document.createElement("div");
    d.className = "faq-item";
    var p = document.createElement("input");
    p.className = "campo faq-p"; p.type = "text"; p.maxLength = 140;
    p.placeholder = "Pergunta. Ex.: A peça escurece?";
    p.value = q && q.p ? q.p : "";
    var r = document.createElement("textarea");
    r.className = "campo faq-r"; r.rows = 3; r.maxLength = 700;
    r.placeholder = "Resposta";
    r.value = q && q.r ? q.r : "";
    d.appendChild(p); d.appendChild(r);
    d.appendChild(botao("Tirar esta pergunta", "vazio", function () {
      d.remove();
      el("btnNovaDuvida").disabled = false;
    }));
    return d;
  }

  function preencherLoja() {
    el("ljRazao").value     = valorOuVazio(config.razao_social);
    el("ljCnpj").value      = valorOuVazio(config.cnpj);
    el("ljGarantia").value  = valorOuVazio(config.garantia_curta);
    el("ljPagamento").value = valorOuVazio(config.pagamento_curto);
    el("ljTroca").value     = valorOuVazio(config.politica_troca);
    var caixa = el("ljFaq");
    caixa.textContent = "";
    (Array.isArray(config.faq) ? config.faq : []).forEach(function (q) { caixa.appendChild(linhaDuvida(q)); });
  }

  el("btnNovaDuvida").addEventListener("click", function () {
    var caixa = el("ljFaq");
    if (caixa.children.length >= 20) return;
    var nova = linhaDuvida(null);
    caixa.appendChild(nova);
    nova.querySelector(".faq-p").focus();
    this.disabled = caixa.children.length >= 20;
  });

  el("ljCnpj").addEventListener("input", function () {
    var n = this.value.replace(/\D/g, "").slice(0, 14);
    this.value = n.replace(/^(\d{2})(\d)/, "$1.$2").replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
                  .replace(/\.(\d{3})(\d)/, ".$1/$2").replace(/(\d{4})(\d)/, "$1-$2");
  });

  // confere os dois dígitos verificadores do CNPJ
  function cnpjValido(texto) {
    var c = texto.replace(/\D/g, "");
    if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
    function digito(base) {
      var peso = base.length - 7, soma = 0;
      for (var i = 0; i < base.length; i++) {
        soma += Number(base[i]) * peso--;
        if (peso < 2) peso = 9;
      }
      var r = soma % 11;
      return r < 2 ? 0 : 11 - r;
    }
    return digito(c.slice(0, 12)) === Number(c[12]) && digito(c.slice(0, 13)) === Number(c[13]);
  }

  el("btnSalvarLoja").addEventListener("click", function () {
    var btn = this;
    var cnpj = el("ljCnpj").value.trim();
    if (cnpj && !cnpjValido(cnpj)) return mostrar(el("avisoLoja"), "Confira o CNPJ: os números não fecham.");
    var faq = [];
    el("ljFaq").querySelectorAll(".faq-item").forEach(function (d) {
      var p = d.querySelector(".faq-p").value.trim(), r = d.querySelector(".faq-r").value.trim();
      if (p && r) faq.push({ p: p, r: r });
    });
    var dados = {
      razao_social: el("ljRazao").value.trim() || null,
      cnpj: cnpj || null,
      garantia_curta: el("ljGarantia").value.trim() || null,
      pagamento_curto: el("ljPagamento").value.trim() || null,
      politica_troca: el("ljTroca").value.trim() || null,
      faq: faq
    };
    btn.disabled = true;
    mostrar(el("avisoLoja"), "Salvando…", "ok");
    sb.from("config_loja").update(dados).eq("id", true)
      .then(function (r) {
        if (r.error) throw r.error;
        config = Object.assign({}, config, dados);
        preencherLoja();
        mostrar(el("avisoLoja"), "Informações salvas. Já aparecem no site.", "ok");
      })
      .catch(function (e) { mostrar(el("avisoLoja"), traduzErro(e)); })
      .finally(function () { btn.disabled = false; });
  });

  // ======================================================== pedidos

  var pedidos = [];
  var SITUACAO = { novo: "Novo", pago: "Pago", enviado: "Enviado", entregue: "Entregue", cancelado: "Cancelado" };

  el("btnAtualizarPedidos").addEventListener("click", carregarPedidos);
  el("filtroPedidos").addEventListener("change", desenharPedidos);

  function carregarPedidos() {
    return sb.from("pedidos").select("*").order("criado_em", { ascending: false }).limit(300)
      .then(function (r) {
        if (r.error) throw r.error;
        pedidos = r.data || [];
        mostrar(el("avisoPedidos"), "");
        desenharPedidos();
        desenharResumo();
      })
      .catch(function (e) { mostrar(el("avisoPedidos"), traduzErro(e)); });
  }

  function mudarPedido(ped, dados) {
    return sb.from("pedidos").update(dados).eq("id", ped.id)
      .then(function (r) {
        if (r.error) throw r.error;
        return carregarPedidos();
      })
      .catch(function (e) { mostrar(el("avisoPedidos"), traduzErro(e)); });
  }

  // Ao marcar como pago, baixa a quantidade das peças que têm controle.
  function marcarPago(ped) {
    var baixas = (ped.itens || []).map(function (it) {
      var peca = itens.filter(function (p) { return p.id === it.id; })[0];
      if (!peca || peca.estoque === null || peca.estoque === undefined) return null;
      return sb.from("produtos").update({ estoque: Math.max(0, peca.estoque - it.qtd) }).eq("id", peca.id);
    }).filter(Boolean);
    Promise.all(baixas)
      .then(function (rs) { rs.forEach(function (r) { if (r.error) throw r.error; }); })
      .then(function () { return mudarPedido(ped, { status: "pago" }); })
      .then(function () { if (baixas.length) return carregar(); })
      .catch(function (e) { mostrar(el("avisoPedidos"), traduzErro(e)); });
  }

  // Todas as ações de etiqueta passam pelo servidor, que guarda a chave
  // da SuperFrete. A janela de impressão é aberta antes da resposta para o
  // navegador não bloquear como pop-up.
  // A SuperFrete devolve os erros por campo, em formato técnico:
  //   Ocorreu um ou mais erros. — {"to.name":["O nome ... completo"]}
  // Aqui vira uma frase só, dizendo de quem é o dado.
  function explicarErroEtiqueta(texto) {
    if (!texto) return "algo deu errado.";
    var corte = texto.indexOf("{");
    if (corte === -1) return texto;
    try {
      var campos = JSON.parse(texto.slice(corte));
      var frases = [];
      Object.keys(campos).forEach(function (k) {
        var de = k.indexOf("to.") === 0 ? " (dado da cliente)" : k.indexOf("from.") === 0 ? " (dado do remetente, na aba Frete)" : "";
        [].concat(campos[k]).forEach(function (m) { frases.push(String(m) + de); });
      });
      return frases.length ? frases.join(" · ") : texto;
    } catch (e) { return texto; }
  }

  function acaoEtiqueta(btn, ped, acao) {
    var janela = acao === "etiqueta_imprimir" ? window.open("", "_blank") : null;
    btn.disabled = true;
    mostrar(el("avisoPedidos"), "Falando com a SuperFrete…", "ok");
    sb.functions.invoke("frete", { body: { acao: acao, pedido: ped.id } })
      .then(function (r) {
        var d = r.data;
        if (r.error) {
          // o servidor explica o motivo no corpo da resposta
          return (r.error.context && r.error.context.json ? r.error.context.json() : Promise.resolve(null))
            .then(function (j) { throw new Error((j && j.erro) || "Não consegui falar com o servidor."); },
                  function () { throw new Error("Não consegui falar com o servidor."); });
        }
        if (d && d.erro) throw new Error(d.erro);
        if (janela && d && d.url) janela.location = d.url; else if (janela) janela.close();
        mostrar(el("avisoPedidos"), "");
        return carregarPedidos();
      })
      .catch(function (e) {
        if (janela) janela.close();
        btn.disabled = false;
        mostrar(el("avisoPedidos"), "Etiqueta: " + explicarErroEtiqueta(e && e.message));
        window.scrollTo(0, 0);
      });
  }

  function apagarPedido(ped) {
    if (!confirm("Apagar o pedido nº " + ped.numero + " e os dados da cliente? Isso não pode ser desfeito.")) return;
    sb.from("pedidos").delete().eq("id", ped.id)
      .then(function (r) { if (r.error) throw r.error; return carregarPedidos(); })
      .catch(function (e) { mostrar(el("avisoPedidos"), traduzErro(e)); });
  }

  function blocoPedido(titulo) {
    var d = document.createElement("div");
    d.className = "pedido-bloco";
    var s = document.createElement("small");
    s.textContent = titulo;
    d.appendChild(s);
    return d;
  }

  function linhaTexto(pai, texto, classe) {
    var d = document.createElement("div");
    if (classe) d.className = classe;
    d.textContent = texto;
    pai.appendChild(d);
    return d;
  }

  function desenharPedidos() {
    var filtro = el("filtroPedidos").value;
    var lista = el("listaPedidos");
    lista.textContent = "";

    var novos = pedidos.filter(function (p) { return p.status === "novo"; }).length;
    el("nNovosAba").hidden = novos === 0;
    el("nNovosAba").textContent = novos;

    var mostrados = pedidos.filter(function (p) {
      if (filtro === "abertos") return p.status === "novo" || p.status === "pago" || p.status === "enviado";
      return !filtro || p.status === filtro;
    });
    el("contagemPedidos").textContent = pedidos.length
      ? (mostrados.length === pedidos.length ? pedidos.length + (pedidos.length === 1 ? " pedido" : " pedidos")
                                              : "Mostrando " + mostrados.length + " de " + pedidos.length)
      : "";

    if (!mostrados.length) {
      var vazio = document.createElement("p");
      vazio.className = "vazio-lista";
      vazio.textContent = pedidos.length ? "Nenhum pedido nesta situação." : "Nenhum pedido ainda. Eles aparecem aqui quando a cliente envia a sacola pelo site.";
      lista.appendChild(vazio);
      return;
    }

    mostrados.forEach(function (ped) {
      var cx = document.createElement("div");
      cx.className = "pedido" + (ped.status === "entregue" || ped.status === "cancelado" ? " encerrado" : "");

      var topo = document.createElement("div");
      topo.className = "pedido-topo";
      var esq = document.createElement("div");
      var num = document.createElement("b");
      num.textContent = "Nº " + ped.numero + " ";
      esq.appendChild(num);
      esq.appendChild(selo(SITUACAO[ped.status] || ped.status, "st-" + ped.status));
      topo.appendChild(esq);
      linhaTexto(topo, new Date(ped.criado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }), "pedido-quando");
      cx.appendChild(topo);

      var cli = blocoPedido("Cliente");
      linhaTexto(cli, ped.cliente_nome);
      var zap = document.createElement("a");
      var tel = ped.cliente_telefone;
      zap.href = "https://wa.me/" + (tel.length <= 11 ? "55" + tel : tel);
      zap.target = "_blank"; zap.rel = "noopener";
      zap.textContent = "WhatsApp " + (tel.length === 11 ? "(" + tel.slice(0, 2) + ") " + tel.slice(2, 7) + "-" + tel.slice(7)
                                     : tel.length === 10 ? "(" + tel.slice(0, 2) + ") " + tel.slice(2, 6) + "-" + tel.slice(6) : tel);
      cli.appendChild(zap);
      if (ped.status !== "entregue" && ped.status !== "cancelado") {
        var corrigir = document.createElement("button");
        corrigir.type = "button";
        corrigir.className = "link-botao";
        corrigir.textContent = "Corrigir nome";
        corrigir.addEventListener("click", function () {
          var novo = prompt("Nome completo da cliente:", ped.cliente_nome);
          if (novo === null) return;
          novo = novo.trim();
          if (novo.length < 2 || novo.length > 80) return mostrar(el("avisoPedidos"), "O nome precisa ter entre 2 e 80 letras.");
          mudarPedido(ped, { cliente_nome: novo });
        });
        cli.appendChild(document.createTextNode(" "));
        cli.firstChild.nextSibling.appendChild(document.createTextNode(" "));
        cli.firstChild.nextSibling.appendChild(corrigir);
      }
      if (ped.cliente_cpf) {
        var c = ped.cliente_cpf;
        linhaTexto(cli, "CPF " + c.slice(0, 3) + "." + c.slice(3, 6) + "." + c.slice(6, 9) + "-" + c.slice(9));
      }
      if (ped.observacao) linhaTexto(cli, "Obs.: " + ped.observacao);
      cx.appendChild(cli);

      var pec = blocoPedido("Peças");
      var ul = document.createElement("ul");
      ul.className = "pedido-itens";
      (ped.itens || []).forEach(function (it) {
        var li = document.createElement("li");
        li.textContent = it.qtd + "x " + it.nome + " — " + emReais(Number(it.preco) * it.qtd);
        ul.appendChild(li);
      });
      pec.appendChild(ul);
      if (ped.frete_valor !== null && ped.entrega_modo === "entrega") {
        linhaTexto(pec, "Frete (" + (ped.frete_rotulo || "entrega") + "): " + (Number(ped.frete_valor) === 0 ? "grátis" : emReais(ped.frete_valor)));
      }
      linhaTexto(pec, "Total: " + emReais(ped.total), "pedido-total");
      cx.appendChild(pec);

      var ent = blocoPedido("Entrega");
      if (ped.entrega_modo === "retirada") {
        linhaTexto(ent, "Retira na loja");
      } else if (ped.entrega_modo === "entrega") {
        linhaTexto(ent, (ped.logradouro || "") + ", " + (ped.numero_end || "s/n") + (ped.complemento ? " (" + ped.complemento + ")" : ""));
        linhaTexto(ent, (ped.bairro || "") + " — " + (ped.cidade || "") + "/" + (ped.uf || "") + " — CEP " + (ped.cep || ""));
        if (ped.frete_prazo) linhaTexto(ent, "Prazo informado: " + ped.frete_prazo);
      } else {
        linhaTexto(ent, "A combinar pelo WhatsApp" + (ped.cidade ? " (" + ped.cidade + "/" + ped.uf + ", CEP " + ped.cep + ")" : ""));
      }
      if (ped.peso_total_g) linhaTexto(ent, "Peso estimado com a caixa: " + ped.peso_total_g + " g");
      if (ped.rastreio) linhaTexto(ent, "Rastreio: " + ped.rastreio);
      cx.appendChild(ent);

      // etiqueta da SuperFrete: criar -> pagar -> imprimir
      if (ped.entrega_modo === "entrega" && ped.frete_servico && (ped.status === "pago" || ped.status === "enviado")) {
        var etq = blocoPedido("Etiqueta de envio");
        var botoesEtq = document.createElement("div");
        botoesEtq.className = "acoes";
        var paga = ped.etiqueta_id && ped.etiqueta_status && ped.etiqueta_status !== "pending";
        if (!ped.etiqueta_id) {
          linhaTexto(etq, "Ainda não gerada.");
          botoesEtq.appendChild(botao("Gerar etiqueta", "", function () { acaoEtiqueta(this, ped, "etiqueta_criar"); }));
        } else if (!paga) {
          linhaTexto(etq, "Criada na SuperFrete, aguardando pagamento" +
            (ped.etiqueta_valor ? ": " + emReais(ped.etiqueta_valor) : "") + ".");
          botoesEtq.appendChild(botao("Pagar com o saldo da SuperFrete", "", function () {
            if (!confirm("Pagar a etiqueta do pedido nº " + ped.numero +
                (ped.etiqueta_valor ? " (" + emReais(ped.etiqueta_valor) + ")" : "") +
                " com o saldo da carteira da SuperFrete?")) return;
            acaoEtiqueta(this, ped, "etiqueta_pagar");
          }));
          botoesEtq.appendChild(botao("Conferir situação", "vazio", function () { acaoEtiqueta(this, ped, "etiqueta_atualizar"); }));
        } else {
          linhaTexto(etq, "Paga. " + (ped.rastreio ? "Rastreio: " + ped.rastreio : "O código de rastreio aparece depois de alguns minutos."));
          botoesEtq.appendChild(botao("Imprimir etiqueta", "", function () { acaoEtiqueta(this, ped, "etiqueta_imprimir"); }));
          botoesEtq.appendChild(botao("Atualizar rastreio", "vazio", function () { acaoEtiqueta(this, ped, "etiqueta_atualizar"); }));
        }
        etq.appendChild(botoesEtq);
        cx.appendChild(etq);
      }

      if (ped.status === "pago" && ped.entrega_modo !== "retirada") {
        var rast = document.createElement("div");
        rast.className = "pedido-rastreio";
        var campo = document.createElement("input");
        campo.className = "campo";
        campo.type = "text"; campo.maxLength = 40;
        campo.placeholder = "Código de rastreio (opcional)";
        if (ped.rastreio) campo.value = ped.rastreio;
        campo.setAttribute("aria-label", "Código de rastreio do pedido " + ped.numero);
        rast.appendChild(campo);
        rast.appendChild(botao("Marcar como enviado", "", function () {
          mudarPedido(ped, { status: "enviado", rastreio: campo.value.trim() || null });
        }));
        cx.appendChild(rast);
      }

      var acoes = document.createElement("div");
      acoes.className = "acoes";
      if (ped.status === "novo") acoes.appendChild(botao("Marcar como pago", "", function () { marcarPago(ped); }));
      if (ped.status === "pago" && ped.entrega_modo === "retirada") {
        acoes.appendChild(botao("Cliente retirou", "", function () { mudarPedido(ped, { status: "entregue" }); }));
      }
      if (ped.status === "enviado") acoes.appendChild(botao("Marcar como entregue", "", function () { mudarPedido(ped, { status: "entregue" }); }));
      if (ped.status === "novo" || ped.status === "pago") {
        acoes.appendChild(botao("Cancelar", "vazio", function () {
          if (confirm("Cancelar o pedido nº " + ped.numero + "?" + (ped.status === "pago" ? "\n\nA quantidade das peças não volta sozinha: ajuste na aba Peças." : ""))) {
            mudarPedido(ped, { status: "cancelado" });
          }
        }));
      }
      if (ped.status === "cancelado" || ped.status === "entregue") {
        acoes.appendChild(botao("Reabrir", "vazio", function () { mudarPedido(ped, { status: ped.rastreio ? "enviado" : "novo" }); }));
      }
      acoes.appendChild(botao("Apagar", "perigo", function () { apagarPedido(ped); }));
      cx.appendChild(acoes);

      lista.appendChild(cx);
    });
  }

  // ======================================================== conta

  el("formSenha").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var nova = el("senhaNova").value, repete = el("senhaRepete").value;
    if (nova.length < 8)  return mostrar(el("avisoSenha"), "A senha precisa ter pelo menos 8 caracteres.");
    if (nova !== repete)  return mostrar(el("avisoSenha"), "As duas senhas não são iguais.");

    var btn = el("btnSenha");
    btn.disabled = true;
    mostrar(el("avisoSenha"), "Trocando…", "ok");
    sb.auth.updateUser({ password: nova })
      .then(function (r) {
        if (r.error) throw r.error;
        el("formSenha").reset();
        mostrar(el("avisoSenha"), "Senha trocada. Use a nova na próxima vez que entrar.", "ok");
      })
      .catch(function (e) { mostrar(el("avisoSenha"), traduzErro(e)); })
      .finally(function () { btn.disabled = false; });
  });
})();
