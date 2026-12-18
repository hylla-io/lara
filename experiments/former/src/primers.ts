/** The text a cold model is given to learn each form: short, complete, one example. */

const COMPACT = String.raw`A view is one JSON object. Key "v" names its kind: "table", "graph" or "scene".
Ids: lower-case letters, digits, _ and -, starting with a letter.
Table: {"v":"table","id":ID,"t":TITLE,"c":[[COL_ID,TITLE,KIND],...],"r":[[ROW_ID,CELL,...],...],"o":{...}}
- KIND is "text" or "tex" (LaTeX).
- A row is its id, then one string per column, in the order of "c".
- "o" is optional: "s":[COL_ID,"asc" or "desc"] sorts; "h":COL_ID highlights a column; "x":[COL_ID,...] hides columns; "open":[ROW_ID,[STEP,...]] opens one row, with its steps.
Graph: {"v":"graph","id":ID,"t":TITLE,"n":[[ID,TITLE,ONE_LINE,SHORT],...],"e":[[FROM,TO,KIND],...],"tr":[[TOUR_ID,TITLE,[NODE_ID,...]],...]}
- A node may have a fifth item: its svg text.
Scene: {"v":"scene","id":ID,"p":PRESET,"a":{NAME:VALUE,...},"say":[[ID,SECONDS,SENTENCE],...],"pt":[[ID,X,Y,DRAG],...]}
- VALUE is a number, a string, true or false. Sentences go in time order. DRAG is "free", "circle", "x", "y" or "fixed".
Strings are JSON strings: write each LaTeX backslash twice ("\\frac", "\\tan"); a | needs nothing.
Example:
{"v":"table","id":"demo","t":"Demo","c":[["name","Name","text"],["f","Formula","tex"]],"r":[["abs","Absolute value","\\left|x\\right| = \\sqrt{x^2}"]],"o":{"h":"f"}}`;

export const PRIMER_A = String.raw`Form A: compact JSON. Reply with JSON only.
${COMPACT}
To edit, reply with a JSON Patch (RFC 6902): a JSON array of operations on the document as shown.
Operations: add, remove, replace, move, copy, test. "path" is a JSON Pointer; array items are named by position from 0; "/-" appends.
Example edit: [{"op":"replace","path":"/r/0/2","value":"|x|"},{"op":"add","path":"/o/x","value":["name"]}]`;

export const PRIMER_B = String.raw`Form B: compact JSON, edits by id. Reply with JSON only.
${COMPACT}
To edit, reply with a JSON array of operations. "op" is "set", "add" or "remove". "at" names the target by id:
"table", "col:ID", "row:ID", "step:N" (N from 1, a step of the open row), "step" (to add a step at the end),
"graph", "node:ID", "edge:FROM>TO", "tour:ID", "scene", "param:NAME", "say:ID", "point:ID".
The other keys are fields:
- table: title, sort ([COL_ID,"asc" or "desc"] or null), highlight (COL_ID or null)
- col: title, kind, hidden (true/false), highlight (true/false)
- row: cells ({COL_ID:TEXT}, only the cells that change), open (true/false), steps ([TEXT,...])
- step: text
- graph: title. node: title, one_line, short, svg (null drops it). edge: kind. tour: title, stops ([NODE_ID,...])
- scene: preset. param: value. say: time (seconds), text. point: x, y, drag
"add" gives the new item's fields (a new row gives every cell); it goes at the end. "remove" gives none; removing a node also removes its edges and tour stops.
Example edit: [{"op":"set","at":"row:abs","cells":{"f":"|x|"}},{"op":"set","at":"col:name","hidden":true}]`;

export const PRIMER_C = String.raw`Form C: line form. Reply with the lines only.
Each line stands alone. Blank lines and lines that start with # are skipped.
Ids: lower-case letters, digits, _ and -, starting with a letter.
The first line names the view: table ID "TITLE", graph ID "TITLE" or scene ID PRESET.
Table lines:
  cols ID "TITLE" | ID:tex "TITLE"     the columns in order; :tex marks LaTeX, plain is text
  ROW_ID | cell | cell                one row, one cell per column
Text and LaTeX are written as they are: no quotes, no escaping. Cells are split at each | with a space on each side;
any other | is text (\left|x\right| needs nothing). Text with a spaced | goes on a ~ cell line, its row cell left empty.
A row with the wrong number of cells is refused.
Graph lines:
  NODE_ID | title | one line | short   one node, cells as in a table row
  edges KIND: a>b c>d                  edges of one kind
  tour ID "TITLE": a b c               a tour and its stops in order
Scene lines:
  params NAME=VALUE ...                a number, true, false or "text"
  say ID @SECONDS sentence             sentences in time order
  point ID X,Y drag=free|circle|x|y|fixed
Selector lines name their target by id:
  ~ table sort=COL:asc|COL:desc|none highlight=COL|none title="..."
  ~ col:ID hidden | shown | highlight | title="..." | kind=tex
  ~ row:ID open | closed               "+ step TEXT" then adds a step to the open row
  ~ cell:ID.FIELD TEXT                 FIELD is a column, a node field (title, one_line, short, svg) or text of a sentence; TEXT runs to the end of the line
  ~ step:N TEXT
  ~ graph title="..."  ~ node:ID title="..."  ~ edge:A>B kind=KIND  ~ tour:ID title="..." stops="a b c"
  ~ scene preset=NAME  ~ param:NAME value=V  ~ say:ID time=SECONDS  ~ point:ID x=X y=Y drag=D
  + SELECTOR ...   adds at the end: + row:ID | cell | cell, + node:ID | title | one line | short, + col:ID:tex "TITLE", + edge:A>B kind=K, + tour:ID "TITLE": a b, + param:NAME value=V, + say:ID @SECONDS sentence, + point:ID X,Y drag=D, + step TEXT
  - SELECTOR       removes: - row:ID, - edge:A>B, - step:2. Removing a node also removes its edges and tour stops.
To edit, reply with selector lines only (~, + and -).
Example:
table demo "Demo"
cols name "Name" | f:tex "Formula"
abs | Absolute value | \left|x\right| = \sqrt{x^2}
~ col:f highlight
Example edit:
~ cell:abs.f |x|
~ col:name hidden`;
