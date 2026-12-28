/**
 * Drawer / Sheet — implemented in ./dialog.tsx (same Radix primitive as Dialog); re-exported here so
 * it can be imported by its own name:
 *   import { Sheet, SheetContent } from '@/components/ui/sheet'
 * `Drawer*` aliases are provided for readability.
 */
export {
  Sheet,
  Sheet as Drawer,
  SheetClose,
  SheetClose as DrawerClose,
  SheetContent,
  SheetContent as DrawerContent,
  SheetTrigger,
  SheetTrigger as DrawerTrigger,
  type SheetContentProps,
  type SheetContentProps as DrawerContentProps,
} from './dialog'
