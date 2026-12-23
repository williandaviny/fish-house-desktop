/**
 * Utilitários de normalização, comparação inteligente e deduplicação de produtos.
 * Usado na importação de XML (evitar duplicados) e na aba "Duplicados" de AdminProducts.
 */

export interface MatchableProduct {
  id: string;
  name: string;
  barcode?: string | null;
  category?: string | null;
  unit?: string | null;
  price?: number | null;
  price_wholesale?: number | null;
  custo_medio?: number | null;
  stock?: number | null;
  image_url?: string | null;
  description?: string | null;
  plu_codigo?: string | null;
  codigo_interno?: string | null;
  is_deleted?: boolean | null;
  is_available?: boolean | null;
  created_at?: string | null;
  [key: string]: any;
}

export interface DuplicateGroup<T extends MatchableProduct = MatchableProduct> {
  id: string;
  reason: 'barcode' | 'exact_name' | 'similar_name';
  confidence: number;
  normalizedKey: string;
  suggestedPrimaryId: string;
  items: T[];
}

const STOP_WORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'as', 'os', 'em', 'para', 'por', 'com', 'no', 'na', 'tipo', 'c'
]);

const WORD_ALIASES: Record<string, string> = {
  cong: 'congelado',
  congelada: 'congelado',
  congelados: 'congelado',
  congeladas: 'congelado',
  resf: 'resfriado',
  resfriada: 'resfriado',
  resfriados: 'resfriado',
  resfriadas: 'resfriado',
  pct: 'pacote',
  pcte: 'pacote',
  pac: 'pacote',
  pc: 'pacote',
  un: 'unidade',
  und: 'unidade',
  unid: 'unidade',
  emb: 'embalagem',
  cx: 'caixa',
  bdj: 'bandeja',
  bj: 'bandeja',
  fr: 'fresco',
  fresca: 'fresco',
  limp: 'limpo',
  limpa: 'limpo',
  desc: 'descascado',
  descascada: 'descascado',
  emp: 'empanado',
  empanada: 'empanado',
  evic: 'eviscerado',
  evisc: 'eviscerado',
  int: 'inteiro',
  inteira: 'inteiro',
  imp: 'importado',
  importada: 'importado',
  nac: 'nacional',
  kg: 'kg',
  kilo: 'kg',
  quilo: 'kg',
  quilos: 'kg',
  gr: 'g',
  grs: 'g',
  grama: 'g',
  gramas: 'g',
  lt: 'l',
  lts: 'l',
  litro: 'l',
  litros: 'l'
};

export function isValidBarcode(code?: string | null): boolean {
  if (!code) return false;
  const trimmed = String(code).trim().toUpperCase();
  if (!trimmed || trimmed === 'SEM GTIN' || trimmed === '0' || trimmed === 'NULL' || trimmed === 'N/A') {
    return false;
  }
  const digits = trimmed.replace(/\D/g, '');
  // Ignora códigos curtos/inválidos ou só zeros
  return digits.length >= 6 && !/^0+$/.test(digits);
}

/**
 * Normaliza nome de produto para comparação consistente:
 * - Remove acentos e pontuação
 * - Converte unidades: "400 gr" -> "400g", "1 kg" -> "1kg", "1,5 kg" -> "1.5kg"
 * - Expande abreviações comuns: "cong." -> "congelado", "pct" -> "pacote"
 */
