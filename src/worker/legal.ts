// The two legal pages the footer links to. The site itself is a single-page
// app with no router, so the Worker serves these documents directly — the same
// way it serves /unsubscribe. The copy has to stay true to what the code does:
// the signup record holds the address and nothing else about the person; an
// account adds a password hash, sessions and saved deals and nothing else; and
// the hourly abuse counters are keyed by a hash of the connection, never the
// connection's address.

const LAST_UPDATED = '13 December 2026'

const styles = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 56px 24px 72px; background: #0b0908; color: #f5f2ef; font: 15.5px/1.65 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  header, main, footer { max-width: 680px; margin: 0 auto; }
  .wordmark { display: inline-flex; align-items: center; gap: 10px; color: #f5f2ef; font-weight: 600; font-size: 15px; letter-spacing: -0.01em; text-decoration: none; }
  .wordmark svg { width: 20px; height: 20px; }
  nav { display: flex; gap: 18px; margin-top: 14px; font-size: 13.5px; }
  nav a { color: #a9a29b; text-decoration: none; }
  nav a:hover { color: #f5f2ef; }
  h1 { margin: 34px 0 6px; font-size: 30px; line-height: 1.15; letter-spacing: -0.025em; }
  .updated { margin: 0 0 26px; color: #746a64; font-size: 13px; }
  h2 { margin: 34px 0 8px; font-size: 16px; letter-spacing: -0.01em; }
  p { margin: 0 0 14px; color: #a9a29b; }
  strong { color: #f5f2ef; font-weight: 600; }
  ul { margin: 0 0 14px; padding-left: 20px; color: #a9a29b; }
  li { margin: 0 0 8px; }
  a { color: #f5f2ef; text-decoration-color: rgb(255 122 69 / 0.5); text-underline-offset: 3px; }
  a:hover { text-decoration-color: #ff7a45; }
  .note { margin: 26px 0 0; padding: 16px 18px; border-radius: 14px; background: #151210; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.06); font-size: 14px; }
  .note p:last-child { margin: 0; }
  footer { margin-top: 48px; padding-top: 18px; border-top: 1px solid rgb(255 255 255 / 0.08); display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 13px; color: #746a64; }
  footer a { color: #a9a29b; text-decoration: none; }
  footer a:hover { color: #f5f2ef; }
  @media (max-width: 420px) { h1 { font-size: 26px; } body { padding: 40px 18px 56px; } }
`

function document(title: string, description: string, body: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark" />
<title>${title} — Acreline AI</title>
<meta name="description" content="${description}" />
<style>${styles}</style>
</head>
<body>
<header>
  <a class="wordmark" href="/">
    <svg viewBox="0 0 24 24" fill="none" stroke="#ff7a45" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 12.5 12 4l9 8.5" /><path d="M6.5 11v8.5h11V11" /><circle cx="12" cy="16" r="1.2" fill="#ff7a45" stroke="none" />
    </svg>
    Acreline AI
  </a>
  <nav>
    <a href="/">Home</a>
    <a href="/privacy">Privacy</a>
    <a href="/terms">Terms</a>
    <a href="/unsubscribe">Unsubscribe</a>
  </nav>
</header>
<main>
${body}
</main>
<footer>
  <span>© ${new Date().getFullYear()} Acreline AI</span>
  <a href="/privacy">Privacy</a>
  <a href="/terms">Terms</a>
  <a href="/unsubscribe">Unsubscribe</a>
</footer>
</body>
</html>`
}

const privacyBody = `
<h1>Privacy</h1>
<p class="updated">Last updated ${LAST_UPDATED}</p>
<p>Acreline AI is a waitlist for an AI deal-sourcing product for real estate investors, and it now has optional accounts. This page describes exactly what happens to the information you give us. For the waitlist it says the same thing the signup form and the invite email say: <strong>we store the email address you submit, and nothing else about you.</strong> An account you create yourself stores a little more, listed below.</p>

<h2>What we store</h2>
<p>When you submit the form, one row is written to our database. It holds:</p>
<ul>
  <li>your <strong>email address</strong>, trimmed and lowercased;</li>
  <li>the <strong>time</strong> you submitted it;</li>
  <li>whether your invite email has been sent yet.</li>
</ul>
<p>That is the whole record. We do not ask for or store a name, phone number, company, postal address, or payment details, and we do not enrich the address with data from anywhere else. If the form's hidden anti-bot field is filled, the row is marked as flagged so it is never mailed — the address is still the only personal detail in it.</p>

<h2>If you create an account</h2>
<p>An account is optional: the waitlist and the calculator work without one. If you make one, these rows are added to the same database:</p>
<ul>
  <li>your <strong>email address</strong>, lowercased, and when the account was created;</li>
  <li>your <strong>password</strong>, stored only as a slow one-way hash (PBKDF2) with a random salt that is unique to you. The password itself is never stored, logged, shown back to you or sent by email;</li>
  <li>your <strong>sign-in sessions</strong>: when a sign-in started, when it expires (30 days), and a one-way hash of the cookie's token. The token itself stays in your browser, and signing out deletes the row;</li>
  <li>your <strong>saved deals</strong>: the title, where it came from (an example in the preview feed, a county record from the deal feed, or your own calculator figures) and the numbers you chose to save.</li>
</ul>
<p>Password reset links are stored the same way as session tokens — a one-way hash, one use, one hour — and are marked used when they are used. Nothing else about you is collected: no name, phone number, address, payment details or profile.</p>

<h2>The anti-abuse counter</h2>
<p>The form is public, so it keeps a counter of how many submissions came from one connection in the current hour, to stop a script from signing up hundreds of addresses at once. That counter is keyed by a <strong>one-way hash</strong> of the connection's address — the address itself is never stored. The hash is not joined to your email address, is not used to contact or profile anyone, and is overwritten the next time that connection submits the form. It exists only to rate-limit the form.</p>

<h2>What we use it for</h2>
<p>One thing: to send you the invite email you asked for, and to tell you when Acreline opens in your market. We do not add you to a newsletter, and we do not email you again after that unless you ask us to.</p>

<h2>Who can see it</h2>
<p>Two service providers process the address so the site and the email can work:</p>
<ul>
  <li><strong>Cloudflare</strong> hosts the site and stores the signup database;</li>
  <li><strong>Resend</strong> delivers the invite email to that address.</li>
</ul>
<p>Both act only on our instructions for those purposes. Otherwise we do not sell, rent, or share your address with advertisers, data brokers, or anyone else, and we disclose it only if the law requires it. There are no advertising networks, analytics scripts, or tracking pixels on this site, and the invite email contains no tracking pixel.</p>

<h2>Cookies and logs</h2>
<p>The site runs no analytics and no advertising scripts. If you sign in, it sets one cookie: an httpOnly, Secure, SameSite=Lax session token, so the next page knows who you are. That cookie holds no personal details, cannot be read by page scripts, and is cleared when you sign out. Before you sign in there is no cookie at all.</p>
<p>Our hosting provider keeps standard request logs — IP address, browser, time — for security and reliability, as every web host does. Those logs are separate from the signup and account tables and are not used to build a profile of you. The page loads one font from Google Fonts, which means Google sees the request for it, including your IP address.</p>

<h2>Deal data from Cuyahoga County</h2>
<p>The deal feed shows records from Cuyahoga County, Ohio, read from the county's own public parcel sales data. A record holds a property address, a parcel number, the recorded sale amount and date, the county's property description, and building figures the county publishes. It holds no owner name, no contact detail and nothing about you.</p>
<p>The county publishes that data as a public service, "as is", and it can be wrong, incomplete or out of date. We do not correct it, fill a gap or estimate a missing figure: where the county records no amount, the page shows no amount. A record is a sale that already closed and was recorded by the county. It is not an offer, not an asking price and not a property for sale. Acreline AI is not Cuyahoga County and does not guarantee the data.</p>

<h2>How long we keep it</h2>
<p>Until you remove it. Use <a href="/unsubscribe">the unsubscribe page</a> and the row is deleted immediately — no confirmation step, no "are you sure", no thirty-day grace period. Removing an address that is not on the list is answered the same way, so the page cannot be used to check who is on it. Copies may remain in our hosting provider's automatic database backups for a short period before those backups age out.</p>

<h2>Your choices</h2>
<p>You can delete your waitlist address at any time on the <a href="/unsubscribe">unsubscribe page</a>, and remove saved deals one at a time on the <a href="/account">account page</a>. A signed-in person can delete their account on the account page: that removes the account, its sign-in sessions and every saved deal, immediately and for good. If you want to know what we hold or want something corrected, write to the address in the From line of your invite email and we will answer. You do not need an account to use the site, and there is nothing else to opt out of.</p>

<h2>Children</h2>
<p>Acreline is a business tool for adults. It is not directed at children, and we do not knowingly collect an address from anyone under 18. If one was submitted, remove it on the unsubscribe page and it is gone.</p>

<h2>Changes to this page</h2>
<p>If what we collect ever changes, this page changes with it and the date at the top moves. We will not quietly widen what is stored: the promise on the form is the one this page has to keep.</p>

<div class="note"><p>In one sentence: your email address, when you sent it, and whether your invite went out — that is the signup record — plus a one-hour anti-abuse counter keyed by a hash, never linked to it. An account adds your password hash, your sessions and the deals you save, and nothing else. Remove the waitlist address on <a href="/unsubscribe">/unsubscribe</a>; saved deals live on <a href="/account">/account</a>.</p></div>
`

const termsBody = `
<h1>Terms</h1>
<p class="updated">Last updated ${LAST_UPDATED}</p>
<p>These terms cover this website and the Acreline AI waitlist. By using the site or submitting your email address, you agree to them. If you do not, please do not use the site.</p>

<h2>What Acreline is</h2>
<p>Acreline AI is an early-stage product for real estate investors: AI agents that scan public records and listings, underwrite properties, and draft seller outreach. This site is the waitlist for it.</p>
<p>The deal feed has two states, and both are labelled. Where records are available it shows real records read from Cuyahoga County public parcel sales data: a sale that already closed and was recorded by the county, with the source and the date we read it on every card. Those records are public county data, provided "as is", and Acreline AI is not Cuyahoga County and does not guarantee them. They are not listings, not offers to sell and not asking prices. Where no records are available the feed shows example cards, marked as examples, with illustrative underwriting and no county source.</p>
<p>Acreline is not a licensed real estate brokerage, lender, attorney, accountant, or investment adviser, and nothing here is legal, tax, or investment advice. Every number on this site is an estimate that you should verify — with an inspection, a title search, and local professionals — before you commit money.</p>

<h2>Invites and pricing</h2>
<p>Submitting your email puts you on the list; it does not guarantee access, a date, or a market. Invites go out as markets open, and we may not open yours. Pricing shown on the site is Starter at $0 forever, Pro at $39.99 per month, and Operator at custom pricing; prices can change before general availability, and the price that applies to you is the one shown when you are invited. No card is needed to join the waitlist.</p>

<h2>Your email address</h2>
<p>Submit only an address you own or are authorised to use. Do not enter someone else's address, and do not use the form to send mail to people who did not ask for it. We may remove any address that appears to have been submitted abusively — see the <a href="/privacy">privacy page</a> for what is stored and how to delete it.</p>

<h2>Acceptable use</h2>
<p>Do not submit the form automatically or in bulk, attempt to bypass its rate limits or anti-bot field, probe the owner-only endpoints, scrape the site, or interfere with its operation. Do not use the site to break the law or to harass anyone. We may block a connection or remove an address that does this.</p>

<h2>No warranty</h2>
<p>The site and the waitlist are provided "as is" and "as available", without warranties of any kind, express or implied, including fitness for a particular purpose and non-infringement. Public records, listings, rent comps, and underwriting estimates can be incomplete, delayed, or wrong, and markets change. We do not promise the site will be uninterrupted or error-free.</p>

<h2>Limits on liability</h2>
<p>To the extent the law allows, Acreline AI is not liable for indirect, incidental, special, or consequential losses, or for lost profits, deals, or data, arising from your use of the site or reliance on anything shown on it. Our total liability for any claim relating to the site or the waitlist is limited to what you have paid us for it, which for the waitlist is nothing. Some jurisdictions do not allow parts of this limit, so it applies only as far as local law permits.</p>

<h2>Ending access</h2>
<p>You can leave at any time on the <a href="/unsubscribe">unsubscribe page</a>; that deletes your address. We may suspend or end access, or remove an address, if these terms are broken or if running the list that way would be unlawful or harmful.</p>

<h2>Changes to these terms</h2>
<p>These terms may change as the product does. The current version is always on this page, and the date at the top moves when it changes. Continuing to use the site after a change means the new version applies.</p>

<h2>Governing law</h2>
<p>These terms are governed by the laws that apply where the operator of Acreline AI is established, without regard to conflict-of-law rules, and any dispute belongs in the courts there. Nothing here removes a consumer protection right you have where you live.</p>

<h2>Contact</h2>
<p>Questions about these terms: reply to the address in the From line of your invite email, or remove your address on the <a href="/unsubscribe">unsubscribe page</a>.</p>
`

export const privacyPage = document(
  'Privacy',
  'What Acreline AI stores when you join the waitlist or create an account, and how to remove it.',
  privacyBody,
)

export const termsPage = document(
  'Terms',
  'The terms for using the Acreline AI site and waitlist.',
  termsBody,
)
