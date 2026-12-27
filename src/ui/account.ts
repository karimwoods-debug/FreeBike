import type { Account, Firebase } from '../cloud/account';

const G = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#ea4335" d="M24 9.500c3.500 0 6.700 1.200 9.200 3.600l6.900-6.900C35.900 2.400 30.500 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500z"/><path fill="#4285f4" d="M47 24.500c0-1.600-.2-3.100-.4-4.500H24v9h12.900c-.6 3-2.300 5.500-4.800 7.200l7.700 6C44.400 38 47 31.900 47 24.500z"/><path fill="#fbbc05" d="M10.500 28.600a14.500 14.500 0 0 1 0-9.200l-8-6.200a24 24 0 0 0 0 21.600z"/><path fill="#34a853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z"/></svg>';

/** Firebase error codes in words. '' = nothing worth saying (the person closed the window). */
export function explain(e: unknown): string {
  const code = String((e as { code?: string })?.code ?? '').replace('auth/', '');
  switch (code) {
    case 'popup-closed-by-user':
    case 'cancelled-popup-request':
    case 'user-cancelled':
      return '';
    case 'popup-blocked':
      return 'Your browser blocked the Google window. Allow pop-ups for this page, then try again.';
    case 'invalid-credential':
    case 'invalid-login-credentials':
    case 'wrong-password':
    case 'user-not-found':
      return 'Wrong email or password. If you joined with Google, use the Google button.';
    case 'email-already-in-use':
      return 'That email already has an account. Sign in instead, or use the Google button.';
    case 'weak-password':
    case 'password-does-not-meet-requirements':
      return 'That password is too weak. Use at least 6 characters.';
    case 'invalid-email':
    case 'missing-email':
      return 'That email address does not look right.';
    case 'too-many-requests':
      return 'Too many tries. Wait a few minutes, then try again.';
    case 'network-request-failed':
      return 'No connection. You can keep riding, and sign in when you are online.';
    case 'requires-recent-login':
      return 'To be sure it is you: sign out, sign in again, then delete.';
    case 'user-disabled':
      return 'This account has been switched off.';
  }
  return 'That did not work. Check your connection and try again.';
}

/** The account button in the top bar and its window. */
export class AccountUI {
  private root = document.createElement('div');
  private box = document.createElement('div');
  private mode: 'in' | 'up' = 'in';
  private fb: Firebase | null = null;
  private asked = false;

  constructor(
    private account: Account,
    private button: HTMLElement,
  ) {
    this.root.id = 'account';
    this.root.className = 'screen overlay hidden';
    this.box.className = 'card center account-card';
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-label', 'Account');
    this.root.append(this.box);
    document.body.append(this.root);
    this.root.onclick = (e) => {
      if (e.target === this.root) this.close();
    };
    button.onclick = () => this.open();
    account.onChange = () => this.changed();
    this.changed();
  }

  get isOpen() {
    return !this.root.classList.contains('hidden');
  }

  open() {
    this.root.classList.remove('hidden');
    this.asked = false;
    this.render();
    if (!this.fb) {
      this.account.connect().then(
        (fb) => {
          this.fb = fb;
          this.render();
        },
        () => this.say('Accounts need an internet connection. You can keep riding without one.'),
      );
    }
  }

  close() {
    this.root.classList.add('hidden');
  }

  private shown = '';
  private changed() {
    const { user, expected } = this.account;
    this.button.classList.toggle('on', !!user || expected);
    const label = user ? `Account: ${user.name}` : 'Sign in';
    this.button.title = label;
    this.button.setAttribute('aria-label', label);
    this.button.querySelector('span')!.textContent = user ? user.name[0].toUpperCase() : '';
    if (!this.isOpen) return;
    // Only redraw for a different person, so nobody loses what they are typing.
    if (this.shown !== (user?.uid ?? '')) this.render();
    else this.renderSync();
  }

  private el = <T extends HTMLElement>(q: string) => this.box.querySelector<T>(q)!;

  private say(text: string, good = false) {
    const m = this.box.querySelector('.account-msg');
    if (!m) return;
    m.textContent = text;
    m.classList.toggle('good', good);
  }

  private async act(job: (fb: Firebase) => Promise<unknown>, done?: string) {
    if (!this.fb) return;
    this.say('');
    this.box.classList.add('working');
    try {
      await job(this.fb);
      if (done) this.say(done, true);
    } catch (e) {
      this.say(explain(e));
    } finally {
      this.box.classList.remove('working');
    }
  }

  private render() {
    this.shown = this.account.user?.uid ?? '';
    if (this.account.user) this.renderUser();
    else this.renderSignIn();
    this.box.querySelectorAll<HTMLButtonElement>('.account-close').forEach((b) => (b.onclick = () => this.close()));
  }

