// Customize › Testing: the CI check, a workflow she copies into her repo herself. Petal never writes into a repo's .github.
import { el } from './dom';
import { actionButton, card, note } from './customize-kit';
import { CI_WORKFLOW } from '../shared/ci-check';

export function renderTesting(): HTMLElement[] {
  const status = note('', 'cz-note cz-ci-status');
  status.setAttribute('role', 'status');
  const copy = actionButton('Copy CI check', async () => {
    const copied = await navigator.clipboard.writeText(CI_WORKFLOW).then(() => true, () => false);
    status.textContent = copied ? 'Copied. Paste it into .github/workflows/petal-test-guard.yml in your repo.' : 'Couldn’t copy. Select the text below and copy it.';
  });
  copy.classList.add('cz-copy-ci');
  const pre = el('pre', 'cz-pre cz-ci-workflow');
  pre.append(el('code', null, CI_WORKFLOW));
  return [card('CI check',
    note('The test lock as a pull request check. It fails a pull request that deletes, skips or weakens a test, or loosens runner config, with the same rules Petal uses here.'),
    copy, status, pre,
    note('Petal doesn’t add it to your repo or push anything. Paste it yourself, then commit it when you’re ready.'))];
}
