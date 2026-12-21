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
  /** About how long it plays, from its narration, before a video is made. */
  readonly estimateMs: number;
  /** Where its Try it leads: the real place it shows. */
  readonly tryIt: { readonly href: string; readonly label: string } | null;
  readonly steps: readonly HelpStep[];
}

export const HELP_TUTORIALS: readonly HelpTutorial[] = [
  {
    "id": "first-page",
    "number": 1,
    "title": "Your first page",
    "summary": "Start a note, write with the Pencil, and turn it into typed math.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "cfd0966429e24adfcc2f5a6ead26230788bd9306aac4389b626173c96ffcb352",
    "estimateMs": 40740,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
    "steps": [
      {
        "title": "Lära opens on your Library",
        "say": "Lära opens on your Library. Tap New note to start a page."
      },
      {
        "title": "Write with your Pencil, as on paper",
        "say": "Write with your Pencil, as on paper. Here we write x squared plus one equals five."
      },
      {
        "title": "To turn writing into typed math, tap Select on the tools",
        "say": "To turn writing into typed math, tap Select on the tools. Then draw a loop round your writing."
      },
      {
        "title": "A bar comes up beside it",
        "say": "A bar comes up beside it. Tap Convert."
      },
      {
        "title": "Lära asks what it should become",
        "say": "Lära asks what it should become. LaTeX is chosen, for math."
      },
      {
        "title": "Tap Convert to LaTeX, and a model reads a picture of your…",
        "say": "Tap Convert to LaTeX, and a model reads a picture of your writing. The typed math now stands where your ink was. Your ink is kept under it."
      }
    ]
  },
  {
    "id": "tool-panel",
    "number": 2,
    "title": "The tools on the page",
    "summary": "Pen and eraser sizes by dragging, Select and its bar, and moving the tools.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "f162bbc95207f3ffd772cf06a960ffc70eb7e287f14b303e2b3f56f1b41b5956",
    "estimateMs": 69050,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
    "steps": [
      {
        "title": "The tools sit on the page: Pen, Eraser, Select, Undo and…",
        "say": "The tools sit on the page: Pen, Eraser, Select, Undo and Redo."
      },
      {
        "title": "Tap the Pen again to open it",
        "say": "Tap the Pen again to open it. Each tip has its own picture. Here, Fineliner."
      },
      {
        "title": "Drag the size up or down",
        "say": "Drag the size up or down. The real width shows while you drag, in points. All pen settings, below, opens the rest."
      },
      {
        "title": "Write a line",
        "say": "Write a line. Tap Eraser, and rub across it. The line is cut only where you rub."
      },
      {
        "title": "Tap Eraser again to drag its size",
        "say": "Tap Eraser again to drag its size. Choose Whole strokes. Now one touch takes a whole stroke."
      },
      {
        "title": "Undo, on the tools, brings the piece back",
        "say": "Undo, on the tools, brings the piece back. Undo once more, and the line is whole again."
      },
      {
        "title": "Select takes a part of the page",
        "say": "Select takes a part of the page. Draw a loop round it. The bar beside it offers what you can do with it. Its cross puts it away."
      },
      {
        "title": "Drag the grip to put the tools where your hand likes them",
        "say": "Drag the grip to put the tools where your hand likes them."
      },
      {
        "title": "Want only the page",
        "say": "Want only the page? Open the menu, then More, and turn off Tools on the page."
      }
    ]
  },
  {
    "id": "undo-and-fingers",
    "number": 3,
    "title": "Fingers and Pencil",
    "summary": "The Pencil writes, fingers move the page; two fingers undo, three redo; pinch to zoom, twist to turn.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "d3c5b30d13086136fcdfe8ded84790064592e47b8bde75ede13bb89fffaa0a66",
    "estimateMs": 63496,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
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
        "say": "Made a mistake? Tap with two fingers, and the last stroke is undone. Each tap takes one more, and a small word at the top says so."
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
        "say": "Twist two fingers to turn the page, as you turn paper. Tap Upright to stand it straight again."
      },
      {
        "title": "With a keyboard, Command Z undoes, and Shift Command Z…",
        "say": "With a keyboard, Command Z undoes, and Shift Command Z redoes. The square brackets turn the page, and backslash stands it up."
      },
      {
        "title": "To draw with a finger, tap the Pen, then All pen settings",
        "say": "To draw with a finger, tap the Pen, then All pen settings. Draw with a finger stays off until you turn it on."
      }
    ]
  },
  {
    "id": "library",
    "number": 4,
    "title": "The Library",
    "summary": "Projects and notes: move, pin, search, delete, and restore from Recently deleted.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "3d3b5740ea33869b33cb9cc554128f83eb17c7e4a38137d76e3cbe8447d634d8",
    "estimateMs": 49286,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
    "steps": [
      {
        "title": "Each note in the Library shows a picture of its page",
        "say": "Each note in the Library shows a picture of its page. Continue marks the one you used last."
      },
      {
        "title": "Projects keep notes together, like folders",
        "say": "Projects keep notes together, like folders. Tap New project, and give it a name."
      },
      {
        "title": "Go back to Notes",
        "say": "Go back to Notes. Press and hold a note, and its options open."
      },
      {
        "title": "Tap Move to project, then Calculus",
        "say": "Tap Move to project, then Calculus. Undo stands by, in case you change your mind."
      },
      {
        "title": "The small button on a note opens the same options",
        "say": "The small button on a note opens the same options. Pin to the top keeps it first."
      },
      {
        "title": "Search finds a note by its name, or by its converted text",
        "say": "Search finds a note by its name, or by its converted text."
      },
      {
        "title": "Delete takes a note away at once",
        "say": "Delete takes a note away at once."
      },
      {
        "title": "Deleted notes wait in Recently deleted",
        "say": "Deleted notes wait in Recently deleted. Tap Restore. The note is back in its project."
      }
    ]
  },
  {
    "id": "paper-and-pages",
    "number": 5,
    "title": "Paper, guides and pages",
    "summary": "Choose the paper, put guides on one part, and make and name a new page.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "f08cb403b21c19d0a8c6b655593bf5b5943c61eab232679fa6a4846cf2625f4e",
    "estimateMs": 58073,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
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
        "title": "Tap Use for new pages, and every new page starts on this…",
        "say": "Tap Use for new pages, and every new page starts on this paper."
      },
      {
        "title": "Want guides on one part only",
        "say": "Want guides on one part only? Tap Select, and draw a loop round an empty part. Then tap Guides."
      },
      {
        "title": "Choose lines, a grid or dots",
        "say": "Choose lines, a grid or dots. Wider and Closer change the spacing."
      },
      {
        "title": "Turn on Keep my lines straight",
        "say": "Turn on Keep my lines straight. Tap the Pen, and write a line that leans. When you pause, it settles onto its guide."
      },
      {
        "title": "Tap Done",
        "say": "Tap Done. The guides go, and only your writing stays."
      },
      {
        "title": "A new page is one tap away",
        "say": "A new page is one tap away. Open the menu, and tap New page."
      },
      {
        "title": "Give it a name",
        "say": "Give it a name. Tap its name at the top of the menu, type, and press Return."
      }
    ]
  },
  {
    "id": "sections",
    "number": 6,
    "title": "Sections",
    "summary": "What you converted: open it, see your ink, move it, convert it again, copy or delete it.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "2d3d5559d011e3e8ab033b608d363b9d9a919a9118b729d2272c38a2db1da5b9",
    "estimateMs": 46244,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
    "steps": [
      {
        "title": "A converted section is clean on the page: only its result…",
        "say": "A converted section is clean on the page: only its result shows."
      },
      {
        "title": "Tap it with a finger",
        "say": "Tap it with a finger. A light frame and one small handle appear. Tap the handle to open its card."
      },
      {
        "title": "My ink brings your writing back",
        "say": "My ink brings your writing back."
      },
      {
        "title": "Tap it once more, and the result is back",
        "say": "Tap it once more, and the result is back. Nothing you write is lost."
      },
      {
        "title": "To move it, tap Select, and draw a loop round it",
        "say": "To move it, tap Select, and draw a loop round it. Then drag it where you want it."
      },
      {
        "title": "The bar offers Convert again, to read it another way",
        "say": "The bar offers Convert again, to read it another way. Duplicate makes a copy, just below it."
      },
      {
        "title": "Loop the copy with Select, and Delete takes it away at once",
        "say": "Loop the copy with Select, and Delete takes it away at once. Undo, on the tools, brings it back."
      }
    ]
  },
  {
    "id": "agent-on-page",
    "number": 7,
    "title": "The agent on the page",
    "summary": "Ask the agent to tidy a drawing or move things back; every change is in the history.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "acaf9a031cf17c80a4e9d48fa42627bc782ae5c4e0987d219e1055d7e8e3a41a",
    "estimateMs": 62413,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
    "steps": [
      {
        "title": "This triangle was drawn by hand, a bit rough",
        "say": "This triangle was drawn by hand, a bit rough. Tap Select, and draw a loop round it."
      },
      {
        "title": "Tap Agent in the bar",
        "say": "Tap Agent in the bar. It opens on Do, to act on what you chose. The sheet says who answers, and what is sent."
      },
      {
        "title": "Tap Tidy this",
        "say": "Tap Tidy this. A neat drawing is laid over your ink. Your ink stays under it. The turn's cost is said after."
      },
      {
        "title": "Close the sheet, then the bar, to see the page",
        "say": "Close the sheet, then the bar, to see the page. Two fingers take the tidy back. Three fingers do it again."
      },
      {
        "title": "Now move a section by hand",
        "say": "Now move a section by hand. With Select, drag the section to the right."
      },
      {
        "title": "Open the agent from the menu",
        "say": "Open the agent from the menu. Ask it: put it back. It reads the page's history, and moves the section back."
      },
      {
        "title": "Tap History, at the top of the sheet",
        "say": "Tap History, at the top of the sheet. It lists every change, and who made it. Go back to here takes back every later turn."
      }
    ]
  },
  {
    "id": "ask-and-explain",
    "number": 8,
    "title": "Ask and Explain",
    "summary": "Ask the tutor about a section, or have it made into a short explainer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "5a59b2b32ec8097bbb2fc6a233b5e95c27dab23170f40c20920f261596ee4c34",
    "estimateMs": 47673,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
    "steps": [
      {
        "title": "This section was converted to text",
        "say": "This section was converted to text. Tap the section, and a small handle appears. Tap the handle."
      },
      {
        "title": "Tap Ask about this",
        "say": "Tap Ask about this. The Agent opens on Explain, about this section."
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
        "title": "Tap Make it, and then Play",
        "say": "Tap Make it, and then Play. The explainer plays here, with captions you can read at your own pace."
      }
    ]
  },
  {
    "id": "speech",
    "number": 9,
    "title": "Speech",
    "summary": "Talk instead of typing: the words land in the box, names from your page spelled right.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "204ca0b6b0cea2b3b5f90283312081d346ab20d5ec68658ec9e1eec56beec21c",
    "estimateMs": 47938,
    "tryIt": {
      "href": "/settings.html#speech-sect",
      "label": "Open Speech in Settings"
    },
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
        "title": "Text, on the tools, puts a text box on the page, and its…",
        "say": "Text, on the tools, puts a text box on the page, and its mic listens. Stop it, and Save keeps the text on the page."
      },
      {
        "title": "In Settings, Speech lists each way to listen, each with its…",
        "say": "In Settings, Speech lists each way to listen, each with its price. Apple's dictation is free."
      }
    ]
  },
  {
    "id": "explainers",
    "number": 10,
    "title": "Explainers and listening",
    "summary": "Watch an explainer, add a voice at its price, and choose the voice.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "a0bc21007c6c58b5dd8076478845faa8f0c3e9e796a09f05d7a8594452c7dcec",
    "estimateMs": 31482,
    "tryIt": {
      "href": "/paj.html",
      "label": "Open Explainers"
    },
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
        "say": "Tap Add voice. The voice is made, and it reads the explainer aloud. The captions move with the voice. Tap Pause any time."
      },
      {
        "title": "What it cost is said once, in the same line",
        "say": "What it cost is said once, in the same line. Under More, Change voice lets you hear samples, and pick another."
      }
    ]
  },
  {
    "id": "course",
    "number": 11,
    "title": "The course",
    "summary": "Today's next thing, units, ideas from a gist to deep, problems with hints, and proofs checked with Lean.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "323109ebb970ca85aea2e43fff23bcf265b2c64548b0aa421113f41725a9b34e",
    "estimateMs": 51714,
    "tryIt": {
      "href": "/course.html",
      "label": "Open the course"
    },
    "steps": [
      {
        "title": "The course opens on today: the one next thing to learn",
        "say": "The course opens on today: the one next thing to learn. One button starts it."
      },
      {
        "title": "A track holds units",
        "say": "A track holds units. Each unit starts closed. Open one to see its ideas and problems."
      },
      {
        "title": "An idea starts with its gist, in one line",
        "say": "An idea starts with its gist, in one line. Short adds a little more. Deep adds the rest, only when you ask."
      },
      {
        "title": "A problem checks your answer",
        "say": "A problem checks your answer. When it is not right yet, a hint comes, one at a time."
      },
      {
        "title": "Still stuck, ask the tutor about the problem",
        "say": "Still stuck, ask the tutor about the problem. It gives a hint first, not the answer."
      },
      {
        "title": "Back on the problem, try again",
        "say": "Back on the problem, try again. Right."
      },
      {
        "title": "Proof practice: write one claim, and tap Check my claim",
        "say": "Proof practice: write one claim, and tap Check my claim. Lära says in plain words whether it holds."
      }
    ]
  },
  {
    "id": "train-your-hand",
    "number": 12,
    "title": "Train your hand",
    "summary": "Teach Lära your handwriting, word by word, so typed math can be shown in your own hand.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "3a71ac5a815754054170e239b1dfad3bbf1ac281bef2574994661229343d3e2d",
    "estimateMs": 80788,
    "tryIt": {
      "href": "/hand.html",
      "label": "Open My hand"
    },
    "steps": [
      {
        "title": "Lära can learn your handwriting, and write in it",
        "say": "Lära can learn your handwriting, and write in it. Open the menu, and tap My hand."
      },
      {
        "title": "Lära starts with the right hand and ordinary letters",
        "say": "Lära starts with the right hand and ordinary letters. Change them any time under Letters."
      },
      {
        "title": "Tap Start training",
        "say": "Tap Start training. The page fills the screen, with lines at a natural writing size. It asks for one word."
      },
      {
        "title": "Fingers move this page as they move a note",
        "say": "Fingers move this page as they move a note. One finger pans, and a pinch zooms. Two fingers turn it. Upright puts it straight again."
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
        "title": "Write the next word",
        "say": "Write the next word. Made a slip? Tap Eraser, and rub it out. Undo brings it back."
      },
      {
        "title": "The Pen, tapped once more, opens its tips here too",
        "say": "The Pen, tapped once more, opens its tips here too. Writing size makes the lines bigger or smaller."
      },
      {
        "title": "When every word is written, the walk says so",
        "say": "When every word is written, the walk says so. Keep writing asks for more lines. Write my own text takes words you type or say, and asks for them one at a time."
      },
      {
        "title": "Stop whenever you like",
        "say": "Stop whenever you like. The cross at the top left stops here, and shows your hand, built from what you wrote."
      }
    ]
  },
  {
    "id": "your-hand",
    "number": 13,
    "title": "Your hand, letter by letter",
    "summary": "See each letter Lära fitted from your writing, change its shape, fix one part, and try your hand.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "023e02936681a8a1cdc61eae4d6479e1518a1bd5891fc078f50613fd8f3fd912",
    "estimateMs": 35755,
    "tryIt": {
      "href": "/hand.html#hand",
      "label": "Open Letters"
    },
    "steps": [
      {
        "title": "Letters shows each letter Lära fitted from your writing",
        "say": "Letters shows each letter Lära fitted from your writing."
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
        "title": "To fix one part, tap Erase and redraw",
        "say": "To fix one part, tap Erase and redraw. Erase the part that is wrong. Draw it again, and tap Use this."
      },
      {
        "title": "Try it shows a line, a paragraph and maths in your hand",
        "say": "Try it shows a line, a paragraph and maths in your hand. The spacing beside them changes them, with Undo."
      }
    ]
  },
  {
    "id": "settings",
    "number": 14,
    "title": "Settings: models and costs",
    "summary": "Choose the model for each job, see each price, and what leaves this device.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "ebcef92f534e5283524f8dcccbe213a7673d67fd11756aff07e5446c7b01bb48",
    "estimateMs": 52550,
    "tryIt": {
      "href": "/settings.html#models-sect",
      "label": "Open Models in Settings"
    },
    "steps": [
      {
        "title": "Settings says what Lära uses, and what it spends",
        "say": "Settings says what Lära uses, and what it spends. Writing costs nothing."
      },
      {
        "title": "Under Models, you choose the model for each job",
        "say": "Under Models, you choose the model for each job. Open the tutor, and it shows its price."
      },
      {
        "title": "Reading's Details say where it runs",
        "say": "Reading's Details say where it runs. One plain line says what is sent, and where."
      },
      {
        "title": "Lära sends work only to the US and European companies…",
        "say": "Lära sends work only to the US and European companies listed here."
      },
      {
        "title": "Change a choice, and it is saved for all your devices",
        "say": "Change a choice, and it is saved for all your devices. Only on this device keeps it here."
      },
      {
        "title": "Let it think lets the model think before it answers",
        "say": "Let it think lets the model think before it answers. Turned on, its price line says it is slower, and can cost more. Reading works best with it off."
      },
      {
        "title": "Test reads a small picture through your choice",
        "say": "Test reads a small picture through your choice. Each call is listed, with its time and its cost."
      }
    ]
  },
  {
    "id": "storage",
    "number": 15,
    "title": "Storage and kept ink",
    "summary": "What Lära keeps on your Mac, how much, for how long, and how to bring ink back.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "60116c04aa61418f88ca960d1d93afac12fa0044e9e907ce96bd893c1d44716d",
    "estimateMs": 54139,
    "tryIt": {
      "href": "/settings.html#storage-sect",
      "label": "Open Storage in Settings"
    },
    "steps": [
      {
        "title": "Settings, under Storage, says what Lära keeps on your Mac,…",
        "say": "Settings, under Storage, says what Lära keeps on your Mac, and the room each part takes."
      },
      {
        "title": "When you convert, your original ink is kept out of sight",
        "say": "When you convert, your original ink is kept out of sight. This line says how much is kept."
      },
      {
        "title": "Keep at most sets a size limit",
        "say": "Keep at most sets a size limit. Drag it. The oldest kept ink goes first."
      },
      {
        "title": "You choose how long it is kept, too",
        "say": "You choose how long it is kept, too. Do not keep it removes it once converted. A shorter time asks first, and says what it would remove. Here, Keep it leaves everything as it was."
      },
      {
        "title": "Ink you undo or rub out stays on your Mac",
        "say": "Ink you undo or rub out stays on your Mac. Here, a line is written, then undone."
      },
      {
        "title": "Open the menu, then More, then Erased ink",
        "say": "Open the menu, then More, then Erased ink. It lists what went in the last 30 days. Bring back puts it on the page again."
      }
    ]
  },
  {
    "id": "inside-ro",
    "number": 16,
    "title": "Lära inside ro",
    "summary": "Add Lära to ro, the browser on your iPad or iPhone, and keep working with the Mac off.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "963131336f5785984207e16833fa6478f936ffba4d1ed4f9a315f16ecc58711d",
    "estimateMs": 51463,
    "tryIt": {
      "href": "/settings.html#zephium-sect",
      "label": "Open Settings"
    },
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
        "say": "With the Mac off, reading and the tutor can go through an AI connection you added in ro. Settings shows which one, the models it uses, and both daily limits."
      }
    ]
  }
];
