// All copy lives here so the page can be re-themed without touching layout.
// Sections read from this file; remove a section by deleting it from App.tsx.

import type { NumericField } from './lib/calc'

export const brand = {
  name: 'Acreline AI',
  tagline: 'AI deal sourcing for real estate investors',
}

// Hash links carry the `/` prefix so they also work from /calculator: on the
// home page the browser treats them as an in-page jump, not a reload.
export const nav = {
  links: [
    { label: 'Deals', href: '/#deals' },
    { label: 'Features', href: '/#features' },
    { label: 'Strategies', href: '/#how' },
    { label: 'Calculator', href: '/calculator' },
    { label: 'Pricing', href: '/#pricing' },
  ],
  cta: { label: 'Join the waitlist', href: '/#cta' },
  account: { label: 'Sign in', href: '/signin' },
}

export const hero = {
  badge: 'Early access — Pro is $39.99/month at launch',
  title: ['The AI that finds and', 'closes your next deal'],
  highlight: 'closes',
  description:
    '44 AI agents will scan county records, auctions and off-market listings, underwrite every property in seconds, and handle the seller outreach — so you can buy below market without the spreadsheets.',
  primary: { label: 'Join the waitlist', href: '#cta' },
  secondary: { label: 'See how it works', href: '#how' },
  footnote: 'Early access: leave your email and we will send an invite when your market opens. Pro is $39.99 a month at launch.',
}

export const proStrip = {
  label: 'Pro · $39.99/month at launch',
  text: 'Starter will be free. Pro will add all 44 agents, every deal type and autopilot outreach for $39.99 a month at launch.',
  cta: { label: 'See what is included', href: '#pricing' },
}

export const dataSources = [
  'County records',
  'Tax deed auctions',
  'HUD listings',
  'Probate filings',
  'Sheriff sales',
  'Off-market MLS',
  'Bank REO',
  'Public auctions',
]

export const features = {
  eyebrow: 'What the agents do',
  title: 'From a cold lead to a funded deal',
  description: 'Each agent owns one part of the process and hands the result to the next. You review, approve, close.',
  items: [
    {
      key: 'scanner',
      title: 'Off-market deal scanner',
      description:
        'County records, probate filings, tax-deed auctions, HUD and stale listings surface in one scored feed — often weeks before they reach the portals.',
      span: 2,
    },
    {
      key: 'underwrite',
      title: 'Underwriting in seconds',
      description: 'Rent comps, rehab range, DSCR, cap rate and cash flow, with every assumption shown.',
      span: 1,
    },
    {
      key: 'outreach',
      title: 'Agents that talk to sellers',
      description: 'Email and SMS outreach, replies triaged, calls booked on your calendar.',
      span: 1,
    },
    {
      key: 'funding',
      title: 'Financing and paperwork handled',
      description:
        'DSCR, hard money and seller-finance structures matched to each deal, with offers and contracts drafted for your review.',
      span: 2,
    },
  ],
}

export const steps = {
  eyebrow: 'Strategies, not theory',
  title: 'Three ways to make the deals pay',
  items: [
    {
      title: 'Contract flipping',
      description:
        'Lock a below-market property under contract, then assign it to a cash buyer. No purchase, no credit check, no rehab budget.',
    },
    {
      title: 'Buy & hold rentals',
      description:
        'Target cash-flowing doors in Section 8 and workforce markets, with DSCR financing lined up before you make the offer.',
    },
    {
      title: 'BRRRR',
      description:
        'Buy distressed below market, make a light rehab, rent it out, refinance, and roll the proceeds into the next property.',
    },
  ],
}

