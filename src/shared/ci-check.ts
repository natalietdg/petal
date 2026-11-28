// The CI check she copies from Customize › Testing: a GitHub workflow that runs Petal's test guard on pull requests.
// The same text is in resources/ci/README.md (a test keeps them equal). Petal never writes it into a repo.
export const CI_ACTION = 'natalietdg/petal/resources/ci/petal-test-guard@main';

export const CI_WORKFLOW = `# .github/workflows/petal-test-guard.yml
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
      - uses: ${CI_ACTION}
`;
