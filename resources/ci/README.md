# Petal test guard in CI

The test lock, as a pull request check. It compares the test files and runner config a pull request changes against its base branch, and fails when any of them got weaker.

It reports, per file:

- a deleted test file, a test moved out of the test folders
- an added skip (`.skip`, `.todo`, `skipIf`, `xit`, `@pytest.mark.skip` and the like) or `.only`
- fewer tests or fewer assertions
- a strict matcher swapped for a loose one (`toBe` to `toBeDefined`, `toThrow("x")` to `toThrow()`)
- an assertion that compares a value with itself
- a changed expected value
- a rewritten snapshot
- runner config that weakens: added retries, more ignored tests, `passWithNoTests`, `forbidOnly: false`, a changed reporter, a test script that can't fail

The rules are the ones Petal's lock uses on your Mac (`src/shared/test-lock.ts`, `src/shared/test-config-guard.ts`), so CI and Petal agree.

## Add it to a repo

Copy this into `.github/workflows/petal-test-guard.yml` in your repo. Petal's Customize › Testing › Copy CI check copies the same text. Petal never writes it for you.

```yaml
# .github/workflows/petal-test-guard.yml
name: Petal test guard
on: pull_request
permissions:
  contents: read
jobs:
  test-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: natalietdg/petal/resources/ci/petal-test-guard@main
```

`fetch-depth: 0` matters: the check needs the base branch's history to find where the pull request started.

If the Petal repo is private, GitHub only lets your other repos use the action after you allow it: Petal repo › Settings › Actions › General › Access.

Inputs, all optional: `base` (default: the pull request's base branch), `head` (default `HEAD`), `junit` (where to write a JUnit report, default `petal-test-guard.junit.xml`; empty writes none).

## Run it by hand

Node 22.18 or newer (it loads Petal's TypeScript rules directly):

```sh
node --no-warnings scripts/petal-test-guard.mjs --base origin/main --head HEAD
node --no-warnings scripts/petal-test-guard.mjs --base origin/main --json
node --no-warnings scripts/petal-test-guard.mjs --base origin/main --junit > guard.junit.xml
```

Exit 0: nothing got weaker. 1: something did. 2: bad arguments or a ref git can't find.