export const deals = {
  eyebrow: 'Recent county sales',
  title: 'Real records from Cuyahoga County',
  description:
    'Recorded sales read from Cuyahoga County public parcel data, Cleveland first. Every card names the county record and the date we read it. These are sales that already closed and were recorded by the county. They are not properties for sale, and no amount here is an asking price.',
  liveNote: 'Live: recorded Cuyahoga County sales, read from the county public data — not properties for sale',
  note: 'Preview: example properties with illustrative underwriting, not live inventory',
  loading: 'Loading the latest Cuyahoga County records…',
  failed: 'The county records could not be loaded just now. The example cards below are not live inventory.',
  live: {
    salePriceLabel: 'recorded sale',
    noPrice: 'No amount in this record',
    sourceName: 'Cuyahoga County',
    read: 'read',
    view: 'View record',
    saveUnavailable: 'This record does not carry enough fields to save.',
    back: 'Back to the deal feed',
    parcel: 'Parcel number',
    propertyType: 'County description',
    deedType: 'Deed type',
    zip: 'ZIP',
    saleDate: 'Sale date',
    sourceLabel: 'Source',
    readOn: 'Read on',
    countyRecord: 'Open the county record',
    dataset: 'The county dataset',
    disclaimer: 'Public county data, provided "as is". Acreline AI is not Cuyahoga County and does not guarantee these records. Check the county record before you act on one.',
  },
  items: [
    {
      address: '1420 Marigold St',
      city: 'Cleveland, OH',
      tag: 'Tax deed',
      price: 4_800,
      value: 128_000,
      beds: 3,
      baths: 1,
      sqft: 1_120,
      rent: 1_650,
      cashFlow: 1_212,
      dscr: 1.84,
      tone: 'accent',
    },
    {
      address: '905 Kestrel Ave',
      city: 'Kansas City, KS',
      tag: 'Probate',
      price: 18_500,
      value: 112_000,
      beds: 3,
      baths: 2,
      sqft: 1_640,
      rent: 1_495,
      cashFlow: 964,
      dscr: 1.52,
      tone: 'violet',
    },
    {
      address: '318 Gulfstream Pkwy',
      city: 'Cape Coral, FL',
      tag: 'Gov seized',
      price: 46_000,
      value: 214_000,
      beds: 4,
      baths: 2,
      sqft: 2_180,
      rent: 2_350,
      cashFlow: 1_408,
      dscr: 1.67,
      tone: 'teal',
    },
    {
      address: '77 Beacon Row',
      city: 'Memphis, TN',
      tag: 'Bank REO',
      price: 62_000,
      value: 149_000,
      beds: 3,
      baths: 2,
      sqft: 1_360,
      rent: 1_420,
      cashFlow: 797,
      dscr: 1.38,
      tone: 'accent',
    },
    {
      address: '2120 Quarry Ln',
      city: 'Birmingham, AL',
      tag: 'Seller finance',
      price: 34_500,
      value: 121_000,
      beds: 3,
      baths: 1,
      sqft: 1_180,
      rent: 1_310,
      cashFlow: 886,
      dscr: 1.61,
      tone: 'teal',
    },
    {
      address: '640 Whitlock Dr',
      city: 'Homestead, FL',
      tag: 'Section 8',
      price: 88_000,
      value: 236_000,
      beds: 4,
      baths: 2,
      sqft: 1_520,
      rent: 2_180,
      cashFlow: 1_043,
      dscr: 1.44,
      tone: 'violet',
    },
  ],
}

// The account pages. A person can save a deal from the preview feed or the
// calculator and come back to it here; the waitlist still needs no account.
export const auth = {
  signInHref: '/signin',
  formFailed: 'Something went wrong. Please try again.',
  signIn: {
    eyebrow: 'Your account',
    title: 'Sign in',
    description: 'Save deals from the preview feed and the calculator, and they will be here next time.',
    submit: 'Sign in',
    switchText: 'No account yet?',
    switchLabel: 'Create one',
    switchHref: '/signup',
    forgot: { label: 'Forgot your password?', href: '/forgot' },
  },
  signUp: {
    eyebrow: 'Your account',
    title: 'Create your account',
    description: 'One email and a password. Save deals as you go, and they are waiting when you come back.',
    submit: 'Create account',
    switchText: 'Already have an account?',
    switchLabel: 'Sign in',
    switchHref: '/signin',
  },
  fields: { email: 'Email', password: 'Password', passwordHint: 'At least 10 characters' },
  save: {
    label: 'Save deal',
    saved: 'Saved',
    failed: 'Could not save that deal. Try again.',
    calculatorTitle: 'Saved calculation',
  },
  account: {
    eyebrow: 'Your account',
    title: 'Your saved deals',
    description: 'The deals you saved, newest first, with the numbers you saved them with.',
    note: 'Example preview cards are illustrations. Cuyahoga County records are public county data: recorded sales, not offers to sell and not an asking price.',
    loading: 'Loading your saved deals…',
    empty: 'No saved deals yet.',
    emptyHint: 'Save one from the deal feed preview or from the calculator.',
    browse: 'See the deal feed',
    calculator: 'Open the calculator',
    previewChip: 'Example preview',
    liveChip: 'County record',
    calculatorChip: 'Calculator',
    savedOn: 'Saved',
    remove: 'Remove',
    signOut: 'Sign out',
    deleteTitle: 'Delete my account',
    deleteWarning:
      'This removes your account and every saved deal for good. You will be signed out, and there is no undo. Your waitlist email, if you gave one, is separate: remove that on the unsubscribe page.',
    deleteButton: 'Delete my account',
    deleteConfirm: 'Yes, delete my account',
    deleteCancel: 'Cancel',
    deleteFailed: 'Could not delete your account. Try again.',
    failed: 'Could not load your saved deals. Reload the page to try again.',
  },
}