export function normalizeProductName(name?: string | null): string {
  if (!name) return '';
  let s = String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Converte vírgula decimal entre dígitos em ponto: "1,5 kg" -> "1.5 kg"
  s = s.replace(/(\d+),(\d+)/g, '$1.$2');

  // Remove pontuação (mantendo ponto entre dígitos)
  s = s.replace(/[^\w\s.]/g, ' ');
  s = s.replace(/(?<!\d)\.|\.(?!\d)/g, ' ');

  // Une número + unidade separada por espaço: "400 gr" -> "400g", "1 kg" -> "1kg", "500 ml" -> "500ml"
  s = s.replace(
    /\b(\d+(?:\.\d+)?)\s*(kgs?|quilos?|kilos?|grs?|gramas?|g|ml|mls|lts?|litros?|l|un|und|unid|pct|pcte)\b/g,
    (_, num: string, unit: string) => {
      const n = parseFloat(num);
      const numStr = Number.isFinite(n) ? String(n) : num;
      if (unit.startsWith('k') || unit.startsWith('q')) return `${numStr}kg`;
      if (unit.startsWith('gr') || unit === 'g') return `${numStr}g`;
      if (unit.startsWith('ml')) return `${numStr}ml`;
      if (unit.startsWith('l')) return `${numStr}l`;
      if (unit.startsWith('un')) return `${numStr}un`;
      if (unit.startsWith('pc')) return `${numStr}pct`;
      return `${numStr}${unit}`;
    }
  );

  // Une casos que já vieram colados com "gr", "grs", "kgs": "400gr" -> "400g"
  s = s.replace(/\b(\d+(?:\.\d+)?)(grs?|kgs?|mls?|lts?)\b/g, (_, num: string, unit: string) => {
    const n = parseFloat(num);
    const numStr = Number.isFinite(n) ? String(n) : num;
    if (unit.startsWith('k')) return `${numStr}kg`;
    if (unit.startsWith('g')) return `${numStr}g`;
    if (unit.startsWith('ml')) return `${numStr}ml`;
    if (unit.startsWith('l')) return `${numStr}l`;
    return `${numStr}${unit}`;
  });

  // Aplica aliases por palavra e remove espaços extras
  const tokens = s
    .split(/\s+/)
    .map(t => WORD_ALIASES[t] || t)
    .filter(Boolean);

  return tokens.join(' ').trim();
}

export function tokenizeProductName(name?: string | null): string[] {
  const norm = normalizeProductName(name);
  if (!norm) return [];
  const raw = norm.split(/\s+/).filter(Boolean);
  const filtered = raw.filter(t => !STOP_WORDS.has(t));
  return filtered.length > 0 ? filtered : raw;
}

