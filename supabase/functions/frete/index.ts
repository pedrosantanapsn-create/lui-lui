// Função "frete" da loja Liu e Lui.
//
// O site é só HTML e JavaScript, e tudo o que está nele pode ser lido por
// qualquer pessoa. A chave da SuperFrete dá acesso ao saldo da conta, então
// ela mora aqui, no servidor, como um segredo (SUPERFRETE_TOKEN).
//
// Ações (campo "acao" do corpo):
//   cotar  -> devolve as opções de envio para um CEP e uma lista de peças
//   pedido -> confere de novo o frete escolhido e grava o pedido
//   etiqueta_criar / etiqueta_pagar / etiqueta_imprimir / etiqueta_atualizar
//          -> só para quem está no painel da loja (administradores)
//
// É pública de propósito, como o próprio catálogo: quem chama é o navegador
// da cliente. Nada aqui devolve dado pessoal, e os preços são sempre lidos
// do banco, nunca aceitos de quem chama.

import { createClient } from "npm:@supabase/supabase-js@2";

const SF_URL = Deno.env.get("SUPERFRETE_URL") ?? "https://api.superfrete.com";
const SF_TOKEN = Deno.env.get("SUPERFRETE_TOKEN") ?? "";
const AGENTE = "LiuELuiSite/1.0 (https://pedrosantanapsn-create.github.io/lui-lui/)";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const banco = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