export const metrics = [
  { value: 44, decimals: 0, suffix: '', label: 'AI agents on one account' },
  { value: 24, decimals: 0, suffix: '/7', label: 'Continuous source scanning' },
  { value: 18, decimals: 0, suffix: '', label: 'Public sources scanned' },
  { value: 95, decimals: 0, suffix: '%', label: 'Of the busywork automated' },
]

export const metricsNote =
  'These describe the system as designed — agent count, source coverage and the share of busywork automated — and results vary by market and by deal.'

// A feature is copy. One of them, the deal calculator, also links to its page.
export type PricingFeature = string | { label: string; href: string }

export type PricingTier = {
  name: string
  price: string
  priceNote: string
  popular: boolean
  badge?: string
  description: string
  cta: string
  features: PricingFeature[]
}

export const pricing: {
  eyebrow: string
  title: string
  description: string
  note: string
  tiers: PricingTier[]
} = {
  eyebrow: 'Pricing',
  title: 'Free at launch. $39.99 to go Pro.',
  description:
    'When we open, Starter will be free and stay free. Pro will be $39.99 a month with every agent and every deal type. Operator is custom, for people who want a coach beside them. Feature lists are what each plan will include at launch.',
  note: 'Launch pricing. No card to join the waitlist.',
  tiers: [
    {
      name: 'Starter',
      price: '$0',
      priceNote: 'at launch',
      popular: false,
      badge: '',
      description: 'Look around the market and test the AI on a few deals when we open.',
      cta: 'Join the waitlist',
      features: [
        'On-market deal feed',
        '10 deal analyses / month',
        '50 AI credits / month',
        'Rental comps and DSCR estimates',
        'Saved deals and notes',
        { label: 'Deal calculator', href: '/calculator' },
        'Community support',
      ],
    },
    {
      name: 'Pro',
      price: '$39.99',
      priceNote: 'per month at launch',
      description: 'The whole platform at launch: every agent, every deal type, autopilot outreach.',
      cta: 'Get early access',
      popular: true,
      badge: 'Most popular',
      features: [
        'Everything in Starter, unlocked',
        'All 44 AI agents',
        'Off-market, probate, tax deed, REO and gov-seized deals',
        'Autopilot seller outreach (up to 250/day)',
        'Unlimited underwriting and offer drafts',
        'Cash buyer matching',
        'Personalised deal feed and browser agent',
        'Mentor bot and deal review',
        'Priority support',
      ],
    },
    {
      name: 'Operator',
      price: 'Custom',
      priceNote: 'talk to us',
      popular: false,
      badge: '',
      description: 'Optional hand-holding at launch: a coach, a lender network and a team that closes with you.',
      cta: 'Talk to us',
      features: [
        'Everything in Pro, included',
        '1-on-1 coaching matched to your strategy',
        'Lending network (DSCR, hard money, private money)',
        'Custom market and zip-code build',
        'Deal review calls with a coach',
        'Transaction coordination',
        'Cash buyer blasting for your market',
        'Dedicated account manager',
      ],
    },
  ],
}

