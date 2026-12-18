import type { ResonaApi } from '../shared/api'

declare global {
  interface Window {
    resona: ResonaApi
  }
}

export {}
