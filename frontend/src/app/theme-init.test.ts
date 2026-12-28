/**
 * The pre-paint theme bootstrap (src/theme-init.js, injected into index.html by the theme-init
 * plugin in vite.config.ts). It is plain ES5 in its own file because it must run before the first
 * paint and the production CSP forbids inline scripts, so nothing else imports it -- this test is
 * what keeps it honest, and what fails if the file is moved or dropped from the build.
 */
import themeInitSource from '@/theme-init.js?raw'
import { beforeEach, describe, expect, it } from 'vitest'

const STORAGE_KEY = 'storagemon-theme'

function runBootstrap() {
  new Function(themeInitSource)()
}

function themeColor() {
  return document.querySelector('meta[name="theme-color"]')?.getAttribute('content')
}

beforeEach(() => {
  localStorage.clear()
  document.head.innerHTML = '<meta name="theme-color" content="#15191d" />'
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.style.colorScheme = ''
})

describe('theme bootstrap', () => {
  it.each([
    ['light', '#f4f6f8'],
    ['dark', '#15191d'],
  ])('applies the stored %s theme to <html>', (theme, color) => {
    localStorage.setItem(STORAGE_KEY, theme)
    runBootstrap()
    expect(document.documentElement.dataset.theme).toBe(theme)
    expect(document.documentElement.style.colorScheme).toBe(theme)
    expect(themeColor()).toBe(color)
  })

  it.each([[''], ['system'], ['nonsense']])('falls back to the OS preference for %o', (stored) => {
    if (stored) localStorage.setItem(STORAGE_KEY, stored)
    runBootstrap()
    // the jsdom matchMedia stub reports no match, i.e. no light preference
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('survives blocked storage', () => {
    const storage = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('storage blocked')
      },
    })
    try {
      expect(runBootstrap).not.toThrow()
      expect(document.documentElement.dataset.theme).toBe('dark')
    } finally {
      if (storage) Object.defineProperty(window, 'localStorage', storage)
    }
  })
})
