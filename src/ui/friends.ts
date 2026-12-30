import type { Account } from '../cloud/account';
import { cleanCode } from '../cloud/peer';
import type { Social } from '../cloud/social';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pageUrl = () => location.origin + location.pathname;

/** Opens the phone's share sheet, or copies the link. Returns what to tell the person. */
export async function share(text: string, url: string): Promise<string> {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: 'Poly Pedal', text, url });
      return '';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    return 'Copied. Paste it to your friend.';
  } catch {
    return url;
  }
}
export const inviteText = 'Ride with me in Poly Pedal:';
export const rideUrl = (id: string) => `${pageUrl()}#ride=${id}`;

interface Hooks {
  look(): string;
  routeName(seed: number): string;
  /** Connected, or signed out. */
  ready(): void;
  signIn(): void;
  /** Start a ride friends can join, or join the one with this id. */
  ride(join?: string): void;
  /** Bring the Friends tab to the front. */
  show(): void;
}

/** The Friends tab, and the connection behind it. */
export class FriendsUI {
  social: Social | null = null;
  private box: HTMLElement;
  private view = '';
  /** From an invite link: a ride to join or a friend to add. */
  private invite = { ride: '', friend: '' };

  constructor(
    private account: Account,
    private hooks: Hooks,
  ) {
    this.box = document.getElementById('friends')!;
    account.watch(() => void this.follow());
    this.readLink();
    window.addEventListener('hashchange', () => this.readLink());
    this.render();
  }

