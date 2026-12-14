# Contributing

Thank you for your interest. Issues and pull requests are welcome.

## The rules the score keeps

- **Transparency:** every point traces to an explicit, inspectable rule. No black-box scoring.
- **Consistency:** the same inputs (and read date) always give the same score: no randomness, clock or network in `scoring-engine/`.
- **Every number has a source:** a new benchmark, threshold, weight or cap comes with its source, date and method in the pull request.
- **Ratings are never inputs or tuning targets.** A change is never made to move one company toward its rating.
- **Missing is shown, never guessed.** The Filed score never changes; adjustments make an Adjusted score.

## Changes to the score

A change that moves any score is accepted only when it fixes a defect (a wrong field, a wrong sign, a cliff, a path where better inputs give a lower score, a wrong industry), or simplifies the model, and passes Keen's look-back test against real outcomes. The look-back's data is not in this repository, so the maintainer runs it before merging; please describe the change, its reason and the companies you expect it to move.

## Everything else

Fixes to the statement readers, the app, the API, the documentation and the tests are welcome directly. Run `npm test` before opening a pull request; fixtures are recorded or synthetic, and no test makes a live call.
