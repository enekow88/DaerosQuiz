# The lunch game's questions on the big screen

Players found questions hard to read ("kind of question, who it's about and the question itself, all at once") and
couldn't always find the answer at the reveal. The redesign (`client/src/live/Party.tsx`) follows two books:
Steve Krug, *Don't Make Me Think* (K) and Jenifer Tidwell, *Designing Interfaces* (T).

| What was wrong | Rule | Now |
|---|---|---|
| Kind, person and question were one sentence, one size, one colour | A clear visual hierarchy (K3, T4) | Three levels: a coloured label, the person (face and name, gold), the question alone in white |
| "Question 1" twice, "0 of 15 answered" next to faces that show it, a list of 15 names nobody picks on the TV | Omit needless words, cut the noise (K3, K5) | Each thing said once |
| The answer was one tile of four, as strong as the vote count, the banner and the figures | Few focal points (T4, "visual flow"); Center Stage (T4) | One green box in the middle, twice as big as anything else |
| It moved with the kind of question and the length of its text | Visual Framework (T4), spatial memory (T1) | Fixed bands: label, question, answer, votes, consequence, everyone |
| The right answer took the option's colour: a red box looked wrong | Conventions (K3); never colour alone (K6, T11) | Always green, with ✓ and the word; the phone's shape and colour go inside |
| Up to three lines of consequences at once | Few focal points (T4) | One: the duel's point, else who fooled the room, else the bets |
| Emojis flew over the text | Noise (K3) | They pass behind it |

Phones have the same three levels. Other kinds of question, and games without avatars, look as before.

## Everyone at the same screen

It's a game for one room: the TV is where things happen and the phone is the controller.

- At a reveal the phone says "Look at the TV" until the big screen has told it, then shows only its owner's result. It
  never gives away who won, an award or the standings before the TV does (`tvFirstMs` in `Play.tsx`).
- Whoever the answer is about stands full size beside it; in the row of everyone, the two or three who are news grow.
- Over the lava, those out go to a small group at the side and those left grow as they get fewer.
- In the lobby, each arrival is shown big for a moment.

## What the commentators say, and when

A comment lasts about ten seconds, so a second one about the same screen comes when everyone has moved on
(`client/src/live/broadcast.ts`, `nextUp` in particular):

- One moment, one comment: the most important; among equals, whoever has been named least.
- Old news isn't told: a reaction starts within four seconds of what it's about, or not at all. What carries the game
  (questions read aloud, rules, breaks, the podium) always is.
- Several at once are told together: falls, revivals, arrivals.
- On the podium the picture waits for the voice: each step rises as they start on it.
