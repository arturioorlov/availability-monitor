import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check } from 'lucide-react'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'

import { cn } from '@/lib/cn'

export const DropdownMenu = Menu.Root
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuGroup = Menu.Group
export const DropdownMenuRadioGroup = Menu.RadioGroup

export const DropdownMenuContent = forwardRef<ElementRef<typeof Menu.Content>, ComponentPropsWithoutRef<typeof Menu.Content>>(
  function DropdownMenuContent({ className, sideOffset = 6, align = 'end', ...props }, ref) {
    return (
      <Menu.Portal>
        <Menu.Content
          ref={ref}
          sideOffset={sideOffset}
          align={align}
          collisionPadding={8}
          className={cn(
            'z-50 min-w-44 rounded-xl bg-surface-2 p-1 text-sm text-fg shadow-popover outline-none',
            'origin-[var(--radix-dropdown-menu-content-transform-origin)] data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out',
            className,
          )}
          {...props}
        />
      </Menu.Portal>
    )
  },
)

const itemClass =
  'relative flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-3 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-3'

export const DropdownMenuItem = forwardRef<ElementRef<typeof Menu.Item>, ComponentPropsWithoutRef<typeof Menu.Item>>(
  function DropdownMenuItem({ className, ...props }, ref) {
    return <Menu.Item ref={ref} className={cn(itemClass, className)} {...props} />
  },
)

export const DropdownMenuRadioItem = forwardRef<ElementRef<typeof Menu.RadioItem>, ComponentPropsWithoutRef<typeof Menu.RadioItem>>(
  function DropdownMenuRadioItem({ className, children, ...props }, ref) {
    return (
      <Menu.RadioItem ref={ref} className={cn(itemClass, 'pl-8', className)} {...props}>
        <span className="absolute left-2.5 inline-flex">
          <Menu.ItemIndicator>
            <Check className="!text-accent" strokeWidth={2.5} aria-hidden />
          </Menu.ItemIndicator>
        </span>
        {children}
      </Menu.RadioItem>
    )
  },
)

export const DropdownMenuCheckboxItem = forwardRef<
  ElementRef<typeof Menu.CheckboxItem>,
  ComponentPropsWithoutRef<typeof Menu.CheckboxItem>
>(function DropdownMenuCheckboxItem({ className, children, ...props }, ref) {
  return (
    <Menu.CheckboxItem
      ref={ref}
      className={cn(itemClass, 'group/check pl-8 data-[state=checked]:bg-accent-soft', className)}
      {...props}
    >
      {/* The BOX is always rendered — only the tick lives inside ItemIndicator. Previously the whole
          affordance mounted on check, so an all-unchecked menu looked like four plain rows and gave
          no hint that it was multi-select. */}
      <span
        className={cn(
          'absolute left-2.5 grid size-4 place-items-center rounded-[4px] border border-line-strong bg-surface transition-colors',
          'group-data-[state=checked]/check:border-accent',
        )}
      >
        <Menu.ItemIndicator>
          <Check className="!size-3 !text-accent" strokeWidth={3} aria-hidden />
        </Menu.ItemIndicator>
      </span>
      {children}
    </Menu.CheckboxItem>
  )
})

export function DropdownMenuLabel({ className, ...props }: ComponentPropsWithoutRef<typeof Menu.Label>) {
  return <Menu.Label className={cn('px-2.5 pb-1 pt-2 text-xs font-medium text-fg-3', className)} {...props} />
}

export function DropdownMenuSeparator({ className, ...props }: ComponentPropsWithoutRef<typeof Menu.Separator>) {
  return <Menu.Separator className={cn('-mx-1 my-1 h-px bg-line', className)} {...props} />
}
