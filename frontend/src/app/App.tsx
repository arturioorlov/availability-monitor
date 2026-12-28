import { QueryClientProvider } from '@tanstack/react-query'
import { Suspense, useState } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { FullscreenSplash } from '@/app/auth/RequireAuth'
import { Toaster } from '@/components/ui/toaster'
import { TooltipProvider } from '@/components/ui/tooltip'

import { AuthProvider } from './auth/AuthProvider'
import { ThemeProvider } from './providers/ThemeProvider'
import { createQueryClient } from './query-client'
import { AppRoutes } from './routes'

export function App() {
  const [queryClient] = useState(createQueryClient)
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <BrowserRouter>
            <AuthProvider>
              <Suspense fallback={<FullscreenSplash />}>
                <AppRoutes />
              </Suspense>
            </AuthProvider>
          </BrowserRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
