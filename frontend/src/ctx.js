import { createContext, useContext } from 'react'

/** App-level actions shared with deep components (source viewer, cross-view navigation). */
export const AppCtx = createContext({
  openSource: (_src) => {},
  showInDiagram: (_target) => {},
  showInSankey: (_target) => {},
  showInData: (_target) => {},
  drill: (_elementId) => {},
})
export const useApp = () => useContext(AppCtx)
