import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Separator } from "@permitzip/bim-ui";
import type { ConsequenceFamily, ConsequenceLinesBlock } from "@permitzip/bim-script";

/** The flag a family raises on the card; families with none show their heading only. */
const FLAGS: Partial<Record<ConsequenceFamily, { readonly words: string; readonly variant: "destructive" | "default" }>> = {
  delete: { words: "Deletes", variant: "destructive" },
  export: { words: "Exports files", variant: "default" },
  signoff: { words: "Sign-off", variant: "default" },
};

/**
 * What applying a staged result really does, as MutinyBIM read it from the
 * staged steps and the model diff: deletes, exports, bulk and sign-off
 * changes flagged first, then each family with its before → after sample.
 */
export function ConsequencesCard({ block }: { readonly block: ConsequenceLinesBlock }) {
  const flags = block.groups.flatMap((g) => {
    const flag = FLAGS[g.family];
    return flag ? [{ key: g.family, ...flag }] : [];
  });
  return (
    <Card data-testid="approval-consequences" aria-label="What applying it does">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <span>What it does</span>
          {block.bulk ? <Badge variant="destructive">Bulk change</Badge> : null}
          {flags.map((f) => (
            <Badge key={f.key} variant={f.variant}>
              {f.words}
            </Badge>
          ))}
        </CardTitle>
        <CardDescription>Read from the staged steps and the model, not from the assistant's description.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {block.bulk ? <Alert variant="destructive" role="status">{block.bulk}</Alert> : null}
        {block.groups.map((g, i) => (
          <section key={`${g.family}-${i}`} className="flex flex-col gap-1" data-family={g.family}>
            {i > 0 ? <Separator className="mb-2" /> : null}
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <Badge variant={g.family === "delete" ? "destructive" : FLAGS[g.family] ? "default" : "outline"}>{g.family}</Badge>
              <span className="min-w-0 break-words">{g.heading}</span>
            </div>
            {g.items.length > 0 ? (
              <ul className="flex list-disc flex-col gap-0.5 pl-5 text-xs/relaxed break-words text-(--mutiny-muted)">
                {g.items.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        {block.notes.map((note, i) => (
          <p key={i} className="text-sm text-(--mutiny-muted)">
            {note}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}
