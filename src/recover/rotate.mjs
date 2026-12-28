// How to make a stolen copy of each kind of key stop working, and in what order.
//
// reach says what there is to take, and what to do about it on a quiet day (a passphrase,
// the system credential store). This file answers the other question, for the day
// something was taken: where is this key cancelled, so that a copy is worth nothing?
// Signing out on the machine is often not the answer. Many "logout" commands delete the
// local copy and leave the key valid, so each entry names the place where the key is
// cancelled at the service that issued it. A command is said to cancel a key there only
// where the service's own documentation says so.
//
// The entries were checked against each service's documentation on 28 December 2026.
// Where that documentation is silent, the entry says what to do without claiming what a
// command does. Menus get renamed: when an entry no longer matches the service, the
// service is right, and the entry needs a fix.
//
// The order is a judgement, and the plan says so: what cannot be undone first, then what
// reaches other people, then what costs money or holds data.

/** In the order they are worked through. A store belongs to the first tier that claims it. */
export const TIERS = [
  { id: 'funds', title: 'Funds first', why: 'A transfer out of a wallet cannot be called back.', stores: ['wallet-files', 'wallet-extensions'] },
  {
    id: 'identity',
    title: 'Then what lets someone push code or publish packages as you',
    why: 'It reaches other people: a stolen token is used to publish a malicious update under your name.',
    groups: ['code', 'publish'],
  },
  {
    id: 'browser',
    title: 'Then the accounts you are signed in to in a browser',
    why: 'A copied session works without the password and without the second step, and your email account resets every other password.',
    groups: ['browser'],
  },
  { id: 'cloud', title: 'Then cloud and hosting accounts', why: 'They hold data, and what runs in them is billed to you.', groups: ['cloud'] },
  { id: 'ai', title: 'Then AI accounts', why: 'They are billed to you, and some hold your conversations and files.', groups: ['ai'] },
  { id: 'rest', title: 'Then databases, and keys written in plain text', why: 'Each one belongs to a service of its own: go through them one by one.', groups: ['data', 'plain'] },
];

/** The position in TIERS of the tier a store belongs to. Anything unplaced goes last. */
export function tierOf(store) {
  const i = TIERS.findIndex((t) => (t.stores ?? []).includes(store.id) || (t.groups ?? []).includes(store.group));
  return i === -1 ? TIERS.length - 1 : i;
}

/** Google's own page for a compromised sign-in of its command-line tools starts here. */
const GOOGLE_APPS = 'In that Google Account, open the list of third-party apps and services with access to it (myaccount.google.com/permissions)';

const WALLET_PASSWORD = 'a copy can be guessed at for as long as it takes, and a program running as you can record the password as you type it.';

/**
 * By store id (see ../reach/stores.mjs and ../reach/index.mjs).
 * `how`: what to do when the store can be used as it is.
 * `protectedNote`: said first when the store has some protection, when that protection does
 *   not help against a program that ran as the user. `how` still applies.
 * `protected`: said instead of `how` when the protection changes what there is to do.
 */