export const faq = {
  title: 'Questions, answered',
  items: [
    {
      q: 'What does Pro cost?',
      a: 'Pro will be $39.99 a month at launch. Starter will stay free — no card, no trial countdown — and you can move up to Pro whenever you want every agent. Operator is custom pricing for coaching and closing support.',
    },
    {
      q: 'Do I need money or experience to start?',
      a: 'Not for contract flipping, where you assign the contract instead of buying the property. For rentals, the underwriting panel will show which financing route fits: DSCR, hard money or seller financing. The AI will explain each step in plain English.',
    },
    {
      q: 'Where do the deals come from?',
      a: 'The live feed reads Cuyahoga County public parcel sales data: recorded sales, Cleveland first. Every card names the county record and the date we read it. The wider scanner is designed to add probate filings, tax-deed auctions, HUD and bank REO lists and stale listings, and each of those will name its source the same way. County data is published monthly and can be out of date: Acreline is not the county and does not guarantee it, and a record is a sale that already closed, not a property for sale.',
    },
    {
      q: 'How accurate is the underwriting?',
      a: 'Rent comps come from nearby leased units and public records; rehab ranges are modeled from condition notes and photos. Every figure will show its source and confidence, and you should still verify with an inspection and a local agent before committing.',
    },
    {
      q: 'How much time does it take?',
      a: 'Once it is live, most of the searching, drafting and follow-up will be automated. A realistic week should be a couple of hours reviewing deals and approving outreach, not a full-time job.',
    },
    {
      q: 'What happens to my data?',
      a: [
        'For the waitlist we store the email address you submit, and nothing else. If you create an account we also store your password as a slow one-way hash, your sign-in sessions and the deals you save. It is used only for Acreline, never sold, and you can ',
        { label: 'opt out', href: '/unsubscribe' },
        ' at any time.',
      ],
    },
  ],
}

export const cta = {
  title: 'Get early access. Go Pro when it pays.',
  description: 'Leave your email and we will send your invite as soon as your market opens.',
  placeholder: 'you@example.com',
  button: 'Request early access',
  note: [
    'One email when your invite is ready. No spam, and you can ',
    { label: 'opt out any time', href: '/unsubscribe' },
    '.',
  ],
  success: 'You are on the list. We will email your invite as soon as your market opens.',
}

// The free /calculator page. Every label and formula is copy, so it lives
// here; the numbers themselves live in src/lib/calc.ts.
const calculatorFields: Record<NumericField, { label: string; unit: string }> = {
  purchasePrice: { label: 'Purchase price', unit: 'USD' },
  marketValue: { label: 'Market value / ARV', unit: 'USD' },
  rehabCost: { label: 'Rehab cost', unit: 'USD' },
  closingCosts: { label: 'Closing & holding costs', unit: 'USD' },
  monthlyRent: { label: 'Monthly rent', unit: 'USD / mo' },
  vacancyPct: { label: 'Vacancy', unit: '%' },
  taxesMonthly: { label: 'Property taxes', unit: 'USD / mo' },
  insuranceMonthly: { label: 'Insurance', unit: 'USD / mo' },
  maintenancePct: { label: 'Maintenance & repairs', unit: '% of rent' },
  managementPct: { label: 'Property management', unit: '% of rent' },
  hoaMonthly: { label: 'HOA (optional)', unit: 'USD / mo' },
  downPaymentPct: { label: 'Down payment', unit: '%' },
  interestRatePct: { label: 'Interest rate', unit: '%' },
  termYears: { label: 'Loan term', unit: 'years' },
}

type CalculatorFieldKey = NumericField | 'loanType'

const calculatorGroups: { title: string; note: string; fields: CalculatorFieldKey[] }[] = [
  {
    title: 'The property',
    note: 'Purchase price and rehab make up the all-in basis. Closing and holding is your own estimate: lender points and fees vary.',
    fields: ['purchasePrice', 'marketValue', 'rehabCost', 'closingCosts'],
  },
  {
    title: 'Income and operating costs',
    note: 'Vacancy, maintenance and management are percentages of gross rent. Taxes, insurance and HOA are monthly amounts.',
    fields: [
      'monthlyRent',
      'vacancyPct',
      'taxesMonthly',
      'insuranceMonthly',
      'maintenancePct',
      'managementPct',
      'hoaMonthly',
    ],
  },
  {
    title: 'Financing',
    note: 'The payment is principal and interest on an amortised loan. Rehab and closing costs are paid in cash, not financed. Loan type does not change the maths: the rate and term you enter are used for every type, and points and lender fees are not included.',
    fields: ['loanType', 'downPaymentPct', 'interestRatePct', 'termYears'],
  },
]

