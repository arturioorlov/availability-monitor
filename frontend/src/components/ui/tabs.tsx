import * as TabsPrimitive from '@radix-ui/react-tabs'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'

import { cn } from '@/lib/cn'

/**
 * Underline tabs for switching views inside a page/card.
 *   <Tabs defaultValue="table"><TabsList><TabsTrigger value="table">Таблица</TabsTrigger>…</TabsList>
 *   <TabsContent value="table">…</TabsContent></Tabs>
 * For compact 2–4 option toggles (chart ranges, grouping) prefer <SegmentedControl>.
 */
export const Tabs = TabsPrimitive.Root

export const TabsList = forwardRef<ElementRef<typeof TabsPrimitive.List>, ComponentPropsWithoutRef<typeof TabsPrimitive.List>>(
  function TabsList({ className, ...props }, ref) {
    return (
      <TabsPrimitive.List
        ref={ref}
        className={cn('scrollbar-none flex items-center gap-1 overflow-x-auto border-b border-line', className)}
        {...props}
      />
    )
  },
)

export const TabsTrigger = forwardRef<
  ElementRef<typeof TabsPrimitive.Trigger>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(function TabsTrigger({ className, ...props }, ref) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        'focus-ring relative -mb-px inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-t-md border-b-2 border-transparent px-3 text-sm font-medium text-fg-3 transition-colors',
        'hover:text-fg data-[state=active]:border-accent data-[state=active]:text-fg [&_svg]:size-4',
        className,
      )}
      {...props}
    />
  )
})

export const TabsContent = forwardRef<
  ElementRef<typeof TabsPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(function TabsContent({ className, ...props }, ref) {
  return (
    <TabsPrimitive.Content
      ref={ref}
      className={cn('focus-ring mt-4 rounded-md data-[state=active]:animate-fade-in', className)}
      {...props}
    />
  )
})
