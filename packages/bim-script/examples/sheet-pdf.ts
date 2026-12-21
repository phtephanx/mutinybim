// Synthetic 300 by 150 point vector detail.
import { defineScript, documents, units } from "@permitzip/bim-script";

const uri = "data:application/pdf;base64,JVBERi0xLjcKJYGBgYEKCjUgMCBvYmoKPDwKL0ZpbHRlciAvRmxhdGVEZWNvZGUKL0xlbmd0aCAxNzUKPj4Kc3RyZWFtCnicZU7LCsJADLznK3IWxGw2a7cgHlpfBy/q3sSD1PqiPVREf99s0SpIYGY2yeykgSwAYazbCQaLsnqU90ux7yeUevGU+BSNx3AEFgxLMO2qQfZoSPs1jJwVIxNHkotj0ppFFBHnRCep5EyWrBljuELowTTACppvKOMTtjvVh+53SyiMRd01Iv4/I0UUwkrv+xGRz5D9BK3n6tYgj/LOcjhktX+YfSsq2KjrBS4ROIIKZW5kc3RyZWFtCmVuZG9iagoKNiAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovVHlwZSAvT2JqU3RtCi9OIDQKL0ZpcnN0IDIwCi9MZW5ndGggMjMxCj4+CnN0cmVhbQp4nFWP0WoCMRBF3/MV8wNlEt1lVxBBpbVQiqKFFqQPcXdYUiQRM1v0782kW0Tykrn3znCuAQ0jKAoYQ1VDAaOygulU4cf1RIAb21FU+ObaCPsU0bCFb4XL0HsGo2Yzdc8uLdtj6NTfEhgJPybEEPtMsp193FIM/blJC5J7CcmRzysdf4ldY58qPamLWlf1JNENJ/FrffihJkdlfL7waseWaRBEe6fW2UW4JG6d3lhrMKUW+rn3gaVPbuI50chUDu0ekAVI4a4/cB5FNAoXNlJGvXMmCN+E1vkO8NP5uY/uX5CLN/DZYtIKZW5kc3RyZWFtCmVuZG9iagoKNyAwIG9iago8PAovU2l6ZSA4Ci9Sb290IDIgMCBSCi9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9UeXBlIC9YUmVmCi9MZW5ndGggMzkKL1cgWyAxIDIgMiBdCi9JbmRleCBbIDAgOCBdCj4+CnN0cmVhbQp4nGNgYPj/n4mBjYEBRDCCCCYQwczIIMDAwMjIASSYQhkYAE7RApgKZW5kc3RyZWFtCmVuZG9iagoKc3RhcnR4cmVmCjU5NwolJUVPRg==";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "drawing_item"] },
  parameters: {},
  run(ctx) {
    const { mm } = units;
    const sheet = documents.sheet(ctx, { number: "G-PDF", name: "Sample detail" });
    const id = documents.placePdf(ctx, sheet, {
      uri, page: 1, aspect: 2, name: "Sample detail.pdf",
      crop: { left: 0, top: 0, right: 0, bottom: 0.2 },
      at: { x: mm(40), y: mm(40) }, width: mm(160),
    });
    ctx.report("PDF figure", id);
    ctx.note({ publicNote: "Demonstrate the sheet layout on a synthetic example." });
    ctx.label("Place a vector PDF page");
  },
});
