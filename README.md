# The Christmas Trivia Show

A Christmas trivia game for the living room. It is a plain static site: no build step, no server, no database. Everything it needs, fonts included, is in this repository.

**Play it:** https://michaelinman28.github.io/christmas_trivia/

## How to play

**Game Show** is for a room full of people. Put the page on the TV, split into one to six teams, and take turns picking a category and a level from the board. Easy questions are worth 100, Medium 200 and Hard 300. One tile hides Santa's Double, and an optional final round is worth 500 to every team that gets it right. One person hosts and clicks the answer each team calls out; a misclick can be flipped before moving on. The game is saved in the browser as it goes, so a refresh will not lose it.

**Quick Quiz** is for one player: choose categories, levels and a length, then race the timer. Fast answers earn bonus points.

Keyboard: `1`-`4` or `A`-`D` choose an answer, `Enter` continues.

## Questions

There are 124 questions across five categories and three levels. Questions already played on a device are held back until the rest have been used, so repeat games feel fresh.

- `questions.js` holds the built-in set.
- `packs/` holds add-on packs. Every file listed in `packs/index.json` is loaded automatically.

A question looks like this. The first answer is the correct one; the game shuffles them.

```json
{ "cat": "movies", "d": 1, "q": "What color is the Grinch?", "a": ["Green", "Red", "Blue", "Purple"], "fact": "Shown after the answer." }
```

`cat` is one of `movies`, `music`, `history`, `food`, `world`. `d` is the level: 1 easy, 2 medium, 3 hard.

### Adding new questions with AI

There are two ways, and neither needs a database.

1. **In the game, on one device.** Choose "Add new questions" on the start screen. Copy the ready-made prompt into any AI assistant, paste its reply back, and the questions are checked and saved in that browser.
2. **For everyone, automatically.** The workflow in `.github/workflows/new-questions.yml` asks Claude for a new pack and commits it to `packs/`. To turn it on, add a repository secret named `ANTHROPIC_API_KEY` (Settings, Secrets and variables, Actions). It then runs on the 1st and 15th of November and December, and can be run by hand from the Actions tab. To choose a model, set a repository variable named `ANTHROPIC_MODEL`.

Both routes build an accuracy check into the request: the assistant is told to verify each answer, make sure no wrong answer could also be right, and drop anything it is unsure of. The workflow goes further and sends the finished pack back for a separate fact check, keeping only the questions that pass. AI can still get facts wrong, so read through a new pack before game night and delete anything doubtful.

## Running it locally

Open `index.html` in a browser. Add-on packs only load when the site is served over http, for example with `python3 -m http.server`.

## Credits

Fonts are Fraunces and Outfit, both under the SIL Open Font License.
