// Função "frete" da loja Liu e Lui.
//
// O site é só HTML e JavaScript, e tudo o que está nele pode ser lido por
// qualquer pessoa. A chave da SuperFrete dá acesso ao saldo da conta, então
// ela mora aqui, no servidor, como um segredo (SUPERFRETE_TOKEN).
//
// Ações (campo "acao" do corpo):
//   cotar  -> devolve as opções de envio para um CEP e uma lista de peças
//   pedido -> confere de novo o frete escolhido e grava o pedido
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return responder({ erro: "metodo" }, 405);

  let dados: Record<string, any>;
  try { dados = await req.json(); } catch { return responder({ erro: "corpo" }, 400); }

  const itens = limparItens(dados.itens);

  if (dados.acao === "cotar") {
    const cep = String(dados.cep ?? "").replace(/\D/g, "");
    if (cep.length !== 8) return responder({ opcoes: [], erro: "cep" }, 400);
    return responder(await cotar(cep, itens));
  }

  if (dados.acao === "pedido") {
    if (!itens.length) return responder({ erro: "ITENS" }, 400);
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

  return responder({ erro: "acao" }, 400);
});
