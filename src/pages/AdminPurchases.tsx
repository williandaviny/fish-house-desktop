import React, { useState, useEffect, useRef } from 'react';
import { 
  ShoppingBag, 
  Users, 
  Plus, 
  Search, 
  Trash2, 
  Calendar, 
  DollarSign, 
  CheckCircle2, 
  AlertTriangle, 
  ChevronDown, 
  ChevronUp, 
  RefreshCcw, 
  FileText,
  Warehouse,
  UserPlus,
  Upload,
  Barcode,
  Pencil
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { localDb } from '../services/local/localDb';
import { syncEngine } from '../services/local/syncEngine';
import { isDesktop } from '../utils/isDesktop';
import { findBestMatchingProduct, sanitizeProductPayload } from '../utils/productMatcher';
import { sefazService } from '../services/fiscal/sefazService';
import { motion, AnimatePresence } from 'motion/react';
import { useScale } from '../services/scale/useScale';

type Product = {
  id: string;
  name: string;
  unit: string;
  barcode?: string;
  custo_medio?: number;
  price?: number;
  plu_codigo?: string;
  codigo_interno?: string;
};

type Supplier = {
  id: string;
  cnpj_cpf: string;
  razao_social: string;
  nome_fantasia?: string;
  telefone?: string;
  email?: string;
  endereco?: string;
};

type LocalEstoque = {
  id: string;
  nome: string;
};

type PurchaseItem = {
  produto_id: string;
  quantidade: number;
  custo_unitario: number;
  local_destino_id: string;
  subtotal: number;
};

export default function AdminPurchases() {
  const [activeTab, setActiveTab] = useState<'new_purchase' | 'import_xml' | 'history' | 'suppliers'>('new_purchase');
  const [loading, setLoading] = useState(true);
  
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [locations, setLocations] = useState<LocalEstoque[]>([]);
  const [companies, setCompanies] = useState<any[]>([]);
  const [activeCompany, setActiveCompany] = useState<any>(null);
  
  // New Purchase Form
  const [selectedSupplier, setSelectedSupplier] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
  const [purchaseItems, setPurchaseItems] = useState<PurchaseItem[]>([]);
  const [notes, setNotes] = useState('');
  const [isSubmittingPurchase, setIsSubmittingPurchase] = useState(false);

  // Barcode state
  const [barcodeBuffer, setBarcodeBuffer] = useState('');
  const [lastCharTime, setLastCharTime] = useState(0);

  // Web Serial & Balança Toledo Hook
  const [activeWeighProduct, setActiveWeighProduct] = useState<Product | null>(null);
  const scale = useScale();

  // Access Key Import states
  const [accessKeyInput, setAccessKeyInput] = useState('');
  const [isFetchingKey, setIsFetchingKey] = useState(false);

  // XML Import states
  const [xmlFile, setXmlFile] = useState<File | null>(null);
  const [isParsingXml, setIsParsingXml] = useState(false);
  const [xmlLocationId, setXmlLocationId] = useState('');
  const [isImportingXml, setIsImportingXml] = useState(false);
  const [isCreatingXmlSupplier, setIsCreatingXmlSupplier] = useState(false);
  const [parsedInvoice, setParsedInvoice] = useState<{
    numero: string;
    dataEmissao: string;
    total: number;
    fornecedor: {
      cnpj: string;
      razaoSocial: string;
      nomeFantasia?: string;
      ie?: string;
      telefone?: string;
      email?: string;
      endereco?: string;
    };
    itens: Array<{
      cProd: string;
      cEAN: string;
      xProd: string;
      qCom: number;
      uCom: string;
      vUnCom: number;
      vProd: number;
      ncm?: string;
      cfop?: string;
    }>;
    duplicatas: Array<{
      numero: string;
      vencimento: string;
      valor: number;
    }>;
  } | null>(null);
  const [mappedProducts, setMappedProducts] = useState<Record<string, string>>({}); // cProd -> internal product ID
  
  // New Product Modal from Invoice/Barcode
  const [isNewProductModalOpen, setIsNewProductModalOpen] = useState(false);
  const [newProductForm, setNewProductForm] = useState({
    name: '',
    barcode: '',
    category: '🐟 Peixes',
    unit: 'un',
    custo_medio: 0,
    price: 0,
    ncm: '03028990',
    cfop: '5102',
    xmlItemRef: null as any
  });
  const [isSavingNewProduct, setIsSavingNewProduct] = useState(false);
  const [isBatchCreatingProducts, setIsBatchCreatingProducts] = useState(false);

  const availableCategories = [
    '🐟 Peixes', 
    '🦐 Camarões', 
    '🦀 Frutos do Mar', 
    '❄️ Congelados', 
    '🍱 Combos',
    '🧂 Especiarias & Temperos', 
    '🌾 Farinhas & Grãos', 
    '🍷 Bebidas', 
    '🍽️ Acompanhamentos', 
    '🥫 Molhos', 
    '🍤 Empanados'
  ];

  const guessCategoryFromName = (rawName: string): string => {
    const n = (rawName || '').toUpperCase();
    if (n.includes('CAMARAO') || n.includes('CAMARÃO')) return '🦐 Camarões';
    if (n.includes('LULA') || n.includes('POLVO') || n.includes('OSTRA') || n.includes('MARISCO') || n.includes('MEXILHAO') || n.includes('MEXILHÃO') || n.includes('VIEIRA') || n.includes('SIRI') || n.includes('CARANGUEJO')) return '🦀 Frutos do Mar';
    if (n.includes('MOLHO') || n.includes('SHOYU') || n.includes('TARE') || n.includes('TARÊ') || n.includes('AZEITE') || n.includes('MAIONESE') || n.includes('KETCHUP')) return '🥫 Molhos';
    if (n.includes('ARROZ') || n.includes('FARINHA') || n.includes('PANKO') || n.includes('FEIJAO') || n.includes('GRÃO')) return '🌾 Farinhas & Grãos';
    if (n.includes('SUCO') || n.includes('REFRIGERANTE') || n.includes('AGUA') || n.includes('ÁGUA') || n.includes('CERVEJA') || n.includes('VINHO') || n.includes('BEBIDA')) return '🍷 Bebidas';
    if (n.includes('BATATA') || n.includes('ACUCAR') || n.includes('AÇÚCAR') || n.includes('LEITE') || n.includes('CREME') || n.includes('MANTEIGA') || n.includes('QUEIJO')) return '🍽️ Acompanhamentos';
    if (n.includes('TEMPERO') || n.includes('SAL ') || n.includes('PIMENTA') || n.includes('ALHO') || n.includes('ERVA')) return '🧂 Especiarias & Temperos';
    if (n.includes('EMPANADO') || n.includes('BOLINHO') || n.includes('ISCA')) return '🍤 Empanados';
    return '🐟 Peixes';
  };

  const normalizeProductUnit = (rawUnit?: string): string => {
    const u = (rawUnit || 'un').toLowerCase().trim();
    if (u.startsWith('kg') || u === 'kilo' || u === 'quilograma') return 'kg';
    return 'un';
  };

  const handleOpenCreateProductModal = (params: { name?: string; barcode?: string; unit?: string; cost?: number; ncm?: string; xmlItem?: any }) => {
    const rawCost = Number(params.cost) || 0;
    const suggestedPrice = rawCost > 0 ? Number((rawCost * 1.4).toFixed(2)) : 0;
    const unit = normalizeProductUnit(params.unit);
    const cleanEan = params.barcode && params.barcode !== 'SEM GTIN' && params.barcode !== '0' ? params.barcode.trim() : '';

    setNewProductForm({
      name: params.name || '',
      barcode: cleanEan,
      category: guessCategoryFromName(params.name || ''),
      unit,
      custo_medio: rawCost,
      price: suggestedPrice,
      ncm: params.ncm || params.xmlItem?.ncm || '03028990',
      cfop: '5102',
      xmlItemRef: params.xmlItem || null
    });
    setIsNewProductModalOpen(true);
  };

  const insertProductResilient = async (payload: Record<string, any>) => {
    const { data, error } = await supabase
      .from('products')
      .insert([payload])
      .select()
      .single();

    if (!error && data) return data;

    // Fallback enxuto caso alguma coluna opcional dê conflito de schema
    const minimalPayload = {
      name: payload.name,
      category: payload.category || '🐟 Peixes',
      unit: payload.unit || 'un',
      barcode: payload.barcode || null,
      custo_medio: payload.custo_medio || 0,
      price: payload.price || payload.custo_medio || 0,
      stock: 0,
      is_available: true
    };
    const retry = await supabase
      .from('products')
      .insert([minimalPayload])
      .select()
      .single();

    if (retry.error) throw retry.error;
    return retry.data;
  };

  const handleSaveNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProductForm.name.trim()) {
      showNotification('error', 'Informe o nome do produto.');
      return;
    }

    setIsSavingNewProduct(true);
    try {
      const costVal = Number(newProductForm.custo_medio) || 0;
      const priceVal = Number(newProductForm.price) || (costVal > 0 ? Number((costVal * 1.4).toFixed(2)) : 0);

      const productPayload = sanitizeProductPayload(
        {
          name: newProductForm.name.trim(),
          category: newProductForm.category,
          unit: newProductForm.unit,
          barcode: newProductForm.barcode.trim() || null,
          custo_medio: costVal,
          price: priceVal,
          ncm: (newProductForm.ncm || '03028990').replace(/\D/g, '') || '03028990',
          cfop: (newProductForm.cfop || '5102').replace(/\D/g, '') || '5102',
          stock: 0,
          is_available: true,
          is_deleted: false
        },
        { includeId: false }
      );

      const data = await insertProductResilient(productPayload);

      // Salva no localDb (emite evento para atualizar PDV instantaneamente)
      localDb.saveProduct(data, false);
      setProducts(prev => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));

      if (newProductForm.xmlItemRef) {
        setMappedProducts(prev => ({
          ...prev,
          [newProductForm.xmlItemRef.cProd]: data.id
        }));
        showNotification('success', `Produto "${data.name}" cadastrado e vinculado à nota!`);
      } else {
        const defaultLoc = locations.find(l => l.tipo === 'loja')?.id || locations[0]?.id || '';
        const costUnit = data.custo_medio || 10.00;
        setPurchaseItems(prev => [...prev, {
          produto_id: data.id,
          quantidade: 1,
          custo_unitario: costUnit,
          local_destino_id: defaultLoc,
          subtotal: costUnit
        }]);
        showNotification('success', `Produto "${data.name}" cadastrado e adicionado à compra!`);
      }

      setIsNewProductModalOpen(false);
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao cadastrar produto: ' + err.message);
    } finally {
      setIsSavingNewProduct(false);
    }
  };

  // Cadastro em lote de todos os produtos não vinculados da NF-e
  const handleBatchCreateUnmappedProducts = async () => {
    if (!parsedInvoice) return;
    const unmappedItems = parsedInvoice.itens.filter(item => !mappedProducts[item.cProd]);
    if (unmappedItems.length === 0) return;

    setIsBatchCreatingProducts(true);
    try {
      const createdProducts: Product[] = [];
      const newMappings: Record<string, string> = {};
      const pool: any[] = [...products];
      let autoLinkedCount = 0;

      for (const item of unmappedItems) {
        // Verifica se já criamos um produto com mesmo cProd neste lote
        if (newMappings[item.cProd]) continue;

        // Antes de criar, verifica match inteligente contra produtos existentes + criados neste lote
        const existingMatch = findBestMatchingProduct(
          { cProd: item.cProd, cEAN: item.cEAN, xProd: item.xProd },
          pool,
          undefined,
          0.80
        );
        if (existingMatch) {
          newMappings[item.cProd] = existingMatch.product.id;
          autoLinkedCount++;
          continue;
        }

        const cleanEan = item.cEAN && item.cEAN !== 'SEM GTIN' && item.cEAN !== '0' ? item.cEAN.trim() : null;
        const rawCost = Number(item.vUnCom) || 0;
        const suggestedPrice = rawCost > 0 ? Number((rawCost * 1.4).toFixed(2)) : 0;

        const payload = sanitizeProductPayload(
          {
            name: item.xProd.trim(),
            category: guessCategoryFromName(item.xProd),
            unit: normalizeProductUnit(item.uCom),
            barcode: cleanEan,
            custo_medio: rawCost,
            price: suggestedPrice,
            ncm: (item.ncm || '03028990').replace(/\D/g, '') || '03028990',
            cfop: '5102',
            stock: 0,
            is_available: true,
            is_deleted: false
          },
          { includeId: false }
        );

        const saved = await insertProductResilient(payload);
        localDb.saveProduct(saved, false);
        createdProducts.push(saved);
        pool.push(saved);
        newMappings[item.cProd] = saved.id;
      }

      if (createdProducts.length > 0) {
        setProducts(prev => [...prev, ...createdProducts].sort((a, b) => a.name.localeCompare(b.name)));
      }
      setMappedProducts(prev => ({ ...prev, ...newMappings }));
      showNotification(
        'success',
        `⚡ ${createdProducts.length} produto(s) novo(s) cadastrado(s)` +
          (autoLinkedCount > 0 ? ` e ${autoLinkedCount} já existente(s) vinculado(s) automaticamente (evitou duplicar)!` : ' e vinculado(s) à nota automaticamente!')
      );
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao cadastrar produtos da nota: ' + err.message);
    } finally {
      setIsBatchCreatingProducts(false);
    }
  };

  // Suppliers Form/List
  const [supplierSearch, setSupplierSearch] = useState('');
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [newSupplier, setNewSupplier] = useState({
    cnpj_cpf: '',
    razao_social: '',
    nome_fantasia: '',
    telefone: '',
    email: '',
    endereco: ''
  });
  const [isSavingSupplier, setIsSavingSupplier] = useState(false);
  const [isDeletingSupplierId, setIsDeletingSupplierId] = useState<string | null>(null);

  // Purchase History State
  const [purchases, setPurchases] = useState<any[]>([]);
  const [expandedPurchase, setExpandedPurchase] = useState<string | null>(null);

  // Notification Banner
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    const handleGlobalScan = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if (isInput) return;

      const currentTime = Date.now();
      if (currentTime - lastCharTime > 100) {
        setBarcodeBuffer(e.key.length === 1 ? e.key : '');
      } else {
        if (e.key === 'Enter') {
          if (barcodeBuffer.length > 3) {
            handleBarcodeScanned(barcodeBuffer);
          }
          setBarcodeBuffer('');
        } else if (e.key.length === 1) {
          setBarcodeBuffer(prev => prev + e.key);
        }
      }
      setLastCharTime(currentTime);
    };

    window.addEventListener('keydown', handleGlobalScan);
    return () => window.removeEventListener('keydown', handleGlobalScan);
  }, [barcodeBuffer, lastCharTime, products, purchaseItems, activeTab]);

  const playBeep = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1200, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
    } catch (_) {}
  };

  const handleBarcodeScanned = (code: string) => {
    // 0. Reconhecimento automático de Chave de Acesso DANFE (44 dígitos)
    if (code.length === 44 && /^\d{44}$/.test(code)) {
      playBeep();
      setActiveTab('import_xml');
      setAccessKeyInput(code);
      handleImportByAccessKey(code);
      return;
    }

    if (activeTab !== 'new_purchase') return;

    if (code.length === 13 && code.startsWith('2')) {
      const plu6 = code.substring(1, 7); // e.g. "000657"
      const plu5 = code.substring(1, 6); // e.g. "00065"

      const valCents6 = Number(code.substring(7, 12));
      const valCents5 = Number(code.substring(6, 11));

      // 1. Try 6-digit PLU
      let prod = products.find(p => 
        (p.plu_codigo && (p.plu_codigo === plu6 || Number(p.plu_codigo) === Number(plu6))) ||
        (p.codigo_interno && (p.codigo_interno === plu6 || Number(p.codigo_interno) === Number(plu6))) ||
        (p.barcode && p.barcode.substring(1, 7) === plu6)
      );
      let valCents = valCents6;

      // 2. Try 5-digit PLU
      if (!prod) {
        prod = products.find(p => 
          (p.plu_codigo && (p.plu_codigo === plu5 || Number(p.plu_codigo) === Number(plu5))) ||
          (p.codigo_interno && (p.codigo_interno === plu5 || Number(p.codigo_interno) === Number(plu5))) ||
          (p.barcode && p.barcode.substring(1, 6) === plu5) ||
          (p.id.replace(/\D/g, '').substring(0, 5) === plu5)
        );
        valCents = valCents5;
      }

      if (prod) {
        const barcodeType = localStorage.getItem('scale_barcode_type') || 'price';
        let weight = 0;

        if (barcodeType === 'price') {
          const totalVal = valCents / 100;
          const retailPrice = prod.price || 10.00;
          weight = Number((totalVal / retailPrice).toFixed(3));
        } else {
          weight = Number((valCents / 1000).toFixed(3));
        }

        if (weight > 0) {
          const existing = purchaseItems.find(i => i.produto_id === prod.id);
          if (existing) {
            handleUpdateItemField(prod.id, 'quantidade', Number((existing.quantidade + weight).toFixed(3)));
            showNotification('success', `${prod.name} atualizado: +${weight.toFixed(3)} ${prod.unit}`);
          } else {
            const defaultLoc = locations[0]?.id || '';
            const costUnit = prod.custo_medio || 10.00;
            setPurchaseItems(prev => [...prev, {
              produto_id: prod.id,
              quantidade: weight,
              custo_unitario: costUnit,
              local_destino_id: defaultLoc,
              subtotal: Number((weight * costUnit).toFixed(2))
            }]);
            showNotification('success', `${prod.name} adicionado: ${weight.toFixed(3)} ${prod.unit}`);
          }
        }
        return;
      }
    }

    const standardProd = products.find(p => p.barcode === code || p.codigo_interno === code || p.plu_codigo === code);
    if (standardProd) {
      const existing = purchaseItems.find(i => i.produto_id === standardProd.id);
      if (existing) {
        handleUpdateItemField(standardProd.id, 'quantidade', existing.quantidade + 1);
        showNotification('success', `${standardProd.name} atualizado: +1 ${standardProd.unit}`);
      } else {
        const defaultLoc = locations[0]?.id || '';
        const costUnit = standardProd.custo_medio || 10.00;
        setPurchaseItems(prev => [...prev, {
          produto_id: standardProd.id,
          quantidade: 1,
          custo_unitario: costUnit,
          local_destino_id: defaultLoc,
          subtotal: costUnit
        }]);
        showNotification('success', `${standardProd.name} adicionado ao carrinho.`);
      }
    } else {
      // Produto não encontrado pelo leitor de código de barras: abre cadastro na hora!
      playBeep();
      showNotification('error', `Código ${code} não encontrado no estoque! Abrindo tela para cadastrar...`);
      handleOpenCreateProductModal({ barcode: code });
    }
  };

  const openWeighModal = (product: Product) => {
    setActiveWeighProduct(product);
    if (scale.status === 'connected') {
      scale.requestWeight();
    } else {
      scale.connect();
    }
  };

  const handleConfirmWeight = () => {
    if (activeWeighProduct && scale.weight > 0) {
      const existing = purchaseItems.find(i => i.produto_id === activeWeighProduct.id);
      if (existing) {
        handleUpdateItemField(activeWeighProduct.id, 'quantidade', scale.weight);
      } else {
        const defaultLoc = locations[0]?.id || '';
        const costUnit = activeWeighProduct.custo_medio || 10.00;
        setPurchaseItems(prev => [...prev, {
          produto_id: activeWeighProduct.id,
          quantidade: scale.weight,
          custo_unitario: costUnit,
          local_destino_id: defaultLoc,
          subtotal: Number((scale.weight * costUnit).toFixed(2))
        }]);
      }
      showNotification('success', `Peso confirmado para ${activeWeighProduct.name}: ${scale.weight.toFixed(3)} kg`);
      setActiveWeighProduct(null);
    }
  };

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 5000);
  };

  // Consulta CNPJ real na Receita Federal
  const fetchCnpjData = async (rawCnpj: string) => {
    const cleanCnpj = rawCnpj.replace(/\D/g, '');
    try {
      const res = await fetch(`https://minhareceita.org/${cleanCnpj}`);
      if (res.ok) {
        const d = await res.json();
        return {
          cnpj: cleanCnpj,
          razaoSocial: d.razao_social || 'Fornecedor',
          nomeFantasia: d.nome_fantasia || d.razao_social || 'Fornecedor',
          telefone: d.ddd_telefone_1 ? `(${d.ddd_telefone_1.slice(0,2)}) ${d.ddd_telefone_1.slice(2)}` : '',
          email: d.email || '',
          endereco: `${d.descricao_tipo_de_logradouro || ''} ${d.logradouro || ''}, ${d.numero || ''} - ${d.bairro || ''}, ${d.municipio || ''} - ${d.uf || ''}`
        };
      }
    } catch (e) {
      console.warn('Erro ao consultar Minha Receita:', e);
    }
    return null;
  };

  const handleImportByAccessKey = async (keyParam?: string) => {
    const key = (keyParam || accessKeyInput).replace(/\D/g, '').trim();
    if (key.length !== 44) {
      showNotification('error', `⚠️ Chave incompleta: você informou ${key.length} dígitos. A chave de acesso na DANFE possui exatamente 44 dígitos (faltam ${44 - key.length} dígitos). Digite ou bipe os 44 dígitos completos.`);
      return;
    }

    setIsFetchingKey(true);

    try {
      // 1. Tenta buscar o XML oficial diretamente na SEFAZ usando o Certificado Digital da empresa
      showNotification('success', 'Conectando à SEFAZ com o Certificado Digital A1 da Fish House...');
      const sefazRes = await sefazService.fetchInvoiceXmlByAccessKey(key);

      if (sefazRes.success && sefazRes.xml) {
        // Sucesso absoluto: XML recebido da SEFAZ! Processa todos os itens e faturas reais
        const parsed = parseNFXML(sefazRes.xml);
        setParsedInvoice(parsed);
        setActiveTab('import_xml');

        const cleanXmlCnpj = parsed.fornecedor.cnpj.replace(/\D/g, '');
        let matchedSup = suppliers.find(s => s.cnpj_cpf.replace(/\D/g, '') === cleanXmlCnpj);

        // Se o fornecedor do XML ainda não estiver cadastrado, cadastra automaticamente
        if (!matchedSup && cleanXmlCnpj) {
          const { data: autoSup } = await supabase
            .from('fornecedores')
            .insert([{
              cnpj_cpf: parsed.fornecedor.cnpj,
              razao_social: parsed.fornecedor.razaoSocial,
              nome_fantasia: parsed.fornecedor.nomeFantasia || parsed.fornecedor.razaoSocial,
              inscricao_estadual: parsed.fornecedor.ie || null,
              telefone: parsed.fornecedor.telefone || null,
              email: parsed.fornecedor.email || null,
              endereco: parsed.fornecedor.endereco || null
            }])
            .select()
            .single();

          if (autoSup) {
            matchedSup = autoSup;
            setSuppliers(prev => [...prev, autoSup].sort((a, b) => a.razao_social.localeCompare(b.razao_social)));
          }
        }

        const initialMap: Record<string, string> = {};

        if (matchedSup) {
          const { data: mappings } = await supabase
            .from('fornecedor_produto_mapeamento')
            .select('codigo_fornecedor, produto_id')
            .eq('fornecedor_id', matchedSup.id);

          parsed.itens.forEach(item => {
            const match = findBestMatchingProduct(item, products as any, mappings || [], 0.80);
            if (match) {
              initialMap[item.cProd] = match.product.id;
            }
          });
        } else {
          parsed.itens.forEach(item => {
            const match = findBestMatchingProduct(item, products as any, undefined, 0.80);
            if (match) {
              initialMap[item.cProd] = match.product.id;
            }
          });
        }

        setMappedProducts(initialMap);
        setAccessKeyInput('');
        showNotification('success', `⚡ NF-e #${parsed.numero} (${parsed.fornecedor.nomeFantasia || parsed.fornecedor.razaoSocial}) carregada com ${parsed.itens.length} produtos da SEFAZ!`);
        return;
      }

      // 2. Se a SEFAZ não liberou o XML completo: fallback inteligente
      // Extrai os metadados da chave (CNPJ do Fornecedor, Nº da NF-e, Ano/Mês) e pré-preenche a compra
      const cleanCnpj = key.substring(6, 20);
      const invoiceNum = parseInt(key.substring(25, 34), 10).toString();
      const yy = key.substring(2, 4);
      const mm = key.substring(4, 6);
      const defaultDate = `20${yy}-${mm}-01`;

      let matchedSup = suppliers.find(s => s.cnpj_cpf.replace(/\D/g, '') === cleanCnpj);
      if (!matchedSup) {
        const cnpjData = await fetchCnpjData(cleanCnpj);
        if (cnpjData) {
          const { data: newSup } = await supabase
            .from('fornecedores')
            .insert([{
              cnpj_cpf: cleanCnpj,
              razao_social: cnpjData.razaoSocial,
              nome_fantasia: cnpjData.nomeFantasia || cnpjData.razaoSocial,
              telefone: cnpjData.telefone || null,
              email: cnpjData.email || null,
              endereco: cnpjData.endereco || null
            }])
            .select()
            .single();

          if (newSup) {
            matchedSup = newSup;
            setSuppliers(prev => [...prev, newSup].sort((a, b) => a.razao_social.localeCompare(b.razao_social)));
          }
        }
      }

      if (matchedSup) {
        setSelectedSupplier(matchedSup.id);
      }
      setDocNumber(invoiceNum);
      if (!purchaseDate) {
        setPurchaseDate(new Date().toISOString().split('T')[0]);
      }
      setNotes(`Chave de Acesso DANFE: ${key}`);
      setActiveTab('new_purchase');

      const supName = matchedSup ? (matchedSup.nome_fantasia || matchedSup.razao_social) : `CNPJ ${cleanCnpj}`;
      showNotification(
        'info',
        `⏳ NF-e nº ${invoiceNum} (${supName}) identificada! O XML dos produtos ainda está na fila de processamento da SEFAZ. Você pode tentar novamente em instantes ou continuar a conferência agora (fornecedor e nº da nota já preenchidos).`
      );
    } catch (err: any) {
      console.error(err);
      const msg = err.message || String(err);
      if (msg.includes('Consumo Indevido') || msg.includes('20 consultas')) {
        showNotification(
          'error',
          '⏳ Limite da SEFAZ atingido (Consumo Indevido: máx. 20 consultas/hora). Para importar agora sem esperar 1 hora, basta arrastar o arquivo .XML da nota na tela abaixo ou clicar em "Registrar Compra".'
        );
      } else {
        showNotification('error', 'Falha ao processar chave da nota: ' + msg);
      }
    } finally {
      setIsFetchingKey(false);
    }
  };

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      // 1. Produtos: no Desktop prioriza localDb (baixa apenas se vazio); na Web consulta Supabase
      if (isDesktop) {
        let localProds = localDb.getProducts().filter((p: any) => p.is_deleted !== true);
        if (localProds.length === 0) {
          const res = await syncEngine.downloadInitialCatalog(false);
          if (res.success) {
            localProds = localDb.getProducts().filter((p: any) => p.is_deleted !== true);
          }
        }
        setProducts(localProds);
      } else {
        const { data: prods } = await supabase
          .from('products')
          .select('id, name, unit, barcode, custo_medio, price, plu_codigo')
          .or('is_deleted.is.null,is_deleted.eq.false')
          .order('name');
        setProducts(prods || []);
      }

      // 2. Fetch suppliers
      const { data: sups } = await supabase.from('fornecedores').select('id, cnpj_cpf, razao_social, nome_fantasia, inscricao_estadual, telefone, email, endereco').order('razao_social');
      setSuppliers(sups || []);

      // 3. Fetch stock locations
      const { data: locs } = await supabase.from('locais_estoque').select('id, nome, tipo').eq('ativo', true).order('nome');
      setLocations(locs || []);
      if (locs && locs.length > 0) {
        setXmlLocationId(locs[0].id);
      }

      // 4. Fetch companies
      const { data: comps } = await supabase.from('empresas').select('id, nome_fantasia, cnpj, razao_social, inscricao_estadual, endereco_cidade, endereco_estado');
      setCompanies(comps || []);
      if (comps && comps.length > 0) {
        setActiveCompany(comps[0]);
      }

      // Fetch history
      await fetchPurchaseHistory();

    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao carregar dados: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const fetchPurchaseHistory = async () => {
    const { data, error } = await supabase
      .from('compras')
      .select(`
        *,
        fornecedores (razao_social, nome_fantasia),
        empresas (nome_fantasia),
        compra_itens (
          id,
          quantidade,
          custo_unitario,
          local_destino_id,
          products (name, unit),
          locais_estoque (nome)
        )
      `)
      .order('data_compra', { ascending: false })
      .limit(50);

    if (!error) {
      setPurchases(data || []);
    }
  };

  // Add Item to Purchase Form
  const handleAddPurchaseItem = (productId: string) => {
    if (!productId) return;
    if (purchaseItems.some(i => i.produto_id === productId)) return;
    
    const defaultLoc = locations[0]?.id || '';
    
    setPurchaseItems(prev => [...prev, {
      produto_id: productId,
      quantidade: 10,
      custo_unitario: 10.00,
      local_destino_id: defaultLoc,
      subtotal: 100.00
    }]);
  };

  const handleRemovePurchaseItem = (productId: string) => {
    setPurchaseItems(prev => prev.filter(i => i.produto_id !== productId));
  };

  const handleUpdateItemField = (productId: string, field: keyof PurchaseItem, value: any) => {
    setPurchaseItems(prev => prev.map(item => {
      if (item.produto_id === productId) {
        const updatedItem = { ...item, [field]: value };
        if (field === 'quantidade' || field === 'custo_unitario') {
          updatedItem.subtotal = Number((updatedItem.quantidade * updatedItem.custo_unitario).toFixed(2));
        }
        return updatedItem;
      }
      return item;
    }));
  };

  const calculateTotal = () => {
    return purchaseItems.reduce((sum, item) => sum + item.subtotal, 0);
  };

  // Submit Purchase
  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplier || purchaseItems.length === 0 || !activeCompany) {
      showNotification('error', 'Preencha todos os campos obrigatórios e adicione itens.');
      return;
    }

    setIsSubmittingPurchase(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const totalVal = calculateTotal();

      // 1. Insert into public.compras
      const { data: purchase, error: purchaseErr } = await supabase
        .from('compras')
        .insert({
          fornecedor_id: selectedSupplier,
          empresa_id: activeCompany.id,
          numero_documento: docNumber || null,
          data_compra: new Date(purchaseDate).toISOString(),
          valor_total: totalVal,
          status: 'confirmada',
          observacoes: notes || null
        })
        .select()
        .single();

      if (purchaseErr) throw purchaseErr;

      // 2. Loop items to save and adjust stock
      for (const item of purchaseItems) {
        // Insert item record
        const { error: itemErr } = await supabase
          .from('compra_itens')
          .insert({
            compra_id: purchase.id,
            produto_id: item.produto_id,
            quantidade: item.quantidade,
            custo_unitario: item.custo_unitario,
            local_destino_id: item.local_destino_id
          });
        if (itemErr) throw itemErr;

        // Upsert stock balance at local_destino (priorizando estoque local quando Loja no Desktop)
        const destLoc = locations.find(l => l.id === item.local_destino_id);
        const isLoja = destLoc?.tipo === 'loja' || (!locations.some(l => l.tipo === 'loja') && locations[0]?.id === item.local_destino_id);

        const { data: existing } = await supabase
          .from('saldos_estoque')
          .select('id, saldo_atual')
          .eq('produto_id', item.produto_id)
          .eq('local_estoque_id', item.local_destino_id)
          .maybeSingle();

        const localProd = isDesktop ? localDb.getProducts().find((p: any) => p.id === item.produto_id) : null;
        const currentStock = isLoja && isDesktop && localProd && localProd.stock !== undefined && localProd.stock !== null
          ? Number(localProd.stock)
          : existing
          ? Number(existing.saldo_atual)
          : 0;
        const newStock = Number((currentStock + item.quantidade).toFixed(3));

        const { error: stockErr } = await supabase
          .from('saldos_estoque')
          .upsert(
            {
              produto_id: item.produto_id,
              local_estoque_id: item.local_destino_id,
              saldo_atual: newStock,
              saldo_reservado: 0
            },
            { onConflict: 'produto_id,local_estoque_id' }
          );
        if (stockErr) throw stockErr;

        // Log movement
        const { error: logErr } = await supabase
          .from('movimentacoes_estoque')
          .insert({
            produto_id: item.produto_id,
            origem_local_id: null,
            destino_local_id: item.local_destino_id,
            tipo_movimentacao: 'entrada_compra',
            quantidade: item.quantidade,
            custo_unitario: item.custo_unitario,
            motivo: `Compra de Mercadoria Doc #${docNumber || 'Sem Doc'}`,
            usuario_id: user?.id,
            referencia_tipo: 'compra',
            referencia_id: purchase.id
          });
        if (logErr) throw logErr;

        // Calculate and update Weighted Average Cost (Custo Médio Ponderado)
        const prod = products.find(p => p.id === item.produto_id);
        const currentCusto = prod?.custo_medio ? Number(prod.custo_medio) : Number(item.custo_unitario);
        
        const newCusto = newStock > 0 
          ? Number((((currentStock * currentCusto) + (item.quantidade * item.custo_unitario)) / newStock).toFixed(2))
          : item.custo_unitario;

        if (isLoja) {
          await supabase.from('products').update({ stock: newStock, custo_medio: newCusto }).eq('id', item.produto_id);
        } else {
          await supabase.from('products').update({ custo_medio: newCusto }).eq('id', item.produto_id);
        }
        localDb.updateProduct(item.produto_id, isLoja ? { stock: newStock, custo_medio: newCusto } : { custo_medio: newCusto }, false);
      }

      // 3. Create contas_pagar title
      const supplierObj = suppliers.find(s => s.id === selectedSupplier);
      const supplierName = supplierObj?.nome_fantasia || supplierObj?.razao_social || 'Fornecedor';
      
      const { error: finErr } = await supabase
        .from('contas_pagar')
        .insert({
          empresa_id: activeCompany.id,
          fornecedor_id: selectedSupplier,
          compra_id: purchase.id,
          descricao: `Compra Mercadorias Doc #${docNumber || 'Sem Doc'} - Fornecedor ${supplierName}`,
          categoria: 'compra_mercadoria',
          valor: totalVal,
          vencimento: dueDate,
          status: 'pendente'
        });

      if (finErr) throw finErr;

      showNotification('success', 'Compra registrada, estoque atualizado e Conta a Pagar gerada!');
      
      // Reset form
      setPurchaseItems([]);
      setDocNumber('');
      setSelectedSupplier('');
      setNotes('');

      // Refresh data
      await fetchPurchaseHistory();
      await fetchInitialData();

    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Falha ao registrar compra: ' + err.message);
    } finally {
      setIsSubmittingPurchase(false);
    }
  };

  // XML Parser Function
  const parseNFXML = (xmlText: string) => {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
    
    const getTagText = (parent: Element | Document, tagName: string): string => {
      const el = parent.getElementsByTagName(tagName)[0];
      return el ? el.textContent || '' : '';
    };

    const numero = getTagText(xmlDoc, 'nNF');
    const dhEmi = getTagText(xmlDoc, 'dhEmi') || getTagText(xmlDoc, 'dEmi');
    const total = Number(getTagText(xmlDoc, 'vNF') || '0');

    const emit = xmlDoc.getElementsByTagName('emit')[0];
    if (!emit) throw new Error('XML inválido: tag <emit> emissora não encontrada.');

    const supplierCnpj = getTagText(emit, 'CNPJ') || getTagText(emit, 'CPF');
    const supplierRazao = getTagText(emit, 'xNome');
    const supplierFantasia = getTagText(emit, 'xFant') || supplierRazao;
    const supplierIe = getTagText(emit, 'IE');
    const supplierTel = getTagText(emit, 'fone');
    const supplierEmail = getTagText(emit, 'email');
    
    const enderEmit = emit.getElementsByTagName('enderEmit')[0];
    let supplierAddress = '';
    if (enderEmit) {
      const logradouro = getTagText(enderEmit, 'xLgr');
      const nro = getTagText(enderEmit, 'nro');
      const bairro = getTagText(enderEmit, 'xBairro');
      const mun = getTagText(enderEmit, 'xMun');
      const uf = getTagText(enderEmit, 'UF');
      const cep = getTagText(enderEmit, 'CEP');
      supplierAddress = `${logradouro}, ${nro} - ${bairro}, ${mun} - ${uf} (CEP: ${cep})`;
    }

    const detTags = xmlDoc.getElementsByTagName('det');
    const itens = [];
    for (let i = 0; i < detTags.length; i++) {
      const det = detTags[i];
      const prodTag = det.getElementsByTagName('prod')[0];
      if (prodTag) {
        itens.push({
          cProd: getTagText(prodTag, 'cProd'),
          cEAN: getTagText(prodTag, 'cEAN'),
          xProd: getTagText(prodTag, 'xProd'),
          qCom: Number(getTagText(prodTag, 'qCom') || '0'),
          uCom: getTagText(prodTag, 'uCom'),
          vUnCom: Number(getTagText(prodTag, 'vUnCom') || '0'),
          vProd: Number(getTagText(prodTag, 'vProd') || '0'),
          ncm: getTagText(prodTag, 'NCM') || '03028990',
          cfop: getTagText(prodTag, 'CFOP') || '5102'
        });
      }
    }

    const dupTags = xmlDoc.getElementsByTagName('dup');
    const duplicatas = [];
    for (let i = 0; i < dupTags.length; i++) {
      const dup = dupTags[i];
      duplicatas.push({
        numero: getTagText(dup, 'nDup') || `Parc. ${i+1}`,
        vencimento: getTagText(dup, 'dVenc'),
        valor: Number(getTagText(dup, 'vDup') || '0')
      });
    }

    return {
      numero,
      dataEmissao: dhEmi ? dhEmi.substring(0, 10) : new Date().toISOString().split('T')[0],
      total,
      fornecedor: {
        cnpj: supplierCnpj,
        razaoSocial: supplierRazao,
        nomeFantasia: supplierFantasia,
        ie: supplierIe,
        telefone: supplierTel,
        email: supplierEmail,
        endereco: supplierAddress
      },
      itens,
      duplicatas
    };
  };

  // Handle XML File Drag/Upload
  const handleXmlFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setXmlFile(file);
    await processXmlFile(file);
  };

  const processXmlFile = async (file: File) => {
    setIsParsingXml(true);
    try {
      const text = await file.text();
      const parsed = parseNFXML(text);
      setParsedInvoice(parsed);

      // Match supplier
      const cleanXmlCnpj = parsed.fornecedor.cnpj.replace(/\D/g, '');
      const matchedSup = suppliers.find(s => s.cnpj_cpf.replace(/\D/g, '') === cleanXmlCnpj);

      const initialMap: Record<string, string> = {};
      
      if (matchedSup) {
        // Load existing product mappings for this supplier
        const { data: mappings } = await supabase
          .from('fornecedor_produto_mapeamento')
          .select('id, fornecedor_id, codigo_fornecedor, produto_id')
          .eq('fornecedor_id', matchedSup.id);

        parsed.itens.forEach(item => {
          const match = findBestMatchingProduct(item, products as any, mappings || [], 0.80);
          if (match) {
            initialMap[item.cProd] = match.product.id;
          }
        });
      } else {
        // Match by EAN, normalized name or fuzzy similarity >= 0.80
        parsed.itens.forEach(item => {
          const match = findBestMatchingProduct(item, products as any, undefined, 0.80);
          if (match) {
            initialMap[item.cProd] = match.product.id;
          }
        });
      }

      setMappedProducts(initialMap);
      showNotification('success', 'XML processado! Revise o faturamento e faça o mapeamento dos itens.');
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Falha ao processar arquivo XML: ' + err.message);
      setParsedInvoice(null);
      setXmlFile(null);
    } finally {
      setIsParsingXml(false);
    }
  };

  // Autocadastro de Fornecedor a partir do XML
  const handleAutoCreateSupplier = async () => {
    if (!parsedInvoice) return;
    setIsCreatingXmlSupplier(true);
    try {
      const { data, error } = await supabase
        .from('fornecedores')
        .insert([{
          cnpj_cpf: parsedInvoice.fornecedor.cnpj,
          razao_social: parsedInvoice.fornecedor.razaoSocial,
          nome_fantasia: parsedInvoice.fornecedor.nomeFantasia || parsedInvoice.fornecedor.razaoSocial,
          inscricao_estadual: parsedInvoice.fornecedor.ie,
          telefone: parsedInvoice.fornecedor.telefone,
          email: parsedInvoice.fornecedor.email,
          endereco: parsedInvoice.fornecedor.endereco
        }])
        .select()
        .single();

      if (error) throw error;

      setSuppliers(prev => [...prev, data].sort((a,b) => a.razao_social.localeCompare(b.razao_social)));
      showNotification('success', 'Fornecedor cadastrado automaticamente a partir do XML!');
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao cadastrar fornecedor: ' + err.message);
    } finally {
      setIsCreatingXmlSupplier(false);
    }
  };

  // Confirm XML Import
  const handleConfirmXmlImport = async () => {
    if (!parsedInvoice || !xmlLocationId || !activeCompany) return;

    // Validate that all items are mapped
    const allMapped = parsedInvoice.itens.every(item => mappedProducts[item.cProd]);
    if (!allMapped) {
      showNotification('error', 'Associe todos os itens da nota fiscal aos produtos do seu estoque antes de importar.');
      return;
    }

    setIsImportingXml(true);
    try {
      const cleanXmlCnpj = parsedInvoice.fornecedor.cnpj.replace(/\D/g, '');
      let supplierObj = suppliers.find(s => s.cnpj_cpf.replace(/\D/g, '') === cleanXmlCnpj);

      // Se o fornecedor ainda não estiver cadastrado, cadastra automaticamente
      if (!supplierObj) {
        const { data: createdSup, error: supErr } = await supabase
          .from('fornecedores')
          .insert([{
            cnpj_cpf: parsedInvoice.fornecedor.cnpj,
            razao_social: parsedInvoice.fornecedor.razaoSocial,
            nome_fantasia: parsedInvoice.fornecedor.nomeFantasia || parsedInvoice.fornecedor.razaoSocial,
            inscricao_estadual: parsedInvoice.fornecedor.ie || null,
            telefone: parsedInvoice.fornecedor.telefone || null,
            email: parsedInvoice.fornecedor.email || null,
            endereco: parsedInvoice.fornecedor.endereco || null
          }])
          .select()
          .single();

        if (supErr) throw supErr;
        supplierObj = createdSup;
        setSuppliers(prev => [...prev, createdSup].sort((a, b) => a.razao_social.localeCompare(b.razao_social)));
      }

      const { data: { user } } = await supabase.auth.getUser();

      // 1. Save new mappings in public.fornecedor_produto_mapeamento
      for (const item of parsedInvoice.itens) {
        const targetProdId = mappedProducts[item.cProd];
        
        // Check if mapping already exists
        const { data: existingMap } = await supabase
          .from('fornecedor_produto_mapeamento')
          .select('id')
          .eq('fornecedor_id', supplierObj.id)
          .eq('codigo_fornecedor', item.cProd)
          .maybeSingle();

        if (!existingMap) {
          await supabase
            .from('fornecedor_produto_mapeamento')
            .insert({
              fornecedor_id: supplierObj.id,
              codigo_fornecedor: item.cProd,
              produto_id: targetProdId
            });
        } else {
          await supabase
            .from('fornecedor_produto_mapeamento')
            .update({ produto_id: targetProdId })
            .eq('id', existingMap.id);
        }
      }

      // 2. Insert into public.compras
      const { data: purchase, error: purchaseErr } = await supabase
        .from('compras')
        .insert({
          fornecedor_id: supplierObj.id,
          empresa_id: activeCompany.id,
          numero_documento: parsedInvoice.numero,
          data_compra: new Date(parsedInvoice.dataEmissao).toISOString(),
          valor_total: parsedInvoice.total,
          status: 'confirmada',
          observacoes: `Importação Automática via XML NF-e #${parsedInvoice.numero}`
        })
        .select()
        .single();

      if (purchaseErr) throw purchaseErr;

      // 3. Loop items to save and adjust stock
      for (const item of parsedInvoice.itens) {
        const prodId = mappedProducts[item.cProd];

        // Insert item record
        const { error: itemErr } = await supabase
          .from('compra_itens')
          .insert({
            compra_id: purchase.id,
            produto_id: prodId,
            quantidade: item.qCom,
            custo_unitario: item.vUnCom,
            local_destino_id: xmlLocationId
          });
        if (itemErr) throw itemErr;

        // Upsert stock balance at target destination (priorizando estoque local quando Loja no Desktop)
        const destLoc = locations.find(l => l.id === xmlLocationId);
        const isLoja = destLoc?.tipo === 'loja' || (!locations.some(l => l.tipo === 'loja') && locations[0]?.id === xmlLocationId);

        const { data: existing } = await supabase
          .from('saldos_estoque')
          .select('id, saldo_atual')
          .eq('produto_id', prodId)
          .eq('local_estoque_id', xmlLocationId)
          .maybeSingle();

        const localProd = isDesktop ? localDb.getProducts().find((p: any) => p.id === prodId) : null;
        const currentStock = isLoja && isDesktop && localProd && localProd.stock !== undefined && localProd.stock !== null
          ? Number(localProd.stock)
          : existing
          ? Number(existing.saldo_atual)
          : 0;
        const newStock = Number((currentStock + item.qCom).toFixed(3));

        const { error: stockErr } = await supabase
          .from('saldos_estoque')
          .upsert(
            {
              produto_id: prodId,
              local_estoque_id: xmlLocationId,
              saldo_atual: newStock,
              saldo_reservado: 0
            },
            { onConflict: 'produto_id,local_estoque_id' }
          );
        if (stockErr) throw stockErr;

        // Log movement
        const { error: logErr } = await supabase
          .from('movimentacoes_estoque')
          .insert({
            produto_id: prodId,
            origem_local_id: null,
            destino_local_id: xmlLocationId,
            tipo_movimentacao: 'entrada_compra',
            quantidade: item.qCom,
            custo_unitario: item.vUnCom,
            motivo: `NF-e XML Import Doc #${parsedInvoice.numero}`,
            usuario_id: user?.id,
            referencia_tipo: 'compra',
            referencia_id: purchase.id
          });
        if (logErr) throw logErr;

        // Update Average Cost Price (Custo Médio Ponderado)
        const prodObj = products.find(p => p.id === prodId);
        const currentCusto = prodObj?.custo_medio ? Number(prodObj.custo_medio) : Number(item.vUnCom);
        
        const newCusto = newStock > 0 
          ? Number((((currentStock * currentCusto) + (item.qCom * item.vUnCom)) / newStock).toFixed(2))
          : item.vUnCom;

        if (isLoja) {
          await supabase.from('products').update({ stock: newStock, custo_medio: newCusto }).eq('id', prodId);
        } else {
          await supabase.from('products').update({ custo_medio: newCusto }).eq('id', prodId);
        }
        localDb.updateProduct(prodId, isLoja ? { stock: newStock, custo_medio: newCusto } : { custo_medio: newCusto }, false);
      }

      // 4. Generate Contas a Pagar titles based on duplicatas
      const supplierName = supplierObj.nome_fantasia || supplierObj.razao_social;
      if (parsedInvoice.duplicatas.length > 0) {
        for (const dup of parsedInvoice.duplicatas) {
          await supabase
            .from('contas_pagar')
            .insert({
              empresa_id: activeCompany.id,
              fornecedor_id: supplierObj.id,
              compra_id: purchase.id,
              descricao: `NF-e #${parsedInvoice.numero} Parc. ${dup.numero} - ${supplierName}`,
              categoria: 'compra_mercadoria',
              valor: dup.valor,
              vencimento: dup.vencimento,
              status: 'pendente'
            });
        }
      } else {
        // Fallback to single duplicata with 15 days if no duplicatas inside XML
        const fallbackDue = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
        await supabase
          .from('contas_pagar')
          .insert({
            empresa_id: activeCompany.id,
            fornecedor_id: supplierObj.id,
            compra_id: purchase.id,
            descricao: `NF-e #${parsedInvoice.numero} - Única - ${supplierName}`,
            categoria: 'compra_mercadoria',
            valor: parsedInvoice.total,
            vencimento: fallbackDue,
            status: 'pendente'
          });
      }

      showNotification('success', 'Nota Fiscal importada com sucesso! Estoque e Custos Médios atualizados, Contas a Pagar geradas.');
      
      // Clear state and redirect to history
      setXmlFile(null);
      setParsedInvoice(null);
      setMappedProducts({});
      setActiveTab('history');
      await fetchPurchaseHistory();
      await fetchInitialData();

    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao finalizar importação: ' + err.message);
    } finally {
      setIsImportingXml(false);
    }
  };

  // Suppliers CRUD
  const handleOpenCreateSupplier = () => {
    setEditingSupplierId(null);
    setNewSupplier({
      cnpj_cpf: '',
      razao_social: '',
      nome_fantasia: '',
      telefone: '',
      email: '',
      endereco: ''
    });
    setIsSupplierModalOpen(true);
  };

  const handleOpenEditSupplier = (sup: Supplier) => {
    setEditingSupplierId(sup.id);
    setNewSupplier({
      cnpj_cpf: sup.cnpj_cpf || '',
      razao_social: sup.razao_social || '',
      nome_fantasia: sup.nome_fantasia || '',
      telefone: sup.telefone || '',
      email: sup.email || '',
      endereco: sup.endereco || ''
    });
    setIsSupplierModalOpen(true);
  };

  const handleDeleteSupplier = async (sup: Supplier) => {
    const supName = sup.nome_fantasia || sup.razao_social;
    if (!window.confirm(`Tem certeza que deseja excluir o fornecedor "${supName}"? Esta ação removerá o registro do cadastro.`)) {
      return;
    }

    setIsDeletingSupplierId(sup.id);
    try {
      const { error } = await supabase
        .from('fornecedores')
        .delete()
        .eq('id', sup.id);

      if (error) throw error;

      setSuppliers(prev => prev.filter(s => s.id !== sup.id));
      if (selectedSupplier === sup.id) {
        setSelectedSupplier('');
      }
      showNotification('success', `Fornecedor "${supName}" excluído com sucesso!`);
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao excluir fornecedor: ' + err.message);
    } finally {
      setIsDeletingSupplierId(null);
    }
  };

  // Save Supplier (Create or Update)
  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSupplier.cnpj_cpf.trim() || !newSupplier.razao_social.trim()) {
      showNotification('error', 'Informe o CNPJ/CPF e a Razão Social.');
      return;
    }

    setIsSavingSupplier(true);
    try {
      if (editingSupplierId) {
        const { data, error } = await supabase
          .from('fornecedores')
          .update({
            cnpj_cpf: newSupplier.cnpj_cpf.trim(),
            razao_social: newSupplier.razao_social.trim(),
            nome_fantasia: newSupplier.nome_fantasia.trim() || null,
            telefone: newSupplier.telefone.trim() || null,
            email: newSupplier.email.trim() || null,
            endereco: newSupplier.endereco.trim() || null
          })
          .eq('id', editingSupplierId)
          .select()
          .single();

        if (error) throw error;

        setSuppliers(prev => prev.map(s => s.id === data.id ? { ...s, ...data } : s).sort((a,b)=> a.razao_social.localeCompare(b.razao_social)));
        showNotification('success', 'Fornecedor atualizado com sucesso!');
      } else {
        const { data, error } = await supabase
          .from('fornecedores')
          .insert([{
            cnpj_cpf: newSupplier.cnpj_cpf.trim(),
            razao_social: newSupplier.razao_social.trim(),
            nome_fantasia: newSupplier.nome_fantasia.trim() || null,
            telefone: newSupplier.telefone.trim() || null,
            email: newSupplier.email.trim() || null,
            endereco: newSupplier.endereco.trim() || null
          }])
          .select()
          .single();

        if (error) throw error;

        setSuppliers(prev => [...prev, data].sort((a,b)=> a.razao_social.localeCompare(b.razao_social)));
        setSelectedSupplier(data.id);
        showNotification('success', 'Fornecedor cadastrado com sucesso!');
      }

      setIsSupplierModalOpen(false);
      setEditingSupplierId(null);
      setNewSupplier({
        cnpj_cpf: '',
        razao_social: '',
        nome_fantasia: '',
        telefone: '',
        email: '',
        endereco: ''
      });
    } catch (err: any) {
      console.error(err);
      showNotification('error', 'Erro ao salvar fornecedor: ' + err.message);
    } finally {
      setIsSavingSupplier(false);
    }
  };

  return (
    <div className="p-4 md:p-8 space-y-8 min-h-screen bg-ink-950 text-white">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold text-white flex items-center gap-3">
            <ShoppingBag className="text-gold-500 w-8 h-8" /> Compras e Fornecedores
          </h1>
          <p className="text-gray-400 mt-1">Lançamento de compras de fornecedores, alimentação de estoque e contas a pagar.</p>
        </div>

        {/* Tabs */}
        <div className="flex bg-white/5 p-1 rounded-xl border border-white/5 self-start md:self-center overflow-x-auto max-w-full">
          {[
            { id: 'new_purchase', label: 'Registrar Compra', icon: Plus },
            { id: 'import_xml', label: 'Importar XML NF-e', icon: Upload },
            { id: 'history', label: 'Histórico de Compras', icon: FileText },
            { id: 'suppliers', label: 'Fornecedores', icon: Users }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2 font-bold rounded-lg text-xs md:text-sm transition-all flex items-center gap-2 whitespace-nowrap ${
                activeTab === tab.id 
                ? 'bg-gold-500 text-ink-950 shadow-lg shadow-gold-500/10' 
                : 'text-gray-400 hover:text-white'
              }`}
            >
              <tab.icon className="w-4 h-4" /> {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Notifications banner */}
      <AnimatePresence>
        {notification && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`p-4 rounded-2xl border text-sm font-bold flex items-center gap-3 ${
              notification.type === 'success' 
              ? 'bg-green-500/10 border-green-500/30 text-green-400' 
              : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            {notification.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
            {notification.message}
          </motion.div>
        )}
      </AnimatePresence>

      {loading ? (
        <div className="space-y-6 animate-pulse">
          <div className="h-12 bg-white/5 rounded-2xl w-full" />
          <div className="h-96 bg-white/5 rounded-3xl" />
        </div>
      ) : (
        <div className="space-y-6">
          
          {/* TAB 1: NEW PURCHASE */}
          {activeTab === 'new_purchase' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              
              {/* Items Table Panel */}
              <div className="lg:col-span-2 space-y-6">
                <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
                  <h3 className="text-lg font-display font-bold text-white border-b border-white/5 pb-4">
                    Itens da Compra
                  </h3>

                  {purchaseItems.length === 0 ? (
                    <div className="py-24 text-center text-gray-500 italic flex flex-col items-center justify-center">
                      <ShoppingBag className="w-12 h-12 opacity-10 mb-4" />
                      Nenhum item adicionado ainda. Escolha produtos na barra lateral.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {purchaseItems.map(item => {
                        const prod = products.find(p => p.id === item.produto_id);
                        return (
                          <div 
                            key={item.produto_id}
                            className="bg-white/5 border border-white/5 rounded-2xl p-4 space-y-4 sm:space-y-0 sm:flex sm:items-center sm:gap-4 hover:bg-white/10 transition-all"
                          >
                            <div className="flex-1 min-w-0">
                              <p className="font-bold text-white text-sm truncate">{prod?.name}</p>
                              <p className="text-[10px] text-gray-500 font-bold uppercase mt-0.5">Unidade: {prod?.unit}</p>
                            </div>
                            
                            <div className="grid grid-cols-2 sm:flex sm:items-center gap-3 w-full sm:w-auto">
                              <div className="space-y-1">
                                <label className="text-[8px] text-gray-500 font-black uppercase tracking-widest ml-1">Quantidade</label>
                                <div className="flex gap-1">
                                  <input 
                                    type="number"
                                    step="0.001"
                                    value={item.quantidade}
                                    onChange={e => handleUpdateItemField(item.produto_id, 'quantidade', Number(e.target.value))}
                                    className="w-full sm:w-24 bg-ink-950 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none"
                                  />
                                  {prod?.unit === 'kg' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        openWeighModal(prod);
                                      }}
                                      className="p-2 bg-gold-500/10 hover:bg-gold-500/20 text-gold-500 border border-gold-500/20 rounded-xl transition-all"
                                      title="Ler Peso da Balança"
                                    >
                                      <Barcode className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                              
                              <div className="space-y-1">
                                <label className="text-[8px] text-gray-500 font-black uppercase tracking-widest ml-1">Custo Unit (R$)</label>
                                <input 
                                  type="number"
                                  step="0.01"
                                  value={item.custo_unitario}
                                  onChange={e => handleUpdateItemField(item.produto_id, 'custo_unitario', Number(e.target.value))}
                                  className="w-full sm:w-28 bg-ink-950 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="text-[8px] text-gray-500 font-black uppercase tracking-widest ml-1">Local Destino</label>
                                <select 
                                  value={item.local_destino_id}
                                  onChange={e => handleUpdateItemField(item.produto_id, 'local_destino_id', e.target.value)}
                                  className="w-full sm:w-36 bg-ink-950 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none cursor-pointer"
                                  style={{ colorScheme: 'dark' }}
                                >
                                  {locations.map(loc => (
                                    <option key={loc.id} value={loc.id}>{loc.nome}</option>
                                  ))}
                                </select>
                              </div>

                              <div className="text-right sm:pr-2 min-w-[70px] flex flex-col justify-end">
                                <span className="text-[8px] text-gray-500 font-black uppercase tracking-widest block">Subtotal</span>
                                <span className="text-xs font-black text-white whitespace-nowrap">R$ {item.subtotal.toFixed(2)}</span>
                              </div>

                              <div className="flex items-end justify-end h-full">
                                <button 
                                  onClick={() => handleRemovePurchaseItem(item.produto_id)}
                                  className="p-2 bg-red-500/10 text-red-500 border border-red-500/20 rounded-xl hover:bg-red-500/20 transition-all self-end"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Form Sidebar & Search */}
              <div className="space-y-6">
                <form onSubmit={handleSubmitPurchase} className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-4">
                  <h3 className="text-lg font-display font-bold text-white border-b border-white/5 pb-4">
                    Ficha da Compra
                  </h3>

                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Fornecedor *</label>
                    <div className="flex gap-2">
                      <select 
                        required
                        value={selectedSupplier}
                        onChange={e => setSelectedSupplier(e.target.value)}
                        className="flex-1 bg-ink-950 border border-white/10 rounded-xl px-3 py-3 text-xs text-white focus:outline-none cursor-pointer"
                        style={{ colorScheme: 'dark' }}
                      >
                        <option value="">Selecione o Fornecedor...</option>
                        {suppliers.map(sup => (
                          <option key={sup.id} value={sup.id}>{sup.nome_fantasia || sup.razao_social}</option>
                        ))}
                      </select>
                      <button 
                        type="button" 
                        onClick={handleOpenCreateSupplier}
                        className="p-3 bg-white/5 border border-white/10 hover:bg-white/10 rounded-xl text-gold-500 transition-all"
                        title="Cadastrar Novo Fornecedor"
                      >
                        <UserPlus className="w-4.5 h-4.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Nº Nota / Documento</label>
                    <input 
                      type="text"
                      placeholder="Ex: NF-e 004.854"
                      value={docNumber}
                      onChange={e => setDocNumber(e.target.value)}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Data Compra</label>
                      <input 
                        type="date"
                        value={purchaseDate}
                        onChange={e => setPurchaseDate(e.target.value)}
                        className="w-full bg-ink-950 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none"
                        style={{ colorScheme: 'dark' }}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Venc. Financeiro</label>
                      <input 
                        type="date"
                        value={dueDate}
                        onChange={e => setDueDate(e.target.value)}
                        className="w-full bg-ink-950 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none"
                        style={{ colorScheme: 'dark' }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Observações</label>
                    <textarea 
                      rows={2}
                      placeholder="Observações adicionais..."
                      value={notes}
                      onChange={e => setNotes(e.target.value)}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none resize-none"
                    />
                  </div>

                  <div className="border-t border-white/5 pt-4 flex justify-between items-center">
                    <span className="text-xs text-gray-400 font-bold uppercase">Total da Compra:</span>
                    <span className="text-xl font-black text-gold-500">R$ {calculateTotal().toFixed(2)}</span>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmittingPurchase || purchaseItems.length === 0}
                    className="w-full bg-gold-500 hover:bg-gold-600 disabled:opacity-50 text-ink-950 font-black py-4 rounded-xl text-xs uppercase tracking-widest transition-all shadow-lg shadow-gold-500/10 flex items-center justify-center gap-1.5"
                  >
                    {isSubmittingPurchase ? (
                      <RefreshCcw className="w-4 h-4 animate-spin" />
                    ) : (
                      'Confirmar e Alimentar Estoque'
                    )}
                  </button>
                </form>

                {/* Products Quick Selector */}
                <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-display font-bold text-white">Adicionar Produtos</h3>
                    <button
                      type="button"
                      onClick={() => handleOpenCreateProductModal({})}
                      className="px-3 py-1.5 bg-gold-500/10 hover:bg-gold-500/20 text-gold-500 border border-gold-500/20 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 transition-all"
                      title="Cadastrar Novo Produto"
                    >
                      <Plus className="w-3.5 h-3.5" /> Novo Produto
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto pr-1 space-y-2 custom-scrollbar">
                    {products.map(p => {
                      const added = purchaseItems.some(i => i.produto_id === p.id);
                      return (
                        <div key={p.id} className="flex gap-2">
                          <button
                            onClick={() => handleAddPurchaseItem(p.id)}
                            disabled={added}
                            className={`flex-1 text-left p-3 rounded-xl border transition-all text-xs flex justify-between items-center ${
                              added 
                              ? 'bg-white/5 border-white/5 text-gray-500 cursor-not-allowed'
                              : 'bg-ink-950 border-white/5 text-white hover:border-gold-500/20 hover:bg-white/5'
                            }`}
                          >
                            <span className="font-bold truncate max-w-[140px]">{p.name}</span>
                            <span className="shrink-0 text-[10px] text-gray-500 font-bold uppercase">{p.unit}</span>
                          </button>
                          {p.unit === 'kg' && !added && (
                            <button
                              type="button"
                              onClick={() => {
                                openWeighModal(p);
                              }}
                              className="p-3 bg-gold-500/10 hover:bg-gold-500/20 text-gold-500 border border-gold-500/20 rounded-xl transition-all flex items-center justify-center shrink-0"
                              title="Pesar na Balança"
                            >
                              <Barcode className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: IMPORT XML NF-E */}
          {activeTab === 'import_xml' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 md:p-8 shadow-xl space-y-8">
              
              {/* Drag and Drop Area */}
              {!parsedInvoice ? (
                <div className="max-w-xl mx-auto space-y-6">
                  <h3 className="text-xl font-display font-bold text-white text-center">
                    Importação de Nota Fiscal Eletrônica (XML)
                  </h3>
                  <p className="text-xs text-gray-400 text-center leading-relaxed max-w-sm mx-auto">
                    Arraste o arquivo XML da NF-e emitido pelo fornecedor para fazer a reposição de estoque automática e gerar o financeiro.
                  </p>

                  <div 
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-white/10 hover:border-gold-500/30 bg-white/5 hover:bg-white/10 p-12 rounded-[2.5rem] text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-4 group"
                  >
                    <div className="w-16 h-16 bg-gold-500/10 text-gold-500 rounded-full flex items-center justify-center border border-gold-500/20 group-hover:scale-110 transition-transform">
                      <Upload className="w-8 h-8" />
                    </div>
                    <div>
                      <p className="font-bold text-sm text-white">Clique para selecionar ou arraste o XML</p>
                      <p className="text-[10px] text-gray-500 mt-1 uppercase font-bold tracking-widest">Apenas arquivos .xml da SEFAZ</p>
                    </div>
                    <input 
                      type="file" 
                      accept=".xml" 
                      ref={fileInputRef} 
                      onChange={handleXmlFileChange} 
                      className="hidden" 
                    />
                  </div>

                  {/* IMPORTAÇÃO POR CHAVE DE ACESSO */}
                  <div className="border-t border-white/5 pt-6 space-y-4">
                    <div className="flex items-center justify-center gap-2">
                      <Barcode className="w-4 h-4 text-gold-500 animate-pulse" />
                      <p className="text-xs text-gray-300 text-center font-bold uppercase tracking-wider">
                        Chave de Acesso da DANFE (44 dígitos) ou Leitor de Barras
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="relative flex-1">
                        <input 
                          type="text" 
                          maxLength={44}
                          placeholder="Cole ou leia o código de barras da DANFE (44 dígitos)" 
                          value={accessKeyInput}
                          onChange={e => {
                            const val = e.target.value.replace(/\D/g, '');
                            setAccessKeyInput(val);
                            if (val.length === 44) {
                              handleImportByAccessKey(val);
                            }
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              handleImportByAccessKey();
                            }
                          }}
                          className="w-full bg-ink-950 border border-white/10 rounded-xl px-4 py-3 pl-10 text-xs font-mono text-white placeholder:text-gray-600 focus:outline-none focus:border-gold-500"
                        />
                        <Barcode className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleImportByAccessKey()}
                        disabled={isFetchingKey || accessKeyInput.trim().length === 0}
                        className="bg-gold-500 hover:bg-gold-600 disabled:opacity-50 text-ink-950 font-black px-6 py-3 rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shrink-0 shadow-lg shadow-gold-500/10 cursor-pointer"
                      >
                        {isFetchingKey ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" /> : '⚡ Buscar e Importar'}
                      </button>
                    </div>

                    {/* DYNAMIC DIGIT COUNTER & HELP */}
                    <div className="flex items-center justify-between text-[11px] px-1 font-mono">
                      {accessKeyInput.length === 0 ? (
                        <span className="text-gray-500 font-sans">
                          Aguardando leitura do código de barras da DANFE ou digitação da chave...
                        </span>
                      ) : accessKeyInput.length === 44 ? (
                        <span className="text-green-400 font-bold flex items-center gap-1 font-sans">
                          <CheckCircle2 className="w-3.5 h-3.5" /> 44 de 44 dígitos prontos para consulta SEFAZ
                        </span>
                      ) : (
                        <span className="text-yellow-400 font-bold flex items-center gap-1 font-sans">
                          <AlertTriangle className="w-3.5 h-3.5" /> {accessKeyInput.length}/44 dígitos (faltam {44 - accessKeyInput.length} dígitos no código)
                        </span>
                      )}
                      {accessKeyInput.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setAccessKeyInput('')}
                          className="text-gray-400 hover:text-white underline text-[10px] font-sans"
                        >
                          Limpar
                        </button>
                      )}
                    </div>

                    <p className="text-[10px] text-gray-400 text-center leading-relaxed">
                      💡 <strong>Dica Fiscal:</strong> Ao bipar a DANFE física com o leitor de código de barras, os 44 dígitos são lidos e consultados instantaneamente na SEFAZ com o Certificado Digital A1. Se digitar à mão, certifique-se de digitar todos os 44 dígitos da nota.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-8">
                  {/* XML Details Header */}
                  <div className="flex flex-col md:flex-row justify-between gap-6 border-b border-white/5 pb-6">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gold-500 font-black uppercase tracking-widest">Nota Fiscal Eletrônica</span>
                        <span className="font-mono bg-white/5 border border-white/10 px-2 py-0.5 rounded text-[10px] font-bold text-white uppercase">
                          Doc #{parsedInvoice.numero}
                        </span>
                      </div>
                      <h2 className="text-2xl font-display font-bold text-white">
                        {parsedInvoice.fornecedor.nomeFantasia || parsedInvoice.fornecedor.razaoSocial}
                      </h2>
                      <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-[10px] text-gray-400 font-bold uppercase">
                        <span>CNPJ: <strong className="text-white">{parsedInvoice.fornecedor.cnpj}</strong></span>
                        {parsedInvoice.fornecedor.ie && <span>IE: <strong className="text-white">{parsedInvoice.fornecedor.ie}</strong></span>}
                        <span>Emissão: <strong className="text-white">{new Date(parsedInvoice.dataEmissao).toLocaleDateString('pt-BR')}</strong></span>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                      {/* Destination Inventory */}
                      <div className="space-y-1">
                        <label className="text-[9px] text-gray-500 font-black uppercase tracking-widest block ml-1">Lançar no Estoque</label>
                        <select
                          value={xmlLocationId}
                          onChange={e => setXmlLocationId(e.target.value)}
                          className="bg-ink-950 border border-white/10 rounded-xl px-4 py-3 text-xs font-bold text-white focus:outline-none cursor-pointer"
                          style={{ colorScheme: 'dark' }}
                        >
                          {locations.map(loc => (
                            <option key={loc.id} value={loc.id}>{loc.nome}</option>
                          ))}
                        </select>
                      </div>

                      <div className="bg-white/5 border border-white/5 p-4 rounded-2xl text-right">
                        <p className="text-[9px] text-gray-500 uppercase font-black tracking-widest">Total da Nota</p>
                        <p className="text-2xl font-black text-gold-500">R$ {Number(parsedInvoice.total).toFixed(2)}</p>
                      </div>
                    </div>
                  </div>

                  {/* Supplier Verification Check */}
                  {(() => {
                    const cleanCnpj = parsedInvoice.fornecedor.cnpj.replace(/\D/g, '');
                    const isRegistered = suppliers.some(s => s.cnpj_cpf.replace(/\D/g, '') === cleanCnpj);
                    if (!isRegistered) {
                      return (
                        <div className="bg-red-500/10 border border-red-500/20 p-5 rounded-3xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                          <div className="flex gap-3">
                            <AlertTriangle className="text-red-500 shrink-0 w-6 h-6" />
                            <div>
                              <p className="font-bold text-sm text-white">Fornecedor não cadastrado no sistema!</p>
                              <p className="text-xs text-gray-400 mt-0.5">O CNPJ {parsedInvoice.fornecedor.cnpj} não consta em sua lista de fornecedores.</p>
                            </div>
                          </div>
                          <button
                            onClick={handleAutoCreateSupplier}
                            disabled={isCreatingXmlSupplier}
                            className="bg-red-500 hover:bg-red-600 text-white font-bold uppercase tracking-widest text-[10px] px-5 py-3 rounded-2xl transition-all flex items-center gap-1.5 self-end md:self-auto shrink-0 shadow-lg shadow-red-950/20"
                          >
                            {isCreatingXmlSupplier ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" /> : <><UserPlus className="w-4 h-4" /> Cadastrar Automaticamente</>}
                          </button>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {/* XML Items Mapping Table */}
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-display font-bold text-white uppercase tracking-wider">
                          Mapeamento de Produtos da Nota
                        </h4>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          Associe cada item da nota a um produto existente ou clique em <strong className="text-gold-500">+ Novo</strong> para cadastrar na hora.
                        </p>
                      </div>

                      {(() => {
                        const unmappedCount = parsedInvoice.itens.filter(i => !mappedProducts[i.cProd]).length;
                        if (unmappedCount > 0) {
                          return (
                            <button
                              type="button"
                              onClick={handleBatchCreateUnmappedProducts}
                              disabled={isBatchCreatingProducts}
                              className="bg-gold-500/15 hover:bg-gold-500/25 text-gold-500 border border-gold-500/30 font-black uppercase tracking-wider text-[10px] px-4 py-2.5 rounded-xl transition-all flex items-center gap-1.5 self-start sm:self-auto shrink-0 shadow-lg shadow-gold-500/5"
                            >
                              {isBatchCreatingProducts ? (
                                <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <>
                                  <Plus className="w-4 h-4" />
                                  ⚡ Cadastrar Todos os Produtos Novos ({unmappedCount})
                                </>
                              )}
                            </button>
                          );
                        }
                        return (
                          <span className="text-[10px] font-black uppercase tracking-wider text-green-400 bg-green-500/10 border border-green-500/20 px-3 py-1.5 rounded-xl flex items-center gap-1.5 self-start sm:self-auto">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Todos os itens vinculados
                          </span>
                        );
                      })()}
                    </div>
                    
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-white/5 pb-2 text-[10px] font-black uppercase text-gray-500">
                            <th className="pb-3 pr-4">Item (Fornecedor)</th>
                            <th className="pb-3 text-right pr-6">Quant. / Un</th>
                            <th className="pb-3 text-right pr-6">Custo Unit</th>
                            <th className="pb-3">Vinculação com Estoque Interno</th>
                            <th className="pb-3 text-right">Simulação Custo Médio</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {parsedInvoice.itens.map(item => {
                            const internalId = mappedProducts[item.cProd];
                            const internalProd = products.find(p => p.id === internalId);
                            
                            // Average Cost Simulation
                            let costSim = null;
                            if (internalProd) {
                              const currentCusto = internalProd.custo_medio ? Number(internalProd.custo_medio) : Number(item.vUnCom);
                              costSim = `R$ ${Number(item.vUnCom).toFixed(2)}`;
                            }

                            return (
                              <tr key={item.cProd} className="hover:bg-white/5 transition-colors">
                                <td className="py-4 pr-4">
                                  <p className="font-bold text-white text-sm">{item.xProd}</p>
                                  <p className="text-[9px] text-gray-500 font-bold uppercase mt-0.5">
                                    Cód Fornecedor: <strong className="font-mono">{item.cProd}</strong> {item.cEAN && item.cEAN !== 'SEM GTIN' && `| EAN: ${item.cEAN}`}
                                  </p>
                                </td>
                                
                                <td className="py-4 text-right pr-6 font-bold text-white font-mono">
                                  {Number(item.qCom).toFixed(3)} <span className="text-[10px] text-gray-500 uppercase">{item.uCom}</span>
                                </td>

                                <td className="py-4 text-right pr-6 font-bold text-white font-mono">
                                  R$ {Number(item.vUnCom).toFixed(2)}
                                </td>

                                <td className="py-4 min-w-[280px]">
                                  <div className="flex flex-col gap-1.5">
                                    <div className="flex gap-2 items-center">
                                      <select
                                        value={internalId || ''}
                                        onChange={e => setMappedProducts({...mappedProducts, [item.cProd]: e.target.value})}
                                        className={`flex-1 bg-ink-950 border rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none cursor-pointer ${
                                          internalId 
                                          ? 'border-green-500/30 focus:border-green-500' 
                                          : 'border-yellow-500/30 focus:border-yellow-500'
                                        }`}
                                        style={{ colorScheme: 'dark' }}
                                      >
                                        <option value="">Associe um produto do estoque...</option>
                                        {products.map(p => (
                                          <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenCreateProductModal({
                                          name: item.xProd,
                                          barcode: item.cEAN && item.cEAN !== 'SEM GTIN' ? item.cEAN : '',
                                          unit: item.uCom,
                                          cost: item.vUnCom,
                                          ncm: item.ncm,
                                          xmlItem: item
                                        })}
                                        className="px-3 py-2 bg-gold-500/15 hover:bg-gold-500/25 text-gold-500 border border-gold-500/30 rounded-xl transition-all shrink-0 flex items-center gap-1 text-[10px] font-black uppercase tracking-wider"
                                        title="Cadastrar como Novo Produto"
                                      >
                                        <Plus className="w-3.5 h-3.5" /> Novo
                                      </button>
                                    </div>
                                    {internalId ? (
                                       internalProd?.barcode && item.cEAN && internalProd.barcode === item.cEAN ? (
                                         <span className="text-[9px] text-emerald-400 font-bold uppercase tracking-wider flex items-center gap-1 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md w-fit">
                                           ⚡ EAN Reconhecido: {internalProd?.name}
                                         </span>
                                       ) : (
                                         <span className="text-[9px] text-green-400 font-bold uppercase tracking-wider flex items-center gap-1">
                                           🟢 Vinculado: {internalProd?.name}
                                         </span>
                                       )
                                     ) : (
                                       <span className="text-[9px] text-yellow-400 font-bold uppercase tracking-wider flex items-center gap-1">
                                         ⚠️ Sem correspondência (Selecione o produto interno)
                                       </span>
                                     )}
                                  </div>
                                </td>

                                <td className="py-4 text-right font-bold text-gold-500 font-mono">
                                  {costSim || '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Duplicatas / Finance section */}
                  {parsedInvoice.duplicatas.length > 0 && (
                    <div className="space-y-4 border-t border-white/5 pt-6">
                      <h4 className="text-sm font-display font-bold text-white uppercase tracking-wider flex items-center gap-2">
                        <DollarSign className="w-4 h-4 text-gold-500" /> Contas a Pagar Geradas (Duplicatas)
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {parsedInvoice.duplicatas.map(dup => (
                          <div key={dup.numero} className="bg-white/5 border border-white/5 p-4 rounded-2xl flex flex-col justify-between">
                            <span className="text-[8px] text-gray-500 font-black uppercase tracking-widest">Parcela #{dup.numero}</span>
                            <span className="text-xs text-white font-bold mt-1.5">Venc: {new Date(dup.vencimento).toLocaleDateString('pt-BR')}</span>
                            <span className="text-sm font-black text-gold-500 mt-0.5">R$ {Number(dup.valor).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Actions buttons */}
                  <div className="flex justify-end gap-3 pt-6 border-t border-white/5">
                    <button
                      onClick={() => {
                        setXmlFile(null);
                        setParsedInvoice(null);
                        setMappedProducts({});
                      }}
                      className="bg-white/5 hover:bg-white/10 text-gray-400 font-bold px-6 py-4 rounded-xl uppercase tracking-wider text-xs border border-white/10"
                    >
                      Cancelar e Limpar
                    </button>
                    <button
                      onClick={handleConfirmXmlImport}
                      disabled={isImportingXml || parsedInvoice.itens.some(item => !mappedProducts[item.cProd])}
                      className="bg-gold-500 hover:bg-gold-600 disabled:opacity-30 text-ink-950 font-black px-8 py-4 rounded-xl uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-gold-500/10"
                    >
                      {isImportingXml ? <RefreshCcw className="w-4 h-4 animate-spin" /> : 'Confirmar e Importar Nota'}
                    </button>
                  </div>

                </div>
              )}

            </div>
          )}

          {/* TAB 3: PURCHASE HISTORY */}
          {activeTab === 'history' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <h3 className="text-lg font-display font-bold text-white border-b border-white/5 pb-4 flex items-center gap-2">
                <FileText className="text-gold-500 w-5 h-5" /> Registro de Compras Realizadas
              </h3>

              <div className="space-y-4">
                {purchases.length === 0 ? (
                  <p className="py-12 text-center text-gray-500 italic">Nenhuma compra registrada.</p>
                ) : (
                  purchases.map(p => {
                    const isExpanded = expandedPurchase === p.id;
                    return (
                      <div 
                        key={p.id}
                        className="bg-white/5 border border-white/5 rounded-2xl overflow-hidden hover:border-white/10 transition-all"
                      >
                        {/* Summary Header */}
                        <div 
                          onClick={() => setExpandedPurchase(isExpanded ? null : p.id)}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer hover:bg-white/5 transition-all select-none"
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-white text-sm">
                                {p.fornecedores?.nome_fantasia || p.fornecedores?.razao_social || 'Fornecedor'}
                              </span>
                              <span className="px-2 py-0.5 bg-green-500/10 text-green-400 border border-green-500/20 rounded-full font-black text-[9px] uppercase">
                                {p.status}
                              </span>
                            </div>
                            <div className="flex gap-4 mt-1.5 text-[10px] text-gray-500 font-bold uppercase">
                              <span>Empresa: <strong className="text-white">{p.empresas?.nome_fantasia}</strong></span>
                              <span>Doc: <strong className="text-white">{p.numero_documento || 'Sem doc'}</strong></span>
                              <span>Data: <strong className="text-white">{new Date(p.data_compra).toLocaleDateString('pt-BR')}</strong></span>
                            </div>
                          </div>
                          <div className="flex items-center justify-between sm:justify-end gap-6">
                            <div className="text-right">
                              <p className="text-[10px] text-gray-500 uppercase font-black tracking-widest">Valor Total</p>
                              <p className="text-lg font-black text-gold-500">R$ {Number(p.valor_total).toFixed(2)}</p>
                            </div>
                            {isExpanded ? <ChevronUp className="w-5 h-5 text-gray-500" /> : <ChevronDown className="w-5 h-5 text-gray-500" />}
                          </div>
                        </div>

                        {/* Expanded Items */}
                        <AnimatePresence>
                          {isExpanded && (
                            <motion.div 
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              className="border-t border-white/5 bg-ink-950/40 p-4"
                            >
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs text-gray-400">
                                  <thead>
                                    <tr className="border-b border-white/5 pb-2 text-[10px] font-black uppercase text-gray-500">
                                      <th className="pb-2">Produto</th>
                                      <th className="pb-2">Local Destino</th>
                                      <th className="pb-2 text-right">Quantidade</th>
                                      <th className="pb-2 text-right">Custo Unit</th>
                                      <th className="pb-2 text-right">Subtotal</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {p.compra_itens?.map((item: any) => (
                                      <tr key={item.id} className="border-b border-white/5 last:border-0">
                                        <td className="py-2.5 font-bold text-white">{item.products?.name}</td>
                                        <td className="py-2.5 font-bold text-gray-400">{item.locais_estoque?.nome}</td>
                                        <td className="py-2.5 text-right font-bold text-white">{Number(item.quantidade).toFixed(3)} {item.products?.unit}</td>
                                        <td className="py-2.5 text-right font-bold text-white">R$ {Number(item.custo_unitario).toFixed(2)}</td>
                                        <td className="py-2.5 text-right font-black text-white">R$ {Number(item.quantidade * item.custo_unitario).toFixed(2)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              {p.observacoes && (
                                <div className="mt-4 pt-3 border-t border-white/5 text-[11px] text-gray-500 font-medium">
                                  <strong>Observações:</strong> {p.observacoes}
                                </div>
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SUPPLIERS LIST */}
          {activeTab === 'suppliers' && (
            <div className="bg-ink-900 border border-white/10 rounded-3xl p-6 shadow-xl space-y-6">
              <div className="flex justify-between items-center border-b border-white/5 pb-4">
                <h3 className="text-lg font-display font-bold text-white flex items-center gap-2">
                  <Users className="text-gold-500 w-5 h-5" /> Cadastro de Fornecedores
                </h3>
                <button
                  onClick={handleOpenCreateSupplier}
                  className="bg-gold-500 hover:bg-gold-600 text-ink-950 font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4 text-ink-950" /> Novo Fornecedor
                </button>
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                <input
                  type="text"
                  placeholder="Pesquisar fornecedores..."
                  value={supplierSearch}
                  onChange={e => setSupplierSearch(e.target.value)}
                  className="w-full bg-ink-950 border border-white/5 rounded-xl pl-10 pr-4 py-2.5 text-xs focus:outline-none"
                />
              </div>

              {/* Suppliers List */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {suppliers
                  .filter(s => 
                    s.razao_social.toLowerCase().includes(supplierSearch.toLowerCase()) || 
                    (s.nome_fantasia && s.nome_fantasia.toLowerCase().includes(supplierSearch.toLowerCase())) || 
                    s.cnpj_cpf.includes(supplierSearch)
                  )
                  .map(s => (
                    <div 
                      key={s.id}
                      className="bg-white/5 border border-white/5 rounded-2xl p-4 hover:border-gold-500/20 hover:bg-white/10 transition-all flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-white text-sm truncate">{s.nome_fantasia || s.razao_social}</p>
                            {s.nome_fantasia && <p className="text-[10px] text-gray-400 font-bold mt-0.5 truncate">{s.razao_social}</p>}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenEditSupplier(s)}
                              className="p-2 bg-white/5 hover:bg-gold-500/20 text-gray-300 hover:text-gold-500 border border-white/10 hover:border-gold-500/30 rounded-xl transition-all"
                              title="Editar Fornecedor"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSupplier(s)}
                              disabled={isDeletingSupplierId === s.id}
                              className="p-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 border border-red-500/20 hover:border-red-500/40 rounded-xl transition-all disabled:opacity-50"
                              title="Excluir Fornecedor"
                            >
                              {isDeletingSupplierId === s.id ? (
                                <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                        
                        <div className="mt-3 space-y-1 text-[11px] text-gray-400 font-medium">
                          <p>CNPJ/CPF: <strong className="text-white">{s.cnpj_cpf}</strong></p>
                          {s.telefone && <p>Telefone: <strong className="text-white">{s.telefone}</strong></p>}
                          {s.email && <p>E-mail: <strong className="text-white">{s.email}</strong></p>}
                          {s.endereco && <p>Endereço: <strong className="text-white">{s.endereco}</strong></p>}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE / EDIT SUPPLIER MODAL */}
      <AnimatePresence>
        {isSupplierModalOpen && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
            <div onClick={() => { setIsSupplierModalOpen(false); setEditingSupplierId(null); }} className="absolute inset-0 bg-black/80 backdrop-blur-sm" />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }} 
              animate={{ opacity: 1, scale: 1 }} 
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-md bg-ink-900 border border-white/10 rounded-[2.5rem] p-6 shadow-2xl overflow-y-auto max-h-[90vh]"
            >
              <div className="flex justify-between items-center mb-6 border-b border-white/5 pb-4">
                <h3 className="text-lg font-display font-black text-white uppercase tracking-tight">
                  {editingSupplierId ? 'Editar Fornecedor' : 'Novo Fornecedor'}
                </h3>
                <button
                  type="button"
                  onClick={() => { setIsSupplierModalOpen(false); setEditingSupplierId(null); }}
                  className="text-gray-400 hover:text-white text-xs uppercase font-bold"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveSupplier} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">CNPJ ou CPF *</label>
                  <input
                    type="text"
                    required
                    placeholder="00.000.000/0000-00"
                    value={newSupplier.cnpj_cpf}
                    onChange={e => setNewSupplier({ ...newSupplier, cnpj_cpf: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Razão Social *</label>
                  <input
                    type="text"
                    required
                    placeholder="Empresa Fornecedora de Peixes LTDA"
                    value={newSupplier.razao_social}
                    onChange={e => setNewSupplier({ ...newSupplier, razao_social: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Nome Fantasia</label>
                  <input
                    type="text"
                    placeholder="Ex: Distribuidora Salmão do Sul"
                    value={newSupplier.nome_fantasia}
                    onChange={e => setNewSupplier({ ...newSupplier, nome_fantasia: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Telefone</label>
                  <input
                    type="text"
                    placeholder="(47) 99999-9999"
                    value={newSupplier.telefone}
                    onChange={e => setNewSupplier({ ...newSupplier, telefone: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">E-mail</label>
                  <input
                    type="email"
                    placeholder="contato@fornecedor.com"
                    value={newSupplier.email}
                    onChange={e => setNewSupplier({ ...newSupplier, email: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Endereço</label>
                  <input
                    type="text"
                    placeholder="Rua, Número, Bairro, Cidade - UF"
                    value={newSupplier.endereco}
                    onChange={e => setNewSupplier({ ...newSupplier, endereco: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs text-white focus:outline-none"
                  />
                </div>

                <div className="flex gap-3 pt-4">
                  <button
                    type="button"
                    onClick={() => { setIsSupplierModalOpen(false); setEditingSupplierId(null); }}
                    className="flex-1 bg-white/5 hover:bg-white/10 text-gray-400 font-bold py-3 rounded-xl uppercase tracking-wider text-xs border border-white/10"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingSupplier}
                    className="flex-1 bg-gold-500 hover:bg-gold-600 text-ink-950 font-black py-3 rounded-xl uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-gold-500/10"
                  >
                    {isSavingSupplier ? (
                      <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                    ) : editingSupplierId ? (
                      'Salvar Alterações'
                    ) : (
                      'Cadastrar Fornecedor'
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* CREATE NEW PRODUCT MODAL (FROM XML OR PURCHASE) */}
      <AnimatePresence>
        {isNewProductModalOpen && (
          <div className="fixed inset-0 z-[160] flex items-center justify-center p-4">
            <div onClick={() => setIsNewProductModalOpen(false)} className="absolute inset-0 bg-black/80 backdrop-blur-sm" />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-lg bg-ink-900 border border-white/10 rounded-[2.5rem] p-6 shadow-2xl overflow-y-auto max-h-[90vh]"
            >
              <div className="flex justify-between items-center mb-6 border-b border-white/5 pb-4">
                <div>
                  <h3 className="text-lg font-display font-black text-white uppercase tracking-tight">
                    Cadastrar Novo Produto
                  </h3>
                  {newProductForm.xmlItemRef && (
                    <p className="text-[11px] text-gold-500 font-bold mt-0.5">
                      Vinculando ao item Cód. {newProductForm.xmlItemRef.cProd} da Nota Fiscal
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setIsNewProductModalOpen(false)}
                  className="text-gray-400 hover:text-white text-xs uppercase font-bold"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveNewProduct} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Nome do Produto *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Filé de Salmão Fresco"
                    value={newProductForm.name}
                    onChange={e => setNewProductForm({ ...newProductForm, name: e.target.value })}
                    className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-bold text-white focus:outline-none focus:border-gold-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Categoria *</label>
                    <select
                      value={newProductForm.category}
                      onChange={e => setNewProductForm({ ...newProductForm, category: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-bold text-white focus:outline-none focus:border-gold-500 cursor-pointer"
                      style={{ colorScheme: 'dark' }}
                    >
                      {availableCategories.map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Unidade de Medida *</label>
                    <select
                      value={newProductForm.unit}
                      onChange={e => setNewProductForm({ ...newProductForm, unit: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-bold text-white focus:outline-none focus:border-gold-500 cursor-pointer"
                      style={{ colorScheme: 'dark' }}
                    >
                      <option value="un">Unidade (un)</option>
                      <option value="kg">Quilograma (kg)</option>
                      <option value="pacote">Pacote</option>
                      <option value="bandeja">Bandeja</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Código de Barras (EAN)</label>
                    <input
                      type="text"
                      placeholder="Ex: 7891234567890"
                      value={newProductForm.barcode}
                      onChange={e => setNewProductForm({ ...newProductForm, barcode: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-mono text-white focus:outline-none focus:border-gold-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">NCM Fiscal</label>
                    <input
                      type="text"
                      placeholder="03028990"
                      value={newProductForm.ncm}
                      onChange={e => setNewProductForm({ ...newProductForm, ncm: e.target.value })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-mono text-white focus:outline-none focus:border-gold-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest ml-1">Custo Unitário (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={newProductForm.custo_medio}
                      onChange={e => setNewProductForm({ ...newProductForm, custo_medio: Number(e.target.value) })}
                      className="w-full bg-ink-950 border border-white/10 rounded-xl py-2.5 px-4 text-xs font-mono font-bold text-white focus:outline-none focus:border-gold-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-gold-500 uppercase font-black tracking-widest ml-1">Preço de Venda PDV (R$) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={newProductForm.price}
                      onChange={e => setNewProductForm({ ...newProductForm, price: Number(e.target.value) })}
                      className="w-full bg-ink-950 border border-gold-500/30 rounded-xl py-2.5 px-4 text-xs font-mono font-bold text-gold-500 focus:outline-none focus:border-gold-500"
                    />
                  </div>
                </div>

                <div className="flex gap-3 pt-4">
                  <button
                    type="button"
                    onClick={() => setIsNewProductModalOpen(false)}
                    className="flex-1 bg-white/5 hover:bg-white/10 text-gray-400 font-bold py-3 rounded-xl uppercase tracking-wider text-xs border border-white/10"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingNewProduct}
                    className="flex-1 bg-gold-500 hover:bg-gold-600 text-ink-950 font-black py-3 rounded-xl uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-gold-500/10"
                  >
                    {isSavingNewProduct ? (
                      <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                    ) : newProductForm.xmlItemRef ? (
                      'Salvar e Vincular à Nota'
                    ) : (
                      'Cadastrar Produto'
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL PESAGEM SERIAL */}
      {activeWeighProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div onClick={() => setActiveWeighProduct(null)} className="absolute inset-0 bg-black/80 backdrop-blur-sm" />
          
          <motion.div 
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-ink-900 border border-white/10 rounded-[2.5rem] w-full max-w-md p-8 relative z-10 shadow-2xl space-y-6 text-xs font-bold text-gray-300"
          >
            <div>
              <h3 className="text-xl font-display font-bold text-white flex items-center gap-2">
                <Barcode className="text-gold-500 w-6 h-6" /> Pesagem na Balança
              </h3>
              <p className="text-gray-500 text-xs mt-1 font-medium">Produto: <strong className="text-white">{activeWeighProduct.name}</strong></p>
            </div>

            {/* Status Indicator */}
            <div className="flex items-center justify-between p-4 bg-ink-950 rounded-2xl border border-white/5">
              <span className="text-gray-400">Status da Balança:</span>
              <div className="flex items-center gap-2">
                <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase flex items-center gap-1.5 ${
                  scale.status === 'connected'
                  ? 'bg-green-500/10 text-green-400 border border-green-500/20'
                  : scale.status === 'connecting'
                  ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20 animate-pulse'
                  : 'bg-red-500/10 text-red-400 border border-red-500/20'
                }`}>
                  <span className={`w-2 h-2 rounded-full ${
                    scale.status === 'connected' ? 'bg-green-500' : scale.status === 'connecting' ? 'bg-amber-500' : 'bg-red-500'
                  }`} />
                  {scale.status === 'connected' ? 'Conectado (Toledo Prix)' : scale.status === 'connecting' ? 'Conectando...' : 'Desconectado'}
                </span>
                {scale.status === 'connected' && (
                  <button
                    type="button"
                    onClick={() => scale.requestWeight()}
                    className="p-1.5 bg-gold-500/10 hover:bg-gold-500/20 text-gold-500 rounded-lg transition-all"
                    title="Ler Peso Agora"
                  >
                    <RefreshCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Baud Rate Config */}
            {scale.status === 'disconnected' && (
              <div className="space-y-1.5">
                <label className="text-[10px] text-gray-500 uppercase font-black tracking-widest block ml-1">Velocidade (Baud Rate)</label>
                <select
                  value={scale.config.baudRate}
                  onChange={e => scale.setConfig({ baudRate: Number(e.target.value) })}
                  className="w-full bg-ink-950 border border-white/10 rounded-2xl p-4 text-white font-bold outline-none cursor-pointer"
                >
                  <option value={2400}>2400 bps (Padrão Toledo Prix 3 Plus)</option>
                  <option value={9600}>9600 bps</option>
                  <option value={4800}>4800 bps</option>
                  <option value={115200}>115200 bps</option>
                </select>
              </div>
            )}

            {/* Weight Display */}
            <div className="bg-ink-950/80 border border-white/10 rounded-[2rem] p-8 text-center space-y-2 relative overflow-hidden">
              <span className="text-[10px] text-gray-500 font-black uppercase tracking-widest block">Peso Atual</span>
              <span className="text-5xl font-black font-mono text-gold-500 tracking-tight block">
                {scale.weight.toFixed(3)}
              </span>
              <span className="text-sm font-black text-gray-400 uppercase tracking-widest block">kg</span>
            </div>

            {scale.error && (
              <p className="text-xs text-red-500 font-bold bg-red-500/10 border border-red-500/20 p-4 rounded-xl leading-relaxed">
                ⚠️ {scale.error}
              </p>
            )}

            <div className="flex gap-4">
              {scale.status === 'disconnected' ? (
                <button
                  type="button"
                  onClick={() => scale.connect(true)}
                  className="flex-1 bg-gold-500 hover:bg-gold-600 text-ink-950 font-black py-4 rounded-2xl uppercase tracking-widest text-[10px] transition-all flex items-center justify-center gap-1.5"
                >
                  Conectar Balança
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => scale.requestWeight()}
                  className="flex-1 bg-white/5 hover:bg-white/10 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-[10px] transition-all flex items-center justify-center gap-1.5"
                >
                  <RefreshCcw className="w-3.5 h-3.5" /> Ler Peso
                </button>
              )}
              <button
                type="button"
                disabled={scale.status !== 'connected' || scale.weight <= 0}
                onClick={handleConfirmWeight}
                className="flex-1 bg-green-500 disabled:opacity-50 hover:bg-green-600 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-[10px] transition-all shadow-lg shadow-green-500/10"
              >
                Confirmar Peso
              </button>
            </div>
          </motion.div>
        </div>
      )}

    </div>
  );
}
