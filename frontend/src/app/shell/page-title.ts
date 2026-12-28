/**
 * Page title override for the shell header and document.title.
 *
 *   usePageTitle(facility.data?.name)   // header h1 + tab title "facilities_2 · Склад·монитор"
 *
 * Pass null/undefined while loading: the header keeps the route title from src/app/nav.ts.
 */
import { useEffect, useSyncExternalStore } from 'react'

import { APP_NAME } from '@/app/nav'

let current: { title: string; token: number } | null = null
let counter = 0
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePageTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return
    const token = ++counter
    current = { title, token }
    emit()
    return () => {
      if (current?.token === token) {
        current = null
        emit()
      }
    }
  }, [title])
}

/** Used by the shell header. */
export function usePageTitleOverride(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => current?.title ?? null,
    () => null,
  )
}

/** Keeps document.title in sync with the visible header title. */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME
  }, [title])
}
