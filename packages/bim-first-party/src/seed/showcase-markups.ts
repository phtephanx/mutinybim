import type { Command } from "@permitzip/bim-kernel";

export type ShowcaseMarkupCommand = Extract<Command, { type: "add_sheet_markup" }>;

/**
 * Seeded sheet review markups for the MutinyBIM showcase model (`createShowcaseDemoModel`).
 * Saved from live showcase rev 595 (19 strokes). Every stroke carries a written reviewer
 * `note`, so a person holding a printed check set and an agent reading the sheet both know
 * what each mark means. A hand-drawn mark is several strokes (the two strokes of an X, the
 * letters of "EF?"): they share one note, and the sheet prints it once beside the mark.
 */
export const SHOWCASE_SHEET_MARKUPS: readonly ShowcaseMarkupCommand[] = [
  {
    "type": "add_sheet_markup",
    "itemId": "markup-bccf2c3f-3c91-4cd0-9327-47b4ff4f6141",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 254.02,
        "y": 183.47
      },
      {
        "x": 252.72,
        "y": 187.78
      },
      {
        "x": 242.82,
        "y": 200.71
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:34:51.415Z",
      "note": "Balance the 16x8 return main at 940 CFM. Verify 310 CFM from Reception and 630 CFM from Level 2."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-de1100bc-68c8-48a2-8866-0f5902df08d5",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 255.11,
        "y": 201.8
      },
      {
        "x": 252.41,
        "y": 200.71
      },
      {
        "x": 242.6,
        "y": 191.53
      },
      {
        "x": 239.97,
        "y": 189.98
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:34:52.496Z",
      "note": "Balance the 16x8 return main at 940 CFM. Verify 310 CFM from Reception and 630 CFM from Level 2."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-90659882-37bb-4bde-83ee-c2285acf26b0",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 242.09,
        "y": 168.95
      },
      {
        "x": 223.97,
        "y": 169.46
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:34:54.670Z",
      "note": "This return grille has no mark. Give it the mark RG-2 so it can be tagged and scheduled."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-f1a4cf80-0739-4100-a74f-cc68dbd5a7d6",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 223.47,
        "y": 165.56
      },
      {
        "x": 223.81,
        "y": 177.48
      },
      {
        "x": 220.92,
        "y": 176.6
      },
      {
        "x": 212.94,
        "y": 176.18
      },
      {
        "x": 212.91,
        "y": 164.07
      },
      {
        "x": 223.95,
        "y": 166.36
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:34:57.165Z",
      "note": "This return grille has no mark. Give it the mark RG-2 so it can be tagged and scheduled."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-a25e7ca1-db20-4767-a9e9-0350d67a2981",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 214.11,
        "y": 165.22
      },
      {
        "x": 221.93,
        "y": 175.12
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:34:58.740Z",
      "note": "This return grille has no mark. Give it the mark RG-2 so it can be tagged and scheduled."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-ea3733c3-4bba-4282-b338-00040b0f6b82",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 58.8,
        "y": 224.58
      },
      {
        "x": 65.57,
        "y": 238.34
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:13.278Z",
      "note": "Retitle M-101 to LEVEL 1 MECHANICAL HVAC PLAN & SCHEDULES so it names the level like the other plan sheets."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-bfaa4764-b4ff-42ab-b876-b4d05a382e6a",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 58.94,
        "y": 225
      },
      {
        "x": 62.81,
        "y": 218.89
      },
      {
        "x": 68.02,
        "y": 214.12
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:14.553Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-19487d64-bbb9-4368-9f46-bddbf4a9df6f",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 62.25,
        "y": 230.19
      },
      {
        "x": 63.9,
        "y": 226.64
      },
      {
        "x": 67.11,
        "y": 223.32
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:15.828Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-bc503b1b-57e8-4ca1-acde-1649fc3d1bb4",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 63.77,
        "y": 237.93
      },
      {
        "x": 68.15,
        "y": 230.9
      },
      {
        "x": 74.39,
        "y": 226.11
      },
      {
        "x": 73.85,
        "y": 226.11
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:17.115Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-00166b3e-40bc-419a-84d3-5c695e64ae3b",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 70.88,
        "y": 208.65
      },
      {
        "x": 71.21,
        "y": 210.45
      },
      {
        "x": 78.73,
        "y": 219.55
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:18.390Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-aeacf000-7ad3-4934-8de4-923390df5db6",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 71.79,
        "y": 208.64
      },
      {
        "x": 75.92,
        "y": 204.14
      },
      {
        "x": 76.35,
        "y": 202.54
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:19.657Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-ffe60080-d166-4135-943b-3b5aae23cf59",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 74.24,
        "y": 213.82
      },
      {
        "x": 80.22,
        "y": 209.41
      },
      {
        "x": 79.69,
        "y": 209.27
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:21.065Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-1458dd8e-8d01-4d02-ac62-089285bf87ed",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 75.81,
        "y": 195.02
      },
      {
        "x": 81.04,
        "y": 190.43
      },
      {
        "x": 86.25,
        "y": 189.1
      },
      {
        "x": 86.36,
        "y": 191.98
      },
      {
        "x": 84.07,
        "y": 197.31
      },
      {
        "x": 89.5,
        "y": 200.23
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:23.211Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-714433fd-fc58-4a78-9c69-bd93e8e67610",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 92.35,
        "y": 207.1
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:23.919Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-f6aabee4-980f-41f7-bf23-4478cb0fa2ae",
    "sheetId": "sheet-m101",
    "points": [
      {
        "x": 97.11,
        "y": 192.72
      },
      {
        "x": 112.52,
        "y": 190.04
      },
      {
        "x": 123.28,
        "y": 190.28
      },
      {
        "x": 128.07,
        "y": 193.3
      },
      {
        "x": 141.31,
        "y": 207.29
      },
      {
        "x": 141.53,
        "y": 195.32
      },
      {
        "x": 141.61,
        "y": 199.64
      },
      {
        "x": 143.24,
        "y": 205.94
      },
      {
        "x": 133.15,
        "y": 206.25
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:35:26.219Z",
      "note": "Reviewer wrote \"EF?\" with an arrow into MEP / ELECTRICAL 101. Does this room need an exhaust fan? Confirm, and show one on this plan if it does."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-ce624818-9b74-459e-8b1c-6005cdfe73d5",
    "sheetId": "sheet-e102",
    "points": [
      {
        "x": 187.47,
        "y": 247.77
      },
      {
        "x": 192.42,
        "y": 250.38
      },
      {
        "x": 197.79,
        "y": 256.48
      },
      {
        "x": 204,
        "y": 261.07
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:33:54.886Z",
      "note": "Emergency downlight F1-9 sits about 8\" east of exit door D105. Move it west so it is centered on the door."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-6d583dcf-f654-47ca-957d-521ee569030b",
    "sheetId": "sheet-e102",
    "points": [
      {
        "x": 201.31,
        "y": 249.45
      },
      {
        "x": 195.67,
        "y": 254.57
      },
      {
        "x": 194.19,
        "y": 257.24
      },
      {
        "x": 188.01,
        "y": 262.08
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:33:55.753Z",
      "note": "Emergency downlight F1-9 sits about 8\" east of exit door D105. Move it west so it is centered on the door."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-7246a93e-85c1-466c-a236-a0d48ff4371c",
    "sheetId": "sheet-e102",
    "points": [
      {
        "x": 228.89,
        "y": 249.82
      },
      {
        "x": 225.91,
        "y": 251.24
      },
      {
        "x": 219.09,
        "y": 258.84
      },
      {
        "x": 216.37,
        "y": 259.87
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:33:57.111Z",
      "note": "EX-2, 2'-4\" north of F1-10, is a combo exit sign with its own emergency heads. Change F1-10 to a standard F1 downlight with no battery pack."
    }
  },
  {
    "type": "add_sheet_markup",
    "itemId": "markup-603691c7-087b-4662-8323-fa6e6ad343d0",
    "sheetId": "sheet-e102",
    "points": [
      {
        "x": 217.66,
        "y": 250.98
      },
      {
        "x": 229.02,
        "y": 257.05
      },
      {
        "x": 235.75,
        "y": 259.33
      }
    ],
    "markup": {
      "tool": "marker",
      "color": "#dc2626",
      "widthMm": 2.4,
      "status": "open",
      "author": "local-you",
      "createdAt": "2026-11-26T00:33:58.079Z",
      "note": "EX-2, 2'-4\" north of F1-10, is a combo exit sign with its own emergency heads. Change F1-10 to a standard F1 downlight with no battery pack."
    }
  }
];