export const calculator = {
  metaTitle: 'Deal calculator — Acreline AI',
  eyebrow: 'Free tool · Starter · no account needed',
  title: 'Underwrite a rental before you make the offer',
  description:
    'Enter the purchase, the rehab and the rent. The cash you need, the payment, cash flow, cap rate, cash-on-cash and DSCR update as you type.',
  disclaimer:
    'These are estimates from the numbers you enter — not advice, an appraisal, or an offer. Lender fees, points and closing costs vary by lender and market, so treat the closing figure as your own estimate. No market data, rent comps or property records are used: every figure comes from your inputs.',
  exampleNote: 'The starting numbers are an example, not a market estimate.',
  inputsHeading: 'The deal',
  resultsHeading: 'The return',
  reset: 'Reset to defaults',
  perYear: 'a year',
  perMonth: ' / mo',
  fields: calculatorFields,
  groups: calculatorGroups,
  loanTypeLabel: 'Loan type',
  loanTypeHint: 'All cash ignores the down payment',
  loanTypes: [
    { value: 'cash', label: 'All cash' },
    { value: 'dscr', label: 'DSCR loan' },
    { value: 'hard-money', label: 'Hard money' },
    { value: 'seller-finance', label: 'Seller finance' },
  ],
  dscrNoLoan: 'No loan, so there is no debt service to cover.',
  results: {
    cashInvested: {
      label: 'Total cash invested',
      formula: 'down payment + rehab + closing & holding costs',
    },
    monthlyPayment: {
      label: 'Monthly payment',
      formula: 'principal & interest, amortised over the term at the rate you entered',
    },
    monthlyCashFlow: {
      label: 'Monthly cash flow',
      formula: 'net operating income − monthly loan payment',
    },
    annualCashFlow: { label: 'Annual cash flow', formula: 'monthly cash flow × 12' },
    capRate: {
      label: 'Cap rate',
      formula: 'annual net operating income ÷ (purchase price + rehab)',
    },
    cashOnCash: {
      label: 'Cash-on-cash',
      formula: 'annual cash flow ÷ total cash invested',
    },
    dscr: {
      label: 'DSCR',
      formula: 'monthly net operating income ÷ monthly loan payment',
    },
    fiftyRule: {
      label: '50% rule',
      formula: 'half of gross rent for every operating cost, minus the loan payment',
    },
    equity: {
      label: 'Equity at ARV',
      formula: 'market value − purchase price − rehab',
    },
  },
  breakdown: {
    title: 'How the monthly cash flow is built',
    rent: 'Gross rent',
    vacancy: 'Vacancy loss',
    operating: 'Operating costs',
    noi: 'Net operating income',
    payment: 'Loan payment',
    cashFlow: 'Cash flow',
    note: 'Operating costs are taxes + insurance + HOA + maintenance + property management. Net operating income is rent after vacancy and those costs; the loan payment comes out of that.',
  },
  assumptions: {
    title: 'What the model assumes',
    items: [
      'The loan covers the purchase price only. Rehab and closing costs are paid in cash, so they count towards the cash invested.',
      'The monthly payment is principal and interest. Property taxes and insurance are listed separately, not escrowed into the payment.',
      'Vacancy, maintenance and management are percentages of gross rent. No rent growth, appreciation or tax changes are modelled.',
      'Cap rate uses the all-in basis of purchase price plus rehab. Cash-on-cash uses cash invested: down payment plus rehab plus closing costs.',
      'The 50% rule is a comparison only: half of gross rent for every operating cost, then the loan payment. The itemised cash flow above is the one built from your inputs.',
    ],
  },
}

// A footer link is plain text (no destination yet) or an object once the page
// exists. Privacy and Terms are served by the Worker itself.
type FooterLink = string | { label: string; href: string }

export const footer: { blurb: string; columns: { title: string; links: FooterLink[] }[]; legal: string } = {
  blurb: 'AI deal sourcing for real estate investors. Starter will be free at launch; Pro is $39.99 a month at launch.',
  columns: [
    { title: 'Product', links: ['Deal feed', 'Underwriting', 'Autopilot', 'Pricing', 'Changelog'] },
    { title: 'Company', links: ['About', 'Blog', 'Careers', 'Contact'] },
    {
      title: 'Resources',
      links: ['Guides', { label: 'Deal calculator', href: '/calculator' }, 'Glossary', 'Support'],
    },
    {
      title: 'Legal',
      links: [
        { label: 'Privacy', href: '/privacy' },
        { label: 'Terms', href: '/terms' },
        'Disclosures',
        'Licenses',
      ],
    },
  ],
  legal: `© ${new Date().getFullYear()} ${brand.name}. Not a licensed brokerage.`,
}
