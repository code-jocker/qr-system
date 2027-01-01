import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { homeForRole, escapeHtml } from '../../lib/format.js';
import { ic, logoSvg } from '../../lib/icons.js';
import { toast, setButtonLoading, inlineAlert } from '../../components/ui.js';

export default function invitePage({ root, params, navigate }) {
  const token = params.token || '';
  let fatal = '';

  const shell = (content) => {
    root.innerHTML = `
      <div class="flex min-h-screen items-center justify-center bg-bg bg-grid px-4 py-10">
        <div class="w-full max-w-md animate-slide-up">
          <a href="/login" class="mb-6 flex items-center justify-center gap-2.5">
            ${logoSvg(36)}
            <span class="text-lg font-extrabold tracking-tight text-ink">RESTROFLOW</span>
          </a>
          <div class="card card-pad">${content}</div>
          <p class="mt-5 text-center text-xs text-muted">Already have an account? <a href="/login" class="link">Sign in</a></p>
        </div>
      </div>
    `;
  };

  if (!token || token.length < 20) {
    shell(`
      <div class="text-center">
        <div class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-danger-soft text-danger-strong">${ic('AlertCircle', 'h-6 w-6')}</div>
        <h1 class="text-lg font-bold text-ink">Invitation link is incomplete</h1>
        <p class="mt-2 text-sm text-muted">Ask your manager to send you a new invitation link.</p>
        <a href="/login" class="btn-secondary mt-5 w-full">Go to sign in</a>
      </div>
    `);
    return () => {};
  }

  shell(`
    <div class="mb-5">
      <div class="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-soft text-primary-strong">${ic('UserPlus', 'h-6 w-6')}</div>
      <h1 class="text-xl font-bold tracking-tight text-ink">Join your restaurant team</h1>
      <p class="mt-1.5 text-sm text-muted">Create your staff account. Your manager has already assigned your role and branches.</p>
    </div>
    <div id="invite-alert" class="mb-4 hidden"></div>
    <form id="invite-form" class="space-y-4" novalidate>
      <div>
        <label class="label" for="invite-name">Full name</label>
        <input id="invite-name" name="name" type="text" autocomplete="name" required maxlength="120" class="input" placeholder="e.g. Alex Mugisha" />
      </div>
      <div>
        <label class="label" for="invite-password">Create password</label>
        <input id="invite-password" name="password" type="password" autocomplete="new-password" required minlength="8" class="input" placeholder="At least 8 characters" />
        <p class="hint">Use at least 8 characters. You will use this email and password to sign in.</p>
      </div>
      <div>
        <label class="label" for="invite-confirm">Confirm password</label>
        <input id="invite-confirm" name="confirm" type="password" autocomplete="new-password" required class="input" placeholder="Repeat your password" />
      </div>
      <button type="submit" id="invite-submit" class="btn-primary btn-lg w-full">${ic('CheckCircle2', 'h-4 w-4')}Create my account</button>
    </form>
  `);

  const form = root.querySelector('#invite-form');
  const alertBox = root.querySelector('#invite-alert');
  const submit = root.querySelector('#invite-submit');

  const showAlert = (message, type = 'danger') => {
    alertBox.classList.remove('hidden');
    alertBox.innerHTML = inlineAlert(escapeHtml(message), type);
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alertBox.classList.add('hidden');
    const name = form.name.value.trim();
    const password = form.password.value;
    const confirm = form.confirm.value;
    if (!name) return showAlert('Enter your full name.');
    if (password.length < 8) return showAlert('Password must be at least 8 characters long.');
    if (password !== confirm) return showAlert('Passwords do not match.');

    submit.dataset.loadingLabel = 'Creating account…';
    setButtonLoading(submit, true);
    try {
      const res = await api.post('/auth/invitations/accept', { token, name, password }, { auth: false });
      store.setSession({ token: res.token, ...res, scope: 'staff' });
      toast('Your account is ready. Welcome aboard!', 'success');
      navigate(homeForRole(res.user.role));
    } catch (err) {
      setButtonLoading(submit, false);
      showAlert(errorMessage(err));
      if (['INVITATION_INVALID', 'ACCOUNT_EXISTS'].includes(err?.code)) {
        fatal = err.code;
      }
    }
  });

  form.name.focus({ preventScroll: true });
  return () => {
    void fatal;
  };
}