function getBigrams(str: string): Map<string, number> {
  const s = str.replace(/\s+/g, '');
  const map = new Map<string, number>();
  if (s.length < 2) {
    if (s.length === 1) map.set(s, 1);
    return map;
  }
  for (let i = 0; i < s.length - 1; i++) {
    const bg = s.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  return map;
}

function diceSimilarity(a: string, b: string): number {
  const ba = getBigrams(a);
  const bb = getBigrams(b);
  let sizeA = 0;
  let sizeB = 0;
  ba.forEach(v => (sizeA += v));
  bb.forEach(v => (sizeB += v));
  if (sizeA === 0 && sizeB === 0) return 1;
  if (sizeA === 0 || sizeB === 0) return 0;

  let overlap = 0;
  ba.forEach((countA, bg) => {
    const countB = bb.get(bg) || 0;
    if (countB > 0) overlap += Math.min(countA, countB);
  });

  return (2 * overlap) / (sizeA + sizeB);
}

/**
 * Extrai tokens de medida/peso (ex: "1kg", "400g", "500ml") para evitar agrupar
 * embalagens diferentes (ex: "Camarão 400g" vs "Camarão 1kg").
 */
function extractWeightTokens(tokens: string[]): string[] {
  return tokens.filter(t => /^\d+(?:\.\d+)?(?:kg|g|ml|l)$/.test(t));
}

export function computeNameSimilarity(nameA: string, nameB: string): number {
  const normA = normalizeProductName(nameA);
  const normB = normalizeProductName(nameB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = tokenizeProductName(normA);
  const tokensB = tokenizeProductName(normB);

  // Proteção crítica: se ambos especificam peso/volume e são diferentes (ex: 400g vs 1kg), penaliza forte
  const weightsA = extractWeightTokens(tokensA);
  const weightsB = extractWeightTokens(tokensB);
  if (weightsA.length > 0 && weightsB.length > 0) {
    const sameWeight = weightsA.some(w => weightsB.includes(w));
    if (!sameWeight) {
      return Math.min(diceSimilarity(normA, normB) * 0.65, 0.65);
    }
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  setA.forEach(t => {
    if (setB.has(t)) intersection++;
  });
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  // Se todos os tokens em ordem diferente forem idênticos (ex: "file robalo 1kg" vs "robalo file 1kg")
  if (jaccard === 1) return 0.99;

  const dice = diceSimilarity(normA, normB);
  const sortedA = [...tokensA].sort().join(' ');
  const sortedB = [...tokensB].sort().join(' ');
  const sortedDice = diceSimilarity(sortedA, sortedB);

  return Math.max(dice, sortedDice) * 0.55 + jaccard * 0.45;
}

export interface ProductMatchResult<T extends MatchableProduct = MatchableProduct> {
  product: T;
  method: 'mapping' | 'barcode' | 'exact_name' | 'fuzzy_name';
  score: number;
}

/**
 * Encontra o melhor produto correspondente para um item de XML:
 * 1) Mapeamento salvo de fornecedor (cProd)
 * 2) Código de barras EAN válido
 * 3) Nome normalizado exato
 * 4) Similaridade fuzzy >= threshold (padrão 0.80)
 */
export function findBestMatchingProduct<T extends MatchableProduct>(
  item: { cProd?: string; cEAN?: string | null; xProd: string },
  products: T[],
  mappings?: Array<{ codigo_fornecedor: string; produto_id: string }>,
  fuzzyThreshold = 0.8
): ProductMatchResult<T> | null {
  const active = products.filter(p => p.is_deleted !== true);

  // 1. Mapeamento explícito do fornecedor
  if (item.cProd && mappings && mappings.length > 0) {
    const dbMatch = mappings.find(m => m.codigo_fornecedor === item.cProd);
    if (dbMatch) {
      const prod = active.find(p => p.id === dbMatch.produto_id);
      if (prod) return { product: prod, method: 'mapping', score: 1 };
    }
  }

  // 2. Código de barras (EAN)
  if (isValidBarcode(item.cEAN)) {
    const cleanEan = String(item.cEAN).trim();
    const eanMatch = active.find(p => isValidBarcode(p.barcode) && String(p.barcode).trim() === cleanEan);
    if (eanMatch) return { product: eanMatch, method: 'barcode', score: 1 };
  }

  // 3. Nome normalizado exato
  const targetNorm = normalizeProductName(item.xProd);
  if (targetNorm) {
    const exactMatch = active.find(p => normalizeProductName(p.name) === targetNorm);
    if (exactMatch) return { product: exactMatch, method: 'exact_name', score: 1 };
  }

  // 4. Similaridade fuzzy
  let bestProd: T | null = null;
  let bestScore = 0;
  for (const p of active) {
    const score = computeNameSimilarity(item.xProd, p.name);
    if (score > bestScore) {
      bestScore = score;
      bestProd = p;
    }
  }

  if (bestProd && bestScore >= fuzzyThreshold) {
    return { product: bestProd, method: 'fuzzy_name', score: bestScore };
  }

  return null;
}

function completenessScore(p: MatchableProduct): number {
  let score = 0;
  if (p.image_url && String(p.image_url).trim()) score += 40;
  if (isValidBarcode(p.barcode)) score += 20;
  if (p.plu_codigo && String(p.plu_codigo).trim()) score += 15;
  if (p.codigo_interno && String(p.codigo_interno).trim()) score += 5;
  if (p.description && String(p.description).trim()) score += 10;
  if (p.price && Number(p.price) > 0) score += 10;
  if (p.price_wholesale && Number(p.price_wholesale) > 0) score += 5;
  if (p.custo_medio && Number(p.custo_medio) > 0) score += 5;
  if (p.stock && Number(p.stock) > 0) score += 3;
  if (p.is_available) score += 2;
  return score;
}

/**
 * Agrupa produtos potencialmente duplicados usando Union-Find:
 * - Mesmo código de barras EAN válido (reason: 'barcode')
 * - Mesmo nome normalizado (reason: 'exact_name')
 * - Similaridade >= threshold (padrão 0.85, reason: 'similar_name')
 */
export function findDuplicateProductGroups<T extends MatchableProduct>(
  products: T[],
  similarityThreshold = 0.85
): DuplicateGroup<T>[] {
  const active = products.filter(p => p.is_deleted !== true);
  const n = active.length;
  if (n < 2) return [];

  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  // Edge metadata para classificar cada grupo
  const pairInfo = new Map<string, { reason: 'barcode' | 'exact_name' | 'similar_name'; score: number }>();
  const setPair = (i: number, j: number, reason: 'barcode' | 'exact_name' | 'similar_name', score: number) => {
    const key = i < j ? `${i}:${j}` : `${j}:${i}`;
    const existing = pairInfo.get(key);
    const rank = { barcode: 3, exact_name: 2, similar_name: 1 };
    if (!existing || rank[reason] > rank[existing.reason] || score > existing.score) {
      pairInfo.set(key, { reason, score });
    }
  };

  const norms = active.map(p => normalizeProductName(p.name));
  const barcodes = active.map(p => (isValidBarcode(p.barcode) ? String(p.barcode).trim() : ''));

  // 1. Indexa por barcode e por nome normalizado (O(n))
  const byBarcode = new Map<string, number[]>();
  const byNorm = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    if (barcodes[i]) {
      const arr = byBarcode.get(barcodes[i]) || [];
      arr.push(i);
      byBarcode.set(barcodes[i], arr);
    }
    if (norms[i]) {
      const arr = byNorm.get(norms[i]) || [];
      arr.push(i);
      byNorm.set(norms[i], arr);
    }
  }

  byBarcode.forEach(indices => {
    for (let k = 1; k < indices.length; k++) {
      union(indices[0], indices[k]);
      setPair(indices[0], indices[k], 'barcode', 1);
    }
  });

  byNorm.forEach(indices => {
    for (let k = 1; k < indices.length; k++) {
      union(indices[0], indices[k]);
      setPair(indices[0], indices[k], 'exact_name', 1);
    }
  });

  // 2. Similaridade fuzzy entre nomes diferentes (protegida por pré-filtro de primeiro token / prefixo)
  const tokenSets = active.map(p => new Set(tokenizeProductName(p.name)));
  for (let i = 0; i < n; i++) {
    if (!norms[i]) continue;
    for (let j = i + 1; j < n; j++) {
      if (!norms[j] || find(i) === find(j)) continue;
      // Pré-filtro rápido: precisa compartilhar pelo menos 1 token significativo
      let hasShared = false;
      for (const t of tokenSets[i]) {
        if (tokenSets[j].has(t)) {
          hasShared = true;
          break;
        }
      }
      if (!hasShared) continue;

      const score = computeNameSimilarity(active[i].name, active[j].name);
      if (score >= similarityThreshold) {
        union(i, j);
        setPair(i, j, 'similar_name', score);
      }
    }
  }

  // 3. Monta os grupos
  const buckets = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const arr = buckets.get(root) || [];
    arr.push(i);
    buckets.set(root, arr);
  }

  const groups: DuplicateGroup<T>[] = [];
  buckets.forEach((indices, root) => {
    if (indices.length < 2) return;

    const items = indices.map(i => active[i]);
    // Determina a razão predominante do grupo
    let reason: 'barcode' | 'exact_name' | 'similar_name' = 'similar_name';
    let maxConfidence = 0;
    const rank = { barcode: 3, exact_name: 2, similar_name: 1 };

    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const i = indices[a];
        const j = indices[b];
        const key = i < j ? `${i}:${j}` : `${j}:${i}`;
        const info = pairInfo.get(key);
        if (info) {
          if (rank[info.reason] > rank[reason]) reason = info.reason;
          if (info.score > maxConfidence) maxConfidence = info.score;
        }
      }
    }

    // Ordena os itens do mais completo para o menos completo para sugerir o principal
    const sorted = [...items].sort((a, b) => {
      const diff = completenessScore(b) - completenessScore(a);
      if (diff !== 0) return diff;
      const stockDiff = Number(b.stock || 0) - Number(a.stock || 0);
      if (stockDiff !== 0) return stockDiff;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

    groups.push({
      id: `dup_${root}_${sorted[0].id}`,
      reason,
      confidence: maxConfidence || 0.85,
      normalizedKey: normalizeProductName(sorted[0].name),
      suggestedPrimaryId: sorted[0].id,
      items: sorted
    });
  });

  // Ordena grupos: exatos/EAN primeiro, depois mais itens
  const groupRank = { barcode: 3, exact_name: 2, similar_name: 1 };
  groups.sort((a, b) => {
    const rDiff = groupRank[b.reason] - groupRank[a.reason];
    if (rDiff !== 0) return rDiff;
    return b.items.length - a.items.length;
  });

  return groups;
}

const NULLABLE_STRING_FIELDS = [
  'description',
  'image_url',
  'package_info',
  'barcode',
  'codigo_interno',
  'tipo_produto',
  'tributacao',
  'local_saida_padrao_id',
  'observacoes',
  'plu_codigo',
  'tara_id',
  'ncm',
  'cfop'
];

const NULLABLE_NUMBER_FIELDS = [
  'custo_medio',
  'estoque_minimo',
  'price_wholesale',
  'wholesale_min_qty',
  'validade_dias'
];

/**
 * Sanitiza um objeto de produto antes de enviar para Supabase (.insert / .upsert / .update):
 * - Converte "" em null para campos opcionais (evita erros de UUID / tipo no Postgres)
 * - Remove chaves undefined
 * - Garante valores válidos para campos obrigatórios
 */
export function sanitizeProductPayload(
  raw: Record<string, any>,
  options: { includeId?: boolean } = {}
): Record<string, any> {
  const out: Record<string, any> = {};

  for (const [key, value] of Object.entries(raw || {})) {
    if (value === undefined) continue;
    if (key === 'id' && !options.includeId) continue;
    if (key === 'order_items' || key === 'product_combo_items') continue;

    if (NULLABLE_STRING_FIELDS.includes(key)) {
      if (value === null) {
        out[key] = null;
      } else {
        const trimmed = String(value).trim();
        out[key] = trimmed === '' ? null : trimmed;
      }
      continue;
    }

    if (NULLABLE_NUMBER_FIELDS.includes(key)) {
      if (value === null || value === '') {
        out[key] = null;
      } else {
        const n = Number(value);
        out[key] = Number.isFinite(n) ? n : null;
      }
      continue;
    }

    out[key] = value;
  }

  if (options.includeId && raw?.id) {
    out.id = raw.id;
  }

  // Obrigatórios e defaults seguros
  if (out.name !== undefined) out.name = String(out.name).trim();
  if (!out.category || String(out.category).trim() === '') {
    out.category = '🐟 Peixes';
  }
  if (!out.unit || String(out.unit).trim() === '') {
    out.unit = 'kg';
  }
  out.price = Number.isFinite(Number(out.price)) ? Number(out.price) : 0;
  out.stock = Number.isFinite(Number(out.stock)) ? Number(out.stock) : 0;
  out.is_available = out.is_available !== false;
  out.is_deleted = out.is_deleted === true;

  if (out.ncm) {
    const cleanNcm = String(out.ncm).replace(/\D/g, '');
    out.ncm = cleanNcm || null;
  }
  if (out.cfop) {
    const cleanCfop = String(out.cfop).replace(/\D/g, '');
    out.cfop = cleanCfop || null;
  }

  return out;
}