function responder(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

type Item = { id: string; qtd: number };
type Opcao = { id: number; nome: string; valor: number; prazo: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function limparItens(bruto: unknown): Item[] {
  if (!Array.isArray(bruto)) return [];
  return bruto.slice(0, 40)
    .map((i) => ({ id: String(i?.id ?? ""), qtd: Math.min(9, Math.max(0, parseInt(i?.qtd, 10) || 0)) }))
    .filter((i) => UUID.test(i.id) && i.qtd > 0);
}

function prazoEmTexto(dias: unknown) {
  const n = Number(dias);
  if (!(n > 0)) return "";
  return n === 1 ? "1 dia útil" : `${n} dias úteis`;
}

// Devolve as opções de envio já com o acréscimo da loja.
async function cotar(cep: string, itens: Item[]): Promise<{ opcoes: Opcao[]; erro?: string }> {
  if (!SF_TOKEN) return { opcoes: [], erro: "sem_token" };

  const { data: cfgs } = await banco.from("config_loja").select("*").limit(1);
  const cfg = cfgs?.[0];
  if (!cfg || !cfg.frete_ativo || cfg.frete_modo !== "superfrete") return { opcoes: [], erro: "desligado" };
  const origem = String(cfg.cep_origem ?? "").replace(/\D/g, "");
  if (origem.length !== 8) return { opcoes: [], erro: "sem_origem" };

  // peso: soma das peças (ou o peso padrão) mais a caixa
  let gramas = Number(cfg.caixa_peso_g ?? 0);
  const padrao = Number(cfg.peso_padrao_g ?? 30);
  if (itens.length) {
    const { data: pecas } = await banco.from("produtos").select("id,peso_g")
      .in("id", itens.map((i) => i.id)).eq("publicado", true);
    for (const it of itens) {
      const p = pecas?.find((x) => x.id === it.id);
      if (p) gramas += Number(p.peso_g ?? padrao) * it.qtd;
    }
  } else {
    gramas += padrao; // sacola vazia: estimativa para uma peça
  }

  const corpo = {
    from: { postal_code: origem },
    to: { postal_code: cep },
    services: cfg.sf_servicos || "1,2,17",
    options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false },
    package: {
      height: Number(cfg.caixa_altura_cm ?? 2),
      width: Number(cfg.caixa_largura_cm ?? 11),
      length: Number(cfg.caixa_comprimento_cm ?? 16),
      weight: Math.max(0.01, Math.round(gramas) / 1000),
    },
  };

  let r: Response;
  try {
    r = await fetch(`${SF_URL}/api/v0/calculator`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${SF_TOKEN}`,
        "User-Agent": AGENTE,
        "Accept": "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(12000),
    });
  } catch (_e) {
    return { opcoes: [], erro: "transportadora_fora" };
  }
  if (r.status === 401 || r.status === 403) return { opcoes: [], erro: "token_recusado" };
  if (!r.ok) {
    console.error("SuperFrete respondeu", r.status, (await r.text()).slice(0, 300));
    return { opcoes: [], erro: "transportadora_fora" };
  }

  const lista = await r.json();
  const acrescimo = Number(cfg.frete_acrescimo ?? 0);
  const opcoes: Opcao[] = (Array.isArray(lista) ? lista : [])
    .filter((s) => !s?.has_error && !s?.error && Number(s?.price) > 0)
    .map((s) => ({
      id: Number(s.id),
      nome: String(s.name ?? "Envio"),
      valor: Math.round((Number(s.price) + acrescimo) * 100) / 100,
      prazo: prazoEmTexto(s.delivery_time),
    }))
    .sort((a, b) => a.valor - b.valor);

  return opcoes.length ? { opcoes } : { opcoes, erro: "sem_opcao" };
}

// ------------------------------------------------------------ limite de uso

// Cada visitante pode cotar e pedir um número razoável de vezes. O endereço
// de rede não é guardado: vira um código curto, que só serve para contar.
async function passouDoLimite(req: Request, acao: string, maximo: number, minutos: number) {
  try {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "sem-endereco";
    const bytes = new TextEncoder().encode(ip + "|" + (Deno.env.get("SUPABASE_URL") ?? ""));
    const resumo = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const codigo = Array.from(resumo.slice(0, 10)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data, error } = await banco.rpc("contar_uso", { p_chave: `${acao}:${codigo}`, p_minutos: minutos });
    if (error) return false; // se o contador falhar, o site continua funcionando
    return Number(data) > maximo;
  } catch (_e) {
    return false;
  }
}

// ------------------------------------------------------------ etiquetas

async function chamarSF(metodo: string, caminho: string, corpo?: unknown) {
  let r: Response;
  try {
    r = await fetch(`${SF_URL}${caminho}`, {
      method: metodo,
      headers: {
        "Authorization": `Bearer ${SF_TOKEN}`,
        "User-Agent": AGENTE,
        "Accept": "application/json",
        "Content-Type": "application/json",
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(20000),
    });
  } catch (_e) {
    return { ok: false, status: 0, dados: null as any, texto: "A SuperFrete não respondeu. Tente de novo em instantes." };
  }
  const bruto = await r.text();
  let dados: any = null;
  try { dados = JSON.parse(bruto); } catch { /* resposta sem JSON */ }
  let texto = "";
  if (!r.ok) {
    // mostra para a loja o que a transportadora disse, sem inventar
    // a mensagem geral ("Ocorreu um ou mais erros") vem junto com o
    // detalhe de cada campo; os dois interessam
    const partes: string[] = [];
    for (const m of [dados?.message, dados?.error, dados?.errors, dados?.details]) {
      if (m === undefined || m === null || m === "") continue;
      partes.push(typeof m === "string" ? m : JSON.stringify(m));
    }
    texto = (partes.length ? partes.join(" — ") : bruto).slice(0, 700);
    console.error("SuperFrete", metodo, caminho, r.status, bruto.slice(0, 1500));
  }
  return { ok: r.ok, status: r.status, dados, texto };
}

// Só administradores do painel podem mexer com etiqueta.
async function ehAdmin(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data, error } = await banco.auth.getUser(token);
  if (error || !data?.user) return false;
  const { data: adm } = await banco.from("administradores").select("user_id").eq("user_id", data.user.id).limit(1);
  return !!adm?.length;
}

async function etiqueta(acao: string, pedidoId: string) {
  if (!SF_TOKEN) return responder({ erro: "A chave da SuperFrete não está configurada no servidor." }, 400);
  if (!UUID.test(pedidoId)) return responder({ erro: "Pedido inválido." }, 400);

  const { data: peds } = await banco.from("pedidos").select("*").eq("id", pedidoId).limit(1);
  const ped = peds?.[0];
  if (!ped) return responder({ erro: "Pedido não encontrado." }, 404);

  if (acao === "etiqueta_criar") {
    if (ped.etiqueta_id) return responder({ erro: "Este pedido já tem etiqueta." }, 400);
    if (ped.entrega_modo !== "entrega" || !ped.frete_servico) {
      return responder({ erro: "Este pedido não tem um serviço de envio escolhido." }, 400);
    }
    const { data: cfgs } = await banco.from("config_loja").select("*").limit(1);
    const cfg = cfgs?.[0] ?? {};
    const falta = ["rem_nome", "rem_logradouro", "rem_numero", "rem_bairro", "rem_cidade", "rem_uf", "cep_origem"]
      .filter((k) => !cfg[k]);
    if (falta.length) return responder({ erro: "Preencha o endereço do remetente na aba Frete antes de gerar etiquetas." }, 400);

    const itens = Array.isArray(ped.itens) ? ped.itens : [];
    const corpo = {
      from: {
        name: cfg.rem_nome, address: cfg.rem_logradouro, number: cfg.rem_numero,
        complement: cfg.rem_complemento ?? "", district: cfg.rem_bairro, city: cfg.rem_cidade,
        state_abbr: cfg.rem_uf, postal_code: String(cfg.cep_origem).replace(/\D/g, ""),
      },
      to: {
        name: ped.cliente_nome, address: ped.logradouro ?? "", number: ped.numero_end ?? "S/N",
        complement: ped.complemento ?? "", district: ped.bairro ?? "", city: ped.cidade ?? "",
        state_abbr: ped.uf ?? "", postal_code: String(ped.cep ?? "").replace(/\D/g, ""),
        document: ped.cliente_cpf ?? "", phone: String(ped.cliente_telefone ?? "").slice(-11),
      },
      service: Number(ped.frete_servico),
      products: itens.map((i: any) => ({
        name: String(i.nome).slice(0, 80), quantity: Number(i.qtd), unitary_value: Number(i.preco),
      })),
      volumes: {
        height: Number(cfg.caixa_altura_cm ?? 2), width: Number(cfg.caixa_largura_cm ?? 11),
        length: Number(cfg.caixa_comprimento_cm ?? 16),
        weight: Math.max(0.01, Number(ped.peso_total_g ?? cfg.peso_padrao_g ?? 30) / 1000),
      },
      options: { insurance_value: 0, receipt: false, own_hand: false, non_commercial: true },
      platform: "Site Liu e Lui",
    };
    const r = await chamarSF("POST", "/api/v0/cart", corpo);
    if (!r.ok || !r.dados?.id) return responder({ erro: r.texto || "A SuperFrete não criou a etiqueta." }, 400);
    await banco.from("pedidos").update({
      etiqueta_id: String(r.dados.id), etiqueta_status: String(r.dados.status ?? "pending"),
      etiqueta_valor: Number(r.dados.price) || null,
    }).eq("id", ped.id);
    return responder({ ok: true });
  }

  if (!ped.etiqueta_id) return responder({ erro: "Este pedido ainda não tem etiqueta." }, 400);

  if (acao === "etiqueta_pagar") {
    const r = await chamarSF("POST", "/api/v0/checkout", { orders: [ped.etiqueta_id] });
    if (!r.ok) {
      return responder({ erro: r.status === 409 ? "Saldo insuficiente na carteira da SuperFrete. Coloque saldo e tente de novo." : (r.texto || "A SuperFrete não confirmou o pagamento.") }, 400);
    }
    const o = r.dados?.purchase?.orders?.find?.((x: any) => String(x.id) === String(ped.etiqueta_id)) ?? r.dados?.purchase?.orders?.[0];
    await banco.from("pedidos").update({
      etiqueta_status: String(r.dados?.purchase?.status ?? "paid") === "paid" ? "released" : String(r.dados?.purchase?.status),
      rastreio: o?.tracking ? String(o.tracking).slice(0, 40) : ped.rastreio,
      etiqueta_url: o?.print?.url ?? ped.etiqueta_url,
    }).eq("id", ped.id);
    return responder({ ok: true });
  }

  if (acao === "etiqueta_imprimir") {
    const r = await chamarSF("POST", "/api/v0/tag/print", { orders: [ped.etiqueta_id] });
    if (!r.ok || !r.dados?.url) return responder({ erro: r.texto || "A SuperFrete não devolveu a etiqueta. Ela já foi paga?" }, 400);
    await banco.from("pedidos").update({ etiqueta_url: r.dados.url }).eq("id", ped.id);
    return responder({ ok: true, url: r.dados.url });
  }

  if (acao === "etiqueta_atualizar") {
    const r = await chamarSF("GET", `/api/v0/order/info/${encodeURIComponent(ped.etiqueta_id)}`);
    if (!r.ok) return responder({ erro: r.texto || "Não consegui consultar a etiqueta." }, 400);
    await banco.from("pedidos").update({
      etiqueta_status: r.dados?.status ? String(r.dados.status) : ped.etiqueta_status,
      rastreio: r.dados?.tracking ? String(r.dados.tracking).slice(0, 40) : ped.rastreio,
    }).eq("id", ped.id);
    return responder({ ok: true });
  }

  return responder({ erro: "acao" }, 400);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return responder({ erro: "metodo" }, 405);

  let dados: Record<string, any>;
  try { dados = await req.json(); } catch { return responder({ erro: "corpo" }, 400); }

  const itens = limparItens(dados.itens);

  if (dados.acao === "cotar") {
    const cep = String(dados.cep ?? "").replace(/\D/g, "");
    if (cep.length !== 8) return responder({ opcoes: [], erro: "cep" }, 400);
    if (await passouDoLimite(req, "cotar", 40, 10)) return responder({ opcoes: [], erro: "muitas_consultas" }, 429);
    return responder(await cotar(cep, itens));
  }

  if (dados.acao === "pedido") {
    if (!itens.length) return responder({ erro: "ITENS" }, 400);
    // campo-isca: gente não vê nem preenche; robô preenche tudo
    if (String(dados.cliente?.site ?? "").trim() !== "") return responder({ erro: "MUITOS" }, 429);
    if (await passouDoLimite(req, "pedido", 6, 60)) return responder({ erro: "MUITOS" }, 429);
    const entrega = dados.entrega ?? {};
    let frete: Record<string, unknown> | null = null;

    if (entrega.modo === "entrega") {
      const cep = String(entrega.cep ?? "").replace(/\D/g, "");
      const { opcoes } = cep.length === 8 ? await cotar(cep, itens) : { opcoes: [] as Opcao[] };
      const escolhida = opcoes.find((o) => o.id === Number(entrega.servico));
      // se a opção sumiu (transportadora fora do ar), o pedido entra sem
      // frete e a loja combina o valor na conversa
      if (escolhida) frete = { servico: escolhida.id, nome: escolhida.nome, prazo: escolhida.prazo, valor: escolhida.valor };
    }

    const { data, error } = await banco.rpc("criar_pedido", {
      p_cliente: dados.cliente ?? {},
      p_itens: itens,
      p_entrega: entrega,
      p_frete: frete,
    });
    if (error) return responder({ erro: error.message }, 400);
    return responder(data);
  }

  if (typeof dados.acao === "string" && dados.acao.startsWith("etiqueta_")) {
    if (!(await ehAdmin(req))) return responder({ erro: "Entre no painel de novo para usar as etiquetas." }, 401);
    return etiqueta(dados.acao, String(dados.pedido ?? ""));
  }

  return responder({ erro: "acao" }, 400);
});
