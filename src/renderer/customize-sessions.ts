// Customize › Organizer opens with these: how many Claude sessions can be open before Petal suggests closing one,
// the reply-finished and remind-again notifications, and whether the Testing loop may send OS notifications.
import { el, isIpcError } from './dom';
import { card, field, note, numberInput, page, save } from './customize-kit';

const MAX_OPEN = { min: 1, max: 50 }; // same range as config-store

export function sessionCards(): HTMLElement[] {
  const { maxOpen } = page.state.config.sessions;
  const input = numberInput(maxOpen, MAX_OPEN.min, MAX_OPEN.max, async (n) => (await save({ sessions: { maxOpen: n } })).sessions.maxOpen);
  const notify = el('input', 'cz-testing-notify');
  Object.assign(notify, { type: 'checkbox', checked: page.state.config.testing.notify });
  notify.addEventListener('change', () => void save({ testing: { notify: notify.checked } }));
  const notifications = card('Testing notifications', field('Notify me when a testing agent needs me, a fix lands or a loop finishes', notify),
    note('Only while no Petal window is in front. The dock badge and the Needs you lane show either way.'));
  return [
    card('Open sessions', field('Limit', input, '1–50 Claude sessions on this Mac'),
      note('Over the limit, the Sessions pill says so and offers to close the oldest idle one. Nothing closes on its own, and busy sessions are never suggested.')),
    attentionCard(),
    notifications,
    releaseTagsCard(),
  ];
}

// The Board's Prod stage: which tags count as a release, per repo with an open session. Kept in ~/.petal/repos/<key>/, never the repo.
function releaseTagsCard(): HTMLElement {
  const rows = el('div', 'cz-release-tags');
  rows.append(note('Looking for repos with open sessions…'));
  void window.pastel.pipeline.tagRepos().then((repos) => {
    if (isIpcError(repos) || !repos.length) { rows.replaceChildren(note('No open session runs in a git repo yet.')); return; }
    rows.replaceChildren(...repos.map(({ repo, name, patterns }) => {
      const input = el('input', 'cz-input cz-release-tags-input');
      Object.assign(input, { type: 'text', value: patterns.join(', '), spellcheck: false });
      input.dataset.repo = repo;
      input.title = repo;
      input.addEventListener('change', async () => {
        const saved = await window.pastel.pipeline.setTags(repo, input.value);
        input.value = isIpcError(saved) ? input.value : saved.join(', ');
      });
      return field(name, input, 'Tags with * as a wildcard, comma separated. Empty puts back v*, release-candidate/*.');
    }));
  });
  return card('Release tags', note('A card on the Board reaches Prod once a release tag contains its commit. Git is read as of your last fetch; Petal never fetches.'), rows);
}

const RENUDGE_CHOICES = [0, 5, 10, 15, 30];

// Two focus aids: a ping when any reply finishes (the response hook's Notify me), and one reminder for a wait left unanswered.
function attentionCard(): HTMLElement {
  const { config } = page.state;
  const replyDone = el('input', 'cz-reply-notify');
  Object.assign(replyDone, { type: 'checkbox', checked: config.responseHook.notify });
  replyDone.addEventListener('change', () => void save({ responseHook: { notify: replyDone.checked } }));
  const again = el('select', 'cz-input cz-renudge');
  for (const minutes of RENUDGE_CHOICES) {
    const option = el('option', null, minutes ? `After ${minutes} minutes` : 'Off');
    option.value = String(minutes);
    again.append(option);
  }
  again.value = String(config.attention.renudgeMinutes);
  again.addEventListener('change', async () => { again.value = String((await save({ attention: { renudgeMinutes: Number(again.value) } })).attention.renudgeMinutes); });
  return card('While you are away',
    field('Notify me when a reply finishes', replyDone, 'The session name and the reply’s first line.'),
    field('Remind me again', again, 'One more notification if something still waits on you while Petal is in the background.'));
}
