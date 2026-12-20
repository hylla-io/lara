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
    "hash": "80d35da91f98609afac0b7ce84d9093ec9d59bc083f430f0bca2a8922d57ad3a",
    "estimateMs": 38027,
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
        "say": "Lära asks what it should become. LaTeX is chosen, for math. Tap Convert to LaTeX."
      },
      {
        "title": "A model reads a picture of your writing",
        "say": "A model reads a picture of your writing. The typed math now stands where your ink was. Your ink is kept under it."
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
    "hash": "4ed795a8e8be448bc6343dddde9e2403feec09ef94ec14ce988c0a8461ffe337",
    "estimateMs": 58146,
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
        "say": "Tap Eraser again to drag its size. Whole strokes takes a stroke at one touch."
      },
      {
        "title": "Undo, on the tools, brings the line back whole",
        "say": "Undo, on the tools, brings the line back whole."
      },
      {
        "title": "Select takes a part of the page",
        "say": "Select takes a part of the page. Draw a loop round it. The bar beside it offers what you can do with it."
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
    "hash": "7e3f213c5deeee43443985815382c39dceca9cf090030d7b0454bf0b16c30989",
    "estimateMs": 58874,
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
    "id": "library",
    "number": 4,
    "title": "The Library",
    "summary": "Projects and notes: move, pin, search, delete, and restore from Recently deleted.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "f4e1559b5a508c3556dad5e989c69034655e9d1b4f03023fa3830b29a335472f",
    "estimateMs": 47954,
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
        "title": "Deleted notes wait 30 days in Recently deleted",
        "say": "Deleted notes wait 30 days in Recently deleted. Tap Restore, and the note is back in its project."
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
    "hash": "6e898c89f74f0f796a17e98c101fc934f5910b55a252aadc2132e19b36c1c428",
    "estimateMs": 54609,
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
        "say": "Turn on Keep my lines straight. Tap the Pen, and write. When you pause, a line that leans settles onto its guide."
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
    "hash": "b8c83d086585dd868ffb89875ae1c78dd4c6d205b8d5bf085fdd75b511e06b0a",
    "estimateMs": 40508,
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
        "title": "Show my ink brings your writing back",
        "say": "Show my ink brings your writing back."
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
        "say": "The bar offers Convert again, to read it another way. Duplicate makes a copy."
      },
      {
        "title": "Delete takes it away",
        "say": "Delete takes it away. Undo, on the tools, brings it back."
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
    "hash": "45fd14da1ae75fc5f4b62c4b8ebd271995f4b2ee9b804b95a2608fe6d88aa9d1",
    "estimateMs": 53309,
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
        "title": "Two fingers take the tidy back",
        "say": "Two fingers take the tidy back. Three fingers do it again."
      },
      {
        "title": "Now move a section by hand",
        "say": "Now move a section by hand. With Select, drag the section to the right."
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
    "number": 8,
    "title": "Ask and Explain",
    "summary": "Ask the tutor about a section, or have it made into a short explainer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "9e8a1d0922d077a5294f332b892065180d987457e275d334ed0493899413c2d9",
    "estimateMs": 45318,
    "tryIt": {
      "href": "/",
      "label": "Open the Library"
    },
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
    "number": 9,
    "title": "Speech",
    "summary": "Talk instead of typing: the words land in the box, names from your page spelled right.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "a1cf0823e4017f025158826ec2eefa30883db1821697484e7850109389c1a366",
    "estimateMs": 42202,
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
    "number": 10,
    "title": "Explainers and listening",
    "summary": "Watch an explainer, add a voice at its price, and choose the voice.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "0831290acf969e3e630afc5472588c84d4088eae6a42bf36d929bd8aa12f6f06",
    "estimateMs": 30065,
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
    "number": 11,
    "title": "The course",
    "summary": "Today's next thing, units, ideas from a gist to deep, problems with hints, and proofs checked with Lean.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "6d63af94c9d835185f88047b6b8269cf048460a71934e2abd2cb89f8f5f822e3",
    "estimateMs": 46710,
    "tryIt": {
      "href": "/course.html",
      "label": "Open the course"
    },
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
    "id": "train-your-hand",
    "number": 12,
    "title": "Train your hand",
    "summary": "Teach Lära your handwriting, so typed math can be shown in your own hand.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "9db7c901208d1bc395bf6377c072d009536a3cac41af54eb2c9e283a1ede34ed",
    "estimateMs": 112158,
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
        "say": "Lära starts with the right hand and ordinary letters. Change them any time under Your hand, in Settings for your hand."
      },
      {
        "title": "Tap Start training",
        "say": "Tap Start training. The page fills the screen, with lines at a natural writing size. It asks for one word."
      },
      {
        "title": "Fingers move this page as they move a note",
        "say": "Fingers move this page as they move a note. One finger pans, a pinch zooms, and two fingers turn it."
      },
      {
        "title": "Write the word with your Pencil, as you always do",
        "say": "Write the word with your Pencil, as you always do. On a turned page your letters are kept upright."
      },
      {
        "title": "Tap Next",
        "say": "Tap Next. Lära takes in each letter, and asks for the next word. Upright puts the page straight again."
      },
      {
        "title": "Made a slip",
        "say": "Made a slip? Tap Eraser, and rub it out. Undo brings it back."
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
      }
    ]
  },
  {
    "id": "settings",
    "number": 13,
    "title": "Settings: models and costs",
    "summary": "Choose the model for each job, see each price, and what leaves this computer.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "db4cd6626438d7e165c4f46219571636f55d7e3d65feaa7100c61ac12f7da57f",
    "estimateMs": 58709,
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
        "say": "Lära sends work only to providers from US and European companies. It refuses any other. Anthropic and OpenAI appear here too, once their keys are set on the Mac."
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
    "number": 14,
    "title": "Storage and kept ink",
    "summary": "What Lära keeps on your Mac, how much, for how long, and how to bring ink back.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "2f5e26e6c1663635aec9c2e625208ab8ed3356836bcc0d4be9a3593315636683",
    "estimateMs": 45871,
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
        "say": "You choose how long it is kept, too. Do not keep it removes it once converted. A shorter time asks first, and says what it would remove."
      },
      {
        "title": "Ink you undo or rub out is kept for 30 days",
        "say": "Ink you undo or rub out is kept for 30 days. Here, a line is written, then undone."
      },
      {
        "title": "Open the menu, then More, then Erased ink",
        "say": "Open the menu, then More, then Erased ink. Bring back puts it on the page again."
      }
    ]
  },
  {
    "id": "inside-ro",
    "number": 15,
    "title": "Lära inside ro",
    "summary": "Add Lära to ro, the browser on your iPad or iPhone, and keep working with the Mac off.",
    "device": "ipad",
    "rebuilding": false,
    "hash": "9f4871aff96162c7a75b5148e790358b375591efdc957e5b945be480ae7cb622",
    "estimateMs": 49963,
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
