const API_URL = '';

export const fetchPipelineInventory = async (params = {}) => {
  try {
    const query = new URLSearchParams(params).toString();
    const res = await fetch(`${API_URL}/api/client/inventory/pipeline?${query}`);
    if (!res.ok) {
      throw new Error(`Failed to fetch Pipeline inventory: ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    console.error("[Pipeline API] Error:", err);
    return { vehicles: [], pagination: {}, facets: {} };
  }
};
