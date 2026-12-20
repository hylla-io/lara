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
    "hash": "64748e5c4089ae82b960562fcd51f81208ea72afbaf8ebd52a9b4328e87f92b3",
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
        "say": "Your ink is kept. Tap the section. A small handle appears. Tap it to open the card. Show my ink brings your writing back."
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
    "summary": "The Pencil writes and fingers move the page; two fingers undo, three redo; pinch to zoom, twist to turn.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "41396cfa2a5853399ccc3d22f6145fbf144cf21ab5e7df24afd9609ec671ad39",
    "steps": [
      {
        "title": "Fingers never draw",
        "say": "Fingers never draw. One finger moves the page."
      },
      {
        "title": "The Pencil writes",
        "say": "The Pencil writes. While it writes, a hand resting on the glass is left alone."
      },
      {
        "title": "Made a mistake",
        "say": "Made a mistake? Tap with two fingers. The last stroke is undone, and a small word says so."
      },
      {
        "title": "Hold two fingers down, and it keeps undoing, faster and…",
        "say": "Hold two fingers down, and it keeps undoing, faster and faster, until you lift."
      },
      {
        "title": "Three fingers bring it back: a tap for one stroke, a hold…",
        "say": "Three fingers bring it back: a tap for one stroke, a hold for many."
      },
      {
        "title": "Pinch with two fingers to zoom in or out",
        "say": "Pinch with two fingers to zoom in or out."
      },
      {
        "title": "Twist two fingers to turn the page, as you turn paper",
        "say": "Twist two fingers to turn the page, as you turn paper."
      },
      {
        "title": "Tap Upright to stand it straight again",
        "say": "Tap Upright to stand it straight again."
      },
      {
        "title": "With a keyboard, Command Z undoes, and Shift Command Z…",
        "say": "With a keyboard, Command Z undoes, and Shift Command Z redoes. The square brackets turn the page, and backslash stands it up."
      },
      {
        "title": "To draw with a finger, open the menu, then More, then Pen…",
        "say": "To draw with a finger, open the menu, then More, then Pen and fingers. Finger draws stays off until you turn it on."
      }
    ]
  },
  {
    "id": "paper-and-pages",
    "number": 3,
    "title": "Paper and pages",
    "summary": "Choose the paper, make a new page, name it, and find it again in the Library.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "7128db73836af64d9e7c5d2a16296c870568474f9a138b88d20205cbd8d66444",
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
        "title": "Your pages are in the Library, with a picture of each",
        "say": "Your pages are in the Library, with a picture of each. Tap Library at the top of the menu."
      },
      {
        "title": "Tap a page to go back to it",
        "say": "Tap a page to go back to it."
      }
    ]
  },
  {
    "id": "guides-and-pen",
    "number": 4,
    "title": "Guides and your pen",
    "summary": "Lines, a grid or dots for one part of the page, lines kept straight, and the pen's tip and width.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "2bb527365bc97448e148d939beb634acc964c0c6cc5c4de08b7d1c4f32994b64",
    "steps": [
      {
        "title": "Want neat lines in one part of the page",
        "say": "Want neat lines in one part of the page? Open the menu, tap Paper, then Guides for a part."
      },
      {
        "title": "Drag a box with your Pencil",
        "say": "Drag a box with your Pencil. The lines show only inside it."
      },
      {
        "title": "Choose lines, a grid or dots",
        "say": "Choose lines, a grid or dots. Wider and Closer change the spacing."
      },
      {
        "title": "Turn on Keep my lines straight, and write",
        "say": "Turn on Keep my lines straight, and write. When you pause, a line that leans settles onto its guide."
      },
      {
        "title": "Tap Done",
        "say": "Tap Done. The guides go, and only your writing stays."
      },
      {
        "title": "Your pen is in the menu, under More, then Pen",
        "say": "Your pen is in the menu, under More, then Pen. Choose its tip, its width, how much pressure counts, and how steady the line is."
      },
      {
        "title": "A choice is saved for all your devices",
        "say": "A choice is saved for all your devices. Only on this device keeps it here."
      }
    ]
  },
  {
    "id": "projects",
    "number": 5,
    "title": "Projects",
    "summary": "Keep notes together in projects, in the Library, with a colour and an icon.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "84cd50a7a1bb2c860fa8e1d1db5b7a15948e4ca085e4d8a440dcc9f6826f3400",
    "steps": [
      {
        "title": "Projects keep notes together, like folders",
        "say": "Projects keep notes together, like folders. Open the menu. The chip under the page's name is its project."
      },
      {
        "title": "Tap it",
        "say": "Tap it. The Library opens at that project, with this note in it."
      },
      {
        "title": "Tap New project, and give it a name",
        "say": "Tap New project, and give it a name."
      },
      {
        "title": "Now move the note into it",
        "say": "Now move the note into it. Go back to Notes, tap the note's more button, then Move to project."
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
        "title": "A project shows its notes",
        "say": "A project shows its notes. New note starts one in it, and opens it."
      }
    ]
  },
  {
    "id": "agent-on-page",
    "number": 6,
    "title": "The agent on the page",
    "summary": "Ask the agent to tidy a drawing or move things back; every change is in the history.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "7fd7c48c5aecac60a19d5ce94e97e8bb888169aed4016a843f473be8535d20b7",
    "steps": [
      {
        "title": "This triangle was drawn by hand, a bit rough",
        "say": "This triangle was drawn by hand, a bit rough. The agent can help with the page."
      },
      {
        "title": "Open the menu and tap Agent",
        "say": "Open the menu and tap Agent. Choose Do, so the agent acts on the page. The sheet says who answers, and what is sent."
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
        "title": "Tap History, at the top of the sheet",
        "say": "Tap History, at the top of the sheet. It lists every change, and who made it. Go back to here takes back every later turn."
      }
    ]
  },
  {
    "id": "ask-and-explain",
    "number": 7,
    "title": "Ask and Explain",
    "summary": "Ask the tutor about a section, or have it made into a short explainer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "bb1b249aa4c851d0fb7dadc70bd123a8672d64ece4639835b77e8f12190f96f2",
    "steps": [
      {
        "title": "This section was converted to text",
        "say": "This section was converted to text. Tap the section. A small handle appears. Tap it."
      },
      {
        "title": "Open More, then tap Ask about this",
        "say": "Open More, then tap Ask about this. The Agent opens on Explain, about this section."
      },
      {
        "title": "The sheet says what is sent: only the text of this section,…",
        "say": "The sheet says what is sent: only the text of this section, to the tutor's model."
      },
      {
        "title": "Type your question, and press Return",
        "say": "Type your question, and press Return. The answer comes beside your page."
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
    "number": 8,
    "title": "Speech",
    "summary": "Talk instead of typing: the words land in the box, names from your page spelled right.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "c12c1c9dedcef3a6793b49a32d0e2e5f92fcca6ed4231f29ce3c4d75bb1ff4f0",
    "steps": [
      {
        "title": "You can talk instead of typing",
        "say": "You can talk instead of typing. Open the menu and tap Agent. It opens on Explain, to ask about your page."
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
    "number": 9,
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
    "number": 10,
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
    "number": 11,
    "title": "Settings: models, speech, costs",
    "summary": "Choose the model for each job, see each price, and what leaves this computer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "b04581a36023b4cabbb11f101f0d097baca38b6935a1f274a70676be44b80c2e",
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
        "title": "Let it think lets the model think before it answers",
        "say": "Let it think lets the model think before it answers. Turned on, its price line says it is slower, and can cost more. Reading works best with it off."
      },
      {
        "title": "Test reads a small picture through your choice",
        "say": "Test reads a small picture through your choice. Each call is listed, with its time and its cost."
      },
      {
        "title": "Speech has its own list: each way to listen, with its price…",
        "say": "Speech has its own list: each way to listen, with its price for a minute."
      }
    ]
  },
  {
    "id": "inside-ro",
    "number": 12,
    "title": "Lära inside ro",
    "summary": "Add Lära to ro, the browser on your iPad or iPhone, and keep working with the Mac off.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "ca21f95fd486e07fc90946e7f4a3df5091d3b40b1589aaeb0021356e05622ece",
    "steps": [
      {
        "title": "Lära can also run inside ro, a browser for your iPad or…",
        "say": "Lära can also run inside ro, a browser for your iPad or iPhone. You add it once, from Settings."
      },
      {
        "title": "Tap Add Lära to ro on this device",
        "say": "Tap Add Lära to ro on this device. Its name is filled in. Tap Make the link."
      },
      {
        "title": "Open in ro gives the link to ro, which asks before it adds…",
        "say": "Open in ro gives the link to ro, which asks before it adds Lära. Never share the link: it opens your notebook."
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
    "number": 13,
    "title": "Train your hand",
    "summary": "Teach Lära your handwriting, so typed math can be shown in your own hand.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "91a87630d26f9965fdbf73395a5aa36d66a16ba387796378eed29dc44d95b22e",
    "steps": [
      {
        "title": "Lära can learn your handwriting, and write in it",
        "say": "Lära can learn your handwriting, and write in it. Open the menu, and tap My hand."
      },
      {
        "title": "First, two choices",
        "say": "First, two choices. Say which hand you write with: the buttons keep out of its way. If you write in capitals, turn on I write in all caps."
      },
      {
        "title": "Tap Start training",
        "say": "Tap Start training. The page fills the screen, with lines to write on, and asks for one word."
      },
      {
        "title": "Write the word with your Pencil, as you always do",
        "say": "Write the word with your Pencil, as you always do."
      },
      {
        "title": "Tap Next",
        "say": "Tap Next. Lära takes in each letter, and asks for the next word."
      },
      {
        "title": "A palm that lands on Next while you write never presses it",
        "say": "A palm that lands on Next while you write never presses it. Again clears what you wrote."
      },
      {
        "title": "Turn the page with two fingers, as you turn paper",
        "say": "Turn the page with two fingers, as you turn paper. Write on it turned: your letters are kept upright."
      },
      {
        "title": "Tap Next to keep the word",
        "say": "Tap Next to keep the word. Upright puts the page straight again."
      },
      {
        "title": "Stop whenever you like",
        "say": "Stop whenever you like. The cross under Next stops here, and shows your hand, built from what you wrote."
      },
      {
        "title": "Tap a letter to open it",
        "say": "Tap a letter to open it. Thin grey lines are your writings. The dark line is the shape Lära fitted."
      },
      {
        "title": "Lean, Roundness and Size change it",
        "say": "Lean, Roundness and Size change it. Undo takes each change back."
      },
      {
        "title": "To fix one part, tap Rub out and redraw",
        "say": "To fix one part, tap Rub out and redraw. Rub out what is wrong, draw it again, and tap Use this."
      },
      {
        "title": "Try it shows a line, a paragraph and maths in your hand",
        "say": "Try it shows a line, a paragraph and maths in your hand. The spacing beside them changes them, with Undo."
      },
      {
        "title": "Pen and tip sets how the pen writes: its tip, width and…",
        "say": "Pen and tip sets how the pen writes: its tip, width and pressure. Try it on the pad."
      }
    ]
  }
];
