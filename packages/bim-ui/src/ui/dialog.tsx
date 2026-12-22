"use client";

import * as React from "react";
import { Dialog as Primitive } from "radix-ui";
import X from "lucide-react/icons/x";
import { MutinyContext } from "../mutiny-context";
import { Button } from "./button";
import { cn } from "./cn";

const Dialog = Primitive.Root;

type ContentProps = React.ComponentProps<typeof Primitive.Content> & {
  /** An override for hosts whose fullscreen window needs its own portal. */
  readonly container?: HTMLElement | undefined;
};

function DialogContent({ children, className, container, ...props }: ContentProps) {
  const themedRoot = React.useContext(MutinyContext)?.portalContainer;
  return (
    <Primitive.Portal container={container ?? themedRoot ?? undefined}>
      <Primitive.Overlay data-slot="dialog-backdrop" className="fixed inset-0 z-[80] bg-(--mutiny-surface)/80" />
      <Primitive.Content
        data-slot="dialog-content"
        className={cn("fixed left-1/2 top-1/2 z-[80] grid w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-panel) p-6 font-(family-name:--mutiny-font-body) text-(--mutiny-text)", className)}
        {...props}
      >
        {children}
        <Primitive.Close asChild>
          <Button type="button" aria-label="Close dialog" variant="ghost" size="icon-sm" className="absolute right-3 top-3">
            <X aria-hidden="true" />
          </Button>
        </Primitive.Close>
      </Primitive.Content>
    </Primitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-1.5 pr-8", className)} {...props} />;
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />;
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title data-slot="dialog-title" className={cn("text-lg font-semibold leading-tight", className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description data-slot="dialog-description" className={cn("text-sm text-(--mutiny-muted)", className)} {...props} />;
}

export { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle };
