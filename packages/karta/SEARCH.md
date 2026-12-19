# Search in karta: vectors beside the graph

karta keeps a vector index as plain data beside the JSON graph. It never calls a model: you
pass an embedder in. uttag's `Embedder` (`openAiEmbedder`, `fromEnv(...).openAiEmbedder`,
`fakeEmbedder`) fits, wrapped in `withEmbedLimits` with the same ledger as the chat model.

## What the notebook server plugs in

`apps/lara-server/src/search.ts` has `textSearch`, of type `Search`. The hybrid search takes
the same documents, query and limit, and returns hits of the same shape, best first:

```ts
import { docItems, docSearch, updateIndex, type VectorIndex } from "karta";
import { fromEnv, jsonlLedger, withEmbedLimits } from "uttag";

const made = fromEnv({ env: process.env }).openAiEmbedder?.("text-embedding-3-small");
if (made === undefined) throw new Error("OPENAI_API_KEY is not set"); // or keep word search only
const embedder = withEmbedLimits(made, { ledger, now: Date.now, maxCalls: 1000, onLedgerError });
let index: VectorIndex | undefined = loadIndex(); // decodeIndex(header, body)

// After a section or a reading changes (only changed texts are sent):
const r = await updateIndex(index, docItems(await docs()), embedder);
index = r.index; // save encodeIndex(index); r.error says a batch failed, and the rest is kept

// The search itself:
const search = docSearch({ index: () => index, embedder, wordSearch: textSearch });
const hits = await search(await docs(), q, MAX_HITS);
```

One change is needed in the server: `Search` returns `SearchHit[]`, and the hybrid search is
async, so its type becomes `... => SearchHit[] | Promise<SearchHit[]>` and the call is awaited.

What it does:
- Word hits come from the existing `textSearch`, vector hits from the index. They are joined by
  reciprocal rank fusion (Cormack, Clarke and Büttcher, SIGIR 2009), constant 60.
- A word hit is never cut: a search for "Banach" always returns the texts that hold it. Vector
  hits fill the room that is left.
- With no index, or with the embedding service unreachable, it answers with the word hits
  alone (`onVectorError` hears why). Search works offline.
- A vector-only hit's snippet is the start of its text, as plain text.

Graph helpers, with no embed call: `conceptsNear(graph, index, id)` (each hit says which edges
already join it), `sectionsAbout(graph, index, id, { texts })`. Index concepts with
`conceptItems(graph)`.

## What is stored

Two files, side by side, for example `vectors.json` and `vectors.bin`:

- The header, JSON: `format` "karta-vectors", `version` 1, `model`, `dimensions`, `count`,
  `body` "float32-le", and `items`: for each, `id`, `kind` (concept, section, reading or
  passage) and `textHash` (128 bits of SHA-256 of the text).
- The body: `count` rows of `dimensions` float32 numbers, little-endian, unit length, in the
  order of `items`. 1,024 dimensions cost 4 KB an item: 10,000 items are 40 MB.

No text is stored in either file; the hash only tells whether a text changed.

One index holds one model. An embedder of another model, or a reply of another length, is
refused before anything is saved. To change model, build a new index. A vector holding NaN or
an infinity is refused from the embedder and when a stored index is read.

`dimensions` is sent to the embedder only when the caller passes it (`updateIndex`'s and
`searchText`'s `dimensions`, `docSearch`'s deps): only some models take it (OpenAI's
text-embedding-3 and later). Without it the model's own length is used and checked against the
index. An index made with a reduced size needs the same `dimensions` on every update and search.

Search is exact cosine over every item: about 9 ms for 10,000 items and 100 ms for 100,000
(1,024 dimensions, `bun packages/karta/bench/vector-search.ts`).

## What leaves the machine

Only the text sent to the embedding service:
- When the index is updated: the full text of every new or changed section, reading
  (handwriting read as text, its correction when there is one) and concept (title, aliases,
  one line, short explanation).
- At each search: the query as typed.

- A picture, only for an item that carries one (`IndexText.picture`, for a multimodal model): its
  bytes are loaded when the item is embedded and sent with its text as one input. With
  `sendPictures: false`, or when `picturesRefused` says the service turned pictures away, the
  picture's caption goes instead and the item is marked `pictureLeftOut`.

Nothing else: no ids, no page names, no vectors. The service and its keeper see that text and
those pictures. An item is kept under the hash of its text and its picture's key: a content
already in the index, under any id, is not sent again. Choose the service with that in mind:
- OpenAI (`OPENAI_API_KEY`, `text-embedding-3-small` or `-large`): text goes to OpenAI.
- OpenRouter (`OPENROUTER_API_KEY`): text goes to OpenRouter and the host it routes to; pass
  `allowedProviders` to name the hosts.
- A local OpenAI-compatible server (`openAiEmbedder({ baseUrl: "http://127.0.0.1:..." })`):
  nothing leaves the machine.

Every embed call is in the uttag ledger with tag "index" or "search", tokens and cost; the
text itself only with `recordContent: true`.
