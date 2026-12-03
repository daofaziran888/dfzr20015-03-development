import { createCanalSeed } from './canal-seed'
import type { CanalState } from '@/domain/canal'

const STORAGE_KEY = 'field-patrol:canal-survey:v1'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): CanalState {
  const fallback = createCanalSeed()
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as CanalState
    if (parsed.version !== 1 || !Array.isArray(parsed.samples) || !Array.isArray(parsed.surveys)) {
      throw new Error('canal state version mismatch')
    }
    return parsed
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: CanalState | null = null

export function loadCanalState(): CanalState {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function saveCanalState(state: CanalState): void {
  cache = state
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }
}

export function resetCanalState(): CanalState {
  const state = createCanalSeed()
  saveCanalState(state)
  return clone(state)
}

export function canalStorageKey(): string {
  return STORAGE_KEY
}
