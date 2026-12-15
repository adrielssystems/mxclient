import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, Filter, Clock, MapPin, Calculator, ChevronRight, ShieldCheck, AlertTriangle, Tag, ArrowRight, Sparkles, ChevronDown, X, RotateCcw } from 'lucide-react';
import useUser from "@/utils/useUser";
import { fetchSalvatoInventory, fetchAllInventory } from './services/salvatoApi';
import { fetchAdesaInventory } from './services/adesaApi';
import { fetchPipelineInventory } from './services/pipelineApi';
import VehicleDetailsModal from './components/VehicleDetailsModal';
import ClientBiddingDashboard from './components/ClientBiddingDashboard';

const VEHICLE_TYPES = ['Sedan', 'SUV', 'Truck', 'Van', 'Others'];
const FUEL_TYPES = ['Gas', 'Hybrid', 'Electric', 'Diesel'];

function normalizeVehicleType(rawBodyStyle) {
  const s = String(rawBodyStyle || '').toLowerCase();
  if (!s) return 'Others';
  if (/(suv|mpv|crossover|sport utility|cuv)/.test(s)) return 'SUV';
  if (/(van|minivan)/.test(s)) return 'Van';
  if (/(truck|pickup|crew cab|extended cab|regular cab|cab chassis|flatbed|dump|semi|tractor)/.test(s) && !/(van|minivan|suv)/.test(s)) return 'Truck';
  if (/(sedan|coupe|hatchback|convertible|wagon|saloon|2dr|4dr)/.test(s) && !/(suv|mpv|crossover|truck|pickup|van|minivan|boat|wheel|mh|rv|bus|trailer|atv|motorcycle)/.test(s)) return 'Sedan';
  return 'Others';
}

function normalizeFuelType(rawFuel, rawEngine) {
  const f = String(rawFuel || '').toLowerCase();
  const e = String(rawEngine || '').toLowerCase();
  if (/(hybrid|phev|plug-in)/.test(f) || /(hybrid|phev)/.test(e)) return 'Hybrid';
  if (/diesel/.test(f) || /diesel/.test(e)) return 'Diesel';
  if (/(electric|bev|^ev$)/.test(f) || /electric/.test(e)) return 'Electric';
  if (/(gas|petrol|flex|unleaded|regular)/.test(f)) return 'Gas';
  return 'Other';
}

