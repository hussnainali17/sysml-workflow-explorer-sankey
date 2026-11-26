// Thin API client. In dev the Vite proxy forwards /api to FastAPI; set VITE_API_BASE for a remote API.
const BASE = import.meta.env?.VITE_API_BASE || ''

export class ApiError extends Error {
  constructor(status, code, message, diagnostics) {
    super(message)
    this.status = status
    this.code = code
    this.diagnostics = diagnostics || []
  }
}

async function parseError(status, text) {
  let detail
  try { detail = JSON.parse(text).detail } catch { /* not JSON */ }
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    return new ApiError(status, detail.code || 'http_error', detail.message || `Request failed (${status})`, detail.diagnostics)
  }
  if (Array.isArray(detail)) {
    return new ApiError(status, 'validation_error', detail.map((d) => `${(d.loc || []).join('.')}: ${d.msg}`).join('; '))
  }
  return new ApiError(status, 'http_error', status === 0 ? 'Cannot reach the server.' : `Request failed (${status}).`)
}

async function request(path, opts) {
  let res
  try {
    res = await fetch(BASE + path, opts)
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Is the backend running?')
  }
  if (!res.ok) throw await parseError(res.status, await res.text())
  return res.status === 204 ? null : res.json()
}

export const api = {
  health: () => request('/api/health'),
  listModels: () => request('/api/models'),
  getModel: (id) => request(`/api/models/${id}`),
  deleteModel: (id) => request(`/api/models/${id}`, { method: 'DELETE' }),
  getSource: async (id) => {
    const res = await fetch(`${BASE}/api/models/${id}/source`)
    if (!res.ok) throw await parseError(res.status, await res.text())
    return res.text()
  },
  getLayout: (id) => request(`/api/models/${id}/layout`),
  saveLayout: (id, layout) =>
    request(`/api/models/${id}/layout`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(layout) }),
  deleteLayout: (id) => request(`/api/models/${id}/layout`, { method: 'DELETE' }),

  /** Upload with real progress. onPhase('uploading'|'parsing'), onProgress(0..1). */
  uploadModel(file, { onPhase, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', BASE + '/api/models')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
      xhr.upload.onloadstart = () => onPhase?.('uploading')
      xhr.upload.onload = () => onPhase?.('parsing')
      xhr.onerror = () => reject(new ApiError(0, 'network_error', 'Cannot reach the server. Is the backend running?'))
      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)) } catch { reject(new ApiError(500, 'bad_response', 'Server returned invalid JSON.')) }
        } else reject(await parseError(xhr.status, xhr.responseText))
      }
      const fd = new FormData()
      fd.append('file', file, file.name)
      xhr.send(fd)
    })
  },
}