  private readLink() {
    const m = location.hash.match(/^#(ride|friend)=([A-Z2-9]{6,24}|open-ride-\d{4}-\d\d)$/);
    if (!m) return;
    this.invite = { ride: '', friend: '', [m[1]]: m[2] };
    history.replaceState(null, '', location.pathname + location.search);
    this.view = '';
    this.render();
    queueMicrotask(() => this.hooks.show());
  }

  private starting = '';
  private async follow() {
    const user = this.account.user;
    if (this.social && this.social.uid !== user?.uid) {
      this.social.stop();
      this.social = null;
      this.render();
    }
    if (!user || this.social || this.starting === user.uid) return this.render();
    this.starting = user.uid;
    try {
      const { Social } = await import('../cloud/social');
      if (this.account.user?.uid !== user.uid) return;
      this.social = new Social(user.uid, user.name.split(' ')[0], () => this.render());
      this.social.routeName = this.hooks.routeName;
      await this.social.start(this.hooks.look());
    } finally {
      this.starting = '';
      this.render();
    }
  }

  say(text: string, good = false) {
    const m = this.box.querySelector('.account-msg');
    if (!m) return;
    m.textContent = text;
    m.classList.toggle('good', good);
  }

  private el = <T extends HTMLElement>(q: string) => this.box.querySelector<T>(q)!;

  private async act(job: () => Promise<unknown>) {
    this.say('');
    try {
      await job();
    } catch (e) {
      console.warn(e);
      this.say(navigator.onLine ? 'That did not work. Try again in a moment.' : 'No connection. Try again when you are online.');
    }
  }

  render() {
    const s = this.social;
    const dot = document.getElementById('friends-dot');
    dot?.classList.toggle('on', !!s && (s.requests.length > 0 || s.friends.some((f) => f.room)));
    const view = !this.account.user ? (this.account.expected ? 'wait' : 'out') : !s || (!s.ready && !s.problem) ? 'wait' : s.problem ? 'problem' : 'in';
    if (view !== this.view) {
      this.view = view;
      this.hooks.ready();
      if (view === 'in') this.build();
      else this.simple(view);
    }
    if (view === 'in') this.fill(s!);
  }

  private simple(view: string) {
    const invited = this.invite.ride ? 'You are invited to a ride! ' : this.invite.friend ? 'Somebody wants to ride with you! ' : '';
    if (view === 'out') {
      this.box.innerHTML = `<section class="card"><h2>Ride with friends</h2><p class="lead">${invited}Sign in to add friends, see who is online and ride together on the same road.</p><button class="btn primary">Sign in</button></section>`;
      this.el('button').onclick = () => this.hooks.signIn();
    } else if (view === 'wait') this.box.innerHTML = '<p class="hint">Connecting… Friends need an internet connection.</p>';
    else {
      this.box.innerHTML = '<p class="hint">Friends could not be loaded. Everything else works as usual.</p><button class="btn">Try again</button>';
      this.el('button').onclick = () => {
        this.social?.stop();
        this.social = null;
        void this.follow();
      };
    }
  }

  private build() {
    this.box.innerHTML = `
      <div class="invited"></div>
      <section class="card requests"></section>
      <section class="card">
        <h2>Friends</h2>
        <div class="friend-list"></div>
        <button id="ride-friends" class="btn primary">👥 Start a ride friends can join</button>
      </section>
      <section class="card">
        <h2>Add a friend</h2>
        <form class="add-friend"><input id="friend-code" placeholder="Friend code" aria-label="Friend code" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn primary">Add</button></form>
        <p class="account-msg" role="status"></p>
        <div class="my-code"><span>Your code<b></b></span><button id="share-code" class="btn">Share</button></div>
      </section>
      <section class="card">
        <h2>Your rider name</h2>
        <form class="my-name"><input id="rider-name" maxlength="24" aria-label="Rider name" autocomplete="nickname"><button class="btn">Save</button></form>
        <p class="hint">Friends see your rider name, bike and kit, and when you are online. In a shared ride, everyone there sees your name, bike, kit, speed and power. Weight, FTP, email and ride history stay private.</p>
      </section>`;
    this.el('#ride-friends').onclick = () => this.hooks.ride();
    this.el('#share-code').onclick = async () => {
      const s = this.social!;
      this.say(await share(`Add me in Poly Pedal, my friend code is ${s.code}:`, `${pageUrl()}#friend=${s.code}`), true);
    };
    const code = this.el<HTMLInputElement>('#friend-code');
    this.el<HTMLFormElement>('.add-friend').onsubmit = (e) => {
      e.preventDefault();
      const c = cleanCode(code.value);
      if (!c) return this.say('A friend code has 6 letters and numbers, like K7PMQ4.');
      void this.act(async () => {
        const r = await this.social!.add(c);
        if (r === 'sent' || r === 'friends') code.value = '';
        const text = { sent: 'Request sent. They will show up here once they accept.', friends: 'You are now friends!', already: 'You are already friends.', self: 'That is your own code. Share it with a friend.', unknown: 'Nobody has that code. Check it and try again.' }[r];
        this.say(text, r === 'sent' || r === 'friends');
      });
    };
    const name = this.el<HTMLInputElement>('#rider-name');
    name.value = this.social!.name;
    this.el<HTMLFormElement>('.my-name').onsubmit = (e) => {
      e.preventDefault();
      void this.act(async () => {
        await this.social!.rename(name.value);
        name.value = this.social!.name;
        name.blur();
        this.say('Name saved.', true);
      });
    };
    if (this.invite.friend) {
      code.value = this.invite.friend;
      this.invite.friend = '';
      this.say('Tap Add to send a friend request.', true);
    }
  }

  private fill(s: Social) {
    this.el('.my-code b').textContent = s.code;
    const inv = this.el('.invited');
    inv.innerHTML = this.invite.ride ? '<section class="card"><h2>You are invited to a ride</h2><button class="btn primary">Join the ride</button></section>' : '';
    if (this.invite.ride)
      inv.querySelector('button')!.onclick = () => {
        this.hooks.ride(this.invite.ride);
        this.invite.ride = '';
        this.render();
      };
    const req = this.el('.requests');
    req.classList.toggle('hidden', !s.requests.length);
    req.innerHTML = `<h2>Friend requests</h2>${s.requests.map((r) => `<div class="friend"><b>${esc(r.name)}</b><button class="btn small primary">Accept</button><button class="btn small">Decline</button></div>`).join('')}`;
    req.querySelectorAll('.friend').forEach((row, i) => {
      const [yes, no] = row.querySelectorAll('button');
      const { uid } = s.requests[i];
      yes.onclick = () => void this.act(() => s.accept(uid));
      no.onclick = () => void this.act(() => s.decline(uid));
    });
    const list = this.el('.friend-list');
    list.innerHTML = s.friends.length
      ? s.friends
          .map((f) => `<div class="friend"><i class="tab-dot${f.online ? ' on' : ''}"></i><span><b>${esc(f.name)}</b><small>${f.room ? `Riding ${esc(f.route)}` : f.online ? 'Online' : 'Offline'}</small></span>${f.room ? '<button class="btn small primary join">Join</button>' : ''}<button class="drop" aria-label="Remove ${esc(f.name)}">✕</button></div>`)
          .join('')
      : '<p class="hint">No friends yet. Share your code, or add theirs below.</p>';
    list.querySelectorAll('.friend').forEach((row, i) => {
      const f = s.friends[i];
      const join = row.querySelector<HTMLButtonElement>('.join');
      if (join) join.onclick = () => this.hooks.ride(f.room);
      row.querySelector<HTMLButtonElement>('.drop')!.onclick = () => {
        if (confirm(`Remove ${f.name} from your friends?`)) void this.act(() => s.unfriend(f.uid));
      };
    });
  }
}