  private renderSignIn() {
    const up = this.mode === 'up';
    const typed = { email: this.box.querySelector<HTMLInputElement>('[name=email]')?.value ?? '', name: this.box.querySelector<HTMLInputElement>('[name=name]')?.value ?? '' };
    this.box.innerHTML = `
      <button class="account-close" aria-label="Close">✕</button>
      <h2>${up ? 'Create account' : 'Sign in'}</h2>
      <p class="hint">Keep your credits, bikes, ride history and rider settings (including weight and FTP) safe online, and pick up on any device. Only you can see them.</p>
      <button id="acc-google" class="btn google">${G} Continue with Google</button>
      <div class="or"><span>or use email</span></div>
      <form novalidate>
        ${up ? '<label>Rider name<input name="name" autocomplete="nickname" maxlength="24" required></label>' : ''}
        <label>Email<input name="email" type="email" autocomplete="email" required></label>
        <label>Password<input name="password" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="6" required></label>
        <p class="account-msg" role="status"></p>
        <button class="btn primary">${up ? 'Create account' : 'Sign in'}</button>
      </form>
      <div class="account-links"><button id="acc-mode">${up ? 'I already have an account' : 'Create an account'}</button>${up ? '' : '<button id="acc-forgot">Forgot password?</button>'}</div>
      <p class="hint">No account needed: without one, everything stays on this device.</p>`;
    const form = this.el<HTMLFormElement>('form');
    const val = (n: string) => this.box.querySelector<HTMLInputElement>(`[name=${n}]`)?.value.trim() ?? '';
    this.el<HTMLInputElement>('[name=email]').value = typed.email;
    if (up) this.el<HTMLInputElement>('[name=name]').value = typed.name;
    for (const b of this.box.querySelectorAll<HTMLButtonElement>('#acc-google, form button')) b.disabled = !this.fb;
    if (!this.fb) this.say('Connecting…', true);
    this.el('#acc-google').onclick = () => void this.act((fb) => fb.google());
    this.el('#acc-mode').onclick = () => {
      this.mode = up ? 'in' : 'up';
      this.render();
    };
    if (!up)
      this.el('#acc-forgot').onclick = () => {
        if (!val('email')) return this.say('Type your email above first.');
        void this.act((fb) => fb.resetPassword(val('email')), 'If that email has an account, a reset link is on its way. Check spam too.');
      };
    form.onsubmit = (e) => {
      e.preventDefault();
      const password = this.el<HTMLInputElement>('[name=password]').value;
      if (up && !val('name')) return this.say('Pick a rider name.');
      if (!val('email') || !password) return this.say('Fill in your email and password.');
      void this.act(async (fb) => {
        if (!up) return fb.signIn(val('email'), password);
        const name = val('name');
        await fb.signUp(val('email'), password, name);
        this.account.user = fb.currentUser();
        this.render();
        this.changed();
      });
    };
  }

  private renderUser() {
    const u = this.account.user!;
    this.box.innerHTML = `
      <button class="account-close" aria-label="Close">✕</button>
      <h2 class="account-name"></h2>
      <p class="hint account-email"></p>
      <p class="account-sync" role="status"></p>
      <p class="account-msg" role="status"></p>
      <div class="pause-buttons">
        <button id="acc-sync" class="btn primary">Save online now</button>
        <button id="acc-out" class="btn">Sign out</button>
      </div>
      <p class="hint">Signing out keeps your progress on this device.</p>
      <div class="account-links"><button id="acc-delete">Delete account and online data</button></div>`;
    this.el('.account-name').textContent = u.name;
    this.el('.account-email').textContent = u.email;
    this.el('#acc-sync').onclick = () => void this.account.syncNow();
    this.el('#acc-out').onclick = () => void this.act(() => this.account.signOut());
    this.el('#acc-delete').onclick = () => {
      if (!this.asked) {
        this.asked = true;
        this.el('#acc-delete').textContent = 'Really delete? Tap again. This cannot be undone.';
        return;
      }
      void this.act(() => this.account.deleteAccount());
    };
    this.renderSync();
  }

  private renderSync() {
    const el = this.box.querySelector('.account-sync');
    if (!el) return;
    const { sync, problem } = this.account;
    el.textContent = { idle: '', syncing: 'Saving…', saved: '✓ Everything is saved online', waiting: 'No connection. Saved on this device, goes online later.', failed: problem }[sync];
    el.classList.toggle('good', sync === 'saved');
    this.el<HTMLButtonElement>('#acc-sync').disabled = sync === 'syncing';
  }
}
