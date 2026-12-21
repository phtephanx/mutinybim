// SPDX-License-Identifier: Apache-2.0
import * as React from "react";
import { Input } from "./form";
import { cn } from "./cn";

/** Keep a native file input over the whole target for keyboard, picker and drop.
 * Its change event is identical on static server pages and in the editor. */
export function FileDropzone({ hint, className, ...input }: React.ComponentProps<"input"> & { hint: string }) {
  const [name, setName] = React.useState("");
  return (
    <div className={cn("relative flex min-w-0 flex-1 flex-col items-center gap-1 rounded-(--mutiny-radius) border border-dashed border-(--mutiny-control-border) bg-(--mutiny-field) px-4 py-5 text-center text-sm focus-within:outline-2 focus-within:outline-(--mutiny-selection) hover:border-(--mutiny-selection)", className)}>
      <span className="max-w-full truncate font-semibold">{name || "Drop a file or choose one"}</span>
      <span className="text-xs text-(--mutiny-muted)">{hint}</span>
      <Input {...input} type="file" className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        onChange={e => { setName(e.currentTarget.files?.[0]?.name ?? ""); input.onChange?.(e); }} />
    </div>
  );
}
