import { MapPinOff } from 'lucide-react'
import { Link } from 'react-router-dom'

import { usePageTitle } from '@/app/shell/page-title'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/states'

export default function NotFoundPage() {
  usePageTitle('Страница не найдена')
  return (
    <EmptyState
      icon={MapPinOff}
      title="Такой страницы нет"
      description="Возможно, ссылка устарела. Начните с обзора рынка."
      action={
        <Button asChild variant="secondary">
          <Link to="/">На обзор</Link>
        </Button>
      }
    />
  )
}
