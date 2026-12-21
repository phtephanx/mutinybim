/** Run locally with `npm run example -- site-aerial-drape`. */
import { building, defineScript, documents, rendering, units } from "@permitzip/bim-script";

const { ft, m } = units;

// A 160 × 120 px crop of USDA NAIP (August 2018), public domain, taken from the
// orthoimage layer of the USGS US Topo "Richmond, VA" quad. North-up, WGS84 box below.
// Real projects: crop your own NAIP/county ortho (or host it at an https URL with CORS);
// a data URI is stored in the model, so keep it under 200 000 characters.
const NAIP_RICHMOND =
  "data:image/jpeg;base64," +
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAwICQsJCAwLCgsODQwOEh4UEhEREiUbHBYeLCcuLisnKyoxN0Y7MTRCNCorPVM+QkhKTk9OLztWXFVMW0ZNTkv/" +
  "2wBDAQ0ODhIQEiQUFCRLMisyS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0v/wAARCAB4AKADASIAAhEBAxEB/8QA" +
  "GwAAAgMBAQEAAAAAAAAAAAAABAUCAwYAAQf/xAA6EAACAQIEBQIDBgUEAgMAAAABAgMEEQAFEiETMUFRYQYiFDJxI0KBkbHBM1Kh0fAVYnLxQ+EkU6L/xAAX" +
  "AQEBAQEAAAAAAAAAAAAAAAABAgAD/8QAHhEBAQEAAwADAQEAAAAAAAAAAAERAiExEkFRYQP/2gAMAwEAAhEDEQA/AHGW5bDQ0kUNORPJOpC9VkJ5sR2H6DBk" +
  "lJHSimp4JZHZTZlYEX7vf+UdvIGFtBBLluYyQxTqtQmxjO4ZPrh9lOZUtfxlikJnDEMGWxsO3gYN31voHHMjkmGRC9gAeh8eMC1MFFmUbqrkiGS4VL/P1bz2" +
  "xT6wrIEgEKaWUNZiBuzdcKPTS1dOslTG6hGGpYGNtY736fXDmhqEjkWAEuyqguQ3Mi22+KaergrUYxPrQbG4t+Nu2E+YZw+azx0UUEkT6vtAx5jE/wDT5o4A" +
  "8YAVDZVU+6w6+d8M49HU5suejq/jKRnIDAlAd7dbd/pgP1lVVReIAWpre0qdie584b5bUtVtw3SzKASw64Mqo1kpnQxJItrLG42JGJ8rMZkeUGdllqFYK1+H" +
  "bY3H3vw23xrMvzGalHBrpeLDe0dV9eQbsfOJw1UVSqJNEiVIG8R3K/TuMFRDWpV0VUtuLbEYnlz3pUiKU0mXqpoEQ06hnaBB7pGPKxJx2aQQJprpSsTRodZA" +
  "uSO1/GL4Mvlo01xPpU7vTsbqv/E8x+mM9Xio9QZ18AmpKWA3mYfr/b88VJoC1SDNJlrKe5DDToIty22PI48yas+DqZIp1KFjpC3Nhv27k9ca5RRm+XIi6YYx" +
  "dANkB5b9CeffCbO8qhhjaaV7RqNn21Dwe+C8dT96NinVk4gOtAPlXc/TFFPVjNGdWXSqC0sbj26f2PjC7K5FWiRqUGdXa22zKfp1GA6nMq+laVLSJNOAAqgb" +
  "WNvxO5/PESfRvLXmapHJmfwOVgprFpdO6gef1OHVLRQwUqU8a20D5up7k/2wLk9BHRwI0xZ5JXBmIO53+W/bzguvroaBSZCftDdEAuTg5XfFySBpI5qB45ae" +
  "7RFiZo1W9zbmO2GFHS0cySziH2VK+8nscC1MxqMvM0atcAGNV2bpti1J2jyw/KZeHq0uwU3/AGw8Lb1RynZLQUgrKpp52Jjiu7SaipHO++CKXK6mGigroPZG" +
  "WubtpZVvsb9drb4hRgxTRUdYHWF31SRhQOJc7Bu2/bng7Ps3aaaSlppVjSMcMJ1c9/oMdeXaLAma5Caqshk4o4diDG21yBew+uJ0kMGqWOoLrIbAW2028ftj" +
  "ylp6w0e1QwIUrHG/Ij9vGOpo2qW+HqInRkuRIxuV7A+ME5zxqnUUcXEimvHdCbspvpPjqMMIH+Iy28sTs3yxuObHlc9vriunoOI9nVgALSsxG47bdcFT5hBA" +
  "rKSAyLpRB16BR5xdrBqaganl1rKeEU5qN9X7jtg2Qo67A6rdTzwsymDNJ6SWoZ1aNnukLG2ruVPTsOmC0k1XV0aN15qwsRibOzAtbBFXI0erTNFsHHzRnBOW" +
  "5j8LWwQZgTqcWSVfkci3zdjiaxxmUSOgLWtqHMDFhhCHUV1FT7duvfE4wH1Lns9NXRxQxXjC3Jb73T8hhbktaKOukmkdJpHj1O1z9bA8sF5gKXMWELyOtTEx" +
  "XlbV435jCHNMvqoy0UKeyQ3cqdgB47Yvj+BrY5aPPJYpqOpZDBLxHVfaXIFhfuMH5hLTx05WrMehtvtOWF3pv05HT0ivLqSUi6srm4uBvhRnrTSLqlqBLSwy" +
  "lTIRp4h8eRy2wX+NqdPVxZPNJDUIsau14XTc2PL/ALxCuruM9HXRKJhESjK6gFD3/scC5JRvLKmYVERfktJAf/Iw6/QY0OYZLJKRVU8gjq/vfyOf86nBnTQI" +
  "uYQtSNVhwqxixJ5jwR3wineStMlVUsNyAsXVV6DDNqammjlppacQVZs2htrHuvjA2VUcsMjRywBmJ1EuLlSOoPjHPPiq8tcKlo1hqJSyGFAqafv78rd8WUNN" +
  "FmlRXzRvZS2hQxuGNr3P/rCmvEctdIkFuChNt+vXDr0yyI8yaiA0Yb/9EWH9PzxV6mDduUqzvN5ayuimiDCVGtG68zbYWwdKxhtHnVOYpHXVxh94/hyOBqX0" +
  "vmkKNVRleLBIQiX3IH3gcbKCnbMcr0ZhAk723BGkE9/GOv0N7LqacNSRvodAUBUMt2A6fjhRNJLXZjejdl+HGuVrfJb7g73w4lpKylopY6eQG6lYmc+5fr38" +
  "HEsrp48upEj1ABiS7cy5PM45yfFe6upLmbdQrcO9k5MO9u98D0np1Z62WaqnLjX9nGD93z5xCrV4K+n0yvpCs5BYhAB/n9MSEM3+ocRXK0+kOrB9l8g9MbU1" +
  "ptEcUSqAAosoAGBayFaiNfdpkB9uKqHMYaoxIJtctmAIWwJHM4JmdUillqVCRx+5iTyA64WJqmWOjgeWpfgqDbfmT474RT+qoOKuiKdogpR4yQNQPX64XOtV" +
  "6gzR46USMt2cB2voXucanLfTlHRxqTSGeY83mAP9OQxfxgtZ6nzKCuJjlJTf7KUm7L2Dd/rg1ZamiqjOhAm0aQzbpIOzDGkTKadHedoIuIV0AIoAVTz/AB84" +
  "GqcsRITHGqnV/CRja46i/jpieU+4MWrmBzXLZY6Y8B19sqtsVHUqeoxlYITnNcTIpjoaNftAL2sP3ONNTwpSoIYWIAOp35/hhXTVsuWTGlrKdWSWXUHU6Re/" +
  "XuMaXCdZXSkn4mVOGzKFSP8A+qPov174YTMQulANZG1+nnHgcoN/cOYt1xVNMlPE887BVUamJ6DG0l2fT0dNQhq5dRb2KF2a/WxxGjmhqqeKWmlVo0HuY7m1" +
  "tyRjFZ5mb5nmLSarxLtGo5Af3x2V1T0lUhjV5DKdBjRra77WHnfFfHrQY5rRE1wNDE0iTgyAqLqd97Yn6eiljr1Mur3K6gNewOx/bD3JaeaKmYFQhDtpTqo7" +
  "HzhdVpNmM8NZRsWMd0KH2lDfHOw+dqlzLMMlqxx1LrKwJPNHA227HGuyXNqbMorRkLOu7Rk3I8g9RhNm+mokaiSxJALk/dHYefPbAceXVWWTFaKS6AWLaLMh" +
  "PUYaPGtqqRJGWXWyNGLm1rN4Ixi6uufN66KjpqZFC+6UuCwU9Tcctvzwxz3NKuLJ44nkBqJAYyEHz3HXsRiGXUhySgKyMqzuwM0ltR+g77/3xpDXtJC2s09S" +
  "C+pAXLOdyDtp8Wt++GixoIymm6NzU7j/AKxRIVFKryqxZWve24PIEdsSfjLAFjZeNYDX08nB40LqjhZcJJYpVFPq0SL1BtyB83wfTZlFmVHoimVgy7g81264" +
  "yPqarRisKggIS1lPsO+zAdz1wwyL07Kcv+Nknkp6hl4kbLyQefripx6Bp6Zpo6eKeCnNwBdp7fxd7C3a1jth4k3sZVspVAQ3nGcp62eGVYay9PUkHhENaJyR" +
  "07HwcMQ87lkNa402B+yAsSL8z9Djb+sYmcCJjK6qQPc3IHAb1a1yR2H2IY24gKsWHJh/W2AcwmpKNAaqSaR3OlXJuVPPl0/LEMqiqK2pnrWYJFI2lBqvsu2q" +
  "2D1hcUjszBlujH2razW74Ehnneqmp6qnusRuklul8M1njkkeJiOLEQGA5i42xYy3627EYxJi9dlzvJTuamlLF2jJuw/4n9sdnEj5lR390NOBrIY7yi3Lxhk2" +
  "nU0VwHVdRAB3Xlf64oqKWGuiAnF1U6kUbEW7YzMVW0HCLTUoZqfYsSD9nf7p/wA5YaZHlk0U0cwULPKtwT/4UPX/AJH+g3xpoY0CcNo1ZZG3cLszW+8OhP5Y" +
  "vMUVSwMyFWVrX5ardD4xU5foxMAmJhKtjfSDfdh3OFSvBSVcpSFnidS7vHYgMvT/ANYh6mzYUicGOS08qm1h8q98IPT/AMdLNJDQoZFdSWjLWB279DifjvZP" +
  "8vkMU0/xc+mqBu6zbWQDa3474hn+cxUdMvBlBnfdNDXsO/0xn/UObyVzmOpWP2C8fDNxe3O/PC3LgZ66BapWaJRqAIuNPPlzI+mL+GDWky3L8yqMqM0/2ySk" +
  "twXHvI56ge9+hxTQ5pVUtOyzF5Y4msbrupJ2HcfTGzjZXjRkK/KLW5YBzDKoa0uynhT2trAuG/5DqMRe2sQiLVdFTyRVCXd+S7lB1v326eRjOeq62ooasUkc" +
  "q/DMAToO58Ht9MTaOTKq5IGY0ryj3SE3jf6Hp3xRSemXq844dROJYEXiyEN7iCdh+PfDP6xnT02XZjSUdTKrSiMBRba3/L8cHA0lC4hadl1s0iI8llJt25Ab" +
  "YYz5bC8sQgUQ8FLXVbgi1gLdQMKMs9PTLXzVmaMkzhrRKN0t3t+2MUApqKICsp4yZG+UH2876ieYsO2PaShqYaoRPMZ6RW1lmPuU8wD3GGBoHpg0tPIQhuWj" +
  "bko7i+A6wvXQBYpjGlRZEBGknvfxzwX3GCZ3BPWPSx00SmBmKllGqxv3/PEs9zeLLstWky6SJpXGkmNr6B1t/XBdJQ1OUQ6ZSaiFm3CXJTzbr5wJUen6SurU" +
  "n4jCBjcrFbfvY9MMAT0nktVVs2YNK8CfLG3PWepI6gf1xpH48I+HqI7SN7VaPdWv1H9umGZgY0iR0brAsdggUArYdDgOuzKO5iM0ahL6zqA0nGt0l2W0dRpW" +
  "Krm4whO7g/Nblv8A5zwzkgVhce09CMVTS/B0ReCMShRqAB+a/M3xKlrIqyISQNfupFiv1GDTihS0b6lNjz8HFbytRrNLqkmitqKc3T6dx4wYYvcTckXvY98C" +
  "zTRRycIOOKOQY2IB643reMPmcVRUZqTI3FklIKaex5C2Po3pzKI8poRHs07fxWHft+GFzJTrUx1QiUTx3Cz6b226jr+uHdHWRyaYzpjla50g3DdyD1/XDb1g" +
  "j5jmOUmLNZY9UTRr71Gqwe/T++GXCESwzIeIy2DuByPO3j9MBVVNUZXVrJmEQaRmsGI1avIPK+Gjyx10QaBvtGYLJpFgx8gcjh0S9iq3NpKPNUijVijsXcsd" +
  "iGH7YctmEMawtK1lf74+VTbkThP6iEKZUomKrMAqk2vY2Fx+WMQa+USkoxMZXSVY7EdrfpiOPZvp5mdbL6jzqOnpjanRrKeYtexY40r5TJlcsUok4sEIIikJ" +
  "0lL/AHW7j/rA3oihpoaM1aukkt91PzK3nt4/E4Z5lJFxoo6gLIJVJSDnqflv2AHXF38ZXlueRyyKr6SkjaY5ADYn+U9j+uGEwaaZUhUcUKzayNlv+pOEoy4U" +
  "UApqFQ1WSJGvuqD9uw64NgasQzmSRUDi0ZYbo1rfiOuJlYt9QZ/JRSR0cCK1USOIo3t/t+px0cJd1iqw8FSEtoXlb/Yf1wHQ5NVUkz5jVIXkEhUWNyBbdx57" +
  "fnjRlafMqMXbUOjjZkP7YoLcvgWjoo1YuNKi+pr7+MKoTLNmzzUIL0kh0SKFsusdQf1PfF6NVUSmOsZaqnY2VwunSP8Ad588seVmZ0mV0HApCvGZLRIo2UHq" +
  "cFv63kGiUw69D+75SAbm/wBMYSvop6erZaiIsxYm52DeRiuWV1fiOze7kQ1i5OGuTVzzSGlrHWSFbBSxuym1+eI0bqeT5u9KkMbkPSsGUoR7ktzP0xpdENRF" +
  "HJC11QWjlitqQdvI/wBpwugyvReNXjk9xK3XcA/TC+pnqfTsiFQZUlY6v5T4PbGmq8HZVlVfRVNVJUVqmmchlcH+ISee/wAvnGf9U1wr8yWKCx4HsMg31G+5" +
  "+mHlbmFJm1G0CFoqplLLETYtbp5GM5HQGBWlWQlyTxEtbSt+oxfGzRacZRU6Jmo5JYygX7Nr/MbbjfDWnmjmj1QvxIgSbKeR7/XzhE0CT0tqbSAi3a/MX7+T" +
  "iuhlnoKqFC90f3OtuhOxv3w2DWqz6aGLJ6l6pAU0fKbHc8recfP6KfiRVIemYwkEKyGxU9BfqMNfWFVU1uY09MI2WnAugYWu3Un6YKjgWOGKiV1jiiAeecKO" +
  "pHLycPWF5JlLZnlEIWVg8aXGsfMegvhb6WyA11Xx50/+LC3U/Ow6ecNM+zqGji+DoANSEXI3AH8tu+KvTXqeKlCU9UgESghWtulzy8j+uCdRq1WYZZBUFZIy" +
  "YJ1Htki2I8eR4OKaYlZPtFSSZV0o42B+vbFsmZUr0pqjIPh7kDYjV02wspa34/WsalLGyMu+3+dMT6R9ZWU+R0zSVLDiO1/Mjf2/TCPLaysznNJaiF+DTxAL" +
  "Y+5WseVu5wnqMtr8zzlaOpmaQwLZpCbhUve/9caaky9ctjDZfDI0Ti8kMmz7dQe/j9MVZ0yUeYVdDXfD1qho5XOiRBsB0BwwW7WIZeGLG/PV+HSxwC9ZFpjA" +
  "heeKZrMwG6t2I5g48p6KegqgYZi1EQbITvGfGIY3kYAAEg6gduhxiszzSWevdacaYYiQqlOZHM+MaDOKk0sBSFkSVyACeWM5DUZYBxA7yyyuQ0abaQeZ3xq1" +
  "UUjU1RM4qxw4muA2ok3v/TnguryxaakWahkWdwSHGnpbpvhDOy1E5CIUiGyqTzwyoXmQJEtzGGuw3OkftgvSda/LHFdlsTVKGM3BJUkbr1BxKskhzCKVadop" +
  "pE5LcGxwtoawniTVDmCKGA3ANwo5fjvhLRD4ZJa2nmmiRT7WeOyv2B8HzjTuHV1RSB4HqQCs6+1FIszb7/TBWXZg9S5EkKwME/jNY78t7jF1Gv8Aq8F6giOu" +
  "RbK9vmXny6jCbOf9S4fwdQqRwpcoEG7gdb9RjSNOuxbOYX4ljMGfcofbIQeZ888d6ozdphHSxRiMlAZCBvv93CqjQ00vGRj9n7ri9xjURJR18EVRInH4ac5F" +
  "sw7kjr+2LnITs3raOKup2jfa/JhzGM/m4+Dano6GVviHN3QAG5/mP4DHY7Ey9LsZTMIKiOZ0lB4i7kk8/OK8vop66oVIdmv8x6HHY7HSXeOim4E7vDR5hJIu" +
  "lyF3sBfD+qilosvdaaLVLYRLw1JIDG1+9zjsdiRPsVSUcPp7LA1QS9dUEMwvc7dPoP1xGrz+lkiLxVaRVEa2Mci7m/8AnTHY7FZ1rfeJwOtcFqaaVUnYD3Kp" +
  "CSDswO/7jFdRV8c1NJLG0ZRdQCe4nbv+mOx2OZY2oq5aqpeV5GCtvoZtz4/bFCIEa+qxBuLdMdjsVahfp0QGc2ZQQvPe/wBMGZTUTEyoz6Y2Fwo747HYi+Hw" +
  "1eBZcpYSsVjknAcjnpXfF8LxZqjU9M6PGwKzyqDsh6b9bAADpue2Ox2H/NoYVdFTUdFrDcGIaQqgn277aevO22Ftfm6QQxJURLUSSFgkiDYDqfB3x2Oxr6VK" +
  "UdNEtLVETyRDYuoHPyMAM8CSxz01S8YQ6ljd9+d9xjsdiYH/2Q==";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    // Where the model sits on the earth: model (0, 0) is this point.
    building.setSiteLocation(ctx, { location: { latitudeDeg: 37.5407, longitudeDeg: -77.436, elevation: m(50), label: "Richmond, VA" } });
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });

    // Existing ground from a small DEM (row 0 = north): the aerial drapes on it in 3D.
    const box = { south: 37.53877, west: -77.43902, north: 37.54282, east: -77.43223 };
    rendering.importSiteDemGrid(ctx, {
      cols: 3, rows: 3, boundsWgs84: box,
      elevationsM: [52.4, 51.8, 51.2, 50.6, 50.0, 49.6, 49.4, 49.0, 48.6],
    });

    // Neighbouring buildings as plain context massing.
    rendering.setSiteContext(ctx, {
      surroundingMassing: [
        { id: "ctx-north-block", label: "North block", height: ft(48),
          footprint: [{ x: ft(-120), y: ft(160) }, { x: ft(60), y: ft(160) }, { x: ft(60), y: ft(260) }, { x: ft(-120), y: ft(260) }] },
        { id: "ctx-east-tower", label: "East tower", height: ft(140),
          footprint: [{ x: ft(260), y: ft(-40) }, { x: ft(360), y: ft(-40) }, { x: ft(360), y: ft(80) }, { x: ft(260), y: ft(80) }] },
      ],
    });

    // Anchor the aerial by its lat/lon box, with its credit. It turns with true north on its own.
    const drape = rendering.setSiteImageryGeoBounds(ctx, {
      uri: NAIP_RICHMOND,
      boundsWgs84: box,
      opacity: 1,
      attribution: "USDA NAIP Aug 2018 via USGS US Topo, public domain",
      provider: "usgs.naip",
      capturedOn: "2018-08",
      license: "public-domain",
    });
    ctx.report("Aerial on the site (model mm)", drape.boundsMm);

    // A site plan with the aerial as a halftone underlay, on a sheet that prints it with the credit.
    const plan = documents.planView(ctx, { level, name: "Site Context - Aerial", scale: 1200, discipline: "civil",
      crop: { from: { x: ft(-650), y: ft(-500) }, to: { x: ft(850), y: ft(600) } } });
    documents.setView(ctx, plan, { siteImagery: { opacityPct: 70, halftone: true } });
    const sheet = documents.sheet(ctx, { number: "C-001", name: "Site Context - Aerial", discipline: "civil", group: "Civil" });
    documents.place(ctx, sheet, plan, { x: units.mm(400), y: units.mm(300) });
    ctx.report("Plan settings", documents.viewSettings(ctx, plan).siteImagery);

    ctx.note({ publicNote: "Draped a public-domain NAIP aerial on the site terrain, and printed it as a halftone underlay with its credit on sheet C-001." });
    ctx.label("Drape a georeferenced aerial on the site and print it under the site plan");
  },
});