export const ROTATE = {
  // --- code and servers
  ssh: {
    how: "Make new keys (ssh-keygen -t ed25519, with a passphrase). Everywhere an old key was accepted, add the new public key and remove the old one: on GitHub under SSH and GPG keys, on GitLab under SSH keys, in a repository's deploy keys, on a server in ~/.ssh/authorized_keys. Deleting a key file here does not stop a copy of it from working.",
    protected:
      'These keys have a passphrase, so a copied file is not enough by itself. Replace them as well if the machine was compromised while you were using it: a program running as you can use a key that is loaded in ssh-agent, and can record a passphrase as it is typed. Replacing means new keys, the new public key added on every server and git host, and the old one removed there.',
  },
  'git-credentials': {
    how: 'Each line is a login for a git host. Delete each token at the host that issued it (on GitHub: Settings, Developer settings, Personal access tokens), or change that password. Then delete this file and sign in again through a credential helper.',
  },
  'github-cli': {
    how: 'On github.com: Settings, Applications, Authorized OAuth Apps, GitHub CLI, Revoke. That cancels every token the tool was given, wherever a copy is. A token you made yourself is deleted under Settings, Developer settings, Personal access tokens. Recent versions of gh auth logout also cancel the tool\'s own token at GitHub, but older ones only delete this copy, and none cancels a token you made yourself. Afterwards read your security log (Settings, Security log) for keys and tokens you did not add.',
    protectedNote: 'The token is in the system credential store, where a program running as you can still ask for it.',
  },
  'gitlab-cli': {
    how: 'In GitLab, under Edit profile: revoke the token under Personal access tokens or, if you signed in through the browser, the entry under Applications, Authorized applications. Then glab auth login. glab auth logout removes the copy on this machine.',
  },
  netrc: { how: 'Change the password or token of every host listed in the file, at that host. Put the new one back in the file only if you still need it there.' },

  // --- cloud and hosting
  aws: {
    how: 'For each profile with access keys: in the AWS console, IAM, Users, the user, Security credentials. Create a new access key, deactivate the old one, and delete it once nothing depends on it. Read CloudTrail for what the old key was used for. A sign-in through IAM Identity Center is ended in the AWS access portal, under Security, Active sessions; role sessions that had already started run until they expire, unless an administrator revokes them.',
  },
  gcloud: {
    how: `${GOOGLE_APPS} and remove Google Cloud CLI (it can be listed as Google Cloud SDK) and Google Auth Library. That ends the saved sign-ins wherever they were copied to. Then gcloud auth login. If the application default credentials are a service-account key, disable and then delete that key in the Cloud console (IAM, Service accounts, the account, Keys) and make a new one.`,
  },
  azure: {
    how: 'Do not count on az logout: Microsoft does not say that it ends the sign-in anywhere but here. To end it, use "Sign out everywhere" on your work account\'s My Account page, or have an administrator use Revoke sessions for the user in Microsoft Entra ID. A token that was already issued can keep working for about an hour. Replace the secret of any service principal saved here (App registrations, Certificates & secrets). Then az login.',
    protectedNote: 'These tokens are encrypted for your Windows account, which a program running as you can undo.',
  },
  kubernetes: {
    how: "A token in this file is replaced where it was issued: a service-account token by deleting its Secret, or the service account itself, in the cluster; a cloud provider's token by changing that sign-in. A client certificate cannot be cancelled one by one: ask whoever runs the cluster to take away that user's permissions, or to renew the cluster's certificates.",
    protected: 'No token is written in this file: sign-in goes through the helper or the key file it names. Change that sign-in instead, which is usually your cloud account (AWS, Google Cloud or Azure in this list).',
  },
  docker: {
    how: 'For Docker Hub: in your account settings, under Personal access tokens, delete the token and make a new one, or change the password if that is what was saved. For another registry, revoke the token at that registry. Then docker login. docker logout removes this copy; Docker does not say that it cancels anything at the registry.',
    protectedNote: 'These logins are in the system credential store, where a program running as you can still ask for them.',
  },
  terraform: {
    how: 'In HCP Terraform, under Account settings, Tokens: delete the token, then terraform login for a new one. terraform logout removes this copy and leaves the token valid. State files often hold other credentials: treat what yours contain as readable too.',
  },
  pulumi: {
    how: 'In Pulumi Cloud, under Personal access tokens in your user menu: delete the token, then pulumi login. pulumi logout deletes the copy on this machine. Whoever held it could read the secrets of your stacks: change the ones that matter.',
  },
  vercel: {
    how: "In your Vercel account settings, under Tokens: delete the token this machine used and any you do not recognise (or vercel tokens list, then vercel tokens revoke). If the sign-in made by vercel login is not listed there, run vercel logout: Vercel says it cancels the sign-in on its side when it can. Then vercel login. Whoever held it could read your projects' environment variables: change the secrets among them.",
  },
  netlify: {
    how: 'In your Netlify user settings, under Applications: revoke access for Netlify CLI under Authorized applications, and delete any personal access token you saved here. Then netlify login.',
  },
  fly: {
    how: 'Run fly auth logout: it cancels the token made by fly auth login at Fly.io as well as here, and fails, keeping the token, when it could not. Tokens made with fly tokens create are revoked in the dashboard, under Tokens of the app or the organization, or with fly tokens revoke. Then fly auth login.',
  },
  firebase: { how: `${GOOGLE_APPS} and remove the entry for the Firebase command-line tool. Do this for each account that is signed in here. Then firebase login.` },
  supabase: {
    how: "In the Supabase dashboard, under Access Tokens in your account: delete the token and create a new one, then supabase login. supabase logout only deletes this copy. If a project's database password or keys were on this machine too, reset them in that project's settings.",
  },
  cloudflare: {
    how: 'A sign-in made by wrangler login: wrangler logout cancels it at Cloudflare as well as here. A token you made yourself: in the Cloudflare dashboard, My Profile, API Tokens, roll or delete it. Then wrangler login.',
  },
  stripe: {
    how: 'If you signed in with stripe login, stripe logout ends that session at Stripe as well as here. API keys written in this file are rotated in the Stripe Dashboard, under Developers, API keys: choose that the old key expires now, not later, and start with live-mode keys.',
  },
  railway: {
    how: 'In your Railway account settings: on the security page, revoke the sessions of the command-line tool; on the tokens page, delete any token you saved here. Then railway login.',
  },
  digitalocean: { how: 'In the DigitalOcean control panel, API, Tokens: delete the token and generate a new one. Then doctl auth init.' },

  // --- package publishing
  npm: {
    how: 'On npmjs.com, under Access Tokens: delete every token you did not make just now (or npm token list, then npm token revoke with its id). Then npm login. Look at the versions published under your name since the machine was compromised: a stolen npm token is used to publish malicious updates.',
  },
  yarn: { how: 'The token in this file belongs to a registry, usually npm: revoke it there (on npmjs.com, under Access Tokens), then take it out of the file.' },
  pypi: {
    how: 'On pypi.org, in your account settings, under API tokens: remove the token and add a new one, limited to one project. If the file holds your account password, change it. Look at the releases of your projects for ones you did not make.',
  },
  poetry: { how: 'These are logins for package indexes. Revoke each token at its index (for PyPI: account settings, API tokens) or change that password, then set the new one with poetry config.' },
  cargo: {
    how: 'On crates.io, Account Settings, API Tokens: revoke the token and create a new one, then cargo login. cargo logout only deletes this copy. Look at the versions of your crates for ones you did not publish.',
  },
  rubygems: {
    how: 'On rubygems.org, in your settings, under API keys: delete the key (Reset deletes all of them) and create a new one, then gem signin. gem signout removes the file on this machine. Look at your gems for versions you did not push.',
  },
  maven: {
    how: "Change each password where it is checked: at your repository manager, or for Maven Central by generating a new user token in the Central Portal. Sonatype's page does not say that this cancels the old token: if the portal does not say so either, ask their support to cancel it. Then put the new one in the file. An encrypted password is no safer than a plain one when the master password sits in the same folder.",
  },
  gradle: {
    how: 'Each value in this file belongs to another service: a repository password, a publishing token, the passphrase of a signing key. Change each one where it was issued. If a signing key was on this machine too, revoke it and make a new one.',
  },
  nuget: {
    how: 'For nuget.org: under API Keys in your account, regenerate or delete the key. For a private feed, change the password or token where the feed is hosted. Then add the source again.',
    protectedNote: 'These passwords are encrypted for your Windows account, which a program running as you can undo.',
  },
  composer: {
    how: "Revoke each login where it was issued: a GitHub or GitLab token in that account's settings, a password for Packagist or a private repository at that service. Then take the old entries out of the file.",
  },

  // --- AI accounts
  'claude-code-login': {
    how: 'On claude.ai in a browser: Settings, Account, "Log out of all devices". That signs Claude Code out as well; it is not offered in the mobile apps, and it leaves API keys as they are. Then sign in again in Claude Code (/login). If Claude Code used an API key, delete that key in the Claude Console, under API keys, and create a new one.',
  },
  'codex-login': {
    how: 'In ChatGPT: Settings, Security and login, Active sessions, "Log out all" (it can take up to 30 minutes). OpenAI\'s page does not say whether that also ends the sign-in of Codex: if Codex still works here afterwards without asking you to sign in, ask OpenAI\'s support to end it. If Codex used an API key, delete it under API keys on the OpenAI platform and create a new one.',
  },
  'gemini-login': {
    how: `${GOOGLE_APPS} and remove the entry that names Gemini CLI. Then sign in again. If Gemini CLI used an API key, delete it in Google AI Studio, under API keys, and create a new one.`,
  },
  copilot: {
    how: 'On github.com: Settings, Applications. Under Authorized GitHub Apps and Authorized OAuth Apps, revoke the entries whose name contains GitHub Copilot (the editor plug-in that wrote this file is one of them), then sign in again from the editor. A session that is already open can keep working for up to 30 minutes.',
  },
  huggingface: { how: 'On huggingface.co, Settings, Access Tokens: delete the token and create a new one, read-only if that is enough. Then sign in again.' },
  kaggle: { how: 'On kaggle.com, Settings, in the API section: expire or delete the API key saved in this file, then create a new one.' },

  // --- databases
  pgpass: { how: "Change the password of each database user listed, in the database (ALTER ROLE … PASSWORD) or in your provider's console. Then update the file, or leave production out of it." },
  mycnf: { how: "Change that database user's password, in the database (ALTER USER … IDENTIFIED BY) or in your provider's console. Then update the file, or leave the password out of it." },

  // --- typed or saved in plain text
  'shell-history': { how: 'Every password and token in those commands was readable. Change each at the service it belongs to, then delete those lines from the history file.' },
  'shell-profiles': { how: 'Each key written there is handed to every terminal you open. Replace each one at the service that issued it, and have the file fetch the new value from the system credential store instead of holding it.' },
  environment: { how: 'A program started from that session was given these variables. Replace each of those keys at the service that issued it.' },
  dotenv: {
    how: 'Each credential in these files belongs to a service your project uses: a database, a payment provider, an AI provider, email. Go through the files listed and replace each one at that service, production values first.',
  },

  // --- browsers and wallets
  browsers: {
    how: 'Assume the saved passwords and the signed-in sessions were copied. Start with your email accounts, because they reset everything else: change the password, then end every other session of the account (Google: Your devices, sign out of each one; Microsoft: Sign out everywhere), because a copied session can outlive a password change. Then source control, cloud consoles, package registries and banks, and after those the rest of the saved passwords.',
  },
  'wallet-extensions': {
    how: 'On a device you trust, create a new wallet with a new recovery phrase and move the funds to it. The old recovery phrase is not safe again, whatever is done to this machine.',
    protectedNote: `The vault is encrypted with the wallet's password, but ${WALLET_PASSWORD}`,
  },
  'wallet-files': {
    how: 'On a device you trust, create new wallets and move the funds to them: a key that was readable cannot be made secret again. Keys that only ever held test funds can simply be replaced.',
    protectedNote: `These wallets are encrypted with a password, but ${WALLET_PASSWORD}`,
  },
};

const FALLBACK = 'Change it at the service that issued it, then replace the copy saved here.';

/** What to do about one store that reach found. */
export function howToReplace(store) {
  const r = ROTATE[store.id];
  if (!r) return FALLBACK;
  if (store.level !== 'open') {
    if (r.protected) return r.protected;
    if (r.protectedNote) return `${r.protectedNote} ${r.how}`;
  }
  return r.how;
}
