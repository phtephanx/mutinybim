"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"

import { cn } from "./cn"
import { usePortalContainer, useResolvedOverlayCollision } from "./overlay-boundary"

/** The trigger's id. A popover is announced as a dialog, so it takes its trigger's name unless it is given one. */
const TriggerId = React.createContext<{
  id: string
  setOverride: (id: string | undefined) => void
} | null>(null)

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  const fallback = React.useId()
  const [override, setOverride] = React.useState<string>()
  const trigger = React.useMemo(() => ({ id: override ?? fallback, setOverride }), [fallback, override])
  return (
    <TriggerId.Provider value={trigger}>
      <PopoverPrimitive.Root data-slot="popover" {...props} />
    </TriggerId.Provider>
  )
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  const trigger = React.useContext(TriggerId)
  // Radix gives a slotted button's own id precedence. Preserve it for form
  // labels and point the dialog at that same id, including for a date field.
  const child = props.children
  const childId = props.asChild && React.isValidElement<{ id?: string }>(child) ? child.props.id : undefined
  const explicit = childId ?? props.id
  const setOverride = trigger?.setOverride
  React.useLayoutEffect(() => {
    if (!explicit || !setOverride) return
    setOverride(explicit)
    return () => setOverride(undefined)
  }, [explicit, setOverride])
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} id={explicit ?? trigger?.id} />
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  collisionPadding,
  collisionBoundary,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  const overlay = useResolvedOverlayCollision(
    collisionBoundary,
    typeof collisionPadding === "number" ? collisionPadding : undefined,
  )
  const container = usePortalContainer()
  const triggerId = React.useContext(TriggerId)?.id
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        aria-labelledby={props["aria-label"] ? undefined : triggerId}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding ?? overlay.collisionPadding}
        collisionBoundary={overlay.collisionBoundary}
        className={cn(
          "z-[100] flex w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-2.5 rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
