# Research assistant

A research assistant that runs on your own computer. You ask a question, and it searches Wikipedia, scientific papers, military doctrine, defence and general news, Reddit, LinkedIn, the web and your own documents to answer it. Every statement in an answer is numbered with the source it comes from, so you can check it.

The language models run locally through [Ollama](https://ollama.com): your questions don't go to a cloud AI service, and you don't need an account. If you'd rather use a stronger model, you can start it with the [OpenAI API](#use-the-openai-api-instead-of-ollama) instead.

<img src="docs/screenshots/answer.png" width="800" alt="The research assistant answering which Rust version is the latest. The answer ends with the numbers [1] [2] [3], with three source labels above it, and the side menu shows the sources that were cited and the ones that were read but not used.">

*A real answer: the web search agent found the release in three search results, and the answer is numbered with each of them. The side menu lists what was cited, and what was read but not used.*

## Contents

- [How it works](#how-it-works)
- [The agents](#the-agents)
- [What you need](#what-you-need)
- [Getting started](#getting-started)
- [Keys](#keys)
- [Use the OpenAI API instead of Ollama](#use-the-openai-api-instead-of-ollama)
- [Run it in Docker for your network](#run-it-in-docker-for-your-network)
- [Your documents](#your-documents)
- [Your data](#your-data)
- [Check what you find](#check-what-you-find)
- [Save a conversation](#save-a-conversation)
- [Troubleshooting](#troubleshooting)
- [Updating](#updating)

## How it works

- **The mediator** is the main model. It reads your question, plans what it needs, and calls one agent at a time until it can answer. If a search finds little, it is told to try other words or another agent before giving up.
- **Agents** each know one kind of source. Most search it and then let a model read what they found, so the mediator gets an answer with its sources instead of a pile of results. Some search agents can open a promising page themselves.
- **Sources are numbered.** Every source an agent used gets an id, and the answer puts its number after each statement, like [1]. The code then checks each statement against the text of its source, and shows a warning when something doesn't add up.
- **Saving:** the download button next to Send saves the conversation and its sources, or a report in the style of a scientific paper with free photos, as PDF or Markdown. See [Save a conversation](#save-a-conversation).
- **The research server** runs alongside the page. It passes model requests on to Ollama, runs the searches that a browser can't do itself, and opens web pages safely as plain text.

The side menu, behind the button at the top right of the chat, has six tabs:
- **Conversations:** start a new conversation, switch to an earlier one, or delete one or all of them. Each conversation has its own sources.
- **Agents:** turn agents on or off, enter keys, and pick a model and temperature for each agent. Until you pick one, an agent uses the general model and temperature.
- **Agent Conversations** ("Steps" on a phone): see what each agent searched, read and answered.
- **Sources:** every source used in this session, with the passages it was cited for.
- **Documents:** upload your own files.
- **Settings:** the theme, from light and dark to Solarized, Nord, Dracula and Gruvbox, and the general model and temperature. The model list shows the models installed in Ollama.

<img src="docs/screenshots/history.png" width="800" alt="Three conversations listed in the Conversations tab, the newest one open and highlighted, with a delete button on each, a New conversation button at the top and Delete all conversations at the bottom.">

*The Conversations tab. Each conversation keeps its own answers and sources, and the button next to the menu button starts a new one.*

Conversations and their sources are kept in your browser, so they're still there after a reload, until you delete them. What the agents did along the way is only kept until you reload, because it is too much to store. A conversation you open after a reload still knows its earlier questions and answers, so you can ask follow-up questions.

<img src="docs/screenshots/conversation.png" width="800" alt="The conversation of the web search agent: the search it made in SearXNG and DuckDuckGo, how many results each gave, and the list of results that were given to the model.">

*Agent Conversations shows everything an agent did. Here, the web search agent's searches and the results it read. SearXNG wasn't running, so DuckDuckGo did the search on its own.*

On a phone, the menu slides in from the right, and the tabs have labels:

<img src="docs/screenshots/phone.png" width="560" alt="Two phone screenshots: an answer with numbered sources, the new conversation and menu buttons at the top and the input bar with its download and send buttons, and the side menu open on the Sources tab, with labelled tabs on the right.">

## The agents

| Agent | Searches | Needs |
|---|---|---|
| Wikipedia | Wikipedia articles | A free Wikimedia key |
| arXiv | Scientific papers on arXiv | Nothing; a free OpenAlex key raises the limit |
| Military doctrine | Public doctrine and defence policy | Nothing |
| Defence news | Official statements and the defence press | Nothing |
| News and social | Headlines, discussions and social media | Nothing |
| Reddit | Reddit discussions, through search engines | Nothing |
| LinkedIn | Public LinkedIn posts and events, through search engines | Nothing |
| Web search | The web | Nothing; Docker adds a second search engine |
| Read page | Opens one found page | Nothing |
| Document | Files you uploaded | Uploaded documents |
| Nominatim search and reverse geocoding | Places and coordinates | Nothing |

**Wikipedia agent.** Searches English Wikipedia through the Wikimedia API, picks the pages that fit the question and answers from the relevant sections, including tables and infoboxes. It needs a key, see [Keys](#keys).

**arXiv agent.** Finds papers on arXiv through [OpenAlex](https://openalex.org), picks the most relevant ones and answers from their text. With the embedding model installed it reads the parts of the full paper that match the question; without it, only the abstract. OpenAlex has a daily limit that everyone on your network shares unless you add a key. The settings show how many questions are left today.

**Military doctrine agent.** Searches publicly released doctrine and defence policy documents from GOV.UK, the Dutch government (overheid.nl), the Internet Archive and Crossref, and reads the newest copy it can. It says where each copy comes from, its date and its distribution statement, so you can judge and cite it. Copies labelled as uploaded are public uploads, not official versions.

**Defence news agent.** Looks for recent military and defence news. It keeps official statements (the U.S. Department of War, GOV.UK, the Dutch Ministry of Defence) apart from the defence press (Defense News, Defense One), so each can be weighed differently.

**News and social agent.** Looks for recent leads in news headlines (GDELT), online discussions (Hacker News) and social media posts (Mastodon). It shows what kind of source each lead is, because a post isn't a news report.

**Reddit agent.** Finds Reddit discussions through search engines, because Reddit no longer allows searching without approved access. It only sees short excerpts, not whole threads. It can open outside links that are mentioned in them.

**LinkedIn agent.** Finds public LinkedIn posts, articles and events about innovations and events, through search engines. LinkedIn has no public search and doesn't allow reading its pages, so this only sees what search engines show, which is patchy and often marketing.

**Web search agent.** Searches the web with DuckDuckGo and, when Docker is available, a local [SearXNG](https://docs.searxng.org/) that combines several engines. It sees titles and descriptions, and can open a few of the pages it found.

**Read page agent.** Opens a page that a search found when its description isn't enough, at most 3 per question, and at most twice per search for the search agents. The research server fetches the page and passes on only its text, so nothing on it runs and nothing is downloaded. It refuses addresses on your own network, respects each site's robots rules and doesn't open Reddit or LinkedIn.

**Document agent.** Reads the documents you uploaded in the Documents tab and answers from them, citing the page when it can. It's only available while there are documents.

**Nominatim search and reverse geocoding agents.** Look up places and their coordinates, and the place at a coordinate, in [OpenStreetMap](https://www.openstreetmap.org).

**Ask user and respond.** Always on. The mediator uses them to ask you something back, or to give its answer.

## What you need

- **[Node.js](https://nodejs.org) 22.18 or newer.**
- **[Ollama](https://ollama.com)**, which runs the language models. The two models take about 7 GB of disk space. A graphics card makes answers much faster but isn't required. Not needed if you use the [OpenAI API](#use-the-openai-api-instead-of-ollama) instead.
- **[Git](https://git-scm.com/downloads)**, to download the code.
- **[Docker](https://docs.docker.com/get-started/get-docker/)** (optional): adds the SearXNG search engine for better web search, and lets you run the assistant for others on your network.

It works on Linux, macOS and Windows. Running it in Docker for your network works on Linux.

## Getting started

### 1. Install Node.js

On Linux and macOS, with [nvm](https://github.com/nvm-sh/nvm):

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# Open a new terminal, then:
nvm install 24
```

On Windows, use the installer from [nodejs.org](https://nodejs.org).

Check it with `node --version`. It should show v22.18 or newer, for example:

```text
v24.13.1
```

### 2. Install Ollama and the models

On Linux:

```sh
curl -fsSL https://ollama.com/install.sh | sh
```

On macOS and Windows, download it from [ollama.com/download](https://ollama.com/download) and start it.

Check it with `ollama --version`. Then download the models, or skip this and let `npm start` ask you later:

```sh
ollama pull qwen3.5
ollama pull nomic-embed-text
```

`qwen3.5` answers the questions. `nomic-embed-text` finds the relevant parts of long papers and documents; without it, the arXiv agent reads only abstracts.

You can use other models too. Install one with `ollama pull <name>`, for example `ollama pull llama3.2`, then pick it in Settings, or for a single agent in its settings. The [Ollama library](https://ollama.com/library) lists the models. Larger models answer better, but need more memory and are slower.

<img src="docs/screenshots/models.png" width="320" alt="The Settings tab: the list of themes with Solarized Light chosen, the model list showing qwen3.5:latest with a refresh button, the hint on installing a model with ollama pull, and the general temperature.">

*Settings lists the models installed in Ollama. The refresh button picks up a model you just installed.*

### 3. Install Docker (optional)

On Linux:

```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Then log out and back in, so you can use Docker without `sudo`.

On macOS and Windows, install [Docker Desktop](https://docs.docker.com/desktop/) and start it.

### 4. Download the code

```sh
git clone <the address of this repository>
cd research-assistant
```

### 5. Start it

```sh
npm start
```

You should see something like this, and your browser opens the assistant:

```text
[start] Ollama is already running, and will be left running
Research server listening on http://127.0.0.1:3001
[start] Ready at http://127.0.0.1:3001. Press Ctrl+C to stop.
```

This installs what is missing, builds the application, starts it and opens your browser at http://localhost:3001. If a model is missing, you're asked before it's downloaded. If Docker is available, the first start also downloads SearXNG.

Press Ctrl+C to stop it, along with anything it started.

Options:

| Command | What it does |
|---|---|
| `npm start -- --no-open` | Doesn't open a browser |
| `npm start -- --no-searxng` | Doesn't start SearXNG, so web search uses DuckDuckGo alone |
| `PORT=3002 npm start` | Uses another port |
| `npm run start:dev` | Reloads the page while you change the code |
| `npm run start:openai` | Uses the OpenAI API instead of Ollama, see [Use the OpenAI API instead of Ollama](#use-the-openai-api-instead-of-ollama) |
| `npm start -- --ollama` | Uses Ollama, even if `.env` says `LLM_PROVIDER=openai` |

### 6. Optional: add keys

The Wikipedia agent stays off until it has a key. See [Keys](#keys).

## Keys

Most agents need no key. These two can use one:

| Agent | Key | Where to get it |
|---|---|---|
| Wikipedia | Client ID and client secret, required | [Register an OAuth 2.0 app](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration/propose/oauth2) with a Wikimedia account. Choose the "Client credentials" grant. It's free. |
| arXiv | OpenAlex API key, optional | [openalex.org/settings/api](https://openalex.org/settings/api). It's free and raises the daily limit of searches. |

<img src="docs/screenshots/keys.png" width="320" alt="The Wikipedia agent's settings in the Agents tab: an explanation of how to get a key with a link to register an app, empty fields for the client ID and client secret, and below them the agent's model and temperature, which follow the general settings.">

You can enter them in two ways:

- **In the browser:** open the side menu, then the Agents tab, then the agent. The key is stored only in that browser, and sent only to Wikimedia or OpenAlex.
- **For everyone using your computer:** put them in a `.env` file in the project folder. Everyone who uses the assistant on your computer, also from other devices, then uses your keys, and they come before keys entered in a browser.

  ```sh
  cp .env.example .env
  # Fill in the keys in .env, then restart the assistant.
  ```

  The keys stay on your computer: browsers only get short-lived Wikipedia tokens, and OpenAlex searches are relayed through the research server. Everyone shares their limits, so leave them out where people should use their own keys, such as at work.

`.env` is in `.gitignore`, so it isn't uploaded when you push the code. Never share it.

## Use the OpenAI API instead of Ollama

The assistant can use the OpenAI API, or another service with the same API, instead of Ollama. You choose this when you start it. Ollama isn't needed then.

1. Copy `.env.example` to `.env` if you haven't yet, and fill in:

   ```sh
   LLM_PROVIDER=openai
   OPENAI_API_KEY=sk-...
   ```

2. Start it as usual, with `npm start`, or with `npm run up` for Docker.

To switch for a single start without changing `.env`, use `npm run start:openai` or `npm run up -- --openai`. `--ollama` switches back the same way.

Other settings in `.env`, all optional:

| Setting | What it does | When empty |
|---|---|---|
| `OPENAI_BASE_URL` | Another service with the same API, such as a company gateway, LiteLLM or vLLM. The root of its API, usually ending in `/v1`, without `/chat/completions` | `https://api.openai.com/v1` |
| `OPENAI_MODEL` | The model the assistant starts with | `gpt-4.1` |
| `OPENAI_MODELS` | The models offered in Settings, separated by commas | The chat models the API lists |
| `OPENAI_EMBEDDING_MODEL` | Finds the relevant parts of long papers and documents | `text-embedding-3-small` |

Good to know:

- **Your questions leave your computer.** Questions, and the sources and documents the agents read to answer them, are sent to that API. Its own terms and costs apply.
- **The key stays on the server.** The browser and other devices on your network talk to the research server, which adds the key. They never see it, but everyone who can open the assistant uses your key.
- **Model choices are kept apart.** The models you pick in Settings are remembered separately for Ollama and the OpenAI API, so switching back and forth keeps both.
- **Reasoning models** such as `o3` only accept their own temperature. The assistant notices this and leaves the temperature out for them.

## Run it in Docker for your network

This runs the assistant in Docker on Linux, so others on your local network can use it whenever your computer is on. Ollama keeps running on your computer itself.

1. Install Docker, and Ollama unless you [use the OpenAI API](#use-the-openai-api-instead-of-ollama), as above.
2. Start it, in the project folder:

   ```sh
   npm run up
   ```

   This builds and starts the assistant and SearXNG in the background, waits until the assistant answers and shows its address. Add `-- --openai` to use the OpenAI API. It never starts or stops Ollama: start that yourself, and it warns you when Ollama doesn't answer. It starts again by itself after a restart of your computer.
3. If your firewall is on, allow your network to reach it. For example, with ufw, for a network that uses addresses starting with 192.168.1:

   ```sh
   sudo ufw allow from 192.168.1.0/24 to any port 3001 proto tcp
   ```
4. Find your computer's address with `ip -4 addr`. Others then open `http://<that address>:3001`.

Everyday commands, in the project folder:

| Command | What it does |
|---|---|
| `npm run up` | Builds and starts it, also after the code or `.env` changed |
| `npm run down` | Stops the assistant and SearXNG until you start them again. Ollama keeps running |
| `npm run restart` | Stops and starts it again |
| `npm run logs` | Shows its messages |
| `docker compose ps` | Shows whether it's running |

Without npm, `scripts/up.sh` and `scripts/down.sh` do the same.

Both this and `npm start` use port 3001. While the Docker version runs, `npm start` only opens your browser on it and starts nothing. Stop the Docker version first to use `npm start`.

Things to know:

- **What others can do:** model requests from other devices go through the assistant's server to your Ollama or the OpenAI API, which only allows using models, not downloading, changing or deleting them.
- **No login:** anyone on your network can use the assistant and your model.
- **Not encrypted:** the connection is plain HTTP.
- **Separate browsers:** conversations, documents, keys and settings stay in each person's own browser.
- **One internet connection:** all searches and opened pages come from your connection. Search engines block sooner with several users, and web, Reddit and LinkedIn search go beyond the personal use those services allow.

## Your documents

The Documents tab takes Word (`.docx`), PDF, text and Markdown files, so the model can answer questions about them and reason about them.

<img src="docs/screenshots/document.png" width="800" alt="An uploaded example memo listed in the Documents tab, and an answer about it that cites the memo as source 1.">

*An example memo uploaded in the Documents tab, and an answer that cites it.*

- **Where they go:** files are read in your browser, and their text only goes to your language model, not to the research server.
- **How long they stay:** for the session, so reloading the page clears them. Conversations about them are kept, but to ask more about a document after a reload, upload it again.
- **What can't be read:** scanned PDFs without text, old `.doc` files, and images.
- **Long documents** are read in part: the start, and what fits the question best.

## Your data

- **Questions** go to your own Ollama. If you [use the OpenAI API](#use-the-openai-api-instead-of-ollama), they go to that API instead, along with the sources and documents used to answer them.
- **Searches** go to the sources themselves, directly from your browser or through the research server.
- **Photo searches** for a report go to Wikimedia Commons, only when you save a report with photos on.
- **Keys** you enter in the agent settings are stored only in your browser.
- **Conversations** and their sources are stored only in your browser, until you delete them in the Conversations tab. Someone else using the same browser can see them.
- **Pages** that are opened see a visit from your internet address.

Web search, Reddit and LinkedIn read the result pages of search engines automatically, and some news sources only allow personal use. The research server only does this when it runs on your own computer, or when `PERSONAL_USE_FEEDS=true` is set, as the Docker setup does. Set `PERSONAL_USE_FEEDS=false` to turn them off, and read each source's terms before hosting this for others.

## Check what you find

Every source an agent used gets a number, and the answer puts that number after each statement that comes from it, like [1]. Hover a number to see the passage it is based on, or click or tap it to open the source. The same numbers are on the source labels above the answer.

<img src="docs/screenshots/source.png" width="800" alt="The window of a cited source: when it was first retrieved, a link to open it, the passages that were taken from it, and the answers it was used in.">

*Clicking [1] shows what was taken from the source and where it was used, with a link to the source itself.*

The code checks each cited statement against the text of its source, and shows a warning when:
- **Not found in source:** a statement can't be found in the source it cites.
- **Partly unsourced:** some statements have no source, so they may be the model's own reasoning or knowledge.
- **Unknown source removed:** the model cited a source that wasn't read.
- **Names an unused source:** the answer names a source, like Wikipedia, that wasn't used.
- **No verified source:** nothing in the answer could be traced back to a source.

When a model didn't quote a source exactly, the passages are matched to its answer automatically, and the source says so.

This shows where a statement came from, not that it is right. Read the passages before relying on an answer.

## Save a conversation

The download button next to Send saves the conversation, once it has an answer. It asks what you want to save, and as what:

- **Conversation and sources:** every question and answer, with their warnings, followed by every source that was cited and the passages taken from it.
- **Report:** a short report in the style of a scientific paper, written in full paragraphs: an abstract, 1. Introduction, 2. Method, 3. Findings in a few subsections, 4. Discussion, 5. Conclusion, the references, and the questions asked.
  - **Who writes it:** your general model writes the text, which takes a moment.
  - **What the code writes:** the Method section, which says how many questions were asked, which model answered and which kinds of sources were cited, and the references. They come from the conversation itself, never from the model, so they can't be made up.
  - **Its sources:** statements cite their source by number, like [1], and the code checks every number. A number of a source that wasn't used is removed, and a paragraph in the findings or the conclusion without any source is marked *(no source)*.
  - **Photos:** with *Add photos from Wikimedia Commons* on, the model suggests what a photo could show, and the assistant looks for it on [Wikimedia Commons](https://commons.wikimedia.org), which only has freely licensed and public domain files. A photo is only used when the model, reading its title and description, says it shows the subject, so some reports get none. Each photo is credited with its author and licence, and links to its page. The search words go to Wikimedia.

<img src="docs/screenshots/save.png" width="800" alt="The Save conversation window over an answer about the De Zeven Provinciën-class frigates: a choice between Conversation and sources, and Report, a choice between PDF and Markdown, and a switch to add photos from Wikimedia Commons.">

Choose **PDF** for a document to read, print or share, or **Markdown** for plain text to edit or paste into notes. Both are saved in your downloads, on a phone too. A PDF has its photos inside, so it can be read offline; a Markdown file links to them.

<img src="docs/screenshots/report.png" width="420" alt="The first page of a PDF report on the De Zeven Provinciën-class frigates: a title, a photo of HNLMS De Zeven Provinciën at sea credited to the US Navy, public domain, via Wikimedia Commons, then the Abstract, 1. Introduction and the start of 2. Method, with source numbers in the text.">

*The first page of a real report. The photo of the frigate came from Wikimedia Commons, with its credit underneath. Which photos are found differs from one report to the next, and some reports get none.*

Each answer numbers its sources from [1], so a saved document numbers them again, once for the whole conversation.

## Troubleshooting

**"Ollama can't be reached".** Start Ollama: open the Ollama app, or run `ollama serve`. On Linux it usually runs as a service: `systemctl status ollama`.

**"The OpenAI API refused the key".** Check `OPENAI_API_KEY` in `.env`, then start it again. For Docker: `npm run up`.

**"answered 404" or "answered 405" with the OpenAI API.** The browser always sends its model calls to the research server, at `/ollama/api/chat`, which passes them on to `OPENAI_BASE_URL`. This error means that address isn't the root of the API: it should usually end in `/v1`, like `https://api.openai.com/v1`. The message and the server's log show the full address that was called. Azure OpenAI uses other addresses and isn't supported. After changing `.env`, start it again; for Docker, run `npm run up`.

**A model "isn't offered by the OpenAI API".** Pick another one in Settings, or add it to `OPENAI_MODELS` in `.env`.

**Answers are slow.** The models run on your own computer, so speed depends on it. A graphics card helps a lot. The first question after a start is slower, while the model loads.

**Web search finds little.** DuckDuckGo sometimes blocks automated searches, and the assistant then waits 15 minutes before trying it again. With Docker installed, SearXNG keeps working meanwhile.

**"Port 3001 is in use".** Something else uses that port, maybe the Docker version. Stop it, or use another port: `PORT=3002 npm start`.

**"Permission denied" from Docker.** Run `sudo usermod -aG docker $USER` and log out and in again.

**The Docker version shows an old version.** Rebuild it: `npm run up`.

**The Wikipedia agent can't be turned on.** It needs a key, see [Keys](#keys).

## Updating

```sh
git pull
npm start
```

`npm start` installs and rebuilds what changed. For the Docker version, run `npm run up` after `git pull`.
