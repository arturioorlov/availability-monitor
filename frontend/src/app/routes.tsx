/**
 * Route table. Every page is a lazy chunk with a DEFAULT export, so page agents only replace the
 * page file (e.g. src/pages/prices/PricesPage.tsx) and never touch this file.
 */
import { lazy } from 'react'
import { Route, Routes } from 'react-router-dom'

import { RequireAuth } from './auth/RequireAuth'
import { AppShell } from './shell/AppShell'

const LoginPage = lazy(() => import('@/pages/login/LoginPage'))
const OverviewPage = lazy(() => import('@/pages/overview/OverviewPage'))
const FacilitiesPage = lazy(() => import('@/pages/facilities/FacilitiesPage'))
const FacilityDetailPage = lazy(() => import('@/pages/facilities/FacilityDetailPage'))
const EventsPage = lazy(() => import('@/pages/events/EventsPage'))
const PricesPage = lazy(() => import('@/pages/prices/PricesPage'))
const CollectionPage = lazy(() => import('@/pages/collection/CollectionPage'))
const ManualPage = lazy(() => import('@/pages/manual/ManualPage'))
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'))

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<OverviewPage />} />
          <Route path="facilities" element={<FacilitiesPage />} />
          <Route path="facilities/:key" element={<FacilityDetailPage />} />
          <Route path="events" element={<EventsPage />} />
          <Route path="prices" element={<PricesPage />} />
          <Route path="collection" element={<CollectionPage />} />
          <Route path="manual" element={<ManualPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  )
}