export default function App() {
  const { data: user, loading: userLoading } = useUser();
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedVehicle, setSelectedVehicle] = useState(null);
  const [freightCost, setFreightCost] = useState(850);
  const mainRef = useRef(null);

  // Filters State
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilters, setActiveFilters] = useState({
    vehicleType: '',
    make: '',
    model: '',
    yearMin: '',
    yearMax: '',
    fuelType: '',
    states: [],
    maxPrice: 100000,
    showLive: true,
    showBuyNow: true,
    showTimed: true,
    showSimulcast: true
  });
  const [adesaFacets, setAdesaFacets] = useState({
    makes: [],
    models: [],
    states: [],
    years: { min: 1995, max: new Date().getFullYear() + 1 }
  });
  const [showStatesMenu, setShowStatesMenu] = useState(false);
  const [stateSearch, setStateSearch] = useState('');
  const statesMenuRef = useRef(null);
  
  // Tabs State
  const auctionTabs = ['All Auctions', 'ADESA', 'Salvato', 'Copart', 'Pipeline', 'My Bids & Watchlist'];
  const [activeTab, setActiveTab] = useState('All Auctions');
  
  // Salvato State
  const [salvatoLots, setSalvatoLots] = useState([]);
  const [loadingSalvato, setLoadingSalvato] = useState(false);
  const [salvatoPage, setSalvatoPage] = useState(1);
  const [salvatoTotalPages, setSalvatoTotalPages] = useState(1);
  const [salvatoTotalItems, setSalvatoTotalItems] = useState(0);

  // ADESA State
  const [adesaLots, setAdesaLots] = useState([]);
  const [loadingAdesa, setLoadingAdesa] = useState(false);
  const [adesaPage, setAdesaPage] = useState(1);
  const [adesaTotalPages, setAdesaTotalPages] = useState(1);
  const [adesaTotalItems, setAdesaTotalItems] = useState(0);

  // EDGE Pipeline State
  const [pipelineLots, setPipelineLots] = useState([]);
  const [loadingPipeline, setLoadingPipeline] = useState(false);
  const [pipelinePage, setPipelinePage] = useState(1);
  const [pipelineTotalPages, setPipelineTotalPages] = useState(1);
  const [pipelineTotalItems, setPipelineTotalItems] = useState(0);
  const [pipelineFacets, setPipelineFacets] = useState({
    makes: [],
    models: [],
    states: [],
    years: { min: 1995, max: new Date().getFullYear() + 1 }
  });

  // Fetch Salvato Inventory
  useEffect(() => {
    if (userLoading || (user && user.can_access_auctions !== true)) return;
    if (activeTab === 'Salvato' || activeTab === 'All Auctions') {
      setLoadingSalvato(true);
      fetchSalvatoInventory({ limit: 50, page: salvatoPage })
        .then(data => {
          if (!data || !data.vehicles) return;
          setSalvatoLots(data.vehicles);
          setSalvatoTotalPages(data.pagination?.totalPages || 1);
          setSalvatoTotalItems(data.pagination?.total || 0);
        })
        .catch(err => console.error("[Salvato Fetch Error]:", err))
        .finally(() => setLoadingSalvato(false));
    }
  }, [activeTab, salvatoPage, user, userLoading]);

  // Debounce Smart Search and reset pagination to page 1 on search/filter changes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
      setAdesaPage(1);
      setPipelinePage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (statesMenuRef.current && !statesMenuRef.current.contains(e.target)) {
        setShowStatesMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setAdesaPage(1);
    setPipelinePage(1);
  }, [
    activeFilters.vehicleType,
    activeFilters.make,
    activeFilters.model,
    activeFilters.yearMin,
    activeFilters.yearMax,
    activeFilters.fuelType,
    activeFilters.states,
    activeFilters.maxPrice,
    activeFilters.showLive,
    activeFilters.showBuyNow,
    activeFilters.showTimed,
    activeFilters.showSimulcast
  ]);

  // Fetch ADESA Inventory
  useEffect(() => {
    if (userLoading || (user && user.can_access_auctions !== true)) return;
    if (mainRef.current) {
      mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setLoadingAdesa(true);
    const params = { limit: 50, page: adesaPage };
    if (!activeFilters.showLive && activeFilters.showBuyNow) {
      params.buyNow = 'true';
    }
    if (activeFilters.vehicleType) params.vehicleType = activeFilters.vehicleType;
    if (activeFilters.make) params.make = activeFilters.make;
    if (activeFilters.model) params.model = activeFilters.model;
    if (activeFilters.fuelType) params.fuelType = activeFilters.fuelType;
    if (activeFilters.states.length > 0) params.states = activeFilters.states.join(',');
    if (!activeFilters.showTimed) params.timed = 'false';
    if (!activeFilters.showSimulcast) params.simulcast = 'false';

    let effectiveYearMin = activeFilters.yearMin ? parseInt(activeFilters.yearMin, 10) : null;
    let effectiveYearMax = activeFilters.yearMax ? parseInt(activeFilters.yearMax, 10) : null;

    const parsedSearch = debouncedSearch ? parseSmartSearch(debouncedSearch) : null;
    if (parsedSearch) {
      if (parsedSearch.minYear) {
        effectiveYearMin = effectiveYearMin ? Math.max(effectiveYearMin, parsedSearch.minYear) : parsedSearch.minYear;
      }
      if (parsedSearch.maxYear) {
        effectiveYearMax = effectiveYearMax ? Math.min(effectiveYearMax, parsedSearch.maxYear) : parsedSearch.maxYear;
      }
      const textWords = parsedSearch.text.filter(w => !w.startsWith('grade '));
      if (textWords.length > 0) {
        params.search = textWords.join(' ');
      }
      if (parsedSearch.maxPrice) {
        params.maxPrice = activeFilters.maxPrice < 100000
          ? Math.min(parsedSearch.maxPrice, activeFilters.maxPrice)
          : parsedSearch.maxPrice;
      } else if (activeFilters.maxPrice < 100000) {
        params.maxPrice = activeFilters.maxPrice;
      }
    } else if (activeFilters.maxPrice < 100000) {
      params.maxPrice = activeFilters.maxPrice;
    }

    if (effectiveYearMin) params.yearMin = effectiveYearMin;
    if (effectiveYearMax) params.yearMax = effectiveYearMax;

    fetchAdesaInventory(params)
      .then(data => {
        if (!data || !data.vehicles) return;
        setAdesaLots(data.vehicles);
        setAdesaTotalPages(data.pagination?.totalPages || 1);
        setAdesaTotalItems(data.pagination?.total || 0);
        if (data.facets) {
          setAdesaFacets(prev => ({
            makes: data.facets.makes || prev.makes,
            models: activeFilters.make ? (data.facets.models || []) : [],
            states: data.facets.states || prev.states,
            years: data.facets.years || prev.years
          }));
        }
      })
      .catch(err => console.error(err))
      .finally(() => setLoadingAdesa(false));
  }, [
    adesaPage,
    debouncedSearch,
    activeFilters.vehicleType,
    activeFilters.make,
    activeFilters.model,
    activeFilters.yearMin,
    activeFilters.yearMax,
    activeFilters.fuelType,
    activeFilters.states,
    activeFilters.maxPrice,
    activeFilters.showLive,
    activeFilters.showBuyNow,
    activeFilters.showTimed,
    activeFilters.showSimulcast,
    user,
    userLoading
  ]);

  // Fetch EDGE Pipeline Inventory
  useEffect(() => {
    if (userLoading || (user && user.can_access_auctions !== true)) return;
    if (activeTab !== 'Pipeline' && activeTab !== 'All Auctions') return;
    if (activeTab === 'Pipeline' && mainRef.current) {
      mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setLoadingPipeline(true);
    const params = { limit: 50, page: pipelinePage };
    if (!activeFilters.showLive && activeFilters.showBuyNow) params.buyNow = 'true';
    if (activeFilters.vehicleType) params.vehicleType = activeFilters.vehicleType;
    if (activeFilters.make) params.make = activeFilters.make;
    if (activeFilters.model) params.model = activeFilters.model;
    if (activeFilters.fuelType) params.fuelType = activeFilters.fuelType;
    if (activeFilters.states.length > 0) params.states = activeFilters.states.join(',');
    if (!activeFilters.showTimed) params.timed = 'false';
    if (!activeFilters.showSimulcast) params.simulcast = 'false';

    let effectiveYearMin = activeFilters.yearMin ? parseInt(activeFilters.yearMin, 10) : null;
    let effectiveYearMax = activeFilters.yearMax ? parseInt(activeFilters.yearMax, 10) : null;

    const parsedSearch = debouncedSearch ? parseSmartSearch(debouncedSearch) : null;
    if (parsedSearch) {
      if (parsedSearch.minYear) effectiveYearMin = effectiveYearMin ? Math.max(effectiveYearMin, parsedSearch.minYear) : parsedSearch.minYear;
      if (parsedSearch.maxYear) effectiveYearMax = effectiveYearMax ? Math.min(effectiveYearMax, parsedSearch.maxYear) : parsedSearch.maxYear;
      const textWords = parsedSearch.text.filter(w => !w.startsWith('grade '));
      if (textWords.length > 0) params.search = textWords.join(' ');
      if (parsedSearch.maxPrice) {
        params.maxPrice = activeFilters.maxPrice < 100000
          ? Math.min(parsedSearch.maxPrice, activeFilters.maxPrice)
          : parsedSearch.maxPrice;
      } else if (activeFilters.maxPrice < 100000) {
        params.maxPrice = activeFilters.maxPrice;
      }
    } else if (activeFilters.maxPrice < 100000) {
      params.maxPrice = activeFilters.maxPrice;
    }

    if (effectiveYearMin) params.yearMin = effectiveYearMin;
    if (effectiveYearMax) params.yearMax = effectiveYearMax;

    fetchPipelineInventory(params)
      .then(data => {
        if (!data || !data.vehicles) return;
        setPipelineLots(data.vehicles);
        setPipelineTotalPages(data.pagination?.totalPages || 1);
        setPipelineTotalItems(data.pagination?.total || 0);
        if (data.facets) {
          setPipelineFacets(prev => ({
            makes: data.facets.makes || prev.makes,
            models: activeFilters.make ? (data.facets.models || []) : [],
            states: data.facets.states || prev.states,
            years: data.facets.years || prev.years
          }));
        }
      })
      .catch(err => console.error(err))
      .finally(() => setLoadingPipeline(false));
  }, [
    activeTab,
    pipelinePage,
    debouncedSearch,
    activeFilters.vehicleType,
    activeFilters.make,
    activeFilters.model,
    activeFilters.yearMin,
    activeFilters.yearMax,
    activeFilters.fuelType,
    activeFilters.states,
    activeFilters.maxPrice,
    activeFilters.showLive,
    activeFilters.showBuyNow,
    activeFilters.showTimed,
    activeFilters.showSimulcast,
    user,
    userLoading
  ]);

  if (!userLoading && user && user.can_access_auctions !== true) {
    return null;
  }

  const formatCurrency = (val) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(val);

  // Map ADESA to mockInventory format for seamless integration into cards
  const mappedAdesa = adesaLots.map(v => {
    // 1. Channel detection according to ADESA RTI v1.6:
    // v1: ["Dealer block sale", "Simulcast sale"] or In-lane
    // v2: "AdesaClear sale", "Timed Sale", "Simulcast sale"
    let rawChannels = v.sale_channels || [];
    if (typeof rawChannels === 'string') {
      try { rawChannels = JSON.parse(rawChannels); } catch (e) { rawChannels = [rawChannels]; }
    }
    if (!Array.isArray(rawChannels)) rawChannels = rawChannels ? [rawChannels] : [];

    const isSimulcast = rawChannels.some(c => String(c).toLowerCase().includes('simulcast') || String(c).toLowerCase().includes('lane')) || Boolean(v.lane && v.run_number);
    const isTimed = rawChannels.some(c => String(c).toLowerCase().includes('timed') || String(c).toLowerCase().includes('clear') || String(c).toLowerCase().includes('dealer block')) || !isSimulcast;

    // 2. Modalities (Live Auction vs Buy Now):
    const modalities = [];
    const hasBuyNow = v.buy_now_price != null && parseFloat(v.buy_now_price) > 0;
    if (hasBuyNow) modalities.push('Buy Now');
    // If vehicle has high bid or starting bid or is in auction, it is Live Auction / Timed Bidding
    if (!hasBuyNow || v.current_high_bid > 0 || v.starting_bid > 0) modalities.push('Live Auction');
    if (modalities.length === 0) modalities.push('Live Auction');

    return {
      vehicleId: v.vehicle_id || v.vin,
      vin: v.vin || 'N/A',
      lotNumber: v.run_number ? `${v.lane || ''}${v.run_number}` : (v.lot_number || v.vehicle_id),
      auctionSource: 'ADESA',
      state: (v.state || '').trim().toUpperCase(),
      location: v.city && v.state ? `${v.city}, ${v.state}` : (v.state || v.city || 'ADESA US'),
      primaryImageUrl: v.primary_image_url || 'https://via.placeholder.com/300?text=No+Image',
      year: v.year,
      makeName: v.make_name,
      modelName: v.model_name,
      seriesName: v.series_name || v.trim || '',
      bodyStyle: v.body_style_name || 'Other',
      vehicleType: normalizeVehicleType(v.body_style_name),
      fuelType: normalizeFuelType(v.fuel_type, v.engine_name),
      mileage: v.mileage ? parseFloat(v.mileage) : 0,
      auctionVendor: v.auction_vendor || 'ADESA',
      auctionEndDate: v.auction_end_date ? new Date(v.auction_end_date) : null,
      currentHighBid: parseFloat(v.current_high_bid || v.starting_bid || 0),
      buyNowPrice: hasBuyNow ? parseFloat(v.buy_now_price) : null,
      additionalImageUrls: v.additional_image_urls || [],
      engineName: v.engine_name,
      transmission: v.transmission,
      exteriorColor: v.exterior_color,
      interiorColor: v.interior_color,
      condition: v.vehicle_grade ? `Grade ${v.vehicle_grade}` : 'Clean',
      vehicleGrade: v.vehicle_grade,
      guaranteeLight: v.guarantee_light,
      saleChannels: rawChannels,
      isSimulcast,
      isTimed,
      lane: v.lane,
      runNumber: v.run_number,
      isBestDeal: Math.random() > 0.8,
      aiScore: Math.floor(Math.random() * 15) + 80,
      modalities,
      isRealAdesa: true
    };
  });

  // Map EDGE Pipeline inventory to card format
  const mappedPipeline = pipelineLots.map(v => {
    let rawChannels = v.sale_channels || [];
    if (typeof rawChannels === 'string') {
      try { rawChannels = JSON.parse(rawChannels); } catch { rawChannels = [rawChannels]; }
    }
    if (!Array.isArray(rawChannels)) rawChannels = rawChannels ? [rawChannels] : [];

    const isSimulcast = rawChannels.some(c => String(c).toLowerCase().includes('simulcast'));
    const isTimed = !isSimulcast || rawChannels.some(c => String(c).toLowerCase().includes('timed') || String(c).toLowerCase().includes('buy now'));
    const hasBuyNow = v.buy_now_price != null && parseFloat(v.buy_now_price) > 0;
    const modalities = [];
    if (hasBuyNow) modalities.push('Buy Now');
    modalities.push('Live Auction');

    return {
      vehicleId: `PIPELINE-${v.vehicle_id}`,
      vin: v.vin || 'N/A',
      lotNumber: v.lot_number || v.stock_number || String(v.vehicle_id),
      auctionSource: 'Pipeline',
      state: (v.state || '').trim().toUpperCase(),
      location: v.city && v.state ? `${v.city}, ${v.state}` : (v.state || v.city || 'EDGE Pipeline US'),
      primaryImageUrl: v.primary_image_url || 'https://via.placeholder.com/300?text=No+Image',
      year: v.year,
      makeName: v.make_name,
      modelName: v.model_name,
      seriesName: v.series_name || '',
      bodyStyle: v.body_style_name || 'Other',
      vehicleType: normalizeVehicleType(v.body_style_name),
      fuelType: normalizeFuelType(v.fuel_type, v.description),
      mileage: v.mileage ? parseFloat(v.mileage) : 0,
      auctionVendor: v.auction_vendor || 'EDGE Pipeline',
      auctionEndDate: v.auction_end_date ? new Date(v.auction_end_date) : null,
      currentHighBid: parseFloat(v.current_high_bid || v.starting_bid || 0),
      buyNowPrice: hasBuyNow ? parseFloat(v.buy_now_price) : null,
      additionalImageUrls: Array.isArray(v.additional_image_urls) ? v.additional_image_urls : [],
      edgeSlug: v.edge_slug || null,
      exteriorColor: v.exterior_color || 'N/A',
      condition: v.vehicle_grade ? `Grade ${v.vehicle_grade}` : (v.title_status || 'Clean'),
      vehicleGrade: v.vehicle_grade,
      saleChannels: rawChannels,
      isSimulcast,
      isTimed,
      runNumber: v.run_number,
      modalities,
      vehicleDetailUrl: v.edge_slug ? `https://www.edgepipeline.com/vehicles/${v.edge_slug}` : null,
      isRealPipeline: true
    };
  });

  // Smart Search Parser
  const parseSmartSearch = (term) => {
    if (!term) return null;
    let q = term.toLowerCase();
    const filters = { minYear: null, maxYear: null, maxPrice: null, minPrice: null, text: [] };

    // Extract year ranges: "2010-2015"
    const yearRangeMatch = q.match(/\b(19|20)\d{2}\s*-\s*(19|20)\d{2}\b/);
    if (yearRangeMatch) {
      const years = yearRangeMatch[0].split('-').map(y => parseInt(y.trim()));
      filters.minYear = Math.min(...years);
      filters.maxYear = Math.max(...years);
      q = q.replace(yearRangeMatch[0], '');
    } else {
      // Extract single year
      const yearMatch = q.match(/\b(19|20)\d{2}\b/);
      if (yearMatch) {
        filters.minYear = parseInt(yearMatch[0]);
        filters.maxYear = parseInt(yearMatch[0]);
        q = q.replace(yearMatch[0], '');
      }
    }

    // Extract price "under 5000", "< 5000", "max 5000"
    const maxPriceMatch = q.match(/\b(under|<|max)\s*\$?\s*(\d+[,.]?\d*k?)\b/);
    if (maxPriceMatch) {
      let numStr = maxPriceMatch[2].replace(/,/g, '');
      if (numStr.endsWith('k')) filters.maxPrice = parseFloat(numStr.replace('k','')) * 1000;
      else filters.maxPrice = parseFloat(numStr);
      q = q.replace(maxPriceMatch[0], '');
    }

    // Extract price "over 5000", "> 5000", "min 5000"
    const minPriceMatch = q.match(/\b(over|>|min)\s*\$?\s*(\d+[,.]?\d*k?)\b/);
    if (minPriceMatch) {
      let numStr = minPriceMatch[2].replace(/,/g, '');
      if (numStr.endsWith('k')) filters.minPrice = parseFloat(numStr.replace('k','')) * 1000;
      else filters.minPrice = parseFloat(numStr);
      q = q.replace(minPriceMatch[0], '');
    }

    // Extract exact grade matching e.g. "grade 4.5"
    const gradeMatch = q.match(/\b(grade\s+)?([1-5]\.[0-9]|[1-5])\b/);
    if (gradeMatch) {
      filters.text.push(`grade ${parseFloat(gradeMatch[2]).toFixed(1)}`);
      q = q.replace(gradeMatch[0], '');
    }

    // Remaining words are text matches
    filters.text = [...filters.text, ...q.split(/\s+/).filter(w => w.trim().length > 0)];
    return filters;
  };

  // Interleave ADESA, Salvato, and Pipeline in "All Auctions"
  const combinedInventory = (() => {
    if (activeTab === 'ADESA') return mappedAdesa;
    if (activeTab === 'Salvato') return salvatoLots;
    if (activeTab === 'Pipeline') return mappedPipeline;
    const mixed = [];
    const maxLen = Math.max(mappedAdesa.length, salvatoLots.length, mappedPipeline.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < mappedAdesa.length) mixed.push(mappedAdesa[i]);
      if (i < salvatoLots.length) mixed.push(salvatoLots[i]);
      if (i < mappedPipeline.length) mixed.push(mappedPipeline[i]);
    }
    return mixed;
  })();
  const filteredInventory = combinedInventory.filter(v => {
    // 1. Tab Filtering
    let matchTab = true;
    if (activeTab === 'ADESA' && !v.isRealAdesa) matchTab = false;
    else if (activeTab === 'Salvato' && !v.isRealSalvato) matchTab = false;
    else if (activeTab === 'Pipeline' && !v.isRealPipeline) matchTab = false;
    else if (activeTab !== 'All Auctions' && activeTab !== 'ADESA' && activeTab !== 'Salvato' && activeTab !== 'Pipeline' && !v.auctionVendor?.toLowerCase().includes(activeTab.toLowerCase())) {
        matchTab = false;
    }
    if (!matchTab) return false;

    // 2. Smart Search Engine Filtering
    if (searchTerm && searchTerm.trim()) {
      const s = parseSmartSearch(searchTerm);
      if (s) {
        // Year
        if (s.minYear && v.year < s.minYear) return false;
        if (s.maxYear && v.year > s.maxYear) return false;

        // Price
        const price = v.currentHighBid || v.buyNowPrice || 0;
        if (s.maxPrice && price > s.maxPrice) return false;
        if (s.minPrice && price < s.minPrice) return false;

        // Text / Keywords
        if (s.text.length > 0) {
          const searchSpace = `${v.makeName} ${v.modelName} ${v.seriesName} ${v.condition} ${v.auctionVendor} ${v.year} ${v.bodyStyle} ${v.vin} ${v.location}`.toLowerCase();
          const matchesAllWords = s.text.every(word => searchSpace.includes(word));
          if (!matchesAllWords) return false;
        }
      }
    }

    // 3. UI Filters (always evaluated, even when Smart Search is empty)
    if (activeFilters.vehicleType && normalizeVehicleType(v.bodyStyle) !== activeFilters.vehicleType) return false;
    if (activeFilters.make && String(v.makeName || '').trim().toUpperCase() !== activeFilters.make.toUpperCase()) return false;
    if (activeFilters.model && String(v.modelName || '').trim().toUpperCase() !== activeFilters.model.toUpperCase()) return false;
    if (activeFilters.yearMin && (!v.year || Number(v.year) < Number(activeFilters.yearMin))) return false;
    if (activeFilters.yearMax && (!v.year || Number(v.year) > Number(activeFilters.yearMax))) return false;
    if (activeFilters.fuelType && normalizeFuelType(v.fuelType, v.engineName) !== activeFilters.fuelType) return false;
    if (activeFilters.states.length > 0) {
      const vState = String(v.state || '').trim().toUpperCase();
      if (!activeFilters.states.includes(vState)) return false;
    }

    const uiPrice = v.currentHighBid || v.buyNowPrice || 0;
    if (activeFilters.maxPrice < 100000 && uiPrice > activeFilters.maxPrice) return false;

    // Modality filter: Match the selected modalities
    const hasLive = v.modalities.includes('Live Auction');
    const hasBuyNow = v.modalities.includes('Buy Now');

    if (!activeFilters.showLive && !activeFilters.showBuyNow) return false;
    if (activeFilters.showLive && !activeFilters.showBuyNow && !hasLive) return false;
    if (!activeFilters.showLive && activeFilters.showBuyNow && !hasBuyNow) return false;

    // Sale Channel Filter (Timed vs Simulcast)
    if (!activeFilters.showTimed && v.isTimed && !v.isSimulcast) return false;
    if (!activeFilters.showSimulcast && v.isSimulcast && !v.isTimed) return false;
    if (!activeFilters.showTimed && !activeFilters.showSimulcast) return false;

    return true;
  });

  const liveAuctions = activeFilters.showLive ? filteredInventory.filter(v => v.modalities.includes("Live Auction")) : [];
  const buyNow = activeFilters.showBuyNow ? filteredInventory.filter(v => v.modalities.includes("Buy Now")) : [];
  const sealedBids = filteredInventory.filter(v => v.modalities.includes("Sealed Bid"));

  const sections = [
    ...(activeFilters.showLive ? [{ title: "Live Auctions", description: "Bidding in real-time across the country.", data: liveAuctions, color: "text-motorx-red" }] : []),
    ...(activeFilters.showBuyNow ? [{ title: "Buy It Now", description: "Skip the bidding. Purchase instantly.", data: buyNow, color: "text-emerald-600" }] : []),
    ...(sealedBids.length > 0 ? [{ title: "Sealed Bid Opportunities", description: "Submit your best offer blindly.", data: sealedBids, color: "text-blue-600" }] : [])
  ];

  const VehicleCard = ({ vehicle }) => {
    const [imgIndex, setImgIndex] = useState(0);
    const [isHovered, setIsHovered] = useState(false);
    const [timeLeft, setTimeLeft] = useState('...');
    
    // Timer logic
    useEffect(() => {
      if (!vehicle.auctionEndDate) {
         setTimeLeft(vehicle.isRealSalvato ? 'Upcoming' : 'Buy Now Only');
         return;
      }
      const targetDate = vehicle.auctionEndDate instanceof Date
        ? vehicle.auctionEndDate
        : new Date(vehicle.auctionEndDate);
      if (isNaN(targetDate.getTime())) {
        setTimeLeft('Live Auction');
        return;
      }
      const updateTimer = () => {
        const now = new Date();
        const diff = targetDate.getTime() - now.getTime();
        if (diff <= 0) {
          setTimeLeft('Ended');
        } else {
          const days = Math.floor(diff / (1000 * 60 * 60 * 24));
          const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
          const minutes = Math.floor((diff / 1000 / 60) % 60);
          const seconds = Math.floor((diff / 1000) % 60);
          
          if (days > 0) setTimeLeft(`${days}d ${hours}h`);
          else if (hours > 0) setTimeLeft(`${hours}h ${minutes}m`);
          else setTimeLeft(`${minutes}m ${seconds}s`);
        }
      };
      
      updateTimer();
      const timerInterval = setInterval(updateTimer, 1000);
      return () => clearInterval(timerInterval);
    }, [vehicle.auctionEndDate, vehicle.isRealSalvato]);
    
    useEffect(() => {
      let interval;
      if (isHovered && vehicle.additionalImageUrls?.length > 0) {
        interval = setInterval(() => {
          setImgIndex(prev => (prev + 1) % (vehicle.additionalImageUrls.length + 1));
        }, 1200); // Change image every 1.2 seconds on hover
      } else {
        setImgIndex(0);
      }
      return () => clearInterval(interval);
    }, [isHovered, vehicle.additionalImageUrls]);

    const allImages = [vehicle.primaryImageUrl, ...(vehicle.additionalImageUrls || [])];
    const displayImage = allImages[imgIndex] || vehicle.primaryImageUrl;

    return (
      <div 
        className="w-full bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden hover:shadow-xl transition-all duration-300 group"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        
        {/* Image & Badges */}
        <div className="relative h-40 overflow-hidden bg-slate-100">
          <img 
            src={displayImage} 
            alt={vehicle.modelName} 
            className="w-full h-full object-cover transition-all duration-500" 
            style={{ transform: isHovered ? 'scale(1.05)' : 'scale(1)' }}
          />
          
          {/* Image Counter Indicator */}
          {isHovered && vehicle.additionalImageUrls?.length > 0 && (
            <div className="absolute top-3 right-3 bg-slate-900/80 text-white px-2 py-0.5 rounded text-[10px] font-bold backdrop-blur-sm z-10">
              {imgIndex + 1} / {allImages.length}
            </div>
          )}
        
        {/* Condition Badge & AI Score */}
        <div className="absolute top-3 left-3 flex flex-col gap-2">
          {vehicle.isBestDeal && (
            <span className="bg-motorx-red text-white px-2 py-1 rounded-md text-[9px] font-black uppercase tracking-widest flex items-center gap-1 shadow-md w-max">
              <Sparkles className="w-3 h-3" /> Best Deal • {vehicle.aiScore}
            </span>
          )}
          <div className="flex flex-wrap gap-1.5 max-w-[calc(100%-1rem)]">
            {vehicle.condition === 'Clean Title' || vehicle.condition === 'Clean' ? (
              <span className="bg-white/95 text-slate-800 border border-slate-200/80 px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 shadow-sm backdrop-blur-md">
                <ShieldCheck className="w-3 h-3 text-emerald-600 flex-shrink-0" /> Clean
              </span>
            ) : (
              (() => {
                const rawParts = (vehicle.condition || '').split('•').map(p => p.trim().replace(/_/g, ' ')).filter(Boolean);
                return rawParts.map((part, pIdx) => (
                  <span 
                    key={pIdx}
                    className="bg-white/95 text-slate-800 border border-amber-200/80 px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 shadow-sm backdrop-blur-md capitalize whitespace-nowrap"
                    title={part}
                  >
                    <AlertTriangle className="w-3 h-3 text-amber-500 flex-shrink-0" /> {part.toLowerCase()}
                  </span>
                ));
              })()
            )}
          </div>
        </div>

        {/* Countdown */}
        <div className="absolute bottom-3 left-3 flex items-center gap-1 bg-white/90 text-slate-700 border border-slate-200 px-2 py-1 rounded-md text-[10px] font-bold shadow-sm backdrop-blur-sm">
          <Clock className={`w-3 h-3 ${timeLeft === 'Ended' ? 'text-slate-400' : 'text-motorx-red'}`} />
          <span>{timeLeft}</span>
        </div>
      </div>

      {/* Details */}
      <div className="p-4">
        <div className="flex justify-between items-start mb-1">
          <div className="truncate w-full">
            <h3 className="text-sm font-bold text-slate-900 truncate">{vehicle.year} {vehicle.makeName} {vehicle.modelName}</h3>
            <p className="text-xs text-slate-500 truncate">{vehicle.seriesName} • {vehicle.mileage?.toLocaleString() || 0} mi</p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 mt-2 mb-2 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
          <div className="flex items-center gap-1 truncate min-w-0">
            <MapPin className="w-3 h-3 flex-shrink-0" /> <span className="truncate">{vehicle.location || vehicle.auctionVendor}</span>
          </div>
          <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider shrink-0 border ${
            vehicle.isRealSalvato
              ? 'bg-amber-50 text-amber-700 border-amber-200'
              : vehicle.isRealPipeline
                ? 'bg-purple-50 text-purple-700 border-purple-300'
                : 'bg-blue-50 text-blue-700 border-blue-200'
          }`}>
            {vehicle.isRealSalvato ? 'SALVATO' : vehicle.isRealPipeline ? 'PIPELINE' : 'ADESA'}
          </span>
        </div>
        
        {/* Modalities */}
        <div className="flex flex-wrap gap-1.5 mb-3">
          {vehicle.modalities?.map(modality => (
            <span 
              key={modality} 
              className={`px-2 py-0.5 rounded flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider border ${
                modality === 'Buy Now' 
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                  : 'bg-red-50 text-motorx-red border-red-200'
              }`}
            >
              <Tag className="w-2.5 h-2.5" /> {modality}
            </span>
          ))}
        </div>

        <div className="flex justify-between items-center mb-4 p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="truncate">
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest mb-0.5">Current Bid</p>
            <p className="text-base font-black text-slate-900 truncate">{formatCurrency(vehicle.currentHighBid)}</p>
          </div>
          {vehicle.buyNowPrice && (
            <div className="text-right ml-2 truncate hidden xl:block">
              <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest mb-0.5">Buy Now</p>
              <p className="text-sm font-bold text-slate-700 truncate">{formatCurrency(vehicle.buyNowPrice)}</p>
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <button 
            onClick={() => setSelectedVehicle(vehicle)}
            className={`w-full text-white py-2.5 rounded-lg text-xs font-black shadow-md hover:shadow-lg hover:-translate-y-0.5 transition-all flex justify-center items-center gap-1 uppercase tracking-wide truncate px-3 cursor-pointer ${
              vehicle.buyNowPrice && !activeFilters.showLive
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-motorx-red hover:bg-motorx-red-dark'
            }`}
          >
            {vehicle.buyNowPrice && !activeFilters.showLive ? (
              <>BUY NOW <ChevronRight className="w-4 h-4" /></>
            ) : (
              <>BID NOW <ChevronRight className="w-4 h-4" /></>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

  const getSimilarVehicles = (target) => {
    if (!target) return [];
    
    // Calculate a similarity score for each vehicle
    const scored = combinedInventory
      .filter(v => v.vehicleId !== target.vehicleId) // Exclude self
      .map(v => {
        let score = 0;
        
        // Exact Make Match: Strongest indicator
        if (v.makeName === target.makeName) score += 50;
        
        // Year Proximity
        const yearDiff = Math.abs(v.year - target.year);
        if (yearDiff === 0) score += 30;
        else if (yearDiff <= 2) score += 15;
        
        // Body Style
        if (v.bodyStyle === target.bodyStyle) score += 10;
        
        // Price Proximity (within 30%)
        const targetPrice = target.currentHighBid || target.buyNowPrice || 1;
        const vPrice = v.currentHighBid || v.buyNowPrice || 1;
        const priceDiffRatio = Math.abs(targetPrice - vPrice) / targetPrice;
        if (priceDiffRatio < 0.3) score += 20;

        return { ...v, similarityScore: score };
      });
      
    // Sort by score descending and take top 3
    return scored.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, 3);
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 text-slate-900 font-sans">
      
      {/* STANDARD HEADER - Stays fixed at top */}
      <div className="bg-white border-b border-slate-200 shadow-sm flex-shrink-0 z-40">
        <div className="flex flex-col md:flex-row justify-between items-end gap-4 px-6 w-full pt-4">
          
          {/* AUCTION TABS */}
          <div className="flex overflow-x-auto gap-6 hide-scrollbar flex-1 w-full" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
            {auctionTabs.map(tab => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`pb-3 px-2 text-sm font-bold uppercase tracking-widest border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === tab 
                    ? 'border-motorx-red text-motorx-red' 
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          
          <div className="flex gap-2 w-full md:w-auto pb-3">
            <div className="relative flex-1 md:w-80">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input 
                className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-motorx-red focus:border-motorx-red transition-all shadow-sm text-sm bg-slate-50"
                placeholder="Smart Search..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
            <button 
              onClick={() => setShowFilters(!showFilters)}
              className={`px-4 py-2 rounded-lg font-bold shadow-sm transition-all text-sm flex items-center gap-2 ${showFilters ? 'bg-motorx-red text-white' : 'bg-slate-900 hover:bg-slate-800 text-white'}`}
            >
              <Filter className="w-4 h-4" /> Filters
            </button>
          </div>
        </div>
        
        {/* FILTERS PANEL */}
        <AnimatePresence>
          {showFilters && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="border-t border-slate-200 bg-slate-50 overflow-hidden"
            >
              <div className="p-6 space-y-6">
                {(() => {
                  const minY = adesaFacets.years?.min || 1995;
                  const maxY = adesaFacets.years?.max || (new Date().getFullYear() + 1);
                  const yearOptions = [];
                  for (let y = maxY; y >= minY; y--) yearOptions.push(y);

                  const makeSet = new Set([
                    ...(adesaFacets.makes || []),
                    ...(pipelineFacets.makes || []),
                    ...salvatoLots.map(v => String(v.makeName || '').trim()).filter(Boolean)
                  ]);
                  const makeOptions = Array.from(makeSet).sort((a, b) => a.localeCompare(b));

                  const modelSet = new Set([
                    ...(activeFilters.make ? (adesaFacets.models || []) : []),
                    ...(activeFilters.make ? (pipelineFacets.models || []) : []),
                    ...(activeFilters.make
                      ? salvatoLots
                          .filter(v => String(v.makeName || '').trim().toUpperCase() === activeFilters.make.toUpperCase())
                          .map(v => String(v.modelName || '').trim())
                          .filter(Boolean)
                      : [])
                  ]);
                  const modelOptions = Array.from(modelSet).sort((a, b) => a.localeCompare(b));

                  const stateSet = new Set([
                    ...(adesaFacets.states || []),
                    ...(pipelineFacets.states || []),
                    ...salvatoLots.map(v => String(v.state || '').trim().toUpperCase()).filter(s => s.length >= 2 && s.length <= 3)
                  ]);
                  const stateOptions = Array.from(stateSet).sort((a, b) => a.localeCompare(b));
                  const filteredStateOptions = stateSearch.trim()
                    ? stateOptions.filter(st => st.includes(stateSearch.trim().toUpperCase()))
                    : stateOptions;

                  const hasAnyFilter = Boolean(
                    activeFilters.vehicleType ||
                    activeFilters.make ||
                    activeFilters.model ||
                    activeFilters.yearMin ||
                    activeFilters.yearMax ||
                    activeFilters.fuelType ||
                    activeFilters.states.length > 0 ||
                    activeFilters.maxPrice < 100000 ||
                    !activeFilters.showLive ||
                    !activeFilters.showBuyNow ||
                    !activeFilters.showTimed ||
                    !activeFilters.showSimulcast
                  );

                  return (
                    <>
                      {/* Row 1: Dropdown Filters */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 items-end">
                        {/* Year Range */}
                        <div>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Year Range</h4>
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={activeFilters.yearMin}
                              onChange={(e) => {
                                const val = e.target.value;
                                setActiveFilters(prev => ({
                                  ...prev,
                                  yearMin: val,
                                  yearMax: prev.yearMax && val && Number(prev.yearMax) < Number(val) ? val : prev.yearMax
                                }));
                              }}
                              className="p-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-motorx-red focus:border-motorx-red outline-none"
                            >
                              <option value="">From</option>
                              {yearOptions.map(y => (
                                <option key={`min-${y}`} value={y}>{y}</option>
                              ))}
                            </select>
                            <select
                              value={activeFilters.yearMax}
                              onChange={(e) => {
                                const val = e.target.value;
                                setActiveFilters(prev => ({
                                  ...prev,
                                  yearMax: val,
                                  yearMin: prev.yearMin && val && Number(prev.yearMin) > Number(val) ? val : prev.yearMin
                                }));
                              }}
                              className="p-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-motorx-red focus:border-motorx-red outline-none"
                            >
                              <option value="">To</option>
                              {yearOptions.map(y => (
                                <option key={`max-${y}`} value={y}>{y}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Make Dropdown */}
                        <div>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Make</h4>
                          <select
                            value={activeFilters.make}
                            onChange={(e) => setActiveFilters(prev => ({ ...prev, make: e.target.value, model: '' }))}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-motorx-red focus:border-motorx-red outline-none"
                          >
                            <option value="">All Makes</option>
                            {makeOptions.map(m => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                          </select>
                        </div>

                        {/* Model Dropdown */}
                        <div>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Model</h4>
                          <select
                            value={activeFilters.model}
                            disabled={!activeFilters.make}
                            onChange={(e) => setActiveFilters(prev => ({ ...prev, model: e.target.value }))}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-motorx-red focus:border-motorx-red outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            <option value="">{activeFilters.make ? 'All Models' : 'Select Make first'}</option>
                            {modelOptions.map(mod => (
                              <option key={mod} value={mod}>{mod}</option>
                            ))}
                          </select>
                        </div>

                        {/* Vehicle Type Filter */}
                        <div>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Vehicle Type</h4>
                          <select
                            value={activeFilters.vehicleType}
                            onChange={(e) => setActiveFilters(prev => ({ ...prev, vehicleType: e.target.value }))}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-motorx-red focus:border-motorx-red outline-none"
                          >
                            <option value="">All Types</option>
                            {VEHICLE_TYPES.map(t => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                        </div>

                        {/* Fuel Type Filter */}
                        <div>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Fuel Type</h4>
                          <select
                            value={activeFilters.fuelType}
                            onChange={(e) => setActiveFilters(prev => ({ ...prev, fuelType: e.target.value }))}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-motorx-red focus:border-motorx-red outline-none"
                          >
                            <option value="">All Fuels</option>
                            {FUEL_TYPES.map(f => (
                              <option key={f} value={f}>{f}</option>
                            ))}
                          </select>
                        </div>

                        {/* Location: States (Multi-Select Dropdown) */}
                        <div className="relative" ref={statesMenuRef}>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Location (States)</h4>
                          <button
                            type="button"
                            onClick={() => setShowStatesMenu(prev => !prev)}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white flex items-center justify-between gap-2 hover:border-slate-400 focus:ring-2 focus:ring-motorx-red outline-none"
                          >
                            <span className="truncate text-left text-slate-700">
                              {activeFilters.states.length === 0
                                ? 'All States'
                                : activeFilters.states.length <= 3
                                  ? activeFilters.states.join(', ')
                                  : `${activeFilters.states.length} States selected`}
                            </span>
                            <ChevronDown size={16} className="text-slate-400 shrink-0" />
                          </button>

                          {showStatesMenu && (
                            <div className="absolute right-0 mt-1 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-2">
                              <div className="flex items-center gap-1.5 mb-2">
                                <input
                                  type="text"
                                  value={stateSearch}
                                  onChange={(e) => setStateSearch(e.target.value)}
                                  placeholder="Filter state (e.g. TX, FL)..."
                                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-motorx-red"
                                />
                                {activeFilters.states.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setActiveFilters(prev => ({ ...prev, states: [] }))}
                                    className="px-2 py-1.5 text-xs font-semibold text-motorx-red hover:bg-red-50 rounded-lg shrink-0"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                                {filteredStateOptions.length === 0 ? (
                                  <div className="py-3 text-center text-xs text-slate-400">No states found</div>
                                ) : (
                                  filteredStateOptions.map(st => {
                                    const checked = activeFilters.states.includes(st);
                                    return (
                                      <label
                                        key={st}
                                        className="flex items-center gap-2.5 px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer rounded"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => {
                                            setActiveFilters(prev => ({
                                              ...prev,
                                              states: checked
                                                ? prev.states.filter(x => x !== st)
                                                : [...prev.states, st]
                                            }));
                                          }}
                                          className="w-4 h-4 text-motorx-red focus:ring-motorx-red rounded border-slate-300"
                                        />
                                        <span className="font-medium">{st}</span>
                                      </label>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Row 2: Price, Modality, Sale Channel & Reset */}
                      <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-8 items-center justify-between">
                        <div className="flex flex-wrap gap-8 items-start flex-1">
                          {/* Max Price Filter */}
                          <div className="flex-1 min-w-[200px] max-w-[300px]">
                            <div className="flex justify-between items-center mb-2">
                              <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Max Bid Price</h4>
                              <span className="font-black text-slate-900">
                                {activeFilters.maxPrice >= 100000 ? 'No Limit' : formatCurrency(activeFilters.maxPrice)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min="1000" max="100000" step="1000"
                              value={activeFilters.maxPrice}
                              onChange={(e) => setActiveFilters(prev => ({ ...prev, maxPrice: Number(e.target.value) }))}
                              className="w-full accent-motorx-red h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer"
                            />
                          </div>

                          {/* Modalities Toggle */}
                          <div>
                            <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Modality</h4>
                            <div className="flex gap-4">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={activeFilters.showLive}
                                  onChange={(e) => setActiveFilters(prev => ({ ...prev, showLive: e.target.checked }))}
                                  className="w-4 h-4 text-motorx-red focus:ring-motorx-red rounded border-slate-300"
                                />
                                <span className="text-sm font-medium text-slate-700">Live Auction</span>
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={activeFilters.showBuyNow}
                                  onChange={(e) => setActiveFilters(prev => ({ ...prev, showBuyNow: e.target.checked }))}
                                  className="w-4 h-4 text-motorx-red focus:ring-motorx-red rounded border-slate-300"
                                />
                                <span className="text-sm font-medium text-slate-700">Buy It Now</span>
                              </label>
                            </div>
                          </div>

                          {/* Sale Channel Filter (ADESA Style) */}
                          <div>
                            <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Sale Channel</h4>
                            <div className="flex gap-4">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={activeFilters.showTimed}
                                  onChange={(e) => setActiveFilters(prev => ({ ...prev, showTimed: e.target.checked }))}
                                  className="w-4 h-4 text-motorx-red focus:ring-motorx-red rounded border-slate-300"
                                />
                                <span className="text-sm font-medium text-slate-700">Timed / Online</span>
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={activeFilters.showSimulcast}
                                  onChange={(e) => setActiveFilters(prev => ({ ...prev, showSimulcast: e.target.checked }))}
                                  className="w-4 h-4 text-motorx-red focus:ring-motorx-red rounded border-slate-300"
                                />
                                <span className="text-sm font-medium text-slate-700">Simulcast (In-Lane)</span>
                              </label>
                            </div>
                          </div>
                        </div>

                        {hasAnyFilter && (
                          <button
                            type="button"
                            onClick={() => setActiveFilters({
                              vehicleType: '',
                              make: '',
                              model: '',
                              yearMin: '',
                              yearMax: '',
                              fuelType: '',
                              states: [],
                              maxPrice: 100000,
                              showLive: true,
                              showBuyNow: true,
                              showTimed: true,
                              showSimulcast: true
                            })}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-600 hover:text-motorx-red bg-slate-100 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <RotateCcw size={14} />
                            Clear Filters
                          </button>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* DASHBOARD CONTENT - Scrollable area */}
      <main ref={mainRef} className="flex-1 overflow-y-auto w-full px-6 py-8 space-y-12 pb-24">
        {activeTab === 'My Bids & Watchlist' ? (
          <ClientBiddingDashboard 
            onOpenVehicleModal={(bidRecord) => {
              // Construct vehicle object compatible with modal
              const details = bidRecord.raw_vehicle_details || bidRecord.raw_details || {};
              const resolvedSrc = bidRecord.auction_source || bidRecord.auctionSource || details.auctionSource || details.auctionVendor || 'ADESA';
              const v = {
                vin: bidRecord.vin,
                lotNumber: bidRecord.lot_number || bidRecord.lotNumber || details.lotNumber,
                auctionSource: resolvedSrc,
                auctionVendor: resolvedSrc,
                isRealSalvato: String(resolvedSrc).toUpperCase().includes('SALVATO') || Boolean(details.isRealSalvato),
                currentHighBid: Number(bidRecord.max_proxy_bid || details.currentHighBid || 0),
                buyNowPrice: details.buyNowPrice || null,
                year: details.year || bidRecord.year,
                makeName: details.makeName || details.make || bidRecord.makeName,
                modelName: details.modelName || details.model || bidRecord.modelName,
                seriesName: details.seriesName || details.trim || '',
                primaryImageUrl: details.primaryImageUrl || bidRecord.primaryImageUrl,
                additionalImageUrls: details.additionalImageUrls || [],
                mileage: details.mileage || details.odometer || 0,
                drivable: details.drivable,
                condition: details.condition || 'Clean Title',
                modalities: details.modalities || ['Live Auction']
              };
              setSelectedVehicle(v);
            }}
          />
        ) : activeTab === 'Salvato' ? (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <div className="flex justify-between items-end mb-6">
              <div>
                <h3 className="text-2xl font-black text-slate-900 flex items-center gap-2">
                  Salvato Auctions
                  <span className="text-xs bg-slate-200 text-slate-600 px-2.5 py-1 rounded-full font-bold">
                    {salvatoTotalItems || filteredInventory.length} vehicles
                  </span>
                </h3>
                <p className="text-slate-500 text-sm">Direct integration with Salvato's API inventory (Salvage, flood, and rebuild opportunities).</p>
              </div>
            </div>

            {/* Grid Layout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6 gap-5 pb-4 relative min-h-[300px]">
              {loadingSalvato && (
                <div className="absolute inset-0 bg-slate-50/60 backdrop-blur-sm z-10 flex items-center justify-center rounded-xl">
                  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-motorx-red"></div>
                </div>
              )}
              {filteredInventory.map((vehicle) => (
                <VehicleCard key={vehicle.vehicleId} vehicle={vehicle} />
              ))}
            </div>

            {/* Empty state if filtered out */}
            {!loadingSalvato && filteredInventory.length === 0 && (
              <div className="text-center py-16 text-slate-500 bg-white border border-slate-200 rounded-xl shadow-sm">
                <h3 className="font-bold text-lg text-slate-700">No Salvato vehicles match your filters</h3>
                <p className="text-sm mt-1">Try clearing search terms or adjusting price/year limits.</p>
              </div>
            )}

            {/* Pagination Controls */}
            {salvatoTotalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 mt-8 pt-6">
                <p className="text-sm text-slate-500">
                  Showing page <span className="font-bold text-slate-900">{salvatoPage}</span> of <span className="font-bold text-slate-900">{salvatoTotalPages}</span> 
                  <span className="hidden sm:inline"> ({salvatoTotalItems} total vehicles)</span>
                </p>
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => {
                      if (mainRef.current) mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                      setSalvatoPage(p => Math.max(1, p - 1));
                    }}
                    disabled={salvatoPage === 1 || loadingSalvato}
                    className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    Previous
                  </button>
                  <button 
                    onClick={() => {
                      if (mainRef.current) mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                      setSalvatoPage(p => Math.min(salvatoTotalPages, p + 1));
                    }}
                    disabled={salvatoPage === salvatoTotalPages || loadingSalvato}
                    className="px-4 py-2 bg-motorx-red hover:bg-motorx-red-dark text-white rounded-lg text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    Next 50
                  </button>
                </div>
              </div>
            )}
          </motion.section>
        ) : activeTab === 'Pipeline' ? (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <div className="flex justify-between items-end mb-6">
              <div>
                <h3 className="text-2xl font-black text-slate-900 flex items-center gap-2">
                  EDGE Pipeline Auctions
                  <span className="text-xs bg-slate-200 text-slate-600 px-2.5 py-1 rounded-full font-bold">
                    {pipelineTotalItems || filteredInventory.length} vehicles
                  </span>
                </h3>
                <p className="text-slate-500 text-sm">Synced inventory from EDGE Pipeline. Submit proxy bids for MotorX team execution in Bids Queue.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6 gap-5 pb-4 relative min-h-[300px]">
              {loadingPipeline && (
                <div className="absolute inset-0 bg-slate-50/60 backdrop-blur-sm z-10 flex items-center justify-center rounded-xl">
                  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-motorx-red"></div>
                </div>
              )}
              {filteredInventory.map((vehicle) => (
                <VehicleCard key={vehicle.vehicleId} vehicle={vehicle} />
              ))}
            </div>

            {!loadingPipeline && filteredInventory.length === 0 && (
              <div className="text-center py-16 text-slate-500 bg-white border border-slate-200 rounded-xl shadow-sm">
                <h3 className="font-bold text-lg text-slate-700">No EDGE Pipeline vehicles match your filters</h3>
                <p className="text-sm mt-1">Try clearing search terms or adjusting filters.</p>
              </div>
            )}

            {pipelineTotalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 mt-8 pt-6">
                <p className="text-sm text-slate-500">
                  Showing page <span className="font-bold text-slate-900">{pipelinePage}</span> of <span className="font-bold text-slate-900">{pipelineTotalPages}</span>
                  <span className="hidden sm:inline"> ({pipelineTotalItems} total vehicles)</span>
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      if (mainRef.current) mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                      setPipelinePage(p => Math.max(1, p - 1));
                    }}
                    disabled={pipelinePage === 1 || loadingPipeline}
                    className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    Previous
                  </button>
                  <button
                    onClick={() => {
                      if (mainRef.current) mainRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                      setPipelinePage(p => Math.min(pipelineTotalPages, p + 1));
                    }}
                    disabled={pipelinePage === pipelineTotalPages || loadingPipeline}
                    className="px-4 py-2 bg-motorx-red hover:bg-motorx-red-dark text-white rounded-lg text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    Next 50
                  </button>
                </div>
              </div>
            )}
          </motion.section>
        ) : (
          sections.map((section, idx) => {
            if (section.data.length === 0) return null;
            return (
              <motion.section 
                key={section.title}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: idx * 0.2 }}
              >
                {/* Section Header */}
                <div className="flex justify-between items-end mb-4">
                  <div>
                    <h3 className="text-2xl font-black text-slate-900 flex items-center gap-2">
                      {section.title}
                      <span className="text-xs bg-slate-200 text-slate-600 px-2 py-1 rounded-full">{section.data.length}</span>
                    </h3>
                    <p className="text-slate-500 text-sm">{section.description}</p>
                  </div>
                </div>

                {/* Grid Layout */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6 gap-5 pb-4 relative">
                  {loadingAdesa && (
                    <div className="absolute inset-0 bg-slate-50/50 backdrop-blur-sm z-10 flex items-center justify-center rounded-xl">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-motorx-red"></div>
                    </div>
                  )}
                  {section.data.map((vehicle) => (
                    <VehicleCard key={vehicle.vehicleId} vehicle={vehicle} />
                  ))}
                </div>
                
                {/* Pagination Controls */}
                {(activeTab === 'ADESA' || activeTab === 'All Auctions') && adesaTotalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-slate-200 mt-8 pt-6">
                    <p className="text-sm text-slate-500">
                      Showing page <span className="font-bold text-slate-900">{adesaPage}</span> of <span className="font-bold text-slate-900">{adesaTotalPages}</span> 
                      <span className="hidden sm:inline"> ({adesaTotalItems} total vehicles)</span>
                    </p>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => setAdesaPage(p => Math.max(1, p - 1))}
                        disabled={adesaPage === 1 || loadingAdesa}
                        className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                      >
                        Previous
                      </button>
                      <button 
                        onClick={() => setAdesaPage(p => Math.min(adesaTotalPages, p + 1))}
                        disabled={adesaPage === adesaTotalPages || loadingAdesa}
                        className="px-4 py-2 bg-motorx-red hover:bg-motorx-red-dark text-white rounded-lg text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                      >
                        Next 50
                      </button>
                    </div>
                  </div>
                )}
              </motion.section>
            );
          })
        )}
        
        {/* If no data found matching filters */}
        {activeTab !== 'Salvato' && activeTab !== 'Pipeline' && activeTab !== 'My Bids & Watchlist' && sections.length === 0 && (
          <div className="text-center py-20 text-slate-500 bg-white border border-slate-200 rounded-xl shadow-sm max-w-xl mx-auto my-8">
            <h3 className="font-bold text-lg text-slate-700">No vehicles match your active filters</h3>
            <p className="text-sm mt-1 text-slate-500">
              {!activeFilters.showLive && activeFilters.showBuyNow 
                ? "No 'Buy It Now' lots currently available in this inventory. All active listings are in Live Auction / Timed bidding."
                : "Try clearing or broadening your filters (Vehicle Type, Max Price, Sale Channel)."}
            </p>
            <button
              onClick={() => setActiveFilters({
                vehicleType: '',
                make: '',
                model: '',
                yearMin: '',
                yearMax: '',
                fuelType: '',
                states: [],
                maxPrice: 100000,
                showLive: true,
                showBuyNow: true,
                showTimed: true,
                showSimulcast: true
              })}
              className="mt-4 px-4 py-2 bg-motorx-red text-white text-xs font-bold rounded-lg shadow-sm hover:bg-motorx-red-dark transition-colors cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        )}
      </main>

      {/* SYSTEM MODAL: VEHICLE DETAILS & CALCULATOR */}
      <AnimatePresence>
        {selectedVehicle && (
          <VehicleDetailsModal 
            vehicle={selectedVehicle} 
            onClose={() => setSelectedVehicle(null)} 
            formatCurrency={formatCurrency} 
            similarVehicles={getSimilarVehicles(selectedVehicle)}
            onSelectVehicle={setSelectedVehicle}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
