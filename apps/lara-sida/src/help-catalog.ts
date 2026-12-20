/**
 * The tutorials that ship with Lära, as text: made by bun run tutorials from tutorials/*.ts. Do not edit by hand;
 * change the script and run bun run tutorials --text (or bun run tutorials, which also makes the videos).
 */

export interface HelpStep {
  readonly title: string;
  readonly say: string;
}

export interface HelpTutorial {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly summary: string;
  readonly device: "ipad" | "phone";
  readonly rebuilding: boolean;
  /** The script's hash: media made from another hash are out of date. */
  readonly hash: string;
  readonly steps: readonly HelpStep[];
}

export const HELP_TUTORIALS: readonly HelpTutorial[] = [
  {
    "id": "first-page",
    "number": 1,
    "title": "Your first page",
    "summary": "Write with the Pencil, mark it, and turn it into typed math.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "869cb11d05ca6f750ea0d28fac5dacf2e54dcaad8fe7b54c16eee58c1c0a2175",
    "steps": [
      {
        "title": "This is your notebook",
        "say": "This is your notebook. It is one big page. The small button in the corner is the menu."
      },
      {
        "title": "Write with your Pencil, as on paper",
        "say": "Write with your Pencil, as on paper. Here we write x squared plus one equals five."
      },
      {
        "title": "To turn writing into text, open the menu",
        "say": "To turn writing into text, open the menu. Then tap Mark to convert."
      },
      {
        "title": "Now draw a box round your writing, from one corner to the…",
        "say": "Now draw a box round your writing, from one corner to the other."
      },
      {
        "title": "Lära asks what it should become",
        "say": "Lära asks what it should become. LaTeX is chosen, for math. Tap Convert to LaTeX."
      },
      {
        "title": "A model reads a picture of the box",
        "say": "A model reads a picture of the box. The typed math now stands where your ink was."
      },
      {
        "title": "Your ink is kept",
        "say": "Your ink is kept. Tap the small dot to open the section's card. Show my ink brings your writing back."
      },
      {
        "title": "Tap it once more, and the typed math is back",
        "say": "Tap it once more, and the typed math is back. Nothing you write is ever lost."
      }
    ]
  },
  {
    "id": "undo-and-fingers",
    "number": 2,
    "title": "Undo, redo, fingers and Pencil",
    "summary": "Two fingers undo, three redo; only the Pencil writes, and two fingers move the page.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "c5aa0667e28809ee76d1febde39c2ae2adc62adc91e137185a45033222f1701a",
    "steps": [
      {
        "title": "Write a few lines with your Pencil",
        "say": "Write a few lines with your Pencil."
      },
      {
        "title": "Made a mistake",
        "say": "Made a mistake? Tap the screen with two fingers. The last stroke is undone."
      },
      {
        "title": "Tap again to undo more",
        "say": "Tap again to undo more. Tap with three fingers to bring it back."
      },
      {
        "title": "Undo and Redo are in the menu too",
        "say": "Undo and Redo are in the menu too."
      },
      {
        "title": "With a keyboard, Command Z undoes, and Shift Command Z…",
        "say": "With a keyboard, Command Z undoes, and Shift Command Z redoes."
      },
      {
        "title": "The Pencil writes",
        "say": "The Pencil writes. Fingers never write: two fingers drag the page."
      },
      {
        "title": "A hand resting on the glass while you write is left alone",
        "say": "A hand resting on the glass while you write is left alone. Only the Pencil makes ink."
      }
    ]
  },
  {
    "id": "paper-and-pages",
    "number": 3,
    "title": "Paper and pages",
    "summary": "Choose the paper, make a new page, name it, and find your pages.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "79c3d853354ab944654f47fdeb94aee6e293c0e7d3635e09e85fa9ef262f65e7",
    "steps": [
      {
        "title": "Each page has its own paper",
        "say": "Each page has its own paper. Open the menu and tap Paper."
      },
      {
        "title": "Pick a colour and a ruling",
        "say": "Pick a colour and a ruling. Here, cream paper with a grid."
      },
      {
        "title": "Black paper suits a dark room",
        "say": "Black paper suits a dark room. Your ink is shown light on it."
      },
      {
        "title": "Tap Use for new pages, and every new page starts on this…",
        "say": "Tap Use for new pages, and every new page starts on this paper, on all your devices."
      },
      {
        "title": "A new page is one tap away",
        "say": "A new page is one tap away. Tap New page."
      },
      {
        "title": "Give it a name",
        "say": "Give it a name. Tap its name at the top of the menu, type, and press Return."
      },
      {
        "title": "Pages lists them all, the newest first",
        "say": "Pages lists them all, the newest first. Tap one to go back to it."
      }
    ]
  },
  {
    "id": "projects",
    "number": 4,
    "title": "Projects",
    "summary": "Keep pages together in projects, with a colour and an icon.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "3e8fb78b4df1dc41c0dff043eca43dbcbb039b9ba4cbcb42a7ef05c4c0ec3c55",
    "steps": [
      {
        "title": "Projects keep pages together, like folders",
        "say": "Projects keep pages together, like folders. Open the menu. The chip at the top names this page's project."
      },
      {
        "title": "Tap it to see your projects",
        "say": "Tap it to see your projects. Tap New project, and give it a name."
      },
      {
        "title": "Now move this page into it",
        "say": "Now move this page into it. Tap Move this page, then pick the project."
      },
      {
        "title": "A note offers Undo, in case you change your mind",
        "say": "A note offers Undo, in case you change your mind."
      },
      {
        "title": "Give a project a colour and an icon, so you know it at a…",
        "say": "Give a project a colour and an icon, so you know it at a glance."
      },
      {
        "title": "Tap a project to open it",
        "say": "Tap a project to open it. Pages then lists only its pages, and a new page lands in it."
      }
    ]
  },
  {
    "id": "agent-on-page",
    "number": 5,
    "title": "The agent on the page",
    "summary": "Ask the agent to tidy a drawing or move things back; every change is in the history.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "7251f50ffe69f6f6602295d2cb81e9c1db704ed30a84b579bbb9434c148d51d2",
    "steps": [
      {
        "title": "This triangle was drawn by hand, a bit rough",
        "say": "This triangle was drawn by hand, a bit rough. The agent can help with the page."
      },
      {
        "title": "Open the menu and tap Agent",
        "say": "Open the menu and tap Agent. Choose Do. The sheet says who answers, and what is sent."
      },
      {
        "title": "Tap Tidy this",
        "say": "Tap Tidy this. A neat drawing is laid over your ink. Your ink stays under it. The turn's cost is said after."
      },
      {
        "title": "Two fingers take the tidy back",
        "say": "Two fingers take the tidy back. Three fingers do it again."
      },
      {
        "title": "Now move a section by hand",
        "say": "Now move a section by hand. Pick Select, and drag the section to the right."
      },
      {
        "title": "Ask the agent: put it back",
        "say": "Ask the agent: put it back. It reads the page's history, and moves the section back."
      },
      {
        "title": "History lists every change, and who made it",
        "say": "History lists every change, and who made it. Go back to here takes back every later turn."
      }
    ]
  },
  {
    "id": "ask-and-explain",
    "number": 6,
    "title": "Ask and Explain",
    "summary": "Ask the tutor about a section, or have it made into a short explainer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "cc3bb87b89cfd9d31635bb87c0ebb5bc517307f158d88452b6189ad9feb5b5f0",
    "steps": [
      {
        "title": "This section was converted to text",
        "say": "This section was converted to text. Tap its dot to open its card."
      },
      {
        "title": "Open More, then tap Ask about this",
        "say": "Open More, then tap Ask about this."
      },
      {
        "title": "The sheet says what is sent: only the text of this section,…",
        "say": "The sheet says what is sent: only the text of this section, to the tutor's model."
      },
      {
        "title": "Type your question, and press Return",
        "say": "Type your question, and press Return. The tutor answers beside your page."
      },
      {
        "title": "Explain this to me makes a short animated explainer of the…",
        "say": "Explain this to me makes a short animated explainer of the same section."
      },
      {
        "title": "First it says what it is about, and what it costs",
        "say": "First it says what it is about, and what it costs. Nothing is sent until you tap Make it."
      },
      {
        "title": "Tap Make it",
        "say": "Tap Make it. The explainer plays here, with captions you can read at your own pace."
      }
    ]
  },
  {
    "id": "speech",
    "number": 7,
    "title": "Speech",
    "summary": "Talk instead of typing: the words land in the box, names from your page spelled right.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "621d33e10192384183577cda6ed590cd9e876f3f4b8d77e993d9343b5bc9a9fe",
    "steps": [
      {
        "title": "You can talk instead of typing",
        "say": "You can talk instead of typing. Open the menu and tap Agent, to ask the tutor."
      },
      {
        "title": "Tap the microphone, and speak",
        "say": "Tap the microphone, and speak."
      },
      {
        "title": "While it listens, one line says where your voice goes, and…",
        "say": "While it listens, one line says where your voice goes, and about what it costs."
      },
      {
        "title": "Tap again to stop",
        "say": "Tap again to stop. The words land in the box. Names from your page are spelled right."
      },
      {
        "title": "What it cost is said after, in the same line",
        "say": "What it cost is said after, in the same line."
      },
      {
        "title": "Dictate here, in the menu's More, puts a text box on the…",
        "say": "Dictate here, in the menu's More, puts a text box on the page and listens."
      },
      {
        "title": "In Settings, Speech lists each way to listen, each with its…",
        "say": "In Settings, Speech lists each way to listen, each with its price. Apple's dictation is free."
      }
    ]
  },
  {
    "id": "explainers",
    "number": 8,
    "title": "Explainers and listening",
    "summary": "Watch an explainer, add a voice at its price, and choose the voice.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "7c3fb4e8d76d6218ea25773c0add4e0c61729d4dadd72a2c8dee5829dcfd258d",
    "steps": [
      {
        "title": "Explainers are short animated lessons",
        "say": "Explainers are short animated lessons. Here is one of the examples."
      },
      {
        "title": "Under the picture, one line offers a voice, with its price",
        "say": "Under the picture, one line offers a voice, with its price. Nothing is paid until you tap."
      },
      {
        "title": "Tap Add voice",
        "say": "Tap Add voice. The voice is made, and what it cost is said once."
      },
      {
        "title": "Now it is read aloud, and the captions move with the voice",
        "say": "Now it is read aloud, and the captions move with the voice."
      },
      {
        "title": "Tap Pause any time",
        "say": "Tap Pause any time. Change voice lets you hear samples, and pick another."
      }
    ]
  },
  {
    "id": "course",
    "number": 9,
    "title": "The course",
    "summary": "Today's next thing, units, ideas from a gist to deep, problems with hints, and proofs checked with Lean.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "15f8d99d451fdde33344597d762900e896dca50ee70392aac7e2210cd051bc92",
    "steps": [
      {
        "title": "The course opens on today: the one next thing to learn, and…",
        "say": "The course opens on today: the one next thing to learn, and one button to start it."
      },
      {
        "title": "A track holds units",
        "say": "A track holds units. Each unit starts closed. Open one to see its ideas and problems."
      },
      {
        "title": "An idea starts with its gist, in one line",
        "say": "An idea starts with its gist, in one line. Short and Deep add more, only when you ask."
      },
      {
        "title": "A problem checks your answer",
        "say": "A problem checks your answer. Not yet? A hint comes, one at a time."
      },
      {
        "title": "Try again",
        "say": "Try again. Right."
      },
      {
        "title": "Stuck",
        "say": "Stuck? Ask the tutor about the problem. It gives a hint first, not the answer."
      },
      {
        "title": "Proof practice: write your claim, and tap Check with Lean",
        "say": "Proof practice: write your claim, and tap Check with Lean. Lean says whether it holds, in its own words."
      }
    ]
  },
  {
    "id": "settings",
    "number": 10,
    "title": "Settings: models, speech, costs",
    "summary": "Choose the model for each job, see each price, and what leaves this computer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "a49420c419e0c697d56911b89f51155239e1fdd50b2469159eabc38bac341a51",
    "steps": [
      {
        "title": "Settings says what Lära uses, and what it spends",
        "say": "Settings says what Lära uses, and what it spends. Writing costs nothing."
      },
      {
        "title": "Under Models, you choose the model for each job",
        "say": "Under Models, you choose the model for each job. Each one shows its price, and today's spend."
      },
      {
        "title": "Open a job to see where it runs",
        "say": "Open a job to see where it runs. One plain line says what is sent, and where."
      },
      {
        "title": "Change a choice, and it is saved for all your devices",
        "say": "Change a choice, and it is saved for all your devices. Only on this device keeps it here."
      },
      {
        "title": "Lära sends work only to providers from US and European…",
        "say": "Lära sends work only to providers from US and European companies. It refuses any other."
      },
      {
        "title": "Speech has its own list: each way to listen, with its price…",
        "say": "Speech has its own list: each way to listen, with its price for a minute."
      }
    ]
  },
  {
    "id": "inside-ro",
    "number": 11,
    "title": "Lära inside ro",
    "summary": "Pair Lära with the ro app, choose an AI connection, and keep working with the Mac off.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "e44b764d46f7b324ef3b9675e27af9a6cc58ec5ec1f0949ff6f405d95d0264d1",
    "steps": [
      {
        "title": "Lära can also run inside the ro app, on your iPad or phone",
        "say": "Lära can also run inside the ro app, on your iPad or phone. You pair it once, from Settings."
      },
      {
        "title": "Tap the button",
        "say": "Tap the button. The device's name is filled in. Tap Make the link."
      },
      {
        "title": "Open it in ro, or copy the link",
        "say": "Open it in ro, or copy the link. Never share it: it opens your notebook."
      },
      {
        "title": "Tap Done, and the link is cleared from this page",
        "say": "Tap Done, and the link is cleared from this page."
      },
      {
        "title": "Inside ro, the notebook keeps working with the Mac off",
        "say": "Inside ro, the notebook keeps working with the Mac off. What you write waits on the device, and goes when the Mac is back."
      },
      {
        "title": "With the Mac off, reading and the tutor can go through an…",
        "say": "With the Mac off, reading and the tutor can go through an AI connection you added in ro. Settings shows which one, and both daily limits."
      }
    ]
  },
  {
    "id": "train-your-hand",
    "number": 12,
    "title": "Train your hand",
    "summary": "Teach Lära your handwriting, so typed math can be shown in your own hand.",
    "device": "ipad",
    "rebuilding": true,
    "hash": "f01195d328581e53392e491ca9d1e15b7abcc69e5256bf9048424974657e9744",
    "steps": []
  }
];
